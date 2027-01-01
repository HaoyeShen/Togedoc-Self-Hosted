import { createPortal } from "react-dom";
import { useEffect, useRef, type ReactNode } from "react";
import {
  FileText,
  Sheet,
  Presentation,
  Network,
  PencilRuler,
  FileCode2,
  Folder,
  X,
  Check,
  ArrowUpRight,
  Flower2,
} from "lucide-react";
import type { FileItem } from "../types";
import { plainText } from "../api";
export const icons = {
  word: FileText,
  sheet: Sheet,
  slide: Presentation,
  mind: Network,
  board:PencilRuler,
  python: FileCode2,
  folder: Folder,
};
const iconAssets: Record<keyof typeof icons, string> = {
  word: "/assets/icon-word.jpg",
  sheet: "/assets/icon-sheet.jpg",
  slide: "/assets/icon-slide.jpg",
  mind: "/assets/icon-mind.jpg",
  board: "/assets/icon-board.jpg",
  python: "/assets/icon-python.jpg",
  folder: "/assets/icon-folder.jpg",
};
export function FileIcon({
  type,
  size = 20,
  className = "",
}: {
  type: keyof typeof icons;
  size?: number;
  className?: string;
}) {
  const src = iconAssets[type];
  const dim = Math.max(24, Math.round(size * 1.45));
  return (
    <span
      className={`file-icon file-icon-glass ${type} ${className}`}
      style={{ width: dim, height: dim }}
    >
      <img
        srcSet={src.replace("/assets/", "/assets/optimized/").replace(".jpg", ".webp") + " 1x"}
        src={src}
        alt=""
        aria-hidden="true"
        className="file-icon-img"
        loading="lazy"
      />
    </span>
  );
}
export function Logo({ small = false }: { small?: boolean }) {
  return (
    <div className={`brand ${small ? "small" : ""}`}>
      <svg className="brand-mark" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="12" className="brand-mark-bg" />
        <path d="M11 11h13v18H11z" className="brand-mark-back" transform="rotate(-12 17 20)" />
        <path d="M17 10h12v19H17z" className="brand-mark-front" transform="rotate(10 23 20)" />
        <path d="M20 15h6M20 19h6M20 23h4" className="brand-mark-lines" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <span>
        toge<span className="brand-light">doc</span>
        <i />
      </span>
    </div>
  );
}
export function Avatar({
  name,
  size = 32,
  image,
  color = 0,
}: {
  name: string;
  size?: number;
  image?: string;
  color?: number;
}) {
  return (
    <span
      className={`avatar av-${color % 4}`}
      style={{ width: size, height: size, fontSize: size / 2.5 }}
      title={name}
    >
      {image ? <img src={image} alt="" style={{width:"100%",height:"100%",borderRadius:"inherit",objectFit:"cover"}} /> : name.slice(0, 1).toUpperCase()}
    </span>
  );
}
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
export function Empty({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-art">
        <img
          srcSet="/assets/optimized/empty-studio.webp 1x"
          src="/assets/empty-studio.jpg"
          alt=""
          aria-hidden="true"
          className="empty-art-img"
        />
      </span>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}
export function Preview({ file }: { file: FileItem }) {
  const p = file.preview || {};
  if (file.type === "python") return (
    <div className="preview preview-python">
      <FileCode2 size={22} aria-hidden="true" />
      <pre>{p.source?.slice(0, 320).split("\n").slice(0, 4).join("\n") || file.name}</pre>
    </div>
  );
  if(file.type==="board")return <div className="preview preview-board"><PencilRuler size={30}/><strong>{file.name}</strong></div>;
  if (file.type === "word") {
    const lines = plainText(p).split("\n");
    return (
      <div className="preview preview-word">
        <div className="mini-paper">
          <b>{lines[0] || file.name}</b>
          <span className="mini-line long" />
          <span className="mini-line" />
          <p>{lines[1]}</p>
          <strong>{lines[2]}</strong>
          <span className="mini-line long" />
          <span className="mini-line" />
          <span className="mini-line short" />
        </div>
        <span className="preview-fold" />
      </div>
    );
  }
  if (file.type === "sheet") {
    const cells = p.cells || {};
    return (
      <div className="preview preview-sheet">
        <div className="mini-sheet">
          <div className="mini-sheet-title">
            <i />
            <span>{file.name}</span>
          </div>
          <table>
            <tbody>
              {Array.from({ length: 5 }, (_, r) => (
                <tr key={r}>
                  {Array.from({ length: 4 }, (_, c) => (
                    <td key={c}>
                      {r === 0
                        ? String.fromCharCode(65 + c)
                        : cells[`${String.fromCharCode(65 + c)}${r}`] || ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mini-chart">
            <i />
            <i />
            <i />
            <i />
            <i />
            <i />
          </div>
        </div>
      </div>
    );
  }
  if (file.type === "slide") {
    const slide = p.slides?.[0] || {};
    return (
      <div
        className="preview preview-slide"
        style={{ background: slide.color || "#eff6ff" }}
      >
        <strong style={{ color: slide.titleColor || "#0f172a" }}>{slide.title || file.name}</strong>
        <span className="slide-subline" style={{ color: slide.bodyColor || "#475569" }}>
          {(slide.subtitle || "").split("\n").at(-1)}
        </span>
        <span className="slide-preview-index">
          01 / {String(p.slides?.length || 1).padStart(2, "0")}
        </span>
      </div>
    );
  }
  return (
    <div className="preview preview-mind">
      <svg viewBox="0 0 300 170" aria-hidden="true">
        <path
          d="M98 86C140 86 130 45 173 45M98 86H173M98 86C140 86 130 128 173 128"
          fill="none"
          stroke="#cbd5e1"
          strokeWidth="1.5"
        />
        <path d="M229 45H256M229 86H256M229 128H256" stroke="#e2e8f0" />
        <rect x="24" y="70" width="84" height="32" rx="7" fill="#2563eb" />
        <text x="66" y="90" textAnchor="middle" fill="white" fontSize="10">
          {p.nodes?.[0]?.label || file.name}
        </text>
        {(p.nodes || []).slice(1,4).map((node: {label?:string}, i:number) => (
          <g key={i}>
            <rect
              x="163"
              y={31 + i * 42}
              width="68"
              height="28"
              rx="6"
              fill={["#eff6ff", "#f1f5f9", "#f5f3ff"][i]}
            />
            <text
              x="197"
              y={49 + i * 42}
              textAnchor="middle"
              fill={["#1d4ed8", "#334155", "#6d28d9"][i]}
              fontSize="9"
            >
              {node.label || ""}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
export function HeroArt() {
  return (
    <div className="hero-art" aria-hidden="true">
      <div className="art-orbit" />
      <div className="art-dot d1" />
      <div className="art-dot d2" />
      <div className="art-spark">✳</div>
      <div className="art-paper back">
        <span />
        <span />
        <span />
        <div className="art-bars">
          <i />
          <i />
          <i />
        </div>
      </div>
      <div className="art-paper front">
        <span className="art-mark">
          <Check size={17} />
        </span>
        <div className="art-checklist"><i /><i /><i /></div>
        <span />
        <span />
        <div className="art-faces">
          <i />
          <i />
          <i />
          <ArrowUpRight size={14} />
        </div>
      </div>
      <div className="art-leaf a" />
      <div className="art-leaf b" />
    </div>
  );
}
