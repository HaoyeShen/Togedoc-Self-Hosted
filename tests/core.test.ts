import { test } from "node:test";
import assert from "node:assert/strict";
import { calculate } from "../src/formula.js";
import { defaults, makeDoc, serialize } from "../server/models.js";
import { exportFile, importFile } from "../server/formats.js";
import * as Y from "yjs";
import JSZip from "jszip";
test("formulas: references, precedence, aggregates and errors", () => {
  const cells = {
    A1: "2",
    A2: "3",
    A3: "=A1+A2*4",
    B1: "=SUM(A1:A3)",
    B2: "=AVERAGE(A1:A2)",
    B3: "=(A1+A2)^2",
    C1: "=C2",
    C2: "=C1",
    C3: "=A1/0",
    D1: "=process.exit()",
  };
  assert.equal(calculate("A3", cells), 14);
  assert.equal(calculate("B1", cells), 19);
  assert.equal(calculate("B2", cells), 2.5);
  assert.equal(calculate("B3", cells), 25);
  assert.equal(calculate("C1", cells), "#CYCLE!");
  assert.equal(calculate("C3", cells), "#DIV/0!");
  assert.equal(calculate("D1", cells), "#ERROR!");
});
test("four document models survive CRDT serialization", () => {
  for (const type of ["word", "sheet", "slide", "mind"]) {
    const content = defaults(type, true);
    const d = makeDoc(type, content);
    const clone = new Y.Doc();
    Y.applyUpdate(clone, Y.encodeStateAsUpdate(d));
    assert.deepEqual(serialize(type, clone), content);
    d.destroy();
    clone.destroy();
  }
});
test("exported Office files have valid OOXML packages and import content", async () => {
  for (const [type, path] of [
    ["word", "word/document.xml"],
    ["sheet", "xl/workbook.xml"],
    ["slide", "ppt/presentation.xml"],
  ]) {
    const bytes = await exportFile(type, defaults(type, true));
    assert(bytes.length > 1000);
    const zip = await JSZip.loadAsync(bytes);
    assert(zip.file(path));
    const imported = await importFile(type, bytes);
    if (type === "word") assert(JSON.stringify(imported).includes("把好想法"));
    if (type === "sheet") {
      assert.equal(imported.cells.C5, "=SUM(C2:C4)");
      assert.equal(imported.cells.A1, "项目");
    }
    if (type === "slide") assert.equal(imported.slides.length, 2);
  }
});
