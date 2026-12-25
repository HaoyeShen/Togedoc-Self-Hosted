import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import JSZip from "jszip";
import { defaults, makeDoc, serialize } from "../server/models.js";
import { sheetMaps } from "../src/sheet-model.js";
import { importFile, exportFile, importNativeFile } from "../server/formats.js";
import { calculate } from "../src/formula.js";

const image =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const p = (text: string) => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});
export const richWord = {
  type: "doc",
  content: [
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "本地文档", marks: [{ type: "bold" }] }],
    },
    {
      type: "table",
      content: [
        {
          type: "tableRow",
          content: [
            { type: "tableHeader", content: [p("项目")] },
            { type: "tableHeader", content: [p("负责人")] },
          ],
        },
        {
          type: "tableRow",
          content: [
            { type: "tableCell", content: [p("协作")] },
            { type: "tableCell", content: [p("团队")] },
          ],
        },
      ],
    },
    { type: "image", attrs: { src: image } },
  ],
};
export const workbook = {
  name: "预算",
  rows: 40,
  columns: 12,
  cells: { A1: "12", A2: "=ROUND($A$1/7,2)" },
  styles: { A1: { bold: true, background: "#eaf3ec" } },
  extraSheets: [
    {
      id: "notes",
      name: "明细",
      rows: 40,
      columns: 12,
      cells: { A1: "明细", B2: "20", C2: "=SUM(B2:B3)" },
      styles: { A1: { color: "#47785d" } },
    },
  ],
};

test("local Word table, formatting and image survive shared state and DOCX roundtrip", async () => {
  const doc = makeDoc("word", richWord),
    clone = new Y.Doc();
  Y.applyUpdate(clone, Y.encodeStateAsUpdate(doc));
  const content = serialize("word", clone);
  assert.equal(content.content[1].type, "table");
  assert.equal(content.content[2].attrs.src, image);
  const bytes = await exportFile("word", content),
    zip = await JSZip.loadAsync(bytes);
  assert(
    (await zip.file("word/document.xml")!.async("string")).includes("<w:tbl>"),
  );
  assert(
    Object.keys(zip.files).some(
      (x) => x.startsWith("word/media/") && !zip.files[x].dir,
    ),
  );
  const imported = await importFile("word", bytes);
  assert(imported.content.some((n: any) => n.type === "table"));
  assert(imported.content.some((n: any) => n.type === "image"));
  doc.destroy();
  clone.destroy();
});
test("local workbooks preserve all sheets and merge edits without replacing another sheet", async () => {
  const a = makeDoc("sheet", workbook),
    b = new Y.Doc();
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  sheetMaps(a, "main").cells.set("B3", "甲的修改");
  sheetMaps(b, "notes").cells.set("B3", "30");
  sheetMaps(b, "notes").styles.set("B3", { bold: true });
  const ua = Y.encodeStateAsUpdate(a),
    ub = Y.encodeStateAsUpdate(b);
  Y.applyUpdate(a, ub);
  Y.applyUpdate(b, ua);
  const data = serialize("sheet", a);
  assert.deepEqual(data, serialize("sheet", b));
  assert.equal(data.cells.B3, "甲的修改");
  assert.equal(data.extraSheets[0].cells.B3, "30");
  assert(data.extraSheets[0].styles.B3.bold);
  assert.equal(calculate("A2", data.cells), 1.71);
  const restored = await importFile("sheet", await exportFile("sheet", data));
  assert.equal(restored.name, "预算");
  assert.equal(restored.extraSheets[0].name, "明细");
  assert.equal(restored.extraSheets[0].cells.C2, "=SUM(B2:B3)");
  a.destroy();
  b.destroy();
});
test("slides keep local layout, image and notes in shared data and PPTX export", async () => {
  const content = defaults("slide");
  Object.assign(content.slides[0], {
    layout: "statement",
    image,
    notes: "不要显示在舞台上的讲解",
  });
  const doc = makeDoc("slide", content);
  assert.deepEqual(serialize("slide", doc), content);
  const zip = await JSZip.loadAsync(await exportFile("slide", content));
  assert(Object.keys(zip.files).some((x) => /ppt\/media\/image/.test(x)));
  assert(
    (
      await zip.file("ppt/notesSlides/notesSlide1.xml")!.async("string")
    ).includes("讲解"),
  );
  doc.destroy();
});
test("local mind-map JSON imports and rejects cyclic graphs", async () => {
  const content = defaults("mind", true);
  const data = await importNativeFile(
    Buffer.from(JSON.stringify({ app: "Togedoc", content })),
    "map.json",
  );
  assert.deepEqual(data.content, content);
  content.nodes[0].parent = "a";
  await assert.rejects(
    importNativeFile(Buffer.from(JSON.stringify(content)), "map.json"),
    /循环/,
  );
});
