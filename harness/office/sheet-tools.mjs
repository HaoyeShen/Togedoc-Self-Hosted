import { calculate, colIndex, colName } from './formula.mjs';
import { limits } from './model.mjs';

export function cellRange(value, rows = limits.rows, columns = limits.columns) {
  const match = /^([A-Z]{1,3})([1-9]\d{0,3})(?::([A-Z]{1,3})([1-9]\d{0,3}))?$/.exec(String(value).trim().toUpperCase());
  if (!match) return null;
  const x = colIndex(match[1]), y = Number(match[2]) - 1;
  const endX = match[3] ? colIndex(match[3]) : x, endY = match[4] ? Number(match[4]) - 1 : y;
  if (Math.max(y, endY) >= rows || Math.max(x, endX) >= columns) return null;
  return { top: Math.min(y, endY), bottom: Math.max(y, endY), left: Math.min(x, endX), right: Math.max(x, endX) };
}

export const sheetCell = (row, column) => colName(column) + (row + 1);
export const rangeAddress = range => sheetCell(range.top, range.left) + ':' + sheetCell(range.bottom, range.right);
export const rangeContains = (range, row, column) => row >= range.top && row <= range.bottom && column >= range.left && column <= range.right;

export function sheetValue(sheet, key, cache) {
  return sheet.kinds?.[key] === 's' ? sheet.cells[key] ?? '' : calculate(key, sheet.cells, undefined, cache, sheet.kinds);
}

export function shownRow(sheet, row) {
  const filter = sheet.filter;
  const range = filter && cellRange(filter.range);
  if (!range || row <= range.top || row > range.bottom) return true;
  return filter.value === undefined || String(sheetValue(sheet, sheetCell(row, filter.column))).toLocaleLowerCase() === filter.value.toLocaleLowerCase();
}

export function listRule(sheet, row, column) {
  return sheet.validation?.findLast(rule => {
    const range = cellRange(rule.range);
    return range && rangeContains(range, row, column);
  });
}

export function allowedCellValue(sheet, row, column, value) {
  const rule = listRule(sheet, row, column);
  return !value || !rule || rule.options.some(option => option.toLocaleLowerCase() === value.toLocaleLowerCase());
}
