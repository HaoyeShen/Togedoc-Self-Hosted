import { useEffect, useRef, useState } from "react";
import { Play, Square, X } from "lucide-react";
import type { Doc } from "yjs";
import { limits } from "./policy";

const loadRuntime = () => import("./run");

export default function PythonConsole({ doc }: { doc: Doc }) {
  const [open, setOpen] = useState(false),
    [input, setInput] = useState("");
  const [output, setOutput] = useState(""),
    [error, setError] = useState("");
  const [status, setStatus] = useState("就绪"),
    [busy, setBusy] = useState(false);
  const active = useRef<{ stop?: () => void } | null>(null);
  useEffect(() => {
    if (navigator.onLine) void loadRuntime().catch(() => {});
    return () => {
      active.current?.stop?.();
      active.current = null;
    };
  }, [doc]);

  async function start() {
    if (active.current) return;
    const job: { stop?: () => void } = {};
    active.current = job;
    const source = doc.getText("source").toString();
    setOpen(true);
    setOutput("");
    setError("");
    setBusy(true);
    setStatus("正在准备");
    try {
      const { runPython } = await loadRuntime().catch(() => {
        throw new Error("无法加载 Python 运行环境，请检查网络后重试。");
      });
      if (active.current !== job) return;
      job.stop = runPython(
        source,
        input,
        (e) => {
          if (e.kind === "output") {
            setOutput((s) => s + e.text);
            return;
          }
          if (e.kind === "started") {
            setStatus("运行中");
            return;
          }
          active.current = null;
          setBusy(false);
          setStatus(e.kind === "done" ? "运行完成" : "运行失败");
          if (e.kind === "error") setError(e.text || "程序未能完成。");
        },
      );
    } catch (e) {
      if (active.current !== job) return;
      active.current = null;
      setBusy(false);
      setStatus("运行失败");
      setError((e as Error).message);
    }
  }
  function stop() {
    active.current?.stop?.();
    active.current = null;
    setBusy(false);
    setStatus("已停止");
  }
  return (
    <section className="python-console" aria-label="Python 运行面板">
      <div className="python-run-bar">
        {busy ? (
          <button type="button" className="python-run" onClick={stop}>
            <Square size={14} />
            停止运行
          </button>
        ) : (
          <button type="button" className="python-run" data-run-python title="运行（Ctrl / ⌘ + Enter）" onClick={start}>
            <Play size={15} />
            运行
          </button>
        )}
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          输入与输出
        </button>
        <span aria-live="polite">{status}</span>
      </div>
      {open && (
        <div className="python-io">
          <label>
            程序输入
            <textarea
              aria-label="程序输入"
              rows={3}
              maxLength={limits.input}
              spellCheck={false}
              placeholder="使用 input() 时，每行填写一个值"
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
          </label>
          <div className="python-output">
            <strong>运行输出</strong>
            <pre aria-label="运行输出">{output}</pre>
            {error && (
              <pre className="python-error" role="alert">
                {error}
              </pre>
            )}
          </div>
          <details>
            <summary>支持的程序</summary>
            <p>
              支持输入输出、算术、条件、循环、列表和简单函数。代码在本浏览器中运行，每次最多
              2 秒，虚拟机内存上限为 32 MiB，输出最多 16
              KiB。导入模块、访问文件和联网操作均受限。
            </p>
          </details>
          <button
            className="python-console-close"
            aria-label="收起运行面板"
            onClick={() => setOpen(false)}
          >
            <X size={15} />
          </button>
        </div>
      )}
    </section>
  );
}
