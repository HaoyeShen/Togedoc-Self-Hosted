import EditorToolbar from "../components/EditorToolbar";
import {useEditorMenu} from "../components/ContextMenu";
import { useEffect, useState, useCallback } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  applyNodeChanges,
  type Node,
  type NodeChange,
  type Edge,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import * as Y from "yjs";
import FontColor from "../components/FontColor";
import { uuidv4 } from "lib0/random";
import { Plus, Trash2, GitBranch, Workflow, Download } from "lucide-react";
const palette = ["#2563eb", "#0284c7", "#d97706", "#7c3aed", "#e11d48"];
const measure = document.createElement("canvas").getContext("2d")!;
function card(label: string) {
  const fontSize = window.matchMedia("(max-width: 760px)").matches ? 16 : 13;
  measure.font = `450 ${fontSize}px sans-serif`;
  const lines: string[] = [];
  let line = "", widest = 0;
  function flush() { lines.push(line); widest = Math.max(widest, measure.measureText(line).width); line = ""; }
  for (const char of String(label ?? "")) {
    if (char === "\n") { flush(); continue; }
    if (line && measure.measureText(line + char).width > 244) flush();
    line += char;
  }
  flush();
  return { lines, fontSize, width: Math.max(76, Math.ceil(widest) + 36), height: Math.max(44, 20 * lines.length + 18) };
}
function nodeTextColor(node: { textColor?: string; parent?: string }) {
  return node.textColor && /^#[0-9a-f]{6}$/i.test(node.textColor) ? node.textColor : node.parent ? "#0f172a" : "#ffffff";
}
export default function MindEditor({
  doc,
  editable,
}: {
  doc: Y.Doc;
  editable: boolean;
}) {
  const index = doc.getMap("nodes");
  const [selected, setSelected] = useState("root"),
    [nodes, setNodes] = useState<Node[]>([]),
    [edges, setEdges] = useState<Edge[]>([]);
  const [collapsed,setCollapsed]=useState<Set<string>>(()=>new Set());
  function toggleBranch(id:string){setCollapsed(old=>{const next=new Set(old);if(next.has(id))next.delete(id);else next.add(id);return next;});}
  function outline(){
    const lines:string[]=[];const seen=new Set<string>();
    const all=[...index.keys()].map(id=>doc.getMap<any>("node:"+id).toJSON());
    function visit(id:string,depth:number){
      if(seen.has(id))return;seen.add(id);
      const node=all.find(n=>n.id===id);if(!node)return;
      lines.push("  ".repeat(depth)+"- "+String(node.label||"").replace(/\s+/g," "));
      all.filter(n=>n.parent===id).sort((a,b)=>a.y-b.y).forEach(n=>visit(n.id,depth+1));
    }
    all.filter(n=>!n.parent).forEach(n=>visit(n.id,0));
    const url=URL.createObjectURL(new Blob([lines.join("\n")],{type:"text/markdown;charset=utf-8"}));
    const a=document.createElement("a");a.href=url;a.download="思维导图大纲.md";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const context=useEditorMenu(()=>[
    {label:"添加子主题",disabled:!editable,run:()=>add()},
    {label:collapsed.has(selected)?"展开分支":"折叠分支",run:()=>toggleBranch(selected)},
    {label:"导出 Markdown 大纲",run:outline}
  ],p=>{const id=p.anchor.closest<HTMLElement>(".react-flow__node")?.dataset.id;if(id)setSelected(id);});
  const sync = useCallback(() => {
    const all = [...index.keys()].map((id) =>
      doc.getMap<any>("node:" + id).toJSON(),
    );
    const parents=new Map(all.map(n=>[n.id,n.parent]));
    const visible=all.filter(n=>{
      const visited=new Set<string>();let parent=n.parent;
      while(parent){if(collapsed.has(parent)||visited.has(parent))return false;visited.add(parent);parent=parents.get(parent);}
      return true;
    });
    setNodes(
      visible.map((n) => {
        const size = card(n.label);
        return {
        id: n.id,
        position: { x: n.x, y: n.y },
        selected: n.id === selected,
        sourcePosition: "right" as any,
        targetPosition: "left" as any,
        draggable: editable,
        style: {
          borderColor: n.parent ? n.color : "transparent",
          background: n.parent ? "#fff" : n.color,
          color: nodeTextColor(n),
          borderRadius: 12,
          width: size.width,
          padding: 0,
          boxShadow: "0 5px 18px #1e293b08",
        },
        data: {
          label: (
            <div className="mind-node-label" style={{height:size.height}}>
              <textarea style={{fontSize:size.fontSize}} rows={size.lines.length} spellCheck={false}
                aria-label={`节点 ${n.label}`}
                value={n.label}
                className="nodrag"
                readOnly={!editable}
                onChange={(e) =>
                  doc.getMap("node:" + n.id).set("label", e.target.value)
                }
                onFocus={() => setSelected(n.id)}
              />
              {!n.parent && <span className="mind-root-dot" />}
            </div>
          ),
        },
      };
      }),
    );
    setEdges(
      visible
        .filter((n) => n.parent && index.has(n.parent))
        .map((n) => ({
          id: "edge-" + n.id,
          source: n.parent,
          target: n.id,
          type: "smoothstep",
          style: { stroke: n.color, strokeWidth: 1.8 },
          animated: false,
        })),
    );
  }, [doc, editable, selected, collapsed]);
  useEffect(() => {
    sync();
    doc.on("update", sync);
    return () => doc.off("update", sync);
  }, [sync]);
  function add(sibling = false) {
    const base = doc.getMap<any>("node:" + selected).toJSON();
    if (!base.id) return;
    const parent = sibling && base.parent ? base.parent : base.id;
    if(collapsed.has(parent))toggleBranch(parent);
    const p = doc.getMap<any>("node:" + parent).toJSON();
    const children = [...index.keys()]
      .map((id) => doc.getMap<any>("node:" + id).toJSON())
      .filter((n) => n.parent === parent);
    const id = uuidv4();
    doc.transact(() => {
      const map = doc.getMap("node:" + id);
      Object.entries({
        id,
        label: "新的想法",
        parent,
        x: p.x + card(p.label).width + 70,
        y: children.reduce((y, child) => Math.max(y, child.y + card(child.label).height + 32), p.y),
        color: p.parent
          ? p.color
          : palette[(children.length + 1) % palette.length],
      }).forEach(([k, v]) => map.set(k, v));
      index.set(id, true);
    });
    setSelected(id);
  }
  function remove() {
    const n = doc.getMap<any>("node:" + selected).toJSON();
    if (!n.parent) return;
    const all = [...index.keys()].map((id) =>
      doc.getMap<any>("node:" + id).toJSON(),
    );
    function del(id: string) {
      all.filter((n) => n.parent === id).forEach((n) => del(n.id));
      index.delete(id);
    }
    doc.transact(() => del(selected));
    setSelected(n.parent);
  }
  function layout() {
    const all = [...index.keys()].map((id) =>
      doc.getMap<any>("node:" + id).toJSON(),
    );
    const column = Math.max(100, ...all.map(n => card(n.label).width)) + 70;
    const row = Math.max(44, ...all.map(n => card(n.label).height)) + 32;
    let nextY = 0;
    const seen = new Set<string>();
    function visit(id: string, depth: number): number {
      if (seen.has(id)) return nextY;
      seen.add(id);
      const children = all.filter((n) => n.parent === id);
      const ys = children.map((n) => visit(n.id, depth + 1));
      const y = ys.length
        ? ys.reduce((a, b) => a + b, 0) / ys.length
        : (nextY += row);
      const m = doc.getMap("node:" + id);
      m.set("x", depth * column);
      m.set("y", y);
      return y;
    }
    doc.transact(() =>
      all.filter((n) => !n.parent).forEach((n) => visit(n.id, 0)),
    );
  }
  async function download() {
    const all = [...index.keys()].map((id) =>
      doc.getMap<any>("node:" + id).toJSON(),
    );
    if (!all.length) return;
    const sizes = new Map(all.map(n => [n.id, card(n.label)]));
    const box = (node: typeof all[number]) => sizes.get(node.id)!;
    const minX = Math.min(...all.map((n) => n.x)) - 45,
      minY = Math.min(...all.map((n) => n.y)) - 45;
    const width = Math.max(...all.map((n) => n.x + box(n).width)) + 45 - minX,
      height = Math.max(...all.map((n) => n.y + box(n).height)) + 45 - minY;
    const esc = (s: string) =>
      s.replace(
        /[<>&"']/g,
        (c) =>
          ({
            "<": "&lt;",
            ">": "&gt;",
            "&": "&amp;",
            '"': "&quot;",
            "'": "&apos;",
          })[c]!,
      );
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${minX} ${minY} ${width} ${height}"><rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="#fafbf8"/>${all
      .filter((n) => n.parent)
      .map((n) => {
        const p = all.find((p) => p.id === n.parent);
        return p
          ? `<path d="M${p.x + box(p).width} ${p.y + box(p).height/2} C${p.x + box(p).width + 55} ${p.y + box(p).height/2},${n.x - 55} ${n.y + box(n).height/2},${n.x} ${n.y + box(n).height/2}" fill="none" stroke="${esc(String(n.color))}" stroke-width="2"/>`
          : "";
      })
      .join(
        "",
      )}${all.map((n) => `<rect x="${n.x}" y="${n.y}" width="${box(n).width}" height="${box(n).height}" rx="12" fill="${n.parent ? "white" : esc(String(n.color))}" stroke="${esc(String(n.color))}"/>${box(n).lines.map((line, i) => `<text x="${n.x + box(n).width / 2}" y="${n.y + box(n).height/2 + (i - (box(n).lines.length-1)/2)*20 + 5}" text-anchor="middle" font-family="sans-serif" font-size="${box(n).fontSize}" fill="${nodeTextColor(n)}">${esc(line)}</text>`).join("")}`).join("")}</svg>`;
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "思维导图.svg";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const selectedNode = doc.getMap<string>("node:" + selected);
  return (
    <div className="mind-editor" {...context.handlers}>{context.menu}
      <EditorToolbar>
        <button disabled={!editable} onClick={() => add()}>
          <Plus size={16} />
          添加子主题
        </button>
        <button disabled={!editable} onClick={() => add(true)}>
          <GitBranch size={16} />
          添加同级
        </button>
        <i />
        <button
          disabled={!editable || !doc.getMap("node:" + selected).get("parent")}
          onClick={remove}
        >
          <Trash2 size={16} />
          删除分支
        </button>
        <button disabled={!editable} onClick={layout}>
          <Workflow size={17} />
          整理布局
        </button>
        <FontColor label="节点字色" value={selectedNode.get("textColor")}
          fallback={selectedNode.get("parent") ? "#0f172a" : "#ffffff"} disabled={!editable || !index.has(selected)}
          onChange={(color) => color ? selectedNode.set("textColor", color) : selectedNode.delete("textColor")} />
        <button onClick={()=>toggleBranch(selected)}>{collapsed.has(selected)?"展开分支":"折叠分支"}</button><span className="toolbar-spacer" /><button onClick={outline}>导出大纲</button>
        <button onClick={download}>
          <Download size={16} />
          导出 SVG
        </button>
      </EditorToolbar>
      <div className="mind-flow">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          fitView
          fitViewOptions={{ padding: 0.25 }}
          minZoom={0.2}
          maxZoom={2}
          nodesConnectable={false}
          nodesDraggable={editable}
          deleteKeyCode={null}
          onNodeClick={(_e, node) => setSelected(node.id)}
          onNodesChange={(changes: NodeChange[]) =>
            setNodes((ns) => applyNodeChanges(changes, ns))
          }
          onNodeDragStop={(_e, node) => {
            if (editable)
              doc.transact(() => {
                const m = doc.getMap("node:" + node.id);
                m.set("x", node.position.x);
                m.set("y", node.position.y);
              });
          }}
        >
          <Background color="#cbd5e1" gap={24} size={1} />
          <Controls showInteractive={false} />
          <MiniMap
            nodeColor={(n) => String(n.style?.borderColor || "#2563eb")}
            maskColor="#f1f5f988"
          />
        </ReactFlow>
      </div>
    </div>
  );
}
