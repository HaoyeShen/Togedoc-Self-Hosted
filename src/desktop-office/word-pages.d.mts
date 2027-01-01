export const wordPaperSizes: Record<string, { label: string; width: number; height: number }>;
export const wordThemes: Record<string, { label: string; font: string; heading: string; ink: string }>;
export const wordNoteRules: Record<string, string>;
export function wordPageSettings(value?: Record<string, any>): Record<string, any>;
