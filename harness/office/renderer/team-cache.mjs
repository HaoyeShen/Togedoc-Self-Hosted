import { mergeUpdates } from 'yjs';
const databases = new Map();
function db(origin) {
  if (!origin) throw Error('缺少云端副本所属的服务器。');
  if (databases.has(origin)) return databases.get(origin);
  const database = new Promise((resolve, reject) => {
    const req = indexedDB.open('togedoc-community:' + origin, 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore('copies', { keyPath: ['owner', 'id'] });
      store.createIndex('owner', 'owner');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  databases.set(origin, database);
  return database;
}
export async function listCopies(owner, origin) {
  const conn = await db(origin);
  return new Promise((resolve, reject) => {
    const r = conn.transaction('copies').objectStore('copies').index('owner').getAll(owner);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export async function recordCopy(file, update, { dirty = false, ack, vector, removed = false } = {}) {
  const conn = await db(file.origin);
  return new Promise((resolve, reject) => {
    const tx = conn.transaction('copies', 'readwrite'),
      store = tx.objectStore('copies');
    const key = [file.owner, file.id],
      r = store.get(key);
    let result;
    r.onsuccess = () => {
      if (removed) {
        store.delete(key);
        return;
      }
      const prior = r.result;
      const revision = (prior?.revision || 0) + (dirty ? 1 : 0);
      result = {
        origin: file.origin,
        owner: file.owner,
        id: file.id,
        team: file.team,
        type: file.type,
        name: file.name,
        revision,
        dirty: dirty || Boolean(prior?.dirty && ack !== prior.revision),
        vector: vector || prior?.vector,
        state: prior && update ? mergeUpdates([prior.state, update]) : update || prior?.state,
      };
      if (result.state) store.put(result);
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
  });
}
