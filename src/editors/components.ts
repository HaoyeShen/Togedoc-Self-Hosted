import { lazy } from "react";
export const loaders = {
  agent: () => import("../agent/DocumentAgent"),
  officeTools: () => import("../desktop-office/mount.mjs"),
  word: () => import("./WordEditor"),
  sheet: () => import("./SheetEditor"),
  slide: () => import("./SlideEditor"),
  python: () => import("./PythonEditor"),
  board: () => import("./BoardEditor"),
  mind: () => import("./MindEditor"),
};
export const editors = {
  word: lazy(loaders.word),
  sheet: lazy(loaders.sheet),
  slide: lazy(loaders.slide),
  python: lazy(loaders.python),
  board: lazy(loaders.board),
  mind: lazy(loaders.mind),
};

// Start optional downloads after the file list settles. Opening a document always
// calls its own loader directly, without waiting for the background queue.
const warmOrder = [
  loaders.sheet, loaders.word, loaders.slide, loaders.board, loaders.mind,
  loaders.agent, loaders.python, loaders.officeTools,
];
const warmed = new Set<(typeof warmOrder)[number]>();

export function warmEditors() {
  const network = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  if (network?.saveData || network?.effectiveType === "2g" || network?.effectiveType === "slow-2g") return;

  const pending = warmOrder.filter(load => !warmed.has(load));
  let stopped = false;
  let timer: number;
  let loading = false;
  function schedule(delay: number) {
    window.clearTimeout(timer);
    if (!stopped && !loading && pending.length && !document.hidden && navigator.onLine) {
      timer = window.setTimeout(next, delay);
    }
  }
  async function next() {
    const load = pending.shift();
    if (!load || stopped) return;
    loading = true;
    try { await load(); warmed.add(load); }
    catch { /* A failed optional download must not block another editor. */ }
    finally { loading = false; schedule(250); }
  }
  const resume = () => schedule(1500);
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("online", resume);
  window.addEventListener("offline", resume);
  resume();
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", resume);
    window.removeEventListener("online", resume);
    window.removeEventListener("offline", resume);
  };
}
