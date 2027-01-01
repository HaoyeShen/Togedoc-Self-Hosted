import EditorToolbar from "../components/EditorToolbar";
import {useEditorMenu} from "../components/ContextMenu";
import { type CSSProperties, useEffect, useState, useRef } from "react";
import * as Y from "yjs";
import { uuidv4 } from "lib0/random";
import FontColor from "../components/FontColor";
import { copy } from "../api";
import {
  Plus,
  BetweenHorizontalStart,
  BetweenVerticalStart,
  Sigma,
  Table2,
  ArrowDownAZ,
  ArrowDownZA,
  Bold,
  Italic,
  Filter,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Trash2,
} from "lucide-react";
import { sheetMaps, writeSheet } from "../sheet-model";
import { calculate, colName, colIndex } from "../formula";

const sortText = new Intl.Collator("zh-CN", { numeric: true });

export default function SheetEditor({
  doc,
  editable,
}: {
  doc: Y.Doc;
  editable: boolean;
}) {
  const [activeSheet, setActiveSheet] = useState("main");
  const order = doc.getArray<string>("sheet-order");
  const sheetIds = ["main", ...new Set(order.toArray())];
  const sheetId = sheetIds.includes(activeSheet) ? activeSheet : "main";
  const { cells, meta, styles } = sheetMaps(doc, sheetId);
  const [tick, setTick] = useState(0),
    [selected, setSelected] = useState("A1"),
    [editing, setEditing] = useState<string | null>(null),
    [draft, setDraft] = useState(""),
    [formula, setFormula] = useState("");
  const [rename, setRename] = useState(false),
    [sheetName, setSheetName] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterColumn, setFilterColumn] = useState("A");
  const [filterText, setFilterText] = useState("");
  const formulaInput = useRef<HTMLInputElement>(null);
  const formulaChanged = useRef(false);
  const selectedValue = cells.get(selected) || "";
  const grid = useRef<HTMLTableElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const data = cells.toJSON();
  const rows = meta.get("rows") || 40,
    cols = meta.get("columns") || 12;
  const frozenRows = Number(meta.get("freezeRows") || 0);
  const frozenCols = Number(meta.get("freezeCols") || 0);
  useEffect(() => {
    const table = grid.current;
    const head = table?.tHead?.rows[0];
    if (!table || !head || !head.cells[1]) return;
    const measure = () => {
      table.style.setProperty("--row-label-width", head.cells[0].getBoundingClientRect().width + "px");
      table.style.setProperty("--grid-col-width", head.cells[1].getBoundingClientRect().width + "px");
      table.style.setProperty("--grid-head-height", head.getBoundingClientRect().height + "px");
    };
    const observer = new ResizeObserver(measure);
    observer.observe(head.cells[0]); observer.observe(head.cells[1]); observer.observe(head);
    measure();
    return () => observer.disconnect();
  }, [sheetId, cols]);
  const query = filterOpen ? filterText.trim().toLocaleLowerCase() : "";
  const evalCache = new Map<string, string | number>();
  const evalCell = (id: string) => calculate(id, data, undefined, evalCache);
  const visibleRows = Array.from({ length: rows }, (_, index) => index + 1).filter(row =>
    row === 1 || !query || String(evalCell(filterColumn + row)).toLocaleLowerCase().includes(query)
  );
  function adjacentRow(row: number, delta: number) {
    const index = Math.max(0, visibleRows.indexOf(row));
    return visibleRows[Math.max(0, Math.min(visibleRows.length - 1, index + delta))];
  }
  useEffect(() => {
    const cb = () => setTick((t) => t + 1);
    doc.on("update", cb);
    return () => doc.off("update", cb);
  }, [doc]);
  useEffect(() => {
    if (!formulaChanged.current) setFormula(selectedValue);
  }, [selected, selectedValue, sheetId]);
  useEffect(() => {
    input.current?.focus();
  }, [editing]);
  function changeSheet(id: string) {
    commit();
    setSelected("A1");
    setActiveSheet(id);
    setFilterOpen(false);
    setFilterText("");
    setFilterColumn("A");
    setRename(false);
  }
  function addSheet() {
    if (!editable || sheetIds.length >= 30) return;
    const id = uuidv4();
    let number = sheetIds.length + 1;
    while (
      sheetIds.some(
        (s) => sheetMaps(doc, s).meta.get("name") === `工作表 ${number}`,
      )
    )
      number++;
    doc.transact(() => {
      writeSheet(doc, id, { name: `工作表 ${number}`, cells: {} });
      order.push([id]);
    });
    changeSheet(id);
  }
  function removeSheet() {
    if (!editable || sheetId === "main") return;
    setEditing(null);
    doc.transact(() => {
      for (let i = order.length - 1; i >= 0; i--)
        if (order.get(i) === sheetId) order.delete(i, 1);
    });
    changeSheet("main");
  }
  function style(patch: any) {
    if (editable)
      styles.set(selected, { ...(styles.get(selected) || {}), ...patch });
  }
  function commit() {
    if (editing && editable) {
      cells.set(editing, draft);
      setEditing(null);
    }
  }
  function step(key: string, row: number, col: number) {
    commit();
    const next =
      colName(Math.max(0, Math.min(cols - 1, col + (key === "Tab" ? 1 : 0)))) +
      adjacentRow(row, key === "Enter" ? 1 : 0);
    setSelected(next);
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-cell="${next}"]`)?.focus(),
    );
  }
  function paste(e: React.ClipboardEvent) {
    if (!editable || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const text = e.clipboardData.getData("text");
    if (!text.includes("\t") && !text.includes("\n")) return;
    e.preventDefault();
    const parts = selected.match(/([A-Z]+)(\d+)/)!;
    const startR = Number(parts[2]),
      startC = colIndex(parts[1]),
      startVisible = visibleRows.indexOf(startR);
    doc.transact(() => {
      let lastRow = rows, lastColumn = cols;
      text
        .replace(/\r/g, "")
        .replace(/\n$/, "")
        .split("\n")
        .slice(0, 1000)
        .forEach((line, r) =>
          line
            .split("\t")
            .slice(0, 100)
            .forEach((v, c) => {
              const targetRow = query ? visibleRows[startVisible + r] : startR + r;
              if (targetRow && targetRow <= 1000 && startC + c < 100) {
                cells.set(colName(startC + c) + targetRow, v);
                lastRow = Math.max(lastRow, targetRow);
                lastColumn = Math.max(lastColumn, startC + c + 1);
              }
            }),
        );
      if (lastRow > rows) meta.set("rows", lastRow);
      if (lastColumn > cols) meta.set("columns", lastColumn);
    });
    setEditing(null);
  }
  function sort(desc = false) {
    const col = selected.match(/[A-Z]+/)![0];
    const columns = Array.from({ length: cols }, (_, i) => colName(i));
    const indices = Array.from({ length: rows - 1 }, (_, i) => i + 2).filter(
      (r) => columns.some((column) => Boolean(data[column + r])),
    );
    const direction = desc ? -1 : 1;
    const sorted = indices
      .map((row) => ({ row, value: String(evalCell(col + row)) }))
      .sort((a, b) => direction * sortText.compare(a.value, b.value));
    const beforeStyles = styles.toJSON();
    doc.transact(() =>
      indices.forEach((r, i) => {
        for (const column of columns) {
          const key = column + r,
            source = column + sorted[i].row;
          cells.set(key, data[source] || "");
          if (beforeStyles[source]) styles.set(key, beforeStyles[source]);
          else styles.delete(key);
        }
      }),
    );
  }
  const [showFormulas,setShowFormulas]=useState(false);
  function duplicateSheet(){
    if(!editable || sheetIds.length>=30)return;
    commit();
    const id=uuidv4(),base=String(meta.get("name")||"工作表");
    const names=new Set(sheetIds.map(key=>sheetMaps(doc,key).meta.get("name")));
    let name=base+" 副本",i=2;while(names.has(name))name=base+" 副本 "+i++;
    doc.transact(()=>{writeSheet(doc,id,{...meta.toJSON(),name,cells:cells.toJSON(),styles:styles.toJSON()});order.push([id]);});
    changeSheet(id);
  }
  const context=useEditorMenu(p=>{
    const cell=p.anchor.closest<HTMLElement>("[data-cell]")?.dataset.cell||selected;
    return [{label:"编辑单元格 "+cell,disabled:!editable,run:()=>{setSelected(cell);setEditing(cell);setDraft(cells.get(cell)||"");}},
      {label:"清除单元格内容",disabled:!editable,run:()=>{setEditing(null);cells.delete(cell);}},
      {label:"清除单元格格式",disabled:!editable,run:()=>styles.delete(cell)},
      {label:showFormulas?"显示计算结果":"显示公式",run:()=>setShowFormulas(!showFormulas)},
      {label:"复制工作表",disabled:!editable||sheetIds.length>=30,run:duplicateSheet}];
  },p=>{const cell=p.anchor.closest<HTMLElement>("[data-cell]")?.dataset.cell;if(cell)setSelected(cell);});
  return (
    <div className="sheet-editor" onPaste={paste} {...context.handlers}>{context.menu}
      <EditorToolbar>
        <span className="toolbar-label">
          <Table2 size={16} />
          工作表
        </span>
        <i />
        <button
          disabled={!editable || rows >= 1000}
          onClick={() => meta.set("rows", Math.min(rows + 10, 1000))}
        >
          <BetweenHorizontalStart size={16} />
          添加 10 行
        </button>
        <button
          disabled={!editable || cols >= 100}
          onClick={() => meta.set("columns", cols + 1)}
        >
          <BetweenVerticalStart size={16} />
          添加列
        </button>
        <i />
        <button
          disabled={!editable}
          onClick={() => sort()}
          title="按选中列升序排列，首行为表头"
        >
          <ArrowDownAZ size={18} />
          升序
        </button>
        <button
          disabled={!editable}
          onClick={() => sort(true)}
          title="按选中列降序排列，首行为表头"
        >
          <ArrowDownZA size={18} />
        </button>
        <i />
        <button
          disabled={!editable}
          aria-label="单元格加粗"
          className={styles.get(selected)?.bold ? "active" : ""}
          onClick={() => style({ bold: !styles.get(selected)?.bold })}
        >
          <Bold size={16} />
        </button>
        <button disabled={!editable} aria-label="单元格斜体" aria-pressed={!!styles.get(selected)?.italic}
          onClick={() => style({ italic: !styles.get(selected)?.italic })}><Italic size={16} /></button>
        <FontColor value={styles.get(selected)?.color} fallback="#0f172a" disabled={!editable}
          onChange={(color) => style({ color: color || "" })} />
        <label className="cell-color" title="填充颜色">
          填充
          <input
            disabled={!editable}
            type="color"
            aria-label="填充颜色"
            value={styles.get(selected)?.background || "#ffffff"}
            onChange={(e) => style({ background: e.target.value })}
          />
        </label>
        {(
          [
            ["left", AlignLeft],
            ["center", AlignCenter],
            ["right", AlignRight],
          ] as const
        ).map(([align, Icon]) => (
          <button
            key={align}
            title={"对齐：" + align}
            disabled={!editable}
            onClick={() => style({ align })}
          >
            <Icon size={16} />
          </button>
        ))}
        <button aria-pressed={showFormulas} onClick={()=>setShowFormulas(v=>!v)}>显示公式</button><button disabled={!editable||sheetIds.length>=30} onClick={duplicateSheet}>复制工作表</button>
        <button aria-expanded={filterOpen} onClick={() => {
          commit();
          if (!filterOpen) setFilterColumn(selected.match(/^[A-Z]+/)![0]);
          setFilterOpen(!filterOpen);
        }}><Filter size={15} />筛选</button>
        {([["freezeRows","冻结首行"],["freezeCols","冻结首列"]] as const).map(([key,label]) =>
          <button key={key} disabled={!editable} aria-pressed={!!meta.get(key)} onClick={() => meta.set(key, meta.get(key) ? 0 : 1)}>{label}</button>)}
        <span className="toolbar-hint">
          支持 SUM / AVERAGE / MIN / MAX / COUNT / ROUND
        </span>
      </EditorToolbar>
      {filterOpen && <div className="office-view-bar sheet-filter">
        <label>筛选列 <select aria-label="筛选列" value={filterColumn} onChange={e => { setFilterColumn(e.target.value); setSelected(e.target.value + "1"); }}>
          {Array.from({length: cols}, (_, c) => <option key={c} value={colName(c)}>{colName(c)}{data[colName(c) + "1"] ? " · " + data[colName(c) + "1"] : ""}</option>)}
        </select></label>
        <input aria-label="筛选关键词" placeholder="包含文字或数值" value={filterText} onChange={e => { setFilterText(e.target.value); setSelected(filterColumn + "1"); }} />
        <span role="status">{query ? "匹配 " + (visibleRows.length - 1) + " 行 · 仅自己可见" : "仅筛选自己的视图"}</span>
        <button onClick={() => { setFilterText(""); setFilterOpen(false); }}>清除并关闭</button>
      </div>}
      <div className="formula-bar">
        <span>{selected}</span>
        <b>ƒx</b>
        <input
          ref={formulaInput} aria-label="公式栏" enterKeyHint="done"
          value={formula}
          readOnly={!editable}
          onChange={e => { formulaChanged.current = true; setFormula(e.target.value); }}
          onBlur={() => {
            if (editable && formulaChanged.current && formula !== (cells.get(selected) || "")) cells.set(selected, formula);
            formulaChanged.current = false;
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && editable) {
              e.currentTarget.blur();
            }
          }}
        />
        {editable && <button type="button" className="formula-touch-edit" aria-label={"编辑单元格 " + selected}
          onClick={() => formulaInput.current?.focus()}>编辑</button>}
        {editable && <button type="button" className="formula-touch-done" aria-label="完成单元格输入"
          onMouseDown={e => e.preventDefault()} onClick={() => formulaInput.current?.blur()}>完成</button>}
      </div>
      <div className="sheet-scroll">
        <table ref={grid} className="spreadsheet">
          <thead>
            <tr>
              <th className="corner" />
              {Array.from({ length: cols }, (_, c) => (
                <th
                  key={c}
                  data-frozen-col={c < frozenCols || undefined}
                  style={{ "--col-index": c } as CSSProperties}
                  className={
                    selected === colName(c) + selected.match(/\d+$/)?.[0] ? "selected-head" : ""
                  }
                >
                  {colName(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((r, visibleIndex) => {
              return (
                <tr key={r} data-frozen-row={r <= frozenRows || undefined}
                  style={{ "--row-index": visibleIndex } as CSSProperties}>
                  <th>{r}</th>
                  {Array.from({ length: cols }, (_, c) => {
                    const id = colName(c) + r;
                    const value = showFormulas && data[id]?.startsWith("=") ? data[id] : evalCell(id);
                    return (
                      <td
                        key={id}
                        data-cell={id}
                        data-frozen-col={c < frozenCols || undefined}
                        style={{
                          "--col-index": c,
                          fontWeight: styles.get(id)?.bold ? 700 : undefined,
                          fontStyle: styles.get(id)?.italic ? "italic" : undefined,
                          color: styles.get(id)?.color,
                          background: styles.get(id)?.background,
                          textAlign: styles.get(id)?.align,
                        } as CSSProperties}
                        tabIndex={0}
                        className={`${selected === id ? "selected" : ""} ${r === 1 ? "table-heading" : ""} ${String(value).startsWith("#") ? "cell-error" : ""}`}
                        onFocus={() => setSelected(id)}
                        onClick={() => {
                          if (editing !== id) commit();
                          setSelected(id);
                        }}
                        onDoubleClick={() => {
                          if (editable) {
                            setEditing(id);
                            setDraft(data[id] || "");
                          }
                        }}
                        onKeyDown={(e) => {
                          if (editing === id) return;
                          if (
                            [
                              "ArrowDown",
                              "ArrowUp",
                              "ArrowLeft",
                              "ArrowRight",
                              "Enter",
                              "Tab",
                            ].includes(e.key)
                          ) {
                            e.preventDefault();
                            const nr = adjacentRow(r, e.key === "ArrowUp" ? -1 : (e.key === "ArrowDown" || e.key === "Enter" ? 1 : 0));
                            const nc = Math.max(
                              0,
                              Math.min(
                                cols - 1,
                                c +
                                  (e.key === "ArrowRight" || e.key === "Tab"
                                    ? 1
                                    : e.key === "ArrowLeft"
                                      ? -1
                                      : 0),
                              ),
                            );
                            setSelected(colName(nc) + nr);
                            document
                              .querySelector<HTMLElement>(
                                `[data-cell="${colName(nc) + nr}"]`,
                              )
                              ?.focus();
                          } else if (
                            editable &&
                            (e.key === "Backspace" || e.key === "Delete")
                          )
                            cells.delete(id);
                          else if (
                            editable &&
                            e.key.length === 1 &&
                            !e.metaKey &&
                            !e.ctrlKey
                          ) {
                            e.preventDefault();
                            setEditing(id);
                            setDraft(e.key);
                          } else if (
                            (e.metaKey || e.ctrlKey) &&
                            e.key === "c"
                          ) {
                            e.preventDefault();
                            void copy(String(value));
                          }
                        }}
                      >
                        {editing === id ? (
                          <input
                            aria-label={`编辑 ${id}`}
                            ref={input}
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            onBlur={commit}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === "Tab") {
                                e.preventDefault();
                                e.stopPropagation();
                                step(e.key, r, c);
                              }
                              if (e.key === "Escape") setEditing(null);
                            }}
                          />
                        ) : (
                          <span>{value}</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="sheet-footer">
        <div className="sheet-tabs">
          {sheetIds.map((id, i) => (
            <button
              key={id}
              className={`sheet-tab ${sheetId === id ? "active" : ""}`}
              onClick={() => changeSheet(id)}
              onDoubleClick={() => {
                if (editable) {
                  setSheetName(
                    sheetMaps(doc, id).meta.get("name") || `工作表 ${i + 1}`,
                  );
                  setRename(true);
                }
              }}
            >
              <Table2 size={14} />
              {sheetMaps(doc, id).meta.get("name") || `工作表 ${i + 1}`}
            </button>
          ))}
        </div>
        <button
          className="icon-button"
          title="新增工作表"
          disabled={!editable || sheetIds.length >= 30}
          onClick={addSheet}
        >
          <Plus size={16} />
        </button>
        <button
          className="icon-button"
          title="删除当前工作表"
          disabled={!editable || sheetId === "main"}
          onClick={removeSheet}
        >
          <Trash2 size={14} />
        </button>
        {rename && (
          <form
            className="sheet-rename"
            onSubmit={(e) => {
              e.preventDefault();
              const value = sheetName.trim();
              if (
                !value ||
                /[\\/?*\[\]:]/.test(value) ||
                sheetIds.some(
                  (id) =>
                    id !== sheetId &&
                    sheetMaps(doc, id).meta.get("name") === value,
                )
              )
                return;
              meta.set("name", value);
              setRename(false);
            }}
          >
            <input
              aria-label="工作表名称"
              maxLength={31}
              autoFocus
              value={sheetName}
              onChange={(e) => setSheetName(e.target.value)}
            />
            <button type="submit">确定</button>
            <button type="button" onClick={() => setRename(false)}>
              取消
            </button>
          </form>
        )}
        <span>
          {rows} 行 × {cols} 列
        </span>
        <span className="sheet-stats">
          <Sigma size={14} />
          {Object.values(data).filter((v) => v !== "").length} 个非空单元格
        </span>
      </div>
    </div>
  );
}
