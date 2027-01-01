"""Build the precompiled web + Python archive, optionally with an offline runtime."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile

BASE = Path(__file__).resolve().parents[1]
VERSION = json.loads((BASE / 'package.json').read_text())['version']
NAME = 'Togedoc-Server-' + VERSION
PYTHON = '3.13.18'
RELEASE = '20261215'
TARGETS = {
    'linux-x64': ('x86_64-unknown-linux-gnu', 'x86_64', 'ff74eb4cbfedf13968cb04545b4626bbcd1c05bf976f7dbaa625cb5143ef44b7'),
    'linux-arm64': ('aarch64-unknown-linux-gnu', 'aarch64', '6ba18019c976442543df14609e3c8d32943a85dff417900cea3fc9290a61748d'),
    'windows-x64': ('x86_64-pc-windows-msvc', 'win_amd64', '8eeb270d51cc9cd544cb6c314719f170b251859b61016ec7915494d016ef5932'),
    'macos-arm64': ('aarch64-apple-darwin', 'macosx_13_0_arm64', 'd48c41b0e03bb060c3a87e18b00e4b1947671fb0286fa6c9066e1637f40c82c8'),
}


def sha256(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def application(root):
    if not all((BASE / 'dist' / f).is_file() for f in ('index.html', 'THIRD-PARTY-NOTICES.txt')):
        raise SystemExit('First run npm ci and npm run build.')
    # Never copy the working directory, data volume, TLS keys or dotenv files.
    for path in ('LICENSE', 'THIRD_PARTY.md', 'owner/console.py',
                 'python_server/requirements.txt', 'python_server/requirements.lock',
                 'python_server/seeds.json'):
        (root / path).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(BASE / path, root / path)
    for module in ('__init__', 'admin', 'keys', 'app', 'board', 'collab', 'db', 'email_codes', 'formats',
                   'github_login', 'healthcheck', 'human_check', 'manage', 'models',
                   'owner', 'personal', 'quota', 'settings'):
        path = 'python_server/' + module + '.py'
        shutil.copyfile(BASE / path, root / path)
    for path in (BASE / 'dist').rglob('*'):
        if path.is_symlink():
            raise ValueError('Unexpected symlink: ' + str(path))
        if not path.is_file() or path.name == '.DS_Store':
            continue
        if path.suffix.lower() not in {'.css', '.js', '.svg', '.br', '.gz', '.html', '.woff', '.woff2', '.ttf', '.txt', '.wasm', '.png', '.jpg', '.webp'}:
            raise ValueError('Unexpected web resource: ' + str(path))
        dst = root / path.relative_to(BASE)
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, dst)
    shutil.copyfile(BASE / 'docs/DEPLOYMENT.md', root / 'DEPLOYMENT.md')


def with_runtime(root, target, cache):
    triple, platform, sha = TARGETS[target]
    name = f'cpython-{PYTHON}+{RELEASE}-{triple}-install_only_stripped.tar.gz'
    archive = cache / name
    cache.mkdir(exist_ok=True, parents=True)
    if not archive.exists():
        url = f'https://github.com/astral-sh/python-build-standalone/releases/download/{RELEASE}/' + name.replace('+', '%2B')
        partial = archive.with_suffix('.part')
        subprocess.run(['curl', '--proto', '=https', '--proto-redir', '=https', '-fLsS', '--retry', '4',
                        '--retry-all-errors', '-o', str(partial), url], check=True)
        if sha256(partial) != sha:
            raise ValueError('Python runtime digest mismatch')
        partial.replace(archive)
    if sha256(archive) != sha:
        raise ValueError('Unexpected Python runtime')
    with tarfile.open(archive) as runtime:
        # Linux terminfo aliases with case-only differences conflict on APFS.
        # The HTTP service and management CLI do not use a terminal database.
        members = (m for m in runtime if not m.name.startswith('python/share/terminfo/'))
        runtime.extractall(root, members=members, filter='data')
    platforms = [platform]
    if target.startswith('linux-'):
        platforms = [f'manylinux_2_{glibc}_{platform}' for glibc in range(28, 16, -1)] + ['manylinux2014_' + platform]
    args = [arg for p in platforms for arg in ('--platform', p)]
    subprocess.run([sys.executable, '-m', 'pip', 'install', '--disable-pip-version-check', '--no-deps',
                    '--no-compile', '--no-warn-script-location', '--only-binary=:all:', '--python-version', '3.13',
                    '--implementation', 'cp', '--abi', 'cp313', *args, '--target', str(root / 'vendor'),
                    '-r', str(root / 'python_server/requirements.lock')], check=True)
    # The server imports modules directly. Generated command stubs include build-machine paths.
    for directory in ('bin', 'Scripts'):
        shutil.rmtree(root / 'vendor' / directory, ignore_errors=True)
    for name in ('config.example.toml', 'launcher.py', 'README.md'):
        shutil.copyfile(BASE / 'packaging' / name, root / name)
    if target.startswith('linux-'):
        shutil.copyfile(BASE / 'packaging/linux/linux-config.py', root / 'linux-config.py')
        (root / 'linux').mkdir()
        for script in ('togedoc.service', 'cli.sh', 'provision.sh', 'activate.sh'):
            shutil.copyfile(BASE / 'packaging/linux' / script, root / 'linux' / script)
    if target.startswith('windows'):
        (root / 'togedoc.cmd').write_text((BASE / 'packaging/togedoc.cmd').read_text(), newline='\r\n')
    else:
        shutil.copyfile(BASE / 'packaging/togedoc', root / 'togedoc')
        (root / 'togedoc').chmod(0o755)


def with_compose(root):
    for name in ('.env.example', 'compose.yaml'):
        shutil.copyfile(BASE / name, root / name)
    recipe = (BASE / 'Dockerfile').read_text()
    recipe = recipe[recipe.index('FROM python:'):]
    (root / 'Dockerfile').write_text(recipe.replace('COPY --from=web /build/dist/', 'COPY dist/'))
    (root / '.dockerignore').write_text(
        '**\n!python_server/\n!python_server/*.py\n!python_server/requirements.lock\n'
        '!python_server/requirements.txt\n!python_server/seeds.json\n!dist/\n!dist/**\n!LICENSE\n!THIRD_PARTY.md\n')
    shutil.copyfile(root / 'DEPLOYMENT.md', root / 'README.md')


def tar_metadata(info):
    info.uid = info.gid = 0
    info.uname = info.gname = ''
    info.pax_headers = {}
    return info


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--target', choices=['portable', *TARGETS], default='portable',
                        help='portable includes the built web UI and Python sources, other targets also embed Python')
    parser.add_argument('--cache', type=Path, default=BASE / 'releases' / '.cache')
    parser.add_argument('--out', type=Path, default=BASE / 'releases')
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    compressed_tar = args.target.startswith(('linux-', 'macos-'))
    file = args.out / (NAME + '-' + args.target + ('.tar.gz' if compressed_tar else '.zip'))
    part = file.with_suffix('.part')
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / NAME
        application(root)
        if args.target == 'portable':
            with_compose(root)
        else:
            with_runtime(root, args.target, args.cache)
        if compressed_tar:
            with tarfile.open(part, 'w:gz', compresslevel=6) as archive:
                archive.add(root, arcname=NAME, filter=tar_metadata)
        else:
            with zipfile.ZipFile(part, 'w', zipfile.ZIP_DEFLATED) as archive:
                for entry in sorted(root.rglob('*')):
                    if entry.is_symlink():
                        raise ValueError('Unexpected link ' + str(entry))
                    if entry.is_file():
                        archive.write(entry, entry.relative_to(tmp))
    part.replace(file)
    print(sha256(file), file.name)


if __name__ == '__main__':
    main()
