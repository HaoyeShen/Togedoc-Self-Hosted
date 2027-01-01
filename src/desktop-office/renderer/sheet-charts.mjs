import { uuidv4 } from 'lib0/random';
import { chartSeries, sheetChartTypes } from '../sheet-charts.mjs';
import { cellRange, rangeAddress } from '../sheet-tools.mjs';
import { editDialog, el, field, iconAction, selectField, toolGroup } from './ui.mjs';

const colors = ['#3976df', '#6388b6', '#c9935b', '#9a77ad', '#579acb', '#b46c6c', '#ec9615', '#8e8b83'];
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3, notation: 'compact' });

export function sheetChartEditor(host, current, usedRange, save) {
  const panel = el('aside', 'sheet-chart-panel');
  panel.setAttribute('aria-label', '工作表图表');
  panel.hidden = true;
  const toggle = iconAction('chart-view', '显示或隐藏工作表图表', () => {
    panel.hidden = !panel.hidden;
    refresh();
  });
  const create = iconAction('chart-plus', '插入图表', () => edit());

  function edit(chart) {
    const sheet = current();
    const title = field('input', '图表名称', chart?.title ?? '');
    title.maxLength = 100;
    const type = selectField('图表类型', Object.entries(sheetChartTypes), chart?.type ?? 'column');
    const range = field('input', '图表数据范围', chart?.range ?? usedRange());
    const header = field('input', '首行包含表头');
    header.type = 'checkbox';
    header.checked = chart?.header ?? true;
    editDialog(host, chart ? '编辑图表' : '插入图表', [
      ['图表名称', title], ['类型', type], ['范围（左列为分类，右列为数值）', range], ['首行包含表头', header],
    ], () => {
      const bounds = cellRange(range.value, sheet.rows, sheet.columns);
      if (!bounds || bounds.right - bounds.left !== 1 || bounds.bottom - bounds.top + 1 > 61) {
        return '请输入两列相邻的数据范围，例如 A1:B12。每张图表可显示最多 60 组数据。';
      }
      const data = { type: type.value, title: title.value.trim() || sheetChartTypes[type.value], range: rangeAddress(bounds), header: header.checked };
      const values = chartSeries(sheet, data).map(point => point.value).filter(value => value !== null);
      if (!values.length) return '选定范围需要包含可计算的数值。';
      if (data.type === 'pie' && (values.some(value => value < 0) || values.every(value => value === 0))) {
        return '饼图需要非负数值，并至少有一项大于零。';
      }
      if (chart) Object.assign(chart, data);
      else (sheet.charts ??= []).push({ id: uuidv4(), ...data });
      panel.hidden = false;
      save();
      refresh();
    });
  }

  function refresh() {
    const charts = current().charts ?? [];
    toggle.setAttribute('aria-pressed', String(!panel.hidden));
    create.disabled = charts.length >= 12;
    if (panel.hidden) return;
    const cards = charts.map(chart => {
      const card = el('article', 'sheet-chart-card');
      const heading = el('div', 'sheet-chart-head');
      heading.append(el('strong', '', chart.title), iconAction('settings', '编辑图表 ' + chart.title, () => edit(chart)),
        iconAction('remove', '删除图表 ' + chart.title, () => {
          const sheet = current();
          sheet.charts = sheet.charts.filter(item => item.id !== chart.id);
          save();
          refresh();
        }));
      const data = chartSeries(current(), chart);
      card.append(heading, draw(chart, data));
      return card;
    });
    panel.replaceChildren(...(cards.length ? cards : [el('span', 'office-muted', '当前工作表没有图表')]));
  }

  return { panel, refresh, controls: toolGroup(create, toggle) };
}

export function draw(chart, points) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 360 150');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', chart.title + ' ' + sheetChartTypes[chart.type]);
  function item(tag, attrs, label) {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    if (label !== undefined) node.textContent = label;
    svg.append(node);
    return node;
  }
  const values = points.map(point => point.value ?? 0);
  if (chart.type === 'pie') {
    const sum = values.reduce((a, b) => a + Math.max(b, 0), 0);
    let offset = 0;
    points.forEach(({ label }, index) => {
      const color = colors[index % colors.length];
      const fraction = sum ? Math.max(0, values[index]) / sum * 100 : 0;
      const point = percent => {
        const angle = percent / 100 * 2 * Math.PI - Math.PI / 2;
        return [94 + 60 * Math.cos(angle), 75 + 60 * Math.sin(angle)].join(' ');
      };
      const segment = fraction === 100 ? item('circle', { cx: 94, cy: 75, r: 60, fill: color }) :
        item('path', { d: 'M94 75 L' + point(offset) + ' A60 60 0 ' + Number(fraction > 50) + ' 1 ' + point(offset + fraction) + 'Z', fill: color });
      const title = document.createElementNS(ns, 'title');
      title.textContent = label + ' · ' + values[index];
      segment.append(title);
      offset += fraction;
      if (index < 7) {
        item('rect', { x: 177, y: 17 + index * 17, width: 9, height: 9, rx: 2, fill: color });
        item('text', { x: 191, y: 25 + index * 17, fill: '#475569', 'font-size': 10 }, label.slice(0, 13) + ' · ' + number.format(values[index]));
      }
    });
    return svg;
  }
  const max = Math.max(0, ...values), min = Math.min(0, ...values);
  const dy = value => 119 - (value - min) / (max - min || 1) * 99;
  const count = points.length || 1, width = 298 / count;
  for (let i = 0; i <= 4; i++) {
    const value = min + (max - min) * i / 4;
    const y = 119 - 99 * i / 4;
    item('path', { d: 'M44 ' + y + 'H348', stroke: '#e2e8f0' });
    item('text', { x: 40, y: y + 2, 'text-anchor': 'end', fill: '#475569', 'font-size': 9 }, number.format(value));
  }
  if (chart.type === 'line') {
    item('polyline', { points: values.map((value, i) => (46 + (i + .5) * width) + ',' + dy(value)).join(' '),
      stroke: colors[0], fill: 'none', 'stroke-width': 2.2 });
  }
  points.forEach(({ label, value }, index) => {
    const x = 46 + (index + .5) * width, y = dy(value ?? 0);
    const point = chart.type === 'line' ? item('circle', { cx: x, cy: y, r: 2.8, fill: colors[0] }) :
      item('rect', { x: x - width * .31, y: Math.min(y, dy(0)), width: width * .62, height: Math.abs(y - dy(0)), rx: 1, fill: colors[0] });
    const title = document.createElementNS(ns, 'title');
    title.textContent = label + ' · ' + (value ?? '');
    point.append(title);
    if (index % Math.max(1, Math.ceil(points.length / 7)) === 0) {
      item('text', { x, y: 139, 'text-anchor': 'middle', fill: '#475569', 'font-size': 9 }, label.slice(0, 7));
    }
  });
  return svg;
}
