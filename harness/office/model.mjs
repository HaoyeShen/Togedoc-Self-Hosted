import { colName } from './formula.mjs';

export const formats = {
  word: { label: 'Word 文档', extension: 'docx', icon: 'file-text', summary: '富文本、标题、列表和表格' },
  sheet: { label: 'Excel 工作簿', extension: 'xlsx', icon: 'table', summary: '工作表、数据和公式' },
  slide: { label: 'PPT 演示文稿', extension: 'pptx', icon: 'presentation', summary: '幻灯片、版式和讲稿' },
  mind: { label: '思维导图', extension: 'json', icon: 'mind', summary: '主题、子节点和分支' },
  board: { label: '白板', extension: 'json', icon: 'pen', summary: '自由绘制、文字和批注' },
  python: { label: 'Python 脚本', extension: 'py', icon: 'code', summary: 'Python 源代码' },
};

export const limits = { sheets: 30, rows: 1000, columns: 100, slides: 200, nodes: 500 };
export const mapColors = ['#2563eb', '#0284c7', '#7c3aed', '#d97706', '#e11d48', '#4f46e5'];
export const mindLayouts = { right: '向右展开', left: '向左展开', both: '左右展开', down: '组织架构', timeline: '时间轴', tree: '目录树' };
export const mindThemes = {
  cobalt: { label: '纯净蓝白', background: '#f6f8fb', surface: '#ffffff', ink: '#0f172a' },
  sage: { label: '晴空雾白', background: '#f8fafc', surface: '#ffffff', ink: '#1e293b' },
  paper: { label: '暖白纸张', background: '#faf6ef', surface: '#fffdf9', ink: '#3f352c' },
  night: { label: '深空午夜', background: '#0f172a', surface: '#1e293b', ink: '#f1f5f9' },
};
export const mindMarkers = { star: '★', done: '✓', question: '？', alert: '！', smile: '🙂', idea: '💡', heart: '❤️' };
export const mindShapes = { rounded: '圆角矩形', rectangle: '矩形', pill: '胶囊' };
export const mindBorders = { solid: '实线', dashed: '虚线', dotted: '点线' };
export const embeddedImage = value => typeof value === 'string' && value.length <= 7_000_000 &&
  /^data:image\/(png|jpe?g|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : '';
export const slideThemes = ['#ffffff', '#eff6ff', '#f8fafc', '#f5f3ff', '#fefce8', '#0f172a'];
export const slideLayouts = { cover: '封面', content: '标题与正文', statement: '重点陈述' };
export const numberFormats = {
  '0': { label: '整数', options: { maximumFractionDigits: 0 } },
  '0.00': { label: '两位小数', options: { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false } },
  '0.00%': { label: '百分比', options: { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 } },
  '"¥"#,##0.00': { label: '人民币', options: { style: 'currency', currency: 'CNY' } },
};
export const wordParagraph = text => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) });
export const validColor = (value, fallback = '#ffffff') => /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
export const cleanName = (value, fallback = '未命名') => String(value ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 120) || fallback;

