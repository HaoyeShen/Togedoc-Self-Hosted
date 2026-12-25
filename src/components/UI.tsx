import { createPortal } from "react-dom";
import { useEffect, type ReactNode } from "react";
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
export function FileIcon({
  type,
  size = 20,
  className = "",
}: {
  type: keyof typeof icons;
  size?: number;
  className?: string;
}) {
  const Icon = icons[type];
  return (
    <span className={`file-icon ${type} ${className}`}>
      <Icon size={size} strokeWidth={1.7} />
    </span>
  );
}
export function Logo({ small = false }: { small?: boolean }) {
  return (
    <div className={`brand ${small ? "small" : ""}`}>
      <img src="/favicon.svg" alt="" />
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
export function Modal({
  title,
  subtitle,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", fn);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", fn);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className={`modal ${wide ? "wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-button" onClick={onClose} aria-label="关闭">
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
        <Flower2 size={34} strokeWidth={1.3} />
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
        style={{ background: slide.color || "#e8eee4" }}
      >
        <strong style={{ color: slide.titleColor }}>{slide.title || file.name}</strong>
        <span className="slide-subline" style={{ color: slide.bodyColor }}>
          {(slide.subtitle || "").split("\n").at(-1)}
        </span>
        <div className="slide-leaf l1" />
        <div className="slide-leaf l2" />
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
          stroke="#b2bdb3"
          strokeWidth="1.5"
        />
        <path d="M229 45H256M229 86H256M229 128H256" stroke="#d2d9d0" />
        <rect x="24" y="70" width="84" height="32" rx="7" fill="#4d7a60" />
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
              fill={["#f5e6d9", "#e3eafa", "#eee3f3"][i]}
            />
            <text
              x="197"
              y={49 + i * 42}
              textAnchor="middle"
              fill={["#b07b4f", "#6882ad", "#9570a3"][i]}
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
