import "../components/text-menu.mjs";
import "../components/button-hints.mjs";
import "../components/studio-motion";
import "../styles.css";
import "../mobile.css";
import "../themes.css";
import "../components/control-surfaces.css";
import "../components/workspace-motion.css";
import "../polish.css";
import "../components/studio-motion.css";
import "../components/studio-controls.css";
import "../components/text-menu.css";
import "./admin.css";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity, ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronRight, CircleAlert, Clipboard,
  Copy, Database, FileStack, HardDrive, History, KeyRound, Laptop, Layers, Loader2, LockKeyhole,
  LogOut, MailPlus, Moon, RefreshCw, Search, Server, Settings2, ShieldCheck, Sun, Users, X,
} from "lucide-react";
import { Logo, Modal } from "../components/UI";
import { I18nProvider, LanguageSwitcher, useI18n } from "../i18n";
import { chooseTheme, useTheme } from "../theme";
import { call, bytes, message, MiB, stamp, type Audit, type Invite, type Member, type Overview, type Policy } from "./api";
import "./strings";

const sections = { overview: "概览", members: "成员", invites: "邀请", audit: "操作记录", settings: "站点设置" };
type Page = keyof typeof sections;
const policy: Record<Policy, string> = { invite: "仅限邀请", closed: "暂停注册", open: "公开注册" };
const actions: Record<string, string> = {
  generate_invite: "生成邀请码", revoke_invite: "撤销邀请", registration: "调整注册方式",
  disable: "停用账号", enable: "恢复账号", revoke: "撤销登录", maintenance: "维护模式",
  account_default_limit: "默认存储上限", account_limit: "账号存储上限", backup: "数据库备份",
  console_code: "签发控制台授权码", console_login: "登录控制台", console_revoke: "撤销控制台授权",
  console_logout: "退出控制台", invite_only: "仅限邀请", registration_closed: "暂停注册",
  configure_github: "GitHub 登录", register: "注册账号",
};
const commands = {
  Linux: "sudo togedoc console",
  Docker: "docker compose exec -T togedoc python -m python_server.manage console",
  "离线包": "./togedoc console",
  Windows: ".\\togedoc.cmd console",
};
type Operation = { action: string; title: string; detail?: string; subject?: string; args?: Record<string,unknown>; value?: number; inherited?: boolean; danger?: boolean };
type Ask = (op: Operation) => void;
type Go = (next: Page) => void;
const inviteOp: Operation = {action:"generate_invite",title:"生成邀请码",detail:"每个邀请码仅限一人使用，七天内有效。"};
const backupOp: Operation = {action:"backup",title:"备份数据库",detail:"备份保存在服务器的 owner-backups 目录，不含附件、站点配置和管理密钥。"};
const labelTarget = (target: string) => ({
  ...policy, on: "已开启", off: "已关闭",
} as Record<string,string>)[target] ?? (target.startsWith("documents-") ? target : target.replace(/^[a-f0-9-]{36}/i, id => id.slice(0,8)));
function CopyButton({value}: {value: string}) {
  const [copied,set] = useState(false);
  const [failed,fail] = useState(false);
  return <button className="org-icon" type="button" aria-label={copied ? "已复制" : "复制"} data-tip={failed ? "请手动复制" : copied ? "已复制" : "复制"}
    onClick={async () => {
      try { await navigator.clipboard.writeText(value); set(true); fail(false); setTimeout(() => set(false), 1700); }
      catch { fail(true); }
    }}>{failed ? <CircleAlert /> : copied ? <Check /> : <Copy />}</button>;
}
function Access({ enter }: {enter: () => Promise<void>}) {
  const [kind,set] = useState<keyof typeof commands>("Linux");
  const [busy,wait] = useState(false);
  const [error,report] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ref.current || busy) return;
    const code = ref.current.value.trim();
    ref.current.value = "";
    wait(true); report("");
    try { await call("login", {code}); await enter(); }
    catch (e) { report(message(e)); ref.current?.focus(); }
    finally { wait(false); }
  }
  return <main className="org-access">
    <section className="org-auth org-panel">
      <div className="org-art">
        <img src="/assets/optimized/workspace-hero.webp" alt="" />
        <div><ShieldCheck size={22} />Togedoc</div>
        <strong>组织控制台</strong><p>管理成员、邀请和站点设置</p>
        <small data-i18n-skip>{location.host}</small>
      </div>
      <div className="org-auth-side">
        <h1>管理员登录</h1>
        <p>在组织服务器上运行对应命令，获取单次授权码。</p>
        <div role="group" className="org-choice" aria-label="安装方式">
          {(Object.keys(commands) as (keyof typeof commands)[]).map(k =>
            <button key={k} aria-pressed={k===kind} onClick={()=>set(k)}>{k}</button>)}
        </div>
        <div className="org-command"><code>{commands[kind]}</code><CopyButton value={commands[kind]}/></div>
        <form onSubmit={submit}>
          <label>授权码<input type="password" name="code" ref={ref} required maxLength={64} autoComplete="off" spellCheck={false} placeholder="输入五分钟内生成的授权码" /></label>
          {error && <p role="alert">{error}</p>}
          <button className="org-main" disabled={busy}>{busy ? <Loader2 className="spin" /> : <KeyRound/>}进入控制台</button>
        </form>
        <small><LockKeyhole size={14}/>授权仅在当前浏览器生效，30 分钟后自动退出。</small>
      </div>
    </section>
  </main>;
}
function Records({items,compact=false}:{items: Audit[];compact?:boolean}) {
  const {locale}=useI18n();
  return <div className="org-records">
    {!items.length && <p className="org-empty">暂无操作记录</p>}
    {items.map((item,i)=>{
      const Icon = item.action.includes("invite") ? MailPlus : item.action.includes("account") || item.action==="backup" ? Database : item.action.includes("console") ? ShieldCheck : Settings2;
      return <div className="org-record" key={item.created+i}>
        <span className="org-record-glyph"><Icon/></span>
        <span>{actions[item.action] || item.action}</span>
        <small className="org-target" data-i18n-skip={compact && item.target.startsWith("documents-") ? true : undefined}>{compact && item.target.startsWith("documents-") ? "" : labelTarget(item.target)}</small>
        <time dateTime={item.created}>{stamp(item.created,locale)}</time>
      </div>;
    })}
  </div>;
}
function Meter({used, cap}: {used:number;cap:number}) {
  return <div className="org-meter">
    <div><span>{bytes(used)}</span><small>{cap ? "/ " + bytes(cap) : "无上限"}</small></div>
    {!!cap && <div className="org-track"><span style={{width:Math.min(100,100*used/cap)+"%"}}/></div>}
  </div>;
}
function Field({name,children}:{name:string;children:React.ReactNode}) {
  return <div className="org-field"><span>{name}</span><strong>{children}</strong></div>;
}
function Summary({data, go, ask}: {data: Overview;go:Go;ask:Ask}) {
  const {locale}=useI18n();
  const stats = [
    [Users,"组织成员",data.registered, data.disabled,"已停用"],
    [Layers,"团队空间",data.teams,data.invitations,"有效邀请"],
    [FileStack,"文档总数",data.team_documents+data.cloud_documents,data.cloud_documents,"个人云文档"],
    [Activity,"协作连接",data.editing_connections,data.active_documents,"活跃文档"],
  ] as const;
  return <>
    <section className="org-stats org-panel" aria-label="概览">
      {stats.map(([Icon,key,amount,num,sub])=><div key={key} className="org-stat">
        <div><Icon/>{key}</div><strong>{amount.toLocaleString(locale)}</strong>
        <small><span>{sub}</span><b>{num.toLocaleString(locale)}</b></small>
      </div>)}
    </section>
    <div className="org-columns">
      <section className="org-panel">
        <div className="org-panel-head"><h2><History/>最近操作</h2><button className="org-link" onClick={()=>go("audit")}>查看全部<ChevronRight/></button></div>
        <Records items={data.recent} compact/>
      </section>
      <section className="org-panel org-status">
        <div className="org-panel-head"><h2><Server/>站点状态</h2><button className="org-link" onClick={()=>go("settings")}>管理<ChevronRight/></button></div>
        <Field name="注册方式">{policy[data.registrationMode]}</Field>
        <Field name="已用云存储">{bytes(data.storage.used)}</Field>
        <Field name="磁盘可用">{bytes(data.disk_free_mb*MiB)}</Field>
        <Field name="最近备份">{data.lastBackup ? stamp(data.lastBackup,locale) : "尚未备份"}</Field>
        <button className="org-soft" onClick={()=>ask(backupOp)}><Database/>备份数据库</button>
      </section>
    </div>
  </>;
}