export function officeLink(value) {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try {
    const url = new URL(value.trim());
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

export function emptySheet(name = '工作表 1') {
  return { name, cells: {}, rows: 24, columns: 10 };
}

export function emptySlide(layout = 'content') {
  return { id: crypto.randomUUID(), title: '', subtitle: '', notes: '', color: slideThemes[0], layout };
}

export function mapNode(label, parent = null, color = mapColors[0]) {
  return { id: crypto.randomUUID(), parent, label, x: 32, y: 32, color };
}

export function blankContent(type) {
  if (type === 'board') return { objects: [] };
  if (type === 'python') return { source: '' };
  if (type === 'word') return { type: 'doc', content: [wordParagraph('')] };
  if (type === 'sheet') return { ...emptySheet(), extraSheets: [] };
  if (type === 'slide') return { slides: [emptySlide('cover')] };
  return { nodes: [mapNode('中心主题')] };
}

export function sheetsOf(content) {
  const { extraSheets = [], ...first } = content;
  return [first, ...extraSheets];
}

export function workbook(sheets) {
  return { ...sheets[0], extraSheets: sheets.slice(1) };
}

export function sheetName(value, fallback) {
  return cleanName(value, fallback).replace(/[\\/?*\[\]:]/g, '').slice(0, 31) || fallback;
}

export function mindCard(node) {
  const prefix = mindMarkers[node.marker] ? mindMarkers[node.marker] + ' ' : '';
  const task = { todo: '○ ', doing: '◐ ', done: '☑ ' }[node.task];
  const label = (typeof task === 'string' ? task : '') + prefix + (node.label || '未命名主题');
  const lines = [];
  let line = '', used = 0, widest = 0;
  function flush() { lines.push(line); widest = Math.max(widest, used); line = ''; used = 0; }
  for (const char of label) {
    if (char === '\n') { flush(); continue; }
    const units = /[il.,'! |]/.test(char) ? 5 : /[a-z0-9]/.test(char) ? 9 : char.codePointAt(0) < 128 ? 13 : 16;
    if (used + units > 244 && used) flush();
    line += char;
    used += units;
  }
  flush();
  const tagWidth = Math.min(300, [...(node.tag || '')].length * 10);
  const width = Math.max(68, Math.max(widest, tagWidth) + 24 + (node.image ? 31 : 0));
  return { width, height: Math.max(38, lines.length * 18 + 14 + (node.tag ? 14 : 0)), lines };
}

export function layoutMind(nodes, direction = 'right') {
  const byParent = new Map();
  for (const node of nodes) {
    const siblings = byParent.get(node.parent) ?? [];
    siblings.push(node);
    byParent.set(node.parent, siblings);
  }
  const cards = nodes.map(mindCard);
  const column = Math.max(156, ...cards.map(card => card.width));
  const row = Math.max(38, ...cards.map(card => card.height));
  let nextRow = 0;
  function visit(node, depth, side) {
    const children = byParent.get(node.id) ?? [];
    const positions = children.map((child, index) =>
      visit(child, depth + 1, direction === 'both' && depth === 0 ? (index % 2 ? -1 : 1) : side));
    const across = positions.length ? (positions[0] + positions.at(-1)) / 2 : nextRow++;
    if (direction === 'down') {
      node.x = 36 + across * (column + 24);
      node.y = 46 + depth * (row + 48);
    } else {
      node.x = 36 + depth * side * (column + 55);
      node.y = 46 + across * (row + 35);
    }
    return across;
  }
  const root = byParent.get(null)?.[0];
  if (!root) return nodes;
  if (direction === 'tree') {
    let top = 38;
    function place(node, depth) {
      node.x = 36 + depth * 35;
      node.y = top;
      top += mindCard(node).height + (node.summary ? 42 : 22);
      for (const child of byParent.get(node.id) ?? []) place(child, depth + 1);
    }
    place(root, 0);
    return nodes;
  }
  if (direction === 'timeline') {
    // One column per milestone, with compact, chronological substeps.
    root.x = 36;
    root.y = 46;
    let x = root.x + mindCard(root).width + 62;
    for (const milestone of byParent.get(root.id) ?? []) {
      let y = root.y, right = x;
      function place(node, depth) {
        const card = mindCard(node);
        node.x = x + depth * 28;
        node.y = y;
        y += card.height + 32;
        right = Math.max(right, node.x + card.width);
        for (const child of byParent.get(node.id) ?? []) place(child, depth + 1);
      }
      place(milestone, 0);
      x = right + 62;
    }
    return nodes;
  }
  visit(root, 0, direction === 'left' ? -1 : 1);
  const offset = 36 - Math.min(...nodes.map(node => node.x));
  if (offset) for (const node of nodes) node.x += offset;
  return nodes;
}

export function mindConnector(from, to, direction, relation = false) {
  const a = mindCard(from), b = mindCard(to);
  if (relation) {
    const x = from.x + a.width / 2, y = from.y + a.height / 2, endX = to.x + b.width / 2, endY = to.y + b.height / 2;
    return 'M' + x + ' ' + y + ' Q' + ((x + endX) / 2 + 28) + ' ' + ((y + endY) / 2 - 55) + ' ' + endX + ' ' + endY;
  }
  if (direction === 'timeline' && from.parent === null) {
    return 'M' + (from.x + a.width / 2) + ' ' + from.y + 'V' + Math.max(8, from.y - 24) +
      'H' + (to.x + b.width / 2) + 'V' + to.y;
  }
  if (direction === 'tree' || direction === 'timeline') {
    return 'M' + (from.x + 14) + ' ' + (from.y + a.height) + 'V' + (to.y + b.height / 2) + 'H' + to.x;
  }
  if (direction === 'down') {
    const x = from.x + a.width / 2, y = from.y + a.height, endX = to.x + b.width / 2, endY = to.y;
    const bend = (y + endY) / 2;
    return 'M' + x + ' ' + y + ' C' + x + ' ' + bend + ' ' + endX + ' ' + bend + ' ' + endX + ' ' + endY;
  }
  const rightward = to.x >= from.x;
  const x = from.x + (rightward ? a.width : 0), y = from.y + a.height / 2;
  const endX = to.x + (rightward ? 0 : b.width), endY = to.y + b.height / 2;
  const bend = (x + endX) / 2;
  return 'M' + x + ' ' + y + ' C' + bend + ' ' + y + ' ' + bend + ' ' + endY + ' ' + endX + ' ' + endY;
}

export function mindFrames(nodes) {
  const children = new Map();
  for (const node of nodes) {
    const branch = children.get(node.parent) ?? [];
    branch.push(node);
    children.set(node.parent, branch);
  }
  const frames = [];
  function box(node) {
    const bounds = { left: node.x, top: node.y, right: node.x + mindCard(node).width, bottom: node.y + mindCard(node).height };
    for (const child of children.get(node.id) ?? []) {
      const nested = box(child);
      bounds.left = Math.min(bounds.left, nested.left);
      bounds.top = Math.min(bounds.top, nested.top);
      bounds.right = Math.max(bounds.right, nested.right);
      bounds.bottom = Math.max(bounds.bottom, nested.bottom);
    }
    if (node.boundary || node.summary) frames.push({ ...bounds, node });
    return bounds;
  }
  for (const root of nodes.filter(node => node.parent === null)) box(root);
  return frames.reverse();
}

export function mindBounds(nodes) {
  let right = 0;
  let bottom = 0;
  for (const node of nodes) {
    right = Math.max(right, node.x + mindCard(node).width + 36);
    bottom = Math.max(bottom, node.y + mindCard(node).height + 32);
  }
  return { width: Math.max(560, right), height: Math.max(320, bottom) };
}

export const generationShapes = {
  python: '{"title":"文件名","source":"完整的 Python 源代码"}',
  word: '{"title":"文件名","markdown":"使用 Markdown 编写完整正文，可用标题、列表和表格"}',
  sheet: '{"title":"文件名","sheets":[{"name":"工作表名","rows":[["表头1","表头2"],["示例行",10],["合计","=SUM(B2:B2)"]]}]}',
  slide: '{"title":"文件名","slides":[{"title":"页标题","body":"分行正文","notes":"演讲备注","layout":"cover|content|statement","color":"#ffffff"}]}',
  mind: '{"title":"文件名","root":{"label":"中心主题","children":[{"label":"一级分支","children":[{"label":"子主题"}]}]}}',
};

function requiredArray(value, max, label, allowEmpty = false) {
  if (!Array.isArray(value) || (!allowEmpty && !value.length) || value.length > max) {
    throw new Error(label + '格式无效或超过 ' + max + '。');
  }
  return value;
}

export function generationData(type, output) {
  const text = String(output).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    const begin = text.indexOf('{');
    const end = text.lastIndexOf('}');
    try { data = JSON.parse(text.slice(begin, end + 1)); }
    catch { throw new Error('模型没有返回可用的文档结构，请重试或缩短生成要求。'); }
  }
  if (!data || typeof data !== 'object') throw new Error('模型返回的文档结构无效。');
  const name = cleanName(data.title, '未命名' + formats[type].label);
  if (type === 'python') {
    if (typeof data.source !== 'string' || !data.source.trim()) throw Error('模型返回的 Python 源码为空。');
    return { name, content: { source: data.source } };
  }
  if (type === 'word') {
    if (typeof data.markdown !== 'string' || !data.markdown.trim()) throw new Error('模型返回的 Word 正文为空。');
    return { name, markdown: data.markdown };
  }
  if (type === 'sheet') {
    const sheets = requiredArray(data.sheets, limits.sheets, '工作表').map((item, index) => {
      const fallback = '工作表 ' + (index + 1);
      const sheet = emptySheet(sheetName(item?.name, fallback));
      const rows = requiredArray(item?.rows, limits.rows, '表格行数');
      sheet.rows = Math.min(limits.rows, Math.max(sheet.rows, rows.length + 4));
      rows.forEach((row, y) => {
        requiredArray(row, limits.columns, '表格列数', true).forEach((value, x) => {
          if (value != null && !['string', 'number', 'boolean'].includes(typeof value)) throw new Error('表格单元格需要是文本、数字或公式。');
          if (value != null && value !== '') sheet.cells[colName(x) + (y + 1)] = String(value);
        });
        sheet.columns = Math.max(sheet.columns, row.length);
      });
      return sheet;
    });
    return { name, content: workbook(sheets) };
  }
  if (type === 'slide') {
    const slides = requiredArray(data.slides, limits.slides, '幻灯片').map((item, index) => {
      const slide = emptySlide(Object.hasOwn(slideLayouts, item?.layout) ? item.layout : index ? 'content' : 'cover');
      slide.title = cleanName(item?.title, '第 ' + (index + 1) + ' 页');
      slide.subtitle = typeof item?.body === 'string' ? item.body : '';
      slide.notes = typeof item?.notes === 'string' ? item.notes : '';
      slide.color = validColor(item?.color);
      return slide;
    });
    return { name, content: { slides } };
  }
  const nodes = [];
  function visit(item, parent, color, depth) {
    if (typeof item?.label !== 'string' || !item.label.trim() || nodes.length >= limits.nodes || depth > 40) {
      throw new Error('模型返回的思维导图主题无效或过多。');
    }
    const node = mapNode(item.label.trim().slice(0, 180), parent, color);
    nodes.push(node);
    requiredArray(item.children ?? [], limits.nodes, '子主题', true).forEach((child, index) =>
      visit(child, node.id, parent === null ? mapColors[index % mapColors.length] : color, depth + 1));
  }
  visit(data.root, null, mapColors[0], 0);
  return { name, content: { nodes: layoutMind(nodes) } };
}
