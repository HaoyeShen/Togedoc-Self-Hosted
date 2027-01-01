export function el(tag: string, className?: string, text?: string | number | null): HTMLElement;
export function action(label: string, click: () => void, className?: string): HTMLButtonElement;
export function field(tag: string, name: string, value?: string): HTMLElement;
export function iconAction(name: string, label: string, click: () => void, className?: string): HTMLButtonElement;
export function selectField(label: string, entries: [string, string][], value?: string): HTMLSelectElement;
export function toolGroup(...controls: HTMLElement[]): HTMLElement;
export function editDialog(
  host: HTMLElement,
  label: string,
  entries: [string, HTMLElement][],
  apply: () => string | void,
  confirmLabel?: string,
): { dialog: HTMLDialogElement; form: HTMLFormElement; status: HTMLElement; buttons: HTMLElement };
