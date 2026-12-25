import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Baseline, Check, ChevronDown, RotateCcw } from "lucide-react";

const colors = [
  ["墨黑", "#26342e"],
  ["松绿", "#25664b"],
  ["深蓝", "#245aa4"],
  ["紫罗兰", "#7845a0"],
  ["砖红", "#b23445"],
  ["琥珀", "#97570c"],
  ["青蓝", "#137481"],
  ["白色", "#ffffff"],
];

export default function FontColor({
  label = "字体颜色",
  value,
  fallback,
  disabled,
  onChange,
}: {
  label?: string;
  value?: string;
  fallback: string;
  disabled: boolean;
  onChange: (value: string | null) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const current = value || fallback;
  useEffect(() => {
    if (!position || disabled) return;
    panel.current
      ?.querySelector<HTMLButtonElement>('button[aria-pressed="true"],button')
      ?.focus();
    function outside(event: Event) {
      const node = event.target as Node;
      if (!panel.current?.contains(node) && !trigger.current?.contains(node))
        setPosition(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPosition(null);
        trigger.current?.focus();
      }
    }
    function dismiss() {
      setPosition(null);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", dismiss);
    };
  }, [position, disabled]);
  function choose(color: string | null) {
    setPosition(null);
    trigger.current?.focus();
    if (!disabled) onChange(color);
  }
  return (
    <>
      <button
        type="button"
        className="font-color-trigger"
        ref={trigger}
        disabled={disabled}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={!!position && !disabled}
        aria-controls={position && !disabled ? id : undefined}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setPosition(
            position
              ? null
              : {
                  left: Math.max(
                    8,
                    Math.min(box.left, window.innerWidth - 232),
                  ),
                  top:
                    box.bottom + 155 <= window.innerHeight
                      ? box.bottom + 6
                      : Math.max(8, box.top - 148),
                },
          );
        }}
      >
        <span className="font-color-icon" style={{ borderColor: current }}>
          <Baseline size={16} />
        </span>
        {label}
        <ChevronDown size={12} />
      </button>
      {position &&
        !disabled &&
        createPortal(
          <div
            id={id}
            ref={panel}
            role="dialog"
            aria-label={label}
            className="font-color-panel"
            style={position}
          >
            <div className="font-color-swatches">
              {colors.map(([name, color]) => (
                <button
                  key={color}
                  type="button"
                  aria-label={name}
                  title={name}
                  aria-pressed={value?.toLowerCase() === color}
                  style={{ background: color }}
                  onClick={() => choose(color)}
                >
                  {value?.toLowerCase() === color && (
                    <Check
                      size={16}
                      color={color === "#ffffff" ? "#27382e" : "white"}
                    />
                  )}
                </button>
              ))}
            </div>
            <div className="font-color-actions">
              <label>
                自定义
                <input
                  type="color"
                  aria-label={label + "自定义"}
                  value={/^#[\da-f]{6}$/i.test(current) ? current : fallback}
                  onChange={(event) => choose(event.currentTarget.value)}
                />
              </label>
              <button type="button" onClick={() => choose(null)}>
                <RotateCcw size={13} /> 默认
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
