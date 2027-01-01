import type { Doc } from "yjs";
export type OfficeKind = "word" | "sheet" | "slide" | "mind";
export function mountOffice(host: HTMLElement, doc: Doc, type: OfficeKind, name: () => string, notify: (message: string) => void, draftPrompt: (message: string) => void): Promise<() => void>;
