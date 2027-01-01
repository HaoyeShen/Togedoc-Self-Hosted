import { el, iconAction } from './ui.mjs';

export function editorActionBar(area, type, writable, generate) {
  if (writable && ['word', 'sheet', 'slide', 'mind'].includes(type)) {
    area.dataset.tools = 'full';
  }
  const bar = el('div', 'harness-editor-actions office-floating-ai');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'AI 助手');

  const agent = iconAction('document-agent', '文档 Agent', () => {
    const toggle = document.getElementById('chat-toggle');
    if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click();
    document.getElementById('prompt')?.focus();
  }, 'office-ai-pill harness-agent');
  agent.append(el('span', 'office-ai-label', 'AI 助手'));
  agent.dataset.tip = '打开文档 Agent';

  const create = iconAction('generate-file', 'AI 生成文件', generate, 'office-ai-pill office-ai-primary');
  create.append(el('span', 'office-ai-label', 'AI 生成'));
  create.dataset.tip = '用 Agent 生成新文件';

  if (writable) bar.append(agent);
  bar.append(create);
  return bar;
}
