import { sevenDays, remember, recall, forget } from './team-session-store.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as enc from 'lib0/encoding';
import * as dec from 'lib0/decoding';

import { loadTeamOrigin, normalizeOrigin, selectOrigin, serverInfo } from './team-origin.mjs';

const challenges = new Map();
const sessions = new Map();
const updateLimit = 16 * 1024 * 1024;
const stateFrameLimit = 24 * 1024 * 1024 + 16;
const key = () => randomBytes(32).toString('hex');
const error = (status, message) => Object.assign(new Error(message), { status });
function id(value) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(value || '')) throw error(400, '标识无效');
  return value;
}
function bytes(value, max = updateLimit) {
  if (typeof value !== 'string' || value.length > 4 * Math.ceil(max / 3)) throw error(413, '同步数据过大');
  const data = Buffer.from(value, 'base64');
  if (data.length > max) throw error(413, '同步数据过大');
  return data;
}
function pack(subtype, data) {
  const packet = enc.createEncoder();
  enc.writeVarUint(packet, 0);
  enc.writeVarUint(packet, subtype);
  enc.writeVarUint8Array(packet, data);
  return enc.toUint8Array(packet);
}
async function api(path, session, body, method = body === undefined ? 'GET' : 'POST') {
  const { origin } = session;
  const response = await fetch(origin + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    headers: { Origin: origin, 'Content-Type': 'application/json', ...(session.cookie && { Cookie: session.cookie }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (response.status === 401 && session?.token) await discard(session.token);
  if (!response.ok || data === null)
    throw error(response.ok ? 502 : response.status, data?.error || '服务器请求失败（' + response.status + '）');
  return { data, response };
}

const cursorColors = ['#1f6feb','#d9384a','#1769bb','#9a34d2','#c96b10','#09579b','#c2257c','#4f46e5','#834a9e','#b45309'];
function cursorColor(id) {
  let hash = 0;
  for (const ch of String(id)) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return cursorColors[Math.abs(hash) % cursorColors.length];
}

// Only relay positions into the shared word fragment. Neither text nor a
// renderer-provided identity belongs in the presence channel.
function cursorPosition(value) {
  const uid = v => v && Number.isSafeInteger(v.client) && v.client >= 0 && Number.isSafeInteger(v.clock) && v.clock >= 0
    ? { client:v.client, clock:v.clock } : null;
  if (!value || typeof value !== 'object') return null;
  const type = uid(value.type), item = uid(value.item);
  const tname = value.tname === 'default' ? 'default' : null;
  if (!(type || tname) || (value.item && !item)) return null;
  return { type, item, tname, assoc:value.assoc === -1 ? -1 : 0 };
}
function cleanCursor(value) {
  const anchor = cursorPosition(value?.anchor), head = cursorPosition(value?.head);
  return anchor && head ? { anchor, head } : null;
}

class Room {
  constructor(session, fileId, editable) {
    this.events = new EventEmitter();
    this.doc = new Y.Doc();
    this.editable = editable;
    this.version = 0;
    this.people = new Map();
    this.clock = 0;
    this.user = { id:session.user.id, name:session.user.name, color:cursorColor(session.user.id) };
    this.quotaFull = false;
    this.last = Date.now();
    const { origin } = session;
    const url = new URL('/collab/' + fileId + '?save=1', origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    this.ws = new WebSocket(url, {
      origin,
      headers: { Cookie: session.cookie },
      maxPayload: stateFrameLimit,
      handshakeTimeout: 12000,
    });
    this.ready = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(error(504, '协作连接超时'));
        this.close();
      }, 16000);
      this.ws.once('open', () => {
        this.ws.send(pack(0, Y.encodeStateVector(this.doc)));
        this.publish(null);
      });
      this.ws.on('message', (buffer) => {
        try {
          const d = dec.createDecoder(buffer);
          const kind = dec.readVarUint(d);
          if (kind === 4) {
            this.auto = Boolean(dec.readVarUint(d));
            this.dirty = Boolean(dec.readVarUint(d));
            const ack = dec.readVarUint(d);
            if (ack === 6) this.quotaFull = true;
            else if (ack === 1 || !this.dirty) this.quotaFull = false;
            if (ack === 1 || ack === 6) this.events.emit('saved', ack);
          } else if (kind === 0) {
            const sub = dec.readVarUint(d),
              update = dec.readVarUint8Array(d);
            if (sub === 0) this.ws.send(pack(1, Y.encodeStateAsUpdate(this.doc, update)));
            else if (sub === 1 || sub === 2) {
              Y.applyUpdate(this.doc, update);
              if (sub === 1) {
                clearTimeout(timeout);
                resolve();
              }
            }
          } else if (kind === 1) {
            const states = dec.createDecoder(dec.readVarUint8Array(d)),
              count = dec.readVarUint(states);
            for (let i = 0; i < count; i++) {
              const client = dec.readVarUint(states);
              dec.readVarUint(states);
              const data = JSON.parse(dec.readVarString(states));
              const user = data?.user;
              if (user?.name) this.people.set(client, {
                user: {
                  id: String(user.id || '').slice(0,100), name:String(user.name).slice(0,64),
                  color: /^#[0-9a-f]{6}$/i.test(user.color) ? user.color : cursorColor(user.id),
                },
                cursor: cleanCursor(data.cursor),
              });
              else this.people.delete(client);
            }
          } else return;
          this.version++;
          this.events.emit('change');
        } catch {
          this.close();
        }
      });
      this.ws.on('error', () => this.ws.terminate());
      this.ws.once('close', (code) => {
        clearTimeout(timeout);
        this.failure = error(
          [4001, 4003].includes(code) ? 409 : 503,
          [4001, 4003].includes(code) ? '文档或权限已变更，请重新打开' : '协作连接已断开',
        );
        reject(this.failure);
        this.events.emit('change');
        this.events.emit('saved');
      });
    });
  }
  close() {
    this.ws.terminate();
  }
  state(vector) {
    if (this.failure) throw this.failure;
    return {
      people: [...new Set(Array.from(this.people.values(), state => state.user.name))],
      presence: [...this.people].filter(([client]) => client !== this.doc.clientID),
      update: Buffer.from(Y.encodeStateAsUpdate(this.doc, vector)).toString('base64'),
      version: this.version,
      dirty: this.dirty,
      auto: this.auto,
      quotaFull: this.quotaFull,
    };
  }
  async poll(p) {
    const vector = bytes(p.vector, 65536);
    if (!this.failure && this.version === p.version) {
      await once(this.events, 'change', { signal: AbortSignal.timeout(12000) }).catch(() => {});
    }
    return this.state(vector);
  }
  publish(cursor) {
    if (this.failure || this.ws.readyState !== WebSocket.OPEN) return {};
    const state = enc.createEncoder(), frame = enc.createEncoder();
    enc.writeVarUint(state, 1);
    enc.writeVarUint(state, this.doc.clientID);
    enc.writeVarUint(state, ++this.clock);
    enc.writeVarString(state, JSON.stringify({ user:this.user, cursor:cleanCursor(cursor) }));
    enc.writeVarUint(frame, 1);
    enc.writeVarUint8Array(frame, enc.toUint8Array(state));
    this.ws.send(enc.toUint8Array(frame));
    return {};
  }
  async write(p) {
    if (!this.editable) throw error(403, '此文档仅供查看');
    if (this.failure || this.ws.readyState !== WebSocket.OPEN) throw this.failure || error(503, '协作连接已断开');
    if (p.update) {
      const frame = pack(2, bytes(p.update));
      if (frame.byteLength >= updateLimit) throw error(413, '同步数据过大');
      this.ws.send(frame);
    }
    if (p.save) {
      const ack = once(this.events, 'saved', { signal: AbortSignal.timeout(12000) });
      this.ws.send(Buffer.from([4, 1]));
      const [result] = await ack.catch(() => {
        throw error(504, '保存尚未得到服务器确认');
      });
      if (result === 6) throw error(507, '云存储空间不足，修改尚未保存');
      if (this.failure) throw this.failure;
    }
    return {};
  }
}
// Serialize reads and removals so a simultaneous restore cannot resurrect a logout.
let storageQueue = Promise.resolve();
function inStorage(work) {
  const result = storageQueue.then(work);
  storageQueue = result.catch(() => {});
  return result;
}
function discard(token) {
  return inStorage(async () => {
    const session = sessions.get(token);
    evict(token);
    if (session) await forget(session.origin, token);
  });
}
async function findSession(token, origin) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  let session = sessions.get(token);
  if (!session) session = await inStorage(async () => {
    const live = sessions.get(token);
    if (live) return live;
    const stored = await recall(origin, token);
    if (!stored) return null;
    const restored = {...stored, origin, token, rooms:new Map(), last:Date.now()};
    sessions.set(token, restored);
    return restored;
  });
  if (session && session.origin !== origin) return null;
  if (session && session.expiresAt <= Date.now()) {
    await discard(token);
    return null;
  }
  return session;
}
function sessionExpiry(cookieLine, cookie) {
  const now = Date.now();
  const age = cookieLine.match(/;\s*Max-Age=(\d+)(?:;|$)/i);
  const bounds = [now + sevenDays];
  if (age) bounds.push(now + Number(age[1]) * 1000);
  // Use the server's expiration only to shorten the lifetime. The server still
  // authenticates the cookie on every API request, including restoration via /me.
  try {
    const claims = JSON.parse(Buffer.from(cookie.split('.')[1], 'base64url'));
    if (Number.isFinite(claims.exp)) bounds.push(claims.exp * 1000);
  } catch { /* An opaque cookie uses its HTTP lifetime. */ }
  return Math.min(...bounds);
}
function evict(token) {
  const session = sessions.get(token);
  if (!session) return;
  for (const room of session.rooms.values()) room.close();
  sessions.delete(token);
}
export function closeAllTeamSessions() {
  for (const token of [...sessions.keys()]) evict(token);
}
setInterval(() => {
  for (const [token, s] of sessions) {
    if (s.expiresAt <= Date.now()) void discard(token).catch(() => {});
    else if (Date.now() - s.last > 24 * 3600000) evict(token);
    else
      for (const [r, room] of s.rooms)
        if (Date.now() - room.last > 90000) {
          room.close();
          s.rooms.delete(r);
        }
  }
}, 30000).unref();

