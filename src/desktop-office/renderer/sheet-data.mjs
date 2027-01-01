import { calculate, colName } from '../formula.mjs';
import { limits, validColor } from '../model.mjs';
import { allowedCellValue, cellRange, rangeAddress, sheetCell } from '../sheet-tools.mjs';
import { buildReport, editAxis, fillRange, reportSheet } from '../sheet-operations.mjs';
import { action, editDialog, el, field, iconAction, selectField, selectOptions, toolGroup } from './ui.mjs';

const templates = {
  IF:'B2>=60,"A","B"', IFERROR:'A2/B2,0', COUNTIF:'A2:A10,">0"', SUMIF:'A2:A10,"A",B2:B10',
  AVERAGEIF:'A2:A10,"A",B2:B10', VLOOKUP:'A2,D2:F20,3,FALSE', XLOOKUP:'A2,D2:D20,E2:E20,"—"',
  COUNTIFS:'A2:A10,"A*",B2:B10,">0"', SUMIFS:'C2:C10,A2:A10,"A",B2:B10,">0"',
  AVERAGEIFS:'C2:C10,A2:A10,"A",B2:B10,">0"', MINIFS:'B2:B10,A2:A10,"A"', MAXIFS:'B2:B10,A2:A10,"A"',
  HLOOKUP:'A2,B1:F5,2,FALSE', INDEX:'A2:D10,2,1', MATCH:'A2,B2:B20,0', AND:'A2>0,B2>0', OR:'A2>0,B2>0',
  NOT:'A2=0', ROUND:'A2,2', ROUNDUP:'A2,2', ROUNDDOWN:'A2,2', ABS:'A2', INT:'A2', POWER:'A2,2',
  SQRT:'A2', MOD:'A2,2', LEN:'A2', CONCAT:'A2," ",B2', LEFT:'A2,2', RIGHT:'A2,2', MID:'A2,2,3',
  TRIM:'A2', UPPER:'A2', LOWER:'A2',
};
const aggregates = ['SUM','AVERAGE','COUNT','COUNTA','COUNTBLANK','MAX','MIN','MEDIAN','PRODUCT'];
const reports = { group:'分组汇总', unique:'提取唯一记录', transpose:'行列转置', split:'按分隔符拆列' };
const numberField = (name, value) => {
  const input = field('input',name,value);
  input.type = 'number';
  input.step = 'any';
  input.required = true;
  return input;
};

