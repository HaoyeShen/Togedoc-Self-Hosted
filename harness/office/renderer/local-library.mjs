import { action, el, editDialog, field, iconAction, selectField } from './ui.mjs';
import { libraryControls, libraryLayout, sortedFiles } from './library-controls.mjs';
import { thumbnail } from './library-preview.mjs';
import { formats, cleanName } from '../model.mjs';

const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
const categories = [['all', '全部文件'], ['word','文档'], ['sheet','表格'], ['slide','演示文稿'], ['mind','思维导图'], ['board','白板'], ['python','Python']];
const titles = { all: '我的文件', favorite: '我的收藏', trash: '回收站' };
const folder = f => f.type === 'folder';
const parent = f => f.folderId || '';
const viewable = f => folder(f) || Object.hasOwn(formats, f.type);

export function localLibrary({ host, getFiles, getProject, transact, open, create, upload, download, rename, removed, icon, fileIcon, toast, createFile }) {
  let section, scope = 'all', folderId = '', kind = 'all', query = '';
  const validFolders = () => getFiles().filter(f => folder(f) && !f.trashedAt);
  const pathTo = id => {
    const path = [], seen = new Set();
    const lookup = new Map(validFolders().map(f => [f.id, f]));
    while (id && lookup.has(id) && !seen.has(id)) {
      seen.add(id);
      const item = lookup.get(id);
      path.unshift(item);
      id = parent(item);
    }
    return path;
  };
  function navigate(id = '', next = 'all') {
    folderId = id;
    scope = next;
    query = '';
    kind = 'all';
    document.getElementById('file-search').value = '';
    render();
  }
  function iconButton(label, name, callback, style = '') {
    const button = action(label, callback, 'office-button ' + style);
    button.setAttribute('aria-label',label);
    button.prepend(icon(el('span'), name));
    return button;
  }
  async function commit(work, after) {
    const project = getProject().id;
    try {
      await transact('readwrite', work);
      if (getProject().id === project) { after(); render(); }
    } catch { toast('文件操作失败，请重试。'); }
  }
  function change(file, changes, message = '') {
    const next = { ...file, ...changes };
    return commit(store => store.put(next), () => {
      Object.assign(file, changes);
      if (changes.name && !folder(file)) rename(file);
      if (message) toast(message);
    });
  }
  function createFolder() {
    const title = field('input', '文件夹名称');
    title.placeholder = '输入文件夹名称';
    title.required = true;
    title.maxLength = 120;
    editDialog(host, '新建文件夹', [['文件夹名称', title]], () => {
      const name = cleanName(title.value, '');
      if (!name) return '请填写文件夹名称。';
      if (validFolders().some(item => parent(item) === folderId && item.name === name)) return '同名文件夹已存在。';
      const item = { id: crypto.randomUUID(), name, type: 'folder', folderId, updated: Date.now(), projectId: getProject().id };
      void commit(store => store.add(item), () => {
        getFiles().push(item);
        navigate(folderId);
      });
    }, '创建文件夹');
  }
  function renameFile(file) {
    const name = field('input', '新名称', file.name);
    name.maxLength = 120;
    editDialog(host, '重命名', [['新名称', name]], () => {
      if (!name.value.trim()) return '请填写新名称。';
      void change(file, { name: cleanName(name.value), updated: Date.now() }, '名称已更新');
    }, '保存');
    name.select();
  }
  function moveFile(file) {
    const entries = validFolders().filter(item => !pathTo(item.id).some(f => f.id === file.id));
    const list = selectField('目标文件夹', [['','我的文件'], ...entries.map(item => [item.id, pathTo(item.id).map(f => f.name).join(' / ')])], parent(file));
    for (const option of list.options) if (option.value) option.dataset.i18nSkip = '';
    editDialog(host, '移动到', [['目标文件夹', list]], () => {
      void change(file, { folderId: list.value }, '已移动到所选位置');
    }, '移动');
  }
  function trash(file) {
    if (folder(file) && getFiles().some(f => !f.trashedAt && parent(f) === file.id)) {
      toast('请先移出文件夹中的内容。');
      return;
    }
    return change(file, { trashedAt: Date.now() }, '已移入回收站，可在回收站中恢复');
  }
  function purge(file) {
    const dialog = editDialog(host, '永久删除', [], () => {
      void commit(store => store.delete(file.id), () => {
        const files = getFiles(), pos = files.indexOf(file);
        if (pos >= 0) files.splice(pos, 1);
        if (!folder(file)) removed(file);
        toast('文件已永久删除');
      });
    }, '永久删除');
    dialog.status.textContent = '将永久删除「' + file.name + '」，此操作无法撤销。';
    dialog.buttons.querySelector('button').focus();
  }
  function restore(file) {
    const id = validFolders().some(f => f.id === parent(file)) ? parent(file) : '';
    void change(file, { trashedAt: null, folderId: id }, '已恢复到' + (id ? '原文件夹' : '我的文件'));
  }
  function star(file) { return change(file, { favorite: !file.favorite }); }
  function menu(file, button, event) {
    const items = [];
    function entry(label, icon, section, run) {
      items.push({label,icon,section,run,danger:icon === 'trash'});
    }
    if (file.trashedAt) {
      entry('恢复文件','undo',1,()=>restore(file));
      entry('永久删除','trash',2,()=>purge(file));
    } else {
      entry('打开','open',1,()=>folder(file) ? navigate(file.id) : open(file));
      entry('重命名','edit',1,()=>renameFile(file));
      entry('移动到','folder',1,()=>moveFile(file));
      entry(file.favorite ? '取消收藏' : '收藏','star',1,()=>star(file));
      if (!folder(file)) {
        entry('创建副本','copy',2,()=>createFile(file.type, structuredClone(file.content),
          cleanName(file.name + ' 副本'), file.projectId, '', { folderId: parent(file) }).catch(e=>toast(e.message)));
        entry('导出文件','export',2,()=>download(file));
        entry('上传到云端或团队','import',2,()=>upload(file));
      }
      entry('移入回收站','trash',3,()=>trash(file));
    }
    const point = event && {x:event.clientX,y:event.clientY};
    document.dispatchEvent(new CustomEvent('togedoc:commands',{detail:{field:button,point,items}}));
  }
  function row(file, grid) {
    const isFolder = folder(file);
    const node = el('div', isFolder ? 'library-folder' : 'office-file-row');
    const access = action('', () => {
      if (file.trashedAt) restore(file);
      else if (isFolder) navigate(file.id);
      else open(file);
    }, 'office-file-open');
    const kind = isFolder ? '文件夹' : formats[file.type].extension.toUpperCase();
    access.setAttribute('aria-label', (file.trashedAt ? '恢复 ' : '') + file.name + ' ' + kind);
    const name = el('strong','',file.name);
    name.title = file.name;
    if (grid && !isFolder) access.append(thumbnail(file, fileIcon));
    const details = el('span', 'library-identity');
    const caption = el('span','library-caption');
    caption.append(name);
    const stamp = date.format(file.trashedAt || file.updated);
    if (isFolder) {
      const count = getFiles().filter(f => !f.trashedAt && parent(f) === file.id).length;
      caption.append(el('small','', count + ' 个文件'));
    } else if (grid) caption.append(el('small','', stamp));
    details.append(fileIcon(file.type), caption);
    access.append(details);
    const tools = el('div', 'library-row-tools');
    const options = iconAction('more', file.name + '的更多操作', () => menu(file, options));
    options.setAttribute('aria-haspopup','menu');
    if (!file.trashedAt) {
      const favorite = iconAction('star', (file.favorite ? '取消收藏 ' : '收藏 ') + file.name, () => star(file), 'favorite-toggle');
      favorite.setAttribute('aria-pressed', String(Boolean(file.favorite)));
      tools.append(favorite);
    } else tools.append(iconAction('undo', '恢复 ' + file.name, () => restore(file)));
    tools.append(options);
    node.append(access);
    if (!isFolder && !grid) node.append(el('span','office-file-kind',kind),el('time','',stamp));
    node.append(tools);
    node.addEventListener('contextmenu',event => {
      event.preventDefault();
      event.stopPropagation();
      menu(file, options, event);
    });
    node.addEventListener('keydown',event => {
      if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return;
      event.preventDefault();
      event.stopPropagation();
      menu(file, options);
    });
    return node;
  }
  function render() {
    if (!section || !section.isConnected) return;
    const home = !folderId && !query && scope === 'all';
    for (const el of host.querySelectorAll(':scope > .workspace-hero, :scope > .create-section')) el.hidden = !home;
    const files = getFiles();
    const visible = sortedFiles(files.filter(f => {
      if (!viewable(f)) return false;
      if ((scope === 'trash') !== Boolean(f.trashedAt)) return false;
      if (scope === 'favorite' && !f.favorite) return false;
      if (scope === 'all' && !query && parent(f) !== folderId) return false;
      return (kind === 'all' || f.type === kind) && f.name.toLocaleLowerCase().includes(query);
    }));
    const heading = el('div','library-heading');
    const trail = el('div','library-trail');
    const path = pathTo(folderId);
    if (path.length && !query) {
      trail.append(action('我的文件', () => navigate(), 'folder-up'));
      for (const item of path.slice(0,-1)) trail.append(icon(el('span'),'chevron-right'),action(item.name, () => navigate(item.id),'folder-up'));
      trail.append(icon(el('span'),'chevron-right'));
    }
    const h = el('h2','',query ? '搜索结果' : path.at(-1)?.name || titles[scope]);
    if (path.length && !query) h.dataset.i18nSkip = '';
    h.append(el('span','office-file-count',visible.length));
    trail.append(h);
    heading.append(trail);
    if (scope !== 'trash') {
      const buttons = el('div','library-actions');
      buttons.append(iconAction('folder-plus','新建文件夹',createFolder), iconButton('导入文件','upload', () => upload()), iconButton('新建','plus',create,'primary'));
      heading.append(buttons);
    }
    const controls = el('div','office-section-heading library-filter-line');
    const tabs = el('div','office-file-filters');
    tabs.setAttribute('role','group');
    tabs.setAttribute('aria-label','文件类型');
    for (const [id,label] of categories) {
      const tab = action(label, () => {
        kind = id;
        render();
        section.querySelector('[data-filter="' + id + '"]')?.focus({ preventScroll:true });
      }, 'office-file-filter');
      tab.dataset.filter = id;
      tab.setAttribute('aria-pressed', String(kind === id));
      tabs.append(tab);
    }
    const sort = libraryControls(render);
    const view = selectField('文件范围', [['all','全部位置'],['favorite','我的收藏'],['trash','回收站']],scope);
    view.onchange = () => navigate('',view.value);
    sort.prepend(view);
    controls.append(tabs,sort);
    const grid = libraryLayout().view === 'grid';
    const list = el('div','office-file-list');
    list.dataset.view = grid ? 'grid' : 'list';
    const folders = el('div','library-folders');
    for (const file of visible.filter(folder)) folders.append(row(file, false));
    const docs = visible.filter(f => !folder(f));
    if (docs.length && !grid) {
      const labels = el('div', 'office-file-table-head');
      labels.append(...['名称','格式', scope === 'trash' ? '删除时间' : '最近修改',''].map(t => el('span','',t)));
      list.append(labels);
    }
    for (const file of docs) list.append(row(file, grid));
    section.replaceChildren(heading,controls);
    if (folders.childElementCount) section.append(folders);
    if (docs.length) section.append(list);
    if (!visible.length) {
      const empty = el('div','office-files-empty studio-empty');
      const art = el('div','empty-art');
      const img = el('img','empty-art-img');
      img.alt = '';
      img.srcset = '/assets/optimized/empty-studio.webp 1x';
      img.src = '/assets/empty-studio.jpg';
      art.append(img);
      const noMatch = query || kind !== 'all';
      const title = noMatch ? '没有符合条件的文件' : scope === 'favorite' ? '暂无收藏' : scope === 'trash' ? '回收站为空' : folderId ? '文件夹为空' : '开始你的第一个文档';
      const description = noMatch ? '试试其他关键词或文件类型。' : scope === 'favorite' ? '点击文件旁的星标，即可在这里找到它。' : scope === 'trash' ? '移入回收站的文件可以在这里恢复。' : '选择上方的文件类型，或将本机文件拖到这里。';
      empty.append(art,el('h3','',title),el('p','',description));
      section.append(empty);
    }
  }
  return {
    mount(target) { section = target; render(); },
    refresh: render,
    get folderId() { return folderId; },
    reset() { folderId = ''; scope = 'all'; query = ''; kind = 'all'; },
    search(value) { query = value.trim().toLocaleLowerCase(); render(); },
    show(next) { navigate('', next); section?.scrollIntoView({ block:'start' }); },
    createFolder,
  };
}
