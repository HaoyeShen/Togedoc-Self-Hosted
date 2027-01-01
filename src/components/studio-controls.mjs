// Native form elements still own validation, focus, the accessible name and
// the submitted value. Only the option surface and the color chooser are drawn
// here, including for controls inserted by lazy editors and native <dialog>s.
const pickers = 'select, input[type=color]';
const popupNodes = '.studio-popup, .workspace-menu, .library-popup, .togedoc-edit-menu, [role=menu], [role=listbox]';
const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
let active;
let serial = 0;
let touch;
let swallowed;
let press;
const max = (x, lo, hi) => Math.max(lo, Math.min(x, hi));

export function controlElement(tag, className, text) {
  const item = document.createElement(tag);
  item.className = className;
  if (text != null) item.textContent = text;
  return item;
}
const el = controlElement;
export function dismissSurface() { active?.close(); }
function rectOf(field) {
  const anchor = field.closest('.office-icon-control,.team-picker,.office-tool-page-select') || field;
  return anchor.getBoundingClientRect();
}
function place(entry) {
  const { panel, field, point } = entry;
  const view = window.visualViewport;
  const left = (view?.offsetLeft || 0) + 8, top = (view?.offsetTop || 0) + 8;
  const width = (view?.width || innerWidth) - 16, height = (view?.height || innerHeight) - 16;
  const rect = rectOf(field);
  const below = top + height - rect.bottom - 6;
  const above = rect.top - 6 - top;
  panel.style.maxWidth = Math.max(1, width) + 'px';
  panel.style.maxHeight = Math.max(1, Math.min(entry.limit, height)) + 'px';
  if (!point && panel.getAttribute('role') === 'listbox') panel.style.minWidth = Math.min(Math.max(rect.width, 152), width) + 'px';
  const flip = point ? point.y + panel.offsetHeight > top + height : panel.offsetHeight > below && above > below;
  if (!point && Math.max(above,below) >= 112 && panel.offsetHeight > Math.max(above,below))
    panel.style.maxHeight = Math.floor(Math.max(above,below)) + 'px';
  const x = point?.x ?? rect.left;
  const y = point ? point.y + (flip ? -panel.offsetHeight : 0) : flip ? rect.top - panel.offsetHeight - 6 : rect.bottom + 6;
  const px = max(x, left, left + width - panel.offsetWidth), py = max(y, top, top + height - panel.offsetHeight);
  panel.style.left = Math.round(px) + 'px';
  panel.style.top = Math.round(py) + 'px';
  panel.style.transformOrigin = max(x - px + 12, 0, panel.offsetWidth) + 'px ' + (flip ? '100%' : '0%');
}

export function surface(field, panel, { point, limit = 384, onKey, onClose, hold = false, expanded = false } = {}) {
  dismissSurface();
  const previously = new Map();
  const remember = (name, value) => {
    if (!previously.has(name)) previously.set(name, field.getAttribute(name));
    if (value == null) field.removeAttribute(name);
    else field.setAttribute(name, String(value));
  };
  panel.classList.add('studio-popup');
  panel.id = 'studio-surface-' + (++serial);
  // The browser can deliver an already-finished scroll after contextmenu.
  // Only dismiss for movement that occurs after the surface was anchored.
  const offsets = new Map();
  for (let p = field; p; p = p.parentElement) offsets.set(p,[p.scrollLeft,p.scrollTop]);
  const entry = { field, panel, point, limit, onKey, remember, hold, offsets, place: () => place(entry), close(restore = false) {
    if (active !== entry) return;
    active = undefined;
    observer.disconnect();
    if (panel.hasAttribute('popover') && panel.matches(':popover-open')) panel.hidePopover();
    panel.remove();
    for (const [name,value] of previously) {
      if (value == null) field.removeAttribute(name);
      else field.setAttribute(name, value);
    }
    onClose?.();
    if (restore && field.isConnected && !field.matches(':disabled') && !field.closest('[inert]'))
      field.focus({preventScroll:true});
  }};
  if (expanded) {
    remember('aria-controls', panel.id);
    remember('aria-expanded', 'true');
  }
  if (hold) panel.addEventListener('mousedown', e => {
    if (e.button === 0 && e.target.closest?.('button,[role=option],kbd,strong')) e.preventDefault();
  });
  panel.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); });
  const dialog = field.closest('dialog[open], [role="dialog"]');
  const parent = dialog || document.body;
  if (typeof panel.showPopover === 'function') panel.setAttribute('popover','manual');
  parent.append(panel);
  if (panel.hasAttribute('popover')) panel.showPopover();
  active = entry;
  place(entry);
  const observer = new MutationObserver(() => {
    if (!field.isConnected || !panel.isConnected || field.matches(':disabled') ||
        field.closest('[inert],[hidden],dialog:not([open])') || !field.getClientRects().length) entry.close();
  });
  // Track ancestor removal, not the contents of the entire editor on every key.
  for (let p = field; p; p = p.parentElement) observer.observe(p, { childList:true, attributes:true, attributeFilter:['disabled','hidden','inert','open'] });
  return entry;
}

