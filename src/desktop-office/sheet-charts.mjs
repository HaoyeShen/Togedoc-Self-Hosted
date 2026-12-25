import { cellRange, sheetCell, sheetValue } from './sheet-tools.mjs';

export const sheetChartTypes = { column: '柱形图', line: '折线图', pie: '饼图' };

export function chartSeries(sheet, chart) {
  const range = cellRange(chart.range, sheet.rows, sheet.columns);
  if (!range || range.right - range.left !== 1) return [];
  const start = range.top + Number(Boolean(chart.header));
  return Array.from({ length: Math.max(0, range.bottom - start + 1) }, (_, index) => {
    const row = start + index;
    const label = String(sheetValue(sheet, sheetCell(row, range.left)));
    const raw = sheetValue(sheet, sheetCell(row, range.right));
    return { label: label || String(row + 1), value: raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null };
  });
}
