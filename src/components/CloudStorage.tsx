import type { Session } from "../types";

export default function CloudStorage({
  session,
  onOpenTrash,
}: {
  session: Session;
  onOpenTrash?: () => void;
}) {
  const usage = session.storage;
  const ratio = usage && usage.limitBytes > 0 ? 100 * usage.usedBytes / usage.limitBytes : null;
  const level = ratio === null ? "ok" : ratio >= 95 ? "critical" : ratio >= 80 ? "warn" : "ok";
  return <section className="cloud-storage" data-level={level} aria-label="我的云存储">
    <div><strong>我的云存储</strong>{ratio !== null && <span>{Number(ratio.toFixed(1))}%</span>}</div>
    {ratio !== null && <progress aria-label="云存储使用进度" max={100} value={Math.min(100, ratio)} />}
    <span>{usage ? `已用 ${usage.usedLabel} / ${usage.limitLabel}` : session.storageLimitLabel ? `上限 ${session.storageLimitLabel} · 用量暂未获取` : "用量暂未获取"}</span>
    {level !== "ok" && <span className="cloud-storage-hint" role="status">
      {level === "critical" ? "空间即将用尽，新的修改可能无法保存。请清空回收站或联系管理员。" : "空间已使用超过 80%，建议清理回收站。"}
      {onOpenTrash && (
        <button type="button" className="text-button storage-cleanup-link" onClick={onOpenTrash}>
          前往回收站清理
        </button>
      )}
    </span>}
  </section>;
}
