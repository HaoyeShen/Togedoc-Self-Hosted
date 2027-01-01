'use strict';

import { readModelKey, saveModelKey } from './model-key.mjs';
import { apiUrl } from './api-url.mjs';
import { asksToCreate, requestsDocumentEdit, runDocumentAgent } from './document-agent.mjs';
import { createTool, editTool } from './agent-contract.mjs';

const icons = {
  harness: '<path d="M12 4.3 14.5 9.5 19.7 12 14.5 14.5 12 19.7 9.5 14.5 4.3 12 9.5 9.5 12 4.3Z"/><path d="m5 5 1.7 1.7M17.3 6.7 19 5m0 14-1.7-1.7M6.7 17.3 5 19"/>',
  star: '<path d="m12 2 3.1 6.5 7 .9-5.1 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5.1-5 7-.9z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M4.93 4.93l2.12 2.12m9.9 9.9 2.12 2.12M2 12h3m14 0h3M4.93 19.07l2.12-2.12m9.9-9.9 2.12-2.12"/><circle cx="12" cy="12" r="7"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'chevron-up': '<path d="m6 15 6-6 6 6"/>',
  'panel-right': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  'panel-left': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  pen: '<path d="m13.5 6.5 4 4M4 20l4.5-1 11-11a2.83 2.83 0 0 0-4-4l-11 11L4 20Z"/>',
  bulb: '<path d="M9 18h6m-5 4h4m-5-7v-1a6 6 0 1 1 6 0v1"/>',
  'arrow-up-right': '<path d="M7 17 17 7M7 7h10v10"/>',
  'arrow-up': '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  'arrow-right': '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  box: '<path d="M12 3 3.5 7.5v9L12 21l8.5-4.5v-9L12 3Zm0 9v9m8.5-13.5L12 12 3.5 7.5"/>',
  sliders: '<path d="M4 7h4m4 0h8M4 17h8m4 0h4"/><circle cx="10" cy="7" r="2"/><circle cx="14" cy="17" r="2"/>',
  activity: '<path d="M2 12h5l3-7 4 14 3-7h5"/>',
  plug: '<path d="M9 3v5m6-5v5M7 8h10v3a5 5 0 1 1-10 0V8Zm5 8v5"/>',
  reset: '<path d="M3 12a9 9 0 1 1 2.64 6.36M3 5v7h7"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  eye: '<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.7"/>',
  'eye-off': '<path d="m3 3 18 18M9.9 6.3A12 12 0 0 1 12 6c6.4 0 10 6 10 6a14 14 0 0 1-3 3.4M6.1 7.7A15 15 0 0 0 2 12s3.6 6 10 6c1.1 0 2.2-.2 3.1-.5"/>',
  chat: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l1.7-3.4A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8 11.5h8"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3m3 0-.8 13H6.8L6 7m4 3v7m4-7v7"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M2.5 20v-1a5 5 0 0 1 5-5H11a5 5 0 0 1 5 5v1m-.5-14a3 3 0 0 1 0 5.8M18 14a5 5 0 0 1 3.5 4.8V20"/>',
  user: '<circle cx="12" cy="8" r="3.3"/><path d="M5 20v-1.5A4.5 4.5 0 0 1 9.5 14h5a4.5 4.5 0 0 1 4.5 4.5V20"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="1" fill="currentColor" stroke="none"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  'folder-plus': '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Zm6 6h6m-3-3v6"/>',
  'file-text': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8m-8 4h8"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 14h18M9 9v11m6-11v11"/>',
  presentation: '<path d="M3 4h18M5 4v12h14V4m-7 12v5m-4 0h8m-7-9 2-2 2 1 2-3"/>',
  code: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-14-2 18"/>',
  mind: '<rect x="2" y="9" width="7" height="6" rx="1.2"/><rect x="15" y="3" width="7" height="5" rx="1"/><rect x="15" y="16" width="7" height="5" rx="1"/><path d="M9 12h3m0-6v12m0-12h3m-3 12h3"/>',
  'arrow-left': '<path d="M19 12H5m6 6-6-6 6-6"/>',
  upload: '<path d="M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
};

const providers = {
  openai: { label: 'OpenAI 兼容', url: 'https://api.openai.com/v1', suffix: '/chat/completions' },
  anthropic: { label: 'Anthropic', url: 'https://api.anthropic.com/v1', suffix: '/messages' },
  custom: { label: '自定义 JSON', url: '', suffix: '' },
};
const starters = {
  code: '请审查下面这段代码，按严重程度指出问题，说明原因并给出可行的修改建议。\n\n[粘贴代码]',
  write: '请润色这段文字，使表达更清晰简洁，并保持原意。\n\n[粘贴原文]',
  learn: '请用一个生活中的例子解释「过拟合」，然后给出一个简短的判断方法。',
};
const defaultConfig = {
  provider: 'openai', baseUrl: '', model: '', tokenParam: 'max_tokens', includeUsage: false, modelsPath: '', thinkingPath: '',
  template: '{\n  "model": "{{model}}",\n  "messages": "{{messages}}",\n  "system": "{{system}}"\n}', responsePath: '',
};
const defaultSettings = { system: '', temperature: null, maxTokens: null, timeout: 90, stream: true,
  collapseThinking: true, thinkingMode: 'default' };
const storageKey = 'togedoc-harness.v1';
const markdown = window.markdownit({ html: false, breaks: true }).disable('image');
const $ = id => document.getElementById(id);
const saved = readStorage();
let config = { ...defaultConfig, ...saved.config, apiKey: '' };
let settings = { ...defaultSettings, ...saved.settings };
let sessions = Array.isArray(saved.sessions) ? saved.sessions : [];
const projects = Array.isArray(saved.projects) ? saved.projects : [];
let activeProjectId = projects.some(project => project.id === saved.activeProjectId) ? saved.activeProjectId : null;
let activeId = sessions.some(session => session.id === saved.activeId && (session.projectId ?? null) === activeProjectId)
  ? saved.activeId : null;
let activeRun = null;
let testController = null;
let testedConfig = null;
let connection = '';
let toastTimer;
let inspectorTab = 'settings';
let persistWarned = false;
let modelsController = null;
let modelTimer = null;
let resolvedModelBase = null;
let keyOrigin = null;
if (config.baseUrl) {
  try { config.apiKey = await readModelKey(apiUrl(config.baseUrl, config.provider).origin); }
  catch { queueMicrotask(() => toast('无法读取已保存的 API Key，请重新配置。')); }
}
let office;
let officeLoading;
let activeDocument = null;
let teamChat = null;
let unreadReplyId = null;
const logs = [];
const drafts = new Map();
const thinkingOpen = new Map();
const regularChats = new Map();
const documentPermissions = new Map(Array.isArray(saved.documentPermissions) ? saved.documentPermissions : []);
const mobile = matchMedia('(max-width: 760px)');

function readStorage() {
  try {
    return JSON.parse(localStorage.getItem(storageKey)) ?? {};
  } catch {
    return {};
  }
}

function persist() {
  try {
    const publicConfig = { ...config };
    delete publicConfig.apiKey;
    localStorage.setItem(storageKey, JSON.stringify({ activeId: teamChat && activeId === teamChat.id ? regularSession(activeProjectId) : activeId,
      activeProjectId, projects, config: publicConfig, settings, sessions, documentPermissions: [...documentPermissions] }));
  } catch {
    if (!persistWarned) toast('本地存储不可用。当前页面仍可继续使用。');
    persistWarned = true;
  }
}

