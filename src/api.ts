export async function api<T = any>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const res = await fetch("/api" + path, {
    credentials: "include",
    signal: AbortSignal.timeout(45000),
    ...options,
    headers: {
      ...(options.body && !(options.body instanceof FormData)
        ? { "Content-Type": "application/json" }
        : {}),
      ...options.headers,
    },
  }).catch((error: Error) => {
    if (error.name === "AbortError") throw error;
    throw new Error("连接已中断，请检查网络后重试");
  });
  if (!res.headers.get("content-type")?.includes("application/json")) {
    throw new Error(`网站入口暂时无法连接到 Togedoc（HTTP ${res.status}），请稍后重试`);
  }
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "请求失败");
  return json;
}
export const post = <T = any>(path: string, data?: any) =>
  api<T>(path, { method: "POST", body: JSON.stringify(data || {}) });
export const patch = (path: string, data: any) =>
  api(path, { method: "PATCH", body: JSON.stringify(data) });
export function when(value: string) {
  const ms = Date.now() - new Date(value).getTime();
  if (ms < 60000) return "刚刚";
  if (ms < 3600000) return `${Math.floor(ms / 60000)} 分钟前`;
  if (ms < 86400000) return `${Math.floor(ms / 3600000)} 小时前`;
  if (ms < 7 * 86400000) return `${Math.floor(ms / 86400000)} 天前`;
  return new Date(value).toLocaleDateString("zh-CN", {
    month: "short",
    day: "numeric",
  });
}
export const typeLabel: Record<string, string> = {
  word: "文档",
  sheet: "表格",
  slide: "演示文稿",
  mind: "思维导图",
  board:"白板",
  python: "Python",
  folder: "文件夹",
};
export function plainText(node: any): string {
  if (!node) return "";
  if (node.text) return node.text;
  return (node.content || [])
    .map(plainText)
    .join(node.type === "doc" ? "\n" : "");
}
export async function copy(text: string) {
  if (navigator.clipboard) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const el = document.createElement("textarea");
  el.value = text;
  document.body.append(el);
  el.select();
  document.execCommand("copy");
  el.remove();
}
