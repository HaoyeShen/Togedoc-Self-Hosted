"""Run in the server container with access to its private data volume."""
import argparse
import os
import shutil
import tempfile
import sys
import sqlite3
from contextlib import closing
from pathlib import Path

from .owner import generate_invite, pair
from . import admin
from .settings import INSTALLERS


def install_client(directory, platform, file):
    downloads = directory / 'downloads'
    if downloads.is_symlink():
        raise ValueError('downloads must not be a symbolic link')
    downloads.mkdir(exist_ok=True, mode=0o700)
    target = downloads / INSTALLERS[platform]
    temp = None
    try:
        with tempfile.NamedTemporaryFile(dir=downloads, delete=False) as out:
            temp = Path(out.name)
            if file == '-':
                shutil.copyfileobj(sys.stdin.buffer, out)
            else:
                with open(file, 'rb') as stream:
                    shutil.copyfileobj(stream, out)
        if temp.stat().st_size < 512:
            raise ValueError('Incomplete installer')
        with temp.open('rb') as stream:
            if platform == 'mac':
                stream.seek(-512, os.SEEK_END)
                if stream.read(4) != b'koly':
                    raise ValueError('Expected a UDIF disk image')
            elif platform == 'mac-pkg':
                if stream.read(4) != b'xar!':
                    raise ValueError('Expected a macOS installation package')
            elif platform in ('linux', 'linux-arm64'):
                if stream.read(21) != b'!<arch>\ndebian-binary':
                    raise ValueError('Expected a Debian installation package')
            elif stream.read(2) != b'MZ':
                raise ValueError('Expected a Windows executable')
        temp.replace(target)
    finally:
        if temp:
            temp.unlink(missing_ok=True)
    print(target.name)


def main():
    parser = argparse.ArgumentParser(description='Manage a local Togedoc installation')
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('invite', help='Print one registration code, valid for seven days')
    console = commands.add_parser('console', help='Issue a one-use login code for the organization web console')
    console.add_argument('--revoke-all', action='store_true', help='Invalidate all console codes and sessions')
    bind = commands.add_parser('pair', help='Pair the owner console with its public key')
    bind.add_argument('public_key')
    client = commands.add_parser('install-client', help='Publish a trusted Harness installer on this site')
    client.add_argument('platform', choices=INSTALLERS)
    client.add_argument('path', help='Path to the installer, or - for standard input')
    args = parser.parse_args()
    directory = Path(os.getenv('DATA_DIR', './data')).resolve()
    db = directory / 'togedoc.sqlite'
    if not db.is_file():
        parser.error('Start the site first, then run this command with the same DATA_DIR.')
    if args.command == 'install-client':
        install_client(directory, args.platform, args.path)
        return
    if args.command == 'pair':
        pair(directory, args.public_key)
        print('Restart the Togedoc service to activate the pairing.')
        return
    with closing(sqlite3.connect(db.as_uri() + '?mode=rw', uri=True, timeout=5)) as connection:
        if args.command == 'console':
            from .settings import configure
            configure()
            with connection:
                if not connection.execute("SELECT 1 FROM sqlite_master WHERE name='console_access'").fetchone():
                    parser.error('Start the new server version before issuing a console code.')
                code = admin.issue(connection, args.revoke_all)
            if args.revoke_all:
                print('All console codes and sessions revoked.')
            else:
                print(os.environ['APP_ORIGIN'] + '/admin/')
                print('One-use operator code (5 min). Keep this private.')
                print(code)
            return
        with connection:
            invite = generate_invite(connection)
        print(invite['code'])


if __name__ == '__main__':
    main()
