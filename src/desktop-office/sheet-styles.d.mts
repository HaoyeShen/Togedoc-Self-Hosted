import type JSZip from "jszip";

export function writeCellStyles(zip: JSZip, sheets: readonly unknown[]): Promise<void>;
export function prepareSheetView(ws: object, sheet: unknown): void;
export function needsSheetStyles(sheet: unknown): boolean;
