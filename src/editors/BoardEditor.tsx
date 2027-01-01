import { useMediaQuery } from "../useMediaQuery";
import EditorToolbar from "../components/EditorToolbar";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import * as Y from "yjs";
import { uuidv4 } from "lib0/random";
import {
  MousePointer2,
  Pencil,
  Type,
  Eraser,
  Hand,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEditorMenu, type Anchor } from "../components/ContextMenu";

type Point = [number, number];
type Tool = "pen" | "text" | "select" | "erase" | "pan";
type Item = {
  id: string;
  kind: "pen" | "text";
  x: number;
  y: number;
  time: number;
  color: string;
  size: number;
  text?: string;
  points?: Point[];
};
type Gesture = {
  pointer: number;
  tool: Tool;
  id?: string;
  start: Point;
  origin: Point;
  pending: Point[];
  last: number;
};
const tools = [
  ["pen", "画笔", Pencil],
  ["text", "文字", Type],
  ["select", "选择与移动", MousePointer2],
  ["erase", "橡皮", Eraser],
  ["pan", "平移", Hand],
] as const;
const palette = [
  "#2563eb",
  "#0284c7",
  "#d97706",
  "#e11d48",
  "#7c3aed",
  "#0f172a",
];

function replaceText(text: Y.Text, next: string) {
  const old = text.toString();
  let start = 0,
    end = 0;
  while (
    start < old.length &&
    start < next.length &&
    old[start] === next[start]
  )
    start++;
  while (
    end < old.length - start &&
    end < next.length - start &&
    old[old.length - end - 1] === next[next.length - end - 1]
  )
    end++;
  text.doc?.transact(() => {
    const removed = old.length - start - end;
    if (removed) text.delete(start, removed);
    if (next.length - start - end)
      text.insert(start, next.slice(start, next.length - end));
  });
}
export default function BoardEditor({
  doc,
  editable,
}: {
  doc: Y.Doc;
  editable: boolean;
}) {
  const narrow = useMediaQuery("(max-width: 900px), (pointer: coarse) and (max-width: 1000px) and (max-height: 540px)");
  const board = doc.getMap<Y.Map<any>>("board");
  const surface = useRef<SVGSVGElement>(null),
    gesture = useRef<Gesture | null>(null),
    undo = useRef<Y.UndoManager | null>(null);
  const [, refresh] = useState(0),
    [tool, setTool] = useState<Tool>("pen"),
    [color, setColor] = useState(palette[0]),
    [width, setWidth] = useState(4);
  const [pan, setPan] = useState<Point>([0, 0]),
    [zoom, setZoom] = useState(1),
    [selected, select] = useState(""),
    [typing, setTyping] = useState("");
  useEffect(() => {
    const changed = () => refresh((i) => i + 1);
    const manager = new Y.UndoManager(board);
    undo.current = manager;
    board.observeDeep(changed);
    manager.on("stack-item-added", changed);
    manager.on("stack-item-popped", changed);
    return () => {
      board.unobserveDeep(changed);
      manager.destroy();
      undo.current = null;
      gesture.current = null;
    };
  }, [board]);
  function world(clientX: number, clientY: number): Point {
    const rect = surface.current!.getBoundingClientRect();
    return [
      (clientX - rect.left - pan[0]) / zoom,
      (clientY - rect.top - pan[1]) / zoom,
    ];
  }
  function insert(kind: "pen" | "text", p: Point) {
    const id = uuidv4(),
      map = new Y.Map<any>();
    doc.transact(() => {
      board.set(id, map);
      Object.entries({
        id,
        kind,
        color,
        size: kind === "text" ? 24 : width,
        x: p[0],
        y: p[1],
        time: Date.now(),
      }).forEach(([k, v]) => map.set(k, v));
      if (kind === "text") map.set("text", new Y.Text());
      else {
        const points = new Y.Array<Point>();
        map.set("points", points);
        points.push([[0, 0]]);
      }
    });
    select(id);
    return id;
  }
  const targetId = (target: Element) =>
    target.closest("[data-board-id]")?.getAttribute("data-board-id") || "";
  function down(e: PointerEvent<SVGSVGElement>) {
    if (
      gesture.current ||
      e.button !== 0 ||
      e.ctrlKey ||
      (e.target as Element).closest("textarea")
    )
      return;
    const p = world(e.clientX, e.clientY),
      id = targetId(e.target as Element);
    const active = editable ? tool : "pan";
    setTyping("");
    undo.current?.stopCapturing();
    if (active === "text") {
      // Keep the canvas from taking focus back after the text box opens.
      e.preventDefault();
      const key =
        board.get(id)?.get("kind") === "text" ? id : insert("text", p);
      select(key);
      setTyping(key);
      return;
    }
    if (active === "erase") {
      if (id) board.delete(id);
      return;
    }
    const current = active === "pen" ? insert("pen", p) : id;
    const map = board.get(current);
    if (active === "select") {
      select(current);
      if (!map) return;
    }
    gesture.current = {
      pointer: e.pointerId,
      tool: active,
      id: current,
      start: p,
      origin:
        active === "pan"
          ? [e.clientX - pan[0], e.clientY - pan[1]]
          : [map?.get("x") || 0, map?.get("y") || 0],
      pending: [],
      last: 0,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function flush(g: Gesture) {
    const points = board.get(g.id || "")?.get("points") as
      Y.Array<Point> | undefined;
    if (points && g.pending.length) {
      points.push(g.pending.splice(0));
      g.last = performance.now();
    }
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    if (g.tool === "pan") {
      setPan([e.clientX - g.origin[0], e.clientY - g.origin[1]]);
      return;
    }
    if (!editable) return;
    const map = board.get(g.id!);
    if (!map) return;
    const p = world(e.clientX, e.clientY);
    if (g.tool === "pen") {
      g.pending.push([
        Math.round((p[0] - g.start[0]) * 10) / 10,
        Math.round((p[1] - g.start[1]) * 10) / 10,
      ]);
      if (performance.now() - g.last >= 32) flush(g);
    } else if (g.tool === "select") {
      doc.transact(() => {
        map.set("x", g.origin[0] + p[0] - g.start[0]);
        map.set("y", g.origin[1] + p[1] - g.start[1]);
      });
    }
  }
  function end(e: PointerEvent<SVGSVGElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    if (g.tool === "pen" && editable) flush(g);
    gesture.current = null;
    undo.current?.stopCapturing();
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
  }
  function scale(delta: number) {
    const box = surface.current!.getBoundingClientRect(),
      next = Math.max(0.25, Math.min(4, zoom * delta));
    setPan([
      box.width / 2 - ((box.width / 2 - pan[0]) * next) / zoom,
      box.height / 2 - ((box.height / 2 - pan[1]) * next) / zoom,
    ]);
    setZoom(next);
  }
  function reset() {
    setPan([0, 0]);
    setZoom(1);
  }
  const activeText = typing ? board.get(typing)?.get("text") : undefined;
  const actions = useEditorMenu((p: Anchor) => {
    const id = targetId(p.anchor);
    return [
      {
        label: "在此输入文字",
        disabled: !editable,
        run: () => {
          setTool("text");
          setTyping(insert("text", world(p.x, p.y)));
        },
      },
      ...(id
        ? [
            {
              label: "删除此对象",
              danger: true,
              disabled: !editable,
              run: () => board.delete(id),
            },
          ]
        : []),
      { label: "切换画笔", disabled: !editable, run: () => setTool("pen") },
      { label: "还原视图", run: reset },
    ];
  });
  const items = Array.from(
    board.values(),
    (value) => value.toJSON() as Item,
  ).sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  return (
    <div className="board-editor">
      <EditorToolbar className="board-toolbar">
        {tools.map(([id, label, Icon]) => (
          <button
            key={id}
            disabled={!editable && id !== "pan"}
            aria-pressed={tool === id}
            title={label}
            className={tool === id ? "active" : ""}
            onClick={() => {
              setTool(id);
              setTyping("");
            }}
          >
            <Icon size={16} />
            {label}
          </button>
        ))}
        <i />
        <label className="board-line">
          笔宽{" "}
          <select
            aria-label="画笔粗细"
            value={width}
            onChange={(e) => setWidth(Number(e.target.value))}
          >
            {[2, 4, 8, 14].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {palette.map((c) => (
          <button
            key={c}
            className="board-swatch"
            aria-label={"使用颜色 " + c}
            aria-pressed={color === c}
            style={{ backgroundColor: c }}
            onClick={() => setColor(c)}
          />
        ))}
        <i />
        <button
          title="撤销我的操作"
          aria-label="撤销我的操作"
          disabled={!editable || !undo.current?.canUndo()}
          onClick={() => undo.current?.undo()}
        >
          <Undo2 size={16} />
        </button>
        <button
          title="重做我的操作"
          aria-label="重做我的操作"
          disabled={!editable || !undo.current?.canRedo()}
          onClick={() => undo.current?.redo()}
        >
          <Redo2 size={16} />
        </button>
      </EditorToolbar>
      {narrow && editable && activeText instanceof Y.Text && <div className="board-type-bar">
        <textarea autoFocus rows={2} aria-label="白板文字" value={activeText.toString()}
          onChange={e => replaceText(activeText, e.target.value)} />
        <button onClick={() => setTyping("")}>完成</button>
      </div>}
      <div className="board-stage" {...actions.handlers}>
        <svg
          ref={surface}
          className={"board-surface tool-" + tool}
          role="application"
          aria-label="自由白板"
          tabIndex={0}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          onLostPointerCapture={end}
          onDoubleClick={(e) => {
            const id = targetId(e.target as Element);
            if (editable && board.get(id)?.get("kind") === "text") {
              select(id);
              setTyping(id);
            }
          }}
        >
          <g transform={`translate(${pan[0]} ${pan[1]}) scale(${zoom})`}>
            {items.map((item) => (
              <g
                key={item.id}
                data-board-id={item.id}
                data-kind={item.kind}
                transform={`translate(${item.x} ${item.y})`}
              >
                {item.kind === "pen" ? (() => {
                  const pts = Array.isArray(item.points) ? item.points : [];
                  if (!pts.length) return null;
                  const poly = pts.map((p) => p.join(",")).join(" ");
                  return (
                    <>
                      {pts.length === 1 ? (
                        <circle r={item.size / 2} fill={item.color} />
                      ) : (
                        <polyline
                          points={poly}
                          fill="none"
                          stroke={item.color}
                          strokeWidth={item.size}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}
                      <polyline
                        points={poly}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={Math.max(12, item.size)}
                        pointerEvents="stroke"
                      />
                    </>
                  );
                })() : typing === item.id && editable && !narrow ? (
                  <foreignObject
                    x={-3}
                    y={-3}
                    width={440}
                    height={Math.max(
                      95,
                      (item.text?.split("\n").length || 1) * 32 + 40,
                    )}
                  >
                    <textarea
                      autoFocus
                      aria-label="白板文字"
                      className="board-text-input"
                      style={{ fontSize: item.size, color: item.color }}
                      value={item.text || ""}
                      onChange={(e) => {
                        const text = board.get(item.id)?.get("text");
                        if (text instanceof Y.Text)
                          replaceText(text, e.target.value);
                      }}
                      onKeyDown={(e) => {
                        if (
                          e.key === "Escape" ||
                          ((e.ctrlKey || e.metaKey) && e.key === "Enter")
                        )
                          setTyping("");
                      }}
                      onBlur={() => setTyping("")}
                    />
                  </foreignObject>
                ) : (
                  <text
                    fontSize={item.size}
                    fill={item.color}
                    dominantBaseline="hanging"
                    xmlSpace="preserve"
                  >
                    {(item.text || " ").split("\n").map((line, i) => (
                      <tspan key={i} x={0} dy={i ? item.size * 1.35 : 0}>
                        {line || " "}
                      </tspan>
                    ))}
                  </text>
                )}
                {tool === "select" && selected === item.id && (
                  <circle r={4 / zoom} fill="#3478bb" pointerEvents="none" />
                )}
              </g>
            ))}
          </g>
        </svg>
        {actions.menu}
        <div className="board-zoom">
          <button aria-label="缩小画布" onClick={() => scale(0.8)}>
            <ZoomOut size={16} />
          </button>
          <button onClick={reset} title="还原视图">
            {Math.round(zoom * 100)}%
          </button>
          <button aria-label="放大画布" onClick={() => scale(1.25)}>
            <ZoomIn size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
