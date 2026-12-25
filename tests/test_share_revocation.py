import asyncio
import os
import tempfile
import threading
import unittest
from unittest.mock import patch

from aiohttp import DummyCookieJar, WSMsgType
from aiohttp.test_utils import TestClient, TestServer

from python_server.app import create_app


class ShareRevocationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        data = tempfile.TemporaryDirectory()
        self.addCleanup(data.cleanup)
        env = patch.dict(os.environ, {'DATA_DIR': data.name, 'REGISTRATION_MODE': 'legacy',
                                     'REGISTRATION_EMAIL_VERIFY': 'false', 'COOKIE_SECURE': 'false'})
        env.start()
        self.addCleanup(env.stop)
        self.app = create_app()
        self.client = TestClient(TestServer(self.app), cookie_jar=DummyCookieJar())
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)
        self.service = next(r.handler.__self__ for r in self.app.router.routes()
                            if r.resource.canonical == '/api/me/profile')
        self.cookies = {}
        self.ids = {}
        for name in ('owner', 'member', 'guest'):
            result = await self.client.post('/api/auth/register', json={
                'email': name+'@example.invalid', 'name': name, 'password': 'fixture-password'})
            self.assertEqual(result.status, 200)
            self.ids[name] = (await result.json())['user']['id']
            self.cookies[name] = {'togedoc_session': result.cookies['togedoc_session'].value}
        me = await (await self.call('owner', 'GET', '/me')).json()
        self.team = me['teams'][0]['id']
        files = await (await self.call('owner', 'GET', '/teams/'+self.team+'/files')).json()
        self.docs = [f['id'] for f in files if f['type'] == 'word']
        self.doc = self.docs[0]
        self.grant = f'/files/{self.doc}/access/'+self.ids['member']
        self.membership = f'/teams/{self.team}/members/'+self.ids['member']

    async def call(self, user, method, path, **options):
        return await self.client.request(method, '/api'+path, cookies=self.cookies[user], **options)

    async def invite(self, user='owner', *, file=None, role='edit'):
        target = {'fileId': file} if file else {'teamId': self.team}
        result = await self.call(user, 'POST', '/links', json={**target, 'role': role})
        self.assertEqual(result.status, 200)
        return '/links/'+(await result.json())['id']

    async def join(self, user, link, status=200):
        self.assertEqual((await self.call(user, 'POST', link+'/join')).status, status)

    async def test_document_downgrade_and_fresh_invitation(self):
        original = await self.invite(file=self.doc)
        await self.join('member', original)
        delegated = await self.invite('member', file=self.doc)
        result = await self.call('owner', 'PATCH', self.grant, json={'role': 'view'})
        self.assertEqual(result.status, 200)
        self.assertEqual((await self.call('member', 'GET', original)).status, 404)
        await self.join('member', original, 404)
        doc = await (await self.call('member', 'GET', '/files/'+self.doc)).json()
        self.assertEqual(doc['permission'], 'view')
        await self.join('guest', original)
        fresh = await self.invite(file=self.doc)
        await self.join('member', fresh)
        await self.join('guest', delegated, 404)
        self.assertEqual((await self.call('owner', 'DELETE', self.grant)).status, 200)
        self.assertEqual((await self.call('member', 'GET', '/files/'+self.doc)).status, 403)
        await self.join('member', fresh, 404)
        await self.join('member', await self.invite(file=self.doc, role='view'))
        self.assertEqual((await self.call('guest', 'GET', '/files/'+self.doc)).status, 200)

    async def test_team_removal_closes_every_open_room_and_allows_reinvitation(self):
        team_link = await self.invite()
        file_link = await self.invite(file=self.doc)
        await self.join('member', team_link)
        await self.join('member', file_link)
        self.assertIsNone(self.service.db.one('SELECT 1 FROM access WHERE user_id=? AND file_id=?',
                                              (self.ids['member'], self.doc)))
        delegated = await self.invite('member', file=self.doc)
        sockets = []
        for doc in self.docs[:2]:
            token = self.cookies['member']['togedoc_session']
            ws = await self.client.ws_connect('/collab/'+doc, headers={'Cookie': 'togedoc_session='+token})
            await ws.receive_bytes(timeout=3)
            self.addAsyncCleanup(ws.close)
            sockets.append(ws)
        self.assertEqual(len(sockets), 2)
        result, *frames = await asyncio.gather(self.call('owner', 'DELETE', self.membership),
                                               *(ws.receive(timeout=4) for ws in sockets))
        self.assertEqual(result.status, 200)
        self.assertTrue(all((msg.type, msg.data) == (WSMsgType.CLOSE, 4003) for msg in frames))
        self.assertEqual((await self.call('member', 'GET', '/files/'+self.doc)).status, 403)
        for link in (team_link, file_link):
            await self.join('member', link, 404)
        await self.join('member', await self.invite())
        await self.join('guest', delegated, 404)
        await self.join('guest', team_link)

    async def test_link_preview_never_accepts_an_invitation(self):
        link = await self.invite(file=self.doc)
        for method in ('GET', 'HEAD'):
            self.assertEqual((await self.call('guest', method, link)).status, 200)
            self.assertEqual((await self.call('guest', 'GET', '/files/'+self.doc)).status, 403)
        await self.join('guest', link)

    async def test_independent_file_grant_and_administrator_invitations(self):
        await self.join('member', await self.invite(file=self.doc))
        file_link = await self.invite('member', file=self.doc)
        await self.join('member', await self.invite())
        self.assertEqual((await self.call('owner', 'PATCH', self.membership, json={'role': 'admin'})).status, 200)
        team_link = await self.invite('member')
        self.assertEqual((await self.call('owner', 'PATCH', self.membership, json={'role': 'editor'})).status, 200)
        await self.join('guest', team_link, 404)
        self.assertEqual((await self.call('owner', 'DELETE', self.membership)).status, 200)
        self.assertEqual((await self.call('member', 'GET', '/files/'+self.doc)).status, 200)
        await self.join('guest', file_link)
        await self.service.owner.command('disable', {'id': self.ids['member']})
        await self.service.owner.command('enable', {'id': self.ids['member']})
        await self.join('guest', file_link, 404)

    async def test_recheck_access_before_returning_export(self):
        await self.join('member', await self.invite(file=self.doc, role='view'))
        started, finish = threading.Event(), threading.Event()

        def export_fixture(*args):
            started.set()
            if not finish.wait(5):
                raise TimeoutError('fixture export did not finish')
            return b'fixture'

        with patch('python_server.app.export_file', export_fixture):
            task = asyncio.create_task(self.call('member', 'GET', f'/files/{self.doc}/download'))
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 3))
                self.assertEqual((await self.call('owner', 'DELETE', self.grant)).status, 200)
            finally:
                finish.set()
            result = await task
        self.assertEqual(result.status, 403)
