import * as Y from 'yjs';
import { recordCopy } from './team-cache.mjs';
import { readModel, writeModel } from './team-model.mjs';

const from64 = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
function to64(bytes) {
  let str = '';
  for (let i = 0; i < bytes.length; i += 16384) str += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(str);
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const remote = Symbol('team update');

export async function syncCopy(api, file, doc) {
  const copy = await recordCopy(file);
  const merged = new Y.Doc();
  try {
    if (copy?.state) Y.applyUpdate(merged, copy.state);
    const response = await api('personal.sync', {
      owner: file.owner,
      id: file.id,
      team: file.team,
      type: file.type,
      update: copy?.dirty
        ? to64(Y.encodeStateAsUpdate(merged, copy.vector ? from64(copy.vector) : undefined))
        : '',
      vector: to64(Y.encodeStateVector(merged)),
    });
    if (response.removed) {
      await recordCopy(file, null, { removed: true });
      throw Error('云端文件已永久删除');
    }
    Y.applyUpdate(merged, from64(response.update));
    const meta = merged.getMap('file-meta');
    if (meta.get('deleted')) {
      await recordCopy(file, null, { removed: true });
      throw Error('云端文件已移入回收站');
    }
    file.name = meta.get('name') || file.name;
    const state = Y.encodeStateAsUpdate(merged);
    const saved = await recordCopy(file, state, { ack: copy?.revision, vector: response.vector });
    if (doc) Y.applyUpdate(doc, state, remote);
    return saved.dirty;
  } finally {
    merged.destroy();
  }
}

export async function openSync(api, file, { source, cached, onChange, status }) {
  const doc = new Y.Doc();
  let closed = false,
    terminal = false,
    handle,
    version,
    writable = true,
    pending = [],
    timer,
    dirty = false;
  let saves = Promise.resolve(),
    writes = Promise.resolve(),
    syncJob,
    people = [],
    dirtyServer = false,
    needsReconnect = false;
  const personal = file.mode === 'personal';
  const report = (message) => {
    if (!closed) status(message, people);
  };
  let pendingLocalWrites = 0,
    needsFullCopy = false;
  const track = (update) => {
    pendingLocalWrites++;
    writes = writes
      .catch(() => {})
      .then(async () => {
        try {
          await recordCopy(file, needsFullCopy ? Y.encodeStateAsUpdate(doc) : update, { dirty: true });
          needsFullCopy = false;
        } catch (e) {
          needsFullCopy = true;
          throw e;
        } finally {
          pendingLocalWrites--;
        }
      });
    writes.catch((e) => report(e.message));
    return writes;
  };
  function applyFrame(frame) {
    version = frame.version;
    people = frame.people || [];
    dirtyServer = frame.dirty;
    Y.applyUpdate(doc, from64(frame.update), remote);
    report(writable ? (dirty || dirtyServer ? '协作中 · 待保存' : '协作中 · 已同步') : '仅查看');
  }
  async function connect() {
    const result = await api('room.open', { id: file.id });
    if (closed) {
      await api('room.close', { room: result.room }).catch(() => {});
      return;
    }
    if (handle && !result.editable && dirty) {
      await api('room.close', { room: result.room }).catch(() => {});
      throw Object.assign(Error('编辑权限已变更，请将待保存内容另存本地'), { status: 409 });
    }
    handle = result.room;
    writable = result.editable;
    applyFrame(result);
  }
  async function send(save) {
    if (!writable || closed) return;
    if (terminal) throw Error('文档权限或版本已变更，请将修改另存为本地文件');
    if (needsReconnect) throw Error('连接中断，恢复后可再次保存');
    const batch = pending.splice(0);
    if (!batch.length && !save) return;
    try {
      await api('room.send', { room: handle, ...(batch.length && { update: to64(Y.mergeUpdates(batch)) }), save });
      if (save && !pending.length) {
        dirty = false;
        report('已保存到服务器');
      }
    } catch (e) {
      pending.unshift(...batch);
      report(e.message);
      throw e;
    }
  }
  const enqueue = (save) => (saves = saves.catch(() => {}).then(() => send(save)));
  async function poll() {
    let retry = 800;
    while (!closed && !terminal) {
      try {
        if (needsReconnect) {
          const old = handle;
          await connect();
          if (closed) break;
          needsReconnect = false;
          await api('room.close', { room: old }).catch(() => {});
          if (dirty && writable) {
            pending = [Y.encodeStateAsUpdate(doc)];
            await enqueue(false);
          }
        }
        const result = await api('room.poll', { room: handle, version, vector: to64(Y.encodeStateVector(doc)) });
        if (!closed) applyFrame(result);
        retry = 800;
      } catch (e) {
        if (closed) break;
        if ([401, 403, 404, 409].includes(e.status)) {
          terminal = true;
          report(e.message);
          break;
        }
        needsReconnect = true;
        report('连接中断，正在重连');
        await pause(retry);
        retry = Math.min(10000, retry * 2);
      }
    }
  }
  try {
    if (personal) {
      if (cached) Y.applyUpdate(doc, cached.state, remote);
      if (source) {
        writeModel(doc, file.type, null, source, { replaceWord: true });
        doc.getMap('file-meta').set('name', file.name);
        await recordCopy(file, Y.encodeStateAsUpdate(doc), { dirty: true });
      }
      try {
        await syncCopy(api, file, doc);
        report('云端已同步');
      } catch (e) {
        if (!(source || cached) || (e.status && e.status < 500) || /已永久删除|已移入回收站/.test(e.message))
          throw e;
        report('已保存本机 · 等待连接云端');
      }
    } else {
      await connect();
      if (source && writable && !doc.getMap('harness:import').get(file.id)) {
        const before = readModel(doc, file.type);
        writeModel(doc, file.type, before, source, { replaceWord: true });
        doc.getMap('harness:import').set(file.id, true);
        pending.push(Y.encodeStateAsUpdate(doc));
        dirty = true;
        await enqueue(true);
      }
    }
  } catch (e) {
    if (handle) await api('room.close', { room: handle }).catch(() => {});
    doc.destroy();
    throw e;
  }
  doc.on('update', (update, origin) => {
    if (closed) return;
    if (origin === remote) {
      onChange();
      return;
    }
    if (!writable) return;
    if (personal) {
      report('已编辑 · 等待云同步');
      track(update);
    } else {
      dirty = true;
      pending.push(update);
      report('协作中 · 待保存');
      clearTimeout(timer);
      timer = setTimeout(() => enqueue(false).catch(() => {}), 65);
    }
  });
  if (!personal) void poll();
  async function sync() {
    if (personal) {
      await writes;
      syncJob ??= syncCopy(api, file, doc).finally(() => {
        syncJob = null;
      });
      const pendingCloudEdits = await syncJob;
      report(pendingCloudEdits || pendingLocalWrites ? '已保存本机 · 等待云同步' : '云端已同步');
      return !pendingCloudEdits && !pendingLocalWrites;
    } else if (writable) {
      clearTimeout(timer);
      await enqueue(true);
      return !dirty;
    }
    return false;
  }
  return {
    doc,
    get writable() {
      return writable && !terminal;
    },
    get unsaved() {
      return dirty || Boolean(pendingLocalWrites) || needsFullCopy;
    },
    get blocked() {
      return terminal;
    },
    sync,
    async close({ discard = false } = {}) {
      if (closed) return;
      clearTimeout(timer);
      if (!discard && !personal && dirty) await sync();
      if (personal && !discard) {
        await writes;
        if (!discard) await sync().catch((e) => report(e.message));
      }
      closed = true;
      if (handle) await api('room.close', { room: handle }).catch(() => {});
      doc.destroy();
    },
  };
}
