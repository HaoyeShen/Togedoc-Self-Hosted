import { Building2 } from "lucide-react";
import { mountStudio } from "./components/studio-motion";
import { loaders, warmEditors } from "./editors/components";
import { GenerateFile } from "./agent/GenerateFile";
import CloudStorage from "./components/CloudStorage";
import { ThemePicker } from "./components/ThemePicker";
import { LanguageSwitcher } from "./i18n";
import { AgentSettings } from "./agent/AgentSettings";
import { loadSettings } from "./agent/settings";
import { useMediaQuery } from "./useMediaQuery";
import { documentTypes } from "./types";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {ActionMenu,contextTriggers,type Anchor} from "./components/ContextMenu";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Search,
  RefreshCw,
  FilePlus2,
  Plus,
  Upload,
  ChevronDown,
  ChevronRight,
  ArrowUpRight,
  ArrowRight,
  Home,
  Clock3,
  Star,
  Users,
  FolderOpen,
  Trash2,
  LayoutTemplate,
  Settings2,
  Bell,
  Grid2X2,
  List,
  MoreHorizontal,
  RotateCcw,
  LogOut,
  X,
  Check,
  Copy,
  Download,
  FileArchive,
  Pencil,
  FolderInput,
  Loader2,
  HelpCircle,
  PanelLeftOpen,
  PanelLeftClose,
  ShieldCheck,
  ArrowLeft,
  Sparkles,
} from "lucide-react";
import { api, post, patch, typeLabel, when, readRecent, formatSize } from "./api";
import type { FileItem, FileType, Session, Team } from "./types";
import {
  Logo,
  Avatar,
  FileIcon,
  Modal,
  Empty,
  Preview,
} from "./components/UI";
import EditorPage from "./editors/EditorPage";
import {ProfileForm} from "./components/ProfileForm";
import DesktopDownload from "./components/DesktopDownload";
import { ShareModal } from "./components/ShareModal";

import PersonalEditor from "./personal/PersonalEditor";
import {exportBackup,importBackup,labels,createPersonal,readFile,cloudList,locals,changeFile,isPersonal,purgeFile,syncFile,type Mode,type Personal} from "./personal/store";
type Notify = (message: string, error?: boolean) => void;

export default function Workbench(props: Parameters<typeof Workspace>[0]) {
  const {session,refresh,notify}=props;
  const {pathname}=useLocation();
  if(pathname.startsWith("/file/personal-"))
    return <PersonalEditor key={session.user.id+pathname} id={pathname.split("/")[2]} owner={session.user.id} teams={session.teams} notify={notify}/>;
  if(pathname.startsWith("/file/"))
    return <EditorPage key={pathname} id={pathname.split("/")[2]} session={session} notify={notify}/>;
  if(pathname.startsWith("/join/"))
    return <Join id={pathname.split("/")[2]} refresh={refresh} notify={notify}/>;
  return <Workspace key={session.user.id} {...props}/>;
}

