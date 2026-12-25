import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rename, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

if (process.platform !== 'darwin') throw new Error('请在 macOS 上构建 .app。');

const root = fileURLToPath(new URL('../', import.meta.url));
const output = process.env.HARNESS_DIST ? resolve(process.env.HARNESS_DIST) : join(root, 'dist');
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const temporary = await mkdtemp(join(tmpdir(), 'togedoc-harness-'));
const iconset = join(temporary, 'TogedocHarness.iconset');
const icns = join(temporary, 'TogedocHarness.icns');
try {
  await mkdir(iconset);
  const svg = join(root, 'public', 'favicon.svg');
  for (const side of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = String(side * scale);
      const name = `icon_${side}x${side}${scale === 2 ? '@2x' : ''}.png`;
      execFileSync('/usr/bin/sips', ['-s', 'format', 'png', '-z', pixels, pixels, svg, '--out', join(iconset, name)]);
    }
  }
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', icns]);

  const options = {
    dir: root, name: 'Togedoc Harness Community', platform: 'darwin',
    extraResource: [join(root, '..', 'LICENSE'), join(root, '..', 'THIRD_PARTY.md'), join(root, 'THIRD-PARTY-NOTICES.txt')],
    out: output, asar: true, overwrite: true, icon: icns,
    appBundleId: 'org.togedoc.community.harness',
    protocols: [{ name:'Togedoc Harness Community', schemes:['togedoc-community'] }],
    ignore: [/^\/THIRD-PARTY-NOTICES\.txt$/, /(?:^|\/)\.DS_Store$/, /^\/tests(?:\/|$)/, /^\/\.env(?:\.|$)/, /^\/(?:data|backups)(?:\/|$)/, /^\/office\/renderer(?:\/|$)/, /^\/scripts(?:\/|$)/, /^\/\.git(?:\/|$)/, /^\/dist(?:\/|$)/, /^\/desktop\/package-(mac|windows)\.mjs$/, /^\/README\.md$/, /^\/\.gitignore$/],
  };
  for (const arch of ['universal']) {
    const [bundle] = await packager({ ...options, arch });
    const app = join(bundle, 'Togedoc Harness Community.app');
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
    console.log(app);

    const staging = await mkdtemp(join(output, '.mac-installer-'));
    try {
      const contents = join(staging, 'contents');
      await mkdir(contents);
      execFileSync('/usr/bin/ditto', [app, join(contents, 'Togedoc Harness Community.app')]);
      await symlink('/Applications', join(contents, 'Applications'));
      const image = join(staging, 'installer.dmg');
      execFileSync('/usr/bin/hdiutil', ['create', '-volname', 'Togedoc Harness Community', '-fs', 'HFS+',
        '-srcfolder', contents, '-format', 'UDZO', image], { stdio: 'inherit' });
      execFileSync('/usr/bin/hdiutil', ['verify', image]);
      const installer = join(output, 'Togedoc-Harness-Community-' + version + '-macOS-universal.dmg');
      await rename(image, installer);
      console.log(installer);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
} finally {
  await rm(temporary, { recursive: true, force: true });
}
