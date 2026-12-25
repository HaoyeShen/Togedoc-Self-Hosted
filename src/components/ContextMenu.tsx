import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";

export type Anchor = { x: number; y: number; anchor: Element };
export type MenuItem = {
  label: string;
  icon?: LucideIcon;
  run: () => void;
  disabled?: boolean;
  danger?: boolean;
};

// Text controls use the focus-preserving Togedoc editing menu.
// Moving focus to a custom menu would commit an inline cell or close a whiteboard text box.
function usesTextMenu(target: Element) {
  const field = target.closest("input, textarea");
  if (field instanceof HTMLTextAreaElement) return true;
  if (field instanceof HTMLInputElement)
    return [
      "text",
      "search",
      "url",
      "tel",
      "email",
      "password",
      "number",
    ].includes(field.type);
  const host = target instanceof HTMLElement ? target : target.parentElement;
  return (
    !!host?.isContentEditable ||
    !!target.closest(".word-page[contenteditable=false]")
  );
}

export function contextTriggers(
  open: (point: Anchor) => void,
  accept: (target: Element) => boolean = () => true,
) {
  function show(e: MouseEvent | KeyboardEvent, x: number, y: number) {
    const target = e.target;
    if (
      !(target instanceof Element) ||
      usesTextMenu(target) ||
      target.closest('[role="menu"],[role="dialog"]') ||
      !accept(target)
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    open({ anchor: target, x, y });
  }
  return {
    onContextMenu: (e: MouseEvent) => show(e, e.clientX, e.clientY),
    onClickCapture: (e: MouseEvent) => {
      if (e.ctrlKey && e.button === 0) show(e, e.clientX, e.clientY);
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
        const rect = (e.target as Element).getBoundingClientRect();
        show(e, rect.left + 8, rect.top + 12);
      }
    },
  };
}
export function ActionMenu({
  menu,
  items,
  onClose,
}: {
  menu: Anchor;
  items: MenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.style.left =
      Math.max(6, Math.min(menu.x, window.innerWidth - el.offsetWidth - 6)) +
      "px";
    el.style.top =
      Math.max(6, Math.min(menu.y, window.innerHeight - el.offsetHeight - 6)) +
      "px";
    el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({
      preventScroll: true,
    });
  }, [menu]);
  useEffect(() => {
    function outside(e: Event) {
      if (!ref.current?.contains(e.target as Node)) onClose();
    }
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);
  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label="操作菜单"
      className="file-menu workspace-menu"
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.key === "Tab") {
          onClose();
          if (menu.anchor instanceof HTMLElement)
            menu.anchor.focus({ preventScroll: true });
          return;
        }
        const buttons = Array.from(
          ref.current!.querySelectorAll<HTMLButtonElement>(
            "button:not(:disabled)",
          ),
        );
        if (
          !buttons.length ||
          !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)
        )
          return;
        e.preventDefault();
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? buttons.length - 1
              : (i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) %
                buttons.length
        ].focus();
      }}
    >
      {items.map(({ icon: Icon, ...item }) => (
        <button
          role="menuitem"
          key={item.label}
          type="button"
          disabled={item.disabled}
          className={item.danger ? "danger" : ""}
          onClick={(e) => {
            e.stopPropagation();
            onClose();
            item.run();
          }}
        >
          {Icon && <Icon size={15} />} {item.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
export function useEditorMenu(
  actions: (point: Anchor) => MenuItem[],
  prepare?: (point: Anchor) => void,
) {
  const [point, setPoint] = useState<Anchor | null>(null);
  const handlers = contextTriggers((p) => {
    prepare?.(p);
    setPoint(p);
  });
  return {
    handlers,
    menu: point && (
      <ActionMenu
        menu={point}
        items={actions(point)}
        onClose={() => setPoint(null)}
      />
    ),
  };
}
