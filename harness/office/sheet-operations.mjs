import { colName, colIndex } from './formula.mjs';
import { emptySheet, limits, validColor } from './model.mjs';
import { allowedCellValue, cellRange, rangeAddress, sheetCell, sheetValue, shownRow } from './sheet-tools.mjs';

export function forRange(sheet, area, apply) {
  for (let r = area.top; r <= area.bottom; r++) {
    if (!shownRow(sheet,r)) continue;
    for (let c = area.left; c <= area.right; c++) apply(sheetCell(r,c), r, c);
  }
}
const numeric = value => String(value).trim() !== '' && Number.isFinite(Number(value));
const cellMaps = ['cells','kinds','notes','styles','numberFormats'];

export function selectionStats(sheet, area, cache = new Map()) {
  let n = 0, total = 0, count = 0, min = Infinity, max = -Infinity;
  forRange(sheet,area,key => {
    if (sheet.cells[key] == null) return;
    const value = sheetValue(sheet,key,cache);
    if (value !== '') count++;
    if (!numeric(value)) return;
    const number = Number(value);
    total += number;
    min = Math.min(min,number);
    max = Math.max(max,number);
    n++;
  });
  return { count, ...(n && { total, average:total/n, min, max }) };
}

// Visit A1 references, preserving literal text, escaped quotes, mixed references
// and ranges. Avoid guessing how to shift an unsupported external reference.
const refs = /"(?:[^"]|"")*"|(?<![\w.$])(\$?)([A-Z]{1,3})(\$?)([1-9]\d{0,6})(?::(\$?)([A-Z]{1,3})(\$?)([1-9]\d{0,6}))?(?![\w.(])/gi;
const external = formula => /[!\[\]]/.test(formula.replace(/"(?:[^"]|"")*"|#REF!/g,''));
function mapRefs(formula, shift) {
  if (external(formula)) throw Error('跨表或外部引用无法安全移动，请先转换为值。');
  return formula.replace(refs, (match, dx, col, dy, row, dx2, col2, dy2, row2) => {
    if (!col) return match;
    const start = { x:colIndex(col), y:Number(row)-1, dx, dy };
    const end = col2 ? { x:colIndex(col2), y:Number(row2)-1, dx:dx2, dy:dy2 } : null;
    if (!shift(start, end)) return '#REF!';
    const format = point => point.dx + colName(point.x) + point.dy + (point.y + 1);
    return format(start) + (end ? ':' + format(end) : '');
  });
}

export function translateFormula(formula, down, right) {
  return mapRefs(formula, (a,b) => {
    for (const p of b ? [a,b] : [a]) {
      if (!p.dx) p.x += right;
      if (!p.dy) p.y += down;
      if (p.x < 0 || p.y < 0 || p.x >= 16384 || p.y >= 1048576) return false;
    }
    return true;
  });
}

// Excel and Numbers quote tabs, embedded quotes and line breaks in TSV.
// Parse a whole matrix before committing. Never silently crop a pasted table.
function limitError() { return Error('工作表已达到行数或列数上限。'); }

export function readClipboard(text) {
  const input = text.replace(/\r\n?/g,'\n');
  const rows = [];
  let row = [], value = '', quoted = false;
  const push = () => {
    if (row.length >= limits.columns) throw limitError();
    row.push({ value });
    value = '';
  };
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char !== '"') value += char;
      else if (input[i+1] === '"') { value += '"'; i++; }
      else if (i+1 === input.length || /[\t\n]/.test(input[i+1])) quoted = false;
      else value += char;
    } else if (char === '"' && value === '') quoted = true;
    else if (char === '\t') push();
    else if (char === '\n') {
      push();
      if (rows.length >= limits.rows) throw limitError();
      rows.push(row);
      row = [];
    } else value += char;
  }
  if (quoted) throw Error('粘贴内容中的引号没有配对，请检查后重试。');
  if (row.length || value || !input.endsWith('\n')) {
    push();
    if (rows.length >= limits.rows) throw limitError();
    rows.push(row);
  }
  return rows;
}

