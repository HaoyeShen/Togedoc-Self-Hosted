import * as XLSX from "xlsx";
import JSZip from "jszip";
import { writeCellStyles, prepareSheetView, needsSheetStyles } from "../desktop-office/sheet-styles.mjs";
import { calculate } from "../formula.js";
import pptxgen from "pptxgenjs";
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  WidthType,
  ImageRun,
  ExternalHyperlink,
  ShadingType,
} from "docx";
function officeColor(value: unknown): string | undefined {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.slice(1) : undefined;
}
function inline(nodes: any[] = []): any[] {
  return nodes.flatMap((n) => {
    if (n.type === "hardBreak") return [new TextRun({ break: 1 })];
    if (n.type === "mathInline") return [new TextRun({ text: String(n.attrs?.latex || ""), font: "Cambria Math" })];
    if (n.type === "footnote" || n.type === "endnote") {
      const note = String(n.attrs?.text || "").trim();
      return note ? [new TextRun({ text: `[${note}]`, superScript: true })] : [];
    }
    if (n.type === "text") {
      const marks = n.marks || [];
      const has = (t: string) => marks.some((m: any) => m.type === t);
      const textStyle = marks.find((m: any) => m.type === "textStyle")?.attrs || {};
      const runBg = officeColor(textStyle.backgroundColor);
      const run = new TextRun({
        text: n.text || "",
        bold: has("bold"),
        italics: has("italic"),
        superScript: has("superscript"),
        subScript: has("subscript"),
        color: officeColor(textStyle.color),
        shading: runBg ? { type: ShadingType.CLEAR, fill: runBg, color: "auto" } : undefined,
        strike: has("strike"),
        underline: has("underline") ? {} : undefined,
        font: typeof textStyle.fontFamily === "string" && textStyle.fontFamily.trim()
          ? textStyle.fontFamily.trim().split(",")[0].replace(/["']/g, "")
          : "Microsoft YaHei",
        size: /^\d+(?:\.\d+)?pt$/.test(textStyle.fontSize) ? Math.round(2 * parseFloat(textStyle.fontSize)) : 22,
      });
      const link = marks.find((m: any) => m.type === "link");
      const href = typeof link?.attrs?.href === "string" && /^(https?:\/\/|mailto:)/i.test(link.attrs.href.trim()) ? link.attrs.href.trim() : "";
      return [
        href
          ? new ExternalHyperlink({ children: [run], link: href })
          : run,
      ];
    }
    return inline(n.content);
  });
}
function blocks(nodes: any[] = []): any[] {
  return nodes.flatMap((n) => {
    if (n.type === "table")
      return [
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: (n.content || []).map(
            (r: any) =>
              new TableRow({
                children: (r.content || []).map((c: any) => {
                  const cellBg = officeColor(c.attrs?.backgroundColor);
                  return new TableCell({
                    children: blocks(c.content),
                    columnSpan: c.attrs?.colspan || 1,
                    rowSpan: c.attrs?.rowspan || 1,
                    shading: cellBg
                      ? { type: ShadingType.CLEAR, fill: cellBg, color: "auto" }
                      : undefined,
                  });
                }),
              }),
          ),
        }),
      ];
    if (n.type === "bulletList" || n.type === "orderedList")
      return (n.content || []).flatMap((li: any, i: number) =>
        (li.content || []).map(
          (p: any) =>
            new Paragraph({
              children: [
                ...(n.type === "orderedList"
                  ? [new TextRun(`${i + 1}. `)]
                  : []),
                ...inline(p.content),
              ],
              ...(n.type === "bulletList" ? { bullet: { level: 0 } } : {}),
              spacing: { after: 120 },
            }),
        ),
      );
    if (n.type === "image") {
      const match = /^data:image\/(png|jpe?g|gif);base64,(.+)$/.exec(
        n.attrs?.src || "",
      );
      if (!match) return [new Paragraph("[图片]")];
      return [
        new Paragraph({
          children: [
            new ImageRun({
              data: Uint8Array.from(atob(match[2]),c=>c.charCodeAt(0)),
              type: (match[1] === "jpg" ? "jpeg" : match[1]) as any,
              transformation: { width: 440, height: 280 },
            }),
          ],
        }),
      ];
    }
    if (n.type === "taskList")
      return (n.content || []).flatMap((item: any) =>
        (item.content || []).map(
          (p: any, idx: number) =>
            new Paragraph({
              children: [
                ...(idx === 0 ? [new TextRun(item.attrs?.checked ? "☑ " : "☐ ")] : []),
                ...inline(p.content),
              ],
              spacing: { after: 120 },
            }),
        ),
      );
    if (n.type === "blockquote" || n.type === "callout") return blocks(n.content);
    if (n.type === "codeBlock")
      return [
        new Paragraph({
          children: [
            new TextRun({
              text: (n.content || []).map((c: any) => c.text || "").join(""),
              font: "Consolas",
            }),
          ],
          spacing: { after: 160 },
        }),
      ];
    if (n.type === "mathBlock")
      return [
        new Paragraph({
          children: [new TextRun({ text: String(n.attrs?.latex || ""), font: "Cambria Math" })],
          alignment: "center",
          spacing: { after: 180 },
        }),
      ];
    if (n.type === "pageBreak") return [new Paragraph({ pageBreakBefore: true })];
    if (n.type === "horizontalRule")
      return [new Paragraph("─────────────────────────────────")];
    return [
      new Paragraph({
        children: inline(n.content),
        heading:
          n.type === "heading"
            ? [
                HeadingLevel.HEADING_1,
                HeadingLevel.HEADING_2,
                HeadingLevel.HEADING_3,
              ][Math.min(3, n.attrs?.level || 1) - 1]
            : undefined,
        alignment: n.attrs?.textAlign || "left",
        spacing: { after: 180, line: 340 },
      }),
    ];
  });
}
export async function encodeFile(
  file: any,
): Promise<{ bytes: Uint8Array; mime: string; ext: string }> {
  const content = file.content;
  if (file.type === "python") return { bytes: new TextEncoder().encode(content.source), mime: "text/plain", ext: "py" };
  if (file.type === "word") {
    const doc = new Document({
      creator: "Togedoc",
      title: file.name,
      sections: [{ properties: {}, children: blocks(content.content) }],
    });
    return {
      bytes: new Uint8Array(await Packer.toArrayBuffer(doc)),
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ext: "docx",
    };
  }
  if (file.type === "sheet") {
    const book = XLSX.utils.book_new();
    const usedNames = new Set<string>();
    [content, ...(content.extraSheets || [])].forEach((s: any, i: number) => {
      const ws: any = {};
      let maxRow = 0,
        maxCol = 0;
      const cache = new Map<string, string | number>();
      Object.entries(s.cells || {}).forEach(([k, v]) => {
        if (!/^[A-Z]+\d+$/.test(k) || v === "") return;
        const raw = String(v);
        const pos = XLSX.utils.decode_cell(k);
        maxRow = Math.max(maxRow, pos.r);
        maxCol = Math.max(maxCol, pos.c);
        if (raw.startsWith("=") && s.kinds?.[k] !== "s") {
          const value = calculate(k, s.cells, undefined, cache, s.kinds);
          const error = typeof value === "string" && /^#(?:REF!|DIV\/0!|N\/A|NAME\?|VALUE!|NUM!|CYCLE!|ERROR!|RANGE!)$/.test(value);
          ws[k] = { t: error || typeof value === "number" ? "n" : "str", f: raw.slice(1), ...(!error && { v: value }) };
        } else {
          ws[k] = s.kinds?.[k] !== "s" && raw.trim() !== "" && Number.isFinite(Number(raw))
            ? { t: "n", v: Number(raw) }
            : { t: "s", v: raw };
        }
        if (ws[k].t === "n" && typeof s.numberFormats?.[k] === "string") ws[k].z = s.numberFormats[k];
      });
      ws["!ref"] = XLSX.utils.encode_range({
        s: { r: 0, c: 0 },
        e: { r: maxRow, c: maxCol },
      });
      ws["!cols"] = Array.from({ length: maxCol + 1 }, () => ({ wch: 20 }));
      prepareSheetView(ws, s);
      const base =
        String(s.name || `工作表 ${i + 1}`)
          .replace(/[\\/?*\[\]:]/g, "")
          .slice(0, 31) || `工作表 ${i + 1}`;
      let name = base,
        n = 2;
      while (usedNames.has(name.toLowerCase())) {
        const suffix = ` (${n++})`;
        name = base.slice(0, 31 - suffix.length) + suffix;
      }
      usedNames.add(name.toLowerCase());
      XLSX.utils.book_append_sheet(book, ws, name);
    });
    const sheets = [content, ...(content.extraSheets || [])];
    let bytes = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
    if (sheets.some(needsSheetStyles)) {
      const zip = await JSZip.loadAsync(bytes);
      await writeCellStyles(zip, sheets);
      bytes = new Uint8Array(await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" }));
    }
    return {
      bytes,
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ext: "xlsx",
    };
  }
  if (file.type === "slide") {
    const pptx = new pptxgen();
    pptx.layout = "LAYOUT_WIDE";
    pptx.author = "Togedoc";
    pptx.title = file.name;
    pptx.subject = "Created with Togedoc";
    pptx.theme = {
      headFontFace: "Microsoft YaHei",
      bodyFontFace: "Microsoft YaHei",
    };
    content.slides.forEach((s: any, i: number) => {
      const slide = pptx.addSlide();
      const objects = Array.isArray(s.objects) ? s.objects.slice(0,50) : [];
      const number = (value: unknown, fallback: number, min = 0) =>
        typeof value === "number" && Number.isFinite(value) ? Math.min(100,Math.max(min,value)) : fallback;
      slide.hidden = Boolean(s.hidden);
      slide.background = { color: officeColor(s.color) || "FFFFFF" };
      slide.addText(s.title, {
        objectName: "togedoc-title-" + (s.layout || "content"),
        x: 0.8,
        y: objects.length && s.layout === "content" ? .55 : s.layout === "statement" ? 2 : 1.5,
        w: s.image ? 7 : 11.5,
        h: objects.length && s.layout === "content" ? 1 : 2.5,
        fit: "shrink",
        fontSize: s.layout === "content" ? 32 : 42,
        bold: true,
        fontFace: "Microsoft YaHei",
        color: officeColor(s.titleColor) || "0F172A",
        breakLine: false,
        margin: 0,
      });
      slide.addText(s.subtitle, {
        objectName: "togedoc-body",
        x: 0.8,
        y: 4.2,
        w: s.image ? 7 : 11.5,
        h: 2,
        fontSize: 18,
        fontFace: "Microsoft YaHei",
        color: officeColor(s.bodyColor) || "475569",
        margin: 0,
        paraSpaceAfter: 10,
      });
      if (s.image?.startsWith("data:image/"))
        slide.addImage({ data: s.image, objectName: "togedoc-primary-picture",
          x: number(s.imageX,65,-100)*2/15, y: number(s.imageY,23,-100)*.075,
          w: number(s.imageWidth,30,1)*2/15, h: number(s.imageHeight,58,1)*.075 });
      // Keep the template's text, shapes and slide links editable in PowerPoint.
      const shapes = ["rect","roundRect","ellipse","triangle","diamond","rightArrow","hexagon","star5","chevron","heart"] as const;
      objects.forEach((object: any, index: number) => {
        if (!object || typeof object !== "object") return;
        const destination = object.actionSlide ? content.slides.findIndex((target: any) => target.id === object.actionSlide) : -1;
        const frame = {
          x: number(object.x,0)*2/15, y: number(object.y,0)*.075,
          w: number(object.width,25,.1)*2/15, h: number(object.height,15,.1)*.075,
          rotate: Number.isFinite(object.rotation) ? (object.rotation % 360 + 360) % 360 : 0,
          objectName: "togedoc-object-" + object.type + "-" + index,
          ...(destination >= 0 && { hyperlink: { slide: destination+1 } }),
        };
        const shape = shapes.find(type => type === object.type);
        if (shape) {
          slide.addShape(shape, { ...frame, fill:{ color:officeColor(object.fill) || "95BAFF" },
            line:{ color:officeColor(object.line) || "355FA9", width:1 } });
        } else if (object.type === "text" || object.type === "wordart") {
          const text = String(object.text ?? "");
          const value = object.listStyle === "bullet" ? text.split("\n").map(line => "• " + line).join("\n") : text;
          slide.addText(value, { ...frame, margin:0, fit:"shrink",
            fontSize: number(object.size,18,6), bold:!!object.bold, italic:!!object.italic,
            underline:object.underline ? { style:"sng" } : undefined, fontFace:object.font || "Microsoft YaHei",
            color:officeColor(object.color) || "0F172A", align:object.align || "left",
            valign:object.valign === "mid" ? "middle" : object.valign === "bottom" ? "bottom" : "top" });
        } else if (object.type === "picture" && /^data:image\/(png|jpeg|gif);base64,/.test(object.data)) {
          slide.addImage({ ...frame, data:object.data });
        }
      });
      slide.addText(
        `${String(i + 1).padStart(2, "0")} / ${String(content.slides.length).padStart(2, "0")}`,
        {
          objectName: "togedoc-footer",
          x: 11.6,
          y: 7,
          w: 1,
          h: 0.2,
          fontSize: 9,
          color: "64748B",
        },
      );
      if (s.notes) slide.addNotes(s.notes);
    });
    return {
      bytes: new Uint8Array(await pptx.write({ outputType: "arraybuffer" }) as ArrayBuffer),
      mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ext: "pptx",
    };
  }
  return {
    bytes: new TextEncoder().encode(
      JSON.stringify(
        { app: "Togedoc", version: 1, type:file.type, name: file.name, content },
        null,
        2,
      ),
    ),
    mime: "application/json",
    ext: "json",
  };
}
