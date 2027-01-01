import { OfficeTools } from "../editors/OfficeTools";
import { LanguageSwitcher } from "../i18n";
import { Suspense, useEffect, useRef, useState } from "react";
import { useBlocker, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  CloudUpload,
  HardDrive,
  Download,
  RefreshCw,
  Save,
  FileCode2,
  Printer,
} from "lucide-react";
import * as Y from "yjs";
import { editors } from "../editors/components";
import { FileIcon, Modal } from "../components/UI";
import { rememberRecent } from "../api";
import {
  cached,
  changeFile,
  labels,
  observe,
  persist,
  readFile,
  syncFile,
  uploadCopy,
  type Personal,
} from "./store";

export default function PersonalEditor({
  id,
  owner,
  teams,
  notify,
}: {
  id: string;
  owner: string;
  teams: import("../types").Team[];
  notify: (s: string, error?: boolean) => void;
}) {
  const navigate = useNavigate(),
    [doc, setDoc] = useState<Y.Doc | null>(null),
    [file, setFile] = useState<Personal | null>(null);
  const [name, setName] = useState(""),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [writing, setWriting] = useState(false),
    [busy, setBusy] = useState(false);
  const [automatic, setAutomatic] = useState(
    () => localStorage.getItem("autosave/" + owner + "/" + id) === "true",
  );
  const auto = useRef(automatic),
    pending = useRef<Uint8Array[]>([]),
    queue = useRef(Promise.resolve()),
    debounceTimer = useRef<number | null>(null),
    sourceToken = useRef("pe-" + Math.random().toString(36).slice(2)),
    active = useRef(true);
  const blocker = useBlocker(dirty || writing);
  const [storageError, setStorageError] = useState("");
  const [quotaFull, setQuotaFull] = useState(false);
  const [renameHint, setRenameHint] = useState("");
  const renameTimer = useRef<number | null>(null);
  function showRenameFeedback() {
    setRenameHint("名称已更新");
    if (renameTimer.current) window.clearTimeout(renameTimer.current);
    renameTimer.current = window.setTimeout(() => setRenameHint(""), 2200);
  }
  function clearDebounce() {
    if (debounceTimer.current !== null) {
      window.clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
  }
  function flush() {
    clearDebounce();
    const next = queue.current.then(async () => {
      if (!pending.current.length) return;
      const batch = pending.current.splice(0);
      if (active.current) setWriting(true);
      try {
        const updated = await persist(owner, id, Y.mergeUpdates(batch), sourceToken.current);
        if (active.current) {
          setStorageError("");
          if (updated) setFile(updated);
        }
      } catch (e) {
        pending.current.unshift(...batch);
        if (active.current) setStorageError((e as Error).message);
        throw e;
      } finally {
        if (active.current) {
          setDirty(pending.current.length > 0);
          setWriting(false);
        }
      }
    });
    queue.current = next.catch(() => {});
    return next;
  }
  function scheduleFlush() {
    clearDebounce();
    debounceTimer.current = window.setTimeout(() => {
      debounceTimer.current = null;
      void flush().catch(() => {});
    }, 600);
  }
  useEffect(() => {
    active.current = true;
    let stopped = false;
    const d = new Y.Doc();
    let unwatch = () => {};
    function changed(update: Uint8Array, origin: unknown) {
      if (origin === "disk") return;
      pending.current.push(update);
      setDirty(true);
      if (auto.current) scheduleFlush();
    }
    function apply(r: Awaited<ReturnType<typeof cached>>) {
      if (stopped) return;
      if (!r || r.file.deleted) {
        setError("文件已移除或移至回收站");
        return;
      }
      Y.applyUpdate(d, r.state, "disk");
      setFile(r.file);
      auto.current =
        r.file.mode === "cloud" ||
        localStorage.getItem("autosave/" + owner + "/" + id) === "true";
    }
    const onHidden = () => {
      if (document.hidden && auto.current && pending.current.length) {
        void flush().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onHidden);
    (async () => {
      const old = await cached(owner, id),
        r = old || (await readFile(owner, id));
      if (stopped) return;
      apply(r);
      setName(r.file.name);
      setDoc(d);
      d.on("update", changed);
      rememberRecent(id);
      unwatch = observe(
        owner,
        id,
        () =>
          void cached(owner, id)
            .then(apply)
            .catch((e) => notify(e.message, true)),
        sourceToken.current,
      );
      if (old && r.file.mode === "cloud")
        void syncFile(owner, id).catch((e) => {
          if (stopped) return;
          const err = e as Error & { status?: number; code?: string };
          if (err.status === 507 || err.code === "cloud_storage_full") {
            setQuotaFull(true);
          }
          notify(err.message, true);
        });
    })().catch((e) => !stopped && setError(e.message));
    return () => {
      stopped = true;
      active.current = false;
      document.removeEventListener("visibilitychange", onHidden);
      if (auto.current && pending.current.length) void flush().catch(() => {});
      else clearDebounce();
      unwatch();
      d.off("update", changed);
      d.destroy();
    };
  }, [owner, id]);
  useEffect(() => {
    if (file) setName(file.name);
  }, [file?.name]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty || writing) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
        void flush().catch((e) => notify(e.message, true));
      }
    };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("keydown", key);
    };
  }, [dirty, writing]);
  async function connect() {
    setBusy(true);
    try {
      await flush();
      if (file?.mode === "local") {
        await uploadCopy(owner, id);
        setQuotaFull(false);
        notify("云端副本已上传，本地文档继续独立保存");
      } else {
        await syncFile(owner, id);
        setQuotaFull(false);
        notify("本地和云端已同步");
      }
    } catch (e) {
      const err = e as Error & { status?: number; code?: string };
      if (err.status === 507 || err.code === "cloud_storage_full") setQuotaFull(true);
      notify(err.message, true);
    } finally {
      setBusy(false);
    }
  }
  if (error || !doc || !file)
    return (
      <div className="app-loading">
        {error || "正在打开本地副本…"}
        {error && (
          <button className="secondary" onClick={() => navigate("/")}>
            返回工作台
          </button>
        )}
      </div>
    );
  const Editor = editors[file.type];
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
        <FileIcon type={file.type} size={23} />
        <div className="editor-file-details">
          <input
            className="editor-title-input"
            aria-label="文件名称"
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            onBlur={async () => {
              const trimmed = name.trim();
              if (!trimmed) {
                setName(file.name);
                return;
              }
              if (trimmed !== file.name)
                try {
                  await changeFile(owner, id, { name: trimmed });
                  setName(trimmed);
                  showRenameFeedback();
                } catch (e) {
                  setName(file.name);
                  notify((e as Error).message, true);
                }
            }}
          />
          <div className="editor-status-row">
            <span className="connection-status">
              <HardDrive size={13} />
              {labels[file.mode]} ·{" "}
              {storageError ||
                (writing
                  ? "正在写入"
                  : dirty
                    ? "修改待保存"
                    : file.mode === "local"
                      ? "已保存在此浏览器"
                      : file.dirty
                        ? "本机已保存，等待同步"
                        : file.syncedAt
                          ? "已同步 " +
                            new Date(file.syncedAt).toLocaleTimeString("zh-CN")
                          : "已同步")}
            </span>
            {renameHint && (
              <span className="status-feedback" role="status">
                {renameHint}
              </span>
            )}
          </div>
        </div>
        <div className="personal-tools">
          <LanguageSwitcher compact />
          {file.mode === "local" && (
            <label>
              <input
                type="checkbox"
                checked={automatic}
                onChange={(e) => {
                  const on = e.target.checked;
                  auto.current = on;
                  setAutomatic(on);
                  localStorage.setItem(
                    "autosave/" + owner + "/" + id,
                    String(on),
                  );
                  if (on) void flush().catch((e) => notify(e.message, true));
                }}
              />{" "}
              自动保存
            </label>
          )}
          <button
            className="secondary compact"
            onClick={() =>
              void flush()
                .then(() => notify("已保存到本机"))
                .catch((e) => notify(e.message, true))
            }
          >
            <Save size={16} />
            保存到本机
          </button>
          <button className="secondary compact" onClick={()=>import("../export/download").then(m=>m.downloadDocument(doc,file)).catch(e=>notify(e.message,true))}><Download size={16}/>下载文件</button>
          {file.type === "word" && (
            <>
              <button
                type="button"
                className="secondary compact"
                aria-label="导出 Markdown (.md)"
                title="导出 Markdown (.md)"
                onClick={async () => {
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
                导出 MD
              </button>
              <button
                type="button"
                className="secondary compact"
                aria-label="打印 / 导出 PDF"
                title="打印 / 导出 PDF"
                onClick={() => window.print()}
              >
                <Printer size={15} />
                打印/PDF
              </button>
            </>
          )}
          <button className="primary compact" disabled={busy} onClick={connect}>
            {file.mode === "local" ? (
              <CloudUpload size={16} />
            ) : (
              <RefreshCw size={16} />
            )}
            {busy
              ? "正在同步…"
              : file.mode === "local"
                ? "上传云端副本"
                : "立即同步"}
          </button>
        </div>
      </header>
      {quotaFull && (
        <div className="reconnect-banner quota-banner" role="alert">
          <span>云存储空间已满，无法继续同步到云端。你可以先清理回收站释放空间。</span>
          <button type="button" onClick={() => navigate("/?view=trash")}>
            前往回收站清理
          </button>
          <button type="button" onClick={() => setQuotaFull(false)}>
            知道了
          </button>
        </div>
      )}
      <div className="editor-body">
        <div className="editor-main">
          <Suspense fallback={null}>
            <OfficeTools team={file.team_id} parent={null} canCollaborate={teams.some(t=>t.id===file.team_id && t.role!=="viewer")} mode={file.mode} owner={owner} key={file.id} type={file.type} doc={doc} editable name={file.name} notify={notify}>
              <Editor doc={doc} editable downloadName={file.type === "python" ? file.name : undefined} />
            </OfficeTools>
          </Suspense>
        </div>
      </div>
      {blocker.state === "blocked" && (
        <Modal title="修改尚未保存到本机" onClose={() => blocker.reset()}>
          <div className="modal-actions">
            <button className="secondary" onClick={() => blocker.reset()}>
              继续编辑
            </button>
            <button
              className="secondary"
              disabled={writing}
              onClick={() => {
                clearDebounce();
                pending.current.length = 0;
                blocker.proceed();
              }}
            >
              放弃并离开
            </button>
            <button
              className="primary"
              onClick={() =>
                void flush()
                  .then(() => blocker.proceed())
                  .catch((e) => notify(e.message, true))
              }
            >
              保存后离开
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
