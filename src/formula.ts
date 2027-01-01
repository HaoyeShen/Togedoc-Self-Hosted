// The grid, read-only preview and file exporter use one expression language.
import { colIndex } from "./desktop-office/formula.mjs";
export { colName, colName as columnName, colIndex, calculate, calculate as evaluateCell } from "./desktop-office/formula.mjs";

export function cellPosition(ref: string): [number, number] {
  const match = /^([A-Z]+)(\d+)$/.exec(ref);
  if (!match) throw Error("#REF!");
  return [Number(match[2]) - 1, colIndex(match[1])];
}
