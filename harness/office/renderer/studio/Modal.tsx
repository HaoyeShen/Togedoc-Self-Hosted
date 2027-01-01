import { createPortal } from "react-dom";
import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
// Only the top-most dialog reacts to Escape and Tab.
const modalStack: symbol[] = [];
const FOCUSABLE = 'button:not([disabled]),a[href],input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
function focusables(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
}

export function Modal({
  title,
  subtitle,
  children,
  onClose,
  wide = false,
  dismissible = true,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  /** Set to false while an operation is running so Esc and backdrop clicks cannot abandon it. */
  dismissible?: boolean;
}) {
  const panel = useRef<HTMLElement>(null);
  const latest = useRef({ onClose, dismissible });
  latest.current = { onClose, dismissible };
  const dismiss = () => {
    if (latest.current.dismissible) latest.current.onClose();
  };
  useEffect(() => {
    const token = Symbol("modal");
    modalStack.push(token);
    const root = panel.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (root && !root.contains(document.activeElement)) {
      // Prefer the first field over the close button in the header.
      const items = focusables(root);
      const target = items.find((el) => !el.closest(".modal-head")) ?? items[0] ?? root;
      target.focus({ preventScroll: true });
    }
    const fn = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== token) return;
      if (e.key === "Escape") {
        if (!e.defaultPrevented) dismiss();
        return;
      }
      if (e.key === "Tab" && root) {
        const items = focusables(root);
        if (!items.length) { e.preventDefault(); return; }
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) {
          e.preventDefault(); last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) {
          e.preventDefault(); first.focus();
        }
      }
    };
    document.addEventListener("keydown", fn);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", fn);
      modalStack.splice(modalStack.indexOf(token), 1);
      document.body.style.overflow = prev;
      // Return focus to what opened the dialog, if it still exists.
      if (opener?.isConnected && !modalStack.length) opener.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <section
        ref={panel}
        tabIndex={-1}
        className={`modal ${wide ? "wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        aria-busy={!dismissible || undefined}
      >
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="icon-button" onClick={dismiss} aria-label="关闭" disabled={!dismissible}>
            <X size={20} />
          </button>
        </div>
        {children}
      </section>
    </div>, document.body,
  );
}
