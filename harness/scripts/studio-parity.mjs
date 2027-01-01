// Optional cross-check when both source trees are available. Run from Harness:
//   npm run check:studio
//   npm run check:studio -- --refresh-translations
// Set TOGEDOC_WEB_ROOT if the two projects are not in their usual locations.
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const web = resolve(process.env.TOGEDOC_WEB_ROOT || join(desktop, '..'));
const mismatches = [];
let count = 0;
async function compare(folder, dest, files) {
  for (const name of files) {
    const original = await readFile(join(web, folder, name));
    const local = await readFile(join(desktop, dest, name));
    if (!original.equals(local)) mismatches.push(name);
    count++;
  }
}

await compare('src/components', 'public', [
  'studio-motion.css', 'studio-controls.css', 'studio-controls.mjs', 'text-menu.mjs', 'button-hints.mjs',
]);
await compare('src/components','office/renderer/studio',[
  'studio-locale.ts', 'studio-paper.ts','studio-motion.ts','FontColor.tsx','ContextMenu.tsx',
]);
await compare('src/desktop-office/renderer','office/renderer',[
  'context-actions.mjs', 'icons.mjs', 'ui.mjs', 'slide.mjs', 'slide-show.mjs',
  'editor-history.mjs', 'tool-finder.mjs', 'mind.mjs', 'mind-export.mjs', 'outline-dialog.mjs', 'slide-compose.mjs', 'slide-arrange.mjs',
  'sheet.mjs', 'sheet-data.mjs',
]);
await compare('src/desktop-office', 'office', ['word-pages.mjs','mind-tools.mjs','mind-transfer.mjs','outline.mjs','sheet-operations.mjs','sheet-styles.mjs','sheet-tools.mjs','slide-layouts.mjs','formula.mjs']);
await compare('public/assets', 'public/assets', ['studio-public-sans.woff2','studio-public-sans-OFL.txt']);
await compare('public/assets/optimized', 'public/assets/optimized',
  (await readdir(join(web, 'public/assets/optimized'))).filter(name => name.endsWith('.webp')));

// Only the static dictionaries are shared. Dynamic labels and device-specific
// controls live in their respective adapters. Never load a Web application here.
const source = await readFile(join(web,'src/i18n.tsx'), 'utf8');
const start = source.indexOf('type Dict =');
const end = source.indexOf('function translateDynamic', start);
if (start < 0 || end <= start) throw Error('无法定位语言表，请检查 i18n.tsx 的结构。');
const {code} = await transform(source.slice(start,end) + '\nexport default DICTS;', { loader:'ts',format:'esm' });
const {default: translations} = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
for (const language of ['en','ja','zh-TW']) {
  const labels = translations[language];
  if (!labels || !Object.keys(labels).length || Object.values(labels).some(value => typeof value !== 'string'))
    throw Error('无法读取语言表 ' + language);
}
const target = join(desktop,'office/renderer/studio/translations.json');
const expected = JSON.stringify(translations,null,2) + '\n';
if (process.argv.includes('--refresh-translations')) await writeFile(target, expected);
if (await readFile(target,'utf8') !== expected)
  mismatches.push('translations.json (npm run check:studio -- --refresh-translations)');
if (mismatches.length) {
  console.error('两端存在差异，请核对以下文件\n' + mismatches.join('\n'));
  process.exitCode = 1;
} else console.log('两端 ' + count + ' 份公共资源与语言表一致。');
