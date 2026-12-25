import json
import os
import tempfile
import unittest
from unittest.mock import patch

from aiohttp import WSMsgType
from aiohttp.test_utils import TestClient, TestServer
from python_server.app import create_app
from python_server.collab import ProtocolError, Reader, SocketBudget, buffer, varuint


class CollaborationLimits(unittest.IsolatedAsyncioTestCase):
    def test_independent_message_and_byte_budgets_recover(self):
        budget = SocketBudget(0)
        self.assertTrue(budget.accept(16 * 1024**2, 0))
        self.assertTrue(budget.accept(16 * 1024**2, 0))
        self.assertFalse(budget.accept(1, 0))
        self.assertTrue(budget.accept(2 * 1024**2, 1))
        self.assertTrue(all(budget.accept(0, 1) for _ in range(179)))
        self.assertFalse(budget.accept(0, 1))
        self.assertTrue(budget.accept(32, 2))

    async def test_presence_identity_and_connection_error_isolation(self):
        with tempfile.TemporaryDirectory() as data, patch.dict(os.environ, {
                'DATA_DIR': data, 'REGISTRATION_MODE': 'legacy', 'DEMO_ENABLED': 'true',
                'COOKIE_SECURE': 'false', 'REGISTRATION_EMAIL_VERIFY': 'false'}):
            app = create_app()
            async with TestClient(TestServer(app)) as client:
                self.assertEqual((await client.post('/api/auth/demo', json={})).status, 200)
                me = await (await client.get('/api/me')).json()
                team_id = me['teams'][0]['id']
                files = await (await client.get('/api/teams/' + team_id + '/files')).json()
                word = next(f for f in files if f['type'] == 'word')
                url = '/collab/' + word['id']
                async with client.ws_connect(url) as first, client.ws_connect(url) as second:
                    await first.receive_bytes(timeout=3)
                    await second.receive_bytes(timeout=3)
                    presence = varuint(1) + varuint(42) + varuint(1) + buffer(b'{"user":{"color":"blue"}}')
                    packet = b'\x01' + buffer(presence)
                    await first.send_bytes(packet)
                    received = Reader(await second.receive_bytes(timeout=3))
                    self.assertEqual(received.integer(), 1)
                    update = Reader(received.bytes())
                    self.assertEqual([update.integer() for _ in range(3)], [1, 42, 1])
                    self.assertEqual(json.loads(update.bytes())['user'], {
                        'id': me['user']['id'], 'name': me['user']['name'], 'color': 'blue'})
                    await first.receive_bytes(timeout=3)
                    with patch('python_server.collab.awareness_updates', side_effect=ProtocolError()):
                        await second.send_bytes(packet)
                        self.assertEqual((await second.receive(timeout=3)).type, WSMsgType.CLOSE)
                        self.assertEqual(second.close_code, 1002)
                    await first.send_bytes(b'\x03')
                    self.assertEqual((await first.receive_bytes(timeout=3))[0], 1)
