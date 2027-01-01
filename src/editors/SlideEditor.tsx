import { Modal } from "../components/UI";
import { useMediaQuery } from "../useMediaQuery";
import EditorToolbar from "../components/EditorToolbar";
import {useEditorMenu} from "../components/ContextMenu";
import { useEffect, useState, useRef } from "react";
import FontColor from "../components/FontColor";
import { readImage } from "../images";
import * as Y from "yjs";
import { uuidv4 } from "lib0/random";
import {
  Plus,
  Trash2,
  Copy,
  Play,
  X,
  ChevronLeft,
  ChevronRight,
  Palette,
  MoveUp,
  MoveDown,
} from "lucide-react";
const pictureControls = [
  {key: "imageX", label: "水平位置", fallback: 65, min: 0},
  {key: "imageY", label: "垂直位置", fallback: 23, min: 0},
  {key: "imageWidth", label: "图片宽度", fallback: 30, min: 1},
  {key: "imageHeight", label: "图片高度", fallback: 58, min: 1},
] as const;

const colors = [
  "#ffffff",
  "#eff6ff",
  "#f8fafc",
  "#f5f3ff",
  "#fef3c7",
  "#0f172a",
  "#e0f2fe",
];
export default function SlideEditor({
  doc,
  editable,
}: {
  doc: Y.Doc;
  editable: boolean;
}) {
  const imageInput = useRef<HTMLInputElement>(null);
  const [imageError, setImageError] = useState("");
  const order = doc.getArray<string>("order");
  const [tick, setTick] = useState(0),
    [selected, setSelected] = useState(order.get(0)),
    [present, setPresent] = useState(false);
  const ids = [...new Set(order.toArray())];
  const current = ids.includes(selected) ? selected : ids[0];
  const slide = doc.getMap<any>("slide:" + current);
  const data = slide.toJSON();
  const index = ids.indexOf(current);
  useEffect(() => {
    const cb = () => setTick((t) => t + 1);
    doc.on("update", cb);
    return () => doc.off("update", cb);
  }, [doc]);
  useEffect(() => {
    if (!present) return;
    const cb = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPresent(false);
      if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        setSelected(ids[Math.min(index + 1, ids.length - 1)]);
      }
      if (e.key === "ArrowLeft") setSelected(ids[Math.max(index - 1, 0)]);
    };
    window.addEventListener("keydown", cb);
    return () => window.removeEventListener("keydown", cb);
  }, [present, index, ids.join(",")]);
  const [seconds,setSeconds]=useState(0),[notesVisible,setNotesVisible]=useState(false);
  useEffect(()=>{
    if(!present||!seconds||index>=ids.length-1)return;
    const timer=setTimeout(()=>setSelected(ids[index+1]),seconds*1000);
    return ()=>clearTimeout(timer);
  },[present,seconds,index,ids.join(",")]);
  const context=useEditorMenu(()=>[
    {label:"从本页放映",run:()=>setPresent(true)},
    {label:"复制当前页",disabled:!editable,run:()=>add(true)},
    {label:"上移幻灯片",disabled:!editable||index===0,run:()=>move(-1)},
    {label:"下移幻灯片",disabled:!editable||index===ids.length-1,run:()=>move(1)}
  ],p=>{const id=p.anchor.closest<HTMLElement>("[data-slide-id]")?.dataset.slideId;if(id)setSelected(id);});
  function add(duplicate = false) {
    const id = uuidv4();
    doc.transact(() => {
      const map = doc.getMap("slide:" + id);
      Object.entries(
        duplicate
          ? { ...data, id }
          : {
              id,
              title: "新的想法，\n从这一页开始。",
              subtitle: "点击编辑副标题或正文",
              color: colors[ids.length % colors.length],
              layout: "content",
            },
      ).forEach(([k, v]) => map.set(k, v));
      order.insert(index + 1, [id]);
    });
    setSelected(id);
  }
  function remove() {
    if (ids.length <= 1) return;
    doc.transact(() => order.delete(index, 1));
    setSelected(ids[Math.max(0, index - 1)]);
  }
  function move(delta: number) {
    const next = index + delta;
    if (next < 0 || next >= ids.length) return;
    doc.transact(() => {
      order.delete(index, 1);
      order.insert(next, [current]);
    });
  }
  const compact = useMediaQuery("(max-width: 1000px)");
  const [panel, setPanel] = useState<"design" | "text" | null>(null);
  useEffect(() => { if (!compact) setPanel(null); }, [compact]);
  const designFields = (
    <div className="slide-design-fields">
          <label>
            <Palette size={15} />
            背景颜色
          </label>
          <div className="color-options">
            {colors.map((c) => (
              <button
                key={c}
                aria-label={"背景 " + c}
                style={{ background: c }}
                className={data.color === c ? "selected" : ""}
                disabled={!editable}
                onClick={() => slide.set("color", c)}
              />
            ))}
          </div>
          <label>页面布局</label>
          <div className="layout-options">
            {[
              { id: "cover", label: "封面" },
              { id: "content", label: "正文" },
              { id: "statement", label: "金句" },
            ].map((l) => (
              <button
                disabled={!editable}
                className={data.layout === l.id ? "selected" : ""}
                key={l.id}
                onClick={() => slide.set("layout", l.id)}
              >
                <span>
                  <i />
                  <i />
                </span>
                {l.label}
              </button>
            ))}
          </div>
          <label>图片</label>
          <button
            className="secondary"
            disabled={!editable}
            onClick={() => imageInput.current?.click()}
          >
            {data.image ? "更换图片" : "插入图片"}
          </button>
          {data.image && (
            <button
              disabled={!editable}
              className="secondary"
              onClick={() => slide.delete("image")}
            >
              移除图片
            </button>
          )}
          {data.image && <details className="picture-placement" key={current}>
            <summary>图片位置与大小</summary>
            {pictureControls.map(({key, label, fallback, min}) =>
              <label key={key}>{label}<output>{Math.round(data[key] ?? fallback)}%</output>
                <input type="range" min={min} max={100} step={1} aria-label={label} disabled={!editable}
                  value={data[key] ?? fallback} onChange={e => slide.set(key, Number(e.target.value))} />
              </label>)}
          </details>}
          <input
            ref={imageInput}
            hidden
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f || !editable) return;
              const target = slide;
              try {
                const src = await readImage(f);
                target.set("image", src);
                setImageError("");
              } catch (e) {
                setImageError((e as Error).message);
              }
            }}
          />
          {imageError && (
            <p role="alert" className="form-error">
              {imageError}
            </p>
          )}
          <label htmlFor="slide-notes">演讲者备注</label>
          <textarea
            id="slide-notes"
            className="slide-notes"
            readOnly={!editable}
            value={data.notes || ""}
            onChange={(e) => slide.set("notes", e.target.value)}
            placeholder="记录讲解要点，演示时不会显示"
          />
    </div>
  );
  const canvas = (
    <div
      className={`slide-canvas layout-${data.layout} ${data.image ? "has-image" : ""}`}
      style={{ background: data.color }}
    >
      {present ? (
        <>
          <h1 style={{ color: data.titleColor }}>{data.title}</h1>
          <p style={{ color: data.bodyColor }}>{data.subtitle}</p>
        </>
      ) : (
        <>
          <textarea
            aria-label="幻灯片标题"
            className="slide-title"
            style={{ color: data.titleColor }}
            value={data.title || ""}
            readOnly={!editable}
            onChange={(e) => slide.set("title", e.target.value)}
            placeholder="你的演示标题"
          />
          <textarea
            aria-label="幻灯片正文"
            className="slide-subtitle"
            style={{ color: data.bodyColor }}
            value={data.subtitle || ""}
            readOnly={!editable}
            onChange={(e) => slide.set("subtitle", e.target.value)}
            placeholder="写下你的观点"
          />
        </>
      )}
      {typeof data.image === "string" && /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(data.image) && (
        <img className="slide-image" style={{
          left: (data.imageX ?? 65) + "%", top: (data.imageY ?? 23) + "%",
          width: (data.imageWidth ?? 30) + "%", height: (data.imageHeight ?? 58) + "%",
        }} src={data.image} alt="幻灯片插图" />
      )}
      <div className="slide-decoration">
        <i />
        <i />
      </div>
      <span className="slide-page-num">
        {String(index + 1).padStart(2, "0")} /{" "}
        {String(ids.length).padStart(2, "0")}
      </span>
    </div>
  );
  return (
    <div className="slide-editor" data-revision={tick} {...context.handlers}>{context.menu}
      <EditorToolbar>
        <button disabled={!editable} onClick={() => add()}>
          <Plus size={16} />
          新建幻灯片
        </button>
        <button
          disabled={!editable}
          onClick={() => add(true)}
          title="复制当前页"
        >
          <Copy size={16} />
        </button>
        <button
          disabled={!editable || ids.length <= 1}
          onClick={remove}
          title="删除当前页"
        >
          <Trash2 size={16} />
        </button>
        <i />
        <button
          disabled={!editable || index === 0}
          title="上移幻灯片"
          onClick={() => move(-1)}
        >
          <MoveUp size={16} />
        </button>
        <button
          disabled={!editable || index === ids.length - 1}
          title="下移幻灯片"
          onClick={() => move(1)}
        >
          <MoveDown size={16} />
        </button>
        <i />
        <FontColor label="标题字色" value={data.titleColor} fallback="#0f172a" disabled={!editable}
          onChange={(color) => color ? slide.set("titleColor", color) : slide.delete("titleColor")} />
        <FontColor label="正文字色" value={data.bodyColor} fallback="#475569" disabled={!editable}
          onChange={(color) => color ? slide.set("bodyColor", color) : slide.delete("bodyColor")} />
        <span className="toolbar-spacer" /><label>自动换页 <select aria-label="自动换页间隔" value={seconds} onChange={e=>setSeconds(Number(e.target.value))}><option value={0}>手动</option>{[3,5,10,20].map(n=><option value={n} key={n}>{n} 秒</option>)}</select></label>
        <button className="present-button" onClick={() => setPresent(true)}>
          <Play size={16} />
          从当前页演示
        </button>
      </EditorToolbar>
      {compact && <div className="slide-mobile-actions">
        <span>第 {index + 1} / {ids.length} 页</span>
        <button onClick={() => setPanel("text")}>{editable ? "编辑文字" : "查看文字"}</button>
        <button onClick={() => setPanel("design")}><Palette size={16} />页面设计</button>
      </div>}
      {compact && panel && <Modal title={panel === "design" ? "页面设计" : "幻灯片文字"} onClose={() => setPanel(null)}>
        {panel === "design" ? designFields : <div className="slide-text-fields">
          <label htmlFor="mobile-slide-title">标题</label>
          <textarea id="mobile-slide-title" readOnly={!editable} value={data.title || ""} onChange={e => slide.set("title", e.target.value)} />
          <label htmlFor="mobile-slide-body">正文</label>
          <textarea id="mobile-slide-body" readOnly={!editable} value={data.subtitle || ""} onChange={e => slide.set("subtitle", e.target.value)} />
        </div>}
        <button className="primary full" onClick={() => setPanel(null)}>完成</button>
      </Modal>}
      <div className="slides-workspace">
        <aside className="slide-thumbnails">
          {ids.map((id, i) => {
            const s = doc.getMap<any>("slide:" + id).toJSON();
            return (
              <button
                key={id} data-slide-id={id} data-tip={`切换到第 ${i + 1} 张幻灯片`}
                className={id === current ? "active" : ""}
                onClick={() => setSelected(id)}
              >
                <span>{String(i + 1).padStart(2, "0")}</span>
                <div style={{ background: s.color }}>
                  <b style={{ color: s.titleColor }}>{s.title}</b>
                  <small style={{ color: s.bodyColor }}>{s.subtitle}</small>
                  <i />
                </div>
              </button>
            );
          })}
          <button
            className="add-slide" aria-label="添加一张幻灯片"
            disabled={!editable}
            onClick={() => add()}
          >
            <Plus size={22} />
          </button>
        </aside>
        <div className="slide-stage">
          {canvas}
        </div>
        {!compact && <aside className="slide-inspector"><h3>页面设计</h3>{designFields}</aside>}
      </div>
      {present && (
        <div className="presentation-overlay">
          <button
            className="close-presentation"
            aria-label="退出演示"
            onClick={() => setPresent(false)}
          >
            <X size={23} />
          </button>
          {canvas}
          {notesVisible && <aside className="present-notes"><strong>本页备注</strong><p>{data.notes||"本页没有备注"}</p></aside>}
          <div className="presentation-controls"><button onClick={()=>setNotesVisible(v=>!v)} aria-pressed={notesVisible}>演讲备注</button>
            <button
              disabled={index === 0}
              aria-label="上一页"
              onClick={() => setSelected(ids[index - 1])}
            >
              <ChevronLeft size={22} />
            </button>
            <span>
              {index + 1} / {ids.length}
            </span>
            <button
              disabled={index === ids.length - 1}
              aria-label="下一页"
              onClick={() => setSelected(ids[index + 1])}
            >
              <ChevronRight size={22} />
            </button>
            <span>按 Esc 退出</span>
          </div>
        </div>
      )}
    </div>
  );
}
