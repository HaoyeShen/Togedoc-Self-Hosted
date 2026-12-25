import base64
import io
import os
import tempfile
import unittest
from unittest.mock import patch
from aiohttp.test_utils import TestClient,TestServer
from PIL import Image
from python_server.app import create_app


class ProfileTests(unittest.IsolatedAsyncioTestCase):
    async def test_update_and_verify(self):
        with tempfile.TemporaryDirectory() as data, patch.dict(os.environ,{'REGISTRATION_MODE':'legacy', 'DATA_DIR':data,'REGISTRATION_EMAIL_VERIFY':'false'}):
            app=create_app()
            svc=next(r.handler.__self__ for r in app.router.routes() if r.resource.canonical=='/api/me/profile')
            async with TestClient(TestServer(app)) as c:
                path='/api/me/profile'
                self.assertEqual((await c.post(path,json={'name':'未登录'})).status,401)
                password='a fixture password'
                for i in range(2):
                    await c.post('/api/auth/register',json={'email':f'u{i}@example.invalid','name':'原名','password':password})
                pic=io.BytesIO();Image.new('RGB',(32,32)).save(pic,'JPEG')
                avatar='data:image/jpeg;base64,'+base64.b64encode(pic.getvalue()).decode()
                self.assertEqual((await c.post(path,json={'name':'新姓名','avatar':avatar})).status,200)
                user=(await (await c.get('/api/me')).json())['user']
                self.assertEqual(user['name'],'新姓名');self.assertTrue(user['avatar'])
                self.assertEqual((await c.post(path,json={'email':'u0@example.invalid','password':password})).status,409)
                fields={'email':'changed@example.invalid','password':password}
                self.assertEqual((await c.post(path,json={**fields,'password':'wrong'})).status,403)
                svc.email_codes.enabled=True
                self.assertEqual((await c.post(path,json=fields)).status,400)
                with patch.object(svc.email_codes,'send') as send:
                    self.assertEqual((await c.post(path+'/email-code',json=fields)).status,200)
                    code=send.call_args.args[1]
                self.assertEqual((await c.post(path,json={**fields,'emailCode':code,'avatar':''})).status,200)
                self.assertFalse((await (await c.get(path)).json())['user']['avatar'])
                await c.post('/api/auth/logout',json={})
                self.assertEqual((await c.post('/api/auth/login',json={'email':'u1@example.invalid','password':password})).status,401)
                self.assertEqual((await (await c.post('/api/auth/login',json=fields)).json())['user']['id'],user['id'])
