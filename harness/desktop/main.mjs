import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, safeStorage, screen, session, shell } from 'electron';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import { readFile, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { useDesktopSessionStorage } from '../team-session-store.mjs';
import { loadTeamOrigin, serverInfo } from '../team-origin.mjs';
import { installContextMenu } from './context-menu.mjs';
import { handleRequest } from '../service.mjs';

const origin = 'harness://workbench';
const appUrl = origin + '/';
const auxiliaryUrl = origin + '/office-window.html';
const title = 'Togedoc Harness Community';
const auxiliary = new Map();
app.setName(title);
if (process.platform === 'win32') app.setAppUserModelId('org.togedoc.community.harness');
protocol.registerSchemesAsPrivileged([{
  scheme: 'harness',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
}]);

function createWindow() {
  const window = new BrowserWindow({
    title,
    width: 1280,
    height: 810,
    minWidth: 540,
    minHeight: 460,
    backgroundColor: '#fafbf8',
    show: false,
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
    },
  });
  installContextMenu(window);
  window.webContents.setWindowOpenHandler(({url}) => {
    const site = serverInfo().origin;
    const link = new URL(url);
    if (site && link.origin === site && !link.username && !link.password && link.pathname === '/api/auth/github/start')
      void shell.openExternal(link.href).catch(() => {});
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', event => {
    event.preventDefault();
    const link = new URL(event.url);
    if (link.protocol === 'https:' || link.protocol === 'http:') {
      void shell.openExternal(link.href).catch(() => {});
    }
  });
  window.once('ready-to-show', () => window.show());
  void window.loadURL(appUrl);
  return window;
}

function registerAuxiliary() {
  ipcMain.handle('aux:displays', event => {
    const parent = senderWindow(event);
    if (!parent) return [];
    const current = screen.getDisplayMatching(parent.getBounds()).id;
    return screen.getAllDisplays().map((display, index) => ({ id: String(display.id),
      label: display.label || '显示器 ' + (index + 1), current: display.id === current,
      width: display.size.width, height: display.size.height }));
  });
  ipcMain.handle('aux:open', (event, options) => {
    const owner = senderWindow(event);
    if (!owner || !['word', 'slide'].includes(options?.kind) || !options.state) return null;
    const selected = options.kind === 'slide' ? screen.getAllDisplays().find(display => String(display.id) === options.display) : null;
    if (options.kind === 'slide' && !selected) return null;
    const child = new BrowserWindow({
      title: String(options.name ?? '文档').slice(0, 140),
      ...(selected ? { ...selected.bounds, frame: false } : { width: 890, height: 720, minWidth: 480, minHeight: 380 }),
      show: false,
      backgroundColor: selected ? '#17231b' : '#eef1eb',
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true,
        preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)) },
    });
    const id = child.webContents.id;
    const record = { child, owner, kind: options.kind, state: options.state };
    auxiliary.set(id, record);
    installContextMenu(child);
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    child.webContents.on('will-navigate', event => event.preventDefault());
    child.once('ready-to-show', () => {
      if (selected) child.setFullScreen(true);
      child.show();
      if (selected && !owner.isDestroyed()) owner.focus();
    });
    child.once('closed', () => {
      auxiliary.delete(id);
      if (!owner.isDestroyed()) owner.webContents.send('aux:message', { id, action: 'closed' });
    });
    owner.once('closed', () => { if (record.kind === 'slide' && !child.isDestroyed()) child.close(); });
    void child.loadURL(auxiliaryUrl);
    return id;
  });
  ipcMain.handle('aux:state', event => {
    const record = auxiliary.get(event.sender.id);
    if (!record || event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== auxiliaryUrl) return null;
    return { kind: record.kind, state: record.state };
  });
  ipcMain.on('aux:update', (event, id, state) => {
    const record = auxiliary.get(id);
    if (!record || senderWindow(event) !== record.owner || !state) return;
    record.state = state;
    record.child.webContents.send('aux:message', { state });
  });
  ipcMain.on('aux:action', (event, action) => {
    const record = auxiliary.get(event.sender.id);
    if (!record || event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== auxiliaryUrl ||
        !['next', 'previous', 'close', 'scroll', 'jump'].includes(action?.kind)) return;
    if (!record.owner.isDestroyed()) record.owner.webContents.send('aux:message', { id: event.sender.id, ...action, action: action.kind });
  });
  ipcMain.on('aux:close', (event, id) => {
    const record = auxiliary.get(id);
    if (record && senderWindow(event) === record.owner) record.child.close();
  });
  ipcMain.on('aux:arrange', (event, mode) => {
    const owner = senderWindow(event);
    if (!owner) return;
    const windows = [owner, ...Array.from(auxiliary.values()).filter(item => item.owner === owner && item.kind === 'word').map(item => item.child)];
    if (windows.length < 2) return;
    const area = screen.getDisplayMatching(owner.getBounds()).workArea;
    for (const [index, item] of windows.entries()) {
      if (mode === 'vertical') {
        const height = Math.round(area.height / windows.length);
        item.setBounds({ x: area.x, y: area.y + index * height, width: area.width, height });
      } else if (mode === 'cascade') {
        const offset = Math.min(index * 38, 160);
        item.setBounds({ x: area.x + offset, y: area.y + offset, width: Math.round(area.width * .72), height: Math.round(area.height * .73) });
      } else {
        const width = Math.round(area.width / windows.length);
        item.setBounds({ x: area.x + index * width, y: area.y, width, height: area.height });
      }
    }
  });
}

function installMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: process.platform === 'darwin' ? title : '文件',
      submenu: [
        ...(process.platform === 'darwin' ? [{ role: 'about', label: '关于 ' + title }] : []),
        {
          label: 'API 配置…', accelerator: 'CmdOrCtrl+,',
          click: (_, window) => {
            if (window?.webContents.getURL() === appUrl) {
              void window.webContents.executeJavaScript('document.querySelector("#connection-status").click()').catch(() => {});
            }
          },
        },
        { type: 'separator' },
        ...(process.platform === 'darwin' ? [
          { role: 'hide', label: '隐藏 ' + title }, { role: 'hideOthers', label: '隐藏其他' },
          { role: 'unhide', label: '全部显示' }, { type: 'separator' },
        ] : []),
        { role: 'quit', label: '退出 ' + title },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' }, { role: 'redo', label: '重做', accelerator: process.platform === 'win32' ? 'Ctrl+Y' : 'CmdOrCtrl+Shift+Z' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' },
      ],
    },
    { role: 'windowMenu', label: '窗口' },
  ]));
}

function allowsWorkbenchPermission(contents, permission, details) {
  return contents?.getURL() === appUrl && details.isMainFrame === true &&
    ['clipboard-sanitized-write', 'display-capture'].includes(permission);
}

function senderWindow(event) {
  if (event.senderFrame !== event.sender.mainFrame || event.senderFrame?.url !== appUrl) return null;
  return BrowserWindow.fromWebContents(event.sender);
}

async function saveOfficeFile(event, name, bytes, folder) {
  const window = senderWindow(event);
  const extension = typeof name === 'string' ? extname(name).slice(1) : '';
  if (!window || typeof name !== 'string' || !name || name === '.' || name === '..' || name !== basename(name) || /[\\\x00-\x1f]/.test(name) ||
      !(bytes instanceof ArrayBuffer) || bytes.byteLength > 100 * 1024 * 1024) return { error: '文件数据或格式无效。' };
  const defaultPath = typeof folder === 'string' && isAbsolute(folder) ? join(folder, name) : name;
  const result = await dialog.showSaveDialog(window, { title: '导出文档', defaultPath,
    filters: /^[a-zA-Z0-9]{1,12}$/.test(extension) ? [{ name: extension.toUpperCase(), extensions: [extension] }] : [] });
  if (result.canceled || !result.filePath) return { saved: false };
  let temporary;
  try {
    temporary = await mkdtemp(join(dirname(result.filePath), '.togedoc-export-'));
    const output = join(temporary, name);
    await writeFile(output, Buffer.from(bytes));
    await rename(output, result.filePath);
    return { saved: true };
  } catch {
    return { error: '无法写入所选位置，请检查文件夹权限。' };
  } finally {
    if (temporary) await rm(temporary, { recursive: true, force: true }).catch(() => {});
  }
}

