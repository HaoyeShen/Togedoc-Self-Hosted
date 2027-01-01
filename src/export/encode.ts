import * as XLSX from "xlsx";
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
      Object.entries(s.cells || {}).forEach(([k, v]) => {
        if (!/^[A-Z]+\d+$/.test(k) || v === "") return;
        const raw = String(v);
        const pos = XLSX.utils.decode_cell(k);
        maxRow = Math.max(maxRow, pos.r);
        maxCol = Math.max(maxCol, pos.c);
        ws[k] = raw.startsWith("=")
          ? { t: "n", f: raw.slice(1), v: Number(calculate(k, s.cells)) || 0 }
          : raw.trim() !== "" && Number.isFinite(Number(raw))
            ? { t: "n", v: Number(raw) }
            : { t: "s", v: raw };
      });
      ws["!ref"] = XLSX.utils.encode_range({
        s: { r: 0, c: 0 },
        e: { r: maxRow, c: maxCol },
      });
      ws["!cols"] = Array.from({ length: maxCol + 1 }, () => ({ wch: 20 }));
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
    return {
      bytes: new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" })),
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
      slide.background = { color: s.color.replace("#", "") };
      slide.addText(s.title, {
        objectName: "togedoc-title",
        x: 0.8,
        y: s.layout === "statement" ? 2 : 1.5,
        w: s.image ? 7 : 11.5,
        h: 2.5,
        fontSize: s.layout === "content" ? 32 : 42,
        bold: true,
        fontFace: "Microsoft YaHei",
        color: officeColor(s.titleColor) || "456236",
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
        color: officeColor(s.bodyColor) || "526456",
        margin: 0,
        paraSpaceAfter: 10,
      });
      if (s.image?.startsWith("data:image/"))
        slide.addImage({ data: s.image, x: 8.7, y: 1.5, w: 3.8, h: 4.2 });
      slide.addText(
        `${String(i + 1).padStart(2, "0")} / ${String(content.slides.length).padStart(2, "0")}`,
        {
          objectName: "togedoc-footer",
          x: 11.6,
          y: 7,
          w: 1,
          h: 0.2,
          fontSize: 9,
          color: "526456",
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
