import { defineConfig, type Plugin } from "vite";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import { pythonWasm } from "./scripts/python-wasm";
import react from "@vitejs/plugin-react";
// The production file server negotiates these precompressed variants.
function compressAssets(): Plugin {
  const gzipAsset = promisify(gzip);
  const brotliAsset = promisify(brotliCompress);
  return {
    name: "compress-static-assets",
    apply: "build",
    async writeBundle(options) {
      const dir = resolve(options.dir ?? "dist", "assets");
      await Promise.all((await readdir(dir)).filter(name => /\.(js|css)$/.test(name)).map(async name => {
        const path = resolve(dir, name);
        const source = await readFile(path);
        if (source.length < 1024) return;
        const [gz, br] = await Promise.all([
          gzipAsset(source, { level: 9 }),
          brotliAsset(source, { params: { [constants.BROTLI_PARAM_QUALITY]: 10 } }),
        ]);
        await Promise.all([writeFile(path + ".gz", gz), writeFile(path + ".br", br)]);
      }));
    },
  };
}

export default defineConfig({
  plugins: [react(), pythonWasm(), compressAssets()],
  build: {
    rolldownOptions: {
      input: { index: resolve("index.html"), admin: resolve("admin/index.html") },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5180,
    proxy: {
      "/admin/api": "http://127.0.0.1:3002",
      "/api": "http://127.0.0.1:3002",
      "/collab": { target: "ws://127.0.0.1:3002", ws: true },
    },
  },
});
