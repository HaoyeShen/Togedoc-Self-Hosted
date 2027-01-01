import JSZip from 'jszip';
import { readZipText } from './zip-safe.mjs';
import { XMLParser } from 'fast-xml-parser';
import { posix } from 'node:path';
import { cellRange, rangeAddress, sheetCell } from './sheet-tools.mjs';
import { readSheetCharts, writeSheetCharts } from './sheet-chart-xlsx.mjs';

const parser = new XMLParser({ ignoreAttributes: false, parseTagValue: false });
const array = value => value == null ? [] : Array.isArray(value) ? value : [value];
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

export async function importSheetSettings(buffer, sheets) {
  const zip = await JSZip.loadAsync(buffer);
  const xml = async path => {
    const text = await readZipText(zip, path, 20_000_000);
    return text ? parser.parse(text) : {};
  };
  const [workbook, rels] = await Promise.all([xml('xl/workbook.xml'), xml('xl/_rels/workbook.xml.rels')]);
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
  if (!sheets.some(sheet => sheet.freeze || sheet.filter || sheet.validation?.length || sheet.charts?.length)) return buffer;
  const zip = await JSZip.loadAsync(buffer);
  const types = [];
  await Promise.all(sheets.map(async (sheet, index) => {
    const path = 'xl/worksheets/sheet' + (index + 1) + '.xml';
    let xml = await zip.file(path).async('string');
    const { rows = 0, columns = 0 } = sheet.freeze ?? {};
    if (rows || columns) {
      const focus = rows && columns ? 'bottomRight' : rows ? 'bottomLeft' : 'topRight';
      const pane = '<pane' + (columns ? ' xSplit="' + columns + '"' : '') + (rows ? ' ySplit="' + rows + '"' : '') +
        ' topLeftCell="' + sheetCell(rows, columns) + '" activePane="' + focus + '" state="frozen"/>';
      const select = '<selection pane="' + focus + '" activeCell="' + sheetCell(rows, columns) + '" sqref="' + sheetCell(rows, columns) + '"/>';
      xml = xml.replace(/<sheetViews>[\s\S]*?<\/sheetViews>/, '<sheetViews><sheetView workbookViewId="0">' + pane + select + '</sheetView></sheetViews>');
    }
    const range = cellRange(sheet.filter?.range);
    if (range && sheet.filter.value !== undefined && sheet.filter.column >= range.left && sheet.filter.column <= range.right) {
      const { column, value } = sheet.filter;
      const criteria = value ? '<filters><filter val="' + escape(value) + '"/></filters>' : '<filters blank="1"/>';
      xml = xml.replace(/<autoFilter\b[^>]*\/>/, '<autoFilter ref="' + rangeAddress(range) + '"><filterColumn colId="' +
        (column - range.left) + '">' + criteria + '</filterColumn></autoFilter>');
    }
    const validation = (sheet.validation ?? []).map(rule => {
      const range = cellRange(rule.range);
      if (!range || !rule.options?.length) return '';
      return '<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="' + rangeAddress(range) +
        '"><formula1>' + escape('"' + rule.options.join(',') + '"') + '</formula1></dataValidation>';
    }).filter(Boolean);
    if (validation.length) {
      const rules = '<dataValidations count="' + validation.length + '">' + validation.join('') + '</dataValidations>';
      xml = xml.replace(/<(?:hyperlinks|printOptions|pageMargins|pageSetup|headerFooter|ignoredErrors|drawing|legacyDrawing)\b|<\/worksheet>/, match => rules + match);
    }
    if (sheet.charts?.length) xml = await writeSheetCharts(zip, path, xml, sheet, names[index], index + 1, types);
    zip.file(path, xml);
  }));
  if (types.length) {
    const path = '[Content_Types].xml';
    const xml = await zip.file(path).async('string');
    zip.file(path, xml.replace('</Types>', types.join('') + '</Types>'));
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