function Members({items, search, offset, query, ask}:{items:Member[];search:(query:string, offset:number)=>void;offset:number;query:string;ask:Ask}) {
  const {locale}=useI18n();
  return <section className="org-panel org-members">
    <div className="org-panel-head">
      <h2><Users/>组织成员</h2>
      <label className="org-search"><Search/><input type="search" placeholder="搜索姓名或邮箱" aria-label="搜索姓名或邮箱" maxLength={120} value={query}
        onChange={e=>search(e.target.value,0)} /></label>
    </div>
    {!items.length && <p className="org-empty">{query?"未找到成员":"暂无成员，生成邀请码后即可邀请成员加入。"}</p>}
    {items.map(m=><div className="org-member" key={m.id}>
      <div className="org-person" data-i18n-skip><span>{Array.from(m.name)[0]}</span><div><strong>{m.name}</strong><small>{m.email}</small></div></div>
      <span className={"org-state"+(m.disabled?" is-muted":"")}>{m.disabled?"已停用":"正常"}</span>
      <div className="org-enrolled"><small>加入时间</small><time>{stamp(m.created_at,locale)}</time></div>
      <Meter used={m.used} cap={m.effectiveCap}/>
      <div className="org-actions">
        <button className="org-link" onClick={()=>ask({action:"account_limit",title:"账号存储上限",args:{id:m.id},subject:m.email,value:m.effectiveCap, inherited:m.overrideCap===null})}>调整容量</button>
        {!m.disabled && <button className="org-link" onClick={()=>ask({action:"revoke",title:"撤销登录",detail:"此成员在所有设备上的登录将立即失效。",subject:m.email,args:{id:m.id},danger:true})}>撤销登录</button>}
        <button className={m.disabled?"org-link":"org-link org-red"} onClick={()=>ask({action:m.disabled?"enable":"disable",title:m.disabled?"恢复账号":"停用账号",
          detail:m.disabled?"此成员可重新登录。":"登录和现有分享链接将失效，文件仍会保留。",subject:m.email,args:{id:m.id},danger:!m.disabled})}>{m.disabled?"恢复账号":"停用账号"}</button>
      </div>
    </div>)}
    {(offset>0 || items.length===30) && <div className="org-actions org-pager">
      <button className="org-soft" disabled={!offset} onClick={()=>search(query,offset-30)}><ArrowLeft/>上一页</button>
      <button className="org-soft" disabled={items.length<30} onClick={()=>search(query,offset+30)}>下一页<ArrowRight/></button>
    </div>}
  </section>;
}
function Invitations({items,ask}: {items:Invite[];ask:Ask}) {
  const {locale}=useI18n();
  return <section className="org-panel org-invites">
    <div className="org-panel-head"><h2><MailPlus/>邀请码</h2><small>仅显示最近 200 条</small></div>
    {!items.length && <p className="org-empty">尚未生成邀请码</p>}
    {items.map(r=>{
      const state = r.revoked ? "已撤销" : r.used ? "已使用" : r.expires <= Date.now()/1000 ? "已过期" : "待使用";
      return <div key={r.id} className="org-invite">
        <code>•••••&nbsp; {r.hint}</code><span className={state==="待使用"?"org-state":"org-state is-muted"}>{state}</span>
        <span><small>创建时间</small>{stamp(r.created,locale)}</span>
        <span><small>到期时间</small>{stamp(r.expires,locale)}</span>
        <div>{state==="待使用" && <button className="org-link org-red" onClick={()=>ask({action:"revoke_invite",title:"撤销邀请",detail:"撤销后，此邀请码将立即失效。",subject:"••••• "+r.hint,args:{id:r.id},danger:true})}>撤销邀请</button>}</div>
      </div>;
    })}
  </section>;
}


