import JSZip from 'jszip';
import { needsSheetStyles, writeCellStyles } from './sheet-styles.mjs';
import { readZipText } from './zip-safe.mjs';
import { XMLParser } from 'fast-xml-parser';
import { posix } from 'node:path';
import { cellRange, rangeAddress } from './sheet-tools.mjs';
import { readSheetCharts, writeSheetCharts } from './sheet-chart-xlsx.mjs';

const parser = new XMLParser({ ignoreAttributes: false, parseTagValue: false });
const array = value => value == null ? [] : Array.isArray(value) ? value : [value];

function importCellStyles(source = {}) {
  const color = node => {
    const value = node?.['@_rgb'];
    if (typeof value === 'string' && /^(?:[0-9a-f]{2})?[0-9a-f]{6}$/i.test(value)) return '#' + value.slice(-6).toLowerCase();
  };
  const enabled = flag => flag != null && !['false','0'].includes(flag['@_val']);
  const fonts = array(source.fonts?.font), fills = array(source.fills?.fill);
  const styles = array(source.cellXfs?.xf).map(format => {
    const font = fonts[Number(format['@_fontId'])];
    const fill = fills[Number(format['@_fillId'])]?.patternFill;
    const align = format.alignment?.['@_horizontal'];
    const style = {};
    if (enabled(font?.b)) style.bold = true;
    if (enabled(font?.i)) style.italic = true;
    if (color(font?.color)) style.color = color(font.color);
    if (fill?.['@_patternType'] === 'solid' && color(fill.fgColor)) style.background = color(fill.fgColor);
    if (['left','right','center'].includes(align)) style.align = align;
    return Object.keys(style).length ? style : null;
  });
  const colors = array(source.dxfs?.dxf).map(dxf => {
    const fill = dxf.fill?.patternFill;
    return color(fill?.bgColor) || color(fill?.fgColor);
  });
  return (worksheet, sheet, fit) => {
    for (const row of array(worksheet?.sheetData?.row)) {
      for (const cell of array(row.c)) {
        const key = cell['@_r'], style = styles[Number(cell['@_s'])];
        if (style && /^[A-Z]{1,3}\d+$/.test(key) && cellRange(key)) sheet.styles[key] = { ...style };
      }
    }
    // Only accept the native, bounded rules the editor can actually evaluate.
    const rules = [];
    for (const block of array(worksheet?.conditionalFormatting)) {
      if (rules.length >= 24) break;
      const refs = String(block['@_sqref'] ?? '').trim().split(/\s+/,24);
      for (const cf of array(block.cfRule)) {
        if (rules.length >= 24) break;
        const type = cf['@_type'], op = cf['@_operator'];
        let mode, value = '';
        if (type === 'duplicateValues') mode = 'duplicate';
        else if (type === 'containsBlanks') mode = 'blank';
        else if (type === 'containsText' && cf['@_text']) {
          mode = 'contains';
          value = String(cf['@_text']).slice(0,255);
        } else if (type === 'cellIs' && ['greaterThan','lessThan'].includes(op)) {
          mode = op === 'greaterThan' ? 'above' : 'below';
          value = String(cf.formula ?? '').trim();
          if (!value || value.length > 64 || !Number.isFinite(Number(value))) continue;
        } else continue;
        const color = colors[Number(cf['@_dxfId'])] ?? '#2563eb';
        for (const ref of refs) {
          if (rules.length >= 24) break;
          const range = cellRange(ref.replaceAll('$',''));
          if (!range) continue;
          fit(range);
          rules.push({range:rangeAddress(range),color,mode,value});
        }
      }
    }
    if (rules.length) sheet.conditional = rules;
  };
}

