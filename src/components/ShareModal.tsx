import { useCallback, useEffect, useState } from "react";
import { Link2, Plus, Users } from "lucide-react";
import { api, copy, post } from "../api";
import type { FileItem } from "../types";
import { Avatar, Modal } from "./UI";
import FileAccess from "./FileAccess";

export function ShareModal({
  file,
  teamId,
  notify,
  onClose,
}: {
  file?: FileItem;
  teamId: string;
  notify: (message: string, error?: boolean) => void;
  onClose: () => void;
}) {
  const [role, setRole] = useState("view"),
    [links, setLinks] = useState<any[]>([]),
    [busy, setBusy] = useState(false);
  const load = useCallback(
    () =>
      api(`/links?${file ? "fileId=" + file.id : "teamId=" + teamId}`)
        .then(setLinks)
        .catch((e) => notify(e.message, true)),
    [file?.id, teamId, notify],
  );
  useEffect(() => {
    void load();
  }, [load]);
  async function create() {
    setBusy(true);
    try {
      const link = await post("/links", {
        ...(file ? { fileId: file.id } : { teamId }),
        role,
      });
      await load();
      try {
        await copy(window.location.origin + link.path);
        notify("邀请链接已复制，有效期 7 天");
      } catch {
        notify("邀请链接已创建，请在下方列表中点击「复制」");
      }
    } catch (e) {
      notify((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={file ? "分享文件" : "邀请团队成员"}
      subtitle={
        file
          ? `分享「${file.name}」`
          : "通过邀请链接加入团队空间，共享团队文件。"
      }
      onClose={onClose}
      dismissible={!busy}
    >
      <div className="share-illustration">
        <Avatar name="我" size={40} />
        <span>······</span>
        <Users size={28} />
        <span>······</span>
        <span className="add-person">
          <Plus size={22} />
        </span>
      </div>
      <div className="share-permission">
        <div>
          <b>受邀成员的权限</b>
          <small>{role === "edit" ? "对方可以修改并保存此内容" : "对方只能查看，不能修改"} · 接受邀请需要登录账号</small>
        </div>
        <select aria-label="受邀成员的权限" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="view">仅可查看</option>
          <option value="edit">可以编辑</option>
        </select>
      </div>
      <button className="primary full" onClick={create} disabled={busy}>
        <Link2 size={17} />
        {busy ? "正在生成…" : "创建并复制邀请链接"}
      </button>
      <p className="share-note">
        链接有效期为 7 天。撤销链接会阻止新的加入，已加入成员的权限需单独管理。
      </p>
      {file && <FileAccess fileId={file.id} notify={notify} />}
      {links.length > 0 && (
        <div className="existing-links">
          <h4>已创建的链接</h4>
          {links.map((l) => (
            <div key={l.id}>
              <span>
                <Link2 size={14} />
                {l.role === "edit" ? "可编辑" : "仅查看"}
                <small>
                  {new Date(l.expires_at).toLocaleDateString("zh-CN")} 到期
                </small>
              </span>
              <button
                onClick={() =>
                  copy(`${location.origin}/join/${l.id}`)
                    .then(() => notify("链接已复制"))
                    .catch((e) => notify(e.message, true))
                }
              >
                复制
              </button>
              <button
                onClick={async () => {
                  try {
                    await api("/links/" + l.id, { method: "DELETE" });
                    await load();
                    notify("邀请链接已撤销");
                  } catch (e) {
                    notify((e as Error).message, true);
                  }
                }}
              >
                撤销
              </button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