function Settings({data, ask}:{data:Overview;ask:Ask}) {
  const {locale} = useI18n();
  return <div className="org-columns org-settings">
    <section className="org-panel">
      <h2><Settings2/>访问与存储</h2>
      <p>注册方式</p>
      <div className="org-choice" role="group" aria-label="注册方式">
        {(Object.keys(policy) as Policy[]).map(mode=><button key={mode} aria-pressed={data.registrationMode===mode} onClick={()=>{
          if(mode!==data.registrationMode) ask({action:"registration",title:policy[mode],args:{mode},danger:mode==="open",
            detail:mode==="open"?"任何能访问本站的人都可以注册。":mode==="closed"?"暂停创建新账号，现有成员仍可登录。":"新成员必须使用有效的邀请码注册。"});
        }}>{policy[mode]}</button>)}
      </div>
      <Field name="邮件验证">{data.emailVerification?"已开启":"已关闭"}</Field>
      <Field name="GitHub 登录">{data.github_login?"已开启":"已关闭"}</Field>
      <div className="org-divider"/>
      <Field name="默认存储上限">{data.storage.defaultCap?bytes(data.storage.defaultCap):"无上限"}</Field>
      <button className="org-soft" onClick={()=>ask({action:"account_default_limit",title:"默认存储上限",value:data.storage.defaultCap})}><HardDrive/>调整容量</button>
      <div className="org-divider"/>
      <h2><Laptop/>客户端分发</h2>
      <p>成员可以在工作台下载管理员导入的安装包。</p>
      {Object.entries({"mac-pkg":"macOS · PKG","windows-exe":"Windows x64",linux:"Linux x64","linux-arm64":"Linux ARM64",mac:"Community · macOS",windows:"Community · Windows"}).map(([key,label])=>
        <Field key={key} name={label}>{data.clients.includes(key)?"可下载":"未导入"}</Field>)}
    </section>
    <div className="org-stack">
      <section className="org-panel">
        <h2><Server/>站点状态</h2>
        <div className="org-command"><code>{location.origin}</code><CopyButton value={location.origin}/></div>
        <Field name="运行时长"><span>{Math.floor(data.uptime_minutes/60)} h {data.uptime_minutes%60} min</span></Field>
        <Field name="磁盘可用">{bytes(data.disk_free_mb*MiB)}</Field>
        <Field name="最近备份">{data.lastBackup ? stamp(data.lastBackup,locale) : "尚未备份"}</Field>
        <button className="org-soft" onClick={()=>ask(backupOp)}><Database/>备份数据库</button>
      </section>
      <section className="org-panel">
        <h2><ShieldCheck/>维护模式</h2>
        <p>维护期间，成员无法访问工作台，管理员仍能使用控制台。</p>
        <button className={data.maintenance?"org-main":"org-soft org-red"} onClick={()=>ask({action:"maintenance",title:data.maintenance?"结束维护":"开始维护",
          detail:data.maintenance?"工作台将恢复访问。":"协作连接将断开，请先通知成员保存修改。",args:{enabled:!data.maintenance},danger:!data.maintenance})}>
          {data.maintenance?"结束维护":"开始维护"}</button>
      </section>
    </div>
  </div>;
}

