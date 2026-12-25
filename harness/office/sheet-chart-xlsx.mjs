import { posix } from 'node:path';
import { colName } from './formula.mjs';
import { chartSeries, sheetChartTypes } from './sheet-charts.mjs';
import { cellRange, rangeAddress } from './sheet-tools.mjs';

const officeRelationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRelationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006';
const xmlHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const list = value => value == null ? [] : Array.isArray(value) ? value : [value];
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

function relationship(type, id, target) {
  return '<Relationship Id="' + id + '" Type="' + officeRelationships + '/' + type + '" Target="' + target + '"/>';
}

function rels(entries) {
  return xmlHead + '<Relationships xmlns="' + packageRelationships + '">' + entries + '</Relationships>';
}

function addType(types, part, contentType) {
  types.push('<Override PartName="/' + part + '" ContentType="application/vnd.openxmlformats-officedocument.' + contentType + '+xml"/>');
}

function makeChart(sheet, name, range, chart) {
  const points = chartSeries(sheet, chart);
  const start = range.top + 1 + Number(Boolean(chart.header)), end = range.bottom + 1;
  const address = (column, first, last) => escape("'" + name.replaceAll("'", "''") + "'!$" + colName(column) + '$' + first +
    (last !== undefined ? ':$' + colName(column) + '$' + last : ''));
  const refs = (type, column, data, first = start, last = end) => '<c:' + type + 'Ref><c:f>' + address(column, first, last) + '</c:f><c:' + type + 'Cache>' +
    (type === 'num' ? '<c:formatCode>General</c:formatCode>' : '') + '<c:ptCount val="' + data.length + '"/>' +
    data.map((value, i) => value === null ? '' : '<c:pt idx="' + i + '"><c:v>' + escape(value) + '</c:v></c:pt>').join('') +
    '</c:' + type + 'Cache></c:' + type + 'Ref>';
  const header = chart.header ? '<c:tx>' + refs('str', range.right, [sheet.cells[colName(range.right) + (range.top + 1)] || ''], range.top + 1, range.top + 1) + '</c:tx>' : '';
  const series = '<c:ser><c:idx val="0"/><c:order val="0"/>' + header + '<c:cat>' +
    refs('str', range.left, points.map(point => point.label)) + '</c:cat><c:val>' + refs('num', range.right, points.map(point => point.value)) +
    '</c:val></c:ser>';
  const axisIds = '<c:axId val="100"/><c:axId val="101"/>';
  const axis = (kind, id, position, cross) => '<c:' + kind + 'Ax><c:axId val="' + id + '"/><c:scaling><c:orientation val="minMax"/></c:scaling>' +
    '<c:delete val="0"/><c:axPos val="' + position + '"/>' + (kind === 'val' ? '<c:majorGridlines/>' : '') +
    '<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="' + cross +
    '"/><c:crosses val="autoZero"/>' + (kind === 'val' ? '<c:crossBetween val="between"/>' : '<c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/>') +
    '</c:' + kind + 'Ax>';
  const axes = axis('cat', 100, 'b', 101) + axis('val', 101, 'l', 100);
  const plots = {
    column: '<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>' + series + axisIds + '</c:barChart>' + axes,
    line: '<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>' + series + '<c:marker val="1"/>' + axisIds + '</c:lineChart>' + axes,
    pie: '<c:pieChart><c:varyColors val="1"/>' + series + '<c:firstSliceAng val="0"/></c:pieChart>',
  };
  const title = '<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>' + escape(chart.title) +
    '</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>';
  const legend = chart.type === 'pie' ? '<c:legend><c:legendPos val="r"/><c:overlay val="0"/></c:legend>' : '';
  return xmlHead + '<c:chartSpace xmlns:c="' + drawing + '/chart" xmlns:a="' + drawing + '/main"><c:chart>' + title +
    '<c:plotArea><c:layout/>' + plots[chart.type] + '</c:plotArea>' + legend + '<c:plotVisOnly val="0"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>';
}

