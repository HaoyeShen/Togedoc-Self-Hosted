"""Smoke-test a freshly extracted self-contained package with disposable state."""
import argparse
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import time
from urllib.request import ProxyHandler, build_opener


def check(folder, runner):
    with tempfile.TemporaryDirectory() as private, socket.socket() as probe:
        probe.bind(('127.0.0.1', 0))
        port = str(probe.getsockname()[1])
        probe.close()
        address = 'http://127.0.0.1:' + port
        env = dict(os.environ, PORT=port, APP_ORIGIN=address, HOST='127.0.0.1',
                   DATA_DIR=str(Path(private)/'store'), TOGEDOC_OWNER_DIR=str(Path(private)/'admin'),
                   REGISTRATION_MODE='local', INITIAL_REGISTRATION='invite', REGISTRATION_EMAIL_VERIFY='false')
        env.pop('TOGEDOC_CONFIG', None)
        request = build_opener(ProxyHandler({}))
        exe = 'python/python.exe' if os.name == 'nt' else 'python/bin/python3'
        command = runner + [str(folder / exe), '-I', '-B', str(folder / 'launcher.py')]

        def cli(*args):
            return subprocess.check_output([*command, *args], cwd=folder, env=env, text=True, encoding='utf-8', timeout=45).strip()

        def owner(*args):
            return cli('owner', '--site', address, *args)

        def get(path):
            with request.open(address + path, timeout=6) as r:
                return r.read()

        def start():
            process = subprocess.Popen(command + ['start'], cwd=folder, env=env, stdout=subprocess.DEVNULL)
            try:
                for _ in range(240):
                    if process.poll() is not None:
                        raise RuntimeError('server exited during startup')
                    try:
                        health = json.loads(get('/api/health'))
                        assert health['selfHosted'] and health['localCaptcha'] and not health['githubLogin']
                        assert not health['emailVerification'] and health['inviteOnly']
                        assert health['entry'].encode() in get('/')
                        assert len(get(health['entry'])) > 1000
                        return process
                    except OSError:
                        time.sleep(0.2)
                raise TimeoutError('site did not become ready')
            except BaseException:
                stop(process)
                raise

        def stop(process):
            process.terminate()
            process.wait(30)

        first = start()
        try:
            cli('health')
            assert address + '/admin/' in cli('doctor')
            assert b'/assets/' in get('/admin/')
            assert len(cli('console').splitlines()[-1]) == 32
            cli('console', '--revoke-all')
            invitation = cli('invite')
            assert len(invitation) > 8
            public = owner('public')
            output = cli('pair', public)
            fingerprint = re.search(r'PAIR FINGERPRINT\s+([0-9a-f]{32})', output)[1]
        finally:
            stop(first)
        second = start()
        try:
            summary = json.loads(owner('pair', fingerprint))
            assert summary['registered'] == 0
            assert json.loads(owner('status'))['registered'] == 0
            assert owner('invite') != invitation
            owner('registration', 'closed')
            assert json.loads(get('/api/health'))['registrationClosed']
            owner('registration', 'invite')
            assert not json.loads(get('/api/health'))['registrationClosed']
            print('PASS: offline startup, static assets, local accounts, invitations, owner pairing, restart and policy')
        finally:
            stop(second)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--runner', nargs='+', default=[])
    args = parser.parse_args()
    check(args.folder.resolve(), args.runner)
