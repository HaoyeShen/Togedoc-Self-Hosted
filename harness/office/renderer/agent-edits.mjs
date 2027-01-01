import { generateJSON } from '@tiptap/core';
import { colIndex } from '../formula.mjs';
import {
  emptySheet, emptySlide, layoutMind, limits, mapColors, mapNode, sheetName, sheetsOf, slideLayouts, workbook,
} from '../model.mjs';
import { allowedCellValue } from '../sheet-tools.mjs';
import { wordExtensions } from '../word-schema.mjs';
import { getEditTool } from '../../agent/contract.mjs';

const snapshotBudget = 42000;

function label(value, field, max, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim())) {
    throw new Error(field + '为空或超出允许长度。');
  }
  return value;
}

function index(value, max, label) {
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(label + '超出范围。');
  return value - 1;
}

function hex(value) {
  if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) throw new Error('颜色须使用 #RRGGBB。');
  return value;
}

function wordText(node) {
  if (node.type === 'text') return node.text;
  if (node.type === 'hardBreak') return '\n';
  const separator = ['bulletList', 'orderedList', 'listItem', 'table', 'tableRow'].includes(node.type) ? '\n' : '';
  return node.content?.map(wordText).join(separator) ?? '';
}

export function snapshot(file) {
  const base = { title: file.name, type: file.type };
  let left = snapshotBudget;
  function clip(value, max = 20000) {
    const text = String(value ?? '');
    const size = Math.min(max, Math.max(0, left));
    left -= Math.min(text.length + 25, left);
    return text.length > size ? text.slice(0, size) + (size ? '…' : '') : text;
  }
  if (file.type === 'python') {
    base.source = clip(file.content.source, snapshotBudget);
    base.truncated = file.content.source.length > snapshotBudget;
  } else if (file.type === 'word') {
    const content = Array.isArray(file.content?.content) ? file.content.content : [];
    base.blocks = content.slice(0, 800).map((block, index) => ({ index, kind: block.type, text: clip(wordText(block)) }));
    base.truncated = left <= 0 || content.length > 800;
  } else if (file.type === 'sheet') {
    base.sheets = sheetsOf(file.content).map(sheet => {
      const cells = {};
      const entries = Object.entries(sheet.cells);
      for (const [address, value] of entries.slice(0, 1000)) {
        if (left <= 0) break;
        cells[address] = clip(value, 1200);
      }
      return { name: sheet.name, cells, rows: sheet.rows, columns: sheet.columns, truncated: Object.keys(cells).length < entries.length };
    });
  } else if (file.type === 'slide') {
    base.slides = file.content.slides.map((slide, position) => ({
      page: position + 1, title: clip(slide.title, 700), body: clip(slide.subtitle, 3500),
      notes: clip(slide.notes, 1200), layout: slide.layout, color: slide.color,
    }));
    base.truncated = left <= 0;
  } else {
    base.nodes = file.content.nodes.map(({ id, parent, label, color }) => ({ id, parent, label: clip(label, 180), color }));
    base.truncated = left <= 0;
  }
  return base;
}

export function applyOperations(file, operations) {
  if (file.content.review?.locked) throw new Error('文档已定稿，请解除定稿后再编辑。');
  if (!Array.isArray(operations) || !operations.length || operations.length > 30 || !getEditTool(file.type)) {
    throw new Error('文档操作需要 1–30 条有效指令。');
  }
  let content = structuredClone(file.content);
  let focus;
  let changes = 0;
  for (const operation of operations) {
    if (!operation || typeof operation !== 'object') throw new Error('文档操作无效。');
    const result = file.type === 'python' ? editPython(content, operation) : file.type === 'word' ? editWord(content, operation) : file.type === 'sheet' ? editSheet(content, operation) :
      file.type === 'slide' ? editSlide(content, operation) : editMind(content, operation);
    content = result.content;
    focus = result.focus ?? focus;
    changes += result.changes ?? 1;
  }
  if (!changes) throw new Error('这批操作没有改变文档。');
  return { content, focus, changes };
}

function editPython(content, op) {
  let source = content.source;
  if (op.action === 'replace_text') {
    const find = label(op.find, '原代码', 42000);
    const at = source.indexOf(find);
    if (at < 0 || source.indexOf(find, at + 1) >= 0) throw Error('请提供能唯一匹配的原代码。');
    source = source.slice(0, at) + label(op.text, '新代码', 120000, true) + source.slice(at + find.length);
  } else if (op.action === 'append_source') {
    source += label(op.source, '追加代码', 120000);
  } else if (op.action === 'replace_source') {
    if (source.length > snapshotBudget) throw Error('源码超过快照长度，请用局部替换。');
    source = label(op.source, '源码', 120000, true);
  } else throw Error('Python 不支持此编辑操作。');
  return { content: { source }, changes: Number(source !== content.source) };
}

