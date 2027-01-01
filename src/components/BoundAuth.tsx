import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2, RefreshCw, ShieldCheck, Volume2 } from "lucide-react";
import { api, post } from "../api";
import { Modal } from "./UI";

export function BoundAuth({ close, onDone, registrationClosed, githubLogin, register, setRegister, inline = false }: {
  close: () => void;
  onDone: () => Promise<void>;
  registrationClosed: boolean;
  githubLogin: boolean;
  register: boolean;
  setRegister: (value: boolean) => void;
  inline?: boolean;
}) {
  const [challenge, setChallenge] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [challengeError, setChallengeError] = useState("");
  const submitting = useRef(false);
  useEffect(() => {
    if (register) return;
    const controller = new AbortController();
    setChallenge("");
    setChallengeError("");
    api<{id: string}>("/auth/human/login", { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setChallenge(result.id); })
      .catch(() => { if (!controller.signal.aborted) setChallengeError("验证码暂时无法加载，请换一张重试。"); });
    return () => controller.abort();
  }, [attempt, register]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!challenge || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await post("/auth/login", { ...Object.fromEntries(new FormData(event.currentTarget)), challenge });
      await onDone();
    } catch (err) {
      setError((err as Error).message);
      setChallenge("");
      setAttempt(value => value + 1);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function openAuth(method: "signup" | "github") {
    const params = new URLSearchParams({ method, next: window.location.pathname });
    window.location.assign("/api/auth/github/start?" + params);
  }
  const title = register ? "创建账号" : "登录 Togedoc";
  const subtitle = register ? "两种方式均需完成人机验证并绑定 GitHub 账号" : "输入邮箱密码与验证码，或直接通过 GitHub 登录";
  const content = register ? <div className="form auth-form-stack">
    {registrationClosed ? <p className="form-error" role="status">目前已暂停新账号注册。</p> : <>
      <div className="auth-note"><ShieldCheck size={16} aria-hidden="true" /><span>两种注册方式都需要完成人机验证并绑定 GitHub。</span></div>
      <button type="button" className="primary full" disabled={!githubLogin} onClick={() => openAuth("signup")}>用邮箱和密码注册</button>
      <button type="button" className="secondary full" disabled={!githubLogin} onClick={() => openAuth("github")}>使用 GitHub 注册</button>
      {!githubLogin && <p className="auth-hint" role="status">GitHub 登录暂未配置，请联系站点管理员。</p>}
    </>}
    <p className="form-switch">已有账号？<button type="button" onClick={() => { setError(""); setRegister(false); }}>去登录</button></p>
  </div> : <form className="form auth-form-stack" onSubmit={login}>
    <label>邮箱地址<input name="email" type="email" autoComplete="username" placeholder="you@company.com" maxLength={120} required /></label>
    <label>密码<input name="password" type="password" autoComplete="current-password" placeholder="输入你的密码" maxLength={128} required /></label>
    <div className="captcha-card">
      <div className="captcha-top">
        <span className="captcha-label">人机验证</span>
        <button type="button" className="captcha-refresh" disabled={busy} onClick={() => { setChallenge(""); setAttempt(value => value + 1); }}>
          <RefreshCw size={13} aria-hidden="true" />换一张验证码
        </button>
      </div>
      {challenge ? <div key={challenge} className="captcha-body">
        <div className="captcha-media">
          <img className="captcha-image" width="230" height="75" src={`/api/auth/human/login/${challenge}/image`} alt="六位数字验证码" />
          <input className="captcha-input" aria-label="人机验证" name="answer" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} placeholder="6 位数字" autoComplete="off" required />
        </div>
        <details className="captcha-audio"><summary><Volume2 size={13} aria-hidden="true" />听验证码（英语数字）</summary><audio controls preload="none" src={`/api/auth/human/login/${challenge}/audio`} /></details>
      </div> : !challengeError ? <div className="captcha-loading" role="status"><Loader2 size={15} className="spin" />正在加载验证码…</div> : <p className="form-error" role="alert">{challengeError}</p>}
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="primary full" disabled={busy || !challenge}>{busy && <Loader2 size={16} className="spin" />}{busy ? "正在登录…" : "登录"}</button>
    {githubLogin && <><div className="auth-divider"><span>或</span></div><button type="button" className="secondary full" onClick={() => openAuth("github")}>使用 GitHub 登录</button></>}
    <p className="form-switch">还没有账号？<button type="button" onClick={() => setRegister(true)}>创建账号</button></p>
  </form>;

  if (inline) {
    return <section className="auth-card" aria-label={title}>
      <div className="auth-card-head">
        <h2>{title}</h2>
        <p>{subtitle}</p>
      </div>
      {content}
    </section>;
  }
  return <Modal title={title} subtitle={subtitle} onClose={close}>{content}</Modal>;
}
