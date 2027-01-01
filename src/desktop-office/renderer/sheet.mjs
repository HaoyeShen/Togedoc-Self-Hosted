import { toolFinder } from './tool-finder.mjs';
import { uuidv4 } from 'lib0/random';
import { sheetData } from './sheet-data.mjs';
import { conditionalColors, copyCells, pasteCells, readClipboard, forRange, selectionStats } from '../sheet-operations.mjs';
import { colIndex, colName } from '../formula.mjs';
import { emptySheet, limits, numberFormats, sheetName, sheetsOf, workbook, validColor } from '../model.mjs';
import { allowedCellValue, cellRange, listRule, rangeAddress, rangeContains, sheetCell as keyOf, sheetValue, shownRow } from '../sheet-tools.mjs';
import { action, editDialog, el, field, iconAction, iconColor, iconSelect, selectField, toolGroup, toolPages } from './ui.mjs';
import { sheetChartEditor } from './sheet-charts.mjs';

const rowPage = 30;
const columnPage = 12;
const sortText = new Intl.Collator('zh-CN', { numeric: true });

export function sheetEditor(host, file, save, toast, context) {
  let endpoint;
  let drag;
  let cache = new Map();
  const lifecycle = new AbortController();
  let sheets = sheetsOf(file.content);
  let index = 0;
  let row = 0;
  let column = 0;
  let top = 0;
  let left = 0;
  let gridInputs = new Map();
  let showFormulas = false;
  let history = [structuredClone(file.content)];
  let historyIndex = 0;
  const formatters = new Map(Object.entries(numberFormats).map(([code, value]) => [code, new Intl.NumberFormat('zh-CN', value.options)]));
  const current = () => sheets[index];
  const tools = el('div', 'office-editor-toolbar');
  const scroller = el('div', 'sheet-scroll');
  const bar = el('div', 'sheet-formula-bar');
  const tabs = el('div', 'sheet-tabs');
  const summary = el('div', 'sheet-selection-stats');
  summary.setAttribute('role','status');
  summary.hidden = true;
  const name = field('input', '工作表名称', current().name);
  const address = field('input', '单元格地址', 'A1');
  const formula = field('input', '公式栏');
  const range = el('span', 'office-muted');
  const rowPrevious = iconAction('up', '向上翻行', () => navigate(Math.max(0, top - rowPage), column));
  const rowNext = iconAction('down', '向下翻行', () => navigate(Math.min(current().rows - 1, top + rowPage), column));
  const columnPrevious = iconAction('left', '向左翻列', () => navigate(row, Math.max(0, left - columnPage)));
  const columnNext = iconAction('right', '向右翻列', () => navigate(row, Math.min(current().columns - 1, left + columnPage)));
  const undo = iconAction('undo', '撤销单元格或工作表修改', () => restoreHistory(-1));
  const redo = iconAction('redo', '重做单元格或工作表修改', () => restoreHistory(1));
  const format = iconSelect('percent', '单元格数字格式',
    [['', '常规'], ...Object.entries(numberFormats).map(([id, spec]) => [id, spec.label])], '');
  const stats = iconSelect('sigma', '插入统计公式',
    [['', '选择统计公式'], ['SUM', '求和'], ['AVERAGE', '平均值'], ['MEDIAN', '中位数'], ['MIN', '最小值'], ['MAX', '最大值'], ['COUNT', '数字计数']], '');

  function selection() {
    const r = endpoint?.row ?? row, c = endpoint?.column ?? column;
    return { area: { top:Math.min(r,row), bottom:Math.max(r,row), left:Math.min(c,column), right:Math.max(c,column) },
      multiple: r !== row || c !== column };
  }

  function selectArea(area) {
    row = area.top;
    column = area.left;
    endpoint = { row:area.bottom,column:area.right };
    const oldTop = top, oldLeft = left;
    clampGrid();
    if (oldTop !== top || oldLeft !== left) renderGrid();
    else updateSelection();
  }

  function updateCellStyle(patch) {
    finishCellEdit();
    const sheet = current();
    sheet.styles ??= {};
    forRange(sheet,selection().area,key => {
      const next = { ...(sheet.styles[key] || {}), ...patch };
      for (const [k, v] of Object.entries(next)) {
        if (v === false || v === '' || v === null || v === undefined) delete next[k];
      }
      if (Object.keys(next).length) sheet.styles[key] = next;
      else delete sheet.styles[key];
    });
    store();
    renderGrid();
  }

  const boldBtn = iconAction('bold', '单元格加粗', () => {
    const key = keyOf(row, column);
    updateCellStyle({ bold: !current().styles?.[key]?.bold });
  });
  const italicBtn = iconAction('italic', '单元格斜体', () => {
    const key = keyOf(row, column);
    updateCellStyle({ italic: !current().styles?.[key]?.italic });
  });
  const textColor = iconColor('text', '单元格文字颜色', '#0f172a');
  textColor.input.addEventListener('input', () => updateCellStyle({ color: textColor.input.value }));
  const fillColor = iconColor('fill', '单元格填充色', '#eff6ff');
  fillColor.input.addEventListener('input', () => updateCellStyle({ background: fillColor.input.value }));
  const cellAlign = iconSelect('align', '单元格对齐', [['left', '左对齐'], ['center', '居中'], ['right', '右对齐']], 'left');
  cellAlign.input.addEventListener('change', () => updateCellStyle({ align: cellAlign.input.value }));
  const clearStyleBtn = iconAction('clear-format', '清除单元格样式', () => {
    finishCellEdit();
    const sheet = current();
    forRange(sheet,selection().area,key => {
      if (sheet.styles) delete sheet.styles[key];
      if (sheet.numberFormats) delete sheet.numberFormats[key];
    });
    store();
    renderGrid();
  });

  function syncHistory() {
    undo.disabled = historyIndex < 1;
    redo.disabled = historyIndex >= history.length - 1;
  }
  function store() {
    cache.clear();
    for (const sheet of sheets.slice(1)) sheet.id ||= uuidv4();
    file.content = workbook(sheets);
    history.splice(historyIndex + 1);
    history.push(structuredClone(file.content));
    if (history.length > 30) history.shift();
    historyIndex = history.length - 1;
    syncHistory();
    save();
  }
  function restoreHistory(change) {
    const next = historyIndex + change;
    if (next < 0 || next >= history.length) return;
    historyIndex = next;
    endpoint = undefined;
    cache.clear();
    file.content = structuredClone(history[next]);
    sheets = sheetsOf(file.content);
    index = Math.min(index, sheets.length - 1);
    clampGrid();
    name.value = current().name;
    renderTabs();
    renderGrid();
    syncHistory();
    save();
  }
  name.addEventListener('change', () => {
    current().name = sheetName(name.value, '工作表 ' + (index + 1));
    name.value = current().name;
    store();
    renderTabs();
  });
  const addRows = iconAction('row', '增加行', () => {
    if (current().rows === limits.rows) return;
    current().rows = Math.min(limits.rows, current().rows + 10);
    store();
    renderGrid();
  });
  const addColumns = iconAction('column', '增加列', () => {
    if (current().columns === limits.columns) return;
    current().columns = Math.min(limits.columns, current().columns + 4);
    store();
    renderGrid();
  });
  function finishCellEdit() {
    const active = document.activeElement;
    if (active === formula || active === gridInputs.get(keyOf(row, column))) active.blur();
  }
  const clear = iconAction('erase', '清空选中单元格', () => {
    finishCellEdit();
    let changed = false;
    forRange(current(),selection().area,key => { if (setValue(key,'')) changed = true; });
    if (!changed) return;
    store();
    refreshValues();
  });
  format.input.addEventListener('change', () => {
    finishCellEdit();
    const sheet = current();
    sheet.numberFormats ??= {};
    forRange(sheet,selection().area,key => {
      if (format.input.value) sheet.numberFormats[key] = format.input.value;
      else delete sheet.numberFormats[key];
    });
    store();
    refreshValues();
  });
  stats.input.addEventListener('change', () => {
    const method = stats.input.value;
    stats.input.value = '';
    if (!method) return;
    finishCellEdit();
    const cells = current().cells;
    let firstRow = row;
    while (firstRow && cells[keyOf(firstRow - 1, column)]) firstRow--;
    let firstColumn = column;
    if (firstRow === row) while (firstColumn && cells[keyOf(row, firstColumn - 1)]) firstColumn--;
    const range = firstRow < row ? [keyOf(firstRow, column), keyOf(row - 1, column)] :
      firstColumn < column ? [keyOf(row, firstColumn), keyOf(row, column - 1)] : null;
    if (!range) return toast('请先在目标单元格上方或左侧填写连续的数据。');
    if (commitValue(row, column, '=' + method + '(' + range.join(':') + ')')) refreshValues();
  });
  const filterButton = iconAction('filter', '筛选数据', () => arrange(true));
  const clearFilter = iconAction('filter-off', '清除筛选', () => {
    delete current().filter;
    store();
    renderGrid();
  });
  const freeze = iconAction('freeze', '冻结窗格', freezePanes);
  const quickFreezeRow = iconAction('freeze-row', '一键冻结首行', () => {
    const sheet = current();
    const isFrozen = (sheet.freeze?.rows ?? 0) === 1;
    sheet.freeze = { rows: isFrozen ? 0 : 1, columns: sheet.freeze?.columns ?? 0 };
    store();
    renderGrid();
    toast(isFrozen ? '已取消首行冻结。' : '已冻结第 1 行。');
  });
  const findReplaceBtn = iconAction('replace', '查找与替换', findReplaceCells);
  const showFormulasBtn = iconAction('formula', '显示公式', () => {
    showFormulas = !showFormulas;
    showFormulasBtn.setAttribute('aria-pressed', String(showFormulas));
    refreshValues();
  });
  showFormulasBtn.setAttribute('aria-pressed', 'false');
  const exportCsvBtn = iconAction('csv', '导出 CSV (.csv)', exportCsv);
  const note = iconAction('comment', '编辑单元格批注', editNote);
  const choose = iconAction('list-pick', '从下拉列表填入', chooseValue);
  const suggestedRange = () => selection().multiple ? rangeAddress(selection().area) : usedRange();
  const charts = sheetChartEditor(host, current, suggestedRange, store);
  const data = sheetData(host, {
    current, selection, usedRange, toast, finish:finishCellEdit, active:() => ({row,column}),
    update(replacement) {
      if (replacement) {
        sheets[index] = replacement;
        endpoint = undefined;
        clampGrid();
      }
      store();
      renderGrid();
    },
    applyValue(r,c,value) {
      commitValue(r,c,value);
      navigate(r,c);
      refreshValues();
    },
    append(sheet) {
      if (sheets.length >= limits.sheets) return '工作表数量已达上限。';
      const base = sheet.name;
      let n = 2;
      while (sheets.some(item => item.name.toLowerCase() === sheet.name.toLowerCase())) sheet.name = base + ' ' + n++;
      sheets.push(sheet);
      store();
      selectSheet(sheets.length - 1);
    },
  });
  toolPages(tools, [
    ['常用与公式', 'formula-tab', toolGroup(undo, redo), toolGroup(clear, stats.control, data.functions, showFormulasBtn, format.control, findReplaceBtn)],
    ['单元格样式', 'cell-style', toolGroup(boldBtn, italicBtn, cellAlign.control), toolGroup(textColor.control, fillColor.control, clearStyleBtn)],
    ...data.groups,
    ['排序与筛选', 'sort-filter', toolGroup(iconAction('sort', '排序数据', () => arrange(false)), filterButton, clearFilter)],
    ['数据验证与批注', 'rule', toolGroup(iconAction('validation', '设置下拉列表验证', editValidation), choose, note)],
    ['工作表与视图', 'table', toolGroup(addRows, addColumns, quickFreezeRow, freeze, exportCsvBtn),
      toolGroup(rowPrevious, rowNext, columnPrevious, columnNext, range)],
    ['图表', 'chart', charts.controls],
  ], name);
  bar.append(address, el('span', 'sheet-fx', 'ƒx'), formula);
  host.append(tools, bar, scroller, charts.panel, summary, tabs);

  const stopFinder = toolFinder(host, tools);

  function findReplaceCells() {
    finishCellEdit();
    const query = field('input', '查找内容', '');
    const replacement = field('input', '替换为', '');
    editDialog(host, '表格查找与替换', [['查找内容', query], ['替换为', replacement]], () => {
      const q = query.value;
      if (!q) return '请输入查找内容。';
      const sheet = current();
      let count = 0;
      for (const [key, val] of Object.entries(sheet.cells)) {
        if (typeof val === 'string' && val.includes(q)) {
          sheet.cells[key] = val.split(q).join(replacement.value);
          count++;
        }
      }
      if (!count) return '未找到匹配的单元格。';
      store();
      refreshValues();
      toast(`已替换 ${count} 个单元格。`);
    }, '全部替换');
  }

  function exportCsv() {
    finishCellEdit();
    const sheet = current();
    const used = cellRange(usedRange(), sheet.rows, sheet.columns) || { top: 0, left: 0, bottom: 0, right: 0 };
    const lines = [];
    for (let r = 0; r <= used.bottom; r++) {
      const vals = [];
      for (let c = 0; c <= used.right; c++) {
        const v = String(display(keyOf(r, c)) ?? '');
        vals.push(/[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
      }
      lines.push(vals.join(','));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const filename = (sheet.name || 'sheet') + '.csv';
    if (context?.saveLocal) {
      void blob.arrayBuffer().then(bytes => context.saveLocal(filename,bytes,blob.type)).catch(()=>toast('文件导出失败。'));
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('已导出 CSV 文件。');
  }

  function usedRange() {
    let bottom = row, right = column;
    for (const key of Object.keys(current().cells)) {
      if (!current().cells[key]) continue;
      const cell = cellRange(key);
      if (!cell) continue;
      bottom = Math.max(bottom, cell.bottom);
      right = Math.max(right, cell.right);
    }
    return 'A1:' + keyOf(bottom, right);
  }

  function arrange(filtering) {
    finishCellEdit();
    const sheet = current();
    const original = filtering ? sheet.filter : null;
    const area = field('input', '数据范围', original?.range || suggestedRange());
    const by = field('input', '依据列', colName(original?.column ?? column));
    const heading = field('input', '首行为标题');
    heading.type = 'checkbox';
    heading.checked = true;
    const order = selectField('排序方向', [['up', '升序'], ['down', '降序']], 'up');
    const criterion = field('input', '等于', original?.value ?? '');
    const entries = [['数据范围', area], ['依据列', by]];
    if (filtering) entries.push(['等于（留空时筛选空白）', criterion]);
    else entries.push(['首行为标题', heading], ['排序方向', order]);
    editDialog(host, filtering ? '筛选数据' : '排序数据', entries, () => {
      const selected = cellRange(area.value, sheet.rows, sheet.columns);
      const letter = by.value.trim().toUpperCase();
      const sortColumn = /^[A-Z]{1,3}$/.test(letter) ? colIndex(letter) : -1;
      if (!selected || sortColumn < selected.left || sortColumn > selected.right) return '请输入有效的范围及范围内的列，例如 A1:D20 和 B。';
      if (filtering) {
        if (selected.top === selected.bottom) return '筛选范围需要包含标题行及至少一行数据。';
        sheet.filter = { range: rangeAddress(selected), column: sortColumn, value: criterion.value };
      } else {
        const start = selected.top + Number(heading.checked);
        const orderRows = Array.from({ length: Math.max(0, selected.bottom - start + 1) }, (_, i) => start + i);
        const maps = ['cells', 'numberFormats', 'kinds', 'notes', 'styles'];
        const records = orderRows.map(y => {
          const parts = [];
          for (let c = selected.left; c <= selected.right; c++) {
            const key = keyOf(y, c);
            parts.push(maps.map(map => sheet[map]?.[key]));
          }
          return { parts, key: sheetValue(sheet, keyOf(y, sortColumn)) };
        });
        if (records.some(item => item.parts.some(([value, , kind]) => value?.startsWith('=') && kind !== 's'))) {
          return '含公式的行可能有相对引用。请选择仅含数据的范围排序。';
        }
        records.sort((a, b) => {
          if (a.key === '' || b.key === '') return Number(a.key === '') - Number(b.key === '');
          const x = Number(a.key), y = Number(b.key);
          const compared = Number.isFinite(x) && Number.isFinite(y) ? x - y : sortText.compare(a.key, b.key);
          return order.value === 'down' ? -compared : compared;
        });
        records.forEach(({ parts }, i) => parts.forEach((values, offset) => {
          const key = keyOf(orderRows[i], selected.left + offset);
          maps.forEach((map, n) => {
            if (values[n] !== undefined) (sheet[map] ??= {})[key] = values[n];
            else if (sheet[map]) delete sheet[map][key];
          });
        }));
      }
      store();
      renderGrid();
    });
  }

  function freezePanes() {
    const sheet = current();
    const frozenRows = field('input', '冻结顶部行数', String(sheet.freeze?.rows ?? 0));
    const frozenColumns = field('input', '冻结左侧列数', String(sheet.freeze?.columns ?? 0));
    for (const input of [frozenRows, frozenColumns]) {
      input.type = 'number';
      input.min = '0';
      input.max = String(input === frozenRows ? Math.min(8, sheet.rows - 1) : Math.min(5, sheet.columns - 1));
      input.required = true;
    }
    editDialog(host, '冻结窗格', [['顶部行数', frozenRows], ['左侧列数', frozenColumns]], () => {
      sheet.freeze = { rows: frozenRows.valueAsNumber, columns: frozenColumns.valueAsNumber };
      store();
      renderGrid();
    });
  }

  function editNote() {
    finishCellEdit();
    const sheet = current(), key = keyOf(row, column);
    const input = field('textarea', '批注内容', sheet.notes?.[key] ?? '');
    input.maxLength = 1500;
    editDialog(host, key + ' 单元格批注', [['批注内容（留空删除）', input]], () => {
      sheet.notes ??= {};
      if (input.value.trim()) sheet.notes[key] = input.value.trim();
      else delete sheet.notes[key];
      store();
      renderGrid();
    });
  }

  function editValidation() {
    finishCellEdit();
    const sheet = current(), existing = listRule(sheet, row, column);
    const area = field('input', '验证范围', selection().multiple ? rangeAddress(selection().area) : existing?.range ?? keyOf(row, column));
    const input = field('textarea', '列表选项', existing?.options.join('\n') ?? '');
    editDialog(host, '设置下拉列表验证', [['验证范围', area], ['每行一个选项（留空移除规则）', input]], () => {
      const target = cellRange(area.value, sheet.rows, sheet.columns);
      if (!target) return '请输入有效范围，例如 B2:B20。';
      const options = [...new Set(input.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean))];
      if (options.some(item => /[",]/.test(item)) || options.join(',').length > 253) {
        return '列表选项不能含半角逗号或双引号，总长度需少于 254 个字符。';
      }
      const ref = rangeAddress(target);
      const remaining = (sheet.validation ?? []).filter(rule => rule.range !== ref);
      if (remaining.some(rule => {
        const other = cellRange(rule.range);
        return other && target.left <= other.right && target.right >= other.left && target.top <= other.bottom && target.bottom >= other.top;
      })) return '这个范围与另一条下拉规则重叠，请先移除原规则。';
      sheet.validation = options.length ? [...remaining, { range: ref, options }] : remaining;
      store();
      renderGrid();
    });
  }

  function chooseValue() {
    finishCellEdit();
    const key = keyOf(row, column);
    const rule = listRule(current(), row, column);
    if (!rule) return;
    const choice = selectField('列表选项', rule.options.map(value => [value, value]), current().cells[key] ?? rule.options[0]);
    for (const option of choice.options) option.dataset.i18nSkip = '';
    if (choice.selectedIndex === -1) choice.selectedIndex = 0;
    editDialog(host, key + ' 下拉列表', [['列表选项', choice]], () => {
      if (setValue(key, choice.value)) store();
      refreshValues();
    });
  }

  function renderTabs() {
    const add = iconAction('sheet-plus', '新建工作表', () => {
      if (sheets.length >= limits.sheets) return;
      const existing = new Set(sheets.map(sheet => sheet.name));
      let number = sheets.length + 1;
      while (existing.has('工作表 ' + number)) number++;
      sheets.push(emptySheet('工作表 ' + number));
      store();
      selectSheet(sheets.length - 1);
    });
    add.disabled = sheets.length >= limits.sheets;
    const remove = iconAction('remove', '删除工作表', () => {
      if (sheets.length < 2) return;
      editDialog(host, '删除工作表「' + current().name + '」？', [], () => {
        if (sheets.length < 2) return;
        sheets.splice(index, 1);
        store();
        selectSheet(Math.max(0, index - 1));
      }, '删除');
    });
    remove.disabled = sheets.length < 2;
    const duplicate = iconAction('copy', '复制当前工作表', () => {
      const original = current();
      let suffix = ' 副本', number = 2;
      const names = new Set(sheets.map(sheet => sheet.name.toLowerCase()));
      let copyName = original.name.slice(0, 31 - suffix.length) + suffix;
      while (names.has(copyName.toLowerCase())) {
        suffix = ' 副本 ' + number++;
        copyName = original.name.slice(0, 31 - suffix.length) + suffix;
      }
      sheets.splice(index + 1, 0, { ...structuredClone(original), id:uuidv4(), name: copyName });
      store();
      selectSheet(index + 1);
    });
    duplicate.disabled = add.disabled;
    const dims = el('span', 'office-muted sheet-dims', `${current().rows} 行 × ${current().columns} 列`);
    tabs.replaceChildren(...sheets.map((sheet, id) => {
      const tab = action(sheet.name || '工作表 ' + (id + 1), () => selectSheet(id), 'sheet-tab');
      tab.setAttribute('aria-pressed', String(index === id));
      return tab;
    }), toolGroup(add, duplicate, remove), dims);
  }

  function selectSheet(next) {
    endpoint = undefined;
    cache.clear();
    index = next;
    row = column = top = left = 0;
    name.value = current().name || '工作表 ' + (index + 1);
    renderTabs();
    renderGrid();
  }

  function clampGrid() {
    row = Math.min(row, current().rows - 1);
    column = Math.min(column, current().columns - 1);
    top = Math.floor(row / rowPage) * rowPage;
    left = Math.floor(column / columnPage) * columnPage;
  }

  function navigate(nextRow, nextColumn, focus = false) {
    endpoint = undefined;
    row = Math.max(0, Math.min(nextRow, current().rows - 1));
    column = Math.max(0, Math.min(nextColumn, current().columns - 1));
    const newTop = Math.floor(row / rowPage) * rowPage;
    const newLeft = Math.floor(column / columnPage) * columnPage;
    if (newTop !== top || newLeft !== left) {
      top = newTop;
      left = newLeft;
      renderGrid();
    } else updateSelection();
    if (focus) gridInputs.get(keyOf(row, column))?.focus();
  }

  function updateSelection() {
    const key = keyOf(row, column);
    const selected = selection();
    address.value = selected.multiple ? rangeAddress(selected.area) : key;
    data.sync(selected);
    formula.value = current().cells[key] ?? '';
    format.input.value = current().numberFormats?.[key] || '';
    const st = current().styles?.[key] || {};
    boldBtn.setAttribute('aria-pressed', String(Boolean(st.bold)));
    italicBtn.setAttribute('aria-pressed', String(Boolean(st.italic)));
    textColor.sync(validColor(st.color, '#0f172a'));
    fillColor.sync(validColor(st.background, '#eff6ff'));
    cellAlign.input.value = st.align || 'left';
    choose.disabled = !listRule(current(), row, column);
    note.setAttribute('aria-pressed', String(Boolean(current().notes?.[key])));
    for (const [id, input] of gridInputs) {
      const pos = cellRange(id);
      input.classList.toggle('selected', key === id);
      input.parentElement.classList.toggle('sheet-in-range', selected.multiple && rangeContains(selected.area, pos.top, pos.left));
    }
    updateStats();
  }

  function updateStats() {
    const {area,multiple} = selection();
    summary.hidden = !multiple;
    if (!multiple) return;
    const labels = { count:'计数', total:'求和', average:'平均值', min:'最小值', max:'最大值' };
    const stats = selectionStats(current(),area,cache);
    summary.replaceChildren(...Object.entries(stats).map(([key,value]) => {
      const group = el('span');
      group.append(el('span','',labels[key]),el('strong','',Number(value.toPrecision(12)).toLocaleString(undefined,{maximumFractionDigits:8})));
      return group;
    }));
  }

  function highlight() {
    const colors = conditionalColors(current(),cache);
    for (const [key,input] of gridInputs) {
      const cell = input.parentElement;
      cell.classList.toggle('sheet-matched',colors.has(key));
      if (colors.has(key)) cell.style.setProperty('--sheet-match',colors.get(key));
      else cell.style.removeProperty('--sheet-match');
    }
  }

  function setValue(key, value) {
    if (value === (current().cells[key] ?? '')) return false;
    if (value) current().cells[key] = value;
    else delete current().cells[key];
    if (current().kinds) delete current().kinds[key];
    return true;
  }

  function commitValue(r, c, value) {
    if (!allowedCellValue(current(), r, c, value)) {
      toast(keyOf(r, c) + ' 只能填写下拉列表中的选项。');
      return false;
    }
    if (!setValue(keyOf(r, c), value)) return false;
    store();
    return true;
  }

  function display(key) {
    const sheet = current();
    if (showFormulas && String(sheet.cells[key] ?? '').startsWith('=')) return sheet.cells[key];
    if (sheet.kinds?.[key] === 's') return sheet.cells[key] ?? '';
    const value = sheetValue(sheet, key, cache);
    const formatter = formatters.get(sheet.numberFormats?.[key]);
    if (formatter && value !== '' && Number.isFinite(Number(value))) return formatter.format(Number(value));
    return value;
  }

  function refreshValues() {
    for (const [key, input] of gridInputs) {
      if (document.activeElement !== input) input.value = display(key);
    }
    formula.value = current().cells[keyOf(row, column)] ?? '';
    highlight();
    updateStats();
    charts.refresh();
  }

  // Keep the richer representation inside this editor. The OS clipboard only
  // carries plain TSV and an opaque identifier, never hidden data or styles.
  const cellFormat = 'application/x-togedoc-cell-range';
  let copied;
  function paste(event) {
    const text = event.clipboardData?.getData('text/plain');
    if (text == null) return;
    const local = copied && event.clipboardData.getData(cellFormat) === copied.id &&
      text.replace(/\r\n?/g,'\n') === copied.text.replace(/\r\n?/g,'\n');
    const { area, multiple } = selection();
    if (!local && (!text || !multiple && event.target !== scroller && !/[\t\n\r]/.test(text))) return;
    event.preventDefault();
    let result;
    try {
      const rows = local ? copied.rows : !/[\t\n\r]/.test(text) ? [[{value:text}]] : readClipboard(text);
      result = pasteCells(current(),area,rows);
    } catch (error) { toast(error.message); return; }
    if (!result) return;
    row = result.top;
    column = result.left;
    endpoint = {row:result.bottom,column:result.right};
    store();
    renderGrid();
    scroller.focus({preventScroll:true});
  }

  function extend(r, c) {
    const nextRow = Math.max(0,Math.min(current().rows-1,r));
    const nextColumn = Math.max(0,Math.min(current().columns-1,c));
    if (endpoint?.row === nextRow && endpoint?.column === nextColumn) return;
    endpoint = {row:nextRow, column:nextColumn};
    updateSelection();
  }
  function copyRange(event) {
    if (!selection().multiple || !event.clipboardData) return;
    copied = { ...copyCells(current(),selection().area,display), id:uuidv4() };
    event.preventDefault();
    event.clipboardData.setData('text/plain',copied.text);
    event.clipboardData.setData(cellFormat,copied.id);
  }
  scroller.addEventListener('copy',copyRange);
  scroller.tabIndex = -1;
  scroller.addEventListener('pointerdown',event => {
    if (event.button !== 0 || event.target.closest('dialog')) return;
    const cell = event.target.closest('td[data-cell]');
    if (!cell) return;
    const pos = cellRange(cell.dataset.cell);
    if (event.shiftKey) {
      event.preventDefault();
      finishCellEdit();
      scroller.focus({preventScroll:true});
      extend(pos.top,pos.left);
    } else {
      endpoint = undefined;
      if (event.target === document.activeElement) updateSelection();
    }
    if (event.pointerType !== 'touch') drag = { pointer:event.pointerId, row:pos.top, column:pos.left };
  });
  scroller.addEventListener('pointermove',event => {
    if (!drag || drag.pointer !== event.pointerId || !(event.buttons & 1)) return;
    const cell = document.elementFromPoint(event.clientX,event.clientY)?.closest('td[data-cell]');
    if (!cell || !scroller.contains(cell)) return;
    const pos = cellRange(cell.dataset.cell);
    if (!drag.active && pos.top === drag.row && pos.left === drag.column) return;
    if (!drag.active) {
      finishCellEdit();
      scroller.focus({preventScroll:true});
      drag.active = true;
    }
    event.preventDefault();
    extend(pos.top,pos.left);
  });
  const stopDrag = () => { drag = null; };
  for (const event of ['pointerup','pointercancel','blur']) window.addEventListener(event,stopDrag,{signal:lifecycle.signal});
  scroller.addEventListener('paste',event => { if (event.target === scroller) paste(event); });
  scroller.addEventListener('keydown',event => {
    if (event.isComposing || event.defaultPrevented || event.altKey) return;
    const modifier = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const { multiple } = selection();
    if (modifier && (key === 'd' || key === 'r') && multiple) {
      event.preventDefault();
      (key === 'd' ? data.down : data.right).click();
    } else if (modifier && key === 'a' && (event.target === scroller || multiple || !event.target.value)) {
      event.preventDefault();
      finishCellEdit();
      scroller.focus({preventScroll:true});
      selectArea(cellRange(usedRange()));
    } else if (modifier && (key === 'z' || key === 'y') && (event.target === scroller || event.target.value === (current().cells[keyOf(row,column)] ?? ''))) {
      event.preventDefault();
      finishCellEdit();
      restoreHistory(key === 'y' || event.shiftKey ? 1 : -1);
      scroller.focus({preventScroll:true});
    } else if (event.shiftKey && ['ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(event.key)) {
      event.preventDefault();
      finishCellEdit();
      scroller.focus({preventScroll:true});
      extend((endpoint?.row ?? row) + (key === 'arrowdown') - (key === 'arrowup'),
        (endpoint?.column ?? column) + (key === 'arrowright') - (key === 'arrowleft'));
      gridInputs.get(keyOf(endpoint.row,endpoint.column))?.scrollIntoView({block:'nearest',inline:'nearest'});
    } else if (multiple && (key === 'delete' || key === 'backspace')) {
      event.preventDefault();
      clear.click();
    } else if (key === 'escape' && event.target === scroller) {
      event.preventDefault();
      navigate(row,column,true);
    } else if (key === 'enter' && event.target === scroller) {
      event.preventDefault();
      navigate(row,column,true);
    }
  },true);

  scroller.addEventListener('togedoc:edit-actions', event => {
    if (gridInputs.get(keyOf(row, column)) !== event.target) return;
    const items = event.detail.items;
    if (listRule(current(), row, column))
      items.push({ label:'从列表选择', icon:'list', section:4, run:chooseValue });
    items.push(
      { label:'编辑单元格批注', icon:'note', section:4, run:editNote },
      { label:'设置下拉列表验证', icon:'validation', section:4, run:editValidation },
      { label:'清空单元格', icon:'erase', section:5, danger:true, run:()=>clear.click() },
    );
  });

  function renderGrid() {
    const sheet = current();
    const endRow = Math.min(top + rowPage, sheet.rows);
    const endColumn = Math.min(left + columnPage, sheet.columns);
    const frozenRows = sheet.freeze?.rows ?? 0, frozenColumns = sheet.freeze?.columns ?? 0;
    const positions = (count, from, to) => Array.from({ length: count + to - Math.max(count, from) }, (_, i) =>
      i < count ? i : i + Math.max(0, from - count));
    const displayedRows = positions(frozenRows, top, endRow).filter(r => shownRow(sheet, r));
    const displayedColumns = positions(frozenColumns, left, endColumn);
    function sticky(cell, r, c) {
      if (c >= 0 && c < frozenColumns) {
        cell.classList.add('sheet-frozen-column');
        cell.style.setProperty('--sheet-freeze-left', (43 + c * 100) + 'px');
      }
      if (r >= 0 && r < frozenRows) {
        cell.classList.add('sheet-frozen-row');
        cell.style.setProperty('--sheet-freeze-top', (28 + displayedRows.indexOf(r) * 28) + 'px');
      }
    }
    gridInputs = new Map();
    const table = el('table', 'office-grid');
    if (frozenColumns) table.classList.add('sheet-frozen-width');
    const heading = el('thead');
    const labels = el('tr');
    const corner = el('th','sheet-row-label sheet-select-label');
    corner.title = '选择已用区域';
    corner.addEventListener('click',() => { scroller.focus(); selectArea(cellRange(usedRange())); });
    labels.append(corner);
    for (const c of displayedColumns) {
      const label = el('th', 'sheet-select-label', colName(c));
      label.addEventListener('click',() => {
        scroller.focus({preventScroll:true});
        selectArea({top:0,bottom:sheet.rows-1,left:c,right:c});
      });
      sticky(label, -1, c);
      labels.append(label);
    }
    heading.append(labels);
    const body = el('tbody');
    for (const r of displayedRows) {
      const line = el('tr');
      const label = el('th', 'sheet-row-label sheet-select-label', r + 1);
      label.addEventListener('click',() => {
        scroller.focus({preventScroll:true});
        selectArea({top:r,bottom:r,left:0,right:sheet.columns-1});
      });
      sticky(label, r, -1);
      line.append(label);
      for (const c of displayedColumns) {
        const key = keyOf(r, c);
        const cell = el('td');
        cell.dataset.cell = key;
        sticky(cell, r, c);
        if (sheet.notes?.[key]) {
          cell.classList.add('sheet-cell-note');
          cell.title = sheet.notes[key];
        }
        const input = field('input', key, display(key));
        input.spellcheck = false;
        const style = sheet.styles?.[key];
        if (style) {
          input.style.fontWeight = style.bold ? '700' : '';
          input.style.fontStyle = style.italic ? 'italic' : '';
          if (/^#[a-f0-9]{6}$/i.test(style.color)) input.style.color = style.color;
          if (/^#[a-f0-9]{6}$/i.test(style.background)) input.style.backgroundColor = style.background;
          if (['left', 'center', 'right'].includes(style.align)) input.style.textAlign = style.align;
        }
        gridInputs.set(key, input);
        input.addEventListener('focus', () => {
          row = r;
          column = c;
          endpoint = undefined;
          input.value = current().cells[key] ?? '';
          updateSelection();
        });
        input.addEventListener('change', () => {
          commitValue(r, c, input.value);
          refreshValues();
        });
        input.addEventListener('blur', () => { input.value = display(key); });
        input.addEventListener('keydown', event => {
          if (event.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            input.blur();
            navigate(r + (event.shiftKey ? -1 : 1), c, true);
          } else if (event.key === 'Tab') {
            event.preventDefault();
            input.blur();
            navigate(r, c + (event.shiftKey ? -1 : 1), true);
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            input.blur();
            navigate(r + (event.key === 'ArrowDown' ? 1 : -1), c, true);
          }
          if (event.key === 'Escape') {
            input.value = current().cells[key] ?? '';
            input.blur();
          }
        });
        input.addEventListener('paste', paste);
        cell.append(input);
        line.append(cell);
      }
      body.append(line);
    }
    table.append(heading, body);
    scroller.replaceChildren(table);
    rowPrevious.disabled = top === 0;
    rowNext.disabled = endRow >= sheet.rows;
    columnPrevious.disabled = left === 0;
    columnNext.disabled = endColumn >= sheet.columns;
    range.textContent = keyOf(top, left) + '–' + keyOf(endRow - 1, endColumn - 1);
    const dimsEl = tabs.querySelector('.sheet-dims');
    if (dimsEl) dimsEl.textContent = `${sheet.rows} 行 × ${sheet.columns} 列`;
    filterButton.setAttribute('aria-pressed', String(Boolean(sheet.filter)));
    clearFilter.disabled = !sheet.filter;
    freeze.setAttribute('aria-pressed', String(Boolean(frozenRows || frozenColumns)));
    quickFreezeRow.setAttribute('aria-pressed', String(frozenRows === 1));
    if (!shownRow(sheet, row)) row = displayedRows[0] ?? cellRange(sheet.filter?.range)?.top ?? 0;
    updateSelection();
    highlight();
    charts.refresh();
  }

  address.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    const area = cellRange(address.value, current().rows, current().columns);
    if (!area) return updateSelection();
    if (area.top === area.bottom && area.left === area.right) navigate(area.top,area.left,true);
    else {
      scroller.focus({preventScroll:true});
      selectArea(area);
      gridInputs.get(keyOf(row,column))?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
  });
  formula.addEventListener('change', () => {
    commitValue(row, column, formula.value);
    refreshValues();
  });
  formula.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      formula.blur();
      gridInputs.get(keyOf(row, column))?.focus();
    }
  });
  formula.addEventListener('paste', paste);
  renderTabs();
  renderGrid();
  syncHistory();
  return {
    destroy() { stopFinder(); lifecycle.abort(); },
    refreshCells(content) {
      const next = sheetsOf(content);
      const shape = items => items.map(({cells, ...rest}) => rest);
      if (JSON.stringify(shape(next)) !== JSON.stringify(shape(sheets))) return false;
      const active = document.activeElement;
      const key = keyOf(row,column);
      const raw = current().cells[key] ?? '';
      const preserve = (active === formula || active === gridInputs.get(key)) && active.value !== raw;
      const draft = preserve ? active.value : null;
      sheets = next;
      cache.clear();
      history = [structuredClone(content)];
      historyIndex = 0;
      syncHistory();
      refreshValues();
      if (preserve) active.value = draft;
      else if (active === gridInputs.get(key)) active.value = current().cells[key] ?? '';
      return true;
    },
    refresh(focus) {
      const previous = current().name;
      cache.clear();
      endpoint = undefined;
      for (const modal of host.querySelectorAll('dialog[open]')) modal.close();
      sheets = sheetsOf(file.content);
      history = [structuredClone(file.content)];
      historyIndex = 0;
      syncHistory();
      const target = sheets.findIndex(sheet => sheet.name === (focus?.sheet ?? previous));
      if (target >= 0 && target !== index) selectSheet(target);
      else {
        index = Math.min(index, sheets.length - 1);
        clampGrid();
        name.value = current().name;
        renderTabs();
        renderGrid();
      }
      const address = /^([A-Z]+)(\d+)$/.exec(focus?.cell || '');
      if (address) {
        navigate(+address[2] - 1, colIndex(address[1]));
        gridInputs.get(focus.cell)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    },
  };
}