export async function writeSheetCharts(zip, path, xml, sheet, name, n, types) {
  const charts = (sheet.charts ?? []).slice(0, 12).flatMap(chart => {
    const range = cellRange(chart.range);
    return range && range.right === range.left + 1 && Object.hasOwn(sheetChartTypes, chart.type) ? [{ chart, range }] : [];
  });
  if (!charts.length) return xml;
  const drawingPath = 'xl/drawings/harnessDrawing' + n + '.xml';
  const chartRels = [];
  function place(item, index) {
    const chartPath = 'xl/charts/harnessChart' + n + '-' + (index + 1) + '.xml';
    const id = 'rId' + (index + 1);
    zip.file(chartPath, makeChart(sheet, name, item.range, item.chart));
    chartRels.push(relationship('chart', id, posix.relative(posix.dirname(drawingPath), chartPath)));
    addType(types, chartPath, 'drawingml.chart');
    return '<xdr:oneCellAnchor><xdr:from><xdr:col>' + (item.range.right + 2) + '</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>' +
      (item.range.top + index * 16) + '</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="4800600" cy="2667000"/>' +
      '<xdr:graphicFrame><xdr:nvGraphicFramePr><xdr:cNvPr id="' + (index + 1) + '" name="Chart ' + (index + 1) +
      '"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>' +
      '<a:graphic><a:graphicData uri="' + drawing + '/chart"><c:chart r:id="' + id +
      '"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>';
  }
  const entries = charts.map(place).join('');
  zip.file(drawingPath, xmlHead + '<xdr:wsDr xmlns:xdr="' + drawing + '/spreadsheetDrawing" xmlns:a="' + drawing +
    '/main" xmlns:c="' + drawing + '/chart" xmlns:r="' + officeRelationships + '">' + entries + '</xdr:wsDr>');
  zip.file('xl/drawings/_rels/' + posix.basename(drawingPath) + '.rels', rels(chartRels.join('')));
  addType(types, drawingPath, 'drawing');
  const id = 'rIdHarnessDrawing';
  const relPath = posix.join(posix.dirname(path), '_rels', posix.basename(path) + '.rels');
  const original = zip.file(relPath);
  const link = relationship('drawing', id, posix.relative(posix.dirname(path), drawingPath));
  zip.file(relPath, original ? (await original.async('string')).replace('</Relationships>', link + '</Relationships>') : rels(link));
  return xml.replace(/<legacyDrawing\b|<\/worksheet>/, tag => '<drawing r:id="' + id + '"/>' + tag);
}

export async function readSheetCharts(xml, path, worksheet, sheet) {
  async function target(source, id, type) {
    if (!id) return '';
    const relPath = posix.join(posix.dirname(source), '_rels', posix.basename(source) + '.rels');
    const rel = list((await xml(relPath)).Relationships?.Relationship).find(item =>
      item['@_Id'] === id && item['@_Type']?.endsWith('/' + type) && item['@_TargetMode'] !== 'External');
    const file = rel?.['@_Target'];
    return file?.startsWith('/') ? file.slice(1) : file ? posix.normalize(posix.join(posix.dirname(source), file)) : '';
  }
  function decode(formula) {
    if (typeof formula !== 'string') return null;
    const cut = formula.lastIndexOf('!');
    const name = formula.slice(0, cut).replace(/^'|'$/g, '').replace(/''/g, "'");
    return name === sheet.name ? cellRange(formula.slice(cut + 1).replaceAll('$', '')) : null;
  }
  const drawingPath = await target(path, worksheet?.drawing?.['@_r:id'], 'drawing');
  if (!drawingPath) return;
  const group = (await xml(drawingPath))['xdr:wsDr'];
  const anchors = [...list(group?.['xdr:oneCellAnchor']), ...list(group?.['xdr:twoCellAnchor'])];
  const charts = await Promise.all(anchors.slice(0, 12).map(async anchor => {
    const frame = anchor?.['xdr:graphicFrame'];
    const id = frame?.['a:graphic']?.['a:graphicData']?.['c:chart']?.['@_r:id'];
    const native = (await xml(await target(drawingPath, id, 'chart')))['c:chartSpace']?.['c:chart'];
    const plot = native?.['c:plotArea'];
    const type = plot?.['c:barChart']?.['c:barDir']?.['@_val'] === 'col' ? 'column' :
      plot?.['c:lineChart'] ? 'line' : plot?.['c:pieChart'] ? 'pie' : '';
    if (!type) return null;
    const spec = plot['c:' + (type === 'column' ? 'bar' : type) + 'Chart'];
    const series = list(spec['c:ser']);
    if (series.length !== 1) return null;
    const x = decode(series[0]['c:cat']?.['c:strRef']?.['c:f'] ?? series[0]['c:cat']?.['c:numRef']?.['c:f']);
    const y = decode(series[0]['c:val']?.['c:numRef']?.['c:f']);
    if (!x || !y || x.left + 1 !== y.left || x.top !== y.top || x.bottom !== y.bottom || x.bottom - x.top >= 60) return null;
    const title = list(native['c:title']?.['c:tx']?.['c:rich']?.['a:p']).flatMap(p => list(p['a:r']))
      .map(run => run['a:t']?.['#text'] ?? run['a:t']).filter(Boolean).join(' ').slice(0, 100);
    const head = decode(series[0]['c:tx']?.['c:strRef']?.['c:f']);
    const header = head?.top === x.top - 1 && head?.left === y.left;
    sheet.rows = Math.max(sheet.rows, x.bottom + 1);
    sheet.columns = Math.max(sheet.columns, y.right + 1);
    return { id: crypto.randomUUID(), type, title: title || sheetChartTypes[type], range: rangeAddress({
      left: x.left, right: y.left, top: x.top - Number(header), bottom: x.bottom,
    }), header };
  }));
  if (charts.some(Boolean)) sheet.charts = charts.filter(Boolean);
}
