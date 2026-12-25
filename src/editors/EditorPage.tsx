import { OfficeTools } from "../editors/OfficeTools";
import { useEffect, useState, useRef, lazy, Suspense } from "react";
import { useBlocker, useNavigate } from "react-router-dom";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import {
  ArrowLeft,
  ChevronDown,
  Cloud,
  Download,
  History,
  MessageSquare,
  Users,
  Check,
  Plus,
  Send,
  X,
  Loader2,
  WifiOff,
  Link2,
  Eye,
  RotateCcw,
  Save,
  RefreshCw,
} from "lucide-react";
import { api, post, patch, when, plainText, typeLabel } from "../api";
import type { FileItem, Session } from "../types";
import { Avatar, FileIcon, Modal, Empty, Preview } from "../components/UI";
import { ShareModal } from "../components/ShareModal";
import { editors } from "./components";
import { saveCommand, useDocumentSave } from "./useDocumentSave";
type Notify = (msg: string, error?: boolean) => void;
export default function EditorPage({
  id,
  session,
  notify,
}: {
  id: string;
  session: Session;
  notify: Notify;
}) {
  const navigate = useNavigate();
  const [file, setFile] = useState<FileItem | null>(null),
    [error, setError] = useState(""),
    [connection, setConnection] = useState("connecting"),
    [synced, setSynced] = useState(false),
    [doc, setDoc] = useState<Y.Doc | null>(null),
    [people, setPeople] = useState<any[]>([]),
    [panel, setPanel] = useState<"comments" | "versions" | null>(null),
    [share, setShare] = useState(false),
    [comments, setComments] = useState<any[]>([]),
    [versions, setVersions] = useState<any[]>([]),
    [body, setBody] = useState(""),
    [busy, setBusy] = useState(false),
    [version, setVersion] = useState<any>(null),
    [reload, setReload] = useState(false),
    [name, setName] = useState(""),
    [exportMenu, setExportMenu] = useState(false);
  const save = useDocumentSave(notify);
  const editable = file?.permission === "edit";
  const unsaved = !!editable && file?.engine === "native" && save.dirty;
  const blocker = useBlocker(unsaved);
  useEffect(() => {
    if (!unsaved) return;
    const beforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [unsaved]);
  useEffect(() => {
    if (!editable || file?.engine !== "native") return;
    function shortcut(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!reload) {
          if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
          save.run(saveCommand.save);
        }
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [editable, file?.engine, reload, save.run]);
  const providerRef = useRef<WebsocketProvider | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let cancelled = false;
    api<FileItem>("/files/" + id)
      .then((f) => {
        if (cancelled) return;
        setFile(f);
        setName(f.name);
        const recent: string[] = JSON.parse(
          localStorage.getItem("togedoc-recent") || "[]",
        );
        localStorage.setItem(
          "togedoc-recent",
          JSON.stringify([id, ...recent.filter((i) => i !== id)].slice(0, 100)),
        );
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [id, revision]);
  useEffect(() => {
    if (!file || file.engine === "office") return;
    setSynced(false);
    setReload(false);
    const d = new Y.Doc();
    const p = new WebsocketProvider(
      `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/collab`,
      id,
      d,
      { disableBc: true, connect: false, params: { save: "1" } },
    );
    providerRef.current = p;
    const unbindSave = save.bind(p);
    p.awareness.setLocalStateField("user", {
      id: session.user.id,
      name: session.user.name,
      color: "#47785d",
    });
    const status = ({ status }: { status: string }) => setConnection(status);
    const sync = (value: boolean) => {
      if (value) setSynced(true);
    };
    const online = () =>
      setPeople([
        ...new Map(
          [...p.awareness.getStates().values()]
            .filter((s) => s.user)
            .map((s) => [s.user.id, s.user]),
        ).values(),
      ]);
    const closed = (e: CloseEvent | null) => {
      if (e?.code === 4001 || e?.code === 4003) {
        setReload(true);
        p.disconnect();
      }
    };
    p.on("status", status);
    p.on("sync", sync);
    p.on("connection-close", closed);
    p.awareness.on("change", online);
    p.connect();
    online();
    setDoc(d);
    return () => {
      providerRef.current = null;
      unbindSave();
      p.destroy();
      d.destroy();
      setDoc(null);
    };
  }, [file?.id, file?.engine, revision, save.bind]);
  async function loadPanel() {
    try {
      if (panel === "comments") setComments(await api(`/files/${id}/comments`));
      if (panel === "versions") setVersions(await api(`/files/${id}/versions`));
    } catch (e) {
      notify((e as Error).message, true);
    }
  }
  useEffect(() => {
    if (!panel) return;
    void loadPanel();
    const timer = setInterval(() => {
      void loadPanel();
    }, 5000);
    return () => clearInterval(timer);
  }, [panel, id, save.versionCount]);
  async function comment() {
    if (!body.trim()) return;
    setBusy(true);
    try {
      await post(`/files/${id}/comments`, { body });
      setBody("");
      await loadPanel();
    } catch (e) {
      notify((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  async function snapshot() {
    if (file?.engine === "native") { save.run(saveCommand.version); return; }
    try {
      await post(`/files/${id}/versions`, {
        label:
          "手动保存 · " +
          new Date().toLocaleTimeString("zh-CN", {
            hour: "2-digit",
            minute: "2-digit",
          }),
      });
      await loadPanel();
      notify("当前版本已保存");
    } catch (e) {
      notify((e as Error).message, true);
    }
  }
  if (error)
    return (
      <div className="editor-error">
        <Empty
          title="暂时无法打开文件"
          description={error}
          action={
            <button className="primary" onClick={() => navigate("/")}>
              返回工作台
            </button>
          }
        />
      </div>
    );
  if (!file)
    return (
      <div className="app-loading">
        <Loader2 className="spin" />
        <p>正在打开作品…</p>
      </div>
    );
  const showDoc = doc && synced;
  const Editor = file.type === "folder" ? null : editors[file.type];
  return (
    <div className="editor-page">
      <header className="editor-header">
        <button
          className="editor-back"
          aria-label="返回工作台"
          onClick={() => navigate("/")}
        >
          <ArrowLeft size={20} />
        </button>
        <span className="editor-header-divider" />
        <FileIcon type={file.type} size={23} />
        <div className="editor-file-details">
          <input
            className="editor-title-input"
            aria-label="文件名称"
            value={name}
            readOnly={!editable}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
            onBlur={async () => {
              if (name.trim() && name !== file.name) {
                try {
                  await patch("/files/" + id, { name: name.trim() });
                  setFile({ ...file, name: name.trim() });
                } catch (e) {
                  setName(file.name);
                  notify((e as Error).message, true);
                }
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
          <span
            className={`connection-status ${connection !== "connected" ? "offline" : ""}`}
          >
            {connection === "connected" ? (
              <Cloud size={12} />
            ) : (
              <WifiOff size={12} />
            )}{" "}
            {connection === "connected"
              ? file.engine !== "native" ? "实时连接" : save.dirty ? "有未保存的修改" : save.ready ? "已保存" : "正在同步…"
              : connection === "connecting"
                ? "正在连接…"
                : "连接已中断，请保留页面"}
            {!editable && (
              <>
                <i />
                仅可查看
              </>
            )}
          </span>
        </div>
        <div className="editor-header-actions">
          <div className="online-members" title={`${people.length} 人在线`}>
            {people.slice(0, 4).map((p, i) => (
              <Avatar name={p.name} key={p.id} size={29} color={i} />
            ))}
            {people.length > 0 && <span>{people.length} 人在线</span>}
          </div>
          <button
            className={`icon-button ${panel === "comments" ? "active" : ""}`}
            title="评论与讨论"
            aria-label="评论与讨论"
            onClick={() => setPanel(panel === "comments" ? null : "comments")}
          >
            <MessageSquare size={19} />
          </button>
          <button
            className={`icon-button ${panel === "versions" ? "active" : ""}`}
            title="历史版本"
            aria-label="历史版本"
            onClick={() => setPanel(panel === "versions" ? null : "versions")}
          >
            <History size={19} />
          </button>
          <div className="export-wrap">
            <button
              className="secondary compact"
              aria-label="导出" aria-expanded={exportMenu}
              onClick={() => setExportMenu(!exportMenu)}
            >
              <Download size={15} />
              <span>导出</span>
              <ChevronDown size={12} />
            </button>
            {exportMenu && (
              <div className="file-menu">
                <a
                  href={`/api/files/${id}/download?draft=1`}
                  onClick={() => setExportMenu(false)}
                >
                  <Download size={15} />
                  下载
                  {(file.type === "mind" || file.type==="board")
                    ? " JSON"
                    : ` ${({ word: "DOCX", sheet: "XLSX", slide: "PPTX", python: ".py" } as any)[file.type]}`}
                </a>
                {file.hasOriginal && (
                  <a
                    href={`/api/files/${id}/download?original=1`}
                    onClick={() => setExportMenu(false)}
                  >
                    <Download size={15} />
                    下载原始文件
                  </a>
                )}
                <button onClick={() => setExportMenu(false)}>
                  <X size={15} />
                  关闭菜单
                </button>
              </div>
            )}
          </div>
          {editable && (
            <button className="primary compact" onClick={() => setShare(true)}>
              <Users size={16} />
              分享
            </button>
          )}
        </div>
      </header>
      {file.engine === "native" && (
        <div className="document-save-bar">
          <button type="button" role="switch" aria-label="自动保存" aria-checked={save.automatic}
            disabled={!editable || !save.ready || save.saving || reload}
            title="此设置对当前文件的所有协作者生效"
            onClick={() => save.run(save.automatic ? saveCommand.disable : saveCommand.enable)}>
            <span className="save-switch-track" aria-hidden="true" />自动保存
          </button>
          {editable && <button type="button" className="manual-save" aria-label="保存文件" title="保存文件（Ctrl / ⌘ + S）"
            disabled={!save.ready || save.saving || reload} onClick={() => save.run(saveCommand.save)}>
            <Save size={15} />{save.saving ? "处理中…" : "保存"}
          </button>}
        </div>
      )}
      {blocker.state === "blocked" && <Modal title="有未保存的修改"
        subtitle="所有协作者离开后，未保存的修改将会丢失。"
        onClose={() => blocker.reset()}>
        <div className="modal-actions">
          <button className="secondary" onClick={() => blocker.proceed()}>离开编辑器</button>
          <button className="primary" autoFocus onClick={() => blocker.reset()}>继续编辑</button>
        </div>
      </Modal>}
      {reload ? (
        <div className="reconnect-banner">
          <RefreshCw size={16} />
          文件版本或访问权限已更新。
          <button
            onClick={() => {
              setRevision((r) => r + 1);
              setReload(false);
            }}
          >
            重新载入
          </button>
        </div>
      ) : (
        connection === "disconnected" && (
          <div className="reconnect-banner">
            <WifiOff size={16} />
            连接已中断。暂时不要关闭页面，恢复连接后会继续同步。
          </div>
        )
      )}
      {file.engine === "native" && file.type !== "mind" && file.type!=="board" && file.type !== "python" && (
        <div className="native-banner">
          <span className="native-mode-dot" />
          Togedoc {typeLabel[file.type]}编辑器<span>·</span>
          <span>
            {file.hasOriginal
              ? "已保留原文件；此处编辑的是基础内容副本。"
              : "支持基础内容编辑与实时协作。"}
          </span>
          <span className="native-banner-end">
            {file.type === "word"
              ? "文字 · 表格 · 图片 · 批注"
              : file.type === "sheet"
                ? "多工作表 · 单元格样式 · 常用公式"
                : "文字 · 图片 · 备注 · 演示"}
          </span>
        </div>
      )}
      <div className="editor-body">
        <div className="editor-main">
          {file.engine === "office" ? (
            <p role="alert">此版本无法打开旧服务的文件快照，请下载原件并重新导入。</p>
          ) : showDoc ? (
            <Suspense
              fallback={
                <div className="inline-loading">
                  <Loader2 className="spin" />
                  正在加载编辑器
                </div>
              }
            >
              {Editor && <OfficeTools team={session.teams.find(t=>t.id===file.team_id)?.id || session.teams[0]?.id || ""} parent={session.teams.some(t=>t.id===file.team_id)?file.parent_id:null} canCollaborate={(session.teams.find(t=>t.id===file.team_id)||session.teams[0])?.role!=="viewer"} mode="collab" owner={session.user.id} key={file.id} type={file.type} doc={doc!} editable={!!editable && !reload} name={file.name} notify={notify}><Editor doc={doc!} editable={!!editable && !reload} awareness={file.type === "python" ? providerRef.current?.awareness : undefined} /></OfficeTools>}
            </Suspense>
          ) : (
            <div className="app-loading">
              <Loader2 className="spin" />
              <p>正在同步文档内容…</p>
              <button
                className="text-button"
                onClick={() => setRevision((r) => r + 1)}
              >
                重新连接
              </button>
            </div>
          )}
        </div>
        {panel && (
          <aside className="editor-panel">
            <div className="panel-heading">
              <h3>{panel === "comments" ? "评论" : "历史版本"}</h3>
              <button
                className="icon-button"
                aria-label="关闭侧栏"
                onClick={() => setPanel(null)}
              >
                <X size={17} />
              </button>
            </div>
            {panel === "comments" ? (
              <>
                <div className="comment-list">
                  {comments.length ? (
                    comments.map((c) => (
                      <div
                        className={`comment ${c.resolved ? "resolved" : ""}`}
                        key={c.id}
                      >
                        <div>
                          <Avatar name={c.name} size={27} />
                          <b>{c.name}</b>
                          <small>{when(c.created_at)}</small>
                        </div>
                        <p>{c.body}</p>
                        {editable && (
                          <button
                            onClick={async () => {
                              try {
                                await patch(`/files/${id}/comments/${c.id}`, {
                                  resolved: !c.resolved,
                                });
                                await loadPanel();
                              } catch (e) {
                                notify((e as Error).message, true);
                              }
                            }}
                          >
                            <Check size={12} />
                            {c.resolved ? "已解决 · 重新打开" : "标记为已解决"}
                          </button>
                        )}
                      </div>
                    ))
                  ) : (
                    <Empty
                      title="说说你的想法"
                      description="好的讨论，让作品更进一步。"
                    />
                  )}
                </div>
                <form
                  className="comment-compose"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void comment();
                  }}
                >
                  <textarea
                    aria-label="评论内容"
                    placeholder="留下你的想法…"
                    maxLength={3000}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                  />
                  <button
                    className="primary compact"
                    disabled={!body.trim() || busy}
                  >
                    <Send size={14} />
                    发送评论
                  </button>
                </form>
              </>
            ) : (
              <>
                {editable && (
                  <button
                    className="secondary full save-version"
                    onClick={snapshot}
                  >
                    <Save size={16} />
                    保存当前版本
                  </button>
                )}
                <p className="version-note">
                  保存版本后，可以在这里查看和恢复。开启自动保存时，持续编辑会定期生成历史版本。
                </p>
                <div className="version-list">
                  {versions.length ? (
                    versions.map((v) => (
                      <button
                        key={v.id}
                        onClick={async () => {
                          try {
                            setVersion(
                              await api(`/files/${id}/versions/${v.id}`),
                            );
                          } catch (e) {
                            notify((e as Error).message, true);
                          }
                        }}
                      >
                        <span className="version-dot" />
                        <span>
                          <b>{v.label}</b>
                          <small>
                            {v.name} ·{" "}
                            {new Date(v.created_at).toLocaleString("zh-CN")}
                          </small>
                        </span>
                        <Eye size={15} />
                      </button>
                    ))
                  ) : (
                    <Empty
                      title="留住每个重要节点"
                      description="保存一个版本，之后可以随时回顾。"
                    />
                  )}
                </div>
              </>
            )}
          </aside>
        )}
      </div>
      {share && (
        <ShareModal
          file={file}
          teamId={file.team_id}
          notify={notify}
          onClose={() => setShare(false)}
        />
      )}
      {version && (
        <Modal
          title={version.label}
          subtitle={new Date(version.created_at).toLocaleString("zh-CN")}
          wide
          onClose={() => setVersion(null)}
        >
          {version.office ? (
            <p className="info-note">
              这是 Office 文件快照。当前版本暂不支持在线预览和恢复 Office
              历史文件。
            </p>
          ) : (
            <div className="version-preview">
              {file.type === "word" ? (
                <pre>{plainText(version.preview)}</pre>
              ) : (
                <Preview file={{ ...file, preview: version.preview }} />
              )}
              {file.type === "sheet" && (
                <pre>
                  {Object.entries(version.preview.cells || {})
                    .map(([k, v]) => `${k}  ${v}`)
                    .join("\n")}
                </pre>
              )}
            </div>
          )}
          <div className="modal-actions">
            <button className="secondary" onClick={() => setVersion(null)}>
              关闭
            </button>
            {editable && !version.office && (
              <button
                className="primary"
                onClick={async () => {
                  try {
                    await post(`/files/${id}/versions/${version.id}/restore`);
                    setVersion(null);
                    setRevision((r) => r + 1);
                    notify("已恢复该版本，恢复前的内容已备份");
                  } catch (e) {
                    notify((e as Error).message, true);
                  }
                }}
              >
                <RotateCcw size={15} />
                恢复此版本
              </button>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