function Confirm({op,close,done,logout}:{op:Operation;close:()=>void;done:(notice:string)=>void;logout:()=>void}) {
  const [busy,wait]=useState(false);
  const [error,report]=useState("");
  const [inherit,follow]=useState(op.inherited ?? false);
  const [code,reveal]=useState("");
  const [warning,warn]=useState(false);
  const finish = ()=>{ if(busy)return; if(code || warning) done(""); else close(); };
  async function apply(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const args = {...op.args};
    if(op.value!==undefined) {
      const input = new FormData(event.currentTarget);
      args.mib = inherit ? 0 : Number(input.get("mib"));
      if (op.inherited!==undefined) args.inherit = inherit;
    }
    wait(true); report("");
    try {
      if (op.action==="logout") { await call("logout"); logout(); return; }
      const {value} = await call(op.action,args);
      if(value.code) reveal(value.code);
      else if(value.unsaved?.length) warn(true);
      else done(op.action==="backup"?"数据库已备份":"设置已更新");
    } catch(e) { report(message(e)); }
    finally { wait(false); }
  }
  return <Modal title={code?"邀请码已生成":op.title} onClose={finish} dismissible={!busy}>
    {code ? <div className="org-confirm">
      <p>完整邀请码只显示一次，请通过私密渠道发送。</p>
      <div className="org-command"><code>{code}</code><CopyButton value={code}/></div>
      <button className="org-main" onClick={finish}>完成</button>
    </div> : warning ? <div className="org-confirm"><p role="alert">部分文档未能保存，请保留客户端副本并检查磁盘和存储上限。</p><button className="org-soft" onClick={finish}>关闭</button></div> :
      <form className="org-confirm" onSubmit={apply}>
        {op.subject && <strong data-i18n-skip>{op.subject}</strong>}
        {op.detail && <p>{op.detail}</p>}
        {op.inherited!==undefined && <label><input type="checkbox" checked={inherit} onChange={e=>follow(e.target.checked)}/>跟随默认上限</label>}
        {op.value!==undefined && !inherit && <>
          <label>存储上限（MiB）<input name="mib" type="number" min={0} max={1073741824} step={1} defaultValue={Math.round(op.value/MiB)} required /></label>
          <p>填 0 表示无上限。降低上限不会删除已有文件。</p>
        </>}
        {error && <p role="alert">{error}</p>}
        <div className="org-actions"><button className="org-soft" type="button" onClick={close} disabled={busy}>取消</button>
          <button className={"org-main"+(op.danger?" is-danger":"")} disabled={busy}>{busy&&<Loader2 className="spin"/>}确认</button>
        </div>
      </form>}
  </Modal>;
}

