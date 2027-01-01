import { editDialog, el, field } from './ui.mjs';

// Output is text-only, including content pasted from Markdown editors.
export function outlineDialog(host, title, help, read, apply) {
  const input = field('textarea', '粘贴大纲');
  input.rows = 7;
  input.maxLength = 155000;
  input.placeholder = help;
  const preview = el('div', 'office-outline-preview');
  preview.setAttribute('aria-live', 'polite');
  preview.dataset.i18nSkip = '';
  const count = el('span', 'office-count');
  const { form, status } = editDialog(host, title, [[help, input]], () => {
    const result = read(input.value);
    if (result.error) return result.error;
    return apply(result);
  }, '插入');
  form.querySelector('h3').append(count);
  status.before(preview);
  input.addEventListener('input', () => {
    const { rows, error } = read(input.value);
    status.textContent = error || '';
    count.textContent = rows?.length ? String(rows.length) : '';
    preview.replaceChildren(...(rows ?? []).slice(0, 60).map(row => {
      const label = el('div', '', row.text);
      label.style.paddingInlineStart = Math.min(row.level, 10) * 14 + 'px';
      if (!row.level) label.className = 'office-preview-root';
      return label;
    }));
    if (rows?.length > 60) preview.append(el('div', '', '…'));
  });
}
