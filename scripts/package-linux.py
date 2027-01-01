"""Bundle the two offline server architectures, and build native .deb installers.

Linux distribution packages use dpkg-deb. The universal installer can be
assembled on any build machine with the two release archives.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
LINUX = ROOT / 'packaging/linux'
VERSION = json.loads((ROOT/'package.json').read_text())['version']
DESKTOP = json.loads((ROOT/'harness/package.json').read_text())['standardVersion']
SERVER = f'Togedoc-Server-{VERSION}'
ARCH = {'x64':'amd64', 'arm64':'arm64'}


def file(folder, name, content, mode=0o644):
    path = folder / name
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_text(content.rstrip() + '\n', encoding='utf-8', newline='\n')
    path.chmod(mode)


def archive_path(releases, cpu):
    archive = releases / f'{SERVER}-linux-{cpu}.tar.gz'
    with tarfile.open(archive) as tar:
        paths = {entry.name for entry in tar}
        for required in ('linux/cli.sh','linux/activate.sh','linux/provision.sh','linux/togedoc.service',
                         'linux-config.py','python/bin/python3','vendor/aiohttp','dist/admin/index.html'):
            if f'{SERVER}/{required}' not in paths:
                raise ValueError('Missing installer component: ' + required)
    return archive


def universal(releases):
    output = releases / f'{SERVER}-Linux-Setup.run'
    header = (LINUX/'setup.sh.in').read_text().replace('@VERSION@', VERSION)
    archives = []
    start = 65537  # tail -c +N starts at the 1-based offset N.
    for cpu in ARCH:
        path = archive_path(releases, cpu)
        size = path.stat().st_size
        with path.open('rb') as stream:
            sha = hashlib.file_digest(stream,'sha256').hexdigest()
        for key, value in [('START', start), ('SIZE', size), ('SHA', sha)]:
            header = header.replace(f'@{cpu.upper()}_{key}@', str(value))
        archives.append(path)
        start += size
    if re.search(r'@[A-Z0-9_]+@', header):
        raise ValueError('Unrendered installer placeholder')
    subprocess.run(['sh','-n'], input=header, text=True, check=True)
    content = header.encode()
    if len(content) >= 65536:
        raise ValueError('Installer header exceeds reserved space')
    pending = output.with_suffix('.part')
    with pending.open('wb') as stream:
        stream.write(content.ljust(65535,b'\n')+b'\n')
        for path in archives:
            with path.open('rb') as data:
                shutil.copyfileobj(data, stream)
    if pending.stat().st_size != start-1:
        raise ValueError('Truncated universal installer')
    pending.chmod(0o755)
    pending.replace(output)
    print(output.name)


def debian(folder, name, version, description, depends, section, cpu, output):
    size = sum(p.stat().st_size for p in folder.rglob('*') if not p.is_symlink() and p.is_file())
    file(folder, 'DEBIAN/control', f'''Package: {name}
Version: {version}
Architecture: {ARCH[cpu]}
Section: {section}
Priority: optional
Maintainer: Togedoc contributors <HaoyeShen@users.noreply.github.com>
Installed-Size: {(size+1023)//1024}
Depends: {depends}
Description: {description}
 Self-hosted Togedoc workspace with local organization accounts.
''')
    file(folder, f'usr/share/doc/{name}/copyright', (ROOT/'LICENSE').read_text())
    # macOS, Python runtimes and user umasks can leave group-unreadable files.
    for item in folder.rglob('*'):
        if item.is_symlink():
            continue
        if item.is_dir() or item.stat().st_mode & 0o111:
            item.chmod(0o755)
        else:
            item.chmod(0o644)
    folder.chmod(0o755)
    if name == 'togedoc-harness':
        # Keep the vendor sandbox helper isolated to root-owned package paths.
        (folder/'opt/togedoc-harness/chrome-sandbox').chmod(0o4755)
    pending = output.with_suffix('.part')
    subprocess.run(['dpkg-deb','--root-owner-group','-Zxz','-z3','--build',str(folder),str(pending)],check=True)
    subprocess.run(['dpkg-deb','--info',str(pending)],check=True,stdout=subprocess.DEVNULL)
    pending.replace(output)
    print(output.name)


def server_deb(releases, cpu, temp):
    archive = archive_path(releases,cpu)
    with tarfile.open(archive) as source:
        source.extractall(temp,filter='data')
    folder = temp / 'server'
    package_dir = folder / 'opt/togedoc-server/current'
    package_dir.parent.mkdir(parents=True)
    (temp/SERVER).rename(package_dir)
    file(folder, 'usr/bin/togedoc', (LINUX/'cli.sh').read_text(),0o755)
    file(folder, 'lib/systemd/system/togedoc.service', (LINUX/'togedoc.service').read_text())
    file(folder,'DEBIAN/preinst','''#!/bin/sh
set -eu
if [ -e /opt/togedoc-server/.installed-by-togedoc ]; then
  echo 'An existing .run installation must be upgraded with the .run installer.' >&2
  exit 1
fi
''',0o755)
    file(folder,'DEBIAN/postinst','''#!/bin/sh
set -eu
if [ "$1" = configure ]; then
  sh /opt/togedoc-server/current/linux/provision.sh
  sh /opt/togedoc-server/current/linux/activate.sh
fi
''',0o755)
    file(folder,'DEBIAN/prerm','''#!/bin/sh
set -eu
if [ -d /run/systemd/system ]; then
  systemctl stop togedoc.service || true
  if [ "$1" = remove ]; then systemctl disable togedoc.service || true; fi
fi
''',0o755)
    file(folder,'DEBIAN/postrm','''#!/bin/sh
set -eu
if [ -d /run/systemd/system ]; then systemctl daemon-reload; fi
# Configuration and organization data are intentionally retained.
''',0o755)
    debian(folder,'togedoc-server',VERSION,'Togedoc organization server and web console',
           'libc6 (>= 2.28), systemd, passwd, util-linux', 'net', cpu,
           releases / f'{SERVER}-linux-{cpu}.deb')


def client_deb(releases,cpu,temp,app):
    if not app or not (app/'togedoc-harness').is_file() or not (app/'resources/app.asar').is_file():
        raise ValueError('Missing packaged Electron app')
    folder = temp / 'desktop'
    shutil.copytree(app,folder/'opt/togedoc-harness',symlinks=True)
    file(folder,'usr/bin/togedoc-harness','''#!/bin/sh
exec /opt/togedoc-harness/togedoc-harness "$@"
''',0o755)
    file(folder,'usr/share/applications/togedoc-harness.desktop','''[Desktop Entry]
Type=Application
Name=Togedoc Harness
GenericName=Document editor
GenericName[zh_CN]=协作文档编辑器
Exec=/usr/bin/togedoc-harness %u
Icon=togedoc-harness
Categories=Office;WordProcessor;Spreadsheet;Presentation;
Terminal=false
StartupNotify=true
MimeType=x-scheme-handler/togedoc;
''')
    file(folder,'usr/share/icons/hicolor/scalable/apps/togedoc-harness.svg',
         (ROOT/'harness/public/favicon.svg').read_text())
    debian(folder,'togedoc-harness',DESKTOP,'Togedoc Harness desktop editor',
           'libc6 (>= 2.31), libgtk-3-0 | libgtk-3-0t64, libnss3, libxss1, libasound2 | libasound2t64, '
           'libgbm1, libxkbcommon0, libx11-xcb1, libnotify4, libxtst6, libatspi2.0-0 | libatspi2.0-0t64, '
           'libdrm2, libxcomposite1, libxdamage1, libxrandr2, libxfixes3, libdbus-1-3, xdg-utils',
           'editors',cpu,releases/f'Togedoc-Harness-{DESKTOP}-linux-{cpu}.deb')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('kind',choices=['setup','server','client'])
    parser.add_argument('--cpu',choices=ARCH)
    parser.add_argument('--out',type=Path,default=ROOT/'releases')
    parser.add_argument('--app',type=Path)
    args=parser.parse_args()
    args.out.mkdir(parents=True,exist_ok=True)
    if args.kind=='setup':
        universal(args.out)
    else:
        if not args.cpu:
            parser.error('Set --cpu x64 or arm64')
        with tempfile.TemporaryDirectory() as work:
            if args.kind=='server': server_deb(args.out,args.cpu,Path(work))
            else: client_deb(args.out,args.cpu,Path(work),args.app)
