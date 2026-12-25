import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function normalizeOrigin(input) {
  const invalid = () => Object.assign(new Error('请输入完整的服务器 HTTPS 地址，本机可使用 HTTP。'), { status: 400 });
  if (typeof input !== 'string' || input.length > 2048 || !/^https?:\/\/[^/\\?#@\s]+\/?$/i.test(input.trim()))
    throw invalid();
  let url;
  try { url = new URL(input.trim()); } catch { throw invalid(); }
  const local = ['127.0.0.1','localhost','[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !local) || url.port === '0') throw invalid();
  return url.origin;
}

const enforced = process.env.TOGEDOC_TEAM_ORIGIN?.trim();
let selected = '';
let configPath;
let pending;

export function loadTeamOrigin(directory = process.env.TOGEDOC_TEAM_STATE_DIR || join(homedir(), '.togedoc-harness-community')) {
  if (pending) return pending;
  configPath = join(directory, 'server.json');
  pending = (async () => {
    if (enforced) {
      selected = normalizeOrigin(enforced);
    } else {
      try {
        selected = normalizeOrigin(JSON.parse(await readFile(configPath, 'utf8')).origin);
      } catch (error) {
        if (error.code !== 'ENOENT' && error.status !== 400 && !(error instanceof SyntaxError)) throw error;
      }
    }
    return serverInfo();
  })();
  return pending;
}

export function serverInfo() {
  return { origin: selected, locked: Boolean(enforced) };
}

export async function selectOrigin(origin) {
  await loadTeamOrigin();
  if (enforced && origin !== selected) throw Object.assign(new Error('服务器由组织管理员指定。'), {status: 403});
  if (origin) origin = normalizeOrigin(origin);
  if (origin === selected) return;
  if (!origin) {
    await rm(configPath, { force: true });
  } else {
    const temp = configPath + '.' + randomUUID();
    await mkdir(dirname(configPath), {recursive: true, mode: 0o700});
    try {
      await writeFile(temp, JSON.stringify({ origin }), { mode: 0o600, flag: 'wx' });
      await rename(temp, configPath);
    } finally {
      await rm(temp, { force: true });
    }
  }
  selected = origin;
}
