import { useEffect, useRef, useState } from "react";
import type { Doc } from "yjs";
import type { OfficeKind } from "../desktop-office/mount.mjs";
import { AgentSettings } from "./AgentSettings";
import { capture, proposal, describe, type Proposal } from "./document.mjs";
import { ask, type GeneratedDraft, type Turn } from "./request";
import { loadSettings, sessionKey } from "./settings";

type Message = Turn & { detail?: string; summary?: string; creation?:GeneratedDraft; pending?: Proposal };
export default function DocumentAgent({ owner, doc, type, name, draft, onGenerate, close }: {
  owner: string; doc: Doc; type: OfficeKind; name: string; draft: { text: string }; onGenerate: (prompt:string, draft?:GeneratedDraft) => void; close: () => void;
}) {
  const [settings, setSettings] = useState(() => loadSettings(owner));
  const [configure, setConfigure] = useState(!sessionKey(owner, settings.endpoint));
  const [prompt, setPrompt] = useState(draft.text);
  const [edit, setEdit] = useState(true);
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const textBox = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (draft.text) { setPrompt(draft.text); setEdit(true); textBox.current?.focus(); }
  }, [draft]);
  useEffect(() => () => { running.current?.abort(); running.current = null; }, [doc, owner]);
  useEffect(() => { bottom.current?.scrollIntoView({block:"nearest"}); }, [messages, busy, configure]);

  async function send() {
    const input = prompt.trim();
    if (!input || running.current) return;
    const key = sessionKey(owner, settings.endpoint);
    if (!key) { setConfigure(true); return; }
    const previous = messages.map(m => m.pending ? {...m, pending: undefined} : m);
    const next: Message[] = [...previous, { role: "user", content: input }];
    const ctrl = new AbortController();
    running.current = ctrl;
    const timer = setTimeout(() => ctrl.abort("timeout"), 120_000);
    setMessages(next); setPrompt(""); setError(""); setBusy(true);
    try {
      const captured = capture(doc, type, name);
      const history = next.slice(-8).map(({ role, content }) => ({role, content: content.slice(-12000)}));
      const result = await ask(settings, key, captured, history, edit, ctrl.signal);
      if (running.current !== ctrl || ctrl.signal.aborted) return;
      const pending = result.operations.length ? proposal(captured, result.operations) : undefined;
      setMessages([...next, { role: "assistant", content: result.reply || (result.creation?"文件草稿已准备好。":"已生成修改方案。"), pending, creation:result.creation,
        summary: pending ? describe(result.operations) : undefined, detail: pending ? JSON.stringify(result.operations, null, 2) : undefined }]);
    } catch (err) {
      if (running.current !== ctrl) return;
      setError(ctrl.signal.aborted ? (ctrl.signal.reason === "timeout" ? "模型响应超时，请重试。" : "已停止请求。") : (err as Error).message);
      setPrompt(input);
      setMessages(previous);
    } finally {
      clearTimeout(timer);
      if (running.current === ctrl) { running.current = null; setBusy(false); }
    }
  }
  function apply(message: Message) {
    if (!message.pending) return;
    try {
      message.pending.apply(doc);
      setMessages(current => current.map(m => m === message ? {...m, pending: undefined, content: m.content + "\n已应用到当前文档。"} : m));
      setError("");
    } catch (err) {
      setMessages(current => current.map(m => m === message ? {...m, pending: undefined} : m));
      setError((err as Error).message);
    }
  }
  return <aside className="doc-agent" aria-label="文档 Agent">
    <header><h2>文档 Agent</h2><button type="button" disabled={busy} onClick={() => { setConfigure(!configure || !sessionKey(owner, settings.endpoint)); setError(""); }}>{configure && sessionKey(owner, settings.endpoint) ? "返回对话" : "模型设置"}</button><button type="button" aria-label="关闭 Agent" onClick={close}>×</button></header>
    {configure ? <AgentSettings owner={owner} settings={settings} onReady={next => {
      if (next.endpoint !== settings.endpoint || next.model !== settings.model) setMessages([]);
      setSettings(next); setConfigure(!sessionKey(owner,next.endpoint)); setError("");
    }}/> : <>
      <div className="agent-thread" aria-live="polite">
        {messages.map((m,i) => <article className={'agent-message ' + m.role} key={i}>
          <strong>{m.role === "user" ? "我" : "Agent"}</strong><p>{m.content}</p>
          {m.summary && <p className="agent-change-summary">{m.summary}</p>}
          {m.detail && <details><summary>查看修改内容</summary><pre>{m.detail}</pre></details>}
          {m.creation && <button type="button" className="primary compact" onClick={()=>onGenerate("",m.creation)}>保存新文件 · {m.creation.file.name}</button>}
          {m.pending && <button type="button" className="primary compact" onClick={() => apply(m)}>应用到当前文档</button>}
        </article>)}
        {busy && <p role="status">模型正在处理…</p>}
        <div ref={bottom}/>
      </div>
      <form className="agent-compose" onSubmit={e => { e.preventDefault(); void send(); }}>
        <label>操作方式<select value={edit ? "edit" : "ask"} onChange={e=>{if(e.target.value==="create")onGenerate(prompt);else setEdit(e.target.value==="edit");}} disabled={busy}><option value="edit">生成修改方案</option><option value="ask">仅问答</option><option value="create">生成新文件</option></select></label>
        <textarea aria-label="给 Agent 的要求" ref={textBox} rows={3} maxLength={12000} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder={edit ? "希望如何修改这份文档？" : "想了解这份文档的哪些内容？"} />
        <p>发送时会将当前文档摘要和最近对话发往 {new URL(settings.endpoint).host}，使用 {settings.model}。</p>
        {error && <p role="alert">{error}</p>}
        {busy ? <button type="button" className="secondary compact" onClick={() => running.current?.abort()}>停止请求</button> : <button className="primary compact" disabled={!prompt.trim()}>发送</button>}
      </form>
    </>}
  </aside>;
}
