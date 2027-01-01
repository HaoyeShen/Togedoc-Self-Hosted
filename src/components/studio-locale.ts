// Only interface labels are localized. Never write to values, editor
// documents, file names or the text people supply as list options.
type Label = { source: string; rendered: string };
const history = new WeakMap<Node, Map<string, Label>>();
const attrs = ["placeholder", "title", "aria-label", "data-tip"];
const protectedUI = [
  "[contenteditable]", "[data-i18n-skip]", ".ProseMirror", ".cm-editor", ".spreadsheet td",
  ".office-grid td", ".sheet-scroll td", ".file-card h3", ".folder-card b", ".editor-title-input",
  ".preview", ".library-thumbnail", ".library-caption", ".team-file-identity strong", ".team-account-name",
  ".team-document-name", ".mind-node", ".mind-outline", ".slide-thumb", ".slide-object-layer",
  ".slide-projection-canvas", ".sheet-tab", ".board-stage svg", ".team-picker option",
  ".studio-choice-label", ".discussion-body", ".discussion-by", ".team-version-body", ".doc-agent-messages",
  "option:not([value])", "code", "pre", "script", "style", "svg"
].join(",");

export function localizeInterface(
  root: HTMLElement, language: string,
  lookup: (original: string, el: Element) => string | null,
  extraSkip = "",
) {
  const chinese = language === "zh-CN";
  const skip = extraSkip ? protectedUI + "," + extraSkip : protectedUI;
  function localize(node: Node, el: Element, key: string, current: string) {
    const previous = history.get(node)?.get(key);
    if (chinese && !previous) return;
    // React and desktop renderers reuse nodes when the action or state changes.
    const source = previous?.rendered === current ? previous.source : current;
    if (!/[\u3400-\u9fff]/.test(source)) {
      if (previous) history.get(node)?.delete(key);
      return;
    }
    const rendered = chinese ? source : lookup(source, el) ?? source;
    if (chinese || rendered === source) history.get(node)?.delete(key);
    else {
      if (!history.has(node)) history.set(node, new Map());
      history.get(node)!.set(key, {source, rendered});
    }
    if (current === rendered) return;
    if (node.nodeType === Node.TEXT_NODE) node.nodeValue = rendered;
    else el.setAttribute(key, rendered);
  }
  function translate(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.parentElement) localize(node, node.parentElement, "", node.nodeValue || "");
    } else if (node instanceof Element) {
      for (const name of attrs) {
        const value = node.getAttribute(name);
        if (value !== null) localize(node, node, name, value);
      }
    }
  }
  function visit(node: Node) {
    const parent = node instanceof Element ? node : node.parentElement;
    if (!parent || parent.closest(skip)) return;
    translate(node);
    if (!(node instanceof Element)) return;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode(child) {
        return child instanceof Element && child.matches(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    while (walker.nextNode()) translate(walker.currentNode);
  }
  visit(root);
  if (chinese) return () => {};
  const observer = new MutationObserver(records => {
    const pending = new Set<Node>();
    for (const record of records) {
      if (record.type === "childList") record.addedNodes.forEach(n => pending.add(n));
      else if (record.type === "attributes") {
        const el = record.target as Element;
        const key = record.attributeName!;
        const value = el.getAttribute(key);
        if (el.isConnected && value !== null && !el.closest(skip)) localize(el, el, key, value);
      } else pending.add(record.target);
    }
    for (const node of pending) if (node.isConnected && !pending.has(node.parentNode!)) visit(node);
  });
  observer.observe(root, { childList:true, subtree:true, characterData:true, attributes:true, attributeFilter:attrs });
  return () => observer.disconnect();
}
