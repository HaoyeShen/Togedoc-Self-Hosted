"""Check the exact distributable set, or create its checksum file in a fresh folder.

Use a folder containing only the release files. No network access is needed.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / 'package.json').read_text())['version']
CLIENT = json.loads((ROOT / 'harness/package.json').read_text())
if CLIENT['version'] != VERSION:
    raise SystemExit('Community and server version mismatch')
SERVER = f'Togedoc-Server-{VERSION}'
HARNESS = 'Togedoc-Harness-' + CLIENT['standardVersion']
COMMUNITY = f'Togedoc-Harness-Community-{VERSION}'
EXPECTED = {
    **{f'{SERVER}-{suffix}': kind for suffix, kind in (
        ('Linux-Setup.run', 'setup'), ('linux-arm64.deb', 'deb'), ('linux-x64.deb', 'deb'),
        ('linux-arm64.tar.gz', 'gzip'), ('linux-x64.tar.gz', 'gzip'), ('macos-arm64.tar.gz', 'gzip'),
        ('windows-x64.zip', 'zip'), ('portable.zip', 'zip'))},
    **{f'{HARNESS}-{suffix}': kind for suffix, kind in (
        ('macOS-universal.pkg', 'pkg'), ('Windows-x64.exe', 'exe'),
        ('linux-arm64.deb', 'deb'), ('linux-x64.deb', 'deb'))},
    **{f'{COMMUNITY}-{suffix}': kind for suffix, kind in (
        ('macOS-universal.dmg', 'dmg'), ('Windows-x64.exe', 'exe'), ('Windows-x64.zip', 'zip'))},
}
MAGIC = {'setup': b'#!/bin/sh', 'gzip': b'\x1f\x8b', 'pkg': b'xar!', 'exe': b'MZ',
         'deb': b'!<arch>\ndebian-binary', 'zip': b'PK', 'dmg': b'koly'}


def check_file(path, kind):
    if path.is_symlink() or not path.is_file() or path.stat().st_size < 1_000_000:
        raise ValueError('Missing or incomplete release file: ' + path.name)
    with path.open('rb') as stream:
        if kind == 'dmg':
            stream.seek(-512, os.SEEK_END)
        magic = MAGIC[kind]
        if stream.read(len(magic)) != magic:
            raise ValueError('Unexpected file type: ' + path.name)
        stream.seek(0)
        if kind == 'zip':
            with zipfile.ZipFile(stream) as archive:
                if archive.testzip() is not None:
                    raise ValueError('Corrupt archive: ' + path.name)
                if path.name.startswith(SERVER) and f'{SERVER}/dist/admin/index.html' not in archive.namelist():
                    raise ValueError('Missing admin UI: ' + path.name)
            stream.seek(0)
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def check_setup(folder, sums):
    # Each embedded archive must match its independently published counterpart.
    with (folder / f'{SERVER}-Linux-Setup.run').open('rb') as setup:
        header = setup.read(65536)
        for cpu in ('x64', 'arm64'):
            name = f'{SERVER}-linux-{cpu}.tar.gz'
            size = (folder / name).stat().st_size
            if sums[name].encode() not in header or hashlib.sha256(setup.read(size)).hexdigest() != sums[name]:
                raise ValueError('The universal installer must be built from the released ' + name)
        if setup.read(1):
            raise ValueError('Unexpected content after the Linux installer')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--write', action='store_true', help='Create SHA256SUMS, refusing to overwrite an existing file')
    args = parser.parse_args()
    folder = args.folder
    manifest = folder / 'SHA256SUMS'
    expected = set(EXPECTED) | (set() if args.write else {'SHA256SUMS'})
    if {path.name for path in folder.iterdir()} != expected:
        raise SystemExit('Unexpected release contents. Supply exactly the 15 distribution files and, when verifying, SHA256SUMS.')
    sums = {name: check_file(folder / name, EXPECTED[name]) for name in sorted(EXPECTED)}
    check_setup(folder, sums)
    if args.write:
        with manifest.open('x', encoding='ascii', newline='\n') as stream:
            stream.writelines(f'{value}  {name}\n' for name, value in sums.items())
    else:
        if manifest.is_symlink() or not manifest.is_file():
            raise SystemExit('Invalid checksum file')
        lines = manifest.read_text(encoding='ascii').splitlines()
        entries = [re.fullmatch(r'([a-f0-9]{64}) [ *]([A-Za-z0-9._-]+)', line) for line in lines]
        if (len(lines) != len(sums) or not all(entries)
                or {item[2]: item[1] for item in entries} != sums):
            raise SystemExit('SHA256SUMS mismatch')
    print('Verified 8 organization packages, 4 original clients, 3 Community clients and both embedded Linux archives.')


if __name__ == '__main__':
    main()
