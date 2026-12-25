import { useEffect, useState } from "react";
import { api, patch } from "../api";
import { Avatar } from "./UI";
export default function FileAccess({
  fileId,
  notify,
}: {
  fileId: string;
  notify: (s: string, error?: boolean) => void;
}) {
  const [people, setPeople] = useState<any[]>([]);
  async function load() {
    try {
      setPeople(await api(`/files/${fileId}/access`));
    } catch (e) {
      notify((e as Error).message, true);
    }
  }
  useEffect(() => {
    void load();
  }, [fileId]);
  return (
    <div className="file-access">
      <h4>通过分享加入的协作者</h4>
      {people.length ? (
        people.map((p) => (
          <div key={p.id}>
            <Avatar name={p.name} size={27} />
            <b>{p.name}</b>
            <select
              value={p.role}
              aria-label={`${p.name}的文件权限`}
              onChange={async (e) => {
                try {
                  await patch(`/files/${fileId}/access/${p.id}`, {
                    role: e.target.value,
                  });
                  await load();
                  notify("文件权限已更新，编辑会话需重新载入");
                } catch (e) {
                  notify((e as Error).message, true);
                }
              }}
            >
              <option value="view">仅查看</option>
              <option value="edit">可编辑</option>
            </select>
            <button
              onClick={async () => {
                try {
                  await api(`/files/${fileId}/access/${p.id}`, {
                    method: "DELETE",
                  });
                  await load();
                  notify("文件分享权限已移除");
                } catch (e) {
                  notify((e as Error).message, true);
                }
              }}
            >
              移除
            </button>
          </div>
        ))
      ) : (
        <p>尚无人通过文件分享链接加入。</p>
      )}
      <small>团队成员同时继承团队权限，可在「团队成员」中管理。</small>
    </div>
  );
}
