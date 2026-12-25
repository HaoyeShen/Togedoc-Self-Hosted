import asyncio
import base64
import errno
import json
import os
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from aiohttp import DummyCookieJar, FormData, WSMsgType
from aiohttp.test_utils import TestClient, TestServer
from pycrdt import Doc, Map, Text

from python_server import app as app_mod, quota
from python_server.app import _write_file_atomic, create_app
from python_server.collab import AccessRevoked, buffer, varuint
from python_server.db import Database


def recalculate_usage(con, owner_id):
    files = con.execute(
        'SELECT coalesce(sum(coalesce(length(cast(content as blob)),0)'
        '+coalesce(length(cast(ystate as blob)),0)+coalesce(original_bytes,0)),0) '
        'FROM files WHERE owner_id=?',
        (owner_id,),
    ).fetchone()[0]
    versions = con.execute(
        'SELECT coalesce(sum(coalesce(length(cast(v.content as blob)),0)'
        '+coalesce(length(cast(v.ystate as blob)),0)),0) '
        'FROM versions v JOIN files f ON f.id=v.file_id WHERE f.owner_id=?',
        (owner_id,),
    ).fetchone()[0]
    replicas = con.execute(
        'SELECT coalesce(sum(coalesce(length(cast(state as blob)),0)),0) '
        'FROM replicas WHERE owner=? AND state IS NOT NULL',
        (owner_id,),
    ).fetchone()[0]
    return files + versions + replicas


def make_personal_update(name, text, *, deleted=False, parent=None):
    doc = Doc()
    with doc.transaction():
        meta = doc.get('file-meta', type=Map)
        meta['name'] = name
        meta['deleted'] = deleted
        meta['parent'] = parent
        doc.get('source', type=Text).insert(0, text)
    return base64.b64encode(doc.get_update()).decode(), doc


def encode_sync_update(update_bytes):
    return b'\x00\x02' + buffer(update_bytes)


class UploadSyncQuotaTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.data_dir = Path(self.tmp.name)
        env = patch.dict(os.environ, {
            'DATA_DIR': self.tmp.name,
            'REGISTRATION_MODE': 'legacy',
            'REGISTRATION_EMAIL_VERIFY': 'false',
            'COOKIE_SECURE': 'false',
        })
        env.start()
        self.addCleanup(env.stop)
        self.app = create_app()
        self.client = TestClient(TestServer(self.app), cookie_jar=DummyCookieJar())
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)
        self.service = next(
            r.handler.__self__ for r in self.app.router.routes()
            if r.resource.canonical == '/api/me/profile'
        )
        self.ids = {}
        self.cookies = {}
        for name in ('owner', 'editor', 'viewer'):
            res = await self.client.post('/api/auth/register', json={
                'email': f'{name}@example.invalid', 'name': name, 'password': 'fixture-password',
            })
            self.assertEqual(res.status, 200)
            self.ids[name] = (await res.json())['user']['id']
            self.cookies[name] = {'togedoc_session': res.cookies['togedoc_session'].value}
        me = await (await self.call('owner', 'GET', '/me')).json()
        self.team = me['teams'][0]['id']
        for name, role in (('editor', 'edit'), ('viewer', 'view')):
            link = await (await self.call('owner', 'POST', '/links', json={'teamId': self.team, 'role': role})).json()
            self.assertEqual((await self.call(name, 'POST', f"/links/{link['id']}/join")).status, 200)

    async def call(self, user, method, path, **options):
        return await self.client.request(method, '/api' + path, cookies=self.cookies[user], **options)

    def upload_form(self, data=b'hello world', filename='note.txt', parent_id=None, team_id=None, field_order='team_first'):
        form = FormData()
        if field_order == 'team_first':
            form.add_field('teamId', team_id or self.team)
            if parent_id:
                form.add_field('parentId', parent_id)
            form.add_field('file', data, filename=filename, content_type='text/plain')
        else:
            form.add_field('file', data, filename=filename, content_type='text/plain')
            if parent_id:
                form.add_field('parentId', parent_id)
            form.add_field('teamId', team_id or self.team)
        return form

    def assert_storage_consistent(self, user_name):
        uid = self.ids[user_name]
        used = quota.usage(self.service.db, uid)['usedBytes']
        expected = recalculate_usage(self.service.db.conn, uid)
        self.assertEqual(used, expected)

    def files_on_disk(self):
        return list((self.data_dir / 'files').iterdir())

    async def test_upload_lifecycle_and_quota_accounting(self):
        before = quota.usage(self.service.db, self.ids['editor'])['usedBytes']
        res = await self.call('editor', 'POST', '/upload', data=self.upload_form(b'line1\nline2', 'doc.txt', field_order='file_first'))
        self.assertEqual(res.status, 200)
        created = await res.json()
        self.assertTrue(created['hasOriginal'])
        self.assertEqual(created['original_bytes'], len(b'line1\nline2'))
        self.assertEqual(len(self.files_on_disk()), 1)
        self.assert_storage_consistent('editor')
        after = quota.usage(self.service.db, self.ids['editor'])['usedBytes']
        self.assertGreater(after, before)

        dl = await self.call('editor', 'GET', f"/files/{created['id']}/download?original=1")
        self.assertEqual(dl.status, 200)
        self.assertEqual(await dl.read(), b'line1\nline2')

        # Missing original file on disk returns 404, not 500.
        orig_read = Path.read_bytes
        def missing_read(path_self):
            if path_self.parent == (self.data_dir / 'files').resolve():
                raise FileNotFoundError(str(path_self))
            return orig_read(path_self)
        with patch.object(Path, 'read_bytes', missing_read):
            self.assertEqual((await self.call('editor', 'GET', f"/files/{created['id']}/download?original=1")).status, 404)

        # Path outside files/ directory is rejected with 404.
        outside = self.data_dir / 'session-secret'
        self.service.db.execute('UPDATE files SET original_path=? WHERE id=?', (str(outside), created['id']))
        self.assertEqual((await self.call('editor', 'GET', f"/files/{created['id']}/download?original=1")).status, 404)

        # Restore original path, trash, and purge -> disk and quota return to exact baseline.
        real_path = self.files_on_disk()[0]
        self.service.db.execute('UPDATE files SET original_path=? WHERE id=?', (str(real_path), created['id']))
        self.assertEqual((await self.call('editor', 'PATCH', f"/files/{created['id']}", json={'deleted': True})).status, 200)
        self.assertEqual((await self.call('editor', 'DELETE', f"/files/{created['id']}")).status, 200)
        self.assertEqual(self.files_on_disk(), [])
        self.assertEqual(quota.usage(self.service.db, self.ids['editor'])['usedBytes'], before)
        self.assert_storage_consistent('editor')

    async def test_upload_early_rejections_and_limits(self):
        with patch('python_server.app.import_file') as mocked_import:
            self.assertEqual((await self.call('viewer', 'POST', '/upload', data=self.upload_form())).status, 403)
            self.assertEqual((await self.call('editor', 'POST', '/upload', data=self.upload_form(b'x', 'bad.exe'))).status, 400)
            mocked_import.assert_not_called()

        # Too many multipart fields rejected before parsing or disk writes.
        form = FormData()
        for i in range(app_mod.MAX_UPLOAD_FIELDS + 1):
            form.add_field(f'extra{i}', 'v')
        form.add_field('teamId', self.team)
        form.add_field('file', b'hello', filename='a.txt')
        self.assertEqual((await self.call('editor', 'POST', '/upload', data=form)).status, 400)
        self.assertEqual(self.files_on_disk(), [])

        # Oversized non-file field rejected.
        big_form = FormData()
        big_form.add_field('teamId', 'a' * (app_mod.MAX_FIELD_BYTES + 1))
        big_form.add_field('file', b'hello', filename='a.txt')
        self.assertEqual((await self.call('editor', 'POST', '/upload', data=big_form)).status, 400)
        self.assertEqual(self.files_on_disk(), [])

    async def test_upload_revoked_mid_operation_leaves_no_file_or_quota_leak(self):
        # Case 1: member removed during import_file.
        before_used = quota.usage(self.service.db, self.ids['editor'])['usedBytes']
        before_files = self.service.db.one('SELECT count(*) c FROM files WHERE team_id=?', (self.team,))['c']
        entered, release = threading.Event(), threading.Event()
        real_import = app_mod.import_file

        def gated_import(data, filename):
            entered.set()
            if not release.wait(5):
                raise TimeoutError('gate timed out')
            return real_import(data, filename)

        with patch('python_server.app.import_file', gated_import):
            task = asyncio.create_task(self.call('editor', 'POST', '/upload', data=self.upload_form(b'secret upload', 'revoked.txt')))
            try:
                self.assertTrue(await asyncio.to_thread(entered.wait, 3))
                self.assertEqual((await self.call('owner', 'DELETE', f"/teams/{self.team}/members/{self.ids['editor']}")).status, 200)
            finally:
                release.set()
            res = await task
        self.assertEqual(res.status, 403)
        self.assertEqual(self.files_on_disk(), [])
        self.assertEqual(quota.usage(self.service.db, self.ids['editor'])['usedBytes'], before_used)
        self.assertEqual(self.service.db.one('SELECT count(*) c FROM files WHERE team_id=?', (self.team,))['c'], before_files)

        # Case 2: owner session logged out during import_file.
        entered.clear(); release.clear()
        with patch('python_server.app.import_file', gated_import):
            task = asyncio.create_task(self.call('owner', 'POST', '/upload', data=self.upload_form(b'logout upload', 'out.txt')))
            try:
                self.assertTrue(await asyncio.to_thread(entered.wait, 3))
                self.assertEqual((await self.call('owner', 'POST', '/auth/logout', json={})).status, 200)
            finally:
                release.set()
            res = await task
        self.assertEqual(res.status, 401)
        self.assertEqual(self.files_on_disk(), [])
        self.assert_storage_consistent('owner')

    async def test_upload_parent_deleted_mid_operation(self):
        folder_res = await self.call('owner', 'POST', '/files', json={'teamId': self.team, 'type': 'folder', 'name': 'Target'})
        self.assertEqual(folder_res.status, 200)
        folder_id = (await folder_res.json())['id']
        entered, release = threading.Event(), threading.Event()
        real_import = app_mod.import_file

        def gated_import(data, filename):
            entered.set()
            release.wait(5)
            return real_import(data, filename)

        with patch('python_server.app.import_file', gated_import):
            task = asyncio.create_task(self.call('editor', 'POST', '/upload', data=self.upload_form(b'in folder', 'f.txt', parent_id=folder_id)))
            try:
                self.assertTrue(await asyncio.to_thread(entered.wait, 3))
                self.assertEqual((await self.call('owner', 'PATCH', f'/files/{folder_id}', json={'deleted': True})).status, 200)
            finally:
                release.set()
            res = await task
        self.assertEqual(res.status, 403)
        self.assertEqual(self.files_on_disk(), [])
        self.assert_storage_consistent('editor')

    async def test_upload_disk_failure_and_commit_failure_recovery(self):
        before_used = quota.usage(self.service.db, self.ids['editor'])['usedBytes']

        # 1) Disk full (ENOSPC) during atomic temp write.
        with patch('python_server.app._write_file_atomic', side_effect=OSError(errno.ENOSPC, 'No space left on device')):
            res = await self.call('editor', 'POST', '/upload', data=self.upload_form(b'disk full', 'full.txt'))
        self.assertEqual(res.status, 507)
        self.assertEqual(self.files_on_disk(), [])
        self.assertEqual(quota.usage(self.service.db, self.ids['editor'])['usedBytes'], before_used)
        self.assertFalse(self.service.db.conn.in_transaction)

        # 2) DB COMMIT fails with SQLITE_FULL -> connection must NOT stay stuck in_transaction.
        real_execute = self.service.db.conn.execute
        fail_commit = {'armed': True}

        class WrappedConn:
            def __getattr__(self, name):
                return getattr(self.inner, name)
            def __init__(self, inner):
                self.inner = inner
            def execute(self, sql, *args):
                if fail_commit['armed'] and sql == 'COMMIT':
                    fail_commit['armed'] = False
                    raise sqlite3.OperationalError('database or disk is full')
                return real_execute(sql, *args)

        orig_conn = self.service.db.conn
        self.service.db.conn = WrappedConn(orig_conn)
        try:
            res = await self.call('editor', 'POST', '/upload', data=self.upload_form(b'commit full', 'cfull.txt'))
        finally:
            self.service.db.conn = orig_conn
        self.assertEqual(res.status, 507)
        self.assertFalse(self.service.db.conn.in_transaction)
        self.assertEqual(self.files_on_disk(), [])
        self.assertEqual(quota.usage(self.service.db, self.ids['editor'])['usedBytes'], before_used)

        # Subsequent write succeeds cleanly because transaction was rolled back.
        ok = await self.call('editor', 'POST', '/upload', data=self.upload_form(b'after recovery', 'ok.txt'))
        self.assertEqual(ok.status, 200)
        self.assertEqual(len(self.files_on_disk()), 1)
        self.assert_storage_consistent('editor')

        # 3) Transaction trigger rejects quota even if pre-check is bypassed -> file cleaned up.
        with patch('python_server.quota.check_fit', return_value=True):
            used_now = quota.usage(self.service.db, self.ids['editor'])['usedBytes']
            self.service.db.execute('INSERT INTO account_storage(owner,cap) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET cap=excluded.cap',
                                    (self.ids['editor'], used_now + 10))
            res = await self.call('editor', 'POST', '/upload', data=self.upload_form(b'exceed trigger', 'trig.txt'))
        self.assertEqual(res.status, 507)
        self.assertEqual(len(self.files_on_disk()), 1)
        self.assertEqual(quota.usage(self.service.db, self.ids['editor'])['usedBytes'], used_now)

        # 4) Deferred cleanup when unlink fails + temp file cleanup on restart.
        self.service.db.execute('UPDATE account_storage SET cap=0 WHERE owner=?', (self.ids['editor'],))
        with patch('python_server.quota.check_fit', return_value=True):
            self.service.db.execute('UPDATE account_storage SET cap=? WHERE owner=?', (used_now + 5, self.ids['editor']))
            orig_unlink = Path.unlink
            def fail_unlink(path_self, missing_ok=False):
                if path_self.name.endswith('-original.txt'):
                    raise OSError(errno.EROFS, 'Read-only filesystem')
                return orig_unlink(path_self, missing_ok=missing_ok)
            with patch.object(Path, 'unlink', fail_unlink):
                res = await self.call('editor', 'POST', '/upload', data=self.upload_form(b'orphan test', 'orphan.txt'))
        self.assertEqual(res.status, 507)
        discarded = self.service.db.all('SELECT path FROM discarded_files')
        self.assertEqual(len(discarded), 1)
        temp_leftover = self.data_dir / 'files' / 'stale.upload.tmp'
        temp_leftover.write_bytes(b'partial')
        reopened = Database(self.data_dir)
        try:
            self.assertEqual(reopened.all('SELECT path FROM discarded_files'), [])
            self.assertFalse(temp_leftover.exists())
            self.assertFalse(Path(discarded[0]['path']).exists())
        finally:
            reopened.close()

    async def test_upload_cancellation_leaves_no_orphan_file(self):
        # Cancel before os.replace runs: worker thread must see cancellation and leave no temp/final file.
        started = threading.Event()
        release = threading.Event()
        real_fsync = os.fsync

        def delayed_fsync(fd):
            started.set()
            release.wait(5)
            return real_fsync(fd)

        with patch('python_server.app.os.fsync', delayed_fsync):
            task = asyncio.create_task(self.call('editor', 'POST', '/upload', data=self.upload_form(b'cancel me', 'cancel.txt')))
            self.assertTrue(await asyncio.to_thread(started.wait, 3))
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
            # Allow server to observe the closed client connection while fsync is blocked.
            await asyncio.sleep(0.15)
            release.set()
            for _ in range(50):
                if not self.files_on_disk():
                    break
                await asyncio.sleep(0.02)
        self.assertEqual(self.files_on_disk(), [])
        self.assertEqual(self.service.db.all('SELECT id FROM files WHERE name=?', ('cancel',)), [])
        self.assert_storage_consistent('editor')

        # Also verify direct cancellation of _write_file_atomic's coroutine path cleans up.
        cancel_ev = threading.Event()
        state = {'placed': False}
        lock = threading.Lock()
        cancel_ev.set()
        target = (self.data_dir / 'files' / 'never-placed-original.txt').resolve()
        placed = _write_file_atomic(target, b'ignored', self.data_dir / 'files', cancel_ev, state, lock)
        self.assertFalse(placed)
        self.assertFalse(state['placed'])
        self.assertEqual(self.files_on_disk(), [])

    async def test_concurrent_uploads_respect_account_quota(self):
        # Measure one upload payload size, then allow exactly one of three concurrent uploads.
        probe = await self.call('editor', 'POST', '/upload', data=self.upload_form(b'quota-payload-1234', 'probe.txt'))
        self.assertEqual(probe.status, 200)
        probe_file = await probe.json()
        one_size = quota.usage(self.service.db, self.ids['editor'])['usedBytes']
        self.assertEqual((await self.call('editor', 'PATCH', f"/files/{probe_file['id']}", json={'deleted': True})).status, 200)
        self.assertEqual((await self.call('editor', 'DELETE', f"/files/{probe_file['id']}")).status, 200)
        cap = one_size + 32
        self.service.db.execute(
            'INSERT INTO account_storage(owner,cap) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET cap=excluded.cap',
            (self.ids['editor'], cap),
        )
        # Synchronize all three uploads inside import_file so they all pass pre-checks together.
        barrier = threading.Barrier(3, timeout=5)
        real_import = app_mod.import_file

        def sync_import(data, filename):
            barrier.wait()
            return real_import(data, filename)

        with patch('python_server.app.import_file', sync_import):
            results = await asyncio.gather(*(
                self.call('editor', 'POST', '/upload', data=self.upload_form(b'quota-payload-1234', f'c{i}.txt'))
                for i in range(3)
            ))
        statuses = sorted(r.status for r in results)
        self.assertEqual(statuses, [200, 507, 507])
        self.assertEqual(len(self.files_on_disk()), 1)
        used = quota.usage(self.service.db, self.ids['editor'])['usedBytes']
        self.assertLessEqual(used, cap)
        self.assert_storage_consistent('editor')

    async def test_personal_sync_validation_quota_occ_and_revocation(self):
        owner_id = self.ids['editor']
        baseline_used = quota.usage(self.service.db, owner_id)['usedBytes']
        doc_id = 'personal-11111111-1111-4111-8111-111111111111'
        update_b64, doc_a = make_personal_update('Cloud Note', 'alpha')

        # Validation errors return JSON with expected HTTP statuses.
        res = await self.call('editor', 'POST', f'/personal/{doc_id}', json={
            'owner': owner_id, 'team': self.team, 'kind': 'python', 'update': '!!!not-b64!!!',
        })
        self.assertEqual(res.status, 400)
        self.assertIn('application/json', res.headers.get('Content-Type', ''))
        res = await self.call('editor', 'POST', f'/personal/{doc_id}', json={
            'owner': owner_id, 'team': self.team, 'kind': 'python',
            'update': base64.b64encode(b'\xff\xff\xff').decode(),
        })
        self.assertEqual(res.status, 400)
        res = await self.call('editor', 'POST', f'/personal/{doc_id}', json={
            'owner': owner_id, 'team': self.team, 'kind': 'python',
            'update': update_b64, 'vector': base64.b64encode(b'\xff\xff').decode(),
        })
        self.assertEqual(res.status, 400)

        # Initial upload succeeds and charges account quota.
        res = await self.call('editor', 'POST', f'/personal/{doc_id}', json={
            'owner': owner_id, 'team': self.team, 'kind': 'python', 'update': update_b64,
        })
        self.assertEqual(res.status, 200)
        body = await res.json()
        self.assertEqual(body['revision'], 1)
        self.assert_storage_consistent('editor')

        # Simulate concurrent external write from another connection while client A prepares its update.
        second_update_doc = Doc()
        second_update_doc.apply_update(doc_a.get_update())
        with second_update_doc.transaction():
            second_update_doc.get('source', type=Text).insert(5, ' + deviceB')
        update_b = second_update_doc.get_update(doc_a.get_state())

        first_update_doc = Doc()
        first_update_doc.apply_update(doc_a.get_update())
        with first_update_doc.transaction():
            first_update_doc.get('source', type=Text).insert(0, 'deviceA + ')
        update_a_b64 = base64.b64encode(first_update_doc.get_update(doc_a.get_state())).decode()

        orig_tx = self.service.db.transaction
        injected = {'done': False}

        def tx_with_concurrent_writer():
            if not injected['done']:
                injected['done'] = True
                other = sqlite3.connect(self.data_dir / 'togedoc.sqlite', isolation_level=None)
                try:
                    other.execute('BEGIN IMMEDIATE')
                    cur = other.execute('SELECT state, revision FROM replicas WHERE owner=? AND id=?', (owner_id, doc_id)).fetchone()
                    merged_b = Doc()
                    merged_b.apply_update(cur[0])
                    merged_b.apply_update(update_b)
                    other.execute('UPDATE replicas SET state=?, revision=? WHERE owner=? AND id=?',
                                  (merged_b.get_update(), cur[1] + 1, owner_id, doc_id))
                    other.execute('COMMIT')
                finally:
                    other.close()
            return orig_tx()

        with patch.object(self.service.db, 'transaction', tx_with_concurrent_writer):
            res = await self.call('editor', 'POST', f'/personal/{doc_id}', json={
                'owner': owner_id, 'team': self.team, 'kind': 'python', 'update': update_a_b64,
            })
        self.assertEqual(res.status, 200)
        occ_body = await res.json()
        self.assertEqual(occ_body['revision'], 3)
        final_row = self.service.db.one('SELECT state FROM replicas WHERE owner=? AND id=?', (owner_id, doc_id))
        final_doc = Doc()
        final_doc.apply_update(final_row['state'])
        final_text = str(final_doc.get('source', type=Text))
        self.assertIn('deviceA', final_text)
        self.assertIn('deviceB', final_text)
        self.assert_storage_consistent('editor')

        # Over-quota growth returns 507 JSON and leaves stored replica & quota untouched.
        used = quota.usage(self.service.db, owner_id)['usedBytes']
        self.service.db.execute(
            'INSERT INTO account_storage(owner,cap) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET cap=excluded.cap',
            (owner_id, used),
        )
        grow_doc = Doc()
        grow_doc.apply_update(final_row['state'])
        with grow_doc.transaction():
            grow_doc.get('source', type=Text).insert(0, 'x' * 500)
        grow_b64 = base64.b64encode(grow_doc.get_update(final_doc.get_state())).decode()
        res = await self.call('editor', 'POST', f'/personal/{doc_id}', json={
            'owner': owner_id, 'team': self.team, 'kind': 'python', 'update': grow_b64,
        })
        self.assertEqual(res.status, 507)
        self.assertEqual(quota.usage(self.service.db, owner_id)['usedBytes'], used)
        self.assert_storage_consistent('editor')

        # Reset cap, mark trashed, and verify concurrent DELETE prevents resurrection.
        self.service.db.execute('UPDATE account_storage SET cap=0 WHERE owner=?', (owner_id,))
        trash_doc = Doc()
        trash_doc.apply_update(final_row['state'])
        with trash_doc.transaction():
            trash_doc.get('file-meta', type=Map)['deleted'] = True
        trash_b64 = base64.b64encode(trash_doc.get_update(final_doc.get_state())).decode()
        self.assertEqual((await self.call('editor', 'POST', f'/personal/{doc_id}', json={
            'owner': owner_id, 'team': self.team, 'kind': 'python', 'update': trash_b64,
        })).status, 200)

        deleted_concurrently = {'done': False}
        def tx_with_concurrent_delete():
            if not deleted_concurrently['done']:
                deleted_concurrently['done'] = True
                other = sqlite3.connect(self.data_dir / 'togedoc.sqlite', isolation_level=None)
                try:
                    other.execute('BEGIN IMMEDIATE')
                    other.execute("UPDATE replicas SET state=NULL,name='',revision=revision+1 WHERE owner=? AND id=? AND trashed=1",
                                  (owner_id, doc_id))
                    other.execute('COMMIT')
                finally:
                    other.close()
            return orig_tx()

        with patch.object(self.service.db, 'transaction', tx_with_concurrent_delete):
            res = await self.call('editor', 'POST', f'/personal/{doc_id}', json={
                'owner': owner_id, 'team': self.team, 'kind': 'python', 'update': grow_b64,
            })
        self.assertEqual(res.status, 200)
        self.assertEqual(await res.json(), {'removed': True})
        self.assertIsNone(self.service.db.one('SELECT state FROM replicas WHERE owner=? AND id=?', (owner_id, doc_id))['state'])
        self.assertEqual(quota.usage(self.service.db, owner_id)['usedBytes'], baseline_used)
        self.assert_storage_consistent('editor')

        # Concurrent restore beats DELETE: DELETE must return 409 and keep the restored replica.
        doc_id_r = 'personal-33333333-3333-4333-8333-333333333333'
        trash_init_b64, trash_init_doc = make_personal_update('Trash Then Restore', 'keep me', deleted=True)
        self.assertEqual((await self.call('editor', 'POST', f'/personal/{doc_id_r}', json={
            'owner': owner_id, 'team': self.team, 'kind': 'python', 'update': trash_init_b64,
        })).status, 200)
        restore_once = {'done': False}
        def tx_with_concurrent_restore():
            if not restore_once['done']:
                restore_once['done'] = True
                other = sqlite3.connect(self.data_dir / 'togedoc.sqlite', isolation_level=None)
                try:
                    other.execute('BEGIN IMMEDIATE')
                    other.execute('UPDATE replicas SET trashed=0,revision=revision+1 WHERE owner=? AND id=?',
                                  (owner_id, doc_id_r))
                    other.execute('COMMIT')
                finally:
                    other.close()
            return orig_tx()
        with patch.object(self.service.db, 'transaction', tx_with_concurrent_restore):
            res = await self.call('editor', 'DELETE', f'/personal/{doc_id_r}', json={
                'owner': owner_id, 'team': self.team, 'kind': 'python',
            })
        self.assertEqual(res.status, 409)
        self.assertIsNotNone(self.service.db.one('SELECT state FROM replicas WHERE owner=? AND id=?', (owner_id, doc_id_r))['state'])
        self.assert_storage_consistent('editor')

        # Membership revoked while DELETE request body is being read -> 403 JSON, replica retained.
        self.service.db.execute('UPDATE replicas SET trashed=1 WHERE owner=? AND id=?', (owner_id, doc_id_r))
        real_read = app_mod.personal._read_payload
        async def revoking_delete_read(req, svc, max_bytes):
            payload = await real_read(req, svc, max_bytes)
            await self.call('owner', 'DELETE', f"/teams/{self.team}/members/{owner_id}")
            return payload
        with patch('python_server.personal._read_payload', revoking_delete_read):
            res = await self.call('editor', 'DELETE', f'/personal/{doc_id_r}', json={
                'owner': owner_id, 'team': self.team, 'kind': 'python',
            })
        self.assertEqual(res.status, 403)
        self.assertIsNotNone(self.service.db.one('SELECT state FROM replicas WHERE owner=? AND id=?', (owner_id, doc_id_r))['state'])
        self.assert_storage_consistent('editor')

        # Membership revoked before POST commits -> 403 JSON, no write.
        doc_id2 = 'personal-22222222-2222-4222-8222-222222222222'
        res = await self.call('editor', 'POST', f'/personal/{doc_id2}', json={
            'owner': owner_id, 'team': self.team, 'kind': 'python', 'update': update_b64,
        })
        self.assertEqual(res.status, 403)
        self.assertIsNone(self.service.db.one('SELECT 1 FROM replicas WHERE owner=? AND id=?', (owner_id, doc_id2)))
        self.assert_storage_consistent('editor')

    async def test_collab_bad_update_isolation_and_autosave_shrink_under_quota(self):
        created = await (await self.call('owner', 'POST', '/files', json={
            'teamId': self.team, 'type': 'python', 'name': 'Collab Test',
            'initialContent': {'source': 'A' * 4000},
        })).json()
        file_id = created['id']
        # Seed a baseline version so versions + file are near quota.
        self.assertEqual((await self.call('owner', 'POST', f'/files/{file_id}/versions', json={'label': 'base'})).status, 200)
        used = quota.usage(self.service.db, self.ids['owner'])['usedBytes']
        self.service.db.execute(
            'INSERT INTO account_storage(owner,cap) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET cap=excluded.cap',
            (self.ids['owner'], used),
        )
        # Enable auto_save on the file.
        self.service.db.execute('UPDATE files SET auto_save=1 WHERE id=?', (file_id,))

        token_owner = self.cookies['owner']['togedoc_session']
        token_editor = self.cookies['editor']['togedoc_session']
        url = f'/collab/{file_id}?save=1'
        async with self.client.ws_connect(url, headers={'Cookie': 'togedoc_session=' + token_owner}) as ws_owner, \
                   self.client.ws_connect(url, headers={'Cookie': 'togedoc_session=' + token_editor}) as ws_editor:
            await ws_owner.receive_bytes(timeout=3)
            await ws_owner.receive_bytes(timeout=3)
            await ws_editor.receive_bytes(timeout=3)
            await ws_editor.receive_bytes(timeout=3)

            # Corrupt CRDT update from editor only closes editor (1002), leaving owner's room intact.
            await ws_editor.send_bytes(encode_sync_update(b'\xff\xff\xff'))
            frame = await ws_editor.receive(timeout=3)
            self.assertEqual((frame.type, frame.data), (WSMsgType.CLOSE, 1002))

            # Force next auto_save to attempt a version snapshot, then shrink document under tight quota
            # (content shrinks 4000 -> 3800 so body-only fits, while adding a 3800-byte snapshot exceeds cap).
            room = self.service.collab.rooms[file_id]
            room.last_version = 0
            delta_doc = Doc()
            delta_doc.apply_update(room.doc.get_update())
            with delta_doc.transaction():
                text = delta_doc.get('source', type=Text)
                del text[3800:]
            shrink_update = delta_doc.get_update(room.doc.get_state())
            await ws_owner.send_bytes(encode_sync_update(shrink_update))
            # Wait for broadcast/status frames and verify content saved without deadlocking.
            for _ in range(5):
                try:
                    await ws_owner.receive_bytes(timeout=0.3)
                except TimeoutError:
                    break
            saved = self.service.db.one('SELECT content FROM files WHERE id=?', (file_id,))
            self.assertEqual(len(json.loads(saved['content'])['source']), 3800)
            self.assertFalse(room.dirty)
            # Confirm the fallback skipped creating an automatic version snapshot.
            version_count = self.service.db.one('SELECT count(*) c FROM versions WHERE file_id=?', (file_id,))['c']
            self.assertEqual(version_count, 1)
            self.assert_storage_consistent('owner')

            # Session revoked externally in DB -> next message closes socket with 4003.
            self.service.db.execute('UPDATE users SET session_epoch=session_epoch+1 WHERE id=?', (self.ids['owner'],))
            await ws_owner.send_bytes(b'\x04\x00\x01')
            frame = await ws_owner.receive(timeout=3)
            self.assertEqual((frame.type, frame.data), (WSMsgType.CLOSE, 4003))

        # Direct save() re-validates editor permission and rejects revoked editor without mutating DB.
        doc_res = await self.call('editor', 'GET', f'/files/{file_id}')
        self.assertEqual(doc_res.status, 200)
        file_row = self.service.db.one('SELECT * FROM files WHERE id=?', (file_id,))
        room = self.service.collab.room(file_row)
        room.dirty = True
        self.service.db.execute('DELETE FROM members WHERE team_id=? AND user_id=?', (self.team, self.ids['editor']))
        with self.assertRaises(AccessRevoked):
            self.service.collab.save(room, self.ids['editor'], version='should fail')
        self.assertTrue(room.dirty)
