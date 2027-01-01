import * as Y from "yjs";
import { uuidv4 } from "lib0/random";
import { api } from "../api";
import type { FileItem } from "../types";
import seeds from "./seeds.json";

export type Kind = keyof typeof seeds;
export type Mode = "local" | "cloud" | "collab";
export const labels = {
  local: "本地文档",
  cloud: "云端文档",
  collab: "协作文档",
};
export type Personal = FileItem & {
  mode: "local" | "cloud";
  type: Kind;
  dirty: boolean;
  cloudCopyId?: string;
  syncedAt?: string;
  vector?: string;
  revision?: number;
};
export const isPersonal = (id: string) => id.startsWith("personal-");
const key = (owner: string, id: string) => owner + "/" + id;
let database: Promise<IDBDatabase> | undefined;
function open() {
  if (!database)
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open("togedoc-personal-v1", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("metadata");
        request.result.createObjectStore("states");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        database = undefined;
        reject(request.error);
      };
    });
  return database;
}
export function to64(data: Uint8Array) {
  let binary = "";
  for (let i = 0; i < data.length; i += 16384)
    binary += String.fromCharCode(...data.subarray(i, i + 16384));
  return btoa(binary);
}
export const from64 = (s: string) =>
  Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export async function locals(owner: string) {
  const db = await open();
  return new Promise<Personal[]>((resolve, reject) => {
    const r = db
      .transaction("metadata")
      .objectStore("metadata")
      .getAll(IDBKeyRange.bound(owner + "/", owner + "/\uffff"));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
type RecordData = { file: Personal; state: Uint8Array };
type Change = (old: RecordData | undefined) => RecordData | undefined;
async function record(
  owner: string,
  id: string,
  change?: Change,
): Promise<RecordData | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      ["metadata", "states"],
      change ? "readwrite" : "readonly",
    );
    const k = key(owner, id),
      metadata = tx.objectStore("metadata"),
      states = tx.objectStore("states");
    const m = metadata.get(k),
      s = states.get(k);
    let result: RecordData | undefined, failure: unknown;
    s.onsuccess = () => {
      try {
        result = m.result && { file: m.result, state: s.result };
        if (!change) return;
        result = change(result);
        if (result) {
          metadata.put(result.file, k);
          states.put(result.state, k);
        } else {
          metadata.delete(k);
          states.delete(k);
        }
      } catch (e) {
        failure = e;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () =>
      reject(failure || tx.error || new Error("本机存储写入失败"));
    tx.onerror = () => reject(tx.error);
  });
}
const changes = new EventTarget();
const channel =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("togedoc-personal-events")
    : null;
if (channel)
  channel.onmessage = (e) =>
    changes.dispatchEvent(new CustomEvent("update", { detail: e.data }));
function announce(owner: string, id: string, source?: string) {
  const detail = { key: key(owner, id), source };
  changes.dispatchEvent(new CustomEvent("update", { detail }));
  channel?.postMessage(detail);
}
export function observe(owner: string, id: string, fn: () => void, ignoreSource?: string) {
  const target = key(owner, id);
  const listener = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    const eventKey = typeof detail === "string" ? detail : detail?.key;
    const eventSource = typeof detail === "string" ? undefined : detail?.source;
    if (eventKey === target && (!ignoreSource || eventSource !== ignoreSource)) fn();
  };
  changes.addEventListener("update", listener);
  return () => changes.removeEventListener("update", listener);
}
function summarize(file: Personal, state: Uint8Array): Personal {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    const meta = doc.getMap("file-meta");
    return {
      ...file,
      ...(file.type === "python" ? { preview: { source: doc.getText("source").toString().slice(0, 320) } } : {}),
      name: String(meta.get("name") || file.name),
      deleted: !!meta.get("deleted"),
      parent_id: (meta.get("parent") as string) || null,
    };
  } finally {
    doc.destroy();
  }
}
function base(
  owner: string,
  team: string,
  id: string,
  type: Kind,
  name: string,
  mode: Personal["mode"],
): Personal {
  const time = new Date().toISOString();
  return {
    id,
    team_id: team,
    owner_id: owner,
    name,
    type,
    mode,
    permission: "edit",
    engine: "native",
    parent_id: null,
    hasOriginal: false,
    preview: {},
    created_at: time,
    updated_at: time,
    deleted: false,
    favorite: false,
    dirty: true,
  };
}
export async function createPersonal(
  owner: string,
  team: string,
  type: Kind,
  name: string,
  mode: Personal["mode"],
  parent: string | null,
  template = false,
  initialize?: (doc: Y.Doc) => void,
) {
  const id = "personal-" + uuidv4(),
    doc = new Y.Doc();
  Y.applyUpdate(doc, from64(seeds[type][template ? "template" : "blank"]));
  if (initialize) { try { initialize(doc); } catch (error) { doc.destroy(); throw error; } }
  const meta = doc.getMap("file-meta");
  meta.set("name", name);
  meta.set("parent", parent);
  const state = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  const file = summarize(base(owner, team, id, type, name, mode), state);
  await record(owner, id, () => ({ file, state }));
  return file;
}
export async function persist(owner: string, id: string, update: Uint8Array, source?: string) {
  let updated: Personal | undefined;
  await record(owner, id, (old) => {
    if (!old) throw new Error("文件已移除");
    const state = Y.mergeUpdates([old.state, update]);
    const file = summarize(
      { ...old.file, dirty: true, updated_at: new Date().toISOString() },
      state,
    );
    updated = file;
    return { file, state };
  });
  announce(owner, id, source);
  return updated;
}
export async function changeFile(
  owner: string,
  id: string,
  values: {
    name?: string;
    deleted?: boolean;
    parent?: string | null;
    favorite?: boolean;
  },
) {
  await record(owner, id, (old) => {
    if (!old) throw new Error("请先打开此文件以建立本地副本");
    const doc = new Y.Doc();
    Y.applyUpdate(doc, old.state);
    const meta = doc.getMap("file-meta");
    for (const field of ["name", "deleted", "parent"] as const)
      if (field in values) meta.set(field, values[field]);
    const state = Y.encodeStateAsUpdate(doc);
    doc.destroy();
    const file = summarize(
      {
        ...old.file,
        favorite: values.favorite ?? old.file.favorite,
        dirty: true,
        updated_at: new Date().toISOString(),
      },
      state,
    );
    return { file, state };
  });
  announce(owner, id);
}
type Remote = {
  parent?: string | null;
  id: string;
  team: string;
  kind: Kind;
  name: string;
  updated: string;
  trashed: number;
  revision: number;
};
function descriptor(owner: string, team: string, r: Remote): Personal {
  return {
    ...base(owner, team, r.id, r.kind, r.name, "cloud"),
    parent_id: r.parent || null,
    updated_at: r.updated,
    deleted: !!r.trashed,
    dirty: false,
    revision: r.revision,
  };
}
export async function cloudList(owner: string, team: string) {
  return (await api<Remote[]>("/personal/team/" + team)).map((r) =>
    descriptor(owner, team, r),
  );
}
const inFlight = new Map<string, Promise<RecordData>>();
export function syncFile(owner: string, id: string): Promise<RecordData> {
  const k = key(owner, id);
  const active = inFlight.get(k);
  if (active) return active;
  const promise = exchange(owner, id).finally(() => inFlight.delete(k));
  inFlight.set(k, promise);
  return promise;
}
const CONFLICT_RETRY_DELAYS = [240, 560, 1100];
async function exchange(owner: string, id: string, attempt = 0): Promise<RecordData> {
  const before = await record(owner, id);
  if (before?.file.mode === "local") throw new Error("此文件仅保存在本机");
  const remote = before ? null : await api<Remote>("/personal/" + id);
  const f = before?.file || descriptor(owner, remote!.team, remote!);
  const doc = new Y.Doc();
  if (before) Y.applyUpdate(doc, before.state);
  const vector = to64(Y.encodeStateVector(doc));
  const update = f.dirty
    ? to64(Y.encodeStateAsUpdate(doc, f.vector ? from64(f.vector) : undefined))
    : "";
  doc.destroy();
  let result: any;
  try {
    result = await api("/personal/" + id, {
      method: "POST",
      body: JSON.stringify({
        owner,
        team: f.team_id,
        kind: f.type,
        update,
        vector,
      }),
      signal: AbortSignal.timeout(45000),
    });
  } catch (error) {
    const status = (error as { status?: number })?.status;
    if (status === 409 && attempt < CONFLICT_RETRY_DELAYS.length) {
      const baseDelay = CONFLICT_RETRY_DELAYS[attempt];
      const jitter = Math.round(Math.random() * 140);
      await new Promise((resolve) => setTimeout(resolve, baseDelay + jitter));
      return exchange(owner, id, attempt + 1);
    }
    throw error;
  }
  if (result.removed) {
    await record(owner, id, () => undefined);
    announce(owner, id);
    throw new RemovedReplica("云端文件已永久删除");
  }
  const remoteUpdate = from64(result.update);
  const merged = await record(owner, id, (old) => {
    if (before && !old) throw new Error("文件已移除");
    const state = old
      ? Y.mergeUpdates([old.state, remoteUpdate])
      : remoteUpdate;
    const dirty = !!(
      old && (before ? !same(old.state, before.state) : old.file.dirty)
    );
    return {
      state,
      file: summarize(
        {
          ...(old?.file || f),
          dirty,
          vector: result.vector,
          revision: result.revision,
          syncedAt: new Date().toISOString(),
        },
        state,
      ),
    };
  });
  announce(owner, id);
  return merged!;
}
function same(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
export async function readFile(owner: string, id: string) {
  return (await record(owner, id)) || (await syncFile(owner, id));
}
export async function cached(owner: string, id: string) {
  return record(owner, id);
}
export async function syncAll(owner: string) {
  const items = (await locals(owner)).filter((f) => f.mode === "cloud");
  const errors: string[] = [];
  for (const team of new Set(items.map((f) => f.team_id))) {
    try {
      const revisions = new Map(
        (await cloudList(owner, team)).map((f) => [f.id, f.revision]),
      );
      for (const f of items.filter((f) => f.team_id === team)) {
        if (!f.dirty && revisions.get(f.id) === f.revision) continue;
        try {
          await syncFile(owner, f.id);
        } catch (e) {
          errors.push((e as Error).message);
        }
      }
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  if (errors.length) throw new Error(errors[0]);
}
export async function purgeFile(owner: string, id: string) {
  const { file } = await readFile(owner, id);
  if (!file.deleted) throw new Error("请先移入回收站");
  if (file.mode === "cloud") {
    try {
      await syncFile(owner, id);
    } catch (e) {
      // Allow removing an already-trashed cloud replica even when growth is blocked by quota.
      if ((e as { status?: number }).status !== 507) throw e;
    }
    await api("/personal/" + id, {
      method: "DELETE",
      body: JSON.stringify({ owner, team: file.team_id, kind: file.type }),
    });
  }
  await record(owner, id, () => undefined);
  announce(owner, id);
}

class RemovedReplica extends Error {}
export async function uploadCopy(
  owner: string,
  id: string,
  allowNew = true,
): Promise<void> {
  const source = await record(owner, id, (old) => {
    if (!old || old.file.mode !== "local") throw new Error("请选择本地文档");
    return {
      ...old,
      file: {
        ...old.file,
        cloudCopyId: old.file.cloudCopyId || "personal-" + uuidv4(),
      },
    };
  });
  const file = source!.file,
    copyId = file.cloudCopyId!;
  await record(owner, copyId, (old) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, source!.state);
    if (old) Y.applyUpdate(doc, old.state);
    const title = file.name.slice(0, 114) + "（云端副本）";
    const meta = doc.getMap("file-meta");
    meta.set("name", title);
    meta.set("deleted", false);
    const state = Y.encodeStateAsUpdate(doc);
    doc.destroy();
    const copy =
      old?.file || base(owner, file.team_id, copyId, file.type, title, "cloud");
    return {
      file: summarize(
        { ...copy, dirty: true, updated_at: new Date().toISOString() },
        state,
      ),
      state,
    };
  });
  try {
    await syncFile(owner, copyId);
  } catch (e) {
    if (e instanceof RemovedReplica && allowNew) {
      await record(
        owner,
        id,
        (old) =>
          old && { ...old, file: { ...old.file, cloudCopyId: undefined } },
      );
      return uploadCopy(owner, id, false);
    }
    throw e;
  }
}
export async function exportBackup(owner: string, id: string) {
  const { file, state } = await readFile(owner, id);
  const blob = new Blob(
    [
      JSON.stringify({
        format: "togedoc-personal",
        version: 1,
        type: file.type,
        name: file.name,
        state: to64(state),
      }),
    ],
    { type: "application/json" },
  );
  const url = URL.createObjectURL(blob),
    link = document.createElement("a");
  link.href = url;
  link.download = file.name + ".togedoc";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export async function importBackup(
  owner: string,
  team: string,
  input: File,
  parent: string | null,
) {
  if (input.size > 23 * 1024 * 1024) throw new Error("备份文件超过 23 MB");
  const value = JSON.parse(await input.text());
  if (
    value.format !== "togedoc-personal" ||
    value.version !== 1 ||
    !Object.hasOwn(seeds, value.type) ||
    typeof value.name !== "string"
  )
    throw new Error("请选择有效的 Togedoc 本机备份");
  const doc = new Y.Doc(),
    id = "personal-" + uuidv4(),
    name = (value.name.trim() || "恢复的文档").slice(0, 120);
  try {
    Y.applyUpdate(doc, from64(value.state));
    const meta = doc.getMap("file-meta");
    meta.set("name", name);
    meta.set("parent", parent);
    meta.set("deleted", false);
    const state = Y.encodeStateAsUpdate(doc);
    const file = summarize(
      base(owner, team, id, value.type, name, "local"),
      state,
    );
    await record(owner, id, () => ({ file, state }));
    return file;
  } finally {
    doc.destroy();
  }
}