export function copyCells(sheet, area, display) {
  const rows = [], lines = [];
  let prev;
  forRange(sheet,area,(key,r,c) => {
    if (r !== prev) { rows.push([]); lines.push([]); prev = r; }
    const shown = String(display(key));
    lines.at(-1).push(/[\t\n\r"]/.test(shown) ? '"' + shown.replaceAll('"','""') + '"' : shown);
    rows.at(-1).push({ r,c, value:String(sheet.cells[key] ?? ''), kind:sheet.kinds?.[key],
      styles:structuredClone(sheet.styles?.[key]), numberFormats:sheet.numberFormats?.[key] });
  });
  return { rows, text:lines.map(line => line.join('\t')).join('\n') };
}

export function pasteCells(sheet, area, rows) {
  if (!rows.length || !rows[0].length) return;
  const repeat = rows.length === 1 && rows[0].length === 1;
  const height = repeat ? area.bottom - area.top + 1 : rows.length;
  const width = repeat ? area.right - area.left + 1 : Math.max(...rows.map(items => items.length));
  if (area.left + width > limits.columns) throw limitError();
  let target = area.top;
  const writes = [];
  for (let i = 0; i < height; i++) {
    if (!repeat) while (target < limits.rows && !shownRow(sheet,target)) target++;
    if (target >= limits.rows) throw limitError();
    const fields = repeat ? rows[0] : rows[i];
    if (shownRow(sheet,target)) {
      for (let j = 0; j < (repeat ? width : fields.length); j++) {
        const cell = fields[repeat ? 0 : j];
        const col = area.left + j;
        let value = cell.value;
        if (cell.kind !== 's' && value.startsWith('=') && (cell.r != null || repeat && (i || j))) {
          value = translateFormula(value,target-(cell.r ?? area.top),col-(cell.c ?? area.left));
        }
        if (!allowedCellValue(sheet,target,col,value)) throw Error('所选区域不符合下拉列表验证，未更改任何单元格。');
        writes.push({ key:sheetCell(target,col), cell, value });
      }
    }
    target++;
  }
  if (!writes.length) return;
  sheet.rows = Math.max(sheet.rows,target);
  sheet.columns = Math.max(sheet.columns,area.left+width);
  for (const {key,cell,value} of writes) {
    if (value !== '') sheet.cells[key] = value;
    else delete sheet.cells[key];
    if (cell.kind) (sheet.kinds ??= {})[key] = cell.kind;
    else if (sheet.kinds) delete sheet.kinds[key];
    if (cell.r != null) for (const field of ['styles','numberFormats']) {
      if (cell[field] != null) (sheet[field] ??= {})[key] = structuredClone(cell[field]);
      else if (sheet[field]) delete sheet[field][key];
    }
  }
  return { top:area.top, left:area.left, bottom:target-1, right:area.left+width-1 };
}

// Build and validate a complete write set before changing the document.
export function fillRange(sheet, area, mode, start = 1, step = 1) {
  const changes = [];
  let first = -1, n = 0;
  forRange(sheet,area,(key,r,c) => {
    if (first < 0) first = r;
    const srcRow = mode === 'down' ? first : r;
    const srcCol = mode === 'right' ? area.left : c;
    const source = sheetCell(srcRow,srcCol);
    let value = String(sheet.cells[source] ?? ''), kind = sheet.kinds?.[source];
    if (mode === 'series') {
      const next = start + step * n++;
      if (!Number.isFinite(next)) throw Error('请输入有效的起始值和步长。');
      value = String(Number(next.toPrecision(15)));
      kind = undefined;
    } else if (mode === 'trim') {
      if (value.startsWith('=') && kind !== 's') return;
      value = value.trim().replace(/[ \t]+/g, ' ');
      if (value === sheet.cells[key] || !sheet.cells[key]) return;
      if (value.startsWith('=')) kind = 's';
    } else {
      if (key === source) return;
      if (kind !== 's' && value.startsWith('=')) value = translateFormula(value,r-srcRow,c-srcCol);
    }
    if (!allowedCellValue(sheet,r,c,value)) throw Error('所选区域不符合下拉列表验证，未更改任何单元格。');
    changes.push({ key, source, value, kind });
  });
  for (const {key, source, value, kind} of changes) {
    if (value !== '') sheet.cells[key] = value;
    else delete sheet.cells[key];
    if (kind) (sheet.kinds ??= {})[key] = kind;
    else if (sheet.kinds) delete sheet.kinds[key];
    if (key !== source) for (const field of ['styles','numberFormats']) {
      if (sheet[field]?.[source] != null) sheet[field][key] = structuredClone(sheet[field][source]);
      else if (sheet[field]) delete sheet[field][key];
    }
  }
  return changes.length;
}

export function editAxis(sheet, axis, at, remove) {
  const row = axis === 'rows', coordinate = row ? 'y' : 'x';
  if (at < 0 || at >= sheet[axis] || !Number.isInteger(at)) throw Error('请选择有效的行或列。');
  if (!remove && sheet[axis] >= limits[axis]) throw Error('工作表已达到行数或列数上限。');
  if (remove && sheet[axis] === 1) throw Error('请保留至少一行和一列。');
  const shift = i => i < at ? i : remove ? i > at ? i-1 : null : i+1;
  function move(start,end) {
    if (!end || end[coordinate] === start[coordinate]) {
      const value = shift(start[coordinate]);
      if (value === null) return false;
      start[coordinate] = value;
      if (end) end[coordinate] = value;
    } else {
      const [low,high] = start[coordinate] < end[coordinate] ? [start,end] : [end,start];
      low[coordinate] = shift(low[coordinate]) ?? at;
      high[coordinate] = shift(high[coordinate]) ?? at - 1;
    }
    return true;
  }
  const next = { ...sheet, [axis]:sheet[axis] + (remove ? -1 : 1) };
  for (const map of cellMaps) if (sheet[map]) {
    next[map] = {};
    for (const [key, value] of Object.entries(sheet[map])) {
      const target = mapRefs(key,move);
      if (target === '#REF!') continue;
      next[map][target] = map === 'cells' && sheet.kinds?.[key] !== 's' && String(value).startsWith('=') ?
        mapRefs(String(value),move) : value;
    }
  }
  for (const field of ['charts','validation','conditional']) if (sheet[field]) {
    next[field] = sheet[field].flatMap(entry => {
      const range = mapRefs(entry.range,move);
      const area = cellRange(range,next.rows,next.columns);
      if (field === 'charts' && (!area || area.right-area.left !== 1 || area.bottom-area.top > 60))
        throw Error('操作会破坏图表范围，请先调整图表。');
      return area ? [{...entry,range}] : [];
    });
  }
  if (sheet.filter) {
    const range = mapRefs(sheet.filter.range,move);
    const column = row ? sheet.filter.column : shift(sheet.filter.column);
    const area = cellRange(range, next.rows,next.columns);
    if (!area || column === null || area.top === area.bottom || (row && remove && at === cellRange(sheet.filter.range)?.top)) delete next.filter;
    else next.filter = {...sheet.filter, range, column};
  }
  if (sheet.freeze) next.freeze = {...sheet.freeze, [axis]:Math.min(sheet.freeze[axis] ?? 0,next[axis]-1)};
  return next;
}

export function conditionalColors(sheet, cache) {
  const result = new Map();
  for (const rule of sheet.conditional ?? []) {
    const area = cellRange(rule.range, sheet.rows, sheet.columns);
    if (!area) continue;
    const counts = new Map();
    const mode = rule.mode;
    const valueOf = key => sheetValue(sheet,key,cache);
    if (mode === 'duplicate') forRange(sheet,area,key => {
      const value = String(valueOf(key)).toLocaleLowerCase();
      if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
    });
    forRange(sheet,area,key => {
      const value = valueOf(key);
      const folded = String(value).toLocaleLowerCase();
      const match = mode === 'duplicate' ? counts.get(folded) > 1 :
        mode === 'blank' ? value === '' :
        mode === 'contains' ? folded.includes(String(rule.value).toLocaleLowerCase()) :
        numeric(value) && (mode === 'above' ? +value > +rule.value : mode === 'below' && +value < +rule.value);
      if (match) result.set(key, validColor(rule.color,'#2563eb'));
    });
  }
  return result;
}

export function buildReport(sheet, area, options) {
  const {mode, group, measure, split, method = 'sum'} = options;
  const cache = new Map();
  const rows = [];
  for (let r = area.top; r <= area.bottom; r++) {
    if (!shownRow(sheet,r)) continue;
    const values = [];
    for (let c = area.left; c <= area.right; c++) values.push(sheetValue(sheet,sheetCell(r,c),cache));
    rows.push(values);
  }
  if (!rows.length) throw Error('所选范围没有可见数据。');
  if (mode === 'transpose') {
    if (rows.length > limits.columns) throw Error('转置后的列数不能超过 100。');
    return rows[0].map((_,i) => rows.map(row => row[i]));
  }
  if (mode === 'unique') {
    const seen = new Set();
    return rows.filter((values, index) => {
      if (index === 0 && options.header) return true;
      const key = JSON.stringify((group == null ? values : [values[group]]).map(v => String(v).trim().toLocaleLowerCase()));
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  if (mode === 'split') {
    if (!options.separator || area.left !== area.right) throw Error('请选择一列并指定分隔符。');
    const parts = rows.map(([value]) => String(value).split(options.separator));
    if (parts.some(row => row.length > limits.columns)) throw Error('拆分后的列数不能超过 100。');
    return parts;
  }
  const header = rows.shift();
  if (!rows.length || [group,measure,split].some(i => i != null && (!Number.isInteger(i) || i < 0 || i >= header.length)))
    throw Error('请包含表头和至少一行数据，并选择有效的列。');
  const groups = new Map(), labels = new Set();
  for (const row of rows) {
    if (row.every(cell => cell === '')) continue;
    const name = String(row[group]), category = split == null ? null : String(row[split]);
    labels.add(category);
    if (labels.size >= limits.columns) throw Error('分类过多，请缩小数据范围。');
    if (!groups.has(name)) groups.set(name,new Map());
    const data = groups.get(name);
    const values = data.get(category) ?? [];
    if (method === 'count' ? row[measure] !== '' : numeric(row[measure])) values.push(Number(row[measure]));
    data.set(category, values);
  }
  if (!groups.size) throw Error('所选范围没有可见数据。');
  function aggregate(values) {
    if (!values?.length) return method === 'count' ? 0 : '';
    if (method === 'count') return values.length;
    if (method === 'max') return Math.max(...values);
    if (method === 'min') return Math.min(...values);
    const total = values.reduce((a,b) => a + b,0);
    return Number((method === 'avg' ? total/values.length : total).toPrecision(15));
  }
  return [[header[group], ...[...labels].map(category => category == null ? header[measure] : category || '—')],
    ...[...groups].map(([name, data]) => [name,...[...labels].map(label => aggregate(data.get(label)))])];
}

// Reports contain snapshots. An imported literal beginning with "=" must not
// turn into an executable spreadsheet expression in the new sheet.
export function reportSheet(name, rows, header) {
  const output = emptySheet(name);
  output.rows = Math.max(output.rows,rows.length);
  output.columns = Math.max(output.columns,...rows.map(row => row.length));
  output.kinds = {};
  output.styles = {};
  if (header) output.freeze = {rows:1, columns:0};
  rows.forEach((row,r) => row.forEach((value,c) => {
    const key = sheetCell(r,c);
    if (value !== '') output.cells[key] = String(value);
    if (String(value).startsWith('=') || /^0\d/.test(String(value))) output.kinds[key] = 's';
    if (header && !r) output.styles[key] = { bold:true, background:'#2563eb', color:'#ffffff' };
  }));
  return output;
}
