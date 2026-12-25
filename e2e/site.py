"""A loopback-only test instance. This file is not shipped in any server package."""
import os
import sys
from pathlib import Path
from unittest.mock import patch

from aiohttp import web
from python_server import settings
from python_server.app import create_app
from python_server.human_check import HumanCheck


def guard(event, args):
    if event in {'socket.getaddrinfo', 'socket.connect'}:
        host = args[0] if event == 'socket.getaddrinfo' else args[1][0]
        if host not in ('localhost', '127.0.0.1', '::1', None):
            Path(os.environ['TEST_GUARD']).write_text('server attempted an external connection')
            raise PermissionError('External network disabled in test')


def main():
    # Run on a newly-created, throwaway directory only.
    root = Path(os.environ['DATA_DIR'])
    if root.exists() or not root.name.startswith('e2e-site-'):
        raise ValueError('A fresh e2e-site directory is required')
    sys.addaudithook(guard)
    settings.configure()
    issue = HumanCheck.issue

    def fixture_challenge(self, request, purpose):
        key, binding = issue(self, request, purpose)
        self.pending[key]['answer'] = '483291'
        return key, binding

    with patch.object(HumanCheck, 'issue', fixture_challenge):
        web.run_app(create_app(), host='127.0.0.1', port=int(os.environ['PORT']), access_log=None)


if __name__ == '__main__':
    main()