export function sheetData(host, { current, selection, usedRange, update, append, toast, finish, applyValue, active }) {
  const areaField = (defaultArea = false) => {
    const { area, multiple } = selection();
    return field('input','处理范围', defaultArea && !multiple ? usedRange() : rangeAddress(area));
  };
  const read = input => {
    const sheet = current();
    const area = cellRange(input.value, sheet.rows, sheet.columns);
    if (!area) throw Error('请输入有效的单元格区域。');
    return area;
  };
  const complete = (task, changed) => {
    try { return task(); }
    catch (error) { if (changed) toast(error.message); else return error.message; }
  };

  function runFill(mode) {
    finish();
    const { area } = selection();
    if (mode === 'series') {
      const range = areaField();
      const first = Number(current().cells[sheetCell(area.top,area.left)]);
      const start = numberField('起始值',Number.isFinite(first) ? first : 1);
      const step = numberField('步长',1);
      editDialog(host, '填充数字序列', [['处理范围',range],['起始值',start],['步长',step]], () => complete(() => {
        const target = read(range);
        fillRange(current(),target,mode,start.valueAsNumber,step.valueAsNumber);
        update();
      }));
      return;
    }
    complete(() => {
      if (fillRange(current(),area,mode)) update();
      else toast(mode === 'trim' ? '没有需要清理的空格。' : '请先选择多行或多列。');
    },true);
  }

  function structure(axis, remove) {
    finish();
    const {row,column} = active();
    const at = axis === 'rows' ? row : column;
    const change = () => {
      const sheet = editAxis(current(),axis,at,remove);
      update(sheet);
    };
    if (!remove) return complete(change,true);
    const address = el('strong', '', axis === 'rows' ? row+1 : colName(column));
    editDialog(host,axis === 'rows' ? '删除当前整行？' : '删除当前整列？',
      [[axis === 'rows' ? '行号' : '列号',address]],() => complete(change), '删除');
  }

  function conditions() {
    finish();
    const sheet = current();
    const range = areaField();
    const find = () => {
      const area = cellRange(range.value,sheet.rows,sheet.columns);
      return area && sheet.conditional?.find(rule => rule.range === rangeAddress(area));
    };
    const mode = selectField('高亮条件', [['duplicate','重复值'],['above','大于'],['below','小于'],['contains','文本包含'],['blank','空白单元格']], find()?.mode ?? 'duplicate');
    const value = field('input','条件值',find()?.value ?? '');
    const color = selectField('高亮颜色', [['#2563eb','钴蓝'],['#d97706','琥珀'],['#e11d48','玫红'],['#7c3aed','紫色']], find()?.color ?? '#2563eb');
    const {buttons,dialog} = editDialog(host, '条件格式', [['处理范围',range],['高亮条件',mode],['条件值',value],['高亮颜色',color]], () => complete(() => {
      const target = rangeAddress(read(range));
      const input = value.value.trim();
      if (mode.value === 'contains' && !input) return '请输入要匹配的文字。';
      if (['above','below'].includes(mode.value) && (!input || !Number.isFinite(Number(input)))) return '请输入有效的数字。';
      const rules = (sheet.conditional ?? []).filter(item => item.range !== target);
      if (rules.length >= 24) return '每张工作表最多设置 24 条条件格式。';
      sheet.conditional = [...rules, {range:target, mode:mode.value, color:validColor(color.value), value:input}];
      update();
    }));
    const list = el('div','sheet-rule-list');
    const renderRules = () => {
      list.replaceChildren(...(sheet.conditional ?? []).map(rule => {
        const item = action(rule.range, () => {
          range.value = rule.range;
          mode.value = rule.mode;
          value.value = rule.value;
          color.value = rule.color;
          sync();
        });
        item.style.borderInlineStart = '4px solid ' + validColor(rule.color);
        return item;
      }));
    };
    const remove = action('移除这条规则', () => {
      const target = find();
      if (!target) return;
      sheet.conditional = sheet.conditional.filter(rule => rule !== target);
      update();
      dialog.close();
    });
    function sync() {
      value.closest('label').hidden = ['duplicate','blank'].includes(mode.value);
      remove.disabled = !find();
    }
    buttons.prepend(remove);
    buttons.before(list);
    mode.onchange = range.oninput = sync;
    renderRules();
    sync();
  }

  function createReport(mode) {
    finish();
    const sheet = current();
    const range = areaField(true);
    const group = selectField('分组列',[], '');
    const split = selectField('交叉列',[], '');
    const measure = selectField('数值列',[], '');
    const method = selectField('汇总方式', [['sum','求和'],['avg','平均值'],['count','非空计数'],['max','最大值'],['min','最小值']], 'sum');
    const header = field('input','首行为标题');
    header.type = 'checkbox';
    header.checked = true;
    const separator = selectField('分隔符', [[',','逗号'],['，','中文逗号'],[' ','空格'],['\t','制表符'],[';','分号'],['|','竖线'],['/','斜杠']], ',');
    const entries = [['处理范围',range]];
    if (mode === 'group') entries.push(['分组列',group],['交叉列',split],['数值列',measure],['汇总方式',method]);
    if (mode === 'unique') entries.push(['去重依据',group],['首行为标题',header]);
    if (mode === 'split') entries.push(['分隔符',separator]);
    const preview = el('div','sheet-report-preview');
    preview.dataset.i18nSkip = '';
    const output = () => buildReport(sheet,read(range),{
      mode, group:group.value === '' ? null : +group.value, measure:+measure.value,
      split:split.value === '' ? null : +split.value, method:method.value, header:header.checked, separator:separator.value,
    });
    const {form,dialog,status} = editDialog(host,reports[mode], entries, () => complete(() =>
      append(reportSheet(reports[mode],output(),mode === 'group' || mode === 'unique' && header.checked))
    ),'创建新工作表');
    dialog.classList.add('sheet-report-dialog');
    const hint = el('p','office-muted','仅处理可见行。结果保存到新工作表，源数据保持不变。');
    status.before(hint,preview);
    function refresh() {
      preview.replaceChildren();
      status.textContent = '';
      try {
        const rows = output();
        const table = el('table');
        for (const row of rows.slice(0,6)) {
          const tr = el('tr');
          for (const value of row.slice(0,6)) tr.append(el('td','',value));
          if (row.length > 6) tr.append(el('td','','…'));
          table.append(tr);
        }
        preview.append(table,el('div','office-muted',rows.length + ' × ' + Math.max(...rows.map(r=>r.length))));
      } catch (error) { status.textContent = error.message; }
    }
    function columns() {
      const area = cellRange(range.value,sheet.rows,sheet.columns);
      if (!area) return refresh();
      const options = [];
      for (let c = area.left; c <= area.right; c++) {
        const title = sheet.cells[sheetCell(area.top,c)];
        options.push([String(c-area.left),colName(c) + (title ? ' · ' + String(title).slice(0,38) : '')]);
      }
      selectOptions(group, mode === 'unique' ? [['','整行'],...options] : options,mode === 'unique' ? '' : '0');
      selectOptions(split, [['','不交叉'],...options],'');
      selectOptions(measure,options,options.at(-1)[0]);
      for (const input of [group,split,measure]) for (const option of input.options) if (option.value !== '') option.dataset.i18nSkip = '';
      refresh();
    }
    range.addEventListener('input', columns);
    form.addEventListener('change',refresh);
    columns();
  }

  function functions() {
    finish();
    const sheet = current();
    const {row, column} = active();
    const {multiple,area} = selection();
    const dest = field('input','写入单元格', multiple && area.right+1 < sheet.columns ?
      sheetCell(area.top,area.right+1) : sheetCell(row,column));
    const fn = selectField('公式函数', [...aggregates,...Object.keys(templates)].map(f => [f,f]),'SUM');
    const expr = field('input','公式表达式');
    const live = el('output','sheet-formula-result');
    live.dataset.i18nSkip = '';
    const {status} = editDialog(host,'函数助手',[['公式函数',fn],['公式表达式',expr],['写入单元格',dest]], () => {
      const cell = cellRange(dest.value,sheet.rows,sheet.columns);
      if (!cell || cell.top !== cell.bottom || cell.left !== cell.right || !expr.value.startsWith('=')) return '请检查公式和目标单元格。';
      if (!allowedCellValue(sheet,cell.top,cell.left,expr.value)) return '所选区域不符合下拉列表验证，未更改任何单元格。';
      applyValue(cell.top,cell.left,expr.value);
    },'写入公式');
    const warning = el('p','office-muted','写入后会替换目标单元格的内容。');
    status.before(live, warning);
    function refresh() {
      const key = dest.value.trim().toUpperCase();
      warning.hidden = !sheet.cells[key];
      const value = expr.value.startsWith('=') ? calculate(key,{...sheet.cells,[key]:expr.value},undefined,undefined,{...sheet.kinds,[key]:undefined}) : '—';
      live.textContent = 'ƒx   ' + value;
    }
    function suggest() {
      const source = multiple ? rangeAddress(area) : row ? sheetCell(0,column) + ':' + sheetCell(row-1,column) : 'B2:B10';
      expr.value = '=' + fn.value + '(' + (templates[fn.value] ?? source) + ')';
      refresh();
    }
    fn.onchange = suggest;
    expr.oninput = dest.oninput = refresh;
    suggest();
  }

  const down = iconAction('fill-down','向下填充',() => runFill('down'));
  const right = iconAction('fill-right','向右填充',() => runFill('right'));
  return {
    functions: iconAction('function-wizard','函数助手',functions),
    groups: [
      ['区域与填充','range-tab',toolGroup(down,right,iconAction('series','填充数字序列',() => runFill('series')),
        iconAction('trim-cells','清理多余空格',() => runFill('trim'))),
        toolGroup(iconAction('insert-row','在上方插入行',() => structure('rows',false)),
          iconAction('insert-column','在左侧插入列',() => structure('columns',false)),
          iconAction('delete-row','删除当前行',() => structure('rows',true)),
          iconAction('delete-column','删除当前列',() => structure('columns',true)))],
      ['数据分析','analysis-tab',toolGroup(iconAction('pivot','分组汇总',() => createReport('group')),
        iconAction('unique-records','提取唯一记录',() => createReport('unique')),
        iconAction('transpose','行列转置',() => createReport('transpose')),
        iconAction('split-text','按分隔符拆列',() => createReport('split'))),
        toolGroup(iconAction('conditional','条件格式',conditions))],
    ],
    sync: ({area}) => {
      down.disabled = area.bottom === area.top;
      right.disabled = area.left === area.right;
    },
    down, right,
  };
}
