import os
import tempfile
import unittest
from unittest.mock import patch
from aiohttp.test_utils import TestClient, TestServer
from python_server.app import create_app
from python_server.email_codes import EmailCodes


class RegistrationVerificationTest(unittest.IsolatedAsyncioTestCase):
    async def test_email_challenge_and_account_creation(self):
        deliveries = {}
        with tempfile.TemporaryDirectory() as temp, patch.dict(os.environ, {
            'REGISTRATION_MODE':'legacy', 'DATA_DIR':temp, 'REGISTRATION_EMAIL_VERIFY':'true'
        }), patch.object(EmailCodes, 'send', staticmethod(deliveries.__setitem__)):
            async with TestClient(TestServer(create_app())) as api:
                user = dict(email='new@example.test',name='测试用户',password='temporary-example')
                async def request(action, **fields):
                    return (await api.post('/api/auth/' + action, json={**user, **fields})).status
                self.assertTrue((await (await api.get('/api/health')).json())['emailVerification'])
                self.assertEqual(await request('register'),400)
                self.assertEqual(await request('email-code'),200)
                code = deliveries[user['email']]
                self.assertEqual(await request('email-code'),429)
                self.assertEqual(await request('register', email='other@example.test', emailCode=code),400)
                self.assertEqual(await request('register', emailCode='abcdef'),400)
                self.assertEqual(await request('register', emailCode=code),200)
                self.assertEqual(await request('register', emailCode=code),409)
                usage = (await (await api.get('/api/me')).json())['storage']
                self.assertGreater(usage['usedBytes'],0)
                self.assertEqual(usage['limitLabel'],'无上限')
