// Event delegation also covers menus and editor tools mounted after startup.
const menus = '.studio-popup,[role="menu"],[role="listbox"],.file-menu,.library-popup,.lang-menu,.team-dropdown';
const targets = 'button, [role="button"], [role="menuitem"], [role="tab"], input:is([type="submit"],[type="button"],[type="reset"]), [data-tip], .office-icon-control[title]';
const hint = document.createElement('div');
hint.id = 'togedoc-button-hint';
hint.setAttribute('role', 'tooltip');
const topLayer = typeof hint.showPopover === 'function';
if (topLayer) hint.setAttribute('popover', 'manual');

let active;
let timer;
let title;
let temporaryLabel;

function control(node) {
  return node instanceof Element ? node.closest(targets) : null;
}

function description(el) {
  const labels = (el.getAttribute('aria-labelledby') || '').split(/\s+/)
    .map(id => id && document.getElementById(id)?.textContent).filter(Boolean).join(' ');
  return [el.dataset.tip, el.title, el.getAttribute('aria-label'), labels,
    el instanceof HTMLInputElement ? el.value : el.textContent].find(text => text?.trim())?.trim();
}

const changes = new MutationObserver(() => {
  if (active && (!active.isConnected || !active.getClientRects().length)) dismiss();
});

function dismiss() {
  clearTimeout(timer);
  changes.disconnect();
  if (!active) return;
  if (hint.isConnected) {
    hint.remove();
    const ids = (active.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== hint.id);
    if (ids.length) active.setAttribute('aria-describedby', ids.join(' '));
    else active.removeAttribute('aria-describedby');
  }
  if (title && active.getAttribute('title') === '') active.title = title;
  if (temporaryLabel && active.getAttribute('aria-label') === temporaryLabel) active.removeAttribute('aria-label');
  active = null;
}

function schedule(el, delay) {
  if (el === active) return;
  dismiss();
  // A menu row already carries its label. Repeating it as a tooltip hides
  // the next choice, especially when a touch menu sets keyboard focus.
  if (!el || el.closest(menus)) return;
  const message = description(el);
  if (!message) return;
  active = el;
  title = el.title;
  temporaryLabel = '';
  if (title) {
    if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby') && !el.textContent.trim()) {
      temporaryLabel = title;
      el.setAttribute('aria-label', title);
    }
    el.title = '';
  }
  timer = setTimeout(() => {
    if (!el.isConnected || !el.getClientRects().length || document.querySelector('.studio-popup,.workspace-menu')) return dismiss();
    hint.textContent = message;
    (el.closest('dialog[open]') || document.body).append(hint);
    if (topLayer) hint.showPopover();
    const rect = el.getBoundingClientRect();
    const box = hint.getBoundingClientRect();
    const x = Math.max(8, Math.min(innerWidth - box.width - 8, rect.left + (rect.width - box.width) / 2));
    const y = rect.bottom + box.height + 14 <= innerHeight ? rect.bottom + 6 : Math.max(6, rect.top - box.height - 6);
    hint.style.left = x + 'px';
    hint.style.top = y + 'px';
    const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    el.setAttribute('aria-describedby', [...new Set([...ids, hint.id])].join(' '));
    for (let scope=el.parentElement; scope; scope=scope.parentElement)
      changes.observe(scope, {childList:true});
  }, delay);
}

document.addEventListener('pointerover', event => {
  if (event.pointerType !== 'touch' && !event.buttons) schedule(control(event.target), 450);
});
document.addEventListener('pointerout', event => {
  if (active && control(event.target) === active && control(event.relatedTarget) !== active) dismiss();
});
document.addEventListener('focusin', event => {
  if (event.target instanceof Element && event.target.matches(':focus-visible')) schedule(control(event.target), 120);
});
document.addEventListener('focusout', event => {
  if (active && control(event.target) === active) dismiss();
});
document.addEventListener('keydown', event => { if (event.key === 'Escape') dismiss(); }, true);
document.addEventListener('contextmenu', dismiss, true);
document.addEventListener('pointerdown', dismiss, true);
document.addEventListener('click', dismiss, true);
document.addEventListener('scroll', dismiss, true);
window.addEventListener('resize', dismiss);
window.addEventListener('blur', dismiss);
