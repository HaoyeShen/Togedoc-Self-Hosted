import { createReadStream, createWriteStream } from 'node:fs';
import { readdir, rename, rm } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { common, root, filename, original, title, version } from '../scripts/edition.mjs';
import { pipeline } from 'node:stream/promises';
import { packager } from '@electron/packager';
import JSZip from 'jszip';
import { execFileSync } from 'node:child_process';

const output = process.env.HARNESS_DIST ? resolve(process.env.HARNESS_DIST) : join(root, 'dist');
const [bundle] = await packager({
  ...common, platform: 'win32', arch:'x64', out:output, icon:join(root,'desktop','harness.ico'),
  win32metadata:{ProductName:title,FileDescription:title,OriginalFilename:title+'.exe'},
});
if (process.argv.includes('--stage-only')) {
  console.log(bundle);
  process.exit(0);
}
if (!original) await portable();
async function portable() {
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
  const zip = join(output,filename+'-Windows-x64.zip');
  try {
    await pipeline(archive.generateNodeStream({streamFiles:true,compression:'DEFLATE',compressionOptions:{level:5}}),createWriteStream(zip+'.part'));
    await rename(zip+'.part',zip);
    console.log(zip);
  } finally {
    await rm(zip+'.part',{force:true});
  }
}

if (original && !process.env.MAKENSIS) throw Error('Set MAKENSIS to the NSIS compiler.');
if (process.env.MAKENSIS) {
  const installer=join(output,filename+'-Windows-x64.exe');
  const flag = process.platform === 'win32' ? '/' : '-';
  execFileSync(process.env.MAKENSIS,[flag+'V2',flag+'DBUNDLE='+bundle,flag+'DOUTPUT='+installer,flag+'DVERSION='+version,
    join(root,'desktop',original?'standard-installer.nsi':'harness-installer.nsi')],{stdio:'inherit'});
  console.log(installer);
}
