import { Menu } from 'electron';

const labels = {
  newFile: '新建文件…', importFile: '导入文件…', openFile: '打开文件', copyName: '复制文件名', exportFile: '导出文件…', deleteFile: '删除文件…',
  undo: '撤销', redo: '重做', bold: '加粗', italic: '斜体',
  editTopic: '编辑主题文字', addTopic: '添加子主题',
};

export function installContextMenu(window) {
  const contents = window.webContents;
  let request = 0;
  contents.on('context-menu', async (event, params) => {
    event.preventDefault();
    const ticket = ++request;
    const frame = params.frame;
    if (!frame || frame !== contents.mainFrame) return;
    if (await frame.executeJavaScript('Boolean(document.querySelector(".togedoc-edit-menu"))').catch(() => false)) return;
    const state = await frame.executeJavaScript('window.harnessMenuState?.()').catch(() => null);
    if (window.isDestroyed() || ticket !== request) return;

    const actions = state?.actions ?? {};
    const flags = params.editFlags;
    const editable = params.isEditable;
    const password = params.formControlType === 'input-password';
    const native = (label, command, enabled, accelerator) => ({
      label, enabled, accelerator,
      click: () => { if (!contents.isDestroyed()) contents[command](); },
    });
    function custom(name, accelerator) {
      return {
        label: labels[name], enabled: actions[name] === true, accelerator,
        click: () => {
          if (!contents.isDestroyed()) contents.send('context:choose', state.generation, name);
        },
      };
    }
    const redoKey = process.platform === 'win32' ? 'Ctrl+Y' : 'CmdOrCtrl+Shift+Z';
    const groups = [];
    function appendCustom(names) {
      const items = names.filter(name => Object.hasOwn(actions, name)).map(name => custom(name));
      if (items.length) groups.push(items);
    }

    appendCustom(['newFile', 'importFile']);
    appendCustom(['openFile', 'copyName', 'exportFile']);
    appendCustom(['deleteFile']);
    appendCustom(['editTopic', 'addTopic']);
    if (editable) {
      groups.push([
        Object.hasOwn(actions, 'undo') ? custom('undo', 'CmdOrCtrl+Z') : native('撤销', 'undo', flags.canUndo, 'CmdOrCtrl+Z'),
        Object.hasOwn(actions, 'redo') ? custom('redo', redoKey) : native('重做', 'redo', flags.canRedo, redoKey),
      ]);
    }
    // Non-text items with their own menu don't need unrelated clipboard items.
    if (editable || params.selectionText || !groups.length) {
      const edit = [];
      if (editable && !password) edit.push(native('剪切', 'cut', flags.canCut, 'CmdOrCtrl+X'));
      if (!password) edit.push(native('复制', 'copy', flags.canCopy, 'CmdOrCtrl+C'));
      if (editable) {
        edit.push(native('粘贴', 'paste', flags.canPaste, 'CmdOrCtrl+V'));
        if (params.formControlType === 'none') edit.push(native('粘贴为纯文本', 'pasteAndMatchStyle', flags.canPaste));
      }
      if (edit.length) groups.push(edit);
      if (params.hasImageContents) {
        groups.push([{ label: '复制图片', click: () => {
          if (!contents.isDestroyed()) contents.copyImageAt(params.x, params.y);
        } }]);
      }
      appendCustom(['bold', 'italic']);
      groups.push([native('全选', 'selectAll', flags.canSelectAll, 'CmdOrCtrl+A')]);
    }
    const template = groups.flatMap((items, i) => i ? [{ type: 'separator' }, ...items] : items);
    Menu.buildFromTemplate([{ label:'Togedoc 文档操作', enabled:false },{ type:'separator' },...template]).popup({ window, x: params.x, y: params.y, sourceType: params.menuSourceType });
  });
}
