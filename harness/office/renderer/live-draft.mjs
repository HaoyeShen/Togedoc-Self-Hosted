import { generateJSON } from '@tiptap/core';
import { generationData } from '../model.mjs';
import { wordExtensions } from '../word-schema.mjs';
import { applyOperations } from './agent-edits.mjs';

const draftLimit = 350000;

// A partial JSON value is used only to render a preview. The normal strict
// parser and document validators still decide which operations can be saved.
export function partialJSON(text) {
  const source = text.trimStart().replace(/^```(?:json)?\s*/i, '').slice(0, draftLimit);
  let cursor = 0;
  const missing = Symbol('missing');
  const white = () => { while (/\s/.test(source[cursor] || '')) cursor++; };
  function string() {
    let result = '';
    cursor++;
    while (cursor < source.length) {
      const char = source[cursor++];
      if (char === '"') return { result, complete: true };
      if (char !== '\\') {
        result += char;
        continue;
      }
      const escaped = source[cursor++];
      if (escaped === 'u') {
        const hex = source.slice(cursor, cursor + 4);
        if (!/^[0-9a-f]{4}$/i.test(hex)) return { result, complete: false };
        result += String.fromCharCode(parseInt(hex, 16));
        cursor += 4;
      } else {
        const known = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
        if (!Object.hasOwn(known, escaped)) return { result, complete: false };
        result += known[escaped];
      }
    }
    return { result, complete: false };
  }
  function value(depth) {
    if (depth > 60) return missing;
    white();
    const char = source[cursor];
    if (char === '"') return string().result;
    if (char === '{' || char === '[') {
      cursor++;
      let consecutive = true;
      const object = char === '{';
      const result = object ? Object.create(null) : [];
      const close = object ? '}' : ']';
      while (cursor < source.length && consecutive) {
        white();
        if (source[cursor] === close) break;
        if (object) {
          if (source[cursor] !== '"') break;
          const key = string();
          if (!key.complete) break;
          white();
          if (source[cursor++] !== ':') break;
          const item = value(depth + 1);
          if (item === missing) break;
          result[key.result] = item;
        } else {
          const item = value(depth + 1);
          if (item === missing) break;
          result.push(item);
        }
        white();
        consecutive = source[cursor] === ',';
        if (consecutive) cursor++;
      }
      if (source[cursor] === close) cursor++;
      return result;
    }
    for (const [literal, item] of [['true', true], ['false', false], ['null', null]]) {
      if (source.startsWith(literal, cursor)) {
        cursor += literal.length;
        return item;
      }
    }
    const match = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(source.slice(cursor));
    if (!match) return missing;
    cursor += match[0].length;
    return Number(match[0]);
  }

  white();
  if (source[cursor] !== '{') return null;
  return value(0);
}

let markdownParser;
const draftTypes = { source: 'python', markdown: 'word', sheets: 'sheet', slides: 'slide', root: 'mind' };

function normalizeRoot(node, depth = 0) {
  if (typeof node?.label !== 'string' || !node.label.trim() || depth > 30) return null;
  const children = Array.isArray(node.children) ? node.children.slice(0, 100)
    .map(child => normalizeRoot(child, depth + 1)).filter(Boolean) : [];
  return { label: node.label, children };
}

function stableIds(type, content) {
  if (type === 'slide') content.slides.forEach((slide, index) => { slide.id = 'draft-slide-' + index; });
  if (type !== 'mind') return;
  const oldIds = new Map(content.nodes.map((node, index) => [node.id, 'draft-node-' + index]));
  for (const node of content.nodes) {
    node.id = oldIds.get(node.id);
    node.parent = oldIds.get(node.parent) ?? null;
  }
}

function generated(type, body) {
  if (!body || typeof body !== 'object') return null;
  type ||= Object.keys(draftTypes).map(key => Object.hasOwn(body, key) && draftTypes[key]).find(Boolean);
  if (type === 'word') {
    if (typeof body.markdown !== 'string' || !body.markdown.trim()) return null;
    markdownParser ??= window.markdownit({ html: false }).disable('image');
    const content = generateJSON(markdownParser.render(body.markdown), wordExtensions);
    return { type, name: body.title, content, focus: { block: (content.content?.length ?? 1) - 1 } };
  }
  if (type === 'python' && typeof body.source === 'string') return { type, name: body.title, content: { source: body.source } };
  const input = { title: body.title };
  if (type === 'sheet') {
    if (!Array.isArray(body.sheets)) return null;
    input.sheets = body.sheets.slice(0, 30).filter(sheet => Array.isArray(sheet?.rows) && sheet.rows.length)
      .map(sheet => ({ name: sheet.name, rows: sheet.rows.slice(0, 1000).filter(Array.isArray).map(row => row.slice(0, 100)) }));
    if (!input.sheets.length) return null;
  } else if (type === 'slide') {
    if (!Array.isArray(body.slides) || !body.slides.length) return null;
    input.slides = body.slides.slice(0, 200).filter(slide => slide && Object.keys(slide).length);
    if (!input.slides.length) return null;
  } else if (type === 'mind') {
    input.root = normalizeRoot(body.root);
    if (!input.root) return null;
  } else return null;
  const { content } = generationData(type, JSON.stringify(input));
  stableIds(type, content);
  const lastSheet = type === 'sheet' ? content.extraSheets.at(-1) ?? content : null;
  const focus = type === 'slide' ? { slide: content.slides.at(-1).id } :
    type === 'mind' ? { node: content.nodes.at(-1).id } : { sheet: lastSheet.name, cell: Object.keys(lastSheet.cells).at(-1) };
  return { type, name: body.title, content, focus };
}

function edits(file, operations) {
  if (!file || !Array.isArray(operations) || !operations.length) return null;
  // Earlier complete operations remain visible while the last operation is typed.
  for (let count = Math.min(30, operations.length), loss = 0; count && loss < 3; count--, loss++) {
    try {
      return { ...applyOperations(file, operations.slice(0, count)), type: file.type, name: file.name };
    } catch { /* The trailing operation may still be incomplete. */ }
  }
  return null;
}

export function draftFrame(source, mode, { file, type }) {
  const parsed = partialJSON(source);
  if (!parsed) return null;
  try {
    if (mode === 'generate') return generated(type, parsed);
    if (mode === 'create_document') return generated(parsed.type, parsed.document);
    if (mode === 'edit_current_document') return edits(file, parsed.operations);
    const lastDocument = Array.isArray(parsed.create_documents) ? parsed.create_documents.at(-1) : null;
    return generated(lastDocument?.type, lastDocument?.document) || edits(file, parsed.document_edits);
  } catch {
    return null;
  }
}

export function playDraft({ mode, frame, paint, signal }) {
  let text = '';
  let displayed = 0;
  let timer;
  let stopped = false;
  let resolveDrain;
  const interval = 48;
  function drain() {
    resolveDrain?.();
    resolveDrain = null;
  }
  function stop() {
    stopped = true;
    clearTimeout(timer);
    timer = undefined;
    drain();
  }
  function tick() {
    timer = undefined;
    if (stopped || signal.aborted) return stop();
    const gap = text.length - displayed;
    if (gap > 0) displayed += Math.min(gap, Math.max(4, Math.ceil(gap / 9)));
    const value = draftFrame(text.slice(0, displayed), mode, frame());
    if (value) paint(value);
    if (!stopped && displayed < text.length) timer = setTimeout(tick, interval);
    else drain();
  }
  signal.addEventListener('abort', stop, { once: true });
  return {
    feed(value) {
      if (stopped || signal.aborted || typeof value !== 'string' || !value) return;
      text += value.slice(0, draftLimit - text.length);
      if (timer === undefined && displayed < text.length) timer = setTimeout(tick, 0);
    },
    async settle() {
      if (stopped || signal.aborted || displayed >= text.length) return;
      let deadline;
      await Promise.race([
        new Promise(resolve => { resolveDrain = resolve; }),
        new Promise(resolve => { deadline = setTimeout(resolve, 520); }),
      ]);
      clearTimeout(deadline);
      if (stopped || signal.aborted || displayed >= text.length) return;
      clearTimeout(timer);
      displayed = text.length;
      tick();
    },
    stop() {
      signal.removeEventListener('abort', stop);
      stop();
    },
  };
}