function icon(node, name = node.dataset.icon) {
  node.dataset.icon = name;
  node.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[name] + '</svg>';
  return node;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(className, label, iconName) {
  const node = element('button', className, iconName ? undefined : label);
  node.type = 'button';
  if (iconName) {
    node.title = label;
    node.setAttribute('aria-label', label);
    icon(node, iconName);
  }
  return node;
}

function toast(text) {
  const node = $('toast');
  node.textContent = text;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 3100);
}

function currentSession() {
  if (teamChat && activeId === teamChat.id) return teamChat;
  return sessions.find(session => session.id === activeId);
}

function projectSessions(projectId) {
  const local = sessions.filter(session => (session.projectId ?? null) === projectId);
  return teamChat && teamChat.projectId === projectId ? [teamChat, ...local] : local;
}

function regularSession(projectId) {
  const entries = projectSessions(projectId).filter(session => !session.documentId);
  return entries.find(session => session.id === regularChats.get(projectId))?.id ?? entries[0]?.id ?? null;
}

function documentSession(file, prompt) {
  if (file.online) {
    return teamChat ??= { id: crypto.randomUUID(), documentId: file.id, projectId: activeProjectId, title: file.name, messages: [] };
  }
  let session = sessions.find(entry => entry.documentId === file.id);
  if (session) return session;
  session = { id: crypto.randomUUID(), documentId: file.id, projectId: file.projectId || null, title: file.name, messages: [] };
  if (prompt) {
    session.messages.push({ id: crypto.randomUUID(), role: 'user', content: prompt }, {
      id: crypto.randomUUID(), role: 'assistant', state: 'success', content: '已生成此文档。', files: [fileCard(file)],
    });
  }
  sessions.unshift(session);
  return session;
}

function fileCard(file) {
  return { id: file.id, name: file.name, type: file.type };
}

function registerDocument(file, prompt) {
  documentSession(file, prompt);
  renderSessions();
  persist();
}

function renameDocument(file) {
  const session = sessions.find(entry => entry.documentId === file.id);
  if (!session) return;
  session.title = file.name;
  for (const entry of sessions) {
    for (const message of entry.messages) {
      for (const attachment of message.files ?? []) if (attachment.id === file.id) attachment.name = file.name;
    }
  }
  renderSessions();
  renderMessages();
  persist();
}

function markDocumentDeleted(file) {
  const session = sessions.find(entry => entry.documentId === file.id);
  if (session) session.documentMissing = true;
  documentPermissions.delete(file.id);
  persist();
}

async function openLinkedDocument(id) {
  try {
    const view = await loadOffice();
    if (!await view?.openDocument(id)) {
      toast('此项目中找不到这份文档。');
      return false;
    }
    return true;
  } catch {
    toast('无法打开这份文档。');
    return false;
  }
}

async function openSession(entry) {
  if (entry === teamChat) {
    switchSession(entry.id);
    setChatExpanded(true);
    return;
  }
  if (entry.documentId && !entry.documentMissing) {
    if (await openLinkedDocument(entry.documentId)) {
      setChatExpanded(true);
      return;
    }
  }
  if (activeDocument) await office?.showLibrary();
  switchSession(entry.id);
  setChatExpanded(true);
}

function draftKey() {
  return activeId ?? 'draft:' + (activeProjectId ?? '');
}

function renderProjects() {
  $('project-section').hidden = !window.harnessDesktop && !projects.length;
  $('add-project').hidden = !window.harnessDesktop;
  const active = projects.find(project => project.id === activeProjectId);
  const options = [new Option('本地工作区', ''), ...projects.map(project => new Option(project.name, project.id))];
  $('project-select').replaceChildren(...options);
  $('project-select').value = activeProjectId ?? '';
  $('project-path').textContent = active?.path ?? '';
  $('project-path').title = active?.path ?? '';
  $('project-path').hidden = !active;
  const breadcrumb = document.querySelector('.workspace-label');
  breadcrumb.textContent = active?.name ?? '工作台';
  breadcrumb.title = active?.path ?? '';
}

async function chooseProject() {
  $('add-project').disabled = true;
  try {
    const folder = await window.harnessDesktop.chooseFolder();
    if (!folder) return;
    let project = projects.find(item => item.path === folder.path);
    if (!project) {
      project = { ...folder, id: crypto.randomUUID() };
      projects.push(project);
    }
    const scope = project.id;
    switchSession(regularSession(scope), scope);
  } catch {
    toast('无法打开文件夹选择窗口。');
  } finally {
    $('add-project').disabled = false;
  }
}

function renderSessions() {
  const list = $('sessions');
  const session = currentSession();
  const scoped = projectSessions(activeProjectId);
  const entries = session ? scoped : [{ id: null, title: '新会话' }, ...scoped];
  list.replaceChildren(...entries.map(entry => {
    const selected = entry.id === activeId;
    const row = element('div', 'session-item' + (selected ? ' active' : ''));
    const open = button('session-open', '');
    const label = element('span', '', entry.title);
    label.title = entry.title;
    open.append(icon(element('span'), entry.documentId ? 'file-text' : 'chat'), label);
    if (selected) open.setAttribute('aria-current', 'page');
    open.addEventListener('click', () => { void openSession(entry); });
    row.append(open);
    if (entry.id) {
      const remove = button('icon-button small delete-session', '删除会话', 'trash');
      remove.addEventListener('click', () => deleteSession(entry));
      row.append(remove);
    }
    return row;
  }));
  $('session-title').textContent = session?.title || '新会话';
  $('session-title').title = session?.title || '新会话';
  updateChatActivity();
}

function switchSession(id, projectId = activeProjectId) {
  const projectChanged = activeProjectId !== projectId;
  drafts.set(draftKey(), $('prompt').value);
  activeProjectId = projectId;
  activeId = id;
  if (projectChanged) activeDocument = null;
  if (!currentSession()?.documentId) regularChats.set(projectId, id);
  $('prompt').value = drafts.get(draftKey()) || '';
  setSidebar(false);
  renderProjects();
  renderSessions();
  renderMessages(true);
  updateDocumentPermission();
  updateComposer();
  persist();
  if (projectChanged) {
    setChatExpanded(false);
    $('file-search').value = '';
    office?.switchProject();
  }
}

function deleteSession(entry) {
  const dialog = document.createElement('dialog');
  dialog.className = 'studio-confirm';
  const heading = document.createElement('h2');
  heading.id = 'confirm-session-delete';
  heading.textContent = '删除会话';
  const body = document.createElement('p');
  body.textContent = '删除会话「' + entry.title + '」及其中的消息？';
  body.setAttribute('data-i18n-skip','');
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = '取消';
  cancel.onclick = () => dialog.close();
  const submit = document.createElement('button');
  submit.type = 'button';
  submit.className = 'danger';
  submit.textContent = '删除';
  submit.onclick = () => { dialog.close(); if (sessions.includes(entry)) removeSession(entry); };
  dialog.setAttribute('aria-labelledby',heading.id);
  dialog.append(heading, body, cancel, submit);
  dialog.addEventListener('close', () => dialog.remove(), {once:true});
  document.body.append(dialog);
  dialog.showModal();
  cancel.focus();
}