function receiveLaunch(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('togedoc-community://open/')) return;
  let link;
  try { link = new URL(raw); } catch { return; }
  const id = link.pathname.slice(1);
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) return;
  void app.whenReady().then(async () => {
    const main = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().startsWith(appUrl));
    if (main) {
      if (main.isMinimized()) main.restore();
      main.show();
      main.focus();
    }
    await loadTeamOrigin(app.getPath('userData'));
    const site = serverInfo().origin;
    // A website may request focus, but can never select a server or supply a callback URL.
    if (!site || link.searchParams.get('site') !== site) return;
    await fetch(site + '/api/auth/desktop-opened', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(7000),
      headers: { 'Content-Type': 'application/json', Origin: site },
      body: JSON.stringify({ id }),
    });
  }).catch(() => {});
}
app.on('open-url',(event,url)=>{event.preventDefault();receiveLaunch(url);});
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    argv.forEach(receiveLaunch);
    const window = BrowserWindow.getAllWindows()[0];
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(() => {
    if (app.isPackaged) app.setAsDefaultProtocolClient('togedoc-community');
    void loadTeamOrigin(app.getPath('userData')).catch(() => {});
    process.argv.forEach(receiveLaunch);
    useDesktopSessionStorage(app.getPath('userData'), safeStorage);
    const keyFile = join(app.getPath('userData'), 'model-key.enc');
    ipcMain.handle('model-key:read', async (event, origin) => {
      if (!senderWindow(event)) throw new Error('窗口无权读取密钥');
      try {
        const record = JSON.parse(safeStorage.decryptString(await readFile(keyFile)));
        return record.origin === origin ? record.key : '';
      } catch (error) {
        if (error.code === 'ENOENT') return '';
        throw new Error('无法解锁本机保存的 API Key');
      }
    });
    ipcMain.handle('model-key:save', async (event, origin, key) => {
      if (!senderWindow(event) || typeof key !== 'string' || key.length > 4096) throw new Error('密钥参数无效');
      if (!key) return rm(keyFile, { force: true });
      if (!/^https?:$/.test(new URL(origin).protocol) || new URL(origin).origin !== origin) throw new Error('服务地址无效');
      if (!safeStorage.isEncryptionAvailable()) throw new Error('本机安全存储不可用');
      const data = safeStorage.encryptString(JSON.stringify({ origin, key }));
      const dir = await mkdtemp(join(app.getPath('userData'), 'model-key-'));
      try {
        const temp = join(dir, 'key');
        await writeFile(temp, data, { mode: 0o600 });
        await rename(temp, keyFile);
      } finally { await rm(dir, { recursive: true, force: true }); }
    });
    registerAuxiliary();
    ipcMain.handle('project:choose-folder', async event => {
      const window = senderWindow(event);
      if (!window) return null;
      const result = await dialog.showOpenDialog(window, { title: '选择项目文件夹', properties: ['openDirectory'] });
      const path = result.filePaths[0];
      return result.canceled || !path ? null : { path, name: basename(path) || path };
    });
    ipcMain.handle('text:clipboard', (event, op) => {
      if (event.senderFrame !== event.sender.mainFrame || ![appUrl,auxiliaryUrl].includes(event.senderFrame.url) ||
          !BrowserWindow.fromWebContents(event.sender)?.isFocused()) return;
      if (op === 'copy') event.sender.copy();
      if (op === 'cut') event.sender.cut();
      if (op === 'paste') event.sender.pasteAndMatchStyle();
    });
    ipcMain.handle('office:save-file', saveOfficeFile);
    session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
      allowsWorkbenchPermission(contents, permission, details));
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) =>
      callback(allowsWorkbenchPermission(contents, permission, details)));
    session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => callback(null), { useSystemPicker: true });
    // Chromium omits Origin on POSTs to this private application scheme.
    protocol.handle('harness', request => handleRequest(request, origin, { allowMissingOrigin: true }));
    installMenu();
    createWindow();
    app.on('activate', () => {
      if (!BrowserWindow.getAllWindows().length) createWindow();
    });
  });
}