function commit(field, apply) {
  if (!field.isConnected || field.matches(':disabled') || field.closest('[inert]')) return;
  apply();
  field.dispatchEvent(new Event('input', {bubbles:true, composed:true}));
  field.dispatchEvent(new Event('change', {bubbles:true}));
}

function showChoices(field, direction = 0) {
  if (field.matches(':disabled') || !field.options.length) return;
  field.focus({preventScroll:true});
  if (!field.isConnected) return;
  const list = el('div','studio-choice-list');
  list.setAttribute('role','listbox');
  list.setAttribute('aria-label', field.getAttribute('aria-label') || field.title || field.labels?.[0]?.firstChild?.textContent?.trim() || '选项');
  if (field.multiple) list.setAttribute('aria-multiselectable','true');
  const rows = [];
  let selected = -1, typing = '', when = 0;
  let live;
  function move(index, reveal = true) {
    if (!rows.length) return;
    index = max(index,0,rows.length - 1);
    rows[selected]?.row.classList.remove('is-active');
    selected = index;
    const {row} = rows[index];
    row.classList.add('is-active');
    live.remember('aria-activedescendant',row.id);
    if (!reveal) return;
    const top = row.offsetTop - 5, bottom = top + row.offsetHeight + 10;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }
  function pick(option) {
    if (!option.isConnected || option.matches(':disabled') || option.closest('select') !== field) return;
    if (field.multiple) {
      commit(field, () => { option.selected = !option.selected; });
      rows.forEach(({row,option:o}) => row.setAttribute('aria-selected', String(o.selected)));
    } else {
      live.close(true);
      if (field.selectedIndex !== option.index) commit(field, () => { field.selectedIndex = option.index; });
    }
  }
  function onKey(e) {
    if ((e.altKey && e.key === 'ArrowUp') || e.key === 'F4') { live.close(true); return true; }
    if (e.altKey && e.key === 'ArrowDown') return true;
    if (!rows.length) return !['Tab','Shift','Meta','Control','Alt'].includes(e.key);
    if (['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End','PageDown','PageUp'].includes(e.key)) {
      const step = Math.max(1, Math.floor(list.clientHeight / rows[0].row.offsetHeight) - 1);
      move(({ArrowDown:selected+1, ArrowUp:selected-1, ArrowRight:selected+1, ArrowLeft:selected-1, Home:0, End:rows.length-1,
        PageDown:selected+step, PageUp:selected-step})[e.key]);
      return true;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      if (rows[selected]) pick(rows[selected].option);
      return true;
    }
    if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return false;
    const now = performance.now();
    const key = e.key.toLocaleLowerCase();
    typing = now - when > 650 || typing === key ? key : typing + key;
    when = now;
    for (let i = 0; i < rows.length; i++) {
      const index = (selected + i + (typing.length === 1 ? 1 : 0)) % rows.length;
      if (rows[index].option.label.trim().toLocaleLowerCase().startsWith(typing)) { move(index); break; }
    }
    return true;
  }
  function build() {
    const fragment = document.createDocumentFragment();
    const font = field.closest('.office-font-select') || /^(字体|字體|Font|フォント)$/i.test(field.getAttribute('aria-label') || '');
    let group;
    rows.length = 0;
    selected = -1;
    for (const option of field.options) {
      if (option.hidden || option.closest('optgroup[hidden]') || option.style.display === 'none') continue;
      if (group !== option.parentElement) {
        group = option.parentElement;
        if (group instanceof HTMLOptGroupElement) fragment.append(el('strong','studio-option-group',group.label));
      }
      const row = el('div','studio-option');
      const caption = el('span','studio-choice-label',option.label || '—');
      if (font && option.value) caption.style.fontFamily = option.value;
      row.append(caption,el('span','studio-check'));
      row.id = 'studio-opt-' + serial + '-' + option.index;
      row.setAttribute('role','option');
      row.setAttribute('aria-selected',String(option.selected));
      if (option.matches(':disabled')) row.setAttribute('aria-disabled','true');
      else {
        const at = rows.length;
        rows.push({option,row});
        row.addEventListener('pointermove', e => { if (e.pointerType !== 'touch' && selected !== at) move(at,false); });
        row.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); pick(option); });
      }
      fragment.append(row);
    }
    list.replaceChildren(fragment);
    if (live) {
      live.place();
      const index = Math.max(0,rows.findIndex(item => item.option.selected));
      move(index + direction);
      direction = 0;
    }
  }
  const observed = new MutationObserver(build);
  live = surface(field, list, {limit:342, hold:true, expanded:true, onKey, onClose:()=>observed.disconnect()});
  build();
  observed.observe(field,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden','disabled','label','selected']});
  return live;
}

