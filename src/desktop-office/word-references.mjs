export const catalogNames = { toc: '目录', figures: '图目录', tables: '表目录', index: '索引', cover: '封面', section: '分节符' };

export function wordText(block) {
  if (block.type === 'text') return block.marks?.some(mark => mark.type === 'trackedDeletion') ? '' : block.text ?? '';
  if (block.type === 'wordReference') return block.attrs?.label ?? '';
  if (block.type === 'hardBreak') return '\n';
  return (block.content ?? []).map(wordText).join('');
}

export function wordCatalog(doc, kind, maxLevel = 3) {
  const entries = [];
  const index = new Set();
  function visit(node, location) {
    const attrs = node.attrs ?? {};
    if (kind === 'toc' && node.type === 'heading' && (attrs.level ?? 1) <= maxLevel) {
      const title = wordText(node).trim();
      if (title) entries.push({ title, level: attrs.level ?? 1, location, bookmark: attrs.bookmark });
    }
    if (kind === 'figures' && attrs.caption?.kind === 'figure' || kind === 'tables' && attrs.caption?.kind === 'table') {
      entries.push({ title: wordText(node), level: 1, location, bookmark: attrs.bookmark });
    }
    if (kind === 'index') {
      for (const mark of node.marks ?? []) {
        if (mark.type !== 'wordIndex' || !mark.attrs.text || index.has(mark.attrs.text)) continue;
        index.add(mark.attrs.text);
        entries.push({ title: mark.attrs.text, level: 1, location });
      }
    }
    for (const child of node.content ?? []) visit(child, location);
  }
  for (const [position, block] of (doc.content ?? []).entries()) visit(block, position);
  if (kind === 'index') entries.sort((a, b) => a.title.localeCompare(b.title, 'zh'));
  return entries;
}
