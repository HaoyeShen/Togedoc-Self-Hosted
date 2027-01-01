import io
import os
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer
from python_server import settings
from python_server.app import create_app
from python_server.manage import install_client


class SelfHosted(unittest.IsolatedAsyncioTestCase):
    def test_origin_and_cookie_scope(self):
        for value in ('http://docs.example.org', 'file:///tmp/application',
                      'https://example.org/team', 'https://user:pw@host',
                      'https://example.org?name=1', 'https://example.org#fragment'):
            with self.assertRaises(ValueError):
                settings.site_origin(value)
        self.assertEqual(settings.site_origin('https://DOCS.example.org:443/'), 'https://docs.example.org')
        self.assertEqual(settings.site_origin('http://[::1]:5180'), 'http://[::1]:5180')
        old = os.umask(0o077)
        try:
            with patch.dict(os.environ, {}, clear=True):
                settings.configure()
                self.assertEqual(os.environ['APP_ORIGIN'], 'http://127.0.0.1:5180')
                os.environ['APP_ORIGIN'] = 'https://docs.example.org'
                settings.configure()
                self.assertEqual(os.environ['COOKIE_SECURE'], 'true')
                os.environ['REGISTRATION_EMAIL_VERIFY'] = 'true'
                with self.assertRaises(ValueError):
                    settings.configure()
        finally:
            os.umask(old)

    async def test_two_empty_organizations_are_independent(self):
        with tempfile.TemporaryDirectory() as tmp:
            secrets = set()
            for site in ('one', 'two'):
                root = Path(tmp, site)
                origin = 'https://' + site + '.example.org'
                with patch.dict(os.environ, {'DATA_DIR':str(root), 'APP_ORIGIN':origin}, clear=True):
                    async with TestClient(TestServer(create_app())) as client:
                        policy = await (await client.get('/api/health')).json()
                        self.assertTrue(policy['selfHosted'] and policy['localCaptcha'] and policy['inviteOnly'])
                        self.assertFalse(policy['demo'] or policy['githubLogin'] or policy['emailVerification'])
                        self.assertIsNone((await (await client.get('/api/bootstrap')).json())['session'])
                        self.assertEqual((await client.get('/api/desktop-packages')).status, 401)
                        self.assertEqual((await client.post('/api/auth/login', json={},
                            headers={'Origin':'https://other.example.org'})).status, 403)
                        response = await client.get('/api/auth/human/signup')
                        self.assertEqual(response.status, 200)
                        self.assertTrue(response.cookies['togedoc_human_signup']['secure'])
                        self.assertFalse((root / 'owner-pair.json').exists())
                        secrets.add((root / 'session-secret').read_bytes())
            self.assertEqual(len(secrets), 2)

    def test_distribute_packages_only_from_local_storage(self):
        with tempfile.TemporaryDirectory() as tmp, redirect_stdout(io.StringIO()):
            directory = Path(tmp)
            package = directory / 'installer.exe'
            package.write_bytes(b'MZ' + bytes(1024))
            install_client(directory, 'windows', str(package))
            installed = directory / 'downloads' / settings.INSTALLERS['windows']
            self.assertEqual(installed.read_bytes(), package.read_bytes())
            package.write_bytes(b'not-an-installer')
            with self.assertRaises(ValueError):
                install_client(directory, 'windows', str(package))
            self.assertEqual(installed.stat().st_size, 1026)
            self.assertEqual(list(installed.parent.iterdir()), [installed])

    def test_standard_installers_are_distinct_and_invalid_replacements_are_atomic(self):
        formats = {
            'mac-pkg': b'xar!', 'windows-exe': b'MZ',
            'linux': b'!<arch>\ndebian-binary', 'linux-arm64': b'!<arch>\ndebian-binary',
        }
        self.assertEqual(len(set(settings.INSTALLERS.values())), len(settings.INSTALLERS))
        with tempfile.TemporaryDirectory() as tmp, redirect_stdout(io.StringIO()):
            root = Path(tmp)
            src = root / 'package'
            for platform, magic in formats.items():
                with self.subTest(platform=platform):
                    expected = magic + bytes(512) + platform.encode()
                    src.write_bytes(expected)
                    install_client(root, platform, src)
                    src.write_bytes(b'wrong' + bytes(512))
                    with self.assertRaises(ValueError):
                        install_client(root, platform, src)
                    self.assertEqual((root/'downloads'/settings.INSTALLERS[platform]).read_bytes(), expected)
            self.assertEqual(len(list((root/'downloads').iterdir())), len(formats))
