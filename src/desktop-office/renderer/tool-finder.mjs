import { action, el, field, iconAction } from './ui.mjs';

// Discover real commands on each invocation. This preserves selection-specific
// enablement, the current UI language, custom pickers and the existing handlers.
export function toolFinder(host, toolbar) {
  const trigger = iconAction('tool-finder','查找工具',open,'office-tool-finder');
  trigger.append(el('span','', '查找工具'));
  trigger.setAttribute('aria-keyshortcuts','Alt+/');
  trigger.setAttribute('aria-haspopup','dialog');
  const sections = toolbar.querySelector('.office-ribbon-sections');
  const buttons = [...sections.querySelectorAll('.office-ribbon-section')];
  sections.prepend(trigger);
  const controller = new AbortController();
  host.addEventListener('keydown',event => {
    if (event.isComposing || !event.altKey || event.code !== 'Slash' || event.ctrlKey || event.metaKey ||
        event.target.closest('dialog,[inert]') || active()) return;
    event.preventDefault();
    open();
  }, {signal:controller.signal});
  function active() { return host.querySelector('dialog[open]'); }
  function open() {
    if (active() || !toolbar.isConnected || host.closest('[inert]')) return;
    const popup = el('dialog','office-edit-dialog office-finder-dialog');
    popup.setAttribute('aria-label','查找工具');
    const q = field('input','搜索工具名称或分类');
    q.placeholder = '搜索工具名称或分类';
    q.autocomplete = 'off';
    const header = el('div','office-finder-heading');
    const count = el('span','office-count');
    const title = el('h3','','查找工具');
    title.append(count);
    header.append(title,iconAction('close','关闭',() => popup.close()));
    const list = el('div','office-finder-results');
    list.setAttribute('aria-label','工具列表');
    const commands = [];
    toolbar.querySelectorAll('.office-tool-page').forEach((panel,i) => {
      for (const control of panel.querySelectorAll('button.office-icon-action, .office-icon-control')) {
        const target = control.matches('button') ? control : control.querySelector('input,select');
        const hidden = control.closest('[hidden]');
        if (!target || target.hidden || hidden && hidden !== panel) continue;
        const name = target.getAttribute('aria-label') || control.title;
        const category = buttons[i].textContent.trim();
        const icon = control.querySelector('.office-tool-icon');
        if (!name || !icon) continue;
        const hint = target.matches('select') ? [...target.options].map(option => option.textContent).join(' ') : '';
        commands.push({name,category,i,target,control,icon,search:(name+' '+category+' '+hint).toLocaleLowerCase()});
      }
    });
    function run(command) {
      if (command.target.disabled || !command.target.isConnected) return;
      popup.close();
      buttons[command.i].click();
      command.control.scrollIntoView({block:'nearest',inline:'nearest'});
      command.target.focus({preventScroll:true});
      command.target.click();
    }
    function render() {
      const parts = q.value.toLocaleLowerCase().trim().split(/\s+/);
      const hits = commands.filter(command => parts.every(part => command.search.includes(part)));
      count.textContent = String(hits.length);
      const rows = hits.map(command => {
        const item = action('',() => run(command),'office-finder-result');
        item.disabled = command.target.disabled;
        item.setAttribute('aria-label',command.name);
        item.dataset.i18nSkip = '';
        item.append(command.icon.cloneNode(true),el('span','',command.name),el('small','',command.category));
        return item;
      });
      list.replaceChildren(...rows);
      if (!rows.length) list.append(el('p','office-muted','未找到匹配的工具。'));
      list.scrollTop = 0;
    }
    q.oninput = render;
    popup.onkeydown = event => {
      if (event.isComposing) return;
      const rows = [...list.querySelectorAll('button:enabled')];
      if (event.key === 'Enter' && event.target === q) {
        event.preventDefault();
        if (q.value.trim()) rows[0]?.click();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const i = rows.indexOf(document.activeElement);
        const next = event.key === 'ArrowDown' ? i+1 : i < 0 ? rows.length-1 : i-1;
        (rows[next] ?? q).focus();
      }
    };
    popup.append(header,q,list);
    render();
    popup.addEventListener('close',() => popup.remove(),{once:true});
    host.append(popup);
    popup.showModal();
    q.focus();
  }
  return () => controller.abort();
}
