import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as Y from "yjs";
import { defaults, makeDoc, serialize } from "../server/models.js";

test("Python and browser Yjs preserve all four document models in both directions", () => {
  const word = defaults("word", true);
  word.content.push({ type: "paragraph", content: [
    { type: "text", text: "中文😀", marks: [{ type: "bold" }] },
    { type: "text", text: "普通文本" },
    { type: "text", text: "斜体", marks: [{ type: "italic" }] },
  ] });
  word.content.push({ type: "table", content: [{ type: "tableRow", content: [
    { type: "tableCell", attrs: { colspan: 2, colwidth: [120, 140] }, content: [
      { type: "paragraph", content: [{ type: "text", text: "跨列" }] },
    ] },
  ] }] });
  word.pageSettings = { watermark: "草案" };
  word.content.push({ type: "pageBreak" }, { type: "paragraph", content: [{ type: "footnote", attrs: { id: "fn1", text: "来源" } }] });
  const sheet = { ...defaults("sheet", true), charts: [{ id: "budget", type: "column", range: "A1:B4" }], styles: { A1: { bold: true, color: "#ff0000" } },
    extraSheets: [{ id: "extra", name: "明细", cells: { A1: "独立页" }, rows: 40, columns: 12 }] };
  const fixtures = [["word", word], ["sheet", sheet], ["slide", { ...defaults("slide", true), master: { footer: "项目" } }], ["mind", { ...defaults("mind", true), theme: "paper" }], ["python", {source:"def 示例():\n    return '🌱'\n"}]];
  const inputs = fixtures.map(([type, content]) => {
    const doc = makeDoc(type, content);
    return { type, content: serialize(type, doc), state: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64") };
  });
  const code = `import sys,json,base64
from pycrdt import Doc
from python_server.models import make_doc,serialize
results=[]
for fixture in json.load(sys.stdin):
 doc=Doc(); doc.apply_update(base64.b64decode(fixture['state']))
 created=make_doc(fixture['type'],fixture['content'])
 results.append({'read':serialize(fixture['type'],doc),'state':base64.b64encode(created.get_update()).decode()})
json.dump(results,sys.stdout,ensure_ascii=False)
`;
  const result = spawnSync(process.env.PYTHON_EXECUTABLE || "python3", ["-c", code], {
    input: JSON.stringify(inputs), encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const outputs = JSON.parse(result.stdout);
  const normalize = (type: string, obj: any) => JSON.parse(JSON.stringify(type === "mind" ? { ...obj, nodes: [...obj.nodes].sort((a,b)=>a.id.localeCompare(b.id)) } : obj));
  for (const [index, input] of inputs.entries()) {
    assert.deepEqual(normalize(input.type, outputs[index].read), normalize(input.type, input.content), input.type + " JS -> Python");
    const doc = new Y.Doc();
    Y.applyUpdate(doc, new Uint8Array(Buffer.from(outputs[index].state, "base64")));
    assert.deepEqual(normalize(input.type, serialize(input.type, doc)), normalize(input.type, input.content), input.type + " Python -> JS");
  }
});
