import chroma from "chroma-js";
import { gsap } from "gsap";

const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
const fine = window.matchMedia("(hover:hover) and (pointer:fine)");
const small = window.matchMedia("(max-width: 680px)");
const root = document.documentElement;
let firstVisit = true;

function updatePalette() {
  const value = (name: string, fallback: string) => {
    const token = getComputedStyle(root).getPropertyValue("--palette-" + name).trim();
    return chroma.valid(token) ? token : fallback;
  };
  const accent = value("brand", "#2563eb");
  const paper = value("surface", "#ffffff");
  const ink = value("ink", "#0f172a");
  const dark = root.dataset.scheme === "dark";
  const tint = (t: number) => chroma.mix(paper, accent, t, "oklab").hex();
  const selected = tint(dark ? .18 : .075);
  const text = (color: string, over: string) => {
    for (let i = 0; i <= 20; i++) {
      const sample = chroma.mix(color, ink, i / 20, "oklab").hex();
      if (chroma.contrast(sample, over) >= 4.5) return sample;
    }
    return chroma.contrast(over, "white") > 4.5 ? "#ffffff" : "#0f172a";
  };
  const palette = {
    mist: tint(dark ? .09 : .04), selected, line: tint(dark ? .36 : .23),
    accent: text(accent, selected), caption: text(chroma.mix(paper, ink, .63, "oklab").hex(), paper),
    glaze: tint(dark ? .44 : .64), fold: tint(dark ? .24 : .33),
    depth: chroma.mix(accent, "#0c2469", dark ? .5 : .28, "oklab").hex(),
  };
  for (const [key, color] of Object.entries(palette)) root.style.setProperty("--studio-" + key, color);
  return [palette.depth, accent, palette.fold, "#ffffff", palette.glaze];
}
let colors = updatePalette();
window.addEventListener("togedoc-appearance", () => { colors = updatePalette(); });

// Animate only the selected background. Keyboard changes and typed searches
// remain immediate. Local filters recreate their buttons, React reuses them.
const tabGroups = [".type-tabs", ".office-file-filters", ".office-ribbon-sections", ".topbar-nav"];
let travel: gsap.core.Tween | undefined;
const stopTravel = () => { travel?.progress(1); travel = undefined; };
reduce.addEventListener("change", stopTravel);
document.addEventListener("click", event => {
  if (!event.detail || reduce.matches || !(event.target instanceof Element)) return;
  const next = event.target.closest("button");
  const parent = next?.parentElement;
  const scope = tabGroups.find(sel => parent?.matches(sel));
  if (!scope || !parent || !next) return;
  const active = ":scope > button:is(.active,[aria-pressed=true],[aria-current=page])";
  const previous = parent.querySelector<HTMLElement>(active);
  if (!previous || next === previous) return;
  const from = previous.getBoundingClientRect();
  const at = Array.from(parent.children).indexOf(next);
  if (!from.width) return;
  stopTravel();
  requestAnimationFrame(() => {
    const group = parent.isConnected ? parent : document.querySelector(scope);
    const current = group?.querySelector<HTMLElement>(active);
    if (!current || current !== group?.children[at] || reduce.matches) return;
    const to = current.getBoundingClientRect();
    if (!to.width || Math.abs(to.y - from.y) > 12 || Math.abs(to.x - from.x) > 640) return;
    const finish = () => {
      current.classList.remove("studio-sliding");
      current.style.removeProperty("--studio-dx");
      current.style.removeProperty("--studio-sx");
    };
    current.classList.add("studio-sliding");
    travel = gsap.fromTo(current, {"--studio-dx": from.x - to.x + "px", "--studio-sx": from.width / to.width},
      {"--studio-dx": "0px", "--studio-sx": 1, duration: .235, ease: "power3.out",
        overwrite: "auto", onComplete: finish, onInterrupt: finish});
  });
}, true);

