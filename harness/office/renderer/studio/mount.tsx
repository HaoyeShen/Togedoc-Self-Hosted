import * as Y from 'yjs';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { readModel, writeModel } from '../team-model.mjs';
import { DesktopBridge } from './DesktopBridge';
import WordEditor from './WordEditor';
import BoardEditor from './BoardEditor';

type DesktopFile = { type: 'word' | 'board'; name: string; content: any };
type Context = {
  draftPrompt?: (text: string) => void;
  editable?: boolean;
  awareness?: unknown;
};

// A local file owns a single Y.Doc for its lifetime. In a room the existing
// document is authoritative. Never replay a snapshot over a live remote edit.
function mount(host: HTMLElement, file: DesktopFile, save: () => void, toast: (msg: string) => void,
  context: Context = {}, sharedDoc?: Y.Doc) {
  const doc = sharedDoc ?? new Y.Doc();
  const editable = context.editable !== false;
  let loading = false;
  function refresh() {
    if (sharedDoc) return;
    loading = true;
    try {
      writeModel(doc, file.type, readModel(doc, file.type), file.content, { replaceWord: true });
    } finally {
      loading = false;
    }
  }
  refresh();
  function updated(_update: Uint8Array, _origin: unknown, _doc: Y.Doc, transaction: Y.Transaction) {
    if (loading || !editable || !transaction.local) return;
    file.content = readModel(doc, file.type);
    save();
  }
  const bridge = {
    get name() { return file.name; },
    desktop: context,
    notify: toast,
    openAgent: (text = '') => context.draftPrompt?.(text),
  };
  const target = document.createElement('div');
  target.className = 'studio-editor-root';
  host.append(target);
  const root = createRoot(target);
  try {
    flushSync(() => root.render(
      <DesktopBridge.Provider value={bridge}>
        {file.type === 'board'
          ? <BoardEditor doc={doc} editable={editable} />
          : <WordEditor doc={doc} editable={editable} awareness={context.awareness} />}
      </DesktopBridge.Provider>
    ));
    doc.on('update', updated);
  } catch (error) {
    root.unmount();
    target.remove();
    if (!sharedDoc) doc.destroy();
    throw error;
  }
  return {
    refresh,
    destroy() {
      doc.off('update', updated);
      root.unmount();
      target.remove();
      if (!sharedDoc) doc.destroy();
    },
  };
}

export { mount as wordEditor, mount as boardEditor };