function editWord(content, operation) {
  if (operation.action === 'replace_text') {
    const find = label(operation.find, '待替换文本', 20000);
    const replacement = label(operation.text, '替换文本', 120000, true);
    if (find.includes('\0') || find === replacement) throw new Error('待替换文本与新文本须不同。');
    let block;
    let changes = 0;
    for (let index = 0; index < content.content.length; index++) {
      const count = replaceWordText(content.content[index], find, replacement, operation.all === true);
      if (!count) continue;
      block ??= index;
      changes += count;
      if (!operation.all) break;
    }
    if (!changes) throw new Error('Word 中找不到指定文本。请按快照使用精确原文。');
    return { content, focus: { block }, changes };
  }
  if (operation.action === 'insert_markdown' || operation.action === 'replace_document') {
    const markdown = label(operation.markdown, 'Markdown 正文', 180000);
    const parser = window.markdownit({ html: false }).disable('image');
    const parsed = generateJSON(parser.render(markdown), wordExtensions);
    const blocks = parsed.content || [];
    if (!blocks.length) throw new Error('这批 Word 内容为空。');
    if (operation.action === 'insert_markdown') {
      const after = operation.afterBlock;
      if (!Number.isInteger(after) || after < -1 || after >= content.content.length) throw new Error('Word 插入位置无效。');
      content.content.splice(after + 1, 0, ...blocks);
    } else {
      content.content = blocks;
    }
    return { content, focus: { block: operation.action === 'insert_markdown' ? operation.afterBlock + 1 : 0 }, changes: blocks.length };
  }
  throw new Error('Word 不支持此编辑操作。');
}

function replaceWordText(node, find, replacement, all) {
  if (!node.content) return 0;
  if (node.content.some(child => child.type === 'text')) {
    const original = node.content.map(child => child.type === 'text' ? child.text : '\0').join('');
    const positions = [];
    for (let at = original.indexOf(find); at >= 0; at = original.indexOf(find, at + find.length)) {
      positions.push(at);
      if (!all) break;
    }
    for (const at of positions.reverse()) node.content = rewriteInline(node.content, at, at + find.length, replacement);
    if (!node.content.length) delete node.content;
    return positions.length;
  }
  let changes = 0;
  for (const child of node.content) {
    changes += replaceWordText(child, find, replacement, all);
    if (!all && changes) break;
  }
  return changes;
}

function rewriteInline(nodes, begin, end, replacement) {
  let start = 0;
  let inserted = false;
  const pushText = (node, text) => text ? [{ ...node, text }] : [];
  return nodes.flatMap(node => {
    const from = start;
    start += node.type === 'text' ? node.text.length : 1;
    if (node.type !== 'text' || start <= begin || from >= end) return [node];
    const before = pushText(node, node.text.slice(0, Math.max(0, begin - from)));
    const after = end < start ? pushText(node, node.text.slice(end - from)) : [];
    if (inserted) return [...before, ...after];
    inserted = true;
    const parts = replacement.split('\n');
    const middle = parts.flatMap((text, index) => [
      ...(index ? [{ type: 'hardBreak' }] : []), ...pushText(node, text),
    ]);
    return [...before, ...middle, ...after];
  });
}

