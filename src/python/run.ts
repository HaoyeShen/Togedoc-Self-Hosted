import workerBody from "./worker-body.js?raw";
import wasm, { engine as runtime } from "virtual:togedoc-python-wasm";
import { limits, prepareProgram } from "./policy";

export type RunEvent = {
  kind: "started" | "output" | "done" | "error";
  text?: string;
};

// The opaque iframe owns the worker. It has no same-origin permission and its
// CSP allows only an inline bootstrap, static blob scripts, and embedded WASM.
const bridge = `
addEventListener("message", function setup(event) {
  if (event.source !== parent || !event.ports[0]) return;
  removeEventListener("message", setup);
  const port = event.ports[0];
  const url = URL.createObjectURL(new Blob([event.data.engine], {type:"text/javascript"}));
  const worker = new Worker(url);
  const close = () => { worker.terminate(); URL.revokeObjectURL(url); };
  worker.onmessage = e => {
    port.postMessage(e.data);
    if (e.data.kind === "done" || e.data.kind === "error") close();
  };
  worker.onerror = e => { e.preventDefault(); port.postMessage({kind:"error",text:"浏览器无法启动 Python 运行环境。"}); close(); };
  addEventListener("pagehide", close, {once:true});
  worker.postMessage(event.data.job);
});`;

export function runPython(
  source: string,
  input: string,
  receive: (event: RunEvent) => void,
) {
  if (input.length > limits.input) throw Error("程序输入最多 4,096 个字符。");
  const program = prepareProgram(source);
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.title = "隔离的 Python 运行环境";
  frame.sandbox.add("allow-scripts");
  frame.referrerPolicy = "no-referrer";
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const csp = `default-src 'none'; script-src 'nonce-${nonce}' blob: 'wasm-unsafe-eval'; worker-src blob:; connect-src data:; base-uri 'none'; form-action 'none'`;
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}"><script nonce="${nonce}">${bridge}</script>`;
  const channel = new MessageChannel();
  let ended = false;
  function stop() {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    channel.port1.close();
    frame.remove();
  }
  function fail(text: string) {
    stop();
    receive({ kind: "error", text });
  }
  let timer = window.setTimeout(
    () => fail("运行环境启动超时，请重新运行。"),
    15000,
  );
  let started = false;
  let received = 0;
  channel.port1.onmessage = ({ data }) => {
    if (ended) return;
    if (data?.kind === "started" && !started) {
      started = true;
      clearTimeout(timer);
      timer = window.setTimeout(
        () => fail("已达到 2 秒运行上限，程序已停止。"),
        limits.milliseconds,
      );
      receive({ kind: "started" });
    } else if (data?.kind === "output" && typeof data.text === "string") {
      received += data.text.length;
      if (received > limits.output) return fail("输出已达到上限。");
      receive({ kind: "output", text: data.text });
    } else if (data?.kind === "done" || data?.kind === "error") {
      stop();
      receive({
        kind: data.kind,
        text: typeof data.text === "string" ? data.text.slice(-1500) : "",
      });
    }
  };
  frame.onload = () => {
    if (!ended)
      frame.contentWindow?.postMessage(
        {
          engine: runtime + "\n" + workerBody,
          job: { wasm, program, input, maxOutput: limits.output },
        },
        "*",
        [channel.port2],
      );
  };
  document.body.append(frame);
  return stop;
}
