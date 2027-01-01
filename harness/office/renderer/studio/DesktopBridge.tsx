import { createContext, useContext } from "react";

export type EditorHost = {
  readonly name: string;
  notify: (message: string) => void;
  openAgent: (prompt?: string) => void;
  desktop: Record<string, unknown>;
};

export const DesktopBridge = createContext<EditorHost | null>(null);
export const useOfficeAgent = () => useContext(DesktopBridge);

export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
