import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rename, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { common, root, version, title, bundleId, scheme, filename, original } from '../scripts/edition.mjs';
import { packager } from '@electron/packager';
import { diskImage } from '../scripts/disk-image.mjs';

if (process.platform !== 'darwin') throw new Error('请在 macOS 上构建 .app。');

const output = process.env.HARNESS_DIST ? resolve(process.env.HARNESS_DIST) : join(root, 'dist');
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
    ...common, platform: 'darwin', out:output, icon:icns, appBundleId:bundleId,
    protocols: [{name:title, schemes:[scheme]}],
  };
  for (const arch of ['universal']) {
    const [bundle] = await packager({ ...options, arch });
    const app = join(bundle, title + '.app');
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
    console.log(app);

    const staging = await mkdtemp(join(output, '.mac-installer-'));
    try {
      const contents = join(staging, 'contents');
      await mkdir(contents);
      execFileSync('/usr/bin/ditto', [app, join(contents, title + '.app')]);
      if (original) {
        // The pkg contains one non-relocatable application and no installer scripts.
        const plist=join(staging,'components.plist');
        const installer=join(output, filename+'-macOS-universal.pkg');
        const pending=join(staging,'Togedoc.pkg');
        execFileSync('/usr/bin/pkgbuild',['--analyze','--root',contents,plist]);
        const entries=JSON.parse(execFileSync('/usr/bin/plutil',['-convert','json','-o','-',plist],{encoding:'utf8'}));
        const index=entries.findIndex(e=>e.RootRelativeBundlePath===title+'.app');
        if(index<0) throw Error('Cannot locate the top-level application.');
        execFileSync('/usr/bin/plutil',['-replace',index+'.BundleIsRelocatable','-bool','NO',plist]);
        execFileSync('/usr/bin/plutil',['-replace',index+'.BundleOverwriteAction','-string','upgrade',plist]);
        execFileSync('/usr/bin/pkgbuild',['--root',contents,'--component-plist',plist,
          '--identifier',bundleId+'.installer','--version',version,'--install-location','/Applications',pending],{stdio:'inherit'});
        const files=execFileSync('/usr/sbin/pkgutil',['--payload-files',pending],{encoding:'utf8',maxBuffer:4194304});
        if(!files.includes(title+'.app/Contents/Resources/app.asar')) throw Error('Incomplete product package');
        await rename(pending, installer);
        console.log(installer);
        continue;
      }
      await symlink('/Applications', join(contents, 'Applications'));
      const image = await diskImage(staging, contents);
      const installer = join(output, filename + '-macOS-universal.dmg');
      await rename(image, installer);
      console.log(installer);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
} finally {
  await rm(temporary, { recursive: true, force: true });
}