function removeSession(entry) {
  if (activeRun?.sessionId === entry.id) activeRun.controller.abort();
  sessions = sessions.filter(session => session.id !== entry.id);
  if (teamChat === entry) teamChat = null;
  drafts.delete(entry.id);
  for (const message of entry.messages) thinkingOpen.delete(message.id);
  for (let index = logs.length - 1; index >= 0; index--) {
    if (logs[index].sessionId === entry.id) logs.splice(index, 1);
  }
  if (entry.id === activeId) {
    activeId = activeDocument && activeDocument.id === entry.documentId ? documentSession(activeDocument).id : regularSession(activeProjectId);
    $('prompt').value = drafts.get(draftKey()) || '';
    renderMessages(true);
    updateComposer();
  }
  renderSessions();
  renderLogs();
  updateDocumentPermission();
  persist();
}

function hasConfiguredModel() {
  return Boolean(config.baseUrl && (config.model || config.provider === 'custom'));
}

function renderConnection() {
  const configured = hasConfiguredModel();
  const status = $('connection-status');
  status.classList.toggle('configured', configured);
  status.classList.toggle('verified', configured && connection === 'success');
  status.classList.toggle('failed', configured && connection === 'error');
  $('connection-text').textContent = !configured ? 'API 未配置'
    : connection === 'success' ? 'API 已连接' : connection === 'error' ? 'API 请求失败' : 'API 已配置';
  status.setAttribute('aria-label', $('connection-text').textContent);
  status.dataset.tip = $('connection-text').textContent;
  $('provider-name').textContent = providers[config.provider].label;
  let detail = '配置 API 地址和模型';
  if (config.baseUrl) {
    try { detail = new URL(config.baseUrl).host || config.baseUrl; }
    catch { detail = config.baseUrl; }
  }
  $('provider-detail').textContent = detail;
  $('provider-detail').title = detail;
  $('composer-model').textContent = config.model || (configured ? '自定义接口' : '选择模型');
}

function renderSettings() {
  const custom = config.provider === 'custom';
  $('temperature-row').hidden = custom;
  $('max-tokens-row').hidden = custom;
  $('stream-section').hidden = custom;
  $('system-prompt').value = settings.system;
  $('temperature').max = config.provider === 'anthropic' ? '1' : '2';
  $('temperature').value = settings.temperature ?? 0.7;
  $('temperature-default').textContent = settings.temperature == null ? '默认' : Number($('temperature').value).toFixed(1);
  $('max-tokens').value = settings.maxTokens ?? '';
  $('max-tokens').placeholder = config.provider === 'anthropic' ? '1024' : '自动';
  $('timeout').value = settings.timeout;
  $('stream').checked = settings.stream;
  $('collapse-thinking').checked = settings.collapseThinking;
  $('thinking-mode-row').hidden = config.provider !== 'anthropic';
  $('thinking-mode').value = settings.thinkingMode;
}

function updateComposer() {
  const prompt = $('prompt');
  prompt.style.overflowY = 'hidden';
  prompt.style.height = 'auto';
  prompt.style.height = Math.max(40, prompt.scrollHeight + 1) + 'px';
  if (prompt.scrollHeight > prompt.clientHeight) prompt.style.overflowY = 'auto';
  const send = $('send-button');
  const label = activeRun ? '停止生成' : '发送消息';
  send.title = label;
  send.setAttribute('aria-label', label);
  if (send.dataset.icon !== (activeRun ? 'stop' : 'arrow-up')) icon(send, activeRun ? 'stop' : 'arrow-up');
  send.disabled = !activeRun && !prompt.value.trim();
  updateChatActivity();
}

function agentAllowed(file) {
  if (!file || file.type === 'board') return false;
  return file.online ? documentPermissions.get(file.permissionKey) === true : documentPermissions.get(file.id) !== false;
}

function updateDocumentPermission() {
  const control = $('chat-document');
  const documentOpen = activeDocument && currentSession()?.documentId === activeDocument.id;
  control.hidden = !documentOpen || activeDocument.type === 'board';
  const enabled = documentOpen && agentAllowed(activeDocument);
  control.setAttribute('aria-pressed', String(Boolean(enabled)));
  $('chat-document-name').textContent = enabled ? 'Agent 可编辑' : 'Agent 仅对话';
  control.title = documentOpen ? (enabled ? 'Agent 可读取和编辑《' + activeDocument.name + '》。点击切换为仅对话。'
    : '点击授权，将《' + activeDocument.name + '》的文档快照交给已配置的模型，并允许写入。') : '';
  $('prompt').placeholder = enabled ? '让 Agent 编辑此文档，或就内容提问…' :
    documentOpen ? '当前仅对话，点击「Agent 仅对话」可授权编辑…' : '在当前项目中提问…';
}

function updateChatActivity() {
  const toggle = $('chat-toggle');
  const label = ($('workspace-scroll').hidden ? '展开对话记录' : '收起对话记录') + ' · ' + $('session-title').textContent;
  toggle.setAttribute('aria-label', label);
  toggle.title = label;
  $('chat-activity').textContent = activeRun?.sessionId === activeId ? '生成中…'
    : unreadReplyId && unreadReplyId === activeId ? '有新回复' : '';
}

function setChatExpanded(expanded) {
  const scroll = $('workspace-scroll');
  const toggle = $('chat-toggle');
  $('chat-dock').hidden = !expanded;
  $('app').classList.toggle('chat-open', expanded);
  $('open-chat').setAttribute('aria-expanded', String(expanded));
  if (expanded && !$('app').classList.contains('inspector-closed')) setInspector(false);
  scroll.hidden = !expanded;
  toggle.setAttribute('aria-expanded', String(expanded));
  if (expanded) {
    if (unreadReplyId === activeId) unreadReplyId = null;
    scrollToEnd();
  }
  updateChatActivity();
}

function setSidebar(open) {
  const hadFocus = $('sidebar').contains(document.activeElement);
  $('app').classList.toggle('sidebar-open', open);
  $('sidebar').classList.toggle('studio-drawer-open', open);
  const backdrop = $('drawer-backdrop');
  if (backdrop) backdrop.hidden = !open;
  updateSidebarControl();
  for (const el of document.querySelectorAll('#app > :is(.workspace-header,.office-main,.inspector,.chat-dock)')) {
    el.inert = open;
  }
  if (open && mobile.matches) setInspector(false);
  if (open) $('drawer-close').focus({preventScroll:true});
  else if (hadFocus) $('sidebar-toggle').focus({preventScroll:true});
}

function setInspector(open) {
  if (open && !$('chat-dock').hidden) setChatExpanded(false);
  $('app').classList.toggle('inspector-closed', !open);
  $('inspector-toggle').setAttribute('aria-expanded', String(open));
  if (open && mobile.matches) setSidebar(false);
}

function setTab(tab, focus = false) {
  inspectorTab = tab;
  for (const name of ['settings', 'logs']) {
    const selected = name === tab;
    $(name + '-tab').setAttribute('aria-selected', String(selected));
    $(name + '-tab').tabIndex = selected ? 0 : -1;
    $(name + '-panel').hidden = !selected;
  }
  if (focus) $(tab + '-tab').focus();
}