export async function importSheetSettings(buffer, sheets) {
  const zip = await JSZip.loadAsync(buffer);
  const xml = async path => {
    const text = await readZipText(zip, path, 20_000_000);
    return text ? parser.parse(text) : {};
  };
  const [workbook, rels] = await Promise.all([xml('xl/workbook.xml'), xml('xl/_rels/workbook.xml.rels')]);
  const restoreStyles = importCellStyles((await xml('xl/styles.xml')).styleSheet);
  const order = array(workbook.workbook?.sheets?.sheet);
  const links = array(rels.Relationships?.Relationship);
  await Promise.all(sheets.map(async sheet => {
    const id = order.find(item => String(item['@_name']) === sheet.name)?.['@_r:id'];
    const target = links.find(item => item['@_Id'] === id && item['@_Type']?.endsWith('/worksheet') && item['@_TargetMode'] !== 'External')?.['@_Target'];
    if (!target) return;
    const path = target.startsWith('/') ? target.slice(1) : posix.normalize(posix.join('xl', target));
    const worksheet = (await xml(path)).worksheet;
    function fit(range) {
      sheet.rows = Math.max(sheet.rows, range.bottom + 1);
      sheet.columns = Math.max(sheet.columns, range.right + 1);
    }
    restoreStyles(worksheet, sheet, fit);
    const pane = array(worksheet?.sheetViews?.sheetView)[0]?.pane;
    if (pane?.['@_state'] === 'frozen' || pane?.['@_state'] === 'frozenSplit') {
      const rows = Number(pane['@_ySplit'] || 0), columns = Number(pane['@_xSplit'] || 0);
      if (Number.isInteger(rows) && rows >= 0 && rows <= 8 && Number.isInteger(columns) && columns >= 0 && columns <= 5) {
        sheet.freeze = { rows, columns };
      }
    }
    const filter = worksheet?.autoFilter;
    const range = cellRange(filter?.['@_ref']);
    if (range) {
      fit(range);
      const fields = array(filter.filterColumn);
      const record = fields[0];
      const values = array(record?.filters?.filter);
      const column = range.left + Number(record?.['@_colId']);
      const criterion = values[0]?.['@_val'];
      sheet.filter = { range: rangeAddress(range), column: range.left };
      if (fields.length === 1 && Number.isInteger(column) && column >= range.left && column <= range.right) {
        if (record.filters?.['@_blank'] === '1' && !values.length) Object.assign(sheet.filter, { column, value: '' });
        else if (values.length === 1 && typeof criterion === 'string') Object.assign(sheet.filter, { column, value: criterion });
      }
    }
    const validation = array(worksheet?.dataValidations?.dataValidation).flatMap(rule => {
      if (rule['@_type'] !== 'list' || typeof rule.formula1 !== 'string' || !/^"[^"]+"$/.test(rule.formula1)) return [];
      const options = rule.formula1.slice(1, -1).split(',').filter(Boolean);
      return rule['@_sqref']?.split(/\s+/).flatMap(ref => {
        const range = cellRange(ref);
        if (!range || !options.length) return [];
        fit(range);
        return [{ range: rangeAddress(range), options }];
      }) ?? [];
    });
    if (validation.length) sheet.validation = validation;
    await readSheetCharts(xml, path, worksheet, sheet);
  }));
}

export async function exportSheetSettings(buffer, sheets, names) {
  if (!sheets.some(sheet => needsSheetStyles(sheet) || sheet.charts?.length)) return buffer;
  const zip = await JSZip.loadAsync(buffer);
  const types = [];
  await Promise.all(sheets.map(async (sheet, index) => {
    const path = 'xl/worksheets/sheet' + (index + 1) + '.xml';
    let xml = await zip.file(path).async('string');
    if (sheet.charts?.length) xml = await writeSheetCharts(zip, path, xml, sheet, names[index], index + 1, types);
    zip.file(path, xml);
  }));
  if (types.length) {
    const path = '[Content_Types].xml';
    const xml = await zip.file(path).async('string');
    zip.file(path, xml.replace('</Types>', types.join('') + '</Types>'));
  }
  await writeCellStyles(zip,sheets);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
