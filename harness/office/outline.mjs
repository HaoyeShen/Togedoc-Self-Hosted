// Text outlines, Markdown headings and indented lists share an ordered forest.
// Parent indexes always precede their children. Invalid input is never truncated.
export function parseOutline(source, capacity, maxLength = 180) {
  const rows = [];
  const headings = [], indents = [];
  for (const line of source.split(/\r\n?|\n/)) {
    if (!line.trim()) continue;
    if (rows.length >= capacity) return { error: '条目超出剩余容量，请减少后重试。' };
    const heading = /^(#{1,6})\s+(.+)$/.exec(line.trim());
    const depth = heading ? heading[1].length : /^\s*/.exec(line)[0].replace(/\t/g, '  ').length;
    const stack = heading ? headings : indents;
    if (heading) indents.length = 0;
    while (stack.length && stack.at(-1).depth >= depth) stack.pop();
    const parent = stack.at(-1)?.index ?? (heading ? -1 : headings.at(-1)?.index ?? -1);
    const level = parent < 0 ? 0 : rows[parent].level + 1;
    if (level > 40) return { error: '大纲层级不能超过 40 层。' };
    const content = heading ? heading[2] : line.trim().replace(/^(?:[-*+]|\d+[.)、])\s+/, '');
    const check = /^\[([ xX])\]\s+/.exec(content);
    const text = content.slice(check?.[0].length || 0).trim();
    if (!text || text.length > maxLength) return { error: '请缩短过长的主题或补全空标题。' };
    stack.push({ depth, index: rows.length });
    rows.push({ parent, level, text, ...(check && { task: check[1] === ' ' ? 'todo' : 'done' }) });
  }
  return rows.length ? { rows } : { error: '请先输入大纲。' };
}