function renderMessages(scroll = false) {
  const messages = currentSession()?.messages || [];
  $('empty-state').hidden = Boolean(messages.length);
  const area = $('messages');
  area.hidden = !messages.length;
  area.replaceChildren(...messages.map((message, index) => {
    const user = message.role === 'user';
    const entry = element('article', 'message ' + (user ? 'user-message' : 'assistant-message'));
    entry.id = 'message-' + message.id;
    entry.append(icon(element('div', 'message-avatar'), user ? 'user' : 'harness'));
    const body = element('div', 'message-body');
    const head = element('div', 'message-head');
    head.append(element('strong', '', user ? '你' : '模型'));
    if (message.model) head.append(element('span', 'message-meta', message.model));
    const copy = button('icon-button small message-copy', '复制消息', 'copy');
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(message.content);
        toast('已复制消息');
      } catch {
        toast('剪贴板不可用');
      }
    });
    head.append(copy);
    body.append(head);
    if (!user) {
      const details = element('details', 'message-thinking');
      const summary = element('summary');
      summary.append(icon(element('span'), 'chevron-right'), icon(element('span'), 'bulb'),
        element('span', '', '思考过程'), element('span', 'thinking-live'));
      details.open = thinkingOpen.get(message.id) ?? !settings.collapseThinking;
      summary.addEventListener('click', () => thinkingOpen.set(message.id, !details.open));
      details.append(summary, element('div', 'thinking-text'));
      body.append(details);
    }
    body.append(element('div', 'message-content'), element('p', 'message-status'));
    if (!user) body.append(element('p', 'message-agent-edits'), element('div', 'message-files'));
    if (message.state === 'error' && index === messages.length - 1) {
      const actions = element('div', 'message-actions');
      const retry = button('text-button', '重试');
      retry.addEventListener('click', () => {
        if (!activeRun) submitMessage(true);
      });
      actions.append(retry);
      body.append(actions);
    }
    entry.append(body);
    updateMessage(entry, message);
    return entry;
  }));
  if (scroll) scrollToEnd();
}

function updateMessage(entry, message) {
  const content = entry.querySelector('.message-content');
  if (message.role === 'assistant' && message.state !== 'running') content.innerHTML = markdown.render(message.content);
  else content.textContent = message.content;
  content.hidden = !message.content;
  content.classList.toggle('live-content', message.state === 'running');
  entry.querySelector('.message-copy').hidden = !message.content || message.state === 'running';
  const status = entry.querySelector('.message-status');
  const inFlight = activeRun?.messageId === message.id;
  const details = entry.querySelector('.message-thinking');
  if (details) {
    details.hidden = !message.reasoning;
    if (message.reasoning) details.querySelector('.thinking-text').textContent = message.reasoning;
    details.querySelector('.thinking-live').textContent = inFlight && !message.content ? '正在思考…' : '';
  }
  const labels = { error: message.error, stopped: '已停止', running: inFlight ?
    (message.agentDraft ? '正在写入文档…' : '正在等待响应…') : '生成已中断' };
  status.textContent = message.state === 'running' && (message.reasoning || message.content) && inFlight
    ? '' : (labels[message.state] || '');
  status.hidden = !status.textContent;
  status.classList.toggle('error', message.state === 'error');
  const fileArea = entry.querySelector('.message-files');
  if (!fileArea) return;
  const editStatus = entry.querySelector('.message-agent-edits');
  editStatus.textContent = message.agentEdits ? '已实时更新《' + message.agentEdits.name + '》 · ' + message.agentEdits.changes + ' 处' +
    (message.agentEdits.saved === false ? ' · 待保存，请在编辑器中重试保存' : '') : '';
  editStatus.hidden = !message.agentEdits;
  const files = message.files || [];
  fileArea.hidden = !files.length;
  if (fileArea.childElementCount !== files.length) {
    fileArea.replaceChildren(...files.map(file => {
      const link = button('message-file', '');
      link.append(icon(element('span'), 'file-text'), element('span', '', file.name));
      link.title = '打开《' + file.name + '》及其专属会话';
      link.addEventListener('click', () => { void openLinkedDocument(file.id); });
      return link;
    }));
  }
}

function scrollToEnd() {
  const area = $('workspace-scroll');
  area.scrollTop = area.scrollHeight;
}

function appendLogValues(detail, entry) {
  const values = [
    ['模型', entry.model],
    ['耗时', entry.duration == null ? null : (entry.duration >= 1000 ? (entry.duration / 1000).toFixed(2) + ' s' : entry.duration + ' ms')],
    ['输入 Token', entry.usage?.input],
    ['输出 Token', entry.usage?.output],
    ['总 Token', entry.usage?.total],
    ['结束原因', entry.finishReason],
    ['请求 ID', entry.requestId],
  ].filter(([, value]) => value != null && value !== '');
  if (!values.length) return;
  const list = element('dl');
  for (const [label, value] of values) list.append(element('dt', '', label), element('dd', '', value));
  detail.append(list);
}

function renderLogs() {
  const list = $('logs');
  const openIds = new Set([...list.querySelectorAll('details[open]')].map(node => node.dataset.logId));
  $('log-count').hidden = !logs.length;
  $('log-count').textContent = String(logs.length);
  if (!logs.length) {
    const empty = element('div', 'log-empty');
    empty.append(icon(element('span'), 'activity'), element('strong', '', '暂无请求'), element('p', '', '发送消息或测试连接后查看请求详情。'));
    list.replaceChildren(empty);
    return;
  }
  list.replaceChildren(...logs.map(entry => {
    const item = element('details', 'log-entry');
    item.dataset.logId = entry.id;
    item.open = openIds.has(entry.id) || (entry.fresh && inspectorTab === 'logs');
    entry.fresh = false;
    const summary = element('summary');
    const label = entry.label || (entry.test ? '连接测试' : '对话请求');
    const statusLabel = entry.state === 'running' ? '请求中' : entry.state === 'stopped' ? '已停止'
      : entry.state === 'error' ? (entry.status >= 400 ? 'HTTP ' + entry.status : '失败') : 'HTTP ' + entry.status;
    summary.append(icon(element('span'), 'chevron-right'), element('strong', '', label),
      element('span', 'log-status ' + entry.state, statusLabel));
    const detail = element('div', 'log-detail');
    detail.append(element('p', '', new Date(entry.time).toLocaleTimeString('zh-CN') + ' · ' + providers[entry.provider].label));
    if (entry.url) detail.append(element('p', 'log-url', 'POST ' + entry.url));
    if (entry.error) detail.append(element('p', 'error', entry.error));
    appendLogValues(detail, entry);
    item.append(summary, detail);
    return item;
  }));
}

function newLog(options, sessionId, test, label) {
  const entry = {
    id: crypto.randomUUID(), provider: options.provider, model: options.model,
    sessionId, test, label, time: Date.now(), state: 'running', fresh: true,
  };
  logs.unshift(entry);
  if (logs.length > 100) logs.pop();
  renderLogs();
  return entry;
}

