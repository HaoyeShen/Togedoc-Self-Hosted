import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, readdir, rename, rm } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { packager } from '@electron/packager';
import JSZip from 'jszip';
import { execFileSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = process.env.HARNESS_DIST ? resolve(process.env.HARNESS_DIST) : join(root, 'dist');
const {version} = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const [bundle] = await packager({
  dir: root, name: 'Togedoc Harness Community', platform: 'win32', arch: 'x64',
  extraResource: [join(root, '..', 'LICENSE'), join(root, '..', 'THIRD_PARTY.md'), join(root, 'THIRD-PARTY-NOTICES.txt')],
  out: output, asar: true, overwrite: true, icon: join(root,'desktop','harness.ico'),
  win32metadata: {ProductName:'Togedoc Harness Community',FileDescription:'Togedoc Harness Community'},
  ignore: [/^\/THIRD-PARTY-NOTICES\.txt$/, /(?:^|\/)\.DS_Store$/, /^\/tests(?:\/|$)/, /^\/\.env(?:\.|$)/, /^\/(?:data|backups)(?:\/|$)/, /^\/office\/renderer(?:\/|$)/, /^\/scripts(?:\/|$)/, /^\/\.git(?:\/|$)/, /^\/dist(?:\/|$)/, /^\/desktop\/package-(mac|windows)\.mjs$/, /^\/README\.md$/, /^\/\.gitignore$/],
});
const archive = new JSZip();
async function addDirectory(directory, prefix) {
  for (const entry of await readdir(directory, { withFileTypes:true })) {
    const path = join(directory,entry.name);
    const name = prefix+'/'+entry.name;
    if (entry.isDirectory()) await addDirectory(path,name);
    else if (entry.isFile()) archive.file(name,createReadStream(path));
  }
}
await addDirectory(bundle,basename(bundle));
const zip = join(output,'Togedoc-Harness-Community-'+version+'-Windows-x64.zip');
try {
  await pipeline(archive.generateNodeStream({streamFiles:true,compression:'DEFLATE',compressionOptions:{level:5}}),createWriteStream(zip+'.part'));
  await rename(zip+'.part',zip);
  console.log(zip);
} finally {
  await rm(zip+'.part',{force:true});
}

if (process.env.MAKENSIS) {
  const installer=join(output,'Togedoc-Harness-Community-'+version+'-Windows-x64.exe');
  const flag = process.platform === 'win32' ? '/' : '-';
  execFileSync(process.env.MAKENSIS,[flag+'V2',flag+'DBUNDLE='+bundle,flag+'DOUTPUT='+installer,flag+'DVERSION='+version,
    join(root,'desktop','harness-installer.nsi')],{stdio:'inherit'});
  console.log(installer);
}
