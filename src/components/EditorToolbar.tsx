import { useId, useState, type ReactNode } from "react";
import { ChevronUp, SlidersHorizontal } from "lucide-react";

export default function EditorToolbar({ children, className = "" }: { children: ReactNode; className?: string }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return <div className="toolbar-shell" data-expanded={expanded}>
    <div
      className={`editor-toolbar ${className}`}
      id={id}
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).closest("button")) e.preventDefault();
      }}
    >
      {children}
    </div>
    <button type="button" className="toolbar-toggle" aria-expanded={expanded} aria-controls={id}
      aria-label={expanded ? "收起全部工具" : "展开全部工具"}
      onMouseDown={e => e.preventDefault()} onClick={() => setExpanded(!expanded)}>
      {expanded ? <ChevronUp size={18} /> : <SlidersHorizontal size={18} />} 工具
    </button>
  </div>;
}
