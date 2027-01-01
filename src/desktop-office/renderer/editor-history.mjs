import { iconAction, toolGroup } from './ui.mjs';

// Keep unchanged subtrees (particularly large image and audio payloads) shared.
// Only plain document data is recorded. Remote refresh replaces the local stack.
function snapshot(value, last) {
  if (value === null || typeof value !== 'object') return value;
  const array = Array.isArray(value);
  const keys = Object.keys(value);
  const next = array ? [] : {};
  let equal = !!last && typeof last === 'object' && Array.isArray(last) === array && keys.length === Object.keys(last).length;
  for (const key of keys) {
    const part = snapshot(value[key], last?.[key]);
    if (key === '__proto__') Object.defineProperty(next, key, { value: part, enumerable: true });
    else next[key] = part;
    if (equal && (!Object.hasOwn(last, key) || part !== last[key])) equal = false;
  }
  return equal ? last : next;
}

export function editorHistory(host, file, persist, focus, restore, writable = () => true) {
  const undo = iconAction('undo', '撤销', () => travel(-1));
  const redo = iconAction('redo', '重做', () => travel(1));
  const controller = new AbortController();
  const states = [];
  let at = 0, lastKey, lastTime = 0;
  function sync() {
    undo.disabled = !writable() || at <= 0;
    redo.disabled = !writable() || at >= states.length - 1;
  }
  function reset() {
    states.length = 0;
    states.push({ data: snapshot(file.content), focus: focus() });
    at = 0;
    lastKey = undefined;
    sync();
  }
  function save(key) {
    persist();
    const prior = states[at].data;
    if (!writable() || Boolean(prior.review?.locked) !== Boolean(file.content.review?.locked)) return reset();
    const data = snapshot(file.content, prior);
    if (data === prior) return;
    const now = Date.now();
    const grouped = typeof key === 'string' && lastKey === key && now - lastTime < 1000;
    lastKey = key;
    lastTime = now;
    states.splice(at + (grouped ? 0 : 1));
    states.push({ data, focus: focus() });
    if (states.length > 40) states.shift();
    at = states.length - 1;
    sync();
  }
  function travel(step) {
    if (!writable() || !states[at + step] || host.querySelector('dialog[open]')) return;
    at += step;
    lastKey = undefined;
    const state = states[at];
    file.content = structuredClone(state.data);
    restore(state.focus);
    persist();
    sync();
  }
  host.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey) ||
        event.target.closest('dialog,input,textarea,select,[contenteditable]')) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    travel(key === 'y' || event.shiftKey ? 1 : -1);
  }, { signal: controller.signal });
  reset();
  return { save, reset, controls: toolGroup(undo, redo), destroy: () => controller.abort() };
}
