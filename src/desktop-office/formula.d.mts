export function colName(index: number): string;
export function colIndex(name: string): number;
export function calculate(
  key: string,
  cells: Record<string, string | number>,
  seen?: Set<string>,
  cache?: Map<string, string | number>,
  kinds?: Record<string, string>,
): string | number;