function editSheet(content, operation) {
  const sheets = sheetsOf(content);
  if (operation.action === 'add_sheet' || operation.action === 'rename_sheet') {
    const raw = label(operation.name, '工作表名称', 31);
    const name = sheetName(raw, '');
    if (!name || name !== raw) throw new Error('工作表名称含有无效字符。');
    if (sheets.some(sheet => sheet.name.toLowerCase() === name.toLowerCase())) throw new Error('工作表名称已存在。');
    if (operation.action === 'add_sheet') {
      if (sheets.length >= limits.sheets) throw new Error('工作表数量已达上限。');
      sheets.push(emptySheet(name));
    } else {
      const target = sheets.find(sheet => sheet.name === operation.sheet);
      if (!target) throw new Error('找不到指定工作表。');
      target.name = name;
    }
    return { content: workbook(sheets), focus: { sheet: name } };
  }
  if (operation.action !== 'set_cells') throw new Error('Excel 不支持此编辑操作。');
  const sheet = sheets.find(item => item.name === operation.sheet);
  if (!sheet) throw new Error('找不到指定工作表。');
  if (!Array.isArray(operation.cells) || !operation.cells.length || operation.cells.length > 1500) {
    throw new Error('每次最多可更新 1500 个单元格。');
  }
  let first;
  let changes = 0;
  for (const cell of operation.cells) {
    const address = typeof cell?.address === 'string' ? cell.address.trim().toUpperCase() : '';
    const match = /^([A-Z]{1,2})([1-9]\d{0,3})$/.exec(address);
    if (!match || colIndex(match[1]) >= limits.columns || +match[2] > limits.rows) throw new Error('单元格地址超出范围。');
    const raw = cell.value;
    if (raw !== null && !['number', 'boolean', 'string'].includes(typeof raw)) throw new Error('单元格值格式无效。');
    const value = raw === null ? '' : label(String(raw), '单元格内容', 20000, true);
    if (!allowedCellValue(sheet, +match[2] - 1, colIndex(match[1]), value)) throw new Error(address + ' 的值不在允许的下拉列表中。');
    if ((sheet.cells[address] ?? '') === value) continue;
    if (value) sheet.cells[address] = value;
    else delete sheet.cells[address];
    if (sheet.kinds) delete sheet.kinds[address];
    sheet.rows = Math.max(sheet.rows, +match[2]);
    sheet.columns = Math.max(sheet.columns, colIndex(match[1]) + 1);
    first ??= address;
    changes++;
  }
  return { content: workbook(sheets), focus: { sheet: sheet.name, cell: first }, changes };
}

function editSlide(content, operation) {
  const slides = content.slides;
  const action = operation.action;
  if (!['update_slide', 'insert_slide', 'delete_slide'].includes(action)) throw new Error('PPT 不支持此编辑操作。');
  const inserting = action === 'insert_slide';
  const position = index(operation.page, slides.length + Number(inserting), '幻灯片页码');
  if (action === 'delete_slide') {
    if (slides.length < 2) throw new Error('演示文稿至少需要一页。');
    slides.splice(position, 1);
    return { content, focus: { slide: slides[Math.min(position, slides.length - 1)].id } };
  }
  if (inserting && slides.length >= limits.slides) throw new Error('幻灯片数量已达上限。');
  const slide = inserting ? emptySlide() : slides[position];
  const before = JSON.stringify(slide);
  if (Object.hasOwn(operation, 'title')) slide.title = label(operation.title, '页标题', 1000, true);
  if (Object.hasOwn(operation, 'body')) slide.subtitle = label(operation.body, '页正文', 30000, true);
  if (Object.hasOwn(operation, 'notes')) slide.notes = label(operation.notes, '演讲备注', 30000, true);
  if (Object.hasOwn(operation, 'layout')) {
    if (!Object.hasOwn(slideLayouts, operation.layout)) throw new Error('幻灯片版式无效。');
    slide.layout = operation.layout;
  }
  if (Object.hasOwn(operation, 'color')) slide.color = hex(operation.color);
  if (inserting) slides.splice(position, 0, slide);
  return { content, focus: { slide: slide.id }, changes: Number(inserting || before !== JSON.stringify(slide)) };
}

function editMind(content, operation) {
  const { nodes } = content;
  const action = operation.action;
  const node = nodes.find(item => item.id === (action === 'add_node' ? operation.parent : operation.node));
  if (!node) throw new Error('思维导图中找不到指定节点。');
  if (action === 'add_node') {
    if (nodes.length >= limits.nodes) throw new Error('思维导图节点已达上限。');
    const color = operation.color == null ? node.color || mapColors[0] : hex(operation.color);
    const added = mapNode(label(operation.label, '主题', 180), node.id, color);
    added.x = node.x + 211;
    added.y = Math.max(node.y, ...nodes.filter(item => item.parent === node.id).map(item => item.y + 58));
    nodes.push(added);
    if (content.layout && content.layout !== 'right') layoutMind(nodes, content.layout);
    return { content, focus: { node: added.id } };
  }
  if (action === 'delete_branch') {
    if (node.parent === null) throw new Error('中心主题不能删除。');
    const removed = new Set([node.id]);
    let count = 0;
    while (count !== removed.size) {
      count = removed.size;
      for (const item of nodes) if (removed.has(item.parent)) removed.add(item.id);
    }
    content.nodes = nodes.filter(item => !removed.has(item.id));
    if (content.relations) content.relations = content.relations.filter(item => !removed.has(item.from) && !removed.has(item.to));
    return { content, focus: { node: node.parent }, changes: removed.size };
  }
  if (action === 'rename_node') node.label = label(operation.label, '主题', 180);
  else if (action === 'recolor_node') node.color = hex(operation.color);
  else throw new Error('思维导图不支持此编辑操作。');
  return { content, focus: { node: node.id } };
}
