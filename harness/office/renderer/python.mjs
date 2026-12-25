import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { python } from '@codemirror/lang-python';
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import { UndoManager } from 'yjs';
import { action, el, field } from './ui.mjs';

export function pythonEditor(host, file, changed, toast, context = {}, sharedDoc) {
  const panel = el('section', 'harness-python');
  const bar = el('div', 'python-actions');
  const surface = el('div', 'python-code');
  const consolePane = el('div', 'python-terminal');
  const input = field('textarea', '程序输入');
  input.placeholder = '程序输入（每行一项）';
  input.maxLength = 4096;
  const output = el('pre', 'python-output');
  output.setAttribute('aria-label', '运行结果');
  const status = el('span');
  status.setAttribute('role', 'status');
  const source = sharedDoc?.getText('source');
  const undo = source && new UndoManager(source, { trackedOrigins: new Set() });
  let refreshing = false, stop, ticket = 0;
  const view = new EditorView({
    parent: surface, doc: file.content.source,
    extensions: [
      EditorView.cspNonce.of(document.querySelector('meta[name="style-nonce"]')?.content || ''),
      EditorView.contentAttributes.of({ 'aria-label': 'Python 源代码', spellcheck: 'false' }),
      lineNumbers(), python(), bracketMatching(), syntaxHighlighting(defaultHighlightStyle),
      indentUnit.of('    '), EditorState.tabSize.of(4),
      source ? yCollab(source, null, { undoManager: undo }) : history(),
      keymap.of([indentWithTab, ...(source ? yUndoManagerKeymap : historyKeymap), ...defaultKeymap]),
      EditorView.updateListener.of(update => {
        if (update.docChanged && !refreshing) {
          file.content.source = update.state.doc.toString();
          changed();
        }
      }),
    ],
  });
  function finish(message) {
    stop = undefined;
    run.disabled = false;
    cancel.hidden = true;
    status.textContent = message;
  }
  const run = action('运行', async () => {
    const current = ++ticket;
    const program = view.state.doc.toString(), stdin = input.value;
    output.textContent = '';
    run.disabled = true;
    cancel.hidden = false;
    status.textContent = '准备运行…';
    try {
      const { runPython } = await import('/python-runtime.js');
      if (current !== ticket) return;
      stop = runPython(program, stdin, event => {
        if (event.kind === 'output') output.append(document.createTextNode(event.text));
        if (event.kind === 'started') status.textContent = '运行中';
        if (event.kind === 'done') finish('运行完成');
        if (event.kind === 'error') { output.append(document.createTextNode(event.text)); finish('运行失败'); }
      });
    } catch (error) { if (current === ticket) { output.textContent = error.message; finish('运行失败'); } }
  }, 'office-button primary');
  run.title='运行（Ctrl / ⌘ + Enter）';
  surface.addEventListener('keydown',event=>{
    if ((event.ctrlKey || event.metaKey) && event.key==='Enter' && !event.altKey && !event.shiftKey && !event.isComposing) {
      event.preventDefault();event.stopPropagation();
      if (!event.repeat) run.click();
    }
  },true);
  const cancel = action('停止', () => { ++ticket; stop?.(); finish('已停止'); });
  cancel.hidden = true;
  bar.append(run, cancel);
  if (context.draftPrompt) bar.append(action('交给 Agent', () => context.draftPrompt('请帮我修改当前 Python 脚本：')));
  bar.append(status);
  consolePane.append(input, output);
  panel.append(bar, surface, consolePane);
  host.append(panel);
  return {
    refresh() {
      if (source || file.content.source === view.state.doc.toString()) return;
      refreshing = true;
      try { view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: file.content.source } }); }
      finally { refreshing = false; }
    },
    destroy() { ++ticket; stop?.(); view.destroy(); undo?.destroy(); },
  };
}
