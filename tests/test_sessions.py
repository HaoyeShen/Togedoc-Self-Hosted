import asyncio
import os
import tempfile
import time
import unittest
from unittest.mock import patch

import jwt
from aiohttp import WSMsgType
from aiohttp.test_utils import TestClient, TestServer
from python_server.app import create_app


class SessionTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        data = tempfile.TemporaryDirectory()
        self.addCleanup(data.cleanup)
        env = patch.dict(os.environ, {'DATA_DIR': data.name, 'REGISTRATION_MODE': 'legacy',
                                     'REGISTRATION_EMAIL_VERIFY': 'false', 'COOKIE_SECURE': 'false'})
        env.start()
        self.addCleanup(env.stop)
        app = create_app()
        self.client = TestClient(TestServer(app))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)
        self.service = next(r.handler.__self__ for r in app.router.routes()
                            if r.resource.canonical == '/api/me/profile')
        self.login = {'email': 'session@example.invalid', 'name': '会话测试', 'password': 'test-session-password'}
        registered = await self.client.post('/api/auth/register', json=self.login)
        self.token = registered.cookies['togedoc_session'].value
        self.account = (await registered.json())['user']['id']
        self.file = self.service.db.one("SELECT id FROM files WHERE type='word' AND owner_id=?", (self.account,))['id']

    def use(self, token):
        self.client.session.cookie_jar.update_cookies({'togedoc_session': token},
                                                     response_url=self.client.make_url('/'))

    async def connect(self):
        ws = await self.client.ws_connect('/collab/' + self.file)
        await ws.receive_bytes(timeout=3)
        self.addAsyncCleanup(ws.close)
        return ws

    async def closed(self, ws):
        frame = await ws.receive(timeout=4)
        self.assertEqual((frame.type, frame.data), (WSMsgType.CLOSE, 4003))

    async def test_logout_only_revokes_this_session(self):
        first = await self.connect()
        login = await self.client.post('/api/auth/login', json=self.login)
        other = login.cookies['togedoc_session'].value
        self.assertNotEqual(self.token, other)
        second = await self.connect()
        self.use(self.token)
        result, _ = await asyncio.gather(self.client.post('/api/auth/logout'), self.closed(first))
        self.assertEqual(result.status, 200)
        self.use(self.token)
        self.assertEqual((await self.client.get('/api/me')).status, 401)
        self.use(other)
        self.assertEqual((await self.client.get('/api/me')).status, 200)
        await second.send_bytes(b'\x03')
        self.assertEqual((await second.receive_bytes(timeout=3))[0], 1)

    async def test_legacy_session_and_idle_expiry(self):
        claims = jwt.decode(self.token, self.service.db.secret, algorithms=['HS256'])
        del claims['jti']
        legacy = jwt.encode(claims, self.service.db.secret, algorithm='HS256')
        self.use(legacy)
        self.assertEqual((await self.client.get('/api/me')).status, 200)
        self.assertEqual((await self.client.post('/api/auth/logout')).status, 200)
        self.use(legacy)
        self.assertEqual((await self.client.get('/api/me')).status, 401)
        claims['exp'] = int(time.time()) + 2
        self.use(jwt.encode(claims, self.service.db.secret, algorithm='HS256'))
        ws = await self.connect()
        await self.closed(ws)
        self.assertEqual((await self.client.get('/api/me')).status, 401)

    async def test_logout_is_persistent_across_restart(self):
        other = (await self.client.post('/api/auth/login', json=self.login)).cookies['togedoc_session'].value
        self.use(self.token)
        self.assertEqual((await self.client.post('/api/auth/logout')).status, 200)
        await self.client.close()
        self.client = TestClient(TestServer(create_app()))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)
        self.use(self.token)
        self.assertEqual((await self.client.get('/api/me')).status, 401)
        self.use(other)
        self.assertEqual((await self.client.get('/api/me')).status, 200)

    async def test_disabled_sessions_close_even_when_draft_save_fails(self):
        first = await self.connect()
        await self.client.post('/api/auth/login', json=self.login)
        second = await self.connect()
        room = self.service.collab.rooms[self.file]
        room.dirty = True
        with patch.object(self.service.collab, 'save', side_effect=OSError('fixture save failure')), self.assertLogs(level='ERROR'):
            await asyncio.gather(self.service.owner.command('disable', {'id': self.account}),
                                 self.closed(first), self.closed(second))
        self.assertEqual((await self.client.get('/api/me')).status, 401)
        await self.service.owner.command('enable', {'id': self.account})
        self.assertEqual((await self.client.get('/api/me')).status, 401)
