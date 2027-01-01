import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { encodeFile } from "../src/export/encode.js";
import { calculate } from "../src/formula.js";
import { makeContents, makeTemplate } from "../src/desktop-office/slide-layouts.mjs";

function serverRead(bytes: Uint8Array, ext: string) {
  const python = "import json,sys\nfrom python_server.formats import import_file\njson.dump(import_file(sys.stdin.buffer.read(),'editor.'+sys.argv[1])[1],sys.stdout)";
  const result = spawnSync(process.env.PYTHON_EXECUTABLE || "python3", ["-c", python, ext], { input:bytes, encoding:"utf8" });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("browser workbook export retains computed types, conditional styles and literal text in the organization reader", async () => {
  const cells = { A1:"Key", B1:"Value", A2:"001", A3:"=1+1", B2:"0.25", B3:"=B2*2", B4:'=XLOOKUP("001",A2:A3,B2:B3,0)' };
  const kinds = { A2:"s", A3:"s" };
  assert.equal(calculate("B4", cells, undefined, undefined, kinds), 0.25);
  const { bytes, ext } = await encodeFile({ type:"sheet", name:"Costs", content:{
    cells, kinds, name:"Data", styles:{ A1:{ bold:true, background:"#2563eb" }, B3:{ italic:true } },
    freezeRows:1, filter:{ range:"A1:B4", column:0 }, validation:[{ range:"A5:A6", options:["N","S"] }],
    numberFormats:{ B3:"0.00%" }, conditional:[{ range:"B2:B4", mode:"above", color:"#cadaff", value:"0.3" }],
    extraSheets:[{name:"Report", cells:{ A1:"Total", B1:"12" }}]
  } });
  const ws = XLSX.read(bytes, {type:"array", cellNF:true}).Sheets.Data;
  assert.equal(ws.B4.t, "n");
  assert.equal(ws.B4.v, 0.25);
  assert.equal(ws.B3.z, "0.00%");
  assert.equal(ws.A3.t, "s");
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
  assert.match(xml, /<autoFilter ref="A1:B4"/);
  assert.match(xml, /<dataValidation type="list"/);
  const restored = serverRead(bytes, ext);
  assert.equal(restored.freezeRows,1);
  assert.equal(restored.cells.A2, "001");
  assert.equal(restored.kinds.A3, "s");
  assert.equal(restored.styles.B3.italic, true);
  assert.equal(restored.styles.A1.background.toLowerCase(), "#2563eb");
  assert.equal(restored.conditional[0].color, "#cadaff");
  assert.equal(restored.extraSheets[0].cells.B1, "12");
});

test("PowerPoint objects and contents links survive browser export and server import", async () => {
  const template = makeTemplate("numbers", {}, "en");
  const slides = [template, { id:"last", layout:"content", title:"Review", subtitle:"Agenda" }];
  const [toc] = makeContents(slides, template, "en");
  const { bytes, ext } = await encodeFile({ type:"slide", name:"Deck", content:{slides:[toc,...slides]} });
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("ppt/slides/slide1.xml")!.async("string");
  assert.match(xml, /hlinkClick/);
  assert.match(xml, /togedoc-object-text-/);
  const [front, body, last] = serverRead(bytes, ext).slides;
  assert.equal(body.objects.length, 9);
  assert.equal(front.objects[0].actionSlide, body.id);
  assert.equal(front.objects.at(-1).actionSlide, last.id);
  assert.equal(last.title, "Review");
});
