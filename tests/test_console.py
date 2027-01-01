import os
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

from aiohttp.test_utils import TestClient, TestServer
from python_server import admin, settings
from python_server.app import create_app, Service
from python_server.db import uid, now


class ConsoleAccess(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.origin = 'http://127.0.0.1:5180'
        self.root = Path(work.name)
        env = patch.dict(os.environ, {'DATA_DIR': work.name, 'APP_ORIGIN': self.origin,
                                     'ORGANIZATION_NAME': 'Organization A'}, clear=True)
        env.start()
        self.addCleanup(env.stop)
        self.app = create_app()
        self.service = next(r.handler.__self__ for r in self.app.router.routes()
                            if isinstance(getattr(r.handler, '__self__', None), Service))
        self.client = TestClient(TestServer(self.app))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)
        self.headers = {'Origin': self.origin, 'X-Togedoc-Console': '1'}

    def issue(self, revoke=False):
        with self.service.db.transaction():
            return admin.issue(self.service.db.conn, revoke)

    async def invoke(self, action, headers=None, **extras):
        return await self.client.post(admin.API, headers=self.headers if headers is None else headers,
                                      json=dict(action=action, **extras))

    async def test_authorization_csrf_scope_and_lifetime(self):
        code = self.issue()
        for headers in ({}, {'Origin': self.origin}, {**self.headers, 'Origin': 'https://different.example.org'},
                        {**self.headers, 'Sec-Fetch-Site': 'cross-site'}):
            self.assertEqual((await self.invoke('login', code=code, headers=headers)).status, 403)
        self.assertEqual((await self.invoke('overview')).status, 401)
        response = await self.invoke('login', code=code)
        self.assertEqual(response.status, 200)
        cookie = response.cookies[admin.COOKIE]
        self.assertTrue(cookie['httponly'])
        self.assertEqual(cookie['samesite'], 'Strict')
        self.assertEqual(cookie['path'], admin.API)
        self.assertEqual(response.headers['Cache-Control'], 'no-store')
        self.assertEqual((await self.invoke('login', code=code)).status, 401)
        self.assertEqual((await self.invoke('overview')).status, 200)
        self.assertEqual((await self.invoke('configure_github')).status, 400)
        self.assertEqual((await self.client.get('/api/me')).status, 401)
        self.assertEqual((await self.client.get('/admin/api')).status, 404)
        self.assertEqual((await self.invoke('logout')).status, 200)
        self.assertEqual((await self.invoke('accounts')).status, 401)
        stale = self.issue()
        self.issue()
        self.assertEqual((await self.invoke('login', code=stale)).status, 401)
        code = self.issue()
        self.service.db.execute('UPDATE console_access SET expires=0')
        self.assertEqual((await self.invoke('login', code=code)).status, 401)
        await self.invoke('login', code=self.issue())
        self.issue(revoke=True)
        self.assertEqual((await self.invoke('overview')).status, 401)

    async def test_regular_accounts_cannot_administer_site(self):
        db = self.service.db
        user = dict(id=uid(), name='Fixture', email='fixture@example.org', created_at=now())
        db.insert('users',user)
        self.service.create_team(user['id'],'Group')
        login = self.service.session(db.one('SELECT * FROM users WHERE id=?', (user['id'],)))
        self.client.session.cookie_jar.update_cookies(login.cookies)
        self.assertEqual((await self.client.get('/api/me')).status, 200)
        self.assertEqual((await self.invoke('accounts')).status, 401)
        self.assertEqual((await self.invoke('maintenance',args={'enabled':True})).status, 401)
        await self.invoke('login', code=self.issue())
        data = (await (await self.invoke('overview')).json())['value']
        self.assertEqual(data['organization'],'Organization A')
        self.assertEqual(data['registered'],1)
        self.assertNotIn('email',data)
        accounts = (await (await self.invoke('accounts')).json())['value']
        self.assertEqual(len(accounts),1)
        self.assertNotIn('password',accounts[0])
        for invalid in ({'id':user['id'],'mib':-1}, {'id':user['id'],'mib':False}, {'id':[],'mib':2}):
            self.assertEqual((await self.invoke('account_limit',args=invalid)).status,400)
        for action, args in [('account_limit',{'mib':16}), ('revoke',{}), ('disable',{}), ('enable',{})]:
            res=await self.invoke(action,args={'id':user['id'],**args})
            self.assertEqual(res.status,200)
        self.assertEqual((await self.client.get('/api/me')).status, 401)
        member=(await (await self.invoke('accounts')).json())['value'][0]
        self.assertEqual(member['effectiveCap'],16*1048576)
        self.assertFalse(member['disabled'])
        self.assertEqual((await self.invoke('registration',args={'mode':'unknown'})).status,400)
        self.assertEqual((await self.invoke('backup')).status,200)
        self.assertEqual(len(list((self.root/'owner-backups').glob('*.sqlite'))),1)

    def test_organization_name_and_origin(self):
        with patch.dict(os.environ, {'ORGANIZATION_NAME': 'a\nb'}):
            with self.assertRaises(ValueError):
                settings.organization_name()
        with patch.dict(os.environ, {'ORGANIZATION_NAME': '   '}):
            self.assertEqual(settings.organization_name(),'Togedoc')
