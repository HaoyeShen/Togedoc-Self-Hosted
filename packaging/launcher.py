"""Offline entry point for the self-contained server distribution."""
import os
import runpy
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SETTINGS = {
    'APP_ORIGIN', 'ORGANIZATION_NAME', 'HOST', 'PORT', 'DATA_DIR', 'TRUSTED_PROXIES', 'INITIAL_REGISTRATION',
    'REGISTRATION_MODE', 'REGISTRATION_EMAIL_VERIFY', 'SMTP_HOST', 'SMTP_PORT',
    'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM',
}


def main():
    os.umask(0o077)
    os.chdir(ROOT)
    sys.path[:0] = [str(ROOT), str(ROOT / 'vendor')]
    config = Path(os.environ.get('TOGEDOC_CONFIG', str(ROOT / 'config.toml')))
    if os.environ.get('TOGEDOC_CONFIG') and not config.is_file():
        raise SystemExit('Cannot read TOGEDOC_CONFIG')
    if config.is_file():
        settings = tomllib.loads(config.read_text(encoding='utf-8-sig'))
        for key, value in settings.items():
            if key not in SETTINGS or type(value) not in (int, str, bool):
                raise SystemExit(f'Unsupported setting in config.toml: {key}')
            os.environ.setdefault(key, str(value).lower() if type(value) is bool else str(value))
    os.environ['DIST_DIR'] = str(ROOT / 'dist')
    os.environ.setdefault('DATA_DIR', str(ROOT / 'data'))
    command = sys.argv[1] if len(sys.argv) > 1 else 'start'
    if command == 'start':
        from python_server.settings import configure
        configure()
        print('Togedoc  ' + os.environ['APP_ORIGIN'], flush=True)
        print('Data     ' + str(Path(os.environ['DATA_DIR']).resolve()), flush=True)
        runpy.run_module('python_server.app', run_name='__main__')
    elif command == 'doctor':
        from python_server.settings import configure, organization_name
        configure()
        runpy.run_module('python_server.healthcheck', run_name='__main__')
        print(organization_name() + ' (Togedoc service reachable)')
        print('Workspace  ' + os.environ['APP_ORIGIN'] + '/')
        print('Console    ' + os.environ['APP_ORIGIN'] + '/admin/')
        print('Listener   ' + os.environ.get('HOST', '127.0.0.1') + ':' + os.environ['PORT'])
        print('Data       ' + str(Path(os.environ['DATA_DIR']).resolve()))
    elif command == 'health':
        runpy.run_module('python_server.healthcheck', run_name='__main__')
    elif command == 'owner':
        del sys.argv[1]
        runpy.run_path(str(ROOT / 'owner' / 'console.py'), run_name='__main__')
    else:
        runpy.run_module('python_server.manage', run_name='__main__')


if __name__ == '__main__':
    main()
