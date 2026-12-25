// The desktop bridge uses the OS vault. A localhost browser keeps its encrypted
// record and a non-extractable CryptoKey in its own IndexedDB profile.
function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('togedoc-model-credentials', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('keys');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function record(mode, operation) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('keys', mode);
      const request = operation(tx.objectStore('keys'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
export async function readModelKey(origin) {
  if (window.harnessDesktop) return window.harnessDesktop.readModelKey(origin);
  const saved = await record('readonly', table => table.get('active'));
  if (!saved || saved.origin !== origin) return '';
  const clear = await crypto.subtle.decrypt({name:'AES-GCM', iv:saved.iv,
    additionalData:new TextEncoder().encode(origin)}, saved.key, saved.cipher);
  return new TextDecoder().decode(clear);
}
export async function saveModelKey(origin, value) {
  if (window.harnessDesktop) return window.harnessDesktop.saveModelKey(origin, value);
  if (!value) return record('readwrite', table => table.delete('active'));
  const key = await crypto.subtle.generateKey({name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:new TextEncoder().encode(origin)}, key, new TextEncoder().encode(value));
  await record('readwrite', table => table.put({origin, key, iv, cipher}, 'active'));
}
