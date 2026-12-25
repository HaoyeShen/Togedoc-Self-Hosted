// Appended only to the trusted, locally bundled MicroPython module. The source
// being edited is sent as message data and never becomes JavaScript.
self.onmessage = async ({ data: { wasm, program, input, maxOutput } }) => {
  const bytes = new Uint8Array(maxOutput);
  let used = 0,
    sent = 0,
    exhausted = false;
  const decoder = new TextDecoder();
  function flush(final = false) {
    if (used === sent && !final) return;
    const text = decoder.decode(bytes.subarray(sent, used), { stream: !final });
    sent = used;
    if (text) self.postMessage({ kind: "output", text });
  }
  function write(chunk) {
    if (exhausted) throw Error("Output limit");
    if (chunk.length > bytes.length - used) {
      exhausted = true;
      flush(true);
      self.postMessage({
        kind: "error",
        text: "输出达到 16 KiB 上限，程序已停止。",
      });
      throw Error("Output limit");
    }
    bytes.set(chunk, used);
    used += chunk.length;
    if (used - sent >= 512 || (sent === 0 && chunk[chunk.length - 1] === 10))
      flush();
  }
  try {
    const mp = await globalThis.loadMicroPython({
      url: wasm,
      heapsize: 1024 * 1024,
      pystack: 1024,
      linebuffer: false,
      stdout: write,
      stderr: write,
      stdin: () => null,
    });
    mp.globals.set("_td_stdin", input);
    mp.runPython(`
_td_lines = iter(_td_stdin.split("\\n") if _td_stdin else [])
def _td_input(prompt=""):
    if prompt:
        print(prompt, end="")
    try:
        return next(_td_lines)
    except StopIteration:
        raise EOFError("请先在程序输入中按行填写数据，再重新运行")
`);
    self.postMessage({ kind: "started" });
    mp.runPython(program);
    flush(true);
    if (!exhausted) self.postMessage({ kind: "done" });
  } catch (err) {
    if (!exhausted) {
      flush(true);
      self.postMessage({
        kind: "error",
        text: String(err?.message || err)
          .replaceAll("_tdv_", "")
          .slice(-1500),
      });
    }
  } finally {
    self.close();
  }
};
