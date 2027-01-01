// Bind commands to the node that owns them. Text editors use text-menu.mjs,
// which preserves focus during inline editing.
const actions = {
  newFile: ['新建文件', 'add', 1], importFile: ['导入文件', 'import', 1],
  openFile: ['打开', 'open', 1], copyName: ['复制文件名', 'copy', 2],
  exportFile: ['导出文件', 'export', 2], deleteFile: ['移入回收站', 'trash', 3],
  undo: ['撤销', 'undo', 1], redo: ['重做', 'redo', 1],
  bold: ['加粗', 'bold', 2], italic: ['斜体', 'italic', 2],
  editTopic: ['编辑主题文字', 'edit', 1], addTopic: ['添加子主题', 'add', 1],
  addSibling: ['添加同级主题', 'sibling', 1], copyBranch: ['复制整个分支', 'copy', 1],
  taskStatus: ['切换任务完成状态', 'validation', 2], focusBranch: ['专注所选分支', 'focus', 2],
  topicNote: ['编辑主题备注与链接', 'note', 2], deleteBranch: ['删除分支', 'trash', 3],
  editObject: ['编辑对象属性', 'edit', 1], selectObjects: ['全选本页对象', 'select', 1],
  copyObject: ['复制对象', 'copy', 2], removeObject: ['删除对象', 'trash', 3],
  addSlide: ['新建幻灯片', 'add', 1], duplicateSlide: ['复制幻灯片', 'copy', 1],
  moveUp: ['上移', 'up', 2], moveDown: ['下移', 'down', 2],
  removeSlide: ['删除幻灯片', 'trash', 3],
};
export function contextActions(node, getActions) {
  function show(event) {
    if (event.target.closest('input,textarea,select,[contenteditable],[role=menu]')) return;
    if (node.closest('[inert]') || !node.isConnected) return;
    const provided = getActions();
    const items = Object.entries(provided).filter(([name])=>Object.hasOwn(actions,name)).map(([name,run])=>{
      const [label,icon,section] = actions[name];
      return { label, icon, section, run, danger:icon === 'trash' };
    });
    if (!items.length) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = node.getBoundingClientRect();
    const point = {x:event.clientX || rect.left+10, y:event.clientY || rect.top+10};
    document.dispatchEvent(new CustomEvent('togedoc:commands', {detail: {field:node,point,items}}));
  }
  node.addEventListener('contextmenu',show);
  node.addEventListener('keydown', e => {
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) show(e);
  });
}