function Console() {
  const [page,setPage]=useState<Page>("overview");
  const [data,update]=useState<Overview|null>();
  const [members,list]=useState<Member[]>([]);
  const [invites,show]=useState<Invite[]>([]);
  const [records,log]=useState<Audit[]>([]);
  const [filter,search]=useState({query:"",offset:0});
  const [pending,wait]=useState(false);
  const [operation,ask]=useState<Operation>();
  const [notice,say]=useState("");
  const [error,report]=useState("");
  const [refresh,bump]=useState(0);
  const {theme}=useTheme();
  const {t,locale}=useI18n();
  const sequence=useRef(0);
  const deadline=useRef(0);
  const lock=useCallback(()=>{
    sequence.current++; deadline.current=0;
    update(null); ask(undefined); list([]); show([]); log([]); say(""); report("");
    search({query:"",offset:0}); setPage("overview"); wait(false);
  },[]);
  const read=useCallback(async ()=>{
    const current=++sequence.current;
    wait(true); report("");
    try {
      const {value,expiresIn} = await call<Overview>("overview");
      if(current!==sequence.current)return;
      deadline.current=Date.now()+expiresIn*1000;
      update(value);
    } catch(e) {
      if(current===sequence.current) { report(message(e)); update(prev=>prev??null); }
    } finally { if (current===sequence.current) wait(false); }
  },[]);
  const authorized=!!data;
  useEffect(()=>{
    window.addEventListener("console-locked",lock);
    void read();
    const tick=()=>{
      if(!deadline.current)return;
      if(deadline.current<=Date.now()){lock();return;}
      if(!document.hidden){ void read(); bump(v=>v+1); }
    };
    const interval=window.setInterval(tick,60000);
    const onShow=(e:PageTransitionEvent)=>{if(e.persisted)tick();};
    document.addEventListener("visibilitychange",tick);
    window.addEventListener("pageshow",onShow);
    return ()=>{
      window.removeEventListener("console-locked",lock);
      document.removeEventListener("visibilitychange",tick);
      window.removeEventListener("pageshow",onShow);
      window.clearInterval(interval);
    };
  },[lock,read]);
  useEffect(()=>{
    if (!data || !deadline.current) return;
    const timeout=setTimeout(lock,Math.max(0,deadline.current-Date.now()));
    return ()=>clearTimeout(timeout);
  },[data,lock]);
  useEffect(()=>{
    if(!authorized || !["members","invites","audit"].includes(page))return;
    const controller=new AbortController();
    async function fetchPage(){
      try {
        if(page==="members") list((await call<Member[]>("accounts",filter,controller.signal)).value);
        else if(page==="invites") show((await call<{items:Invite[]}>("invites",{},controller.signal)).value.items);
        else log((await call<Audit[]>("audit",{},controller.signal)).value);
      } catch(e){if(!controller.signal.aborted)report(message(e));}
    }
    const id=setTimeout(fetchPage, page==="members" && filter.query ? 180 : 0);
    return ()=>{clearTimeout(id);controller.abort();};
  },[page,filter,refresh,authorized]);
  useEffect(()=>{
    if(!notice)return;
    const timeout=setTimeout(()=>say(""),3600);
    return ()=>clearTimeout(timeout);
  },[notice]);
  useEffect(()=>{ document.title=t("组织控制台")+" · Togedoc"; },[locale,t]);
  const go=(section:Page)=>{setPage(section); report("");window.scrollTo(0,0);};
  function reload() {bump(v=>v+1);void read();}
  return <>
    <header className="org-top"><div className="org-wrap">
      <a href="/" className="org-brand"><Logo small/></a>
      {data && <nav className="org-nav" aria-label="组织控制台">{(Object.keys(sections) as Page[]).map(key=>
        <button key={key} onClick={()=>go(key)} aria-current={page===key?"page":undefined}>{sections[key]}</button>)}</nav>}
      <div className="org-tools">
        <a className="org-link" href="/">工作台<ArrowUpRight/></a>
        <LanguageSwitcher compact/>
        <button className="org-icon" aria-label={theme==="dark"?"切换到浅色模式":"切换到深色模式"} onClick={()=>chooseTheme(theme==="dark"?"blue":"dark")}>{theme==="dark"?<Sun/>:<Moon/>}</button>
        {data && <button className="org-icon" aria-label="退出控制台" onClick={()=>ask({title:"退出控制台",action:"logout",detail:"下次进入需要从服务器获取新的授权码。"})}><LogOut/></button>}
      </div>
    </div></header>
    {data===undefined ? <div className="org-access"><Loader2 className="spin"/></div> : !data ? <Access enter={read}/> :
      <main className="org-wrap org-body">
        <div className="org-heading">
          <div>
            <div className="org-eyebrow"><span>组织控制台</span><span> / </span><span data-i18n-skip>{location.host}</span></div>
            <div className="org-title"><h1 data-i18n-skip={page==="overview"?true:undefined}>{page==="overview"?data.organization:sections[page]}</h1>
              {page==="overview" && <span className={"org-state"+(data.maintenance?" is-warn":"")}><i/>{data.maintenance?"维护中":"运行正常"}</span>}
            </div>
          </div>
          <div className="org-actions">
            <button className="org-soft" aria-label="刷新" disabled={pending} onClick={reload}><RefreshCw className={pending?"spin":""}/></button>
            {page!=="audit" && page!=="settings" && <button className="org-main" onClick={()=>ask(inviteOp)}><MailPlus/>生成邀请码</button>}
          </div>
        </div>
        {data.maintenance && <div className="org-banner"><CircleAlert/>工作台正在维护，成员暂时无法访问。<button className="org-link" onClick={()=>go("settings")}>站点设置</button></div>}
        {data.registrationMode!=="invite" && page==="invites" && <div className="org-banner"><CircleAlert/>{data.registrationMode==="open"?"当前允许公开注册，无需邀请码。":"注册已暂停，请先恢复邀请注册。"}<button className="org-link" onClick={()=>go("settings")}>站点设置</button></div>}
        <div key={page} className="org-page">
          {page==="overview" && <Summary data={data} go={go} ask={ask}/>}
          {page==="members" && <Members items={members} {...filter} search={(query,offset)=>search({query,offset})} ask={ask}/>}
          {page==="invites" && <Invitations items={invites} ask={ask}/>}
          {page==="audit" && <section className="org-panel"><div className="org-panel-head"><h2><Clipboard/>操作记录</h2><small>仅显示最近 50 条</small></div><Records items={records}/></section>}
          {page==="settings" && <Settings data={data} ask={ask}/>}
        </div>
      </main>}
    {operation && <Confirm op={operation} close={()=>ask(undefined)} done={msg=>{ask(undefined);say(msg);reload();}} logout={lock}/>}
    {(notice||error) && <div role={error?"alert":"status"} className="org-toast">{error?<CircleAlert/>:<Check/>}{error||notice}<button className="org-icon" aria-label="关闭" onClick={()=>{report("");say("");}}><X/></button></div>}
  </>;
}
createRoot(document.getElementById("root")!).render(<I18nProvider><Console/></I18nProvider>);
