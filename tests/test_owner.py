import base64
import json
import os
import secrets
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer
from nacl.public import Box, PrivateKey
from python_server.app import create_app
from python_server.owner import pair


class OwnerTest(unittest.IsolatedAsyncioTestCase):
    async def test_management_lifecycle(self):
        with tempfile.TemporaryDirectory() as data, patch.dict(os.environ,{'REGISTRATION_MODE':'legacy', 'DATA_DIR':data,'DEMO_ENABLED':'false'}):
            owner=PrivateKey.generate()
            public=base64.b64encode(bytes(owner.public_key)).decode()
            pair(data,public)
            config=json.loads((Path(data)/'owner-pair.json').read_text())
            box=Box(owner,PrivateKey(base64.b64decode(config['server'])).public_key)
            async with TestClient(TestServer(create_app())) as c:
                def packet(action,args):
                    return bytes(box.encrypt(json.dumps(dict(purpose='owner-request-v1',id=secrets.token_hex(16),time=int(time.time()),action=action,args=args)).encode()))
                async def command(action,**args):
                    response=await c.post('/owner/control',data=packet(action,args))
                    self.assertEqual(response.status,200)
                    result=json.loads(box.decrypt(await response.read()))
                    self.assertEqual(result['purpose'],'owner-response-v1')
                    return result['value']
                self.assertEqual((await c.post('/owner/control',data=b'bad')).status,403)
                replay=packet('status',{})
                self.assertEqual((await c.post('/owner/control',data=replay)).status,200)
                self.assertEqual((await c.post('/owner/control',data=replay)).status,409)
                login={'email':'fixture@example.invalid','password':secrets.token_hex(16),'name':'控制台验证'}
                user=(await (await c.post('/api/auth/register',json=login)).json())['user']
                self.assertEqual((await command('accounts',query='fixture'))[0]['id'],user['id'])
                await command('disable',id=user['id'])
                self.assertEqual((await c.get('/api/me')).status,401)
                self.assertEqual((await c.post('/api/auth/login',json=login)).status,403)
                await command('enable',id=user['id'])
                self.assertEqual((await c.post('/api/auth/login',json=login)).status,200)
                await command('revoke',id=user['id'])
                self.assertEqual((await c.get('/api/me')).status,401)
                await command('invite_only',enabled=True)
                self.assertTrue((await (await c.get('/api/health')).json())['inviteOnly'])
                template={**login,'email':'invite1@example.invalid'}
                async def register(email,code=None):
                    req={**template,'email':email}
                    if code is not None:req['inviteCode']=code
                    return (await c.post('/api/auth/register',json=req)).status
                self.assertEqual(await register(template['email']),403)
                self.assertEqual(await register(template['email'],'invalid'),403)
                invite=await command('generate_invite')
                listed=await command('invites')
                self.assertTrue(listed['required'])
                self.assertNotIn(invite['code'],json.dumps(listed))
                import asyncio
                results=await asyncio.gather(register(template['email'],invite['code']),register('invite2@example.invalid',invite['code']))
                self.assertEqual(sorted(results),[200,403])
                self.assertEqual(await register('invite3@example.invalid',invite['code']),403)
                unused=await command('generate_invite')
                taken=template['email'] if results[0]==200 else 'invite2@example.invalid'
                self.assertEqual(await register(taken,unused['code']),409)
                self.assertEqual(await register('invite4@example.invalid',unused['code']),200)
                revoked=await command('generate_invite')
                await command('revoke_invite',id=revoked['id'])
                self.assertEqual(await register('invite5@example.invalid',revoked['code']),403)
                expired=await command('generate_invite')
                import sqlite3
                with sqlite3.connect(Path(data)/'togedoc.sqlite') as db:
                    db.execute("UPDATE registration_invites SET expires=0 WHERE id=?",(expired['id'],))
                self.assertEqual(await register('invite6@example.invalid',expired['code']),403)
                await command('invite_only',enabled=False)
                self.assertEqual(await register('open@example.invalid'),200)
                await command('registration_closed',enabled=True)
                self.assertEqual((await c.post('/api/auth/register',json=login)).status,403)
                await command('maintenance',enabled=True)
                self.assertEqual((await c.get('/')).status,503)
                self.assertEqual((await c.get('/api/health')).status,503)
                self.assertEqual((await command('status'))['website'],'维护中')
                await command('maintenance',enabled=False)
                self.assertEqual((await c.get('/api/health')).status,200)
                backup=await command('backup')
                self.assertTrue((Path(data)/'owner-backups'/backup['target']).is_file())
                self.assertEqual((await command('audit'))[0]['action'],'backup')