export function mountStudio(scene: HTMLElement) {
  const hero = scene.parentElement!;
  const make = (className: string, parent: HTMLElement) => {
    const el = document.createElement("div");
    el.className = className;
    parent.append(el);
    return el;
  };
  const light = make("studio-light", scene);
  const desk = make("studio-papers", scene);
  const stack = make("studio-stack", desk);
  const sheet = make("studio-leaf studio-bars", stack);
  for (let i = 0; i < 6; i++) make("studio-bar", sheet);
  const notes = make("studio-leaf studio-notes", stack);
  make("studio-ring", notes);
  const doc = make("studio-leaf studio-page", stack);
  make("studio-title", doc);
  make("studio-lines", doc);
  make("studio-fold", doc);

  let closed = false;
  let visible = false;
  let loading = false;
  let failed = false;
  let paper: ReturnType<typeof import("./studio-paper").mountPaper> | undefined;
  const enabled = () => !closed && !failed && visible && !document.hidden && !reduce.matches && !small.matches;
  const drop = () => {
    light.querySelector("canvas")?.removeEventListener("webglcontextlost", lost);
    paper?.dispose();
    paper = undefined;
    light.replaceChildren();
    scene.classList.remove("studio-lit");
  };
  const lost = () => { failed = true; drop(); };
  async function sync() {
    if (!enabled()) {
      if (small.matches || reduce.matches) drop();
      else paper?.play(false);
      return;
    }
    if (paper) { paper.play(true); return; }
    if (loading || !window.WebGL2RenderingContext) return;
    loading = true;
    try {
      const { mountPaper } = await import("./studio-paper");
      if (!enabled()) return;
      paper = mountPaper(light, colors);
      light.querySelector("canvas")?.addEventListener("webglcontextlost", lost, { once: true });
      scene.classList.add("studio-lit");
      paper.play(true);
    } catch { lost(); }
    finally { loading = false; }
  }
  const refresh = () => paper?.palette(colors);
  const observer = new IntersectionObserver(entries => {
    visible = entries[entries.length - 1].isIntersecting;
    void sync();
  });
  observer.observe(scene);
  document.addEventListener("visibilitychange", sync);
  window.addEventListener("togedoc-appearance", refresh);
  reduce.addEventListener("change", sync);
  small.addEventListener("change", sync);

  const media = gsap.matchMedia();
  media.add("(prefers-reduced-motion:no-preference)", () => {
    if (!firstVisit) return;
    firstVisit = false;
    const icons = hero.parentElement?.querySelectorAll(".create-cards .file-icon-glass");
    gsap.from(stack.children, { y: 18, opacity: .16, duration: .56, ease: "power3.out",
      stagger: .065, clearProps: "opacity,transform" });
    if (icons?.length) gsap.from(icons, { y: 7, opacity: .45, delay: .08, duration: .32,
      ease: "power3.out", stagger: { amount: .2, ease: "power1.out" }, clearProps: "opacity,transform" });
  });
  media.add("(prefers-reduced-motion:no-preference) and (hover:hover) and (pointer:fine) and (min-width:681px)", () => {
    const x = gsap.quickTo(stack, "x", {duration:.46, ease:"power3.out"});
    const y = gsap.quickTo(stack, "y", {duration:.46, ease:"power3.out"});
    const turn = gsap.quickTo(stack, "rotation", {duration:.52, ease:"power3.out"});
    const move = (e: PointerEvent) => {
      if (!fine.matches || e.pointerType === "touch") return;
      const rect = hero.getBoundingClientRect();
      const dx = (e.clientX - rect.left) / rect.width - .5;
      x(dx * 20); turn(dx * 4); y(((e.clientY - rect.top) / rect.height - .5) * 14);
    };
    const reset = () => { x(0); y(0); turn(0); };
    hero.addEventListener("pointermove", move);
    hero.addEventListener("pointerleave", reset);
    return () => {
      hero.removeEventListener("pointermove", move);
      hero.removeEventListener("pointerleave", reset);
    };
  });
  return () => {
    closed = true;
    media.revert();
    observer.disconnect();
    window.removeEventListener("togedoc-appearance", refresh);
    document.removeEventListener("visibilitychange", sync);
    reduce.removeEventListener("change", sync);
    small.removeEventListener("change", sync);
    drop();
    scene.replaceChildren();
  };
}
