"""Render a first-install, private, UTF-8 configuration. No secrets in command arguments."""
import argparse
import json
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from python_server.settings import organization_name, site_origin


def main():
    args = argparse.ArgumentParser()
    args.add_argument('--origin', help='HTTPS address users will enter in their browser')
    args.add_argument('--name', default='Togedoc')
    args.add_argument('--port', type=int, default=5180)
    settings = args.parse_args()
    if not 1024 <= settings.port <= 65535:
        args.error('Use a TCP port between 1024 and 65535')
    os.environ['ORGANIZATION_NAME'] = settings.name
    try:
        name = organization_name()
        origin = site_origin(settings.origin or 'http://127.0.0.1:' + str(settings.port))
    except ValueError as exc:
        args.error(str(exc))
    print('# Restart the service after editing. Data is stored in /var/lib/togedoc.')
    print('ORGANIZATION_NAME =', json.dumps(name, ensure_ascii=False))
    print('APP_ORIGIN =', json.dumps(origin))
    print('HOST = "127.0.0.1"')
    print('PORT =', settings.port)
    print('INITIAL_REGISTRATION = "invite"')
    print('REGISTRATION_MODE = "local"')
    print('TRUSTED_PROXIES = ""')
    print('REGISTRATION_EMAIL_VERIFY = false')


if __name__ == '__main__':
    main()
