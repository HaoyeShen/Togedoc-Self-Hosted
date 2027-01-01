import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const sevenDays = 7 * 24 * 60 * 60 * 1000;
let directory = process.env.TOGEDOC_TEAM_STATE_DIR || join(homedir(), '.togedoc-harness-community', 'team-sessions');
let systemStorage;
let canStore = () => true;
let lastCleanup = 0;

export function useDesktopSessionStorage(profilePath, storage, available = () => true) {
  canStore = available;
  directory = join(profilePath, 'team-sessions');
  systemStorage = storage;
}
function recordName(origin, token) {
  return createHash('sha256').update(origin).update('\0').update(token).digest('hex');
}

// In the standalone browser build the 256-bit key lives in the browser profile,
// while only the encrypted record lives in the loopback service's directory.
function encryptLocal(text, token, name) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(token, 'hex'), iv);
  cipher.setAAD(Buffer.from(name));
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}
function decryptLocal(data, token, name) {
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(token, 'hex'), data.subarray(0, 12));
  decipher.setAAD(Buffer.from(name));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
}
async function cleanOldRecords() {
  const now = Date.now();
  if (now - lastCleanup < 86400000) return;
  lastCleanup = now;
  for (const file of await readdir(directory)) {
    if (!/^[a-f0-9]{64}$/.test(file)) continue;
    const path = join(directory, file);
    const info = await stat(path).catch(() => null);
    if (info && info.mtimeMs < now - sevenDays) await rm(path, { force: true });
  }
}
export async function remember(origin, token, { cookie, user, expiresAt }) {
  if (!canStore()) throw Error('Operating system secure storage is unavailable');
  const name = recordName(origin, token);
  const text = JSON.stringify({ name, cookie, user, expiresAt });
  const bytes = systemStorage ? await systemStorage.encryptStringAsync(text) : encryptLocal(text, token, name);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(join(directory, name), bytes, { flag: 'wx', mode: 0o600 });
  await cleanOldRecords().catch(() => {});
}
export async function recall(origin, token) {
  if (!canStore()) return null;
  const name = recordName(origin, token);
  let data;
  try { data = await readFile(join(directory, name)); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  try {
    const text = systemStorage
      ? (typeof systemStorage.decryptStringAsync === 'function'
          ? (await systemStorage.decryptStringAsync(data)).result
          : systemStorage.decryptString(data))
      : decryptLocal(data, token, name);
    const record = JSON.parse(text);
    if (record.name !== name || !record.user?.id || !record.cookie?.startsWith('togedoc_session=')) {
      await forget(origin, token).catch(() => {});
      return null;
    }
    return record;
  } catch {
    // Corrupted or non-decryptable (e.g. DPAPI key rotation) session: clear cleanly so caller re-authenticates with 401.
    await forget(origin, token).catch(() => {});
    return null;
  }
}
export function forget(origin, token) {
  return rm(join(directory, recordName(origin, token)), { force: true });
}
