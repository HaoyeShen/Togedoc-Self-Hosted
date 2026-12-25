import { useState } from "react";
import { forgetSettings, saveSettings, sessionKey, unlock, type Settings } from "./settings";

export function AgentSettings({ owner, settings, onReady }: { owner: string; settings: Settings; onReady: (next: Settings) => void }) {
  const [endpoint, setEndpoint] = useState(settings.endpoint);
  const [model, setModel] = useState(settings.model);
  const [key, setKey] = useState("");
  const [pass, setPass] = useState("");
  const [remember, setRemember] = useState(!!settings.vault);
  const [replace, setReplace] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const unlocked = !!sessionKey(owner, settings.endpoint);
  const locked = !!settings.vault && !unlocked && !replace;
  return <form className="agent-settings" onSubmit={async e => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      if (locked) { await unlock(owner, settings, pass); onReady(settings); }
      else onReady(await saveSettings(owner, endpoint, model, key, remember, pass));
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }}>
    <h3>{locked ? "解锁本机 API Key" : "我的模型配置"}</h3>
    {locked ? <p>{settings.model} · {new URL(settings.endpoint).host}</p> : <>
      <label>API 地址<input required type="url" placeholder="https://api.example.com/v1" value={endpoint} onChange={e => setEndpoint(e.target.value)} /></label>
      <label>模型名称<input required autoComplete="off" placeholder="服务商提供的模型 ID" value={model} onChange={e => setModel(e.target.value)} /></label>
      <label>API Key<input type="password" autoComplete="off" spellCheck={false} placeholder={unlocked && endpoint === settings.endpoint ? "已解锁，留空可沿用" : "输入自己的 API Key"} value={key} onChange={e => setKey(e.target.value)} /></label>
      <label className="agent-checkbox"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />在此设备加密记住 Key</label>
    </>}
    {(locked || remember) && <label>本机解锁口令<input type="password" autoComplete={locked ? "current-password" : "new-password"} value={pass} onChange={e => setPass(e.target.value)} placeholder={locked ? "输入解锁口令" : "至少 8 个字符"} /></label>}
    <p>{locked ? "口令仅在本机解密时使用。" : "需要支持浏览器跨域请求的 Chat Completions 接口。配置仅用于当前账户。"}{!window.isSecureContext && " 当前网站使用 HTTP，页面传输未加密。"}</p>
    {error && <p role="alert">{error}</p>}
    <button className="primary compact" disabled={busy}>{busy ? "处理中…" : locked ? "解锁" : "保存配置"}</button>
    {locked && <button type="button" className="text-button" onClick={() => { setReplace(true); setPass(""); setError(""); }}>改用新的 Key</button>}
    {settings.endpoint && <button type="button" className="text-button" disabled={busy} onClick={() => {
      forgetSettings(owner); setEndpoint(""); setModel(""); setKey(""); setPass(""); setRemember(false); setReplace(false); setError("");
      onReady({endpoint:"",model:""});
    }}>清除此设备的配置</button>}
  </form>;
}
