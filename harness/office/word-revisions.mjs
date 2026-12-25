export const runFormatMarks = ['bold', 'italic', 'strike', 'underline', 'superscript', 'subscript', 'textStyle'];
export const paragraphFormatKeys = ['level', 'textAlign', 'indent', 'lineSpacing'];

export const wordRunFormats = marks => (marks ?? []).map(mark => typeof mark.toJSON === 'function' ? mark.toJSON() : mark)
  .filter(mark => runFormatMarks.includes(mark.type));

export function wordParagraphFormat(node) {
  const type = typeof node.type === 'string' ? node.type : node.type.name;
  return { type, attrs: Object.fromEntries(paragraphFormatKeys.filter(key => node.attrs?.[key] != null).map(key => [key, node.attrs[key]])) };
}

export function originalWordNode(node) {
  const marks = node.marks ?? [];
  if (marks.some(mark => mark.type === 'trackedInsertion')) return null;
  const before = marks.find(mark => mark.type === 'trackedFormat')?.attrs?.before;
  const keep = marks.filter(mark => !['trackedFormat', 'trackedDeletion'].includes(mark.type) &&
    (!before || !runFormatMarks.includes(mark.type)));
  const original = { ...node };
  if (node.marks) original.marks = [...keep, ...(before ?? [])];
  if (node.content) original.content = node.content.map(originalWordNode).filter(Boolean);
  const paragraph = original.attrs?.paragraphRevision?.before;
  if (paragraph) {
    original.type = paragraph.type;
    const attrs = { ...original.attrs };
    for (const key of [...paragraphFormatKeys, 'paragraphRevision']) delete attrs[key];
    original.attrs = { ...attrs, ...paragraph.attrs };
  }
  return original;
}
