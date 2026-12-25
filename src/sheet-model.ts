import * as Y from "yjs";

// Keep the original first-sheet maps so existing team documents stay editable.
export function sheetMaps(doc: Y.Doc, id: string) {
  return {
    cells: doc.getMap<string>(id === "main" ? "cells" : `sheet:${id}:cells`),
    meta: doc.getMap<any>(id === "main" ? "content" : `sheet:${id}:meta`),
    styles: doc.getMap<any>(id === "main" ? "styles" : `sheet:${id}:styles`),
  };
}
export function writeSheet(doc: Y.Doc, id: string, sheet: any) {
  const { cells, meta, styles } = sheetMaps(doc, id);
  Object.entries(sheet.cells || {}).forEach(([k, v]) =>
    cells.set(k, String(v)),
  );
  Object.entries(sheet.styles || {}).forEach(([k, v]) => styles.set(k, v));
  for (const [key, value] of Object.entries(sheet)) {
    if (!["cells", "styles", "id", "extraSheets"].includes(key)) meta.set(key, value);
  }
  meta.set("rows", sheet.rows || 40);
  meta.set("columns", sheet.columns || 12);
}
export function readSheet(doc: Y.Doc, id: string) {
  const { cells, meta, styles } = sheetMaps(doc, id);
  return {
    cells: cells.toJSON(),
    ...meta.toJSON(),
    ...(styles.size ? { styles: styles.toJSON() } : {}),
  };
}
