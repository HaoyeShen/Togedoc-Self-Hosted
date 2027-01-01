import * as Y from 'yjs';
import { boardContent } from '../board-model.mjs';
import { orderedNodes } from '../mind-tools.mjs';
import { getSchema } from '@tiptap/core';
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import { wordExtensions } from '../word-schema.mjs';

const schema = getSchema(wordExtensions);
const omit = (o, keys) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !keys.includes(k)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function patch(map, before = {}, after = {}) {
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (same(before[k], after[k])) continue;
    if (after[k] === undefined) map.delete(k);
    else map.set(k, structuredClone(after[k]));
  }
}
function order(array, before, after) {
  if (same(before, after)) return;
  for (let i = array.length - 1; i >= 0; i--) {
    const id = array.get(i);
    if (before.includes(id) && !after.includes(id)) array.delete(i, 1);
  }
  for (let i = 0; i < after.length; i++) {
    const id = after[i],
      ids = array.toArray(),
      at = ids.indexOf(id);
    const previous = after[i - 1];
    if (at >= 0 && (!previous || at > ids.indexOf(previous))) continue;
    if (at >= 0) array.delete(at, 1);
    array.insert(previous ? array.toArray().indexOf(previous) + 1 : 0, [id]);
  }
}
function sheetMaps(doc, id) {
  return ['cells', 'styles', 'meta'].map((k) =>
    doc.getMap(id === 'main' ? (k === 'meta' ? 'content' : k) : 'sheet:' + id + ':' + k),
  );
}
function sheetMeta(s) {
  const meta = omit(s, ['id', 'cells', 'styles', 'extraSheets', 'freeze']);
  if (s?.freeze) {
    meta.freezeRows = s.freeze.rows;
    meta.freezeCols = s.freeze.columns;
  }
  return meta;
}
function readSheet(doc, id) {
  const [cells, styles, meta] = sheetMaps(doc, id);
  const { freezeRows, freezeCols, ...rest } = meta.toJSON();
  return {
    name: '工作表',
    rows: 40,
    columns: 12,
    ...rest,
    cells: cells.toJSON(),
    ...(styles.size && { styles: styles.toJSON() }),
    ...((freezeRows || freezeCols) && { freeze: { rows: freezeRows || 0, columns: freezeCols || 0 } }),
  };
}
const ids = (list) => list.map((x) => x.id);
const extras = (doc) => doc.getMap('harness:properties');
export function readModel(doc, type) {
  if (type === 'board') return { objects: [...doc.getMap('board').values()].map(item => item.toJSON()) };
  if (type === 'python') return { source: doc.getText('source').toString() };
  const properties = extras(doc).toJSON();
  if (type === 'word') return { ...yXmlFragmentToProsemirrorJSON(doc.getXmlFragment('default')), ...properties };
  if (type === 'sheet')
    return {
      ...readSheet(doc, 'main'),
      extraSheets: [...new Set(doc.getArray('sheet-order').toArray())].map((id) => ({
        ...readSheet(doc, id),
        id,
      })),
    };
  if (type === 'slide')
    return {
      ...properties,
      slides: [...new Set(doc.getArray('order').toArray())].map((id) => doc.getMap('slide:' + id).toJSON()),
    };
  const nodes = [...doc.getMap('nodes').keys()].map((id) => ({
    parent: null,
    ...doc.getMap('node:' + id).toJSON(),
  }));
  // Two concurrent reparent operations can form a cycle even if both clients
  // started with valid trees. Cut one edge in the rendered view.
  const byId = new Map(nodes.map(node => [node.id, node]));
  const visited = new Set();
  for (const node of nodes) {
    let current = node;
    const path = new Set();
    while (current && !visited.has(current.id)) {
      path.add(current.id);
      if (current.parent != null && (path.has(current.parent) || !byId.has(current.parent))) {
        current.parent = null;
        break;
      }
      current = byId.get(current.parent);
    }
    for (const id of path) visited.add(id);
  }
  return { ...properties, nodes: orderedNodes(nodes) };
}
export function writeModel(doc, type, before, after, { replaceWord = false } = {}) {
  doc.transact(() => {
    // Import or restore a file. Live gestures edit the nested Y types directly.
    if (type === 'board') {
      const { objects } = boardContent(after);
      const board = doc.getMap('board');
      board.clear();
      for (const { text, points, ...item } of objects) {
        const entry = new Y.Map(Object.entries(item));
        board.set(item.id, entry);
        if (item.kind === 'text') entry.set('text', new Y.Text(text));
        else entry.set('points', Y.Array.from(points));
      }
      return;
    }
    if (type === 'python') {
      const text = doc.getText('source'), old = text.toString(), next = after.source;
      if (old === next) return;
      let start = 0, end = 0;
      while (start < old.length && start < next.length && old[start] === next[start]) start++;
      if (start && /[\uD800-\uDBFF]/.test(old[start - 1])) start--;
      while (end < Math.min(old.length, next.length) - start && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
      if (end && /[\uDC00-\uDFFF]/.test(old[old.length - end])) end--;
      if (old.length - start - end) text.delete(start, old.length - start - end);
      if (next.length - start - end) text.insert(start, next.slice(start, next.length - end));
      return;
    }
    if (type === 'word') {
      if (replaceWord) {
        const frag = doc.getXmlFragment('default');
        const json = { type: 'doc', content: after.content };
        schema.nodeFromJSON(json).check();
        prosemirrorJSONToYXmlFragment(schema, json, frag);
      }
      patch(extras(doc), omit(before, ['type', 'content']), omit(after, ['type', 'content']));
      return;
    }
    if (type === 'sheet') {
      const list = after.extraSheets || [],
        old = before?.extraSheets || [];
      for (const sheet of list) sheet.id ||= crypto.randomUUID();
      order(doc.getArray('sheet-order'), ids(old), ids(list));
      for (const [id, s, prev] of [
        ['main', after, before],
        ...list.map((s) => [s.id, s, old.find((x) => x.id === s.id)]),
      ]) {
        const [cells, styles, meta] = sheetMaps(doc, id);
        patch(cells, prev?.cells, s.cells);
        patch(styles, prev?.styles, s.styles);
        patch(meta, sheetMeta(prev), sheetMeta(s));
      }
      return;
    }
    const slides = type === 'slide',
      k = slides ? 'slides' : 'nodes';
    const old = before?.[k] || [],
      list = after[k];
    if (slides) order(doc.getArray('order'), ids(old), ids(list));
    else
      patch(
        doc.getMap('nodes'),
        Object.fromEntries(old.map((n) => [n.id, true])),
        Object.fromEntries(list.map((n) => [n.id, true])),
      );
    for (const item of list)
      patch(
        doc.getMap((slides ? 'slide:' : 'node:') + item.id),
        old.find((x) => x.id === item.id),
        item,
      );
    patch(extras(doc), omit(before, [k]), omit(after, [k]));
  });
}
