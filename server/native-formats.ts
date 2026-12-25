import mammoth from "mammoth";
import XLSX from "xlsx";
import JSZip from "jszip";
import { XMLParser } from "fast-xml-parser";
import { generateJSON } from "@tiptap/html/server";
import { Color, FontSize, TextStyle } from "@tiptap/extension-text-style";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import TextAlign from "@tiptap/extension-text-align";
import { TableKit } from "@tiptap/extension-table";
type FileType = "word" | "sheet" | "slide" | "mind" | "python";
import { encodeFile } from "../src/export/encode.js";
const extensions = [
  StarterKit,
  TextStyle,
  FontSize,
  Color,
  Image.configure({ allowBase64: true }),
  TextAlign.configure({ types: ["heading", "paragraph"] }),
  TableKit,
];
export async function importFile(
  buffer: Buffer,
  filename: string,
): Promise<{ type: FileType; content: any; notice?: string }> {
  const ext = filename.split(".").pop()?.toLowerCase();
  if (ext === "py") {
    const source = new TextDecoder("utf-8", { fatal: true }).decode(buffer).replace(/\r\n?/g, "\n");
    if (source.includes("\0")) throw Error("无效的 Python 文本");
    return { type: "python", content: { source } };
  }
  if (ext === "docx") {
    const result = await mammoth.convertToHtml({ buffer });
    return {
      type: "word",
      content: generateJSON(result.value, extensions),
      notice:
        "已导入文档文字、基础排版、表格和图片。复杂版式可能与原文件不同。",
    };
  }
  if (ext === "txt" || ext === "md")
    return {
      type: "word",
      content: {
        type: "doc",
        content: buffer
          .toString("utf8")
          .split("\n")
          .map((text) => ({
            type: "paragraph",
            ...(text ? { content: [{ type: "text", text }] } : {}),
          })),
      },
    };
  if (["xlsx", "xls", "csv"].includes(ext || "")) {
    const book = XLSX.read(buffer, { type: "buffer", cellStyles: true });
    if (!book.SheetNames.length || book.SheetNames.length > 30)
      throw Error("工作簿需要 1–30 张工作表");
    const sheets = book.SheetNames.map((name) => {
      const ws = book.Sheets[name],
        cells: Record<string, string> = {};
      const range = XLSX.utils.decode_range(ws["!ref"] || "A1");
      if (range.e.r >= 1000 || range.e.c >= 100)
        throw Error(
          "当前版本支持每张工作表最多 1000 行、100 列，请缩小表格后导入。",
        );
      Object.keys(ws)
        .filter((k) => !k.startsWith("!"))
        .forEach((k) => {
          cells[k] = ws[k].f ? "=" + ws[k].f : String(ws[k].v ?? "");
        });
      return {
        name,
        cells,
        rows: Math.min(1000, Math.max(40, range.e.r + 5)),
        columns: Math.min(100, Math.max(12, range.e.c + 2)),
        styles: {},
      };
    });
    return {
      type: "sheet",
      content: { ...sheets[0], extraSheets: sheets.slice(1) },
      notice: "已导入所有工作表的数据与公式。宏、图表和复杂格式暂不支持。",
    };
  }
  if (ext === "pptx") {
    const zip = await JSZip.loadAsync(buffer);
    const paths = Object.keys(zip.files)
      .filter((x) => /^ppt\/slides\/slide\d+\.xml$/.test(x))
      .sort(
        (a, b) =>
          Number(a.match(/slide(\d+)/)?.[1]) -
          Number(b.match(/slide(\d+)/)?.[1]),
      );
    if (!paths.length) throw Error("演示文稿没有可导入的页面。");
    if (paths.length > 200) throw Error("当前版本支持最多 200 页幻灯片。");
    const parser = new XMLParser({
      ignoreAttributes: false,
      parseTagValue: false,
      processEntities: false,
    });
    const texts = (obj: any): string[] => {
      if (!obj || typeof obj !== "object") return [];
      return Object.entries(obj).flatMap(([k, v]) =>
        k === "a:t"
          ? [String(typeof v === "object" ? ((v as any)["#text"] ?? "") : v)]
          : Array.isArray(v)
            ? v.flatMap(texts)
            : texts(v),
      );
    };
    const slides = await Promise.all(
      paths.map(async (path, i) => {
        const obj = parser.parse(await zip.file(path)!.async("string"));
        const tree = obj["p:sld"]?.["p:cSld"]?.["p:spTree"];
        const shapes = [tree?.["p:sp"]].flat().filter(Boolean);
        const blocks = shapes
          .filter(
            (x) =>
              !["togedoc-brand", "togedoc-footer"].includes(
                x?.["p:nvSpPr"]?.["p:cNvPr"]?.["@_name"],
              ),
          )
          .map((x) => texts(x).join("\n"))
          .filter(Boolean);
        const color =
          obj["p:sld"]?.["p:cSld"]?.["p:bg"]?.["p:bgPr"]?.["a:solidFill"]?.[
            "a:srgbClr"
          ]?.["@_val"];
        return {
          id: crypto.randomUUID(),
          title: blocks[0] || `第 ${i + 1} 页`,
          subtitle: blocks.slice(1).join("\n\n"),
          color: color ? "#" + color : "#e8eee4",
          layout: i === 0 ? "cover" : "content",
        };
      }),
    );
    return {
      type: "slide",
      content: { slides },
      notice:
        "已提取每页文本并转换为可编辑页面。原文件中的图片、动画和复杂布局暂不保留。",
    };
  }
  if (ext === "json") {
    const value = JSON.parse(buffer.toString("utf8"));
    const content = value.content || value;
    if (
      !Array.isArray(content.nodes) ||
      !content.nodes.length ||
      content.nodes.length > 500
    )
      throw Error(
        "请选择有效的 Togedoc 思维导图 JSON 文件（最多 500 个节点）。",
      );
    const ids = new Set(content.nodes.map((n: any) => n.id));
    for (const n of content.nodes)
      if (
        typeof n.id !== "string" ||
        typeof n.label !== "string" ||
        !Number.isFinite(n.x) ||
        !Number.isFinite(n.y) ||
        !/^#[0-9a-f]{6}$/i.test(n.color) ||
        (n.parent !== null && !ids.has(n.parent))
      )
        throw Error("思维导图节点格式无效。");
    for (const n of content.nodes) {
      const seen = new Set();
      let current = n;
      while (current) {
        if (seen.has(current.id)) throw Error("思维导图不能包含循环引用。");
        seen.add(current.id);
        current = content.nodes.find((p: any) => p.id === current.parent);
      }
    }
    if (
      ids.size !== content.nodes.length ||
      content.nodes.filter((n: any) => n.parent === null).length !== 1
    )
      throw Error("思维导图需要一个中心主题和唯一的节点编号。");
    return { type: "mind", content };
  }
  throw Error(
    "支持导入 .docx、.pptx、.xlsx、.xls、.csv、.txt、.py 和思维导图 .json 文件。",
  );
}
export async function exportFile(file:any) {
  const {bytes,mime,ext}=await encodeFile(file);
  return {buffer:Buffer.from(bytes),mime,ext};
}
