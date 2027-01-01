import { readModel, writeModel } from './renderer/team-model.mjs';
import './office.css';

const editorLoaders = {
  word: () => import('./renderer/word.mjs').then(m => m.wordEditor),
  sheet: () => import('./renderer/sheet.mjs').then(m => m.sheetEditor),
  slide: () => import('./renderer/slide.mjs').then(m => m.slideEditor),
  mind: () => import('./renderer/mind.mjs').then(m => m.mindEditor),
};

function deepEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  const keysA = Object.keys(a), keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) if (!Object.hasOwn(b, key) || !deepEqual(a[key], b[key])) return false;
  return true;
}

export async function mountOffice(host, doc, type, getName, notify, draftPrompt) {
  const createEditor = await editorLoaders[type]();
  const file = { type, content: readModel(doc, type) };
  let baseline = structuredClone(file.content);
  let writing = false;
  let disposed = false;
  function commit() {
    if (writing || disposed) return;
    writing = true;
    try {
      writeModel(doc, type, baseline, file.content);
      baseline = structuredClone(file.content);
    } finally {
      writing = false;
    }
  }
  async function exportOffice(copy) {
    const [{encodeFile}, {downloadFile}] = await Promise.all([import('../export/encode.ts'),import('./renderer/ui.mjs')]);
    const {bytes,mime,ext} = await encodeFile(copy);
    if (!disposed) downloadFile(bytes,mime,copy.name.replace(/[\\/:*?"<>|]/g,'_')+'.'+ext);
  }
  const editor = createEditor(host, file, commit, notify, { fileName: getName, draftPrompt, exportOffice }, doc);
  let scheduled = false;
  const lifecycle = new AbortController();
  let waitingForBlur = false;
  function changed() {
    if (writing || scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (disposed) return;
      const next = readModel(doc, type);
      if (deepEqual(next, baseline)) return;
      const refreshed = editor.refreshCells?.(next);
      const field = document.activeElement;
      if (type === 'sheet' && !refreshed && host.contains(field) && field.matches('input,textarea')) {
        if (!waitingForBlur) {
          waitingForBlur = true;
          field.addEventListener('blur', () => {
            waitingForBlur = false;
            changed();
          }, { once: true, signal: lifecycle.signal });
        }
        return;
      }
      file.content = next;
      baseline = structuredClone(next);
      if (!refreshed) editor.refresh();
    });
  }
  doc.on('update', changed);
  return () => {
    disposed = true;
    lifecycle.abort();
    doc.off('update', changed);
    editor.destroy?.();
    host.replaceChildren();
  };
}
