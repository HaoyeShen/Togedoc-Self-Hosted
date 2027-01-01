import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { packager } from '@electron/packager';
import { common, root } from '../scripts/edition.mjs';

const arch=process.env.TOGEDOC_ARCH || process.arch;
if (!['arm64','x64'].includes(arch)) throw Error('Use x64 or arm64.');
const output=process.env.HARNESS_DIST ? resolve(process.env.HARNESS_DIST) : join(root,'dist');
const [app]=await packager({...common,platform:'linux',arch,out:output,executableName:'togedoc-harness'});
if (process.argv.includes('--stage-only')) console.log(app);
else execFileSync(process.env.PYTHON_EXECUTABLE || 'python3',[
  join(root,'../scripts/package-linux.py'),'client','--cpu',arch,'--app',app,'--out',output,
],{stdio:'inherit'});
