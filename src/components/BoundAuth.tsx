import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, post } from "../api";
import { Modal } from "./UI";

export function BoundAuth({ close, onDone, registrationClosed, githubLogin, register, setRegister }: {
  close: () => void;
  onDone: () => Promise<void>;
  registrationClosed: boolean;
  githubLogin: boolean;
  register: boolean;
  setRegister: (value: boolean) => void;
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
  return <Modal title={register ? "创建账号" : "登录 Togedoc"} onClose={close}>
    {register ? <div className="form">
      {registrationClosed ? <p>目前已暂停新账号注册。</p> : <>
        <p>两种注册方式都需要完成人机验证并绑定 GitHub。</p>
        <button type="button" className="primary full" disabled={!githubLogin} onClick={() => openAuth("signup")}>用邮箱和密码注册</button>
        <button type="button" className="secondary full" disabled={!githubLogin} onClick={() => openAuth("github")}>使用 GitHub 注册</button>
      </>}
      <button type="button" className="text-button" onClick={() => { setError(""); setRegister(false); }}>已有账号，去登录</button>
    </div> : <form className="form" onSubmit={login}>
      <label>邮箱地址<input name="email" type="email" autoComplete="username" maxLength={120} required /></label>
      <label>密码<input name="password" type="password" autoComplete="current-password" maxLength={128} required /></label>
      {challenge && <div key={challenge}>
        <img width="230" height="75" src={`/api/auth/human/login/${challenge}/image`} alt="六位数字验证码" />
        <details><summary>听验证码（英语数字）</summary><audio controls preload="none" src={`/api/auth/human/login/${challenge}/audio`} /></details>
        <label>人机验证<input name="answer" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="off" required /></label>
      </div>}
      {!challenge && !challengeError && <p role="status">正在加载验证码…</p>}
      {challengeError && <p role="alert">{challengeError}</p>}
      <button type="button" className="text-button" disabled={busy} onClick={() => { setChallenge(""); setAttempt(value => value + 1); }}>换一张验证码</button>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="primary full" disabled={busy || !challenge}>{busy ? "正在登录…" : "登录"}</button>
      {githubLogin && <button type="button" className="secondary full" onClick={() => openAuth("github")}>使用 GitHub 登录</button>}
      <button type="button" className="text-button" onClick={() => setRegister(true)}>创建账号</button>
    </form>}
  </Modal>;
}
