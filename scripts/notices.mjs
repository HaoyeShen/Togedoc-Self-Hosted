// Collect distributed notices from the exact production dependency tree.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const desktop = process.argv[2] === 'harness';
const base = desktop ? join(root, 'harness') : root;
const read = path => readFile(path, 'utf8');
const lock = JSON.parse(await read(join(base, 'package-lock.json')));
const sections = [await read(join(root, 'LICENSE')), await read(join(root, 'THIRD_PARTY.md'))];
sections.push(await read(join(base, 'public/assets/studio-public-sans-OFL.txt')));
for (const [path, meta] of Object.entries(lock.packages)) {
  if (!path || meta.dev) continue;
  const dir = resolve(base, path);
  let files;
  try { files = await readdir(dir, { withFileTypes: true }); }
  catch (error) { if (meta.optional && error.code === 'ENOENT') continue; throw error; }
  const { name, version, author, license } = JSON.parse(await read(join(dir, 'package.json')));
  const texts = [];
  for (const file of files.sort((a,b) => a.name.localeCompare(b.name))) {
    if (file.isFile() && /^(licen[cs]e|copying|notice|ofl)([-._].+)?$/i.test(file.name)) {
      texts.push((await read(join(dir, file.name))).trim());
    }
  }
  if (name.startsWith('@micropython/')) texts.push(await read(join(root, 'src/python/MicroPython-LICENSE.txt')));
  if (name === 'gsap') {
    const terms = (await read(join(dir, 'gsap-core.js'))).match(/@license (Copyright[^*]+)\*\s+Subject to the terms at (https:\/\/gsap\.com\/standard-license)/);
    if (terms) texts.push(terms[1].trim() + '\nSubject to the terms at ' + terms[2]);
  }
  if (!texts.length && name === 'isarray') texts.push((await read(join(dir, 'README.md'))).split('## License').at(-1));
  if (!texts.length && name === 'https') {
    texts.push((await read(join(root, 'LICENSE'))).replace(/^Copyright .+$/m, 'Copyright (c) ' + author));
  }
  if (!texts.length && name === '@nodable/entities') {
    const mit = await read(join(base, 'node_modules/jszip/LICENSE.markdown'));
    const terms = mit.match(/Permission is hereby granted[\s\S]*?DEALINGS IN[\s]+THE SOFTWARE\./i);
    if (!terms) throw new Error('Could not find MIT text');
    texts.push('Copyright (c) ' + author + '\n\n' + terms[0]);
  }
  if (!texts.length) throw new Error('Missing notice for ' + name);
  sections.push(name + ' ' + version + ' (' + (meta.license || license) + ')\n\n' + texts.join('\n\n'));
}
await writeFile(join(base, desktop ? '.' : 'dist', 'THIRD-PARTY-NOTICES.txt'), sections.join('\n\n' + '='.repeat(72) + '\n\n'));
