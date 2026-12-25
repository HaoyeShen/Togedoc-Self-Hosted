import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Plugin } from "vite";

const moduleId = "virtual:togedoc-python-wasm";
const wasmFile = createRequire(import.meta.url).resolve(
  "@micropython/micropython-webassembly-pyscript/micropython.wasm",
);

// Cap the pinned module's single defined (not imported/shared) linear memory.
// Keep the LEB128 field size unchanged so every other section stays byte-identical.
function cappedRuntime() {
  const bytes = Buffer.from(readFileSync(wasmFile));
  let pos = 8;
  function readU32() {
    let n = 0;
    for (let shift = 0; shift < 35 && pos < bytes.length; shift += 7) {
      const b = bytes[pos++];
      n += (b & 127) * 2 ** shift;
      if ((b & 128) === 0) return n;
    }
    throw Error("Invalid WASM section");
  }
  while (pos < bytes.length) {
    const id = bytes[pos++],
      size = readU32(),
      end = pos + size;
    if (end > bytes.length) break;
    if (id === 5) {
      const pages = 512; // 32 MiB, including the runtime and Python heap.
      if (readU32() !== 1 || readU32() !== 1 || readU32() > pages) break;
      const start = pos;
      if (readU32() !== 32768 || pos - start !== 3 || pos !== end) break;
      bytes.set([0x80, 0x84, 0x00], start);
      if (!WebAssembly.validate(bytes)) break;
      return "data:application/wasm;base64," + bytes.toString("base64");
    }
    pos = end;
  }
  throw Error(
    "MicroPython memory layout changed; verify the worker's memory cap",
  );
}

function classicEngine() {
  // Module workers cannot fetch a blob module from an opaque iframe in Chrome.
  // Adapt only the pinned vendor module's ESM entry points for a classic worker.
  const vendor = readFileSync(wasmFile.replace(/\.wasm$/, ".mjs"), "utf8");
  const entry =
    "export default _createMicroPythonModule;export async function loadMicroPython";
  if (!vendor.includes(entry))
    throw Error("Unexpected MicroPython module entry");
  const license = readFileSync(
    new URL("../src/python/MicroPython-LICENSE.txt", import.meta.url),
    "utf8",
  );
  return (
    license
      .split("\n")
      .map((line) => "// " + line)
      .join("\n") +
    "\n(async()=>{" +
    vendor
      .replace(entry, "async function loadMicroPython")
      .replaceAll("import.meta.url", "self.location.href") +
    "\n})();"
  );
}
export function pythonWasm(): Plugin {
  return {
    name: "bounded-python-runtime",
    resolveId: (id) => (id === moduleId ? "\0" + id : null),
    load: (id) =>
      id === "\0" + moduleId
        ? "export const engine = " +
          JSON.stringify(classicEngine()) +
          "; export default " +
          JSON.stringify(cappedRuntime())
        : null,
  };
}
