// Keep callbacks in the renderer that owns the editor. The native menu receives
// only command names and their enabled state, never a document or its selection.
const bindings = new WeakMap();
let target;
let generation = 0;

function available() {
  const node = target?.deref();
  if (!node?.isConnected || !node.checkVisibility() || node.closest('[inert]')) return {};
  return bindings.get(node)?.() ?? {};
}

if (window.harnessDesktop) {
  document.addEventListener('contextmenu', event => {
    generation++;
    const owner = event.composedPath().find(node => bindings.has(node));
    target = owner ? new WeakRef(owner) : undefined;
  }, true);

  Object.defineProperty(window, 'harnessMenuState', {
    value: () => ({
      generation,
      actions: Object.fromEntries(Object.entries(available()).map(([name, fn]) => [name, typeof fn === 'function'])),
    }),
  });
  window.harnessDesktop.onContextChoice((ticket, name) => {
    if (ticket !== generation) return;
    const actions = available();
    if (Object.hasOwn(actions, name)) actions[name]?.();
  });
}

export function contextActions(node, getActions) {
  bindings.set(node, getActions);
}
