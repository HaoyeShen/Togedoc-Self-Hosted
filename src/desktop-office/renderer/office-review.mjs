import { action, el, iconAction } from './ui.mjs';

const converters = new Map();
let openccPromise;
async function getConverter(simplified) {
  if (!converters.has(simplified)) {
    openccPromise ??= import('opencc-js').then(m => m.default ?? m);
    const OpenCC = await openccPromise;
    converters.set(simplified, OpenCC.Converter(simplified ? { from: 't', to: 'cn' } : { from: 'cn', to: 't' }));
  }
  return converters.get(simplified);
}
export async function convertChinese(text, simplified) {
  return (await getConverter(simplified))(text);
}

export function conversionTools(change) {
  return [
    iconAction('to-traditional', '简体转繁体', async () => {
      const fn = await getConverter(false);
      change(fn);
    }),
    iconAction('to-simplified', '繁体转简体', async () => {
      const fn = await getConverter(true);
      change(fn);
    }),
  ];
}

export function readAloud(text, toast) {
  if (!('speechSynthesis' in window)) return toast('当前系统未提供朗读服务。');
  if (speechSynthesis.speaking || speechSynthesis.pending) {
    speechSynthesis.cancel();
    return;
  }
  if (!text.trim()) return toast('暂无可朗读的文字。');
  const utterance = new SpeechSynthesisUtterance(text.slice(0, 20000));
  utterance.lang = /\p{Script=Han}/u.test(text) ? 'zh-CN' : 'en-US';
  utterance.onerror = event => {
    if (!['interrupted', 'canceled'].includes(event.error)) toast('系统朗读无法启动。');
  };
  speechSynthesis.speak(utterance);
}

export function compareFile(host, context, label, current, summarize, extensions, toast) {
  if (!context?.importFile) return [];
  const input = el('input');
  input.type = 'file';
  input.accept = extensions;
  input.hidden = true;
  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file || !context) return;
    try {
      const imported = await context.importFile(file);
      if (!host.isConnected) return;
      const left = current(), right = summarize(imported.content);
      const dialog = el('dialog', 'office-edit-dialog office-compare-dialog');
      dialog.setAttribute('aria-label', label);
      const heading = el('h3', '', label);
      const rows = el('div', 'office-compare-rows');
      const differences = [];
      for (let index = 0; index < Math.max(left.length, right.length); index++) {
        if (left[index] === right[index]) continue;
        const row = el('div', 'office-compare-row');
        row.append(el('h4', '', '第 ' + (index + 1) + ' 项'));
        const columns = el('div', 'office-compare-columns');
        columns.append(el('pre', '', left[index] ?? '（空）'), el('pre', '', right[index] ?? '（空）'));
        row.append(columns);
        differences.push(row);
      }
      rows.append(...differences.slice(0, 100));
      const labels = el('div', 'office-compare-columns');
      labels.append(el('strong', '', '当前文档'), el('strong', '', file.name));
      const summary = el('p', 'office-muted', differences.length ? '按内容顺序比较，发现 ' + differences.length + ' 处差异。' : '可读文字一致。');
      dialog.append(heading, summary, labels, rows, action('关闭', () => dialog.close()));
      host.append(dialog);
      dialog.addEventListener('close', () => dialog.remove(), { once: true });
      dialog.showModal();
    } catch (error) { toast(error.message || '无法读取对比文件。'); }
  });
  return [iconAction('compare', label, () => input.click()), input];
}

export function agentTool(icon, label, prompt, context) {
  if (!context?.draftPrompt) return document.createDocumentFragment();
  return iconAction(icon, label, () => context?.draftPrompt(prompt));
}