async function policy(origin) {
  const { data } = await api('/api/health', { origin });
  if (data?.ok !== true || data.selfHosted !== true) {
    throw error(400, '此地址未提供 Togedoc 自部署服务。');
  }
  if (data.githubLogin) {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    data.githubDesktop = { verifier, url: origin + '/api/auth/github/start?desktop=' + challenge };
  }
  return { ...data, origin };
}

async function media(challenge, kind) {
  const {origin, purpose, id, cookie} = challenge;
  const path = '/api/auth/human/' + purpose + '/' + id + '/' + kind;
  const response = await fetch(origin + path, {
    headers: { Cookie: cookie, Origin: origin }, redirect: 'error', signal: AbortSignal.timeout(12000),
  });
  const mime = kind === 'image' ? 'image/png' : 'audio/wav';
  if (!response.ok || !response.headers.get('content-type')?.startsWith(mime)) {
    throw error(400, '验证码已失效，请换一张。');
  }
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length > 2 * 1024 * 1024) throw error(413, '验证码文件过大。');
  return 'data:' + mime + ';base64,' + data.toString('base64');
}

async function issueChallenge(origin, purpose) {
  if (!['signup', 'login', 'email'].includes(purpose)) throw error(400, '无效的验证操作');
  for (const [id, item] of challenges) {
    if (item.expires < Date.now()) challenges.delete(id);
  }
  while (challenges.size >= 20) challenges.delete(challenges.keys().next().value);
  const { data, response } = await api('/api/auth/human/' + purpose, { origin });
  const cookie = response.headers.getSetCookie().find(line => line.startsWith('togedoc_human_' + purpose + '='))?.split(';')[0];
  if (!cookie || !/^[a-zA-Z0-9_-]{32}$/.test(data.id)) throw error(502, '无法获取验证码。');
  const challenge = { origin, purpose, cookie, id: data.id, expires: Date.now() + 300000 };
  const image = await media(challenge, 'image');
  challenges.set(data.id, challenge);
  return { id: data.id, image };
}

