import {
  importFile as importNative,
  exportFile as exportNative,
} from "./native-formats.js";
export { importFile as importNativeFile } from "./native-formats.js";
export const extensions: Record<string, string> = {
  word: "docx",
  sheet: "xlsx",
  slide: "pptx",
  mind: "json",
  python: "py",
  board: "json",
};
export const mime: Record<string, string> = {
  word: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  sheet: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  slide:
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  mind: "application/json",
  python: "text/plain",
  board: "application/json",
};
export async function importFile(type: string, buffer: Buffer) {
  return (await importNative(buffer, `import.${extensions[type]}`)).content;
}
export async function exportFile(type: string, content: any): Promise<Buffer> {
  return (await exportNative({ type, content, name: "Togedoc" })).buffer;
}
