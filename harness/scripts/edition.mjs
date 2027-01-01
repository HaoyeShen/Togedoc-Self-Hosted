// Same offline-first code in both installers. The original edition retains its
// application ID and local document library, never the old remote session.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
const meta = JSON.parse(await readFile(join(root,'package.json'),'utf8'));
export const original = process.argv.includes('--original') || process.argv[1]?.endsWith('package-linux.mjs');
export const title = original ? 'Togedoc Harness' : 'Togedoc Harness Community';
export const scheme = original ? 'togedoc' : 'togedoc-community';
export const bundleId = original ? 'com.togedoc.harness' : 'org.togedoc.community.harness';
export const version = original ? meta.standardVersion : meta.version;
export const filename = title.replaceAll(' ','-') + '-' + version;

export const common = {
  ...(process.env.ELECTRON_ZIP_DIR && {electronZipDir:process.env.ELECTRON_ZIP_DIR}),
  dir: root, name:title, appVersion:version, asar:true, overwrite:true,
  extraResource: [join(root,'..','LICENSE'), join(root,'..','THIRD_PARTY.md'), join(root,'THIRD-PARTY-NOTICES.txt')],
  ignore: [
    /^\/THIRD-PARTY-NOTICES\.txt$/, /(?:^|\/)\.DS_Store$/, /^\/tests(?:\/|$)/, /^\/\.env(?:\.|$)/,
    /^\/(?:data|backups|releases|test-results|coverage|screenshots)(?:\/|$)/,
    /^\/office\/renderer(?:\/|$)/, /^\/scripts(?:\/|$)/, /^\/\.git(?:\/|$)/, /^\/dist(?:\/|$)/,
    /^\/desktop\/(?:package-.+\.mjs|.+\.nsi|.+\.ico)$/, /^\/README\.md$/, /^\/\.gitignore$/,
    /^\/(?:config\.toml|server\.json|owner-pair\.json|session-secret)$/, /\.(?:pem|key|sqlite|db|enc|log)$/i,
    // Browser modules are already compiled into the renderer chunks.
    /^\/node_modules\/(?:@paper-design|chroma-js|gsap|react-dom|react|lucide-react|@codemirror|@lezer|y-codemirror\.next|opencc-js|@micropython|@types|esbuild|@esbuild|@electron|electron|electron-packager)(?:\/|$)/,
    /^\/node_modules\/@fontsource\/dm-sans\/(?!files\/dm-sans-latin-(?:400|500|600)-normal\.woff2$|files$)/,
    /^\/node_modules\/docx\/dist\/(?:.*\.(?:umd\.cjs|iife\.js|cjs)|layout\..*)$/,
    /^\/node_modules\/xml2js\/lib\/xml2js\.bc\.js$/,
    /^\/node_modules\/xlsx\/dist\/(?:xlsx\.full\.min\.js|xlsx\.mini\.min\.js|xlsx\.core\.min\.js|cpexcel\.js)$/,
    /^\/node_modules\/pptxgenjs\/dist\/pptxgen\.(?:bundle|min)\.js$/,
    /^\/node_modules\/happy-dom\/(?:src|types)(?:\/|$)/,
    /^\/node_modules\/.*\/(?:test|tests|__tests__|docs|doc|example|examples|demo|demos|benchmark|benchmarks)(?:\/|$)/i,
    /\.(?:map|d\.ts|d\.mts|d\.cts|tsbuildinfo)$/i,
  ],
  afterCopy: [async ({buildPath})=>{
    // HTML import uses Happy DOM only to parse local markup. Its optional fetch
    // module has a shared test client identity, which has no place in an installer.
    // Keep the import shape intact without editing the installed dependency tree.
    const fixture=join(buildPath,'node_modules/happy-dom/lib/fetch/certificate/FetchHTTPSCertificate.js');
    await writeFile(fixture,'// Local document parsing has no client identity.\nexport default Object.freeze({});\n');
    // Apply edition metadata to the staging directory only.
    const info = {...meta, name:original?'togedoc-harness':meta.name, productName:title, version};
    delete info.scripts;
    await writeFile(join(buildPath,'package.json'), JSON.stringify(info,null,2)+'\n');
    if(original){
      const index=join(buildPath,'public','index.html');
      await writeFile(index,(await readFile(index,'utf8')).replace('<title>Togedoc Harness Community</title>','<title>Togedoc Harness</title>'));
    }
  }],
};