async function invoke(options, { signal, test, messages, entry, agent, onText, onThinking, onToolTurn, onToolDelta }) {
  const started = performance.now();
  let finished = false;
  function receive(line) {
    if (!line) return;
    const event = JSON.parse(line);
    if (event.type === 'request') entry.url = event.url;
    if (event.type === 'headers') {
      entry.status = event.status;
      entry.requestId = event.requestId;
    }
    if (event.type === 'delta') {
      onText?.(event.text);
      return;
    }
    if (event.type === 'thinking') {
      onThinking?.(event.text);
      return;
    }
    if (event.type === 'tool_turn') {
      onToolTurn?.({ assistant: event.assistant, calls: event.calls });
      return;
    }
    if (event.type === 'tool_delta') {
      onToolDelta?.(event);
      return;
    }
    if (event.type === 'done') {
      entry.state = 'success';
      entry.usage = event.usage;
      entry.finishReason = event.finishReason;
      entry.duration = event.duration;
      finished = true;
    }
    if (event.type === 'error') {
      entry.state = 'error';
      entry.error = event.message;
      entry.duration = event.duration;
      finished = true;
    }
    renderLogs();
  }
  try {
    const response = await fetch('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: options, test, messages, agent }),
      signal,
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || '本地服务请求失败（HTTP ' + response.status + '）。');
    }
    let buffer = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) receive(line);
    }
    receive(buffer);
    if (!finished) throw new Error('本地服务连接中断。');
  } catch (error) {
    if (signal.aborted) {
      entry.state = 'stopped';
    } else {
      entry.state = 'error';
      entry.error = error instanceof TypeError ? '无法访问本地服务。请检查工作台是否在运行。' : error.message;
    }
    entry.duration = Math.round(performance.now() - started);
    renderLogs();
  }
  return entry;
}

async function submitMessage(retry = false) {
  if (activeRun) {
    if (!retry) activeRun.controller.abort();
    return;
  }
  const prompt = $('prompt').value.trim();
  if (!retry && !prompt) return;
  if (!hasConfiguredModel()) {
    openConfig();
    return;
  }
  let session = currentSession();
  if (!session) {
    drafts.delete(draftKey());
    session = { id: crypto.randomUUID(), projectId: activeProjectId,
      title: [...prompt.replace(/\s+/g, ' ')].slice(0, 30).join(''), messages: [] };
    sessions.unshift(session);
    activeId = session.id;
  }
  if (retry) {
    thinkingOpen.delete(session.messages.pop().id);
  } else {
    session.messages.push({ id: crypto.randomUUID(), role: 'user', content: prompt });
    $('prompt').value = '';
    drafts.delete(session.id);
  }
  const options = { ...config, ...settings };
  const message = {
    id: crypto.randomUUID(), role: 'assistant', content: '', reasoning: '', state: 'running',
    model: options.model || providers[options.provider].label,
  };
  const context = session.messages.filter(item => item.content && item.state !== 'error' && item.state !== 'running')
    .map(({ role, content }) => ({ role, content }));
  const requestPrompt = context.at(-1)?.content || prompt;
  const target = session.documentId && activeDocument?.id === session.documentId && agentAllowed(activeDocument)
    ? office?.beginAgentEdit(session.documentId) : null;
  if (!target && requestsDocumentEdit(requestPrompt) && /当前文档|这份文档|这篇文档|current document|this document/i.test(requestPrompt)) {
    session.messages.push({ id: message.id, role: 'assistant', state: 'error', content: '',
      error: '请打开有编辑权限的文档，并在输入框旁开启「Agent 可编辑」后重试。' });
    setChatExpanded(true);
    renderSessions();
    renderMessages(true);
    updateComposer();
    persist();
    return;
  }
  const documentTask = target || asksToCreate(requestPrompt);
  session.messages.push(message);
  const controller = new AbortController();
  activeRun = { controller, sessionId: session.id, messageId: message.id };
  updateComposer();
  renderSessions();
  renderMessages(true);
  setChatExpanded(true);
  persist();

  let frame = 0;
  function repaint() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const node = $('message-' + message.id);
      if (!node) return;
      const area = $('workspace-scroll');
      const atEnd = area.scrollHeight - area.scrollTop - area.clientHeight < 60;
      updateMessage(node, message);
      if (atEnd) scrollToEnd();
    });
  }
  function append(field, text) {
    message[field] += text;
    repaint();
  }
  const onThinking = text => append('reasoning', text);
  let result;
  try {
    if (documentTask) {
      const view = await loadOffice();
      if (!view) throw new Error('无法打开文档工作区。');
      result = await runDocumentAgent({ options, baseMessages: context, prompt: requestPrompt, target, office: view,
        projectId: session.projectId || '', signal: controller.signal, runId: message.id, onStop: () => controller.abort(),
        shouldOpen: () => activeId === session.id,
        request: (config, messages, agent, handlers) => invoke(config, {
          signal: controller.signal, messages, agent, ...handlers, entry: newLog(config, session.id, false, '文档 Agent'),
          onToolDelta(part) {
            if (!message.agentDraft && [createTool, editTool].includes(part.name)) {
              message.agentDraft = true;
              repaint();
            }
            handlers.onToolDelta?.(part);
          },
        }), output: text => append('content', text), onThinking,
        onEdit(edit) {
          message.agentEdits = { name: edit.name, saved: edit.saved, changes: (message.agentEdits?.changes || 0) + edit.changes };
          repaint();
        },
        onCreate(file) {
          (message.files ??= []).push(fileCard(file));
          repaint();
        },
      });
    } else {
      result = await invoke(options, { signal: controller.signal, messages: context,
        entry: newLog(options, session.id, false), onText: text => append('content', text), onThinking });
    }
  } catch (error) {
    result = controller.signal.aborted ? { state: 'stopped' } : { state: 'error', error: error.message || '文档操作失败。' };
  }
  cancelAnimationFrame(frame);
  delete message.agentDraft;
  message.state = result.state;
  message.error = result.error;
  activeRun = null;
  if ($('workspace-scroll').hidden && result.state === 'success') unreadReplyId = session.id;
  if (config.apiKey === options.apiKey && config.provider === options.provider &&
      config.baseUrl === options.baseUrl && config.model === options.model && result.state !== 'stopped') {
    connection = result.state;
    renderConnection();
  }
  if (session.id === activeId) {
    const area = $('workspace-scroll');
    renderMessages(area.scrollHeight - area.scrollTop - area.clientHeight < 70);
  }
  updateComposer();
  persist();
}

async function generateDocument(prompt, { signal, onText }) {
  const options = { ...config, ...settings, system: '你是文档生成助手。按要求以合法 JSON 生成可编辑的办公文件。' };
  if (options.provider === 'anthropic' && options.maxTokens == null) options.maxTokens = 8192;
  const entry = newLog(options, null, false, '文档生成');
  let output = '';
  const result = await invoke(options, { signal, entry, messages: [{ role: 'user', content: prompt }], onText(text) {
    output += text;
    onText(output.length, text);
  } });
  if (signal.aborted) throw signal.reason;
  if (result.state !== 'success') throw new Error(result.error || '文档生成失败。');
  return output;
}

function syncTopbarNav() {
  const allActive = $('all-files')?.classList.contains('active');
  const teamActive = $('team-space')?.classList.contains('active');
  const topAll = $('topbar-all-files');
  const topTeam = $('topbar-team-space');
  if (topAll) {
    topAll.classList.toggle('active', Boolean(allActive));
    if (allActive) topAll.setAttribute('aria-current', 'page');
    else topAll.removeAttribute('aria-current');
  }
  if (topTeam) {
    topTeam.classList.toggle('active', Boolean(teamActive));
    if (teamActive) topTeam.setAttribute('aria-current', 'page');
    else topTeam.removeAttribute('aria-current');
  }
}

