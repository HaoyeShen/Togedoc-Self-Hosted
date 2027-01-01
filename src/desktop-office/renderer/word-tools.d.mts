export function wordTracking(active: () => boolean): any;
export function wordLayoutTools(
  host: HTMLElement,
  editor: any,
  settings: () => Record<string, any>,
  applySettings: (patch: Record<string, any>) => void,
  insertBlock: (block: any) => void,
  toast: (msg: string) => void,
): { refresh: () => void; groups: HTMLElement[] };
export function wordReferenceTools(
  host: HTMLElement,
  editor: any,
  insertBlock: (block: any) => void,
  editFootnote: (id?: string, kind?: "footnote" | "endnote") => void,
  toast: (msg: string) => void,
  context: Record<string, any>,
  editNoteSeparators: () => void,
): { refresh: () => void; groups: HTMLElement[] };
export function wordReviewTools(
  host: HTMLElement,
  editor: any,
  wrap: HTMLElement,
  getContent: () => Record<string, any>,
  setReview: (patch: Record<string, any>) => void,
  toast: (msg: string) => void,
  context: Record<string, any>,
): { refresh: () => void; groups: HTMLElement[] };
export function wordViews(
  host: HTMLElement,
  wrap: HTMLElement,
  paper: HTMLElement,
  editor: any,
  outlineButton: HTMLElement,
  context: Record<string, any>,
  getContent: () => Record<string, any>,
): HTMLElement[];
