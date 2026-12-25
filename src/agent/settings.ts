import { gcm } from "@noble/ciphers/aes.js";
import { scryptAsync } from "@noble/hashes/scrypt.js";

interface Vault { salt: string; nonce: string; ciphertext: string }
export interface Settings { endpoint: string; model: string; vault?: Vault }
const sessionKeys = new Map<string, { endpoint: string; key: string }>();
const storageName = (owner: string) => "togedoc:web-agent:v1:" + owner;
const bytes = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const encode = (value: Uint8Array) => btoa(String.fromCharCode(...value));
const text = new TextEncoder();

export function endpointURL(input: string) {
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw Error("请输入完整的模型接口地址。"); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password || url.search || url.hash)
    throw Error("接口须使用 HTTPS，且不能包含账号、查询参数或片段。本机模型可使用 localhost 的 HTTP 地址。");
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path.endsWith("/chat/completions") ? path : path + "/chat/completions";
  return url.href;
}
export function loadSettings(owner: string): Settings {
  const raw = localStorage.getItem(storageName(owner));
  if (raw) {
    try {
      const saved = JSON.parse(raw);
      if (typeof saved.model === "string" && endpointURL(saved.endpoint) === saved.endpoint &&
          (!saved.vault || ["salt","nonce","ciphertext"].every(k => typeof saved.vault[k] === "string")))
        return saved;
    } catch { /* A damaged local preference can be replaced in the settings form. */ }
  }
  return { endpoint: "", model: "" };
}
export function sessionKey(owner: string, endpoint: string) {
  const entry = sessionKeys.get(owner);
  return entry?.endpoint === endpoint ? entry.key : "";
}
let sessionGeneration = 0;
export function forgetSessionKeys() { sessionGeneration++; sessionKeys.clear(); }
if (typeof window !== "undefined") window.addEventListener("storage", event => {
  if (event.key === null) forgetSessionKeys();
  else if (event.key.startsWith("togedoc:web-agent:v1:")) {
    sessionKeys.delete(event.key.slice("togedoc:web-agent:v1:".length));
    sessionGeneration++;
  }
});
export function forgetSettings(owner: string) {
  localStorage.removeItem(storageName(owner));
  sessionKeys.delete(owner);
}
async function derive(password: string, salt: Uint8Array) {
  return scryptAsync(text.encode(password), salt, { N: 32768, r: 8, p: 1, dkLen: 32 });
}
const associated = (owner: string, endpoint: string) => text.encode(JSON.stringify([owner, endpoint]));
export async function saveSettings(owner: string, endpoint: string, model: string, key: string, remember: boolean, pass: string) {
  const generation = sessionGeneration;
  const old = loadSettings(owner);
  const next: Settings = { endpoint: endpointURL(endpoint), model: model.trim() };
  if (!next.model || next.model.length > 256) throw Error("请填写有效的模型名称。");
  const value = key.trim() || sessionKey(owner, next.endpoint);
  if (!value || value.length > 8192 || /[\r\n]/.test(value)) throw Error("请填写此接口的 API Key。");
  if (remember) {
    if (!key && !pass && old.endpoint === next.endpoint && old.vault) next.vault = old.vault;
    else {
      if (pass.length < 8) throw Error("请设置至少 8 个字符的本机解锁口令。");
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const nonce = crypto.getRandomValues(new Uint8Array(12));
      const secret = await derive(pass, salt);
      try {
        next.vault = { salt: encode(salt), nonce: encode(nonce),
          ciphertext: encode(gcm(secret, nonce, associated(owner, next.endpoint)).encrypt(text.encode(value))) };
      } finally { secret.fill(0); }
    }
  }
  if (generation !== sessionGeneration) throw Error("账户或配置已更新，请重试。");
  localStorage.setItem(storageName(owner), JSON.stringify(next));
  sessionKeys.set(owner, { endpoint: next.endpoint, key: value });
  return next;
}
export async function unlock(owner: string, settings: Settings, password: string) {
  if (!settings.vault) throw Error("此设备没有保存 Key。");
  const generation = sessionGeneration;
  const vault = settings.vault;
  const secret = await derive(password, bytes(vault.salt));
  try {
    const plaintext = gcm(secret, bytes(vault.nonce), associated(owner, settings.endpoint)).decrypt(bytes(vault.ciphertext));
    if (generation !== sessionGeneration) { plaintext.fill(0); throw Error(); }
    sessionKeys.set(owner, { endpoint: settings.endpoint, key: new TextDecoder().decode(plaintext) });
    plaintext.fill(0);
  } catch { throw Error("解锁失败，请检查口令。"); }
  finally { secret.fill(0); }
}