function documentLocationChanged(file) {
  $('team-space').classList.remove('active');
  $('team-space').removeAttribute('aria-current');
  $('workspace-title').textContent = file ? '编辑文档' : '全部文件';
  $('all-files').classList.toggle('active', !file);
  if (file) $('all-files').removeAttribute('aria-current');
  else $('all-files').setAttribute('aria-current', 'page');
  syncTopbarNav();

  selectDocumentChat(file);
}

function teamDocumentChanged(file) {
  if (teamChat && teamChat.documentId !== file?.id) {
    const previous = teamChat;
    if (activeRun?.sessionId === previous.id) activeRun.controller.abort();
    if (activeId === previous.id) switchSession(regularSession(activeProjectId));
    drafts.delete(previous.id);
    for (const m of previous.messages) thinkingOpen.delete(m.id);
    teamChat = null;
    renderSessions();
  }
  selectDocumentChat(file);
}

function selectDocumentChat(file) {
  activeDocument = file;
  if (file) {
    const session = documentSession(file);
    if (activeId !== session.id) switchSession(session.id);
    else persist();
    setChatExpanded(false);
  } else if (currentSession()?.documentId) {
    switchSession(regularSession(activeProjectId));
    setChatExpanded(false);
  }
  updateDocumentPermission();
}

function loadOffice() {
  if (office) return Promise.resolve(office);
  officeLoading ??= import('/office.bundle.js').then(async ({ initOffice }) => {
    office = initOffice({ host: $('office-workspace'), icon, toast, openConfig, hasModel: hasConfiguredModel,
      askModel: generateDocument, onLocationChange: documentLocationChanged, onTeamDocument: teamDocumentChanged, onDocumentCreated: registerDocument,
      draftPrompt: text => {
        setChatExpanded(true);
        const prompt = $('prompt');
        prompt.value = [prompt.value.trim(), text].filter(Boolean).join('\n\n');
        updateComposer();
        prompt.focus();
      },
      onDocumentRenamed: renameDocument, onDocumentDeleted: markDocumentDeleted, getProject: () => {
        const project = projects.find(item => item.id === activeProjectId);
        return { id: project?.id ?? '', name: project?.name ?? '本地工作区', path: project?.path ?? '' };
      } });
    $('office-load').hidden = true;
    $('office-workspace').setAttribute('aria-busy', 'false');
    const fileId = currentSession()?.documentId;
    if (!fileId || !await office.openDocument(fileId).catch(() => false)) office.showLibrary();
    return office;
  }).catch(() => {
    officeLoading = null;
    $('office-load').textContent = '无法加载文档工作区。';
    $('office-workspace').setAttribute('aria-busy', 'false');
  });
  return officeLoading;
}

function configValues() {
  const provider = $('config-provider').value;
  let baseUrl = resolvedModelBase ?? $('config-url').value.trim();
  try { baseUrl = apiUrl(baseUrl, provider).href; } catch { /* Validation handles incomplete input. */ }
  return {
    provider,
    baseUrl,
    model: ($('manual-model').hidden ? $('config-model').value : $('manual-model').value).trim(),
    apiKey: $('config-key').value.trim(),
    modelsPath: provider === 'custom' ? $('config-models-path').value.trim() : '',
    tokenParam: $('config-token-param').value,
    includeUsage: $('config-include-usage').checked,
    template: $('config-template').value,
    responsePath: $('config-response').value.trim(),
    thinkingPath: $('config-thinking-path').value.trim(),
  };
}

function modelOptions(models, preferred = '') {
  const select = $('config-model');
  const options = models.map(({ id, label }) => new Option(label === id ? id : label + ' · ' + id, id));
  if (preferred && !models.some(model => model.id === preferred)) options.push(new Option(preferred, preferred));
  if (!options.length || $('config-provider').value === 'custom') {
    options.unshift(new Option(options.length ? '不指定模型' : '等待模型列表', ''));
  }
  select.replaceChildren(...options);
  select.value = preferred || models[0]?.id || '';
  select.disabled = !models.length && !preferred;
}

function setManualModel(open) {
  $('manual-model').hidden = !open;
  $('manual-model-button').setAttribute('aria-expanded', String(open));
  $('manual-model-button').textContent = open ? '返回模型列表' : '手动输入模型 ID';
  $('config-model').disabled = open || $('config-model').options.length === 1 && !$('config-model').value;
}

function cancelModelLoading() {
  clearTimeout(modelTimer);
  modelsController?.abort();
  modelsController = null;
  $('refresh-models').removeAttribute('aria-busy');
}

function scheduleModels({ reset = false, immediate = false } = {}) {
  cancelModelLoading();
  // Retain a discovered alternate base while refreshing an unchanged address.
  if (reset) {
    resolvedModelBase = null;
    $('manual-model').value = '';
    modelOptions([]);
    setManualModel(false);
  }
  const address = $('config-url').value.trim();
  const values = { ...configValues(), baseUrl: address };
  const status = $('model-status');
  try {
    const url = apiUrl(address, values.provider);
    if (keyOrigin && keyOrigin !== url.origin) {
      $('config-key').value = '';
      values.apiKey = '';
      keyOrigin = null;
    }
    const official = providers[values.provider].url;
    if (official && new URL(official).origin === url.origin && !values.apiKey) {
      status.textContent = '填写 API Key 后自动读取模型。';
      return;
    }
  } catch {
    status.textContent = address ? '输入有效的 API 地址或本机端口。' : '填写地址后自动读取模型。';
    return;
  }
  status.textContent = '正在读取模型列表…';
  $('refresh-models').setAttribute('aria-busy', 'true');
  modelTimer = setTimeout(async () => {
    if (!$('config-dialog').open) return;
    const controller = new AbortController();
    modelsController = controller;
    try {
      const response = await fetch('/api/models', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: values }), signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (modelsController !== controller) return;
      resolvedModelBase = result.baseUrl ?? null;
      const selected = $('config-model').value;
      modelOptions(result.models, selected);
      if (!$('manual-model').hidden) $('config-model').disabled = true;
      status.textContent = result.models.length ? '已加载 ' + result.models.length + ' 个模型。'
        : result.message || '服务端未返回可选模型。';
    } catch {
      if (!controller.signal.aborted) status.textContent = '无法读取模型列表，可刷新重试。';
    } finally {
      if (modelsController === controller) {
        modelsController = null;
        $('refresh-models').removeAttribute('aria-busy');
      }
    }
  }, immediate ? 0 : 550);
}

function updateConfigFields() {
  const provider = $('config-provider').value;
  const custom = provider === 'custom';
  $('custom-fields').hidden = !custom;
  $('openai-fields').hidden = provider !== 'openai';
  $('model-optional').hidden = !custom;
  $('url-label').textContent = custom ? '完整请求 URL' : 'API 地址或本机端口';
  $('config-url').placeholder = custom ? 'https://api.example.com/generate' : '例如 11434 或 https://api.example.com/v1';
  $('url-help').textContent = custom ? '填写接收 JSON 的完整 POST 地址。'
    : '填本机端口、基础地址或完整端点，会自动读取模型列表。';
}

