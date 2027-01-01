export type Policy = "invite" | "open" | "closed";
export type Member = {
  id: string; name: string; email: string; disabled: number; created_at: string;
  used: number; overrideCap: number | null; effectiveCap: number;
};
export type Invite = { id: string; hint: string; created: number; expires: number; used: number; revoked: number };
export type Audit = { action: string; target: string; created: string };
export type Overview = {
  organization: string; registered: number; disabled: number; teams: number; invitations: number;
  cloud_documents: number; team_documents: number; editing_connections: number; active_documents: number;
  maintenance: boolean; registrationMode: Policy; disk_free_mb: number; uptime_minutes: number;
  github_login: boolean; emailVerification: boolean; storage: {used: number; defaultCap: number};
  recent: Audit[]; lastBackup: string | null; clients: string[];
};
export type Change = { done?: boolean; code?: string; unsaved?: string[]; target?: string };
export class AdminError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function call<T = Change>(action: string, args: object = {}, signal?: AbortSignal) {
  const res = await fetch("/admin/api", {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json", "X-Togedoc-Console": "1" },
    body: JSON.stringify(action === "login" ? { action, ...args } : { action, args }),
    signal: signal ?? AbortSignal.timeout(action === "backup" ? 120000 : 20000),
  });
  const reply = await res.json().catch(() => null);
  if (!res.ok || !reply) {
    if (res.status === 401 && action !== "login") window.dispatchEvent(new Event("console-locked"));
    throw new AdminError(reply?.error || "无法连接服务器", res.status);
  }
  return reply as { value: T; expiresIn: number };
}

export const MiB = 1048576;
export function bytes(n: number) {
  const idx = Math.max(0, Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024))));
  return Number((n / 1024 ** idx).toFixed(1)) + " " + ["B", "KiB", "MiB", "GiB", "TiB"][idx];
}
export function stamp(value: string | number, locale: string) {
  return new Date(typeof value === "number" ? value * 1000 : value).toLocaleString(locale, {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  });
}
export const message = (err: unknown) =>
  err instanceof AdminError ? err.message : "无法连接服务器";
