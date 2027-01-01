import { build } from 'esbuild';
import { readFile, readdir, unlink } from 'node:fs/promises';
import { runtimeModule } from './python-wasm.mjs';
import { fileURLToPath } from 'node:url';

const options = {
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  external: ['/python-runtime.js'],
  plugins: [{ name: 'python-runtime', setup(build) {
    build.onResolve({ filter: /^virtual:togedoc-python-wasm$/ }, args => ({ path: args.path, namespace: 'python' }));
    build.onLoad({ filter: /.*/, namespace: 'python' }, () => ({ contents: runtimeModule() }));
    build.onResolve({ filter: /worker-body\.js\?raw$/ }, () => ({ path: 'worker', namespace: 'raw' }));
    build.onLoad({ filter: /.*/, namespace: 'raw' }, async () => ({ loader: 'text', contents: await readFile(new URL('../office/python/worker-body.js', import.meta.url), 'utf8') }));
  } }],
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  minify: true,
  bundle: true, platform: 'browser', format: 'esm', target: ['es2022'],
  outdir: 'public',
};
await build({ ...options, entryPoints: { 'python-runtime': 'office/python/run.ts' } });
const { metafile } = await build({ ...options, splitting: true, metafile: true, chunkNames: 'editor-chunks/[name]-[hash]',
  entryPoints: { 'office.bundle': 'office/renderer/workspace.mjs', 'office-window.bundle': 'office/renderer/office-window.mjs' } });
const chunks = new URL('../public/editor-chunks/', import.meta.url);
for (const file of await readdir(chunks)) {
  if (file.endsWith('.js') && !metafile.outputs['public/editor-chunks/' + file]) await unlink(new URL(file, chunks));
}
