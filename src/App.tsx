import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Loader2, X, CircleCheck } from "lucide-react";
import { api, post } from "./api";
import { BoundAuth } from "./components/BoundAuth";
import { avatarImage } from "./avatar";
import { Logo, HeroArt, Modal } from "./components/UI";
import type { Session } from "./types";

type Policy = {localCaptcha?:boolean; githubBound?:boolean; githubOnly?:boolean; emailCaptcha?:boolean; githubLogin?:boolean; emailVerification?:boolean; inviteOnly?:boolean; registrationClosed?:boolean; secureCookies:boolean; demo:boolean};
const bootSteps = 2;
const syncAll = async (owner:string)=>(await import("./personal/store")).syncAll(owner);
type Notify = (message: string, error?: boolean) => void;
export default function App() {
  const [session, setSession] = useState<Session | null>(null),
    [loading, setLoading] = useState(true),
    [httpsRequired, setHttpsRequired] = useState(false),
    [auth, setAuth] = useState<"login" | "register" | null>(null),
    [toast, setToast] = useState<{ message: string; error: boolean } | null>(
      null,
    ),
    [fatal, setFatal] = useState("");
  const [Workbench,setWorkbench]=useState<typeof import("./Workbench").default|null>(null);
  const [entryPolicy,setEntryPolicy]=useState<Policy|null>(null);
  const [progress,setProgress]=useState(0), [connection,setConnection]=useState("连接服务器");
  const [availableUpdate,setAvailableUpdate]=useState(false);
  const connecting=useRef(false);
  const location = useLocation(),
    navigate = useNavigate();
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = useCallback<Notify>((message, error = false) => {
    setToast({ message, error });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }, []);
  const refresh = useCallback(async () => {
    const me = await api<Session>("/me");
    setSession(me);
    return me;
  }, []);
  const signedInId=session?.user.id;
  useEffect(()=>{
    if (!signedInId || location.pathname!=="/") return;
    let active=true;
    const update=async()=>{
      if (document.hidden) return;
      try {
        const current=await api<Session>("/me");
        if(active) setSession(old=>old?.user.id===current.user.id ? {...old, storage:current.storage,storageLimitLabel:current.storageLimitLabel} : old);
      } catch { /* Keep the last server snapshot while offline. */ }
    };
    const timer=setInterval(update,60000);
    document.addEventListener("visibilitychange",update);
    return ()=>{active=false;clearInterval(timer);document.removeEventListener("visibilitychange",update);};
  },[signedInId,location.pathname]);
  const enterWorkspace=useCallback(async(profile:Promise<Session>)=>{
    setLoading(true);
    setProgress(0);
    const step=()=>setProgress(value=>value+1);
    const [module,account]=await Promise.all([
      import("./Workbench").then(value=>{step();return value;}),
      profile.then(value=>{step();return value;}),
    ] as const);
    setWorkbench(()=>module.default);
    setSession(account);
  },[]);
  useEffect(() => {
    (async()=>{
      try {
        const {policy,session:account}=await api<{policy:Policy;session:Session|null}>("/bootstrap");
        setEntryPolicy(policy);
        if(account) await enterWorkspace(Promise.resolve(account));
        else if(policy.secureCookies && window.location.protocol==="http:" && !window.isSecureContext) setHttpsRequired(true);
        else if(policy.demo) {
          await post("/auth/demo");
          await enterWorkspace(api<Session>("/me"));
        } else setAuth("login");
      } catch(error){ setFatal((error as Error).message); }
      finally{ setLoading(false); }
    })();
  },[enterWorkspace]);
  const connect=useCallback(async(manual=false)=>{
    if(!session || connecting.current)return;
    connecting.current=true;setConnection("正在连接…");
    try{
      const health=await api("/health",{signal:AbortSignal.timeout(15000)});
      const entry=document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src;
      setAvailableUpdate(!!(entry && health.entry && new URL(entry).pathname!==health.entry));
      await refresh();
      if(manual)await syncAll(session.user.id);
      window.dispatchEvent(new Event("workspace-refresh"));
      setConnection("已连接 "+new Date().toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit"}));
      if(manual)notify("工作台已连接，云端副本已同步");
    }catch(e){setConnection("重新连接");if(manual)notify((e as Error).message,true);}
    finally{connecting.current=false;}
  },[session?.user.id,notify,refresh]);
  useEffect(()=>{
    if(!session)return;
    const owner=session.user.id, refreshTimer=setInterval(()=>void connect(),30*60000);
    const sync=()=>void syncAll(owner).catch(e=>{setConnection("同步待重试");notify(e.message,true);});
    const timer=setInterval(sync,5*60000);
    window.addEventListener("online",sync);
    return ()=>{clearInterval(refreshTimer);clearInterval(timer);window.removeEventListener("online",sync);};
  },[session?.user.id,connect]);
  useEffect(()=>{
    if(availableUpdate && location.pathname==="/" && !document.querySelector('[role="dialog"]'))window.location.reload();
  },[availableUpdate,location.pathname]);
  async function logout() {
    await post("/auth/logout");
    (await import("./agent/settings")).forgetSessionKeys();
    setEntryPolicy(null);
    setSession(null);
    setAuth("login");
    navigate("/");
  }
  if (loading)
    return (
      <div className="app-loading">
        <Logo />
        <h2>正在准备工作台</h2><progress className="boot-progress" aria-label="工作台加载进度" max={bootSteps} value={progress}/>
        <p>{progress ? "正在打开文件列表" : "正在连接工作台"} · {Math.round(progress*100/bootSteps)}%</p>
      </div>
    );
  if (fatal)
    return (
      <div className="app-loading">
        <Logo />
        <h3>暂时无法连接工作台</h3>
        <p>{fatal}</p>
        <button className="primary" onClick={() => window.location.reload()}>
          重新连接
        </button>
      </div>
    );
  if (httpsRequired) {
    const secureUrl = new URL(window.location.href);
    secureUrl.protocol = "https:";
    return (
      <div className="app-loading">
        <Logo />
        <h3>请通过 HTTPS 登录或创建账号</h3>
        <p>打开安全连接后，浏览器才能保存你的登录状态。</p>
        <a className="primary" href={secureUrl.href}>打开安全网址</a>
      </div>
    );
  }
  return (
    <>
      {session && Workbench ? (
        <Workbench connection={connection} onConnect={()=>void connect(true)}
          session={session} refresh={refresh} notify={notify}
          onAuth={()=>setAuth(session.user.demo?"register":"login")} onLogout={logout}/>
      ) : (
        <div className="auth-background">
          <Logo />
          <h1>团队工作台</h1>
          <HeroArt />
        </div>
      )}
      {auth && (
        <Auth
          initialPolicy={entryPolicy}
          mode={auth}
          setMode={setAuth}
          close={() => {
            if (session) setAuth(null);
          }}
          onDone={async () => {
            try {
              await enterWorkspace(api<Session>("/me"));
              setAuth(null);
              notify("欢迎来到 Togedoc");
            } catch(error){setFatal((error as Error).message);}
            finally{setLoading(false);}
          }}
        />
      )}
      {toast && (
        <div className={`toast ${toast.error ? "error" : ""}`} role="status">
          {toast.error ? <X size={17} /> : <CircleCheck size={17} />}
          <span>{toast.message}</span>
        </div>
      )}
    </>
  );
}

function Auth({
  initialPolicy,mode,
  setMode,
  close,
  onDone,
}: {
  initialPolicy:Policy|null;
  mode: "login" | "register";
  setMode: (m: "login" | "register") => void;
  close: () => void;
  onDone: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [policy,setPolicy]=useState<Policy|null>(initialPolicy);
  const [retry,setRetry]=useState(0);
  const [sending,setSending]=useState(false), [mailStatus,setMailStatus]=useState("");
  const [challenge,setChallenge]=useState(""), [challengeVersion,setChallengeVersion]=useState(0);
  const purpose = mode === "login"
    ? (policy?.localCaptcha ? "login" : null)
    : policy?.registrationClosed ? null
    : policy?.emailCaptcha ? "email"
    : policy?.localCaptcha ? "signup" : null;
  const [challengeError, setChallengeError] = useState("");
  useEffect(() => {
    setChallenge("");
    setChallengeError("");
    if (!purpose) return;
    const controller = new AbortController();
    api<{id:string}>("/auth/human/" + purpose, {signal:controller.signal})
      .then(value => { if (!controller.signal.aborted) setChallenge(value.id); })
      .catch(() => { if (!controller.signal.aborted) setChallengeError("人机验证加载失败，请换一张重试。"); });
    return () => controller.abort();
  }, [purpose, challengeVersion]);
  function githubLogin() {
    window.location.assign("/api/auth/github/start?next="+encodeURIComponent(window.location.pathname));
  }
  async function sendCode(form: HTMLFormElement) {
    const email=form.elements.namedItem("email") as HTMLInputElement;
    if (!email.reportValidity()) return;
    const formData=new FormData(form);
    const answer=String(formData.get("answer") || "").trim();
    if(policy?.emailCaptcha && (!challenge || !/^[0-9]{6}$/.test(answer))) {
      setMailStatus("请先输入图中的六位数字"); return;
    }
    setSending(true); setMailStatus("");
    try {
      await post("/auth/email-code",{email:email.value.trim(),inviteCode:formData.get("inviteCode") || "",challenge,answer});
      setMailStatus("验证码已发送，10 分钟内有效。");
    } catch (e) { setMailStatus((e as Error).message); if(policy?.emailCaptcha) setChallengeVersion(n=>n+1); }
    finally { setSending(false); }
  }
  useEffect(()=>{
    if(initialPolicy && (mode==="login" || initialPolicy.githubBound) && !retry){setPolicy(initialPolicy);return;}
    let active=true;
    setPolicy(null);
    api("/health").then(value=>{if(active)setPolicy(value);}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[mode,retry,initialPolicy]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !policy) return;
    setBusy(true);
    setError("");
    const data = Object.fromEntries(new FormData(e.currentTarget));
    if (purpose && purpose !== "email") data.challenge = challenge;
    let accountCreated = false;
    try {
      if (mode === "register" && data.picture instanceof File && data.picture.size) data.avatar = await avatarImage(data.picture);
      delete data.picture;
      await post("/auth/" + mode, data);
      accountCreated = mode === "register";
      await onDone();
    } catch (err) {
      if (accountCreated) {
        setMode("login");
        setError("账号已创建，但未能打开工作台。请使用刚才的邮箱和密码登录。");
      } else {
        setError((err as Error).message);
        if (purpose) setChallengeVersion(n => n + 1);
        if (mode === "register") setRetry(n => n + 1);
      }
    } finally {
      setBusy(false);
    }
  }
  if (policy?.githubBound) {
    return <BoundAuth close={close} onDone={onDone} registrationClosed={!!policy.registrationClosed} githubLogin={!!policy.githubLogin}
      register={mode==="register"} setRegister={value => setMode(value ? "register" : "login")}/>;
  }
  if (policy?.githubOnly) {
    return <Modal title="登录 Togedoc" onClose={close}>
      {policy.githubLogin ? <button type="button" className="primary full" onClick={githubLogin}>使用 GitHub 登录或注册</button>
        : <p role="alert">GitHub 登录暂不可用，请联系管理员。</p>}
    </Modal>;
  }
  return (
    <Modal
      title={mode === "register" ? "创建账号" : "欢迎回来"}
      onClose={close}
    >
      <form onSubmit={submit} className="form">
        {mode === "register" && <label>头像（选填）<input name="picture" type="file" accept="image/jpeg,image/png,image/webp" /></label>}
        {mode === "register" && (
          <label>
            你的名字
            <input
              name="name"
              placeholder="如何称呼你"
              maxLength={32}
              required
              autoFocus
            />
          </label>
        )}
        <label>
          邮箱地址
          <input
            type="email"
            name="email"
            autoComplete="email"
            placeholder="you@company.com"
            required
          />
        </label>
        <label>
          密码
          <input
            type="password"
            name="password"
            minLength={mode === "register" ? 8 : 1}
            maxLength={128}
            autoComplete={
              mode === "register" ? "new-password" : "current-password"
            }
            placeholder="至少 8 个字符"
            required
          />
        </label>
        {mode==="register" && policy?.inviteOnly && <label>注册邀请码<input name="inviteCode" autoComplete="off" autoCapitalize="characters" spellCheck={false} required maxLength={48} placeholder="输入站点管理员提供的邀请码"/></label>}
        {purpose && <div className="local-challenge">
          {challenge && <div key={challenge}>
            <img width="230" height="75" src={`/api/auth/human/${purpose}/${challenge}/image`} alt="六位数字验证码"/>
            <details><summary>听验证码（英语数字）</summary><audio controls preload="none" src={`/api/auth/human/${purpose}/${challenge}/audio`}/></details>
            <label>人机验证<input name="answer" inputMode="numeric" maxLength={6} pattern="[0-9]{6}" required={purpose !== "email"} autoComplete="off" placeholder="输入图中的六位数字"/></label>
          </div>}
          {challengeError && <p role="alert">{challengeError}</p>}
          <button type="button" className="text-button" onClick={()=>setChallengeVersion(n=>n+1)}>换一张</button>
        </div>}
        {mode==="register" && policy?.emailVerification && <>
          <label>邮箱验证码<input name="emailCode" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required /></label>
          <button className="secondary" type="button" disabled={sending || policy.registrationClosed} onClick={e=>void sendCode(e.currentTarget.form!)}>{sending ? "发送中…" : "发送验证码"}</button>
          {mailStatus && <p role="status">{mailStatus}</p>}
        </>}
        {mode==="register" && policy?.registrationClosed && <p className="form-error">目前已暂停新账号注册。</p>}
        {mode==="register" && !policy && error && <button className="secondary" type="button" onClick={()=>setRetry(n=>n+1)}>重新获取注册设置</button>}
        {error && <p className="form-error">{error}</p>}
        <button className="primary full" disabled={busy || !policy || (!!purpose && purpose !== "email" && !challenge) || (mode==="register" && policy.registrationClosed)}>
          {busy ? <Loader2 size={17} className="spin" /> : null}
          {mode === "register" ? "创建账号" : "登录"}
        </button>
        {policy?.githubLogin && <button type="button" className="secondary full" onClick={githubLogin}>使用 GitHub 登录</button>}
        <p className="form-switch">
          {mode === "register" ? "已经有账号？" : "还没有账号？"}
          <button
            type="button"
            onClick={() => {
              setError("");
              setMode(mode === "register" ? "login" : "register");
            }}
          >
            {mode === "register" ? "去登录" : "创建账号"}
          </button>
        </p>
      </form>
    </Modal>
  );
}