function openConfig() {
  if ($('config-dialog').open) return;
  resolvedModelBase = null;
  $('config-provider').value = config.provider;
  $('config-url').value = config.baseUrl || providers[config.provider].url;
  $('manual-model').value = config.model;
  modelOptions([], config.model);
  setManualModel(false);
  $('config-key').value = config.apiKey;
  keyOrigin = config.apiKey && config.baseUrl ? apiUrl(config.baseUrl, config.provider).origin : null;
  $('config-token-param').value = config.tokenParam;
  $('config-include-usage').checked = config.includeUsage;
  $('config-template').value = config.template;
  $('config-response').value = config.responsePath;
  $('config-models-path').value = config.modelsPath;
  $('config-thinking-path').value = config.thinkingPath;
  setPasswordVisible(false);
  showConfigResult('');
  updateConfigFields();
  $('config-dialog').showModal();
  $('config-url').focus();
  scheduleModels();
}

function setPasswordVisible(visible) {
  $('config-key').type = visible ? 'text' : 'password';
  const label = visible ? '隐藏 API Key' : '显示 API Key';
  $('show-key').title = label;
  $('show-key').setAttribute('aria-label', label);
  icon($('show-key'), visible ? 'eye-off' : 'eye');
}

function validateConfig() {
  if (!$('config-form').reportValidity()) return null;
  const values = configValues();
  try {
    values.baseUrl = apiUrl(values.baseUrl, values.provider).href;
  } catch {
    showConfigResult('请输入有效的本机端口、HTTP 或 HTTPS 接口地址。', 'error');
    $('config-url').focus();
    return null;
  }
  if (!values.model && values.provider !== 'custom') {
    showConfigResult('请从列表选择模型，或手动输入模型 ID。', 'error');
    if (!$('manual-model').hidden) $('manual-model').focus();
    return null;
  }
  if (values.provider === 'custom') {
    try {
      const value = JSON.parse(values.template);
      if (!value || typeof value !== 'object') throw new Error();
    } catch {
      showConfigResult('请求体模板需要是有效的 JSON 对象或数组。', 'error');
      $('config-template').focus();
      return null;
    }
  }
  return values;
}

function showConfigResult(text, status = '') {
  const node = $('config-result');
  node.textContent = text;
  node.className = 'config-result ' + status;
  node.hidden = !text;
}

function configMatches(first, second) {
  return second && Object.keys(first).every(key => first[key] === second[key]);
}

async function testConnection() {
  const values = validateConfig();
  if (!values || testController) return;
  const controller = new AbortController();
  testController = controller;
  $('test-connection').disabled = true;
  showConfigResult('正在发送一条简短的测试消息…');
  const entry = newLog(values, null, true);
  const result = await invoke({ ...values, ...settings }, { signal: controller.signal, test: true, entry });
  if (testController !== controller) return;
  testController = null;
  $('test-connection').disabled = false;
  if (!configMatches(values, configValues())) {
    showConfigResult('');
    return;
  }
  if (result.state === 'success') testedConfig = values;
  if (result.state === 'error') testedConfig = null;
  if (configMatches(values, config)) {
    connection = result.state;
    renderConnection();
  }
  showConfigResult(result.state === 'success' ? '连接成功 · HTTP ' + result.status : result.error, result.state);
}

function saveNumber(id, key, fallback) {
  const input = $(id);
  const value = input.value === '' ? fallback : Math.max(Number(input.min),
    Math.min(Number(input.max), Math.round(input.valueAsNumber)));
  settings[key] = value;
  input.value = value ?? '';
  persist();
}

