import { el, field, selectOptions, iconAction } from './ui.mjs';

const sorting = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const key = 'togedoc-harness-library-';
export function libraryLayout() {
  return { sort: localStorage.getItem(key+'sort') === 'name' ? 'name' : 'updated',
    view: localStorage.getItem(key+'view') === 'list' ? 'list' : 'grid' };
}
export function sortedFiles(files) {
  const byName = libraryLayout().sort === 'name';
  const modified = f => Number(new Date(f.updated_at || f.updated || 0)) || 0;
  return [...files].sort((a,b) => (byName ? 0 : modified(b)-modified(a)) || sorting.compare(a.name,b.name));
}
export function libraryControls(redraw) {
  const bar = el('div','library-controls');
  const sort = field('select','文件排序');
  const {sort: order, view} = libraryLayout();
  selectOptions(sort,[['updated','最近修改'],['name','名称排序']],order);
  sort.onchange = () => { localStorage.setItem(key+'sort',sort.value); redraw(); };
  bar.append(sort);
  for (const [value, label, icon] of [['grid','卡片视图','grid'],['list','列表视图','list']]) {
    const button = iconAction(icon,label,() => {
      localStorage.setItem(key+'view',value);
      redraw();
      const area = document.querySelector('.team-workspace:not([hidden])') || document.querySelector('.office-library');
      area?.querySelector('[data-view-mode="'+value+'"]')?.focus({ preventScroll:true });
    });
    button.dataset.viewMode = value;
    button.setAttribute('aria-pressed',String(view === value));
    bar.append(button);
  }
  return bar;
}