const swatches = ['#ffffff','#f1f5f9','#cbd5e1','#94a3b8','#64748b','#334155','#172033','#000000',
  '#dbeafe','#93c5fd','#60a5fa','#2563eb','#1d4ed8','#1e40af','#1e3a8a','#101f4b',
  '#fde68a','#fb923c','#dc2626','#e11d48','#db2777','#9333ea','#6366f1','#0284c7'];
const toRGB = hex => [1,3,5].map(i => Number.parseInt(hex.slice(i,i+2),16));
const toHex = channels => '#' + channels.map(c => c.toString(16).padStart(2,'0')).join('');
function showColors(field) {
  field.focus({ preventScroll:true });
  if (!field.isConnected) return;
  const panel = el('div', 'studio-colors');
  panel.setAttribute('role','dialog');
  panel.setAttribute('aria-label','选择颜色');
  const grid = el('div','studio-swatches');
  const top = el('div','studio-color-value');
  const sample = el('span','studio-color-sample');
  const hex = el('input','studio-color-hex');
  hex.type = 'text'; hex.spellcheck = false; hex.autocomplete = 'off'; hex.maxLength = 7;
  hex.setAttribute('aria-label', '十六进制颜色');
  const done = el('button','studio-color-confirm','确定');
  done.type = 'button';
  top.append(sample,hex,done);
  panel.append(top,grid);
  const sliders = ['R','G','B'].map(channel => {
    const label = el('label','studio-channel',channel);
    const range = el('input','');
    range.type='range'; range.min='0'; range.max='255'; range.step='1';
    range.setAttribute('aria-label',channel);
    label.append(range,el('output',''));
    panel.append(label);
    range.addEventListener('input', () => paint(toHex(sliders.map(r => Number(r.value)))));
    return range;
  });
  const buttons = swatches.map(color => {
    const btn = el('button','studio-swatch');
    btn.type = 'button'; btn.style.setProperty('--swatch',color);
    btn.setAttribute('aria-label',color);
    btn.addEventListener('click', () => { paint(color); confirm(); });
    grid.append(btn);
    return btn;
  });
  function paint(color, typed = false) {
    const valid = /^#?[\da-f]{6}$/i.test(color);
    done.disabled = !valid;
    hex.setAttribute('aria-invalid',String(!valid));
    if (!valid) return;
    color = '#' + color.slice(-6).toLowerCase();
    if (!typed) hex.value = color.toUpperCase();
    sample.style.background = color;
    buttons.forEach((button,index) => button.setAttribute('aria-pressed',String(swatches[index] === color)));
    const channels = toRGB(color);
    sliders.forEach((range,index) => {
      range.value = String(channels[index]);
      range.nextElementSibling.textContent = range.value;
      const stop = n => toHex(channels.map((c,i)=> i === index ? n : c));
      range.style.background = 'linear-gradient(to right, ' + stop(0) + ',' + stop(255) + ')';
    });
  }
  function confirm() {
    if (done.disabled) return;
    const color = '#' + hex.value.slice(-6).toLowerCase();
    live.close(true);
    if (field.value.toLowerCase() === color) return;
    commit(field, () => Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,color));
  }
  hex.addEventListener('input', () => paint(hex.value,true));
  done.addEventListener('click',confirm);
  for (const event of ['change','input','click']) panel.addEventListener(event, e => e.stopPropagation());
  paint(field.value);
  const live = surface(field,panel,{ expanded:true, onKey:e=>{
    if (e.key === 'Enter' && e.target === hex) { confirm(); return true; }
    if (e.key === 'Tab') {
      const all = [...panel.querySelectorAll('button:enabled,input')];
      const index = all.indexOf(document.activeElement);
      all[(index + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus({preventScroll:true});
      return true;
    }
    return false;
  }});
  (buttons.find(b=>b.getAttribute('aria-pressed')==='true') || done).focus({preventScroll:true});
}

function pickerAt(node) {
  if (!(node instanceof Element)) return;
  const field = node.closest(pickers);
  if (field && !field.closest('[inert]') && !field.matches(':disabled')) return field;
}
function togglePicker(field) {
  if (active?.field === field) return active.close(true);
  dismissSurface();
  if (!field.isConnected) return;
  if (field instanceof HTMLSelectElement) showChoices(field);
  else showColors(field);
}
const stop = e => { e.preventDefault(); e.stopImmediatePropagation(); };

// iOS does not always generate contextmenu for a long press. Limit the
// fallback to non-editable file and object targets, leaving text selection,
// dragging the canvas and scrolling a list to their usual gestures.
function cancelPress() {
  if (press) clearTimeout(press.timer);
  press = undefined;
}
window.addEventListener('touchstart', event => {
  cancelPress();
  const target = event.target;
  if (event.touches.length !== 1 || !(target instanceof Element) ||
      !target.closest('[data-workspace-file],.library-folder,.office-file-row,.team-file,[data-slide-id],.mind-node') ||
      target.closest('input,textarea,select,[contenteditable],[inert],.studio-popup,[role=menu]')) return;
  const { clientX:x, clientY:y } = event.touches[0];
  const gesture = { x, y, opened:false };
  press = gesture;
  gesture.timer = setTimeout(() => {
    if (press !== gesture || !target.isConnected || target.closest('[inert]')) return;
    gesture.opened = true;
    target.dispatchEvent(new MouseEvent('contextmenu',{ bubbles:true,cancelable:true,button:2,clientX:x,clientY:y }));
  },480);
}, {capture:true, passive:true});
window.addEventListener('touchmove', event => {
  if (!press || press.opened) return;
  const point = event.touches[0];
  if (!point || Math.hypot(point.clientX-press.x,point.clientY-press.y)>9) cancelPress();
}, {capture:true, passive:true});
window.addEventListener('touchcancel', cancelPress, true);
window.addEventListener('pointerdown', e => {
  const field = pickerAt(e.target);
  if (active && !active.panel.contains(e.target) && active.field !== field) dismissSurface();
  if (!field || e.button !== 0 || (e.ctrlKey && modifier === '⌘')) return;
  // Touch should still be able to scroll a toolbar without opening a picker.
  if (e.pointerType === 'touch') { touch = {field, x:e.clientX, y:e.clientY}; return; }
  e.preventDefault();
  swallowed = field;
  togglePicker(field);
},true);
window.addEventListener('pointercancel', () => { touch = undefined; swallowed = undefined; },true);
window.addEventListener('touchend', e => {
  const used = press?.opened;
  cancelPress();
  if (used) { stop(e); touch = undefined; return; }
  const field = pickerAt(e.target);
  const point = e.changedTouches[0];
  if (field && point && (!touch || (touch.field === field && Math.hypot(point.clientX - touch.x, point.clientY - touch.y) < 9))) {
    stop(e); swallowed = field; togglePicker(field);
  }
  touch = undefined;
},{ capture:true, passive:false });
window.addEventListener('mousedown', e => {
  if (pickerAt(e.target)) e.preventDefault();
},true);
window.addEventListener('click', e => {
  const field = pickerAt(e.target);
  if (field) {
    stop(e);
    if (swallowed !== field || !e.detail) togglePicker(field);
  }
  swallowed = undefined;
},true);
window.addEventListener('keydown', e => {
  if (e.isComposing) return;
  if (active) {
    if (e.key === 'Escape') { stop(e); active.close(true); return; }
    if (active.onKey?.(e)) { stop(e); return; }
    if (e.key === 'Tab') { active.close(); return; }
    if (!active?.panel.contains(e.target) && active?.field !== e.target) dismissSurface();
  }
  const field = pickerAt(e.target);
  if (!field || active?.field === field) return;
  if ((e.ctrlKey || e.metaKey) && ![' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
  const isSelect = field instanceof HTMLSelectElement;
  if (e.key === ' ' || e.key === 'Enter' || e.key === 'F4' || isSelect &&
      (['ArrowDown','ArrowUp','Home','End','PageDown','PageUp','ArrowLeft','ArrowRight'].includes(e.key) || e.key.length === 1)) {
    stop(e);
    if (!isSelect) { showColors(field); return; }
    const live = showChoices(field);
    if (![' ','Enter','F4'].includes(e.key) && !e.altKey) live?.onKey(e);
  }
},true);
window.addEventListener('focusin',e => {
  if (active && active.field !== e.target && !active.panel.contains(e.target)) dismissSurface();
},true);
window.addEventListener('blur',()=>{ cancelPress(); dismissSurface(); });
window.addEventListener('resize',dismissSurface);
document.addEventListener('scroll', e=> {
  if (press && !press.opened) cancelPress();
  if (!active || active.panel.contains(e.target)) return;
  const node = e.target === document ? document.scrollingElement : e.target;
  const previous = active.offsets.get(node);
  if (previous && (previous[0] !== node.scrollLeft || previous[1] !== node.scrollTop)) dismissSurface();
},true);
window.visualViewport?.addEventListener('resize', () => active?.place());
window.visualViewport?.addEventListener('scroll', () => active?.place());


// One command surface for selected text, registered editor objects and page
// fallbacks. Callbacks never cross the process boundary.
const paths = {
  undo:'M3 10h12a5 5 0 0 1 0 10H9M8 5l-5 5 5 5',
  redo:'M21 10H9a5 5 0 0 0 0 10h6M16 5l5 5-5 5',
  cut:'M8 8l13 13M8 16l13-13M9 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  copy:'M9 8h10q2 0 2 2v9q0 2-2 2H9q-2 0-2-2v-9q0-2 2-2M4 16H3V3h12v2',
  paste:'M8 5H5v16h14V5h-3M8 3h8v4H8zM9 12h6M9 16h4',
  select:'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M8 8h8v8H8z',
  bold:'M7 4h7a4 4 0 0 1 0 8H7zm0 8h9a4 4 0 0 1 0 8H7z',
  italic:'M11 4h8M5 20h8m2-16L9 20',
  add:'M5 12h14M12 5v14',
  sibling:'M5 3v13h6M5 7h6m3-2h7v4h-7zM17 13v8m-4-4h8',
  focus:'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M8 12a4 4 0 1 1 8 0 4 4 0 1 1-8 0',
  open:'M4 5h6l2 3h8v4M4 5v14h14l3-8H7l-3 8',
  edit:'M4 16 16 4q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM14 6l4 4',
  trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  export:'M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5',
  import:'M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5',
  link:'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6',
  folder:'M3 6h7l2 2h9v12H3zM13 12h5m-2-2 2 2-2 2',
  star:'M12 3l3 6 7 1-5 5 1 6-6-3-6 3 1-6-5-5 7-1z',
  note:'M4 4h16v13H9l-5 4zM8 9h8m-8 4h5',
  validation:'M8 4h13M8 10h13M3 4h.2M3 10h.2M3 16h.2M8 16h3m2 1 3 3 6-7',
  list:'M9 6h11M9 12h11M9 18h11M4 6h.5M4 12h.5M4 18h.5',
  erase:'M4 15 15 4l6 6-11 11H9zM9 10l6 6m-4 5h10',
  image:'M3 4h18v16H3zM3 17l6-7 5 6 3-3 4 5M15 8h1',
  up:'M12 21V3m-7 7 7-7 7 7',
  down:'M12 3v18m-7-7 7 7 7-7',
};
export function commandIcon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  const path = document.createElementNS(ns,'path');
  path.setAttribute('d',paths[name] || paths.open);
  svg.append(path);
  return svg;
}
export function showCommands(field, point, items, { name = '操作菜单', text = false } = {}) {
  if (!items.length || !field.isConnected || field.closest('[inert]')) return;
  const panel = el('div', text ? 'studio-commands togedoc-edit-menu' : 'studio-commands');
  panel.setAttribute('aria-label',name);
  panel.setAttribute('role','menu');
  const error = el('strong','studio-command-note');
  error.setAttribute('role','status');
  error.hidden = true;
  const actions = [];
  let cursor = -1;
  let section;
  function highlight(index) {
    if (!actions.length) return;
    actions[cursor]?.classList.remove('highlight');
    cursor = index;
    const button = actions[cursor];
    button.classList.add('highlight');
    if (!text) button.focus({preventScroll:true});
    if (button.offsetTop < panel.scrollTop) panel.scrollTop = button.offsetTop;
    if (button.offsetTop + button.offsetHeight > panel.scrollTop + panel.clientHeight)
      panel.scrollTop = button.offsetTop + button.offsetHeight - panel.clientHeight;
  }
  function onKey(e) {
    if (!actions.length) return false;
    switch (e.key) {
      case 'ArrowUp': highlight(cursor < 1 ? actions.length - 1 : cursor - 1); break;
      case 'ArrowDown': highlight((cursor + 1) % actions.length); break;
      case 'Home': highlight(0); break;
      case 'End': highlight(actions.length - 1); break;
      case ' ': case 'Enter': actions[Math.max(cursor,0)].click(); break;
      case 'Tab': menu.close(true); break;
      default: if (e.isTrusted) menu.close(); return false;
    }
    return true;
  }
  for (const item of items) {
    if (section !== undefined && section !== item.section) {
      const line = el('div','studio-menu-divider');
      line.setAttribute('role','separator');
      panel.append(line);
    }
    section = item.section;
    const b = el('button', item.danger ? 'danger' : '');
    b.type = 'button';
    b.setAttribute('role','menuitem');
    b.setAttribute('aria-label',item.label);
    b.tabIndex = -1;
    b.disabled = !item.run || !!item.disabled;
    b.append(commandIcon(item.icon),el('span','studio-command-label',item.label));
    if (item.hint) b.append(el('kbd','',item.hint));
    if (!b.disabled) {
      const index = actions.length;
      actions.push(b);
      b.addEventListener('pointermove', e=>{ if (e.pointerType !== 'touch' && cursor !== index) highlight(index); });
      b.addEventListener('click',async e=>{
        e.stopPropagation();
        if (!field.isConnected || field.closest('[inert]') || (text && document.activeElement !== field)) { menu.close(); return; }
        try {
          if (!text) menu.close(true);
          await item.run();
          if (active === menu) menu.close();
        } catch {
          if (active === menu) {
            error.textContent = '请使用右侧快捷键';
            error.hidden = false;
            menu.place();
          }
        }
      });
    }
    panel.append(b);
  }
  panel.append(error);
  const menu = surface(field,panel,{
    point,limit:560,hold:true,onKey,expanded:field.getAttribute('aria-haspopup')==='menu',
  });
  if (!text && actions.length) {
    cursor = 0;
    actions[0].focus({preventScroll:true});
  }
  return menu;
}

function showPageActions(event) {
  const field = event.target instanceof Element ? event.target : document.body;
  if (field.closest(popupNodes)) return;
  const items = [];
  const selection = window.getSelection()?.toString();
  const link = field.closest('a[href]');
  const image = field.closest('img');
  const search = document.querySelector('#global-search,#file-search');
  if (selection) {
    items.push({label:'复制',icon:'copy',hint:modifier+' C',run:()=>navigator.clipboard.writeText(selection)});
  }
  if (link && ['https:','http:','mailto:'].includes(link.protocol))
    items.push({label:'复制链接',icon:'link',run:()=>navigator.clipboard.writeText(link.href)});
  if (image?.naturalWidth && image.naturalWidth * image.naturalHeight <= 16777216 && window.ClipboardItem && navigator.clipboard?.write) {
    items.push({label:'复制图片',icon:'image',run:async()=>{
      const canvas = document.createElement('canvas');
      canvas.width=image.naturalWidth; canvas.height=image.naturalHeight;
      canvas.getContext('2d').drawImage(image,0,0);
      const png = new Promise((resolve,reject)=>canvas.toBlob(blob=>blob ? resolve(blob) : reject(), 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({'image/png':png})]);
    }});
  }
  if (search?.getClientRects().length && !search.closest('[inert]') && !field.closest('dialog,[role=dialog]'))
    items.push({label:'搜索文件',icon:'search',hint:modifier+' K',run:()=>search.focus()});
  items.push({label:'全选',icon:'select',hint:modifier+' A',run:()=>{
    const container = field.closest('article,.word-page,.cm-content,.office-editor-body,[role=dialog],dialog,main') || document.body;
    const range = document.createRange();
    range.selectNodeContents(container);
    const sel=window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
  }});
  const rect = field.getBoundingClientRect();
  showCommands(field, {x:event.clientX || rect.left + 10,y:event.clientY || rect.top + 10}, items);
}

document.addEventListener('togedoc:commands', e=>{
  const { field, point, items } = e.detail;
  showCommands(field,point,items);
});
// Feature-specific React menus run first, then registered DOM commands, then
// this fallback. The capture guard also covers children that stop bubbling.
window.addEventListener('contextmenu', e=>{
  e.preventDefault();
  if (press && e.isTrusted) {
    if (press.opened) { stop(e); return; }
    clearTimeout(press.timer);
    press.opened = true;
  }
  if (e.target.closest?.(popupNodes)) { e.stopPropagation(); return; }
  const field = pickerAt(e.target);
  if (field) { stop(e); togglePicker(field); }
},true);
window.addEventListener('contextmenu', showPageActions);
window.addEventListener('keydown',e=>{
  if (!e.defaultPrevented && (e.key==='ContextMenu' || e.key==='F10' && e.shiftKey)) {
    e.preventDefault();
    const field = pickerAt(e.target);
    if (field) togglePicker(field);
    else showPageActions(e);
  }
});