for (const node of document.querySelectorAll('[data-icon]')) icon(node);
for (const node of document.querySelectorAll('[data-config]')) node.addEventListener('click', openConfig);
for (const node of document.querySelectorAll('[data-close]')) node.addEventListener('click', () => $('config-dialog').close());
for (const node of document.querySelectorAll('[data-starter]')) node.addEventListener('click', () => {
  $('prompt').value = starters[node.dataset.starter];
  updateComposer();
  $('prompt').focus();
  const start = $('prompt').value.lastIndexOf('[');
  if (start >= 0) $('prompt').setSelectionRange(start, $('prompt').value.length);
});
$('new-session').addEventListener('click', async () => {
  if (activeDocument) await office?.showLibrary();
  switchSession(null);
  setChatExpanded(true);
  $('prompt').focus();
});
function toggleChat() {
  const open = $('chat-dock').hidden;
  setChatExpanded(open);
  if (open) $('prompt').focus();
  else ($('office-workspace').querySelector('.office-floating-ai .harness-agent') || $('open-chat')).focus();
}
$('chat-toggle').addEventListener('click', toggleChat);
$('open-chat').addEventListener('click', toggleChat);
$('close-chat').addEventListener('click', toggleChat);
$('chat-dock').addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) {
    event.stopPropagation();
    toggleChat();
  }
});
$('chat-document').addEventListener('click', () => {
  if (!activeDocument || currentSession()?.documentId !== activeDocument.id) return;
  const enabled = !agentAllowed(activeDocument);
  const key = activeDocument.permissionKey ?? activeDocument.id;
  documentPermissions.set(key, enabled);
  if (!enabled && activeRun?.sessionId === activeId) activeRun.controller.abort();
  updateDocumentPermission();
  persist();
});
$('new-file').addEventListener('click', async () => {
  setSidebar(false);
  (await loadOffice())?.openNewFile();
});
$('topbar-new-file')?.addEventListener('click', () => $('new-file').click());
$('team-space').addEventListener('click', async () => {
  setSidebar(false);
  (await loadOffice())?.openTeam();
  syncTopbarNav();
});
$('topbar-team-space')?.addEventListener('click', () => $('team-space').click());
$('all-files').addEventListener('click', async () => {
  setSidebar(false);
  $('file-search').value = '';
  (await loadOffice())?.showLibrary({ reset: true });
  syncTopbarNav();
});
for (const button of document.querySelectorAll('[data-library-scope]')) {
  button.addEventListener('click', async () => {
    setSidebar(false);
    await (await loadOffice())?.showCollection(button.dataset.libraryScope);
  });
}
$('topbar-all-files')?.addEventListener('click', () => $('all-files').click());
$('topbar-brand')?.addEventListener('click', () => $('all-files').click());
$('drawer-close').addEventListener('click', () => setSidebar(false));
$('drawer-backdrop').addEventListener('click', () => {
  setSidebar(false);
  $('sidebar-toggle').focus({preventScroll:true});
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || document.querySelector('dialog[open], [role="dialog"], [role="menu"]')) return;
  if ($('app').classList.contains('sidebar-open')) {
    setSidebar(false);
    $('sidebar-toggle')?.focus();
  } else if (!$('chat-dock').hidden && $('chat-dock').contains(document.activeElement)) {
    $('close-chat').click();
  } else if (!$('app').classList.contains('inspector-closed')) {
    setInspector(false);
    $('inspector-toggle').focus();
  }
});
$('file-search').addEventListener('input', async () => {
  const view = await loadOffice();
  view?.search($('file-search').value);
});
document.addEventListener('keydown', event => {
  if (event.isComposing || event.defaultPrevented || !(event.metaKey || event.ctrlKey) || document.querySelector('dialog[open]')) return;
  if (event.altKey && !event.shiftKey && event.code === 'KeyN' && !document.querySelector('.team-workspace:not([hidden])')) {
    event.preventDefault(); $('new-file').click(); return;
  }
  if (event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return;
  event.preventDefault();
  if ($('app').classList.contains('sidebar-open')) setSidebar(false);
  $('file-search').focus();
});
$('add-project').addEventListener('click', chooseProject);
$('project-select').addEventListener('change', event => {
  const id = event.currentTarget.value || null;
  switchSession(regularSession(id), id);
});
function updateSidebarControl() {
  const shell = $('app');
  const expanded = shell.classList.contains('sidebar-open');
  const toggle = $('sidebar-toggle');
  const label = expanded ? '收起菜单' : '菜单';
  toggle.setAttribute('aria-expanded', String(expanded));
  toggle.setAttribute('aria-label', expanded ? '收起导航菜单' : '展开导航菜单');
  toggle.dataset.tip = expanded ? '收起导航菜单' : '展开导航菜单';
  toggle.querySelector('.nav-switch-label').textContent = label;
  $('sidebar').inert = !expanded;
}
function initAppearance() {
  const dialog = $('appearance-dialog');
  const presets = [...dialog.querySelectorAll('input[name=page-theme]')];
  const accent = $('theme-accent'), canvas = $('theme-canvas');
  const inputs = { accent, canvas };
  const hex = [...dialog.querySelectorAll('input[data-hex]')];
  const sync = () => {
    const saved = document.documentElement.dataset;
    for (const item of presets) item.checked = item.value === saved.theme;
    $('custom-palette').hidden = saved.theme !== 'custom';
    accent.value = saved.customAccent;
    canvas.value = saved.customCanvas;
    for (const text of hex) if (text !== document.activeElement)
      text.value = inputs[text.dataset.hex].value.toUpperCase();
  };
  const apply = () => window.setTogedocAppearance('custom',accent.value,canvas.value);
  for (const item of presets) item.addEventListener('change', () => {
    if (item.checked) window.setTogedocAppearance(item.value);
  });
  for (const color of [accent,canvas]) color.addEventListener('input',apply);
  for (const text of hex) {
    text.addEventListener('input', () => {
      const value = text.value.trim().replace(/^#/, '');
      if (!/^[a-f0-9]{6}$/i.test(value)) return;
      inputs[text.dataset.hex].value = '#' + value;
      apply();
    });
    text.addEventListener('blur', () => { text.value = inputs[text.dataset.hex].value.toUpperCase(); });
    text.addEventListener('keydown', e => { if (e.key === 'Enter') text.blur(); });
  }
  window.addEventListener('togedoc-appearance',sync);
  for (const item of document.querySelectorAll('[data-appearance]')) item.addEventListener('click', () => {
    setSidebar(false);
    sync();
    if (!dialog.open) dialog.showModal();
  });
  dialog.querySelector('.dialog-header button').addEventListener('click', () => dialog.close());
  sync();
}
initAppearance();
function restoreSidebar(){
  $('app').classList.add('sidebar-collapsed');
  setSidebar(false);
}
restoreSidebar();
$('sidebar-toggle').addEventListener('click', () => {
  setSidebar(!$('app').classList.contains('sidebar-open'));
});
$('inspector-toggle').addEventListener('click', () => setInspector($('app').classList.contains('inspector-closed')));
mobile.addEventListener('change', () => {
  setSidebar(false);restoreSidebar();
  setInspector(false);
});
window.addEventListener('resize', updateComposer);
for (const node of document.querySelectorAll('[data-tab]')) {
  node.addEventListener('click', () => setTab(node.dataset.tab));
  node.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 'settings' : event.key === 'End' ? 'logs'
      : inspectorTab === 'settings' ? 'logs' : 'settings';
    setTab(next, true);
  });
}
$('prompt').addEventListener('input', updateComposer);
$('prompt').addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (!activeRun) $('composer').requestSubmit();
});
$('composer').addEventListener('submit', event => {
  event.preventDefault();
  submitMessage();
});
$('system-prompt').addEventListener('input', event => {
  settings.system = event.currentTarget.value;
  persist();
});
$('temperature').addEventListener('input', event => {
  settings.temperature = event.currentTarget.valueAsNumber;
  $('temperature-default').textContent = settings.temperature.toFixed(1);
  persist();
});
$('temperature-default').addEventListener('click', () => {
  settings.temperature = null;
  renderSettings();
  persist();
});
$('max-tokens').addEventListener('change', () => saveNumber('max-tokens', 'maxTokens', null));
$('timeout').addEventListener('change', () => saveNumber('timeout', 'timeout', 90));
$('stream').addEventListener('change', event => {
  settings.stream = event.currentTarget.checked;
  persist();
});
$('collapse-thinking').addEventListener('change', event => {
  settings.collapseThinking = event.currentTarget.checked;
  thinkingOpen.clear();
  renderMessages();
  persist();
});
$('thinking-mode').addEventListener('change', event => {
  settings.thinkingMode = event.currentTarget.value;
  persist();
});
$('reset').addEventListener('click', () => {
  settings = { ...defaultSettings, system: settings.system, collapseThinking: settings.collapseThinking,
    thinkingMode: settings.thinkingMode };
  renderSettings();
  persist();
  toast('已重置生成参数');
});
$('config-provider').addEventListener('change', event => {
  const current = $('config-url').value.trim();
  if (!current || Object.values(providers).some(provider => provider.url === current)) {
    $('config-url').value = providers[event.currentTarget.value].url;
  }
  updateConfigFields();
  scheduleModels({ reset: true });
});
$('config-url').addEventListener('input', () => scheduleModels({ reset: true }));
$('config-models-path').addEventListener('input', () => scheduleModels({ reset: true }));
$('config-key').addEventListener('input', () => {
  try { keyOrigin = apiUrl($('config-url').value, $('config-provider').value).origin; }
  catch { keyOrigin = null; }
  scheduleModels();
});
$('refresh-models').addEventListener('click', () => scheduleModels({ immediate: true }));
$('manual-model-button').addEventListener('click', () => {
  const open = $('manual-model').hidden;
  if (open && !$('manual-model').value) $('manual-model').value = $('config-model').value;
  setManualModel(open);
  if (open) $('manual-model').focus();
});
$('config-form').addEventListener('input', () => {
  if (!testController) showConfigResult('');
});
$('show-key').addEventListener('click', () => setPasswordVisible($('config-key').type === 'password'));
$('test-connection').addEventListener('click', testConnection);
$('config-form').addEventListener('submit', async event => {
  event.preventDefault();
  const values = validateConfig();
  if (!values) return;
  try {
    await saveModelKey(apiUrl(values.baseUrl, values.provider).origin, values.apiKey);
  } catch { showConfigResult('无法将 API Key 保存到本机，请检查系统安全存储。'); return; }
  connection = configMatches(values, testedConfig) ? 'success' : configMatches(values, config) ? connection : '';
  config = values;
  renderConnection();
  renderSettings();
  persist();
  $('config-dialog').close();
  toast('已保存 API 配置');
  $('prompt').focus();
});
$('config-dialog').addEventListener('close', () => {
  testController?.abort();
  testController = null;
  $('config-key').value = '';
  keyOrigin = null;
  cancelModelLoading();
  $('test-connection').disabled = false;
});

setInspector(false);
renderConnection();
renderSettings();
renderProjects();
renderSessions();
renderMessages(true);
setChatExpanded(false);
renderLogs();
updateComposer();
void loadOffice();
