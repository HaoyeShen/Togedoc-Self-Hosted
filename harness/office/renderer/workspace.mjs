import './studio/studio-language.ts';
import { commentButton } from './discussion.mjs';
import { editorActionBar } from './editor-actions.mjs';
import { mountStudio } from './studio/studio-motion.ts';
import { localLibrary } from './local-library.mjs';
import templates from './templates.json' with { type: 'json' };
import { contextActions } from './context-actions.mjs';
import { teamWorkspace } from './team-workspace.mjs';
import { blankContent, cleanName, formats, generationShapes } from '../model.mjs';
import { action, downloadFile, editDialog, el, field, iconAction, iconSelect, selectOptions } from './ui.mjs';
import { applyOperations, snapshot } from './agent-edits.mjs';
import { playDraft } from './live-draft.mjs';
import { rasterizeMind } from './mind-export.mjs';


const editors = {};
const editorImports = {
  word: () => import('./studio/mount.tsx').then(m => m.wordEditor),
  board: () => import('./studio/mount.tsx').then(m => m.boardEditor),
  sheet: () => import('./sheet.mjs').then(m => m.sheetEditor),
  slide: () => import('./slide.mjs').then(m => m.slideEditor),
  mind: () => import('./mind.mjs').then(m => m.mindEditor),
  python: () => import('./python.mjs').then(m => m.pythonEditor),
};
const loadingEditors = new Map();
function loadEditor(kind) {
  if (!loadingEditors.has(kind)) {
    loadingEditors.set(kind, editorImports[kind]().then(editor => (editors[kind] = editor))
      .catch(error => { loadingEditors.delete(kind); throw error; }));
  }
  return loadingEditors.get(kind);
}
const accepted = '.docx,.xlsx,.xls,.csv,.pptx,.json,.md,.txt,.xmind,.py';
const typeNames = { word: '文档', sheet: '表格', slide: '演示文稿', mind: '思维导图', board: '白板', python: 'Python' };
const templateNames = { word: '项目协作计划', sheet: '团队项目预算', slide: '团队项目提案', mind: '灵感探索地图', board: '团队白板', python: 'Python 脚本' };
const glassIconAssets = {
  word: '/assets/icon-word.jpg',
  sheet: '/assets/icon-sheet.jpg',
  slide: '/assets/icon-slide.jpg',
  mind: '/assets/icon-mind.jpg',
  board: '/assets/icon-board.jpg',
  python: '/assets/icon-python.jpg',
  folder: '/assets/icon-folder.jpg',
};

