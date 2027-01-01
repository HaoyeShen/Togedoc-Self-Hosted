import { glyph } from './icons.mjs';

export function el(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function action(label, click, className = 'office-button') {
  const button = el('button', className, label);
  button.type = 'button';
  button.addEventListener('click', click);
  return button;
}

export function field(tag, name, value = '') {
  const input = el(tag, 'office-input');
  input.setAttribute('aria-label', name);
  input.value = value;
  return input;
}

export function imageField(onImage, onError) {
  const input = el('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg,image/gif';
  input.hidden = true;
  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/gif'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      onError('请选择 5 MB 以下的 PNG、JPEG 或 GIF 图片。');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => onImage(reader.result, file.name);
    reader.onerror = () => onError('图片读取失败。');
    reader.readAsDataURL(file);
  });
  return input;
}

export function selectOptions(input, options, value) {
  input.replaceChildren(...options.map(([id, label]) => new Option(label, id)));
  input.value = value;
}

export function downloadFile(bytes, mime, name) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const link = el('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function iconAction(name, label, click, className = '') {
  const button = action('', click, 'office-icon-action' + (className ? ' ' + className : ''));
  button.append(glyph(name));
  button.title = label;
  button.setAttribute('aria-label', label);
  return button;
}

function iconField(indicator, label, input, className = '') {
  const control = el('label', 'office-icon-control' + (className ? ' ' + className : ''));
  control.title = label;
  control.append(indicator, input);
  return control;
}

export function iconSelect(name, label, options, value) {
  const input = field('select', label);
  selectOptions(input, options, value);
  const control = iconField(glyph(name), label, input, 'office-icon-dropdown');
  return { control, input };
}

export function iconColor(name, label, initial) {
  const input = field('input', label);
  input.type = 'color';
  input.value = initial;
  const control = iconField(glyph(name), label, input, 'office-icon-color');
  const sync = value => {
    if (value) input.value = value;
    control.style.setProperty('--tool-swatch', input.value);
  };
  input.addEventListener('input', () => sync());
  sync();
  return { control, input, sync };
}

export function toolGroup(...controls) {
  const group = el('span', 'office-tool-group');
  group.append(...controls);
  return group;
}

export function toolPages(toolbar, pages, ...fixed) {
  pages = pages.filter(([, , ...groups]) => groups.some(group => group.childElementCount));
  const panels = pages.map(([label, , ...groups]) => {
    const panel = el('div', 'office-tool-page');
    panel.setAttribute('role', 'group');
    panel.dataset.toolSection = label;
    panel.setAttribute('aria-label', label);
    panel.append(...groups);
    return panel;
  });
  // Show position, leaving the category symbol on its tab.
  const position = el('span', 'office-tool-position');
  position.setAttribute('aria-hidden', 'true');
  const picker = field('select', '编辑工具栏分页');
  selectOptions(picker, pages.map(([label], i) => [String(i), label]), '0');
  const pickerLabel = iconField(position, '编辑工具栏分页', picker, 'office-icon-dropdown');
  const previous = iconAction('chevron-left', '上一组工具', () => show(index - 1, previous));
  const next = iconAction('chevron-right', '下一组工具', () => show(index + 1, next));
  const navigation = el('div', 'office-tool-pager');
  navigation.append(previous, pickerLabel, next);
  const viewport = el('div', 'office-tool-viewport');
  viewport.append(...panels);
  if (fixed.length) {
    const pinned = el('div', 'office-tool-fixed');
    pinned.append(...fixed);
    toolbar.append(pinned);
  }
  toolbar.append(viewport, navigation);
  const row = el('div', 'office-ribbon-row');
  row.append(...Array.from(toolbar.children));
  const sections = el('div', 'office-ribbon-sections');
  sections.setAttribute('role', 'group');
  sections.setAttribute('aria-label', '工具分类');
  const sectionButtons = pages.map(([label, icon], n) => {
    const button = action('', () => show(n), 'office-ribbon-section');
    button.append(glyph(icon), el('span', '', label));
    sections.append(button);
    return button;
  });
  toolbar.classList.add('office-ribbon');
  toolbar.append(sections, row);
  toolbar.setAttribute('aria-label', '文档编辑工具栏');
  let index = 0;

  function show(page, origin) {
    index = page;
    panels.forEach((panel, i) => { panel.hidden = i !== page; });
    sectionButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === page)));
    const section = sectionButtons[page];
    if (section.offsetLeft < sections.scrollLeft || section.offsetLeft + section.offsetWidth > sections.scrollLeft + sections.clientWidth)
      sections.scrollLeft = Math.max(0, section.offsetLeft - 8);
    viewport.scrollLeft = 0;
    picker.value = String(page);
    position.textContent = (page + 1) + '/' + pages.length;
    previous.disabled = page === 0;
    next.disabled = page === pages.length - 1;
    if (origin?.disabled) picker.focus();
  }
  picker.addEventListener('change', () => show(Number(picker.value)));
  show(0);
}

export function editDialog(host, label, entries, apply, confirmLabel = '应用') {
  const dialog = el('dialog', 'office-edit-dialog');
  dialog.setAttribute('aria-label', label);
  const form = el('form');
  form.append(el('h3', '', label));
  for (const [caption, control] of entries) {
    const row = el('label', '', caption);
    row.append(control);
    form.append(row);
  }
  const status = el('div', 'office-muted');
  status.setAttribute('role', 'status');
  const buttons = el('div', 'office-edit-dialog-actions');
  const submit = el('button', 'office-button primary', confirmLabel);
  submit.type = 'submit';
  buttons.append(action('取消', () => dialog.close()), submit);
  form.append(status, buttons);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const error = apply();
    if (error) status.textContent = error;
    else dialog.close();
  });
  dialog.append(form);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  host.append(dialog);
  dialog.showModal();
  return { dialog, form, status, buttons };
}

export function selectField(label, entries, value) {
  const input = field('select', label);
  selectOptions(input, entries, value);
  return input;
}
