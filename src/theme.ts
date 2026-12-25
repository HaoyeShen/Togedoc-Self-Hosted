import { useSyncExternalStore } from "react";

export type Theme = "green" | "blue" | "dark" | "custom";
declare global { interface Window {setTogedocAppearance:(theme:Theme,accent?:string,canvas?:string)=>void} }
export const chooseTheme = (value:Theme,accent?:string,canvas?:string) => window.setTogedocAppearance(value,accent,canvas);
function subscribe(listener:()=>void) {
  window.addEventListener("togedoc-appearance", listener);
  return ()=>window.removeEventListener("togedoc-appearance",listener);
}
export function useTheme() {
  const root=document.documentElement;
  useSyncExternalStore(subscribe,()=>[root.dataset.theme,root.dataset.customAccent,root.dataset.customCanvas].join("/"));
  return {theme:root.dataset.theme as Theme,accent:root.dataset.customAccent!,canvas:root.dataset.customCanvas!};
}
