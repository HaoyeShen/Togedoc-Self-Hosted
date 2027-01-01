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
  FileDown,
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
  Pencil,
  Trash2,
  AlertTriangle,
  FileCode2,
  Printer,
} from "lucide-react";
import { api, post, patch, when, plainText, rememberRecent } from "../api";
import type { FileItem, Session } from "../types";
import { Avatar, FileIcon, Modal, Empty, Preview } from "../components/UI";
import { ShareModal } from "../components/ShareModal";
import { LanguageSwitcher } from "../i18n";
import { editors } from "./components";
import { saveCommand, useDocumentSave } from "./useDocumentSave";
type Notify = (msg: string, error?: boolean) => void;

const COLLAB_COLORS = [
  "#1f6feb",
  "#d9384a",
  "#1769bb",
  "#9a34d2",
  "#c96b10",
  "#09579b",
  "#c2257c",
  "#4f46e5",
  "#834a9e",
  "#b45309",
];

function userColor(userId: string) {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = (hash * 31 + userId.charCodeAt(i)) | 0;
  }
  return COLLAB_COLORS[Math.abs(hash) % COLLAB_COLORS.length];
}

function closeGuidance(code: number, reason: string) {
  if (code === 1009) {
    return {
      title: "文档大小已超过 24 MB 协作上限",
      detail: "本次修改未能继续同步，请删减大图片或先导出副本，再重新载入文档。",
      fatal: true,
    };
  }
  if (code === 1013) {
    return {
      title: "同步频率触发限流保护",
      detail: "短时间内编辑或发送消息过于频繁，稍候片刻会自动重连，也可以手动立即重连。",
      fatal: false,
    };
  }
  if (code === 4001) {
    return {
      title: "文档版本已更新",
      detail: reason || "协作者恢复了历史版本或编辑器已升级，请重新载入获取最新内容。",
      fatal: true,
    };
  }
  if (code === 4003) {
    return {
      title: "访问权限或登录状态已变更",
      detail: reason || "你在该文档的权限已调整或登录状态已过期，请重新载入或返回工作台。",
      fatal: true,
    };
  }
  return null;
}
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
    [closeInfo, setCloseInfo] = useState<{ code: number; reason: string } | null>(null),
    [quotaFull, setQuotaFull] = useState(false),
    [renameHint, setRenameHint] = useState(""),
    [editingCommentId, setEditingCommentId] = useState<string | null>(null),
    [editingCommentBody, setEditingCommentBody] = useState(""),
    [confirmRestore, setConfirmRestore] = useState(false),
    [restoring, setRestoring] = useState(false),
    [name, setName] = useState(""),
    [exportMenu, setExportMenu] = useState(false);
  const renameTimer = useRef<number | null>(null);
  function showRenameFeedback() {
    setRenameHint("名称已更新");
    if (renameTimer.current) window.clearTimeout(renameTimer.current);
    renameTimer.current = window.setTimeout(() => setRenameHint(""), 2200);
  }
  function handleQuotaError(err: unknown) {
    const e = err as Error & { status?: number; code?: string };
    if (e?.status === 507 || e?.code === "cloud_storage_full") setQuotaFull(true);
    notify(e?.message || "操作失败", true);
  }
  const save = useDocumentSave(notify, (full) => setQuotaFull(full));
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
  useEffect(() => {
    if (!exportMenu) return;
    const outside = (e: PointerEvent) => {
      if (!(e.target as Element).closest(".export-wrap")) setExportMenu(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExportMenu(false);
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
    };
  }, [exportMenu]);
  const providerRef = useRef<WebsocketProvider | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let cancelled = false;
    api<FileItem>("/files/" + id)
      .then((f) => {
        if (cancelled) return;
        setFile(f);
        setName(f.name);
        rememberRecent(id);
        void api<any[]>(`/files/${id}/comments`)
          .then((list) => {
            if (!cancelled) setComments(list);
          })
          .catch(() => {});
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
    setCloseInfo(null);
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
      color: userColor(session.user.id),
    });
    const status = ({ status }: { status: string }) => {
      setConnection(status);
      if (status === "connected") {
        setCloseInfo((prev) => (prev && (prev.code === 1013 || prev.code === 1006) ? null : prev));
      }
    };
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
      const code = e?.code || 0;
      const reason = e?.reason || "";
      if (code === 1009 || code === 1013 || code === 4001 || code === 4003) {
        setCloseInfo({ code, reason });
      }
      if (code === 1009 || code === 4001 || code === 4003) {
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
      if (!document.hidden) void loadPanel();
    }, 5000);
    const onVisible = () => {
      if (!document.hidden) void loadPanel();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [panel, id, save.versionCount]);
  async function comment() {
    if (!body.trim()) return;
    setBusy(true);
    try {
      await post(`/files/${id}/comments`, { body });
      setBody("");
      await loadPanel();
    } catch (e) {
      handleQuotaError(e);
    } finally {
      setBusy(false);
    }
  }
  async function saveCommentEdit(cid: string) {
    const trimmed = editingCommentBody.trim();
    if (!trimmed) return;
    try {
      await patch(`/files/${id}/comments/${cid}`, { body: trimmed });
      setEditingCommentId(null);
      setEditingCommentBody("");
      await loadPanel();
      notify("评论已更新");
    } catch (e) {
      handleQuotaError(e);
    }
  }
  async function deleteComment(cid: string) {
    try {
      await api(`/files/${id}/comments/${cid}`, { method: "DELETE" });
      if (editingCommentId === cid) {
        setEditingCommentId(null);
        setEditingCommentBody("");
      }
      await loadPanel();
      notify("评论已删除");
    } catch (e) {
      notify((e as Error).message, true);
    }
  }
  async function snapshot() {
    if (file?.engine === "native") { void save.run(saveCommand.version); return; }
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
      handleQuotaError(e);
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
              const trimmed = name.trim();
              if (!trimmed) {
                setName(file.name);
                return;
              }
              if (trimmed !== file.name) {
                try {
                  await patch("/files/" + id, { name: trimmed });
                  setFile({ ...file, name: trimmed });
                  setName(trimmed);
                  showRenameFeedback();
                } catch (e) {
                  setName(file.name);
                  handleQuotaError(e);
                }
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
          <div className="editor-status-row">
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
                  : closeInfo?.code === 1009
                    ? "超出 24 MB 上限"
                    : closeInfo?.code === 1013
                      ? "触发频率限制"
                      : closeInfo?.code === 4001
                        ? "文档版本已更新"
                        : closeInfo?.code === 4003
                          ? "访问权限已变更"
                          : "连接已中断，请保留页面"}
              {!editable && (
                <>
                  <i />
                  仅可查看
                </>
              )}
            </span>
            {renameHint && (
              <span className="status-feedback" role="status">
                {renameHint}
              </span>
            )}
            {file.engine === "native" && file.hasOriginal && file.type !== "mind" && file.type !== "board" && file.type !== "python" && (
              <span
                className="native-status-badge"
                tabIndex={0}
                title="已保留原文件；此处编辑的是基础内容副本，可在导出菜单下载原始文件。"
                data-tip="已保留原文件；此处编辑的是基础内容副本，可在导出菜单下载原始文件。"
              >
                <span className="native-mode-dot" aria-hidden="true" />
                已保留原件
              </span>
            )}
          </div>
        </div>
        <div className="editor-header-actions">
          {file.engine === "native" && (
            <div className="document-save-bar inline-save-bar">
              <button type="button" role="switch" aria-label="自动保存" aria-checked={save.automatic}
                disabled={!editable || !save.ready || save.saving || reload}
                title="此设置对当前文件的所有协作者生效"
                onClick={() => save.run(save.automatic ? saveCommand.disable : saveCommand.enable)}>
                <span className="save-switch-track" aria-hidden="true" />自动保存
              </button>
              {editable && <button type="button" className="manual-save" aria-label="保存文件" title="保存文件（Ctrl / ⌘ + S）"
                disabled={!save.ready || save.saving || reload} onClick={() => save.run(saveCommand.save)}>
                <Save size={14} /><span>{save.saving ? "处理中…" : "保存"}</span>
              </button>}
            </div>
          )}
          <LanguageSwitcher compact />
          <div className="online-members" title={`${people.length} 人在线`}>
            {people.slice(0, 4).map((p, i) => (
              <Avatar name={p.name} key={p.id} size={29} color={i} />
            ))}
            {people.length > 0 && <span>{people.length} 人在线</span>}
          </div>
          <button
            className={`icon-button comment-badge-btn ${panel === "comments" ? "active" : ""}`}
            title={comments.length ? `评论与讨论（${comments.length} 条）` : "评论与讨论"}
            aria-label="评论与讨论"
            onClick={() => setPanel(panel === "comments" ? null : "comments")}
          >
            <MessageSquare size={19} />
            {comments.length > 0 && (
              <span className="icon-badge" aria-hidden="true">
                {comments.length > 99 ? "99+" : comments.length}
              </span>
            )}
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
                {file.type === "word" && doc && (
                  <>
                    <button
                      type="button"
                      onClick={async () => {
                        setExportMenu(false);
                        try {
                          const [{ readModel }, { downloadMarkdown }] = await Promise.all([
                            import("../desktop-office/renderer/team-model.mjs"),
                            import("../export/markdown"),
                          ]);
                          downloadMarkdown(readModel(doc, "word"), file.name);
                          notify("已导出 Markdown 文件");
                        } catch (e) {
                          notify((e as Error).message, true);
                        }
                      }}
                    >
                      <FileCode2 size={15} />
                      导出 Markdown (.md)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExportMenu(false);
                        window.print();
                      }}
                    >
                      <Printer size={15} />
                      打印 / 导出 PDF
                    </button>
                  </>
                )}
                {file.hasOriginal && (
                  <a
                    href={`/api/files/${id}/download?original=1`}
                    onClick={() => setExportMenu(false)}
                  >
                    <FileDown size={15} />
                    下载原始文件
                  </a>
                )}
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
      {blocker.state === "blocked" && <Modal title="有未保存的修改"
        subtitle="所有协作者离开后，未保存的修改将会丢失。"
        onClose={() => blocker.reset()}>
        <div className="modal-actions">
          <button className="secondary" onClick={() => blocker.reset()}>继续编辑</button>
          <button className="secondary" onClick={() => blocker.proceed()}>离开编辑器</button>
          <button
            className="primary"
            autoFocus
            disabled={!save.ready || save.saving || reload}
            onClick={async () => {
              const ok = await save.run(saveCommand.save);
              if (ok) blocker.proceed();
            }}
          >
            {save.saving ? "正在保存…" : "保存后离开"}
          </button>
        </div>
      </Modal>}
      {quotaFull && (
        <div className="reconnect-banner quota-banner" role="alert">
          <AlertTriangle size={16} />
          <span>云存储空间已满，修改未能写入。请清理回收站或查看旧版本释放空间。</span>
          <button type="button" onClick={() => setPanel("versions")}>
            查看历史版本
          </button>
          <button type="button" onClick={() => navigate("/?view=trash")}>
            前往回收站清理
          </button>
          <button type="button" onClick={() => setQuotaFull(false)}>
            知道了
          </button>
        </div>
      )}
      {(() => {
        const guide = closeInfo ? closeGuidance(closeInfo.code, closeInfo.reason) : null;
        if (guide) {
          return (
            <div className="reconnect-banner" role="alert">
              <RefreshCw size={16} />
              <span>
                <strong>{guide.title}：</strong>
                {guide.detail}
              </span>
              {closeInfo?.code === 1009 && (
                <a className="banner-link" href={`/api/files/${id}/download?draft=1`}>
                  导出副本
                </a>
              )}
              {closeInfo?.code === 4003 && (
                <button type="button" onClick={() => navigate("/")}>
                  返回工作台
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const isRateLimit = closeInfo?.code === 1013;
                  setCloseInfo(null);
                  setReload(false);
                  if (isRateLimit && providerRef.current) {
                    providerRef.current.connect();
                  } else {
                    setRevision((r) => r + 1);
                  }
                }}
              >
                {closeInfo?.code === 1013 ? "立即重连" : "重新载入"}
              </button>
            </div>
          );
        }
        if (reload) {
          return (
            <div className="reconnect-banner">
              <RefreshCw size={16} />
              文件版本或访问权限已更新。
              <button
                type="button"
                onClick={() => {
                  setRevision((r) => r + 1);
                  setReload(false);
                }}
              >
                重新载入
              </button>
            </div>
          );
        }
        if (connection === "disconnected") {
          return (
            <div className="reconnect-banner">
              <WifiOff size={16} />
              连接已中断。暂时不要关闭页面，恢复连接后会继续同步。
            </div>
          );
        }
        return null;
      })()}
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
              {Editor && <OfficeTools team={session.teams.find(t=>t.id===file.team_id)?.id || session.teams[0]?.id || ""} parent={session.teams.some(t=>t.id===file.team_id)?file.parent_id:null} canCollaborate={(session.teams.find(t=>t.id===file.team_id)||session.teams[0])?.role!=="viewer"} mode="collab" owner={session.user.id} key={file.id} type={file.type} doc={doc!} editable={!!editable && !reload} name={file.name} notify={notify}><Editor doc={doc!} editable={!!editable && !reload} awareness={file.type === "python" || file.type === "word" ? providerRef.current?.awareness : undefined} /></OfficeTools>}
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
                        {editingCommentId === c.id ? (
                          <div className="comment-edit-box">
                            <textarea
                              aria-label="编辑评论内容"
                              maxLength={3000}
                              value={editingCommentBody}
                              onChange={(e) => setEditingCommentBody(e.target.value)}
                              onKeyDown={(e) => {
                                if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && editingCommentBody.trim()) {
                                  e.preventDefault();
                                  void saveCommentEdit(c.id);
                                } else if (e.key === "Escape") {
                                  setEditingCommentId(null);
                                  setEditingCommentBody("");
                                }
                              }}
                            />
                            <div className="comment-edit-actions">
                              <button
                                type="button"
                                className="secondary compact"
                                onClick={() => {
                                  setEditingCommentId(null);
                                  setEditingCommentBody("");
                                }}
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                className="primary compact"
                                disabled={!editingCommentBody.trim()}
                                onClick={() => void saveCommentEdit(c.id)}
                              >
                                保存
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p>{c.body}</p>
                        )}
                        <div className="comment-actions">
                          {editable && (
                            <button
                              type="button"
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
                          {c.user_id === session.user.id && editingCommentId !== c.id && (
                            <>
                              <button
                                type="button"
                                aria-label="编辑评论"
                                onClick={() => {
                                  setEditingCommentId(c.id);
                                  setEditingCommentBody(c.body);
                                }}
                              >
                                <Pencil size={12} />
                                编辑
                              </button>
                              <button
                                type="button"
                                className="danger-text"
                                aria-label="删除评论"
                                onClick={() => void deleteComment(c.id)}
                              >
                                <Trash2 size={12} />
                                删除
                              </button>
                            </>
                          )}
                        </div>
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
                    placeholder="留下你的想法…（Ctrl / ⌘ + Enter 发送）"
                    maxLength={3000}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && body.trim() && !busy) {
                        e.preventDefault();
                        void comment();
                      }
                    }}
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
                onClick={() => setConfirmRestore(true)}
              >
                <RotateCcw size={15} />
                恢复此版本
              </button>
            )}
          </div>
        </Modal>
      )}
      {version && confirmRestore && (
        <Modal
          title="确认恢复历史版本"
          subtitle={`即将把文档回退到「${version.label}」。当前在线的所有协作者会被短暂断开并需要重新载入，恢复前的内容将自动备份为一个历史版本。`}
          dismissible={!restoring}
          onClose={() => setConfirmRestore(false)}
        >
          <div className="modal-actions">
            <button
              type="button"
              className="secondary"
              disabled={restoring}
              onClick={() => setConfirmRestore(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="primary"
              disabled={restoring}
              onClick={async () => {
                setRestoring(true);
                try {
                  await post(`/files/${id}/versions/${version.id}/restore`);
                  setConfirmRestore(false);
                  setVersion(null);
                  setRevision((r) => r + 1);
                  notify("已恢复该版本，恢复前的内容已备份");
                } catch (e) {
                  handleQuotaError(e);
                } finally {
                  setRestoring(false);
                }
              }}
            >
              <RotateCcw size={15} />
              {restoring ? "正在恢复…" : "确认恢复"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
