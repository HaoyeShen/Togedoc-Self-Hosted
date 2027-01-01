"""Regression tests for security headers, precompressed assets, compact listings,
format sanitization, owner maintenance resilience."""
import io
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from aiohttp import ClientSession, DummyCookieJar
from aiohttp.test_utils import TestClient, TestServer
from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

from python_server import app as app_mod
from python_server import formats, owner, quota


class AuditFixesTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        self.data_dir = self.base / 'data'
        self.dist_dir = self.base / 'dist'
        (self.dist_dir / 'assets').mkdir(parents=True)
        (self.dist_dir / 'index.html').write_text(
            '<!doctype html><script type="module" src="/assets/index-AbCd1234.js"></script>',
            encoding='utf-8',
        )
        raw_js = b'console.log("hello togedoc");\n' * 100
        (self.dist_dir / 'assets' / 'index-AbCd1234.js').write_bytes(raw_js)
        import gzip
        (self.dist_dir / 'assets' / 'index-AbCd1234.js.gz').write_bytes(gzip.compress(raw_js))
        (self.dist_dir / 'assets' / 'index-AbCd1234.js.br').write_bytes(b'BR_SENTINEL_BYTES')

        self.prev_env = {k: os.environ.get(k) for k in ('DATA_DIR', 'DIST_DIR', 'REGISTRATION_MODE', 'DEMO_ENABLED', 'COOKIE_SECURE', 'APP_ORIGIN')}
        os.environ['DATA_DIR'] = str(self.data_dir)
        os.environ['DIST_DIR'] = str(self.dist_dir)
        os.environ['REGISTRATION_MODE'] = 'legacy'
        os.environ['DEMO_ENABLED'] = 'true'
        os.environ['COOKIE_SECURE'] = 'false'
        os.environ.pop('APP_ORIGIN', None)

        self.app = app_mod.create_app()
        # Extract Service instance from health closure
        self.server = TestServer(self.app)
        self.client = TestClient(self.server, cookie_jar=DummyCookieJar())
        await self.client.start_server()

    async def asyncTearDown(self):
        await self.client.close()
        for k, v in self.prev_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self.temp.cleanup()

    async def register_user(self, name, email, password='Password123!'):
        res = await self.client.post('/api/auth/register', json={'name': name, 'email': email, 'password': password})
        self.assertEqual(res.status, 200, await res.text())
        cookie = res.cookies['togedoc_session'].value
        me = await (await self.client.get('/api/me', headers={'Cookie': f'togedoc_session={cookie}'})).json()
        return cookie, me['user']['id'], me['teams'][0]['id']

    async def test_security_headers_and_precompressed_static_assets(self):
        home = await self.client.get('/')
        self.assertEqual(home.status, 200)
        self.assertEqual(home.headers.get('X-Content-Type-Options'), 'nosniff')
        self.assertEqual(home.headers.get('X-Frame-Options'), 'DENY')
        self.assertEqual(home.headers.get('Referrer-Policy'), 'no-referrer')
        self.assertIn("frame-ancestors 'none'", home.headers.get('Content-Security-Policy', ''))
        self.assertIn("img-src 'self' data: blob:", home.headers.get('Content-Security-Policy', ''))

        # Negotiates .br when Accept-Encoding includes br (auto_decompress=False avoids optional client Brotli lib)
        async with ClientSession(auto_decompress=False) as raw_client:
            async with raw_client.get(
                self.server.make_url('/assets/index-AbCd1234.js'),
                headers={'Accept-Encoding': 'gzip, deflate, br'},
            ) as br_res:
                self.assertEqual(br_res.status, 200)
                self.assertEqual(br_res.headers.get('Content-Encoding'), 'br')
                self.assertIn('javascript', br_res.headers.get('Content-Type', ''))
                self.assertEqual(await br_res.read(), b'BR_SENTINEL_BYTES')

        # Negotiates .gz when only gzip is accepted
        gz_res = await self.client.get(
            '/assets/index-AbCd1234.js',
            headers={'Accept-Encoding': 'gzip'},
        )
        self.assertEqual(gz_res.status, 200)
        self.assertEqual(gz_res.headers.get('Content-Encoding'), 'gzip')
        self.assertIn('hello togedoc', await gz_res.text())

    async def test_compact_listing_preview_and_member_email_privacy(self):
        c_owner, owner_id, team_id = await self.register_user('Owner', 'owner@example.com')
        c_viewer, viewer_id, _ = await self.register_user('Viewer', 'viewer@example.com')
        # Add viewer to owner's team via link
        link = await (await self.client.post(
            '/api/links',
            json={'teamId': team_id, 'role': 'view'},
            headers={'Cookie': f'togedoc_session={c_owner}'},
        )).json()
        join = await self.client.post(
            f"/api/links/{link['id']}/join",
            json={},
            headers={'Cookie': f'togedoc_session={c_viewer}'},
        )
        self.assertEqual(join.status, 200)

        # Create a Word doc with large text and a Sheet with Z99 cell
        big_word = {
            'type': 'doc',
            'content': [
                {'type': 'paragraph', 'content': [{'type': 'text', 'text': f'Paragraph {i}'}]}
                for i in range(50)
            ],
        }
        r_word = await self.client.post(
            '/api/files',
            json={'teamId': team_id, 'type': 'word', 'name': 'BigWord', 'initialContent': big_word},
            headers={'Cookie': f'togedoc_session={c_owner}'},
        )
        self.assertEqual(r_word.status, 200)
        word_id = (await r_word.json())['id']

        big_sheet = {'name': 'S1', 'rows': 50, 'columns': 20, 'cells': {'A1': 'Head', 'Z40': 'HiddenInPreview'}}
        r_sheet = await self.client.post(
            '/api/files',
            json={'teamId': team_id, 'type': 'sheet', 'name': 'BigSheet', 'initialContent': big_sheet},
            headers={'Cookie': f'togedoc_session={c_owner}'},
        )
        self.assertEqual(r_sheet.status, 200)
        sheet_id = (await r_sheet.json())['id']

        # Team listing returns compact previews (word <= 3 lines, sheet only A1:D4)
        listing = await (await self.client.get(
            f'/api/teams/{team_id}/files',
            headers={'Cookie': f'togedoc_session={c_owner}'},
        )).json()
        by_id = {item['id']: item for item in listing}
        self.assertEqual(
            [paragraph['content'][0]['text'] for paragraph in by_id[word_id]['preview']['content']],
            ['Paragraph 0', 'Paragraph 1', 'Paragraph 2'],
        )
        self.assertEqual(by_id[sheet_id]['preview']['cells'].get('A1'), 'Head')
        self.assertNotIn('Z40', by_id[sheet_id]['preview']['cells'])

        # Single-file endpoint still returns full preview
        full_sheet = await (await self.client.get(
            f'/api/files/{sheet_id}',
            headers={'Cookie': f'togedoc_session={c_owner}'},
        )).json()
        self.assertEqual(full_sheet['preview']['cells'].get('Z40'), 'HiddenInPreview')

        # Member list: viewer cannot see owner's email; owner can see viewer's email
        viewer_members = await (await self.client.get(
            f'/api/teams/{team_id}/members',
            headers={'Cookie': f'togedoc_session={c_viewer}'},
        )).json()
        vm_map = {m['id']: m for m in viewer_members}
        self.assertEqual(vm_map[owner_id]['email'], '')
        self.assertEqual(vm_map[viewer_id]['email'], 'viewer@example.com')

        owner_members = await (await self.client.get(
            f'/api/teams/{team_id}/members',
            headers={'Cookie': f'togedoc_session={c_owner}'},
        )).json()
        om_map = {m['id']: m for m in owner_members}
        self.assertEqual(om_map[viewer_id]['email'], 'viewer@example.com')

    def test_formats_link_sanitization_and_export_bounds(self):
        # 1) Create a docx with a javascript: hyperlink and an https: hyperlink
        doc = Document()
        p = doc.add_paragraph()
        for url, label in [('javascript:alert(1)', 'bad'), ('https://example.com', 'good')]:
            r_id = p.part.relate_to(
                url,
                'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink',
                is_external=True,
            )
            hl = OxmlElement('w:hyperlink')
            hl.set(qn('r:id'), r_id)
            run = OxmlElement('w:r')
            txt = OxmlElement('w:t')
            txt.text = label
            run.append(txt)
            hl.append(run)
            p._p.append(hl)
        buf = io.BytesIO()
        doc.save(buf)
        parsed = formats.import_word(buf.getvalue())
        dumped = json.dumps(parsed)
        self.assertNotIn('javascript:', dumped)
        self.assertIn('https://example.com', dumped)

        # 2) Export sheet with negative/huge freeze panes does not crash
        xlsx = formats.export_file('sheet', {
            'name': 'Test', 'cells': {'A1': '1'}, 'freezeCols': -5, 'freezeRows': 99999,
        })
        self.assertGreater(len(xlsx), 100)

        # 3) Export slide with NaN / negative image dimensions does not crash
        tiny_png = (
            'data:image/png;base64,'
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
        )
        pptx = formats.export_file('slide', {
            'slides': [{
                'id': 's1', 'title': 'Hi', 'subtitle': '', 'color': '#ffffff',
                'image': tiny_png, 'imageWidth': 'NaN', 'imageHeight': -10, 'imageX': 'inf', 'imageY': None,
            }],
        })
        self.assertGreater(len(pptx), 100)

    async def test_owner_maintenance_survives_disabled_owner_dirty_room(self):
        c_owner, owner_id, team_id = await self.register_user('MaintOwner', 'maint@example.com')
        created = await (await self.client.post(
            '/api/files',
            json={'teamId': team_id, 'type': 'python', 'name': 'MaintDoc', 'initialContent': {'source': 'x = 1'}},
            headers={'Cookie': f'togedoc_session={c_owner}'},
        )).json()
        file_id = created['id']

        # Grab service directly via route handler bound __self__
        service = None
        for route in self.app.router.routes():
            if hasattr(route.handler, '__self__') and isinstance(route.handler.__self__, app_mod.Service):
                service = route.handler.__self__
                break
        self.assertIsNotNone(service)

        # Open a dirty room in memory, then disable the owner & set quota to 0 so normal save would fail
        file_row = service.db.one('SELECT * FROM files WHERE id=?', (file_id,))
        room = service.collab.room(file_row)
        room.dirty = True
        service.db.execute('UPDATE users SET disabled=1 WHERE id=?', (owner_id,))
        service.db.execute(
            'INSERT INTO account_storage(owner,cap) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET cap=excluded.cap',
            (owner_id, 0),
        )
        res = await service.owner.command('maintenance', {'enabled': True})
        self.assertTrue(res['done'])
        self.assertTrue(service.owner.maintenance)
