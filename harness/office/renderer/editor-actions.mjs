import { el, iconAction } from './ui.mjs';

export function editorActionBar(area, type, writable, generate) {
  const bar = el('div', 'harness-editor-actions');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', '编辑工具');
  if (writable && ['word','sheet','slide','mind'].includes(type)) {
    const standard = iconAction('standard-edit', '标准编辑', () => select('standard'), 'editor-symbol');
    const full = iconAction('desktop-tools', '桌面工具', () => select('full'), 'editor-symbol');
    standard.dataset.tip = '标准编辑，收起功能区';
    full.dataset.tip = '展开完整的桌面工具';
    function select(mode) {
      area.dataset.tools = mode;
      standard.setAttribute('aria-pressed', String(mode === 'standard'));
      full.setAttribute('aria-pressed', String(mode === 'full'));
    }
    select('full');
    const modes = el('div', 'mode-options');
    modes.append(standard, full);
    bar.append(modes);
  }
  const agent = iconAction('document-agent', '文档 Agent', () => {
    const toggle = document.getElementById('chat-toggle');
    if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click();
    document.getElementById('prompt')?.focus();
  }, 'editor-symbol harness-agent');
  agent.dataset.tip = '打开文档 Agent';
  const create = iconAction('generate-file', 'Agent 生成文件', generate, 'editor-symbol');
  create.dataset.tip = '用 Agent 生成新文件';
  bar.append(agent, create);
  return bar;
}