function Join({
  id,
  refresh,
  notify,
}: {
  id: string;
  refresh: () => Promise<Session>;
  notify: Notify;
}) {
  const [link, setLink] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  useEffect(() => {
    api("/links/" + id)
      .then(setLink)
      .catch((e) => setError(e.message));
  }, [id]);
  async function accept() {
    setBusy(true);
    try {
      const result = await post("/links/" + id + "/join");
      await refresh();
      if (result.fileId) navigate("/file/" + result.fileId);
      else {
        localStorage.setItem("togedoc-team", result.teamId);
        navigate("/");
      }
      notify("已接受邀请");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="join-page">
      <Logo />
      <section>
        <div className="join-icon">
          <Users size={32} />
        </div>
        <h1>
          {error
            ? "邀请暂时无法使用"
            : link?.file
              ? "文件邀请"
              : "团队邀请"}
        </h1>
        {error ? (
          <p>{error}</p>
        ) : (
          <>
            <h2>{link?.file || link?.team || "正在加载…"}</h2>
            <p>
              获得{link?.role === "edit" ? "编辑" : "查看"}权限 ·
              使用当前账号加入
            </p>
            <button
              disabled={!link || busy}
              className="primary"
              onClick={accept}
            >
              接受邀请 <ArrowRight size={17} />
            </button>
          </>
        )}
        <button className="text-button" onClick={() => navigate("/")}>
          返回工作台
        </button>
      </section>
    </div>
  );
}

function Workspace({connection,onConnect,
  session,
  refresh,
  notify,
  onAuth,
  onLogout,
}: {
  session: Session;
  refresh: () => Promise<Session>;
  notify: Notify;
  onAuth: () => void;
  onLogout: () => Promise<void>;
  connection:string; onConnect:()=>void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [teamId, setTeamId] = useState(
      () => localStorage.getItem("togedoc-team") || session.teams[0]?.id,
    ),
    [nav, setNav] = useState(() =>
      new URLSearchParams(window.location.search).get("view") === "trash" ? "trash" : "home",
    ),
    [type, setType] = useState("all"),
    [query, setQuery] = useState(""),
    [view, setView] = useState(
      () => localStorage.getItem("togedoc-view") || "grid",
    ),
    [folder, setFolder] = useState<string | null>(null),
    [files, setFiles] = useState<FileItem[]>([]),
    [busy, setBusy] = useState(false),
    [create, setCreate] = useState<FileType | null>(null),
    [templates, setTemplates] = useState(false),
    [upload, setUpload] = useState(false),
    [newTeam, setNewTeam] = useState(false),
    [teamMenu, setTeamMenu] = useState(false),
    [mobile, setMobile] = useState(false),
    [navHidden,setNavHidden]=useState(()=>localStorage.getItem("togedoc-nav-hidden")!=="0"),
    [share, setShare] = useState<FileItem | "team" | null>(null),
    [rename, setRename] = useState<FileItem | null>(null),
    [move, setMove] = useState<FileItem | null>(null),
    [account, setAccount] = useState(false),
    [profileEdit,setProfileEdit]=useState(false),
    [generateFile, setGenerateFile] = useState(false),
    [agentSettings, setAgentSettings] = useState(false),
    [activity, setActivity] = useState<any[] | null>(null),
    [help, setHelp] = useState(false),
    [menu, setMenu] = useState<{ file: FileItem | null; x: number; y: number; anchor: Element } | null>(null),
    [purge, setPurge] = useState<FileItem | null>(null),
    [purging, setPurging] = useState(false),
    [sort, setSort] = useState("updated");
  const [emptyTrash,setEmptyTrash]=useState<FileItem[]|null>(null);
  const [modeFilter,setModeFilter]=useState("all");
  const [template,setTemplate]=useState(false);
  const backupInput=useRef<HTMLInputElement>(null);
  const filesRef=useRef<FileItem[]>([]);
  filesRef.current=files;
  const loadedContext=useRef("");
  const owner=session.user.id;
  const generation=useRef(0);
  const team = session.teams.find((t) => t.id === teamId) || session.teams[0];
  const isEditor = team?.role !== "viewer";
  const canInvite = ["owner", "admin"].includes(team?.role || "");
  useEffect(() => {
    const viewParam = new URLSearchParams(location.search).get("view");
    if (viewParam === "trash") {
      setNav("trash");
      setFolder(null);
      setQuery("");
      setType("all");
    }
  }, [location.search]);
  useEffect(() => {
    if (!session.teams.some((t) => t.id === teamId) && session.teams[0])
      setTeamId(session.teams[0].id);
  }, [session.teams, teamId]);
  const load = useCallback(async () => {
    if (!team) return;
    const version=++generation.current;
    setBusy(true);
    // Keep the current list on screen during a refresh in the same view, so actions such as
    // starring a file do not blank the grid. Switching team or section starts from empty.
    const context=team.id+"|"+nav;
    const refreshing=loadedContext.current===context && filesRef.current.length>0;
    loadedContext.current=context;
    if(!refreshing) setFiles([]);
    let gated=refreshing;
    const shared = nav === "shared";
    let teamFiles: FileItem[] = [];
    let remote: Personal[] = [];
    let local: Personal[] = [];
    let cloudUnavailable = false;

    function publish() {
      if (version !== generation.current || gated) return;
      const merged = new Map<string,FileItem>();
      for (const file of [...teamFiles, ...remote]) merged.set(file.id, file);
      for (const file of local) {
        const server = merged.get(file.id) as Personal | undefined;
        // Only show a clean cloud copy once the server confirms it, or when offline.
        if (file.mode === "cloud" && !file.dirty && !server && !cloudUnavailable) continue;
        merged.set(file.id, server && !file.dirty && file.revision! < server.revision!
          ? {...file, ...server, favorite:file.favorite} : file);
      }
      setFiles([...merged.values()]);
    }

    const teamRequest = api<FileItem[]>(shared ? "/shared" : `/teams/${team.id}/files`)
      .then(rows => { teamFiles = rows; publish(); })
      .catch(() => { if (version === generation.current) notify("服务器暂时无法连接，可以继续打开本机文件",true); });
    const jobs = [teamRequest];
    if (!shared) {
      jobs.push(
        cloudList(owner, team.id).then(rows => { remote = rows; publish(); })
          .catch(() => { cloudUnavailable = true; publish(); }),
        locals(owner).then(rows => { local = rows.filter(f => f.team_id === team.id); publish(); })
          .catch(() => { if (version === generation.current) notify("无法读取浏览器存储，请检查本机剩余空间",true); }),
      );
    }
    await Promise.all(jobs);
    gated=false;
    publish();
    if (version === generation.current) setBusy(false);
  }, [team?.id, nav, owner,notify]);
  useEffect(() => {
    void load();
    const refresh=()=>void load();
    window.addEventListener("workspace-refresh",refresh);
    return ()=>{generation.current++;window.removeEventListener("workspace-refresh",refresh);};
  }, [load]);
  useEffect(() => {
    if (!busy) return warmEditors();
  }, [busy]);
  async function modify(f:FileItem,values:{name?:string;deleted?:boolean;parentId?:string|null}){
    if(!isPersonal(f.id))return patch("/files/"+f.id,values);
    await readFile(owner,f.id);
    await changeFile(owner,f.id,{...values,...("parentId" in values?{parent:values.parentId}:{})});
  }
  const workspaceContext=contextTriggers((point:Anchor)=>{
    const id=point.anchor.closest<HTMLElement>("[data-workspace-file]")?.dataset.workspaceFile;
    setMenu({...point,file:files.find(f=>f.id===id)||null});
  },element=>!element.closest("input, textarea, [contenteditable=true]"));
  function openMenu(e: React.MouseEvent<HTMLElement>, file: FileItem | null) {
    e.preventDefault();
    e.stopPropagation();
    const anchor = e.currentTarget;
    const rect = anchor.getBoundingClientRect();
    setMenu({ file, anchor, x: e.type === "contextmenu" && e.clientX ? e.clientX : rect.left,
      y: e.type === "contextmenu" && e.clientY ? e.clientY : rect.bottom });
  }
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector('[role="dialog"],dialog[open]') || !(e.metaKey || e.ctrlKey)) return;
      if (e.altKey && e.code==="KeyN" && !e.shiftKey && isEditor && nav!=="trash") {
        e.preventDefault();setCreate("word");return;
      }
      if (!e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        document.getElementById("global-search")?.focus();
      }
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, [isEditor,nav]);
  useEffect(() => {
    if (!teamMenu) return;
    const outside = (e: PointerEvent) => {
      if (!(e.target as Element).closest(".space-picker-wrap")) setTeamMenu(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTeamMenu(false);
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
    };
  }, [teamMenu]);
  const narrow = useMediaQuery("(max-width: 900px), (pointer: coarse) and (max-width: 1000px) and (max-height: 540px)");
  const navExpanded = narrow ? mobile : !navHidden;
  const navLabel = navExpanded ? "收起侧栏" : "展开侧栏";
  const navToggle = useRef<HTMLButtonElement>(null);
  const navClose = useRef<HTMLButtonElement>(null);
  const closeDrawer = useCallback((returnFocus = false) => {
    if (narrow) setMobile(false);
    else { setNavHidden(true); localStorage.setItem("togedoc-nav-hidden", "1"); }
    setTeamMenu(false);
    if (returnFocus) requestAnimationFrame(() => navToggle.current?.focus());
  }, [narrow]);
  useEffect(() => {
    if (!narrow) setMobile(false);
    if (!navExpanded) return;
    if (!teamMenu && !document.activeElement?.closest("#workspace-nav")) navClose.current?.focus({ preventScroll: true });
    const close = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('[role="dialog"],dialog[open]')) return;
      if (event.key === "Escape" && !teamMenu) closeDrawer(true);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [navExpanded, narrow, closeDrawer, teamMenu]);
  const go = (next: string) => {
    setNav(next);
    setFolder(null);
    setQuery("");
    setType("all");
    setMobile(false);
  };
  const folders = files.filter((f) => f.type === "folder" && !f.deleted);
  const folderItem = folders.find((f) => f.id === folder);
  const active = files.filter((f) => !f.deleted);
  const visible = files
    .filter((f) => {
      if (modeFilter!=="all" && (f.mode||"collab")!==modeFilter)return false;
      if (nav === "trash" ? !f.deleted : f.deleted) return false;
      if (nav === "favorites" && !f.favorite) return false;
      if (query && !f.name.toLowerCase().includes(query.toLowerCase()))
        return false;
      if (type !== "all" && f.type !== type) return false;
      if (folder && f.parent_id !== folder) return false;
      if (
        !folder &&
        !query &&
        !["favorites", "recent", "shared", "trash"].includes(nav) &&
        f.parent_id && folders.some(folder=>folder.id===f.parent_id)
      )
        return false;
      return nav === "trash" || f.type !== "folder";
    })
    .sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name, "zh-CN")
        : b.updated_at.localeCompare(a.updated_at),
    );
  const showFolders =
    !query &&
    type === "all" &&
    !["recent", "favorites", "shared", "trash"].includes(nav);
  async function perform(fn: () => Promise<any>, message: string) {
    try {
      await fn();
      notify(message);
      await load();
    } catch (e) {
      notify((e as Error).message, true);
    }
  }
  function openFile(f: FileItem) {
    if (f.type === "folder") {
      setFolder(f.id);
      setNav("home");
      return;
    }
    // Fetch the chosen editor while the file metadata and document are loading.
    void loaders[f.type]().catch(() => {});
    navigate("/file/" + f.id);
  }
  const headings: Record<string, string> = {
    home: "我的工作台",
    recent: "最近访问",
    favorites: "我的收藏",
    shared: "与我共享",
    team: "团队成员",
    trash: "回收站",
    files: "团队文件",
  };
  const recentIds: string[] = readRecent();
  const display =
    nav === "recent"
      ? visible
          .filter((f) => recentIds.includes(f.id))
          .sort((a, b) => recentIds.indexOf(a.id) - recentIds.indexOf(b.id))
      : visible;
  const sceneRef = useCallback((scene: HTMLDivElement | null) => {
    if (scene) return mountStudio(scene);
  }, []);
  const doView = (v: string) => {
    setView(v);
    localStorage.setItem("togedoc-view", v);
  };
  return (
    <div className={"workspace"+(!narrow && navHidden?" nav-hidden":"")} {...workspaceContext}>
      <aside id="workspace-nav" className={`sidebar ${navExpanded ? "open" : ""}`}
        inert={!navExpanded} aria-hidden={!navExpanded} aria-label="工作台导航"
        onClick={e => {
          const button = (e.target as Element).closest("button");
          if (navExpanded && button && !button.matches(".space-picker,.drawer-switch")) closeDrawer();
        }}>
        {navExpanded && <button type="button" className="nav-switch drawer-switch" ref={navClose}
          aria-label="收起侧栏" aria-controls="workspace-nav" aria-expanded="true"
          onClick={() => closeDrawer(true)}>
          <PanelLeftClose aria-hidden="true" /><span className="nav-switch-label">收起侧栏</span>
        </button>}
        <Logo />
        {narrow && (
          <div className="space-picker-wrap">
            <button
              className="space-picker"
              onClick={() => setTeamMenu(!teamMenu)}
            >
              <span className="space-letter">{team?.name[0] || "T"}</span>
              <span>
                <b>{team?.name || "团队空间"}</b>
              </span>
              <ChevronDown size={15} />
            </button>
            {teamMenu && (
              <div className="team-dropdown">
                {session.teams.map((t) => (
                  <button
                    className={team?.id === t.id ? "selected" : ""}
                    key={t.id}
                    onClick={() => {
                      setTeamId(t.id);
                      localStorage.setItem("togedoc-team", t.id);
                      setFolder(null);
                      setTeamMenu(false);
                    }}
                  >
                    {t.name}
                    {team?.id === t.id && <Check size={14} />}
                  </button>
                ))}
                <button
                  onClick={() => {
                    setNewTeam(true);
                    setTeamMenu(false);
                  }}
                >
                  <Plus size={15} />
                  创建团队空间
                </button>
              </div>
            )}
          </div>
        )}
        <nav className="main-nav">
          {[
            { id: "home", label: "我的工作台", icon: Home },
            { id: "recent", label: "最近访问", icon: Clock3 },
            { id: "favorites", label: "我的收藏", icon: Star },
            { id: "shared", label: "与我共享", icon: Users },
          ].map((item) => (
            <button
              key={item.id}
              className={nav === item.id && !folder ? "active" : ""}
              onClick={() => go(item.id)}
            >
              <item.icon size={18} />
              <span>{item.label}</span>
              {item.id === "home" && <i className="nav-active-dot" />}
            </button>
          ))}
        </nav>
        <div className="nav-section-label">
          <span>团队空间</span>
          {isEditor && (
            <button
              aria-label="新建文件夹"
              className="icon-button"
              onClick={() => setCreate("folder")}
            >
              <Plus size={15} />
            </button>
          )}
        </div>
        <nav className="main-nav folders-nav">
          <button
            className={nav === "files" ? "active" : ""}
            onClick={() => go("files")}
          >
            <FolderOpen size={18} />
            <span>全部团队文件</span>
          </button>
          {folders
            .filter((f) => !f.parent_id)
            .slice(0, 4)
            .map((f) => (
              <button
                key={f.id}
                className={folder === f.id ? "active" : ""}
                onClick={() => {
                  setFolder(f.id);
                  setNav("home");
                  setQuery("");
                  setType("all");
                }}
              >
                <FolderOpen size={17} />
                <span>{f.name}</span>
              </button>
            ))}
          <button
            className={nav === "team" ? "active" : ""}
            onClick={() => go("team")}
          >
            <Users size={18} />
            <span>团队成员</span>
          </button>
        </nav>
        <div className="sidebar-bottom">
          <button className="template-nav" onClick={() => setTemplates(true)}>
            <LayoutTemplate size={18} />
            <span>模板中心</span>
          </button>
          <button
            className={`sub-nav ${nav === "trash" ? "active" : ""}`}
            onClick={() => go("trash")}
          >
            <Trash2 size={17} />
            回收站
          </button>
          <div className="sidebar-tip">
            <button onClick={() => (canInvite ? setShare("team") : go("team"))}>
              {canInvite ? "邀请团队成员" : "查看团队成员"} <ArrowUpRight size={15} />
            </button>
          </div>
          <CloudStorage session={session} onOpenTrash={() => go("trash")} />
          <button className="profile" onClick={() => setAccount(true)}>
            <Avatar image={session.user.avatar} name={session.user.name} size={34} />
            <span>
              <b>{session.user.name}</b>
              {session.user.demo && <small>体验账户</small>}
            </span>
            <Settings2 size={17} />
          </button>
        </div>
      </aside>
      {navExpanded && <div className="sidebar-scrim" onClick={() => closeDrawer(true)} aria-hidden="true" />}
      <main className="main" inert={navExpanded} aria-hidden={navExpanded}>
        <header className="topbar topbar-studio">
          <div className="topbar-left">
            <button
              type="button" className="nav-switch"
              onClick={() => {
                if(narrow) setMobile(!mobile);
                else {setNavHidden(!navHidden);localStorage.setItem("togedoc-nav-hidden",navHidden?"0":"1");}
              }}
              ref={navToggle} aria-label={navLabel} data-tip={navLabel} aria-expanded={navExpanded} aria-controls="workspace-nav"
            >
              {navExpanded ? <PanelLeftClose aria-hidden="true" /> : <PanelLeftOpen aria-hidden="true" />}
              <span className="nav-switch-label">{navLabel}</span>
            </button>
            <button type="button" className="topbar-brand-btn" onClick={() => go("home")} aria-label="返回工作台首页">
              <Logo small />
            </button>
            {!narrow && (
              <div className="space-picker-wrap topbar-space-picker">
                <button
                  type="button"
                  className="space-picker compact"
                  aria-expanded={teamMenu}
                  onClick={() => setTeamMenu(!teamMenu)}
                >
                  <span className="space-letter">{team?.name[0] || "T"}</span>
                  <b>{team?.name || "团队空间"}</b>
                  <ChevronDown size={14} />
                </button>
                {teamMenu && (
                  <div className="team-dropdown">
                    {session.teams.map((t) => (
                      <button
                        className={team?.id === t.id ? "selected" : ""}
                        key={t.id}
                        onClick={() => {
                          setTeamId(t.id);
                          localStorage.setItem("togedoc-team", t.id);
                          setFolder(null);
                          setTeamMenu(false);
                        }}
                      >
                        {t.name}
                        {team?.id === t.id && <Check size={14} />}
                      </button>
                    ))}
                    <button
                      onClick={() => {
                        setNewTeam(true);
                        setTeamMenu(false);
                      }}
                    >
                      <Plus size={15} />
                      创建团队空间
                    </button>
                  </div>
                )}
              </div>
            )}
            <nav className="topbar-nav" aria-label="主导航">
              {[
                { id: "home", label: "工作台" },
                { id: "recent", label: "最近" },
                { id: "favorites", label: "收藏" },
                { id: "shared", label: "共享" },
              ].map((item) => (
                <button
                  type="button"
                  key={item.id}
                  aria-current={nav === item.id && !folder ? "page" : undefined}
                  className={nav === item.id && !folder ? "active" : ""}
                  onClick={() => go(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          </div>
          <div className="global-search integrated-search">
            <Search size={16} />
            <input
              id="global-search" aria-label="搜索文件" type="search" enterKeyHint="search"
              placeholder="搜索文件…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (nav === "team") setNav("home");
              }}
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                if (query) setQuery("");
                else e.currentTarget.blur();
              }}
            />
            {query
              ? <button type="button" className="search-clear" aria-label="清除搜索" onClick={() => { setQuery(""); document.getElementById("global-search")?.focus(); }}><X size={14} /></button>
              : <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd>}
          </div>
          <div className="topbar-right">
            <button type="button" className="icon-button server-connect" data-tip={connection}
              onClick={onConnect} aria-label={connection} aria-live="polite">
              <RefreshCw size={18} aria-hidden="true" />
            </button>
            <button
              className="icon-button notification-button"
              aria-label="团队动态"
              disabled={!team}
              onClick={async () => {
                if (!team) return;
                try {
                  setActivity(await api(`/teams/${team.id}/activity`));
                } catch (e) {
                  notify((e as Error).message, true);
                }
              }}
            >
              <Bell size={19} />
            </button>
            <WorkspaceOptions onHelp={() => setHelp(true)} onTemplates={() => setTemplates(true)} />
            <div className="topbar-divider" />
            <button
              className="avatar-button"
              aria-label="账户设置"
              onClick={() => setAccount(true)}
            >
              <Avatar image={session.user.avatar} name={session.user.name} size={32} />
            </button>
          </div>
        </header>
        <div className="workspace-content">
          {!team ? (
            <Empty
              title="还没有加入任何团队"
              description="创建一个团队空间即可开始新建文档、表格、演示与协作。"
              action={
                <button className="primary" onClick={() => setNewTeam(true)}>
                  <Plus size={16} /> 新建团队
                </button>
              }
            />
          ) : nav === "team" ? (
            <TeamPage
              team={team}
              userId={session.user.id}
              notify={notify}
              onInvite={() => setShare("team")}
            />
          ) : (
            <>
              {nav === "home" && !folder && !query && (
                <>
                  <section className="workspace-hero">
                    <img
                      className="workspace-hero-bg"
                      srcSet="/assets/optimized/workspace-hero.webp 1x"
                      src="/assets/workspace-hero.jpg"
                      alt=""
                      aria-hidden="true"
                    />
                    <div className="studio-scene" ref={sceneRef} aria-hidden="true" />
                    <div className="workspace-hero-veil" aria-hidden="true" />
                    <div className="workspace-hero-content">
                      <h1>{"欢迎回来，" + session.user.name}</h1>
                      <p>文档、表格、演示、导图、白板与 Python，全能协作创作工作台。</p>
                      <div className="workspace-hero-actions">
                        {isEditor && (
                          <button
                            type="button"
                            className="primary"
                            onClick={() => setCreate("word")}
                          >
                            <Plus size={15} aria-hidden="true" />
                            立即创作文档
                          </button>
                        )}
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => setGenerateFile(true)}
                        >
                          <Sparkles size={15} aria-hidden="true" />
                          AI 生成文件
                        </button>
                      </div>
                    </div>
                  </section>
                  <section className="create-section">
                    <div className="section-title">
                      <h2>新建文件</h2><div className="agent-file-actions"><button className="editor-symbol" aria-label="Agent 生成文件" data-tip="用 Agent 生成新文件" onClick={()=>setGenerateFile(true)}><FilePlus2 aria-hidden="true" /></button><button className="text-button" onClick={()=>setTemplates(true)}>浏览模板 <ArrowRight size={15}/></button></div>
                    </div>
                    <div className="create-cards">
                      {documentTypes.map((type) => (
                        <button
                          key={type}
                          className={`create-card ${type}`}
                          onClick={() => setCreate(type)}
                        >
                          <FileIcon type={type} size={23} />
                          <strong>{"新建" + typeLabel[type]}</strong>
                          <Plus size={16} aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  </section>
                </>
              )}
              <section className="files-section">
                <div className="files-heading">
                  <div>
                    {folder && (
                      <button
                        className="back-folder"
                        onClick={() => setFolder(folderItem?.parent_id || null)}
                      >
                        <ArrowLeft size={15} />
                        返回上一级
                      </button>
                    )}
                    <h2>
                      {query
                        ? `“${query}” 的搜索结果`
                        : folderItem?.name ||
                          (
                            {
                              home: "我的文件",
                              files: "团队文件",
                              recent: "最近访问",
                              favorites: "我的收藏",
                              shared: "与我共享",
                              trash: "回收站",
                            } as any
                          )[nav]}
                      <span className="count">{display.length}</span>
                    </h2>
                    {nav === "trash" && (
                      <p className="section-description">
                        误删的文件可以在这里恢复。
                      </p>
                    )}
                  </div>
                  <div className="file-actions">
                    {nav !== "trash" && !narrow && (
                      <div className="file-shortcuts">
                        <button type="button" className="icon-button" aria-label="团队成员" data-tip="团队成员" onClick={() => go("team")}>
                          <Users size={17} />
                        </button>
                        <button type="button" className="icon-button" aria-label="回收站" data-tip="回收站" onClick={() => go("trash")}>
                          <Trash2 size={17} />
                        </button>
                      </div>
                    )}
                    {isEditor && nav !== "trash" && (
                      <>
                        <button
                          className="secondary upload-button"
                          onClick={() => setUpload(true)}
                        >
                          <Upload size={16} />
                          上传文件
                        </button>
                        <button
                          className="primary"
                          title={type !== "all" && (documentTypes as readonly string[]).includes(type) ? `新建${typeLabel[type]}` : "新建文件"}
                          onClick={() =>
                            setCreate((documentTypes as readonly string[]).includes(type) ? (type as FileType) : "word")
                          }
                        >
                          <Plus size={17} />
                          新建
                        </button>
                      </>
                    )}
                    {nav === "trash" && display.length > 0 && (() => {
                      const removable = display.filter((f) => f.owner_id === owner || canInvite);
                      return removable.length > 0 && (
                        <button className="secondary danger-outline" onClick={() => setEmptyTrash(removable)}>
                          <Trash2 size={16} />
                          清空回收站
                        </button>
                      );
                    })()}
                  </div>
                </div>
                <div className="file-controls">
                  <div className="type-tabs">
                    {[
                      { id: "all", label: "全部文件" },
                      ...documentTypes.map((id) => ({
                        id,
                        label: typeLabel[id],
                      })),
                    ].map((t) => (
                      <button
                        key={t.id}
                        aria-pressed={type === t.id}
                        className={type === t.id ? "active" : ""}
                        onClick={() => setType(t.id)}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                  <div className="view-controls">
                    <select aria-label="文档模式筛选" value={modeFilter} onChange={e=>setModeFilter(e.target.value)}><option value="all">全部模式</option>{Object.entries(labels).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select>
                    <select
                      aria-label="文件排序"
                      value={sort}
                      onChange={(e) => setSort(e.target.value)}
                    >
                      <option value="updated">最近修改</option>
                      <option value="name">名称排序</option>
                    </select>
                    <span />
                    <button
                      title="卡片视图"
                      aria-label="卡片视图"
                      aria-pressed={view === "grid"}
                      className={view === "grid" ? "active" : ""}
                      onClick={() => doView("grid")}
                    >
                      <Grid2X2 size={16} />
                    </button>
                    <button
                      title="列表视图"
                      aria-label="列表视图"
                      aria-pressed={view === "list"}
                      className={view === "list" ? "active" : ""}
                      onClick={() => doView("list")}
                    >
                      <List size={18} />
                    </button>
                  </div>
                </div>
                {showFolders &&
                  folders.filter((f) => f.parent_id === folder).length > 0 && (
                    <div className="folder-grid">
                      {folders
                        .filter((f) => f.parent_id === folder)
                        .map((f) => (
                          <div className="folder-card" key={f.id} data-workspace-file={f.id}>
                            <button onClick={() => openFile(f)}>
                              <span className="folder-illustration">
                                <FolderOpen size={24} />
                              </span>
                              <span>
                                <b>{f.name}</b>
                                <small>
                                  {active.filter(child => child.parent_id === f.id).length + " 个文件"}
                                </small>
                              </span>
                            </button>
                            <button
                              className="icon-button"
                              aria-label={`管理 ${f.name}`}
                              onClick={(e) => openMenu(e, f)}
                              aria-haspopup="menu"
                            >
                              <MoreHorizontal size={18} />
                            </button>
                          </div>
                        ))}
                    </div>
                  )}
                {busy && display.length === 0 ? (
                  view === "grid" ? (
                    <div className="file-grid skeleton-grid" role="status" aria-label="正在整理文件…">
                      {Array.from({ length: 6 }, (_, i) => (
                        <div className="skeleton-card" key={i} aria-hidden="true">
                          <div className="skeleton-preview" />
                          <div className="skeleton-info">
                            <span className="skeleton-icon" />
                            <div className="skeleton-lines">
                              <span className="skeleton-line title" />
                              <span className="skeleton-line meta" />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="file-list skeleton-list" role="status" aria-label="正在整理文件…">
                      {Array.from({ length: 5 }, (_, i) => (
                        <div className="skeleton-row" key={i} aria-hidden="true">
                          <span className="skeleton-icon" />
                          <span className="skeleton-line title" />
                          <span className="skeleton-line meta" />
                          <span className="skeleton-line meta" />
                        </div>
                      ))}
                    </div>
                  )
                ) : display.length ? (
                  <div className={view === "grid" ? "file-grid" : "file-list"}>
                    {view === "list" && (
                      <div className="list-header">
                        <span>文件名称</span>
                        <span>类型</span>
                        <span>最近修改</span>
                        <span>操作</span>
                      </div>
                    )}
                    {display.map((f) => (
                      <article
                        className={`file-card ${view === "list" ? "list-row" : ""}`}
                        data-workspace-file={f.id}
                        key={f.id}
                      >
                        <button
                          className="file-open"
                          onClick={() =>
                            f.deleted
                              ? notify("请先恢复文件，再进行编辑")
                              : openFile(f)
                          }
                        >
                          {view === "grid" && f.type !== "folder" ? (
                            <Preview file={f} />
                          ) : (
                            <FileIcon type={f.type} size={21} />
                          )}
                          <div className="file-card-info">
                            {view === "grid" && (
                              <FileIcon type={f.type} size={17} />
                            )}
                            <div>
                              <h3>{f.name}</h3>
                              {view === "grid" && (
                                <p>
                                  {f.favorite && <Star className="compact-star" aria-hidden="true" size={12} fill="currentColor" />}
                                  <span>{labels[f.mode||"collab"]}</span>
                                  <i />
                                  <span className="file-updated">{"更新于" + when(f.updated_at)}</span>
                                </p>
                              )}
                            </div>
                          </div>
                        </button>
                        {view === "list" && (
                          <>
                            <span className="list-type">
                              {labels[f.mode||"collab"]}
                            </span>
                            <span className="list-time">
                              {when(f.updated_at)}
                            </span>
                          </>
                        )}
                        <div className="file-tools">
                          {!f.deleted && <button
                            type="button"
                            className={`favorite-toggle ${f.favorite ? "on" : ""}`}
                            aria-label={f.favorite ? "取消收藏" : "收藏文件"}
                            data-tip={f.favorite ? "取消收藏" : "收藏文件"}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleAction("favorite", f);
                            }}
                          >
                            <Star
                              size={15}
                              fill={f.favorite ? "currentColor" : "none"}
                            />
                          </button>}
                          {!f.deleted && !isPersonal(f.id) && f.type !== "folder" && (nav === "shared" ? f.permission === "edit" : isEditor) && (
                            <button
                              type="button"
                              className="icon-button share-quick"
                              aria-label={`分享 ${f.name}`}
                              data-tip="分享与协作"
                              onClick={(e) => {
                                e.stopPropagation();
                                setShare(f);
                              }}
                            >
                              <Users size={15} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`管理 ${f.name}`}
                            data-tip="更多操作"
                            onClick={(e) => openMenu(e, f)}
                              aria-haspopup="menu"
                          >
                            <MoreHorizontal size={18} />
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <Empty
                    title={
                      query
                        ? "没有找到相关文件"
                        : nav === "trash"
                          ? "回收站是空的"
                          : nav === "favorites"
                            ? "暂无收藏"
                            : nav === "recent"
                              ? "暂无最近文件"
                              : "暂无文件"
                    }
                    description={
                      query
                        ? "试试其他关键词，或切换文件类型。"
                        : nav === "favorites"
                          ? "在文件菜单中选择「收藏文件」，即可在这里找到它。"
                          : nav === "shared"
                            ? ""
                            : "可在上方新建或导入文件。"
                    }
                    action={
                      isEditor &&
                      !["trash", "favorites", "recent", "shared"].includes(
                        nav,
                      ) ? (
                        <button
                          className="secondary"
                          onClick={() => setCreate("word")}
                        >
                          <Plus size={16} />
                          新建文件
                        </button>
                      ) : undefined
                    }
                  />
                )}
              </section>
              <footer className="workspace-footer">
                <input ref={backupInput} hidden type="file" accept=".togedoc" aria-label="选择本机备份" onChange={async e=>{
                  const input=e.target, item=input.files?.[0];if(!item || !team)return;input.value="";
                  try{const f=await importBackup(owner,team.id,item,folder);await load();navigate("/file/"+f.id);}catch(e){notify((e as Error).message,true);}
                }}/>
                <button onClick={()=>backupInput.current?.click()}><Upload size={14}/>导入本机备份</button>
                <button onClick={() => setHelp(true)}>
                  <HelpCircle size={14} />
                  使用帮助
                </button>
              </footer>
            </>
          )}
        </div>
      </main>
      {menu && (() => {
        const f = menu.file;
        const edit = f?.mode==="local" || f?.mode==="cloud" || (nav === "shared" ? f?.permission === "edit" : isEditor);
        const items = !f ? [
          ...(isEditor && nav !== "trash" ? [
            { label: "新建文档", icon: Plus, run: () => setCreate("word") },
            { label: "新建文件夹", icon: FolderOpen, run: () => setCreate("folder") },
            { label: "上传文件", icon: Upload, run: () => setUpload(true) }] : []),
          { label: "刷新列表", icon: RotateCcw, run: () => void load() },
        ] : fileActions(f, edit === true, !!edit && (canInvite || f.owner_id === session.user.id))
          .map(item => ({ ...item, run: () => handleAction(item.id, f) }));
        return <ActionMenu key={menu.x + "," + menu.y + (f?.id || "")} menu={menu}
          items={items} onClose={() => setMenu(null)} />;
      })()}
      {purge && (
        <Modal title="永久删除文件" subtitle={`确定永久删除「${purge.name}」？其历史版本、评论和分享链接也将被移除，删除后无法从回收站恢复。`}
          dismissible={!purging} onClose={() => setPurge(null)}>
          <div className="modal-actions">
            <button className="secondary" disabled={purging} autoFocus onClick={() => setPurge(null)}>取消</button>
            <button className="purge-confirm" disabled={purging} onClick={async () => {
              setPurging(true);
              try {
                if(isPersonal(purge.id))await purgeFile(owner,purge.id);else await api("/files/" + purge.id, { method: "DELETE" });
                setPurge(null); notify("文件已永久删除"); await load();
              } catch (error) { notify((error as Error).message, true); }
              finally { setPurging(false); }
            }}>{purging ? "正在删除…" : "永久删除"}</button>
          </div>
        </Modal>
      )}
      {emptyTrash && (
        <Modal title="清空回收站" subtitle={`将永久删除回收站中的 ${emptyTrash.length} 个项目，包括历史版本、评论和分享链接，此操作无法撤销。`}
          dismissible={!purging} onClose={() => setEmptyTrash(null)}>
          <div className="trash-preview">
            {emptyTrash.slice(0, 5).map((f) => (
              <div key={f.id}><FileIcon type={f.type} size={15} /><span>{f.name}</span></div>
            ))}
            {emptyTrash.length > 5 && <small>以及另外 {emptyTrash.length - 5} 个项目…</small>}
          </div>
          <div className="modal-actions">
            <button className="secondary" disabled={purging} autoFocus onClick={() => setEmptyTrash(null)}>取消</button>
            <button className="purge-confirm" disabled={purging} onClick={async () => {
              setPurging(true);
              let failed = 0, firstError = "";
              // Folders last, so that files inside them are not orphaned by a partial failure.
              const ordered = [...emptyTrash].sort((a, b) => Number(a.type === "folder") - Number(b.type === "folder"));
              for (const f of ordered) {
                try {
                  if (isPersonal(f.id)) await purgeFile(owner, f.id);
                  else await api("/files/" + f.id, { method: "DELETE" });
                } catch (error) {
                  failed++;
                  firstError ||= (error as Error).message;
                }
              }
              setPurging(false);
              setEmptyTrash(null);
              await load();
              if (failed) notify(`${emptyTrash.length - failed} 个项目已删除，${failed} 个未能删除：${firstError}`, true);
              else notify("回收站已清空");
            }}>{purging ? "正在清空…" : "全部永久删除"}</button>
          </div>
        </Modal>
      )}
      {generateFile && team && <GenerateFile owner={owner} team={team.id} parent={folder} canCollaborate={isEditor}
        onClose={()=>setGenerateFile(false)} onCreated={(file,warning)=>{setGenerateFile(false);if(warning)notify(warning,true);navigate("/file/"+file.id);}}/>}
      {create && team && (
        <CreateModal
          type={create}
          setType={setCreate}
          template={template} canCollaborate={isEditor}
          onClose={() => {setCreate(null);setTemplate(false);}}
          onSubmit={async (name, t, mode) => {
            const f=t==="folder" || mode==="collab"?await post<FileItem>("/files",{teamId:team.id,name,type:t,parentId:folder,template}):
              await createPersonal(owner,team.id,t,name,mode,folder,template);
            if(f.mode==="cloud")try{await syncFile(owner,f.id);}catch{notify("已创建本地副本，联网后将重试上传",true);}
            setCreate(null);setTemplate(false);
            if (t !== "folder") navigate("/file/" + f.id);
            else {await load();notify("文件夹已创建");}
          }}
        />
      )}
      {templates && (
        <Modal
          title="文件模板"
          wide
          onClose={() => setTemplates(false)}
        >
          <div className="template-grid">
            {documentTypes.map((t) => (
              <button
                key={t}
                onClick={async () => {
                  if (!isEditor) return notify("当前账号只有查看权限", true);
                  setTemplate(true);setCreate(t);setTemplates(false);
                }}
              >
                <FileIcon type={t} size={26} />
                <b>
                  {
                    (
                      {
                        word: "项目协作计划",
                        sheet: "团队项目预算",
                        slide: "团队项目提案",
                        mind: "灵感探索地图",board:"团队白板",python:"Python 脚本",
                      } as any
                    )[t]
                  }
                </b>
                <span>
                  {typeLabel[t] + "模板"} <ArrowUpRight size={14} />
                </span>
              </button>
            ))}
          </div>
        </Modal>
      )}
      {upload && team && (
        <UploadModal
          office={session.office}
          teamId={team.id}
          parentId={folder}
          onClose={() => setUpload(false)}
          onDone={async (f) => {
            setUpload(false);
            await load();
            notify("文件已上传，原件已保留");
            navigate("/file/" + f.id);
          }}
        />
      )}
      {share && team && (
        <ShareModal
          file={share === "team" ? undefined : share}
          teamId={team.id}
          notify={notify}
          onClose={() => setShare(null)}
        />
      )}
      {rename && (
        <NameModal
          title="重命名文件"
          initial={rename.name}
          onClose={() => setRename(null)}
          onSave={async (name) => {
            await modify(rename,{name});
            setRename(null);
            await load();
            notify("名称已更新");
          }}
        />
      )}
      {newTeam && (
        <NameModal
          title="创建团队空间"
          initial=""
          placeholder="例如：产品设计团队"
          onClose={() => setNewTeam(false)}
          onSave={async (name) => {
            const t = await post("/teams", { name });
            await refresh();
            setTeamId(t.id);
            localStorage.setItem("togedoc-team", t.id);
            setNewTeam(false);
            go("home");
            notify("团队空间已创建");
          }}
        />
      )}
      {move && (
        <Modal
          title="移动文件"
          subtitle={`为「${move.name}」选择一个新位置`}
          onClose={() => setMove(null)}
        >
          <div className="move-options">
            {[
              { id: null, name: "团队根目录" },
              ...folders.filter((f) => f.id !== move.id),
            ].map((f) => (
              <button
                key={f.id || "root"}
                onClick={() =>
                  perform(async () => {
                    await modify(move,{parentId:f.id});
                    setMove(null);
                  }, "文件已移动")
                }
              >
                <FolderOpen size={19} />
                {f.name}
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        </Modal>
      )}
      {agentSettings && <Modal title="Agent 模型设置" onClose={() => setAgentSettings(false)}>
        <AgentSettings owner={owner} settings={loadSettings(owner)} onReady={next => {
          setAgentSettings(false); notify(next.endpoint ? "本机模型配置已就绪" : "本机配置已清除");
        }} />
      </Modal>}
      {profileEdit && <Modal title="编辑个人资料" onClose={()=>{setProfileEdit(false);setAccount(true);}}>
        <ProfileForm onSaved={async()=>{await refresh();setProfileEdit(false);setAccount(true);notify("个人资料已保存");}}/>
      </Modal>}
      {account && (
        <Modal title="我的账户" onClose={() => setAccount(false)}>
          <div className="account-summary">
            <Avatar image={session.user.avatar} name={session.user.name} size={54} />
            <h3>{session.user.name}</h3>
            <p>{session.user.email}</p>
            <button className="secondary" onClick={()=>{setAccount(false);setProfileEdit(true);}}>编辑个人资料</button>
            <CloudStorage session={session} onOpenTrash={() => { setAccount(false); go("trash"); }} />
          </div>
          {session.user.demo && (
            <div className="info-note">
              当前是独立的本地体验空间。创建正式账号后，会保留这里的全部文件。
            </div>
          )}
          <div className="account-prefs-row">
            <ThemePicker />
            <div className="account-lang-box">
              <span>语言</span>
              <LanguageSwitcher />
            </div>
          </div>
          <div className="account-actions">
            <button className="secondary" onClick={() => { setAccount(false); setAgentSettings(true); }}><Settings2 size={16} />Agent 模型设置</button>
            <button
              className="primary"
              onClick={() => {
                setAccount(false);
                onAuth();
              }}
            >
              {session.user.demo ? "创建正式账号" : "切换账号"}
              <ArrowRight size={16} />
            </button>
            <button
              className="secondary"
              onClick={() => {
                setAccount(false);
                void onLogout();
              }}
            >
              <LogOut size={16} />
              退出登录
            </button>
          </div>
        </Modal>
      )}
      {activity && (
        <Modal
          title="团队动态"
          onClose={() => setActivity(null)}
        >
          <div className="activity-list">
            {activity.length ? (
              activity.map((a) => (
                <div key={a.id}>
                  <Avatar name={a.name || "团队成员"} size={32} />
                  <div>
                    <p>
                      <b>{a.name}</b> {a.body}
                    </p>
                    <small>{when(a.created_at)}</small>
                  </div>
                </div>
              ))
            ) : (
              <Empty
                title="新的故事，正要开始"
                description="团队动态会记录在这里。"
              />
            )}
          </div>
        </Modal>
      )}
      {help && (
        <Modal title="使用帮助" onClose={() => setHelp(false)}>
          <div className="help-content">
            <h3>文件分享</h3>
            <p>
              新建或上传文件，点击「分享」，将链接发给伙伴。伙伴登录后接受邀请，即可按权限查看或编辑。
            </p>
            <h3>自动保存与版本</h3>
            <p>
              协作文档默认手动保存。点击「保存」或按 Ctrl / ⌘ + S 可保存所有人的当前修改。开启「自动保存」后，协作修改会自动写入当前文件。
            </p>
            <h3>Office 文件支持</h3>
            <p>
              {session.office
                ? "完整 Office 服务已配置，新建和上传的 Office 文件会使用 ONLYOFFICE。"
                : "当前使用基础编辑器：Word 支持常见文本格式、表格和图片，表格支持多个工作表、单元格样式和常用公式，演示支持文字、图片和演讲备注。导入时仅提取基础内容，原文件会完整保留。配置 ONLYOFFICE 后可启用完整 Office 编辑。"}
            </p>
            <h3>保存与同步</h3>
            <p>本地文档保存在当前账号的浏览器中。在编辑器中可以保存到本机或上传一份云端副本。清理浏览器数据前，可在文件右键菜单导出本机备份。</p>
            <p>个人云端文档会先保存到本机。工作台打开时，每 5 分钟同步一次，恢复联网后也会重试。协作文档会立即把编辑发给在线成员。</p>
            <p>工作台每 30 分钟检查服务器更新，也可点击顶部连接按钮。更新会在返回工作台后加载。</p>
            <h3>键盘快捷键</h3>
            <p>
              工作台中，⌘ / Ctrl + K 搜索文件，⌘ / Ctrl + Alt + N 新建文档。编辑文字时可按 Shift + F10 打开 Togedoc 菜单，用方向键选择、Enter 执行、Esc 关闭。Word 中用 ⌘ / Ctrl + F 查找内容，Python 中用 ⌘ / Ctrl + Enter 运行。文档支持常用格式快捷键；表格支持 Tab /
              Enter 导航和粘贴多行数据。
            </p>
          </div>
        </Modal>
      )}
    </div>
  );
  function handleAction(action: string, f: FileItem) {
    setMenu(null);
    if (action === "open") void openFile(f);
    if (action === "purge") setPurge(f);
    if (action === "rename") setRename(f);
    if (action === "move") setMove(f);
    if (action === "favorite") {
      void perform(
        () => isPersonal(f.id)
          ? readFile(owner,f.id).then(() => changeFile(owner,f.id,{favorite:!f.favorite}))
          : post("/files/" + f.id + "/favorite"),
        f.favorite ? "已取消收藏" : "已添加到收藏",
      );
    }
    if (action === "share") setShare(f);
    if(action==="backup")void exportBackup(owner,f.id).catch(e=>notify(e.message,true));
    if (action === "download") {
      if(isPersonal(f.id)) void import("./export/download").then(m=>m.downloadStored(owner,f.id)).catch(e=>notify(e.message,true));
      else window.location.href = `/api/files/${f.id}/download`;
    }
    if (action === "duplicate")
      void perform(() => post(`/files/${f.id}/duplicate`), "副本已创建");
    if (action === "trash")
      void perform(
        () => modify(f, { deleted: true }),
        "已移至回收站，可随时恢复",
      );
    if (action === "restore")
      void perform(
        () => modify(f, { deleted: false }),
        "文件已恢复",
      );
  }
}

function fileActions(file: FileItem, edit: boolean, canPurge: boolean) {
  if (file.deleted) return [
    ...(edit ? [{ id: "restore", label: "恢复文件", icon: RotateCcw }] : []),
    ...(canPurge ? [{ id: "purge", label: "永久删除", icon: Trash2, danger: true }] : []),
  ];
  return [
    { id: "open", label: "打开", icon: FolderOpen },
    ...(isPersonal(file.id)?[{id:"backup",label:"导出本机备份",icon:FileArchive}]:[]),
    { id: "rename", label: "重命名", icon: Pencil },
    ...(!isPersonal(file.id) && file.type !== "folder" ? [{ id: "share", label: "分享与协作", icon: Users }] : []),
    { id: "move", label: "移动到", icon: FolderInput },
    ...(file.type !== "folder" ? [{ id:"favorite", label:file.favorite ? "取消收藏" : "收藏文件", icon:Star }] : []),
    ...(!isPersonal(file.id) && file.type !== "folder" ? [{ id: "duplicate", label: "创建副本", icon: Copy }] : []),
    ...(file.type !== "folder" ? [{id:"download",label:"下载文件",icon:Download}] : []),
    { id: "trash", label: "移至回收站", icon: Trash2, danger: true },
  ].filter(item => edit || ["open","download","favorite"].includes(item.id));
}

function NameModal({
  title,
  initial,
  placeholder,
  onClose,
  onSave,
}: {
  title: string;
  initial: string;
  placeholder?: string;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const [value, setValue] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <Modal title={title} dismissible={!busy} onClose={onClose}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await onSave(value.trim());
          } catch (e) {
            setError((e as Error).message);
            setBusy(false);
          }
        }}
      >
        <label>
          名称
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required
            maxLength={120}
            placeholder={placeholder}
          />
        </label>
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>
            取消
          </button>
          <button className="primary" disabled={!value.trim() || busy}>
            {busy ? "保存中…" : "保存"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function CreateModal({template,canCollaborate,
  type,
  setType,
  onClose,
  onSubmit,
}: {
  type: FileType;
  setType: (t: FileType) => void;
  onClose: () => void;
  template:boolean; canCollaborate:boolean; onSubmit: (name: string, type: FileType, mode:Mode) => Promise<void>;
}) {
  const [mode,setMode]=useState<Mode>(canCollaborate?"collab":"local");
  const [name, setName] = useState(template?({word:"项目协作计划",sheet:"团队项目预算",slide:"团队项目提案",mind:"灵感探索地图",board:"团队白板",python:"Python 脚本",folder:""})[type]:""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <Modal
      title="新建文件"
      dismissible={!busy}
      onClose={onClose}
    >
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await onSubmit(name.trim() || "未命名" + typeLabel[type], type,mode);
          } catch (e) {
            setError((e as Error).message);
            setBusy(false);
          }
        }}
      >
        <div className="create-type-options">
          {([...documentTypes, "folder"] as const).map(
            (t) => (
              <button
                type="button"
                key={t}
                disabled={t==="folder" && !canCollaborate}
                className={type === t ? "selected" : ""}
                onClick={() => setType(t)}
              >
                <FileIcon type={t} size={21} />
                <span>{typeLabel[t]}</span>
              </button>
            ),
          )}
        </div>
        {type!=="folder" && <fieldset className="mode-choice"><legend>保存与同步方式</legend>{(["local","cloud","collab"] as const).map(id=><label key={id}>
          <input type="radio" name="mode" disabled={id==="collab" && !canCollaborate} checked={id===mode} onChange={()=>setMode(id)}/><span><strong>{labels[id]}</strong><small>{{local:"仅保存在当前浏览器，可手动上传",cloud:"个人云端副本，每 5 分钟双向同步",collab:"与团队成员实时共同编辑"}[id]}</small></span></label>)}</fieldset>}
        <label>
          文件名称
          <input
            autoFocus={!window.matchMedia("(pointer: coarse)").matches}
            placeholder={"未命名" + typeLabel[type]}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
          />
        </label>
        {error && <p className="form-error">{error}</p>}
        <button className="primary full" disabled={busy}>
          {busy ? <Loader2 className="spin" size={17} /> : <Plus size={17} />}
          创建{typeLabel[type]}
        </button>
      </form>
    </Modal>
  );
}

const UPLOAD_LIMIT = 25 * 1024 * 1024;
const UPLOAD_TYPES = /\.(docx|xlsx|xls|csv|pptx|txt|md|json|py)$/i;

function UploadModal({
  office,
  teamId,
  parentId,
  onClose,
  onDone,
}: {
  office: boolean;
  teamId: string;
  parentId: string | null;
  onClose: () => void;
  onDone: (f: FileItem) => Promise<void>;
}) {
  const [selected, setSelected] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Reject unsupported or oversized files right away instead of after a long upload.
  function choose(file?: File | null) {
    if (!file) return;
    if (!UPLOAD_TYPES.test(file.name)) {
      setSelected(null);
      setError("不支持此文件格式，请选择 DOCX、XLSX、XLS、CSV、PPTX、TXT、MD、PY 或 JSON 文件。");
    } else if (file.size > UPLOAD_LIMIT) {
      setSelected(null);
      setError(`文件大小为 ${formatSize(file.size)}，超过 25 MB 的上限。`);
    } else if (file.size === 0) {
      setSelected(null);
      setError("所选文件是空文件。");
    } else {
      setSelected(file);
      setError("");
    }
  }
  async function submit() {
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("teamId", teamId);
      if (parentId) form.set("parentId", parentId);
      form.set("file", selected);
      await onDone(await api("/upload", { method: "POST", body: form }));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal
      title="上传文件"
      dismissible={!busy}
      onClose={onClose}
    >
      <button
        type="button"
        className={`upload-zone ${drag ? "dragging" : ""}`}
        disabled={busy}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          choose(e.dataTransfer.files[0]);
        }}
        onClick={() => input.current?.click()}
      >
        <span>
          <Upload size={27} />
        </span>
        <b>{selected ? `${selected.name} · ${formatSize(selected.size)}` : "点击选择，或将文件拖到这里"}</b>
        <small>
          DOCX、XLSX、XLS、CSV、PPTX、TXT、MD、Python (.py)、导图或白板 JSON · 最大 25 MB
        </small>
      </button>
      <input
        hidden
        ref={input}
        type="file"
        accept=".docx,.xlsx,.xls,.csv,.pptx,.txt,.md,.json,.py"
        onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }}
      />
      {!office && (
        <div className="info-note">
          Word 支持标题、字号、表格和图片。Excel 支持多工作表、公式、常用单元格样式和冻结窗格。
          PPT 支持每页文字、备注及一张嵌入图片（整份演示最多转换 6 MB 图片）。复杂版式、宏、图表和动画请查看保留的原文件。
        </div>
      )}
      {error && <p className="form-error">{error}</p>}
      <button
        className="primary full"
        disabled={!selected || busy}
        onClick={submit}
      >
        {busy ? <Loader2 className="spin" size={16} /> : <Upload size={16} />}{" "}
        {busy ? "正在导入…" : "上传并打开"}
      </button>
    </Modal>
  );
}

function TeamPage({
  team,
  userId,
  notify,
  onInvite,
}: {
  team: Team;
  userId: string;
  notify: Notify;
  onInvite: () => void;
}) {
  const [members, setMembers] = useState<any[]>([]),
    [removing, setRemoving] = useState<any | null>(null),
    [removeBusy, setRemoveBusy] = useState(false);
  const admin = ["owner", "admin"].includes(team.role);
  const load = useCallback(
    () =>
      api(`/teams/${team.id}/members`)
        .then(setMembers)
        .catch((e) => notify(e.message, true)),
    [team.id, notify],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <section className="team-page">
      <div className="files-heading">
        <div>
          <h1>团队成员</h1>
        </div>
        {admin && (
          <button className="primary" onClick={onInvite}>
            <Plus size={17} />
            邀请成员
          </button>
        )}
      </div>
      <div className="team-stats">
        <div>
          <Users size={23} />
          <strong>{members.length}</strong>
          <span>团队成员</span>
        </div>
        <div>
          <FolderOpen size={23} />
          <strong>{team.name}</strong>
          <span>当前团队</span>
        </div>
      </div>
      <div className="team-table">
        <div className="team-table-head">
          <span>成员</span>
          <span>角色与权限</span>
          <span>操作</span>
        </div>
        {members.map((m, i) => (
          <div className="team-row" key={m.id}>
            <div>
              <Avatar image={m.avatar} name={m.name} size={38} color={i} />
              <span>
                <b>
                  {m.name}
                  {m.id === userId && <small>你</small>}
                </b>
                <p>{m.demo ? "体验账户" : m.email}</p>
              </span>
            </div>
            <span>
              {admin && m.role !== "owner" ? (
                <select
                  aria-label={`${m.name}的角色`}
                  value={m.role}
                  onChange={async (e) => {
                    try {
                      await patch(`/teams/${team.id}/members/${m.id}`, {
                        role: e.target.value,
                      });
                      await load();
                      notify("成员权限已更新");
                    } catch (err) {
                      notify((err as Error).message, true);
                    }
                  }}
                >
                  <option value="admin">管理员</option>
                  <option value="editor">可编辑</option>
                  <option value="viewer">仅查看</option>
                </select>
              ) : (
                <span className="role-badge">
                  {
                    (
                      {
                        owner: "所有者",
                        admin: "管理员",
                        editor: "可编辑",
                        viewer: "仅查看",
                      } as any
                    )[m.role]
                  }
                </span>
              )}
            </span>
            <span>
              {admin && m.role !== "owner" && (
                <button
                  className="text-button danger"
                  onClick={() => setRemoving(m)}
                >
                  移除
                </button>
              )}
            </span>
          </div>
        ))}
      </div>
      <div className="team-bottom-note">
        <ShieldCheck size={17} />
        团队文件仅对成员和获得分享权限的人开放。
      </div>
      {removing && (
        <Modal
          title="移出团队成员"
          subtitle={`确定将「${removing.name}」移出「${team.name}」？对方将立即失去团队文件的访问权限，已打开的协作连接也会被关闭。`}
          dismissible={!removeBusy}
          onClose={() => setRemoving(null)}
        >
          <div className="modal-actions">
            <button className="secondary" autoFocus disabled={removeBusy} onClick={() => setRemoving(null)}>取消</button>
            <button className="purge-confirm" disabled={removeBusy} onClick={async () => {
              setRemoveBusy(true);
              try {
                await api(`/teams/${team.id}/members/${removing.id}`, { method: "DELETE" });
                setRemoving(null);
                await load();
                notify("成员已移出团队");
              } catch (e) {
                notify((e as Error).message, true);
              } finally {
                setRemoveBusy(false);
              }
            }}>{removeBusy ? "正在移除…" : "移出成员"}</button>
          </div>
        </Modal>
      )}
    </section>
  );
}

function WorkspaceOptions({ onHelp, onTemplates }: { onHelp: () => void; onTemplates: () => void }) {
  const [open, setOpen] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeIfOutside = (e: Event) => {
      if (e.target instanceof Node && !group.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || group.current?.querySelector(".lang-menu")) return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", closeIfOutside);
    document.addEventListener("focusin", closeIfOutside);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", closeIfOutside);
      document.removeEventListener("focusin", closeIfOutside);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  function choose(fn?: () => void) {
    setOpen(false);
    trigger.current?.focus();
    fn?.();
  }
  return <div className="workspace-options" ref={group}>
    <button type="button" ref={trigger} className="icon-button"
      aria-controls="workspace-options" aria-expanded={open} aria-label="更多操作" data-tip="更多操作"
      onClick={() => setOpen(v => !v)}><MoreHorizontal size={19} /></button>
    <div id="workspace-options" className="workspace-options-panel" hidden={!open} role="group" aria-label="更多操作">
      <div className="workspace-language"><span>语言</span><LanguageSwitcher /></div>
      <button type="button" onClick={() => choose(onTemplates)}><LayoutTemplate size={16} />模板中心</button>
      <DesktopDownload onStart={() => choose()} />
      <button type="button" onClick={() => choose(() => window.open("/admin/", "_blank", "noopener,noreferrer"))}>
        <Building2 size={16} />组织控制台
      </button>
      <button type="button" onClick={() => choose(onHelp)}><HelpCircle size={16} />使用帮助</button>
    </div>
  </div>;
}