function glassFormatIcon(type, extraClass = '') {
  const wrap = el('span', `office-format file-icon-glass ${type}${extraClass ? ' ' + extraClass : ''}`);
  const src = glassIconAssets[type];
  if (src) {
    const img = el('img', 'file-icon-img');
    img.srcset = src.replace('/assets/', '/assets/optimized/').replace('.jpg', '.webp') + ' 1x';
    img.src = src;
    img.alt = '';
    img.setAttribute('aria-hidden', 'true');
    img.loading = 'lazy';
    wrap.append(img);
  }
  return wrap;
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('togedoc-harness-office', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('files', { keyPath: 'id' });
      store.createIndex('project', 'projectId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function officeRequest(route, value, headers = {}) {
  const data = route === 'import' ? value : JSON.stringify(value);
  const response = await fetch('/api/office/' + route, {
    method: 'POST', headers: { 'Content-Type': route === 'import' ? 'application/octet-stream' : 'application/json', ...headers },
    body: data,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw Object.assign(new Error(error.message || '文档操作失败（HTTP ' + response.status + '）。'), { code: error.code });
  }
  return response;
}

export function initOffice({ host, getProject, icon, toast, askModel, hasModel, openConfig, onLocationChange, onTeamDocument, draftPrompt,
  onDocumentCreated, onDocumentRenamed, onDocumentDeleted }) {
  let database;
  let currentId = null;
  let currentFile;
  let editor;
  const revisions = new Map();
  const agentUndo = new Map();
  let undoButton;
  let files = [];
  let viewRevision = 0;
  let draft;
  let saveLabel;
  let importing = false;
  let exporting = false;
  const library = el('section', 'office-library');
  const editorArea = el('section', 'office-editing');
  const wordWindows = new Map();
  const scrollWindows = new Map();
  window.harnessDesktop?.onAuxiliaryMessage?.(event => {
    if (event.action === 'closed') { wordWindows.delete(event.id); scrollWindows.delete(event.id); }
    if (event.action === 'scroll') scrollWindows.get(event.id)?.(event.ratio);
  });
  const input = el('input');
  input.type = 'file';
  input.accept = accepted;
  input.hidden = true;
  contextActions(library, () => ({
    newFile: openNewFile,
    importFile: importing ? null : () => input.click(),
  }));
  const dialog = document.getElementById('generate-office-dialog');
  const newDialog = document.getElementById('new-file-dialog');
  const generateForm = dialog.querySelector('form');
  const generateType = document.getElementById('generate-office-format');
  const generatePrompt = document.getElementById('generate-office-prompt');
  const generateStatus = document.getElementById('generate-office-status');
  const generateSubmit = document.getElementById('generate-office-submit');
  const generateClose = document.getElementById('generate-office-close');
  let generation;
  let visiblePreview;
  selectOptions(generateType, Object.entries(formats).filter(([type]) => Object.hasOwn(generationShapes, type)).map(([key, format]) => [key, format.label]), 'word');
  const teamArea = el('section','team-workspace');
  teamArea.hidden = true;
  host.append(library, editorArea, teamArea, input);
  const catalogue = localLibrary({
    host: library, getFiles: () => files, getProject, transact, open: selectEditor, create: openNewFile,
    upload: file => file ? enterTeam(file) : !importing && input.click(), download: exportDocument,
    rename: onDocumentRenamed, icon, fileIcon: glassFormatIcon, toast, createFile: newFile,
    removed: file => { agentUndo.delete(file.id); revisions.delete(file.id); onDocumentDeleted(file); },
  });
  const localFiles = async () => (await transact('readonly', store => store.index('project').getAll(getProject().id)))
    .filter(file => !file.trashedAt && Object.hasOwn(formats, file.type));
  async function saveLocal(name, bytes, mime) {
    try {
      const safeName = name.replace(/[\\/:*?"<>|]/g, '_');
      if (!window.harnessDesktop?.saveFile) { downloadFile(bytes, mime, safeName); return; }
      const result = await window.harnessDesktop.saveFile(safeName, bytes, getProject().path);
      if (result?.error) toast(result.error);
      else if (result?.saved) toast('已保存 ' + safeName);
    } catch (error) { toast(error.message || '文件导出失败。'); }
  }
  const online = teamWorkspace({root:teamArea, editors, saveLocal, exportOffice:exportDocument, loadEditor, localFiles, openLocal:openDocument, icon, toast, onTeamDocument, draftPrompt, openGenerate, back:()=>showLibrary(),
    localCopy:(type,content,name)=>newFile(type,content,name,getProject().id,'',{shouldOpen:()=>false})});
  function enterTeam(file) {
    if (online.visible) return online.overview();
    if (file) flushInput();
    const source = file ? structuredClone(file) : undefined;
    ++viewRevision;
    closeEditor();
    onLocationChange(null);
    document.getElementById('all-files').classList.remove('active');
    document.getElementById('all-files').removeAttribute('aria-current');
    document.getElementById('team-space').classList.add('active');
    document.getElementById('team-space').setAttribute('aria-current','page');
    document.getElementById('topbar-all-files')?.classList.remove('active');
    document.getElementById('topbar-all-files')?.removeAttribute('aria-current');
    document.getElementById('topbar-team-space')?.classList.add('active');
    document.getElementById('topbar-team-space')?.setAttribute('aria-current', 'page');
    library.hidden = editorArea.hidden = true;
    void online.open(source).catch(e=>toast(e.message));
  }
  document.getElementById('close-new-file').addEventListener('click', () => newDialog.close());

  async function transact(mode, callback) {
    database ??= openDatabase().catch(error => { database = null; throw error; });
    const db = await database;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('files', mode);
      const query = callback(transaction.objectStore('files'));
      transaction.oncomplete = () => resolve(query.result);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async function selectEditor(file) {
    const revision = ++viewRevision;
    try { await loadEditor(file.type); }
    catch { toast('编辑器加载失败，请重新打开文件。'); return false; }
    if (revision !== viewRevision) return false;
    closeEditor();
    currentId = file.id;
    currentFile = file;
    library.hidden = true;
    editorArea.hidden = false;
    onLocationChange(file);
    const top = el('div', 'office-document-head');
    const back = action('', () => showLibrary(), 'icon-button office-back');
    back.setAttribute('aria-label', '文档列表');
    back.title = '返回全部文件';
    icon(back, 'arrow-left');
    const title = field('input', '文件名称', file.name);
    title.maxLength = 120;
    title.classList.add('office-title');
    title.addEventListener('change', () => {
      const nextName = cleanName(title.value, file.name);
      if (nextName === file.name) { title.value = file.name; return; }
      file.name = nextName;
      title.value = file.name;
      void save(file).then(ok => { if (ok && currentId === file.id) toast('名称已更新'); });
      onDocumentRenamed(file);
    });
    title.addEventListener('keydown', event => { if (event.key === 'Enter') title.blur(); });
    const identity = el('div', 'office-identity');
    const saveStatus = el('div', 'office-save');
    saveLabel = el('span', '', '已保存');
    saveLabel.setAttribute('role', 'status');
    saveStatus.append(icon(el('span'), 'check'), saveLabel);
    identity.append(title, saveStatus);
    const ext = formats[file.type].extension.toUpperCase();
    const exportButton = iconAction('download', '导出 ' + ext, () => exportDocument(file), 'export-action');
    exportButton.append(el('span', 'document-action-label', '导出'));
    const saveNow = action('保存', async () => {
      if (saveNow.disabled) return;
      flushInput();
      saveNow.disabled = true;
      if (await save(file)) toast('已保存到本机');
      saveNow.disabled = false;
    }, 'office-button primary save-now');
    saveNow.setAttribute('aria-label', '保存到本机');
    saveNow.title = '保存到本机（⌘S）';
    const tools = el('div', 'office-document-actions');
    undoButton = iconAction('undo-agent', '撤销 Agent 修改', () => undoAgentEdit(file));
    const upload = iconAction('cloud-upload', '上传到云端或团队', () => enterTeam(file), 'cloud-upload');
    upload.append(el('span', 'document-action-label', '上传'));
    tools.append(undoButton, saveNow, commentButton(editorArea,file,{save}), iconAction('history', '文档版本', () => showVersions(file)), exportButton, upload);
    updateUndo();
    if (file.type === 'word') {
      tools.append(iconAction('markdown', '导出 Markdown (.md)', async () => {
        const { wordJsonToMarkdown } = await import('./studio/markdown.ts');
        await context.saveLocal(file.name.replace(/\.(?:md|docx)$/i, '') + '.md',
          new TextEncoder().encode(wordJsonToMarkdown(file.content)).buffer, 'text/markdown;charset=utf-8');
      }));
    }
    if (file.type === 'mind') {
      const variants = iconSelect('vector', '其他导图导出格式', [
        ['', '选择导出格式'], ['svg', 'SVG 矢量图'], ['png', 'PNG 图片'], ['pdf', 'PDF 文档'], ['xmind', 'XMind 导图'],
      ], '');
      variants.input.addEventListener('change', () => {
        const variant = variants.input.value;
        variants.input.value = '';
        if (variant) void exportDocument(file, variant);
      });
      tools.append(variants.control);
    }
    top.append(back, el('span', 'office-head-divider'),
      glassFormatIcon(file.type), identity, tools);
    const contents = el('div', 'office-editor-body');
    const slot = document.getElementById('editor-header-slot');
    slot.replaceChildren(top);
    slot.hidden = false;
    editorArea.replaceChildren(editorActionBar(contents, file.type, true, openGenerate));
    if (file.notice) {
      const notice = el('div', 'office-notice');
      const message = el('span', '', file.notice);
      const dismiss = action('知道了', () => {
        delete file.notice;
        notice.remove();
        save(file);
      }, 'office-inline-button');
      notice.append(message, dismiss);
      editorArea.append(notice);
    }
    editorArea.append(contents);
    const context = {
      draftPrompt,
      exportAs: variant => exportDocument(file, variant),
      exportOffice: exportDocument,
      async importFile(input) {
        const response = await officeRequest('import', input, { 'X-File-Name': encodeURIComponent(input.name) });
        const imported = await response.json();
        if (imported.type !== file.type) throw Error('请选择相同类型的文档。');
        return imported;
      },
      makeCopy: (content, name) => newFile(file.type, content, name, file.projectId),
      fileName: () => file.name,
      pageSettings: () => file.content.pageSettings,
      async openWordWindow(onScroll) {
        if (!window.harnessDesktop?.openAuxiliary) return null;
        const id = await window.harnessDesktop.openAuxiliary({ kind: 'word', name: file.name, state: { name: file.name, content: file.content } });
        if (id != null) { wordWindows.set(id, file.id); scrollWindows.set(id, onScroll); }
        return id;
      },
      updateWordScroll(ratio) {
        for (const [id, fileId] of wordWindows) if (fileId === file.id) window.harnessDesktop.updateAuxiliary(id, { ratio });
      },
      encrypt: () => exportEncrypted(file),
      saveLocal,
    };
    editor = editors[file.type](contents, file, () => save(file), toast, context);
    contents.addEventListener('keydown', event => {
      if (event.key.toLowerCase() === 's' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        save(file);
      }
    });
  }

  function showVersions(file) {
    flushInput();
    const versions = file.versions ?? [];
    const name = field('input', '版本名称');
    name.placeholder = '例如 初稿或评审前';
    name.maxLength = 70;
    const { dialog, form, status } = editDialog(editorArea, '文档版本', [['版本名称', name]], () => {
      const label = name.value.trim();
      if (!label) return '请填写版本名称。';
      if (versions.length >= 12) return '已保存 12 个版本，请先删除一个版本。';
      (file.versions ??= []).unshift({ id: crypto.randomUUID(), name: label, created: Date.now(), content: structuredClone(file.content) });
      void save(file);
      toast('已保存版本「' + label + '」。');
    }, '保存当前版本');
    const list = el('div', 'office-versions');
    const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
    function render() {
      list.replaceChildren(...versions.map(version => {
        const row = el('div', 'office-version-row');
        const title = el('div');
        title.append(el('strong', '', version.name), el('time', 'office-muted', date.format(version.created)));
        const restore = iconAction('undo', '恢复版本 ' + version.name, () => {
          if (versions.length >= 12) {
            status.textContent = '请先删除一个版本，为恢复前的备份留出位置。';
            return;
          }
          const confirmed = action('确认恢复', () => {
            file.versions.unshift({ id: crypto.randomUUID(), name: '恢复前备份', created: Date.now(), content: structuredClone(file.content) });
            file.content = structuredClone(version.content);
            editor.refresh();
            void save(file);
            dialog.close();
            toast('已恢复版本「' + version.name + '」。');
          });
          status.replaceChildren('恢复后会保留当前内容的备份。', confirmed);
        });
        const remove = iconAction('remove', '删除版本 ' + version.name, () => {
          const confirmed = action('确认删除', () => {
            const index = versions.indexOf(version);
            if (index < 0) return;
            versions.splice(index, 1);
            void save(file);
            status.replaceChildren();
            render();
          });
          status.replaceChildren('删除后将无法恢复该版本。', confirmed);
        });
        row.append(title, restore, remove);
        return row;
      }));
    }
    render();
    form.insertBefore(list, status);
  }

  function flushInput() {
    if (document.activeElement instanceof HTMLElement && editorArea.contains(document.activeElement)) document.activeElement.blur();
  }

  function closeEditor() {
    visiblePreview?.hide();
    if (editor) flushInput();
    editor?.destroy?.();
    editor = null;
    currentFile = null;
    saveLabel = null;
    undoButton = null;
    currentId = null;
    const slot = document.getElementById('editor-header-slot');
    slot.hidden = true;
    slot.replaceChildren();
    editorArea.replaceChildren();
  }

  async function save(file) {
    file.updated = Date.now();
    const revision = (revisions.get(file.id) || 0) + 1;
    revisions.set(file.id, revision);
    if ((agentUndo.get(file.id)?.revision ?? revision) < revision) agentUndo.delete(file.id);
    if (currentId === file.id) updateUndo();
    if (currentId === file.id && saveLabel) saveLabel.textContent = '保存中…';
    try {
      await transact('readwrite', store => store.put(file));
      for (const [id, fileId] of wordWindows) if (fileId === file.id) window.harnessDesktop.updateAuxiliary(id,
        { name: file.name, content: file.content });
      if (currentId === file.id && revision === revisions.get(file.id) && saveLabel) saveLabel.textContent = '已保存';
      return true;
    } catch {
      if (currentId === file.id && saveLabel) saveLabel.textContent = '保存失败';
      toast('文档无法保存。可导出当前内容。');
      return false;
    }
  }

  function updateUndo() {
    if (undoButton) {
      const record = agentUndo.get(currentId);
      undoButton.hidden = !record || record.revision !== revisions.get(currentId);
    }
  }

  function undoAgentEdit(file) {
    const record = agentUndo.get(file.id);
    if (!record || record.revision !== revisions.get(file.id)) return;
    file.content = record.before;
    agentUndo.delete(file.id);
    editor.refresh();
    void save(file);
    toast('已撤销本轮 Agent 修改。');
  }

  function beginAgentEdit(fileId) {
    if (online.visible) return online.beginAgentEdit(fileId);
    if (!currentFile || currentFile.type === 'board' || currentFile.id !== fileId) return null;
    flushInput();
    return { id: fileId, type: currentFile.type, name: currentFile.name,
      visit: viewRevision, revision: revisions.get(fileId) ?? 0, snapshot: snapshot(currentFile) };
  }

  function beginPreview({ mode, type, target, signal, projectId, onStop, waiting = false }) {
    const openedWith = currentId;
    let dismissed = false;
    let surface;
    let viewport;
    let documentLabel;
    let caret;
    let temporaryFile;
    let previewEditor;
    let playback;
    const session = { hide };

    function active() {
      return !dismissed && !signal.aborted && currentId === openedWith && getProject().id === projectId &&
        (!target || (target.online ? online.previewFile(target) :
          currentId === target.id && viewRevision === target.visit && (revisions.get(target.id) ?? 0) === target.revision));
    }

    function hide() {
      if (dismissed) return;
      dismissed = true;
      playback?.stop();
      previewEditor?.destroy?.();
      surface?.remove();
      if (visiblePreview === session) {
        visiblePreview = null;
        editorArea.inert = false;
        library.inert = false;
      }
    }

    function mount() {
      visiblePreview?.hide();
      visiblePreview = session;
      surface = el('section', 'office-live-draft');
      const bar = el('header', 'office-live-bar');
      const indicator = el('span', 'office-live-dot');
      const status = el('span', '', 'Agent 正在输入');
      status.setAttribute('role', 'status');
      documentLabel = el('strong', 'office-live-name', type ? formats[type].label : '文档草稿');
      bar.append(indicator, status, documentLabel);
      if (mode !== 'generate') bar.append(iconAction('eye-off', '隐藏实时预览', hide));
      bar.append(iconAction('stop', '停止文档生成或编辑', onStop));
      viewport = el('div', 'office-live-viewport');
      viewport.inert = true;
      surface.append(bar, viewport);
      host.append(surface);
      editorArea.inert = true;
      library.inert = true;
    }

    let requestedFrame;
    function paint(frame) {
      if (!active()) return hide();
      requestedFrame = frame;
      if (!editors[frame.type]) {
        loadEditor(frame.type).then(() => { if (requestedFrame === frame && active()) paint(frame); }).catch(hide);
        return;
      }
      if (!surface) mount();
      try {
        if (frame.type !== temporaryFile?.type) {
          previewEditor?.destroy?.();
          viewport.replaceChildren();
          temporaryFile = { type: frame.type, content: frame.content, name: frame.name };
          previewEditor = editors[frame.type](viewport, temporaryFile, () => {}, () => {});
          caret = el('span', 'agent-typing-position');
          caret.hidden = true;
          viewport.append(caret);
        } else temporaryFile.content = frame.content;
        documentLabel.textContent = frame.name || formats[frame.type].label;
        previewEditor.refresh(frame.focus);
        const block = viewport.querySelector('.tiptap')?.children[frame.focus?.block];
        caret.hidden = true;
        if (block) {
          const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
          let end;
          for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.length) end = node;
          if (!end) return;
          const range = document.createRange();
          range.setStart(end, end.length - 1);
          range.setEnd(end, end.length);
          const line = range.getBoundingClientRect();
          const section = viewport.getBoundingClientRect();
          caret.style.left = Math.max(1, Math.min(section.width - 3, line.right - section.left + 2)) + 'px';
          caret.style.top = Math.max(0, line.top - section.top + 1) + 'px';
          caret.style.height = Math.max(9, Math.min(28, line.height - 1)) + 'px';
          caret.hidden = false;
        }
      } catch { hide(); }
    }

    if (waiting && active()) {
      mount();
      viewport.append(el('p', 'office-live-wait', '等待模型输出…'));
    }
    playback = playDraft({ mode, frame: () => ({ file: target?.online ? online.previewFile(target) : target && currentFile, type }), paint, signal });
    signal.addEventListener('abort', hide, { once: true });
    return {
      feed(value) { if (active()) playback.feed(value); },
      settle: playback.settle,
      close() {
        signal.removeEventListener('abort', hide);
        playback.stop();
        hide();
      },
    };
  }

  async function applyAgentEdit(target, operations, runId) {
    if (target.online) return online.applyAgentEdit(target, operations);
    if (!currentFile || target.id !== currentId || viewRevision !== target.visit) throw new Error('目标文档已关闭或已切换。重新打开目标文档后再发送。');
    // Inputs such as spreadsheet cells commit their value when they lose focus.
    flushInput();
    const revision = revisions.get(target.id) ?? 0;
    if (revision !== target.revision) throw new Error('文档在本轮期间已手动修改。请根据新内容重新发送编辑要求。');
    const file = currentFile;
    const result = applyOperations(file, operations);
    const previous = agentUndo.get(file.id);
    const before = file.content;
    file.content = result.content;
    try { editor.refresh(result.focus); } catch (error) {
      file.content = before;
      editor.refresh();
      throw error;
    }
    agentUndo.set(file.id, { runId, revision: revision + 1,
      before: previous?.runId === runId && previous.revision === revision ? previous.before : before });
    const saved = await save(file);
    return { changes: result.changes, revision: revision + 1, saved, name: file.name, snapshot: snapshot(file) };
  }

  async function newFile(type, content = blankContent(type), name = '未命名' + formats[type].label,
    projectId = getProject().id, notice = '', options = {}) {
    const folderId = options.folderId ?? (projectId === getProject().id ? catalogue.folderId : '');
    const file = { id: crypto.randomUUID(), projectId, folderId, name, type, content, updated: Date.now(), ...(notice ? { notice } : {}) };
    const saved = await save(file);
    if (!saved) throw new Error('新文件未能保存。');
    onDocumentCreated(file, options.prompt);
    if (getProject().id === projectId && (options.shouldOpen?.() ?? true)) {
      if (!files.some(item => item.id === file.id)) files.unshift(file);
      if (online.visible) await online.hide();
      await selectEditor(file);
    }
    return file;
  }

  async function createFromAgent(input, { projectId, prompt, shouldOpen, signal }) {
    if (!input || !Object.hasOwn(formats, input.type) || !input.document || typeof input.document !== 'object') {
      throw new Error('请提供支持的文件类型及完整文档内容。');
    }
    const response = await officeRequest('generate', { type: input.type, output: JSON.stringify(input.document) });
    const file = await response.json();
    if (signal.aborted) throw signal.reason;
    return newFile(input.type, file.content, file.name, projectId, '', { prompt, shouldOpen });
  }

  async function openDocument(id) {
    if (currentFile?.id === id) return true;
    const projectId = getProject().id;
    const item = await transact('readonly', store => store.get(id));
    if (!item || item.trashedAt || !Object.hasOwn(formats, item.type) || item.projectId !== projectId || getProject().id !== projectId) return false;
    if (online.visible) await online.hide();
    return (await selectEditor(item)) !== false;
  }

  function browseTemplates() {
    const popup = el('dialog', 'studio-templates');
    popup.setAttribute('aria-label','文件模板');
    const bar = el('header','template-header');
    bar.append(el('h2','','文件模板'), iconAction('close','关闭',() => popup.close()));
    const cards = el('div','template-grid');
    for (const [type, name] of Object.entries(templateNames)) {
      const card = action('', () => {
        popup.close();
        const input = field('input','文件名称',name);
        input.required = true;
        input.maxLength = 120;
        editDialog(host, '新建' + typeNames[type], [['文件名称', input]], () => {
          const title = cleanName(input.value, '');
          if (!title) return '请输入文件名称。';
          void newFile(type, structuredClone(templates[type]), title).catch(e => toast(e.message));
        }, '创建' + typeNames[type]);
        input.select();
      }, 'template-item ' + type);
      card.append(glassFormatIcon(type), el('strong','',name), el('small','',typeNames[type] + '模板'));
      cards.append(card);
    }
    popup.append(bar, cards);
    host.append(popup);
    popup.addEventListener('close', () => popup.remove(), { once: true });
    popup.showModal();
  }

  function typeCard(type, format, select) {
    const card = action('', select, 'office-create-card ' + type);
    const text = el('div', 'office-card-text');
    text.append(el('strong', '', format.label));
    if (format.summary) text.append(el('small', '', format.summary));
    card.append(glassFormatIcon(type), text,
      icon(el('span', 'office-create-plus'), 'plus'));
    return card;
  }

  function openNewFile() {
    if (newDialog.open) return;
    const choices = Object.entries(formats).map(([type, format]) => typeCard(type, format, () => {
      newDialog.close();
      newFile(type).catch(error => toast(error.message));
    }));
    document.getElementById('new-file-options').replaceChildren(...choices);
    newDialog.showModal();
  }

  let releaseStudio;
  function renderLibrary() {
    releaseStudio?.();
    const header = el('header', 'office-library-header workspace-hero');
    const bg = el('img', 'workspace-hero-bg');
    bg.srcset = '/assets/optimized/workspace-hero.webp 1x';
    bg.src = '/assets/workspace-hero.jpg';
    bg.alt = '';
    bg.setAttribute('aria-hidden', 'true');
    const veil = el('div', 'workspace-hero-veil');
    const heading = el('div', 'office-greeting workspace-hero-content');
    const project = getProject();
    const title = el('h1', '', project.name || '本地工作区');
    if (project.id) title.dataset.i18nSkip = '';
    title.title = title.textContent;
    heading.append(title, el('p', '', '文档、表格、演示、导图、白板与 Python，离线也能创作。'));
    const toolbar = el('div', 'office-library-actions workspace-hero-actions');
    const quickWord = action('立即创作文档', () => newFile('word').catch(error => toast(error.message)), 'office-button primary');
    quickWord.prepend(icon(el('span'), 'plus'));
    const generate = action('AI 生成文件', openGenerate, 'office-button');
    generate.prepend(icon(el('span'), 'harness'));
    toolbar.append(quickWord, generate);
    heading.append(toolbar);
    const scene = el('div','studio-scene');
    scene.setAttribute('aria-hidden','true');
    header.append(bg, scene, veil, heading);

    const create = el('section', 'office-create create-section');
    const createHead = el('div', 'section-title');
    const templateLink = action('浏览模板', browseTemplates, 'template-link');
    templateLink.append(icon(el('span'), 'arrow-right'));
    const actions = el('div', 'create-links');
    actions.append(iconAction('generate-file', 'Agent 生成文件', openGenerate), templateLink);
    createHead.append(el('h2', '', '新建文件'), actions);
    const cards = el('div', 'office-create-grid create-cards');
    for (const [type, format] of Object.entries(formats)) {
      const label = '新建' + typeNames[type];
      const card = typeCard(type, { label }, () => newFile(type).catch(error => toast(error.message)));
      card.setAttribute('aria-label', label);
      card.title = format.summary;
      cards.append(card);
    }
    create.append(createHead, cards);
    const files = el('section', 'office-file-section');
    library.replaceChildren(header, create, files);
    releaseStudio = mountStudio(scene);
    catalogue.mount(files);
  }

  async function showLibrary({ reset = false } = {}) {
    if (online.visible) { try { await online.hide(); } catch(e) { toast(e.message); return; } }
    closeEditor();
    if (reset) {
      document.getElementById('file-search').value = '';
      catalogue.reset();
    }
    const revision = ++viewRevision;
    editorArea.hidden = true;
    library.hidden = false;
    onLocationChange(null);
    files = [];
    renderLibrary();
    const project = getProject();
    try {
      const found = await transact('readonly', store => store.index('project').getAll(project.id));
      if (currentId || revision !== viewRevision) return;
      files = found.sort((left, right) => right.updated - left.updated);
      catalogue.refresh();
    } catch {
      if (revision === viewRevision) toast('无法读取本地文档。');
    }
  }

  input.addEventListener('change', () => {
    const file = input.files[0];
    input.value = '';
    void importDocument(file);
  });
  library.addEventListener('dragover', event => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    library.classList.add('accept-drop');
  });
  library.addEventListener('dragleave', event => {
    if (!library.contains(event.relatedTarget)) library.classList.remove('accept-drop');
  });
  library.addEventListener('drop', event => {
    event.preventDefault();
    library.classList.remove('accept-drop');
    const files = event.dataTransfer?.files;
    if (files?.length !== 1) return toast('请每次拖入一个文件。');
    void importDocument(files[0]);
  });
  async function importDocument(file) {
    if (!file || importing) return;
    if (file.size > 20 * 1024 * 1024) {
      toast('请选择 20 MB 以下的文件。');
      return;
    }
    const projectId = getProject().id;
    importing = true;
    toast('正在导入…');
    async function load(password) {
      const response = await officeRequest('import', file, { 'X-File-Name': encodeURIComponent(file.name),
        ...(password ? { 'X-Office-Password': encodeURIComponent(password) } : {}) });
      const imported = await response.json();
      await newFile(imported.type, imported.content, cleanName(file.name.replace(/\.[^.]+$/, '')), projectId, imported.notice);
    }
    try {
      await load();
    } catch (error) {
      if (error.code !== 'office-password') toast(error.message);
      else {
        const password = field('input', '文档打开密码');
        Object.assign(password, { type: 'password', required: true, maxLength: 255, autocomplete: 'off' });
        const { status, dialog } = editDialog(host, '打开加密文档', [['打开密码', password]], () => {
          if (importing) return '正在打开该文档。';
          const key = password.value;
          password.value = '';
          importing = true;
          void load(key).then(() => dialog.close(), failure => { status.textContent = failure.message; })
            .finally(() => { importing = false; });
          return '正在解密…';
        }, '打开文档');
      }
    } finally {
      importing = false;
    }
  }

  function exportEncrypted(file) {
    const key = field('input', '导出密码'), repeated = field('input', '重复导出密码');
    for (const input of [key, repeated]) Object.assign(input, { type: 'password', required: true, maxLength: 255, autocomplete: 'new-password' });
    const { status } = editDialog(editorArea, '导出加密文档', [['打开密码', key], ['重复输入', repeated]], () => {
      if (key.value !== repeated.value) return '两次输入的密码不一致。';
      const password = key.value;
      key.value = repeated.value = '';
      void exportDocument(file, undefined, password);
    }, '导出');
    status.textContent = '密码用于保护导出的 Office 文件，请自行妥善保存。';
  }

  async function exportDocument(file, variant, password) {
    if (exporting) return;
    if (document.activeElement instanceof HTMLElement && editorArea.contains(document.activeElement)) document.activeElement.blur();
    exporting = true;
    const folder = getProject().path;
    try {
      const { name: title, type, content } = file;
      const raster = type === 'mind' && (variant === 'png' || variant === 'pdf');
      const response = await officeRequest('export', { file: { name: title, type, content }, variant: raster ? 'svg' : variant, password });
      const output = raster ? await rasterizeMind(await response.text(), variant) : await response.blob();
      const bytes = await output.arrayBuffer();
      const extension = variant || formats[file.type].extension;
      const base = type === 'python' ? file.name.replace(/\.py$/i, '') || 'script' : file.name;
      const name = base.replace(/[\\/:*?"<>|]/g, '_') + '.' + extension;
      if (window.harnessDesktop?.saveFile) {
        const result = await window.harnessDesktop.saveFile(name, bytes, folder);
        if (result?.error) throw new Error(result.error);
        if (result?.saved) toast('已导出 ' + name);
      } else {
        downloadFile(bytes, output.type, name);
        toast('已导出 ' + name);
      }
    } catch (error) {
      toast(error.message || '文件导出失败。');
    } finally {
      exporting = false;
    }
  }

  function openGenerate() {
    if (!hasModel()) {
      toast('请先配置可用的模型。');
      openConfig();
      return;
    }
    generateStatus.hidden = true;
    if (draft) {
      generateType.value = draft.type;
      generatePrompt.value = draft.prompt;
    }
    dialog.showModal();
    generatePrompt.focus();
  }

  generateClose.addEventListener('click', () => {
    if (generation) generation.abort();
    else dialog.close();
  });
  dialog.addEventListener('cancel', event => {
    if (generation) {
      event.preventDefault();
      generation.abort();
    }
  });
  generateForm.addEventListener('submit', async event => {
    event.preventDefault();
    const prompt = generatePrompt.value.trim();
    const type = generateType.value;
    if (!prompt || generation) return;
    if (!hasModel()) {
      dialog.close();
      openConfig();
      return;
    }
    draft = { type, prompt };
    const projectId = getProject().id;
    const originalDocument = currentId;
    const originalView = viewRevision;
    const controller = new AbortController();
    generation = controller;
    generateSubmit.disabled = generateType.disabled = generatePrompt.disabled = true;
    const preview = beginPreview({ mode: 'generate', type, signal: controller.signal, projectId,
      onStop: () => controller.abort(), waiting: true });
    dialog.close();
    try {
      const instruction = '根据要求生成一份可直接编辑的' + formats[type].label +
        '。仅返回一个合法 JSON 对象，结构如下，不要添加解释、代码围栏或额外键。完整撰写资料，' +
        '换行用 JSON 转义。\n' + generationShapes[type] + '\n\n用户要求\n' + prompt;
      const output = await askModel(instruction, {
        signal: controller.signal,
        onText: (_count, text) => preview.feed(text),
      });
      await preview.settle();
      if (controller.signal.aborted) return;
      const response = await officeRequest('generate', { type, output });
      const result = await response.json();
      if (controller.signal.aborted) return;
      draft = null;
      generatePrompt.value = '';
      preview.close();
      await newFile(type, result.content, result.name, projectId, '', {
        prompt, shouldOpen: () => currentId === originalDocument && viewRevision === originalView,
      });
    } catch (error) {
      generateStatus.textContent = controller.signal.aborted ? '已停止生成。' : error.message;
      generateStatus.hidden = false;
      if (getProject().id === projectId && !document.querySelector('dialog[open]')) dialog.showModal();
      else toast(generateStatus.textContent);
    } finally {
      if (controller.signal.aborted) toast('已停止文档生成。');
      preview.close();
      generation = null;
      generateSubmit.disabled = generateType.disabled = generatePrompt.disabled = false;
    }
  });

  return {
    showLibrary,
    openNewFile,
    openTeam:()=>enterTeam(),
    openDocument,
    generationShapes,
    beginAgentEdit,
    beginPreview,
    applyAgentEdit,
    createFromAgent,
    search(value) {
      if (online.visible) { online.search(value); return; }
      catalogue.search(value);
      if (currentId) void showLibrary();
    },
    async showCollection(scope) {
      await showLibrary({ reset: true });
      if (!currentId && !online.visible) catalogue.show(scope);
    },
    browseTemplates,
    switchProject() { showLibrary({ reset: true }); },
  };
}
