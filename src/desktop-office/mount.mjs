import { readModel, writeModel } from './renderer/team-model.mjs';
import { wordEditor } from './renderer/word.mjs';
import { sheetEditor } from './renderer/sheet.mjs';
import { slideEditor } from './renderer/slide.mjs';
import { mindEditor } from './renderer/mind.mjs';
import './office.css';

const editors = { word: wordEditor, sheet: sheetEditor, slide: slideEditor, mind: mindEditor };

export function mountOffice(host, doc, type, getName, notify, draftPrompt) {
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
  const editor = editors[type](host, file, commit, notify, { fileName: getName, draftPrompt }, doc);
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
      if (JSON.stringify(next) === JSON.stringify(baseline)) return;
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
