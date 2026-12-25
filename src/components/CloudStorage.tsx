import type { Session } from "../types";

export default function CloudStorage({ session }: { session: Session }) {
  const usage = session.storage;
  const ratio = usage && usage.limitBytes > 0 ? 100 * usage.usedBytes / usage.limitBytes : null;
  return <section className="cloud-storage" aria-label="我的云存储">
    <div><strong>我的云存储</strong>{ratio !== null && <span>{Number(ratio.toFixed(1))}%</span>}</div>
    {ratio !== null && <progress aria-label="云存储使用进度" max={100} value={Math.min(100,ratio)} />}
    <span>{usage ? `已用 ${usage.usedLabel} / ${usage.limitLabel}` : session.storageLimitLabel ? `上限 ${session.storageLimitLabel} · 用量暂未获取` : "用量暂未获取"}</span>
  </section>;
}