function challengeSession(origin, p, purpose) {
  if (!p.challenge) return { origin };
  const entry = challenges.get(p.challenge);
  if (!entry || entry.origin !== origin || entry.purpose !== purpose || entry.expires <= Date.now()) {
    throw error(400, '验证码已失效，请换一张。');
  }
  challenges.delete(p.challenge);
  return entry;
}

export async function teamRequest(p, token) {
  await loadTeamOrigin();
  const op = p.action;
  const { origin, locked } = serverInfo();
  if (op === 'server.info') return { origin, locked };
  if (op === 'server.connect' || op === 'server.clear') {
    if (locked || token) throw error(403, '请先退出账号，或联系组织管理员。');
    const next = op === 'server.connect' ? normalizeOrigin(p.address) : '';
    const result = next ? await policy(next) : {};
    await inStorage(async () => {
      if (serverInfo().origin !== origin) throw error(409, '服务器已切换，请刷新。');
      await selectOrigin(next);
      if (origin !== next) {
        challenges.clear();
        for (const [key, session] of sessions) if (session.origin !== next) evict(key);
      }
    });
    return { ...result, ...serverInfo() };
  }
  if (!origin) throw error(401, '请先连接组织的服务器。');
  if (p.origin && p.origin !== origin) throw error(409, '服务器已切换，请重新打开团队工作台。');
  if (op === 'policy') return { ...await policy(origin), locked };
  if (op === 'human') return issueChallenge(origin, p.purpose);
  if (op === 'human.audio') {
    const challenge = challenges.get(p.challenge);
    if (!challenge || challenge.origin !== origin) throw error(400, '请换一张验证码。');
    return { audio: await media(challenge, 'audio') };
  }
  if (['login', 'register', 'github-exchange', 'email-code'].includes(op) && p.origin !== origin) {
    throw error(409, '请重新确认当前组织的服务器地址。');
  }
  if (op === 'email-code') {
    const s = challengeSession(origin, p, 'email');
    return (await api('/api/auth/email-code', s, {
      email: p.email, inviteCode: p.inviteCode, challenge: p.challenge, answer: p.answer,
    })).data;
  }
  if (op === 'login' || op === 'register' || op === 'github-exchange') {
    const github = op === 'github-exchange';
    const auth = github ? { origin } : challengeSession(origin, p, op === 'login' ? 'login' : 'signup');
    const path = github ? '/api/auth/github/exchange' : '/api/auth/' + op;
    const { response } = await api(path, auth, github ? { code: p.code, verifier: p.verifier } : {
      email: p.email, password: p.password, name: p.name, avatar: p.avatar,
      inviteCode: p.inviteCode, emailCode: p.emailCode, challenge: p.challenge, answer: p.answer,
    });
    const cookieLine = response.headers.getSetCookie().find(value => value.startsWith('togedoc_session='));
    if (!cookieLine) throw error(502, '登录会话未建立');
    const cookie = cookieLine.split(';')[0];
    const s = { origin, cookie, expiresAt:sessionExpiry(cookieLine, cookie), rooms:new Map(), last:Date.now() };
    const profile = (await api('/api/me', s)).data;
    s.user = profile.user;
    const session = key();
    s.token = session;
    let remembered = true;
    await inStorage(async () => {
      if (serverInfo().origin !== origin) throw error(409, '服务器已切换，请重新登录。');
      try { await remember(origin, session, s); }
      catch { remembered = false; }
      sessions.set(session, s);
    });
    return { ...profile, session, remembered, origin };
  }
  const s = await findSession(token, origin);
  if (!s) throw error(401, '请登录 Togedoc 账号');
  s.last = Date.now();
  if (op === 'logout') {
    await discard(token);
    await api('/api/auth/logout', s, {}).catch(() => {});
    return {};
  }
  if (op === 'room.open') {
    const file = (await api('/api/files/' + id(p.id), s)).data;
    if (!['word', 'sheet', 'slide', 'mind', 'board', 'python'].includes(file.type) || file.engine !== 'native')
      throw error(400, '此格式无法在 Harness 中协作');
    if (s.rooms.size >= 12) throw error(429, '请先关闭其他协作文档');
    const room = new Room(s, file.id, file.permission === 'edit');
    const handle = key();
    s.rooms.set(handle, room);
    try {
      await room.ready;
      return {
        room: handle,
        editable: room.editable,
        vector: Buffer.from(Y.encodeStateVector(room.doc)).toString('base64'),
        ...room.state(),
      };
    } catch (e) {
      room.close();
      s.rooms.delete(handle);
      throw e;
    }
  }
  if (op.startsWith('room.')) {
    const room = s.rooms.get(p.room);
    if (!room) throw error(410, '协作连接已结束');
    room.last = Date.now();
    if (op === 'room.close') {
      room.close();
      s.rooms.delete(p.room);
      return {};
    }
    if (op === 'room.poll') return room.poll(p);
    if (op === 'room.send') return room.write(p);
    if (op === 'room.cursor') return room.publish(p.cursor);
  }
  if (op === 'profile-get') return (await api('/api/me/profile',s)).data;
  if (op === 'profile-save' || op === 'profile-code') {
    const path = op === 'profile-save' ? '/api/me/profile' : '/api/me/profile/email-code';
    const {data} = await api(path,s,p.fields);
    if (data.user) s.user = data.user;
    return data;
  }
  let path, body;
  switch (op) {
    case 'me':
      path = '/api/me';
      break;
    case 'team.create':
      path = '/api/teams';
      body = { name: p.name };
      break;
    case 'members':
    case 'files':
      path = '/api/teams/' + id(p.team) + '/' + op;
      break;
    case 'shared':
      path = '/api/shared';
      break;
    case 'file.create':
      if (!['word', 'sheet', 'slide', 'mind', 'board', 'python'].includes(p.type)) throw error(400, '不支持此文档类型');
      path = '/api/files';
      body = { teamId: id(p.team), name: p.name, type: p.type };
      break;
    case 'invite':
      path = '/api/links';
      body = { teamId: id(p.team), role: p.role };
      break;
    case 'join':
      path = '/api/links/' + id(p.id) + '/join';
      body = {};
      break;
    case 'comment.list':
      path = '/api/files/' + id(p.id) + '/comments';
      break;
    case 'comment.add':
      path = '/api/files/' + id(p.id) + '/comments';
      body = { body:p.body };
      break;
    case 'comment.edit':
    case 'comment.resolve':
    case 'comment.remove': {
      const route = '/api/files/' + id(p.id) + '/comments/' + id(p.comment);
      if (op === 'comment.remove') return (await api(route,s,undefined,'DELETE')).data;
      const changes = op === 'comment.edit' ? {body:p.body} : {resolved:Boolean(p.resolved)};
      return (await api(route,s,changes,'PATCH')).data;
    }
    case 'version.list':
      path = '/api/files/' + id(p.id) + '/versions';
      break;
    case 'version.add':
      path = '/api/files/' + id(p.id) + '/versions';
      body = {label:p.label};
      break;
    case 'version.read':
      path = '/api/files/' + id(p.id) + '/versions/' + id(p.version);
      break;
    case 'version.restore':
      path = '/api/files/' + id(p.id) + '/versions/' + id(p.version) + '/restore';
      body = {};
      break;
    case 'personal.list':
      path = '/api/personal/team/' + id(p.team);
      break;
    case 'personal.sync':
      path = '/api/personal/' + id(p.id);
      body = { owner: p.owner, team: p.team, kind: p.type, update: p.update, vector: p.vector };
      break;
    default:
      throw error(400, '未知的团队操作');
  }
  const { data } = await api(path, s, body);
  if (op === 'me') return { ...data, origin };
  if (['files', 'shared'].includes(op))
    return data
      .filter((f) => !f.deleted && f.engine === 'native' && ['word', 'sheet', 'slide', 'mind', 'board', 'python'].includes(f.type))
      .map(({ id, name, type, team_id, updated_at }) => ({ id, name, type, team_id, updated_at }));
  return data;
}
