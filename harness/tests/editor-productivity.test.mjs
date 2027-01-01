import { test } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import * as Y from 'yjs';
import { calculate } from '../office/formula.mjs';
import { parseOutline } from '../office/outline.mjs';
import { cellRange, sheetValue } from '../office/sheet-tools.mjs';
import { conditionalColors, copyCells, readClipboard, pasteCells, editAxis, fillRange, buildReport, selectionStats, translateFormula, reportSheet } from '../office/sheet-operations.mjs';
import { emptySheet, blankContent, layoutMind, mindLayouts, mindCard } from '../office/model.mjs';
import { organizeMind } from '../office/mind-tools.mjs';
import { transferMap } from '../office/mind-transfer.mjs';
import { makeTemplate, makeContents, slideOutline, templateNames } from '../office/slide-layouts.mjs';
import { arrangeObjects, translateObjects } from '../office/renderer/slide-arrange.mjs';
import { writeModel, readModel } from '../office/renderer/team-model.mjs';
import { exportFile, importFile } from '../office/formats.mjs';
import { exportXmind, importXmind } from '../office/mind-xmind.mjs';

test('formulas preserve case, coerce numbers, short-circuit and report invalid expressions', () => {
  const cells = { A1:'2', A2:'3', A3:'North', B1:'=A1+A2', C2:'=C1' };
  const calc = input => calculate('C1', {...cells,C1:'='+input});
  assert.equal(calc('IF(AND(B1>2,A1<>0),"Alpha",1/0)'), 'Alpha');
  assert.equal(calc('IFERROR(SQRT(-2),"fallback")'),'fallback');
  assert.equal(calc('IF(FALSE,C1,ROUND(-1.005,2))'),-1.01);
  assert.equal(calc('ROUND(1.25,-1)'),0);
  assert.equal(calc('CONCAT(LEFT(A3,3)," ""Case"" ",UPPER(RIGHT(A3,2)))'),'Nor "Case" TH');
  assert.equal(calc('1E-3+20%'),.201);
  assert.equal(calc('COUNTBLANK(A1:A4)'),1);
  assert.equal(calc('COUNTA(A1:A4)'),3);
  assert.equal(calc('C2'),'#CYCLE!');
  assert.equal(calc('process.exit()'),'#ERROR!');
  assert.equal(calc('SUM(A1:ZZ9999999)'),'#RANGE!');
  assert.equal(calc('SUM(A1:A3,3^2)'),14);
});

test('lookup and multi-column criteria use calculated cells, duplicates and missing keys', () => {
  const cells = { A1:'North', A2:'South', A3:'North', B1:'2', B2:'17', B3:'=B1*3' };
  const calc = input => calculate('C1',{...cells,C1:'='+input});
  assert.equal(calc('SUMIF(A1:A3,"north",B1:B3)'),8);
  assert.equal(calc('AVERAGEIF(A1:A3,"North",B1:B3)'),4);
  assert.equal(calc('COUNTIF(B1:B3,">="&B3)'),2);
  assert.equal(calc('VLOOKUP("South",A1:B3,2,FALSE)'),17);
  assert.equal(calc('XLOOKUP("N",A1:A3,B1:B3,"—")'),'—');
  assert.equal(calc('INDEX(B1:B3,MATCH("South",A1:A3,0))*2'),34);
  assert.equal(calc('SUMIF(A1:A3,"North",B1:B2)'),'#VALUE!');
});

test('mixed reference fill is atomic, respects hidden rows, validation and literal strings', () => {
  assert.equal(translateFormula('=$A1+B$2+$A$2+"A1"',3,1),'=$A4+C$2+$A$2+"A1"');
  const sheet = {...emptySheet(),cells:{A1:'keep',A2:'Y',A3:'N',A4:'Y',B2:'=A2&"B2"',B3:'a'},
    filter:{range:'A1:B4',column:0,value:'Y'}, validation:[{range:'B4:B4',options:['x']}]};
  const initial = structuredClone(sheet);
  assert.throws(()=>fillRange(sheet,cellRange('B2:B4'),'down'));
  assert.deepEqual(sheet,initial);
  sheet.validation = [];
  fillRange(sheet,cellRange('B2:B4'),'down');
  assert.equal(sheet.cells.B3,'a');
  assert.equal(sheet.cells.B4,'=A4&"B2"');
  assert.equal(sheetValue(sheet,'B4'),'YB2');
  fillRange(sheet,cellRange('C2:C4'),'series',0,.1);
  assert.equal(sheet.cells.C4,'0.1');
  assert.equal(sheet.cells.C3,undefined);
});

test('structural changes remap references, styles and validation without damaging chart sources', () => {
  const sheet = {...emptySheet(),cells:{A1:'Item',A2:'3',B2:'=$A$2',C4:'=SUM(A2:A3)'},
    styles:{A2:{bold:true}},notes:{A2:'x'},charts:[{range:'A1:B3'}],
    conditional:[{mode:'above',value:'2',range:'A2:A3',color:'#2563eb'}],validation:[{range:'B2:B4',options:['5']}]};
  const next = editAxis(sheet,'rows',1,false);
  assert.equal(next.cells.B3,'=$A$3');
  assert.equal(next.cells.C5,'=SUM(A3:A4)');
  assert.equal(next.styles.A3.bold,true);
  assert.equal(next.notes.A3,'x');
  assert.equal(next.charts[0].range,'A1:B4');
  assert.equal(next.validation[0].range,'B3:B5');
  assert.equal(conditionalColors(next,new Map()).get('A3'),'#2563eb');
  assert.throws(()=>editAxis(next,'columns',1,true));
  assert.equal(editAxis(next,'rows',1,true).cells.C4,sheet.cells.C4);
});

test('analysis creates independent reports, preserving literal values and column groups', () => {
  const sheet = {...emptySheet(),cells:{A1:'Site',B1:'Q',C1:'Sold',A2:'A',B2:'Q1',C2:'15',A3:'A',B3:'Q2',C3:'=C2*2',A4:'B',B4:'Q1',C4:'20'}};
  const area = cellRange('A1:C4');
  const before = structuredClone(sheet);
  assert.deepEqual(buildReport(sheet,area,{mode:'group',group:0,split:1,measure:2}),[['Site','Q1','Q2'],['A',15,30],['B',20,'']]);
  assert.equal(buildReport(sheet,area,{mode:'unique',header:true,group:0}).length,3);
  assert.equal(buildReport(sheet,area,{mode:'transpose'})[2][2],30);
  assert.equal(selectionStats(sheet,area).total,65);
  assert.deepEqual(sheet,before);
  const result = reportSheet('Snapshot',[['=1+1','001']],false);
  assert.equal(sheetValue(result,'A1'),'=1+1');
  assert.equal(result.kinds.B1,'s');
});

test('outlines, branch order and cloned internal links survive a collaborative reload', () => {
  const map = blankContent('mind');
  const root = map.nodes[0].id;
  const {rows} = parseOutline('计划\n  - [ ] 任务\n  - [x] 已完成\n交付',10);
  assert.ok(parseOutline('A\nB',1).error);
  const first = organizeMind(map,root,'outline',rows);
  const id = key => map.nodes.find(node=>node.label===key).id;
  map.relations=[{from:first,to:id('任务'),label:'A'}, {from:first,to:id('交付'),label:'B'}];
  const duplicate = organizeMind(map,first,'duplicate');
  assert.equal(map.relations.length,3);
  assert.equal(map.relations.at(-1).from,duplicate);
  assert.notEqual(map.relations.at(-1).to,map.relations[0].to);
  const doc = new Y.Doc();
  writeModel(doc,'mind',{nodes:[]},map);
  const before = structuredClone(map);
  organizeMind(map,duplicate,'down');
  writeModel(doc,'mind',before,map);
  const peer = new Y.Doc();
  Y.applyUpdate(peer,Y.encodeStateAsUpdate(doc));
  const saved = readModel(peer,'mind');
  assert.deepEqual(saved.nodes.filter(n=>n.parent===root).map(n=>n.id),[first,id('交付'),duplicate]);
  assert.equal(saved.nodes.filter(n=>n.task==='done').length,2);
  organizeMind(saved,duplicate,'indent');
  assert.equal(saved.nodes.find(n=>n.id===duplicate).parent,id('交付'));
  organizeMind(saved,duplicate,'promote');
  assert.equal(saved.nodes.find(n=>n.id===duplicate).parent,root);
  const wrapper = organizeMind(saved,duplicate,'wrap');
  assert.equal(saved.nodes.find(n=>n.id===duplicate).parent,wrapper);
  peer.destroy(); doc.destroy();
});

test('map layouts avoid overlap and preserve independent task/marker state on export',async()=>{
  const content = blankContent('mind');
  const {rows} = parseOutline('One\n  A\n  B\nTwo\n  C\nThree',50);
  organizeMind(content,content.nodes[0].id,'outline',rows);
  const node = content.nodes[1];
  node.task='doing'; node.marker='star'; node.branchOrder=0;
  for (const layout of Object.keys(mindLayouts)) {
    layoutMind(content.nodes,layout);
    content.nodes.forEach((lhs,i) => content.nodes.slice(i+1).forEach(rhs=>{
      const a=mindCard(lhs),b=mindCard(rhs);
      assert(lhs.x+a.width<=rhs.x || rhs.x+b.width<=lhs.x || lhs.y+a.height<=rhs.y || rhs.y+b.height<=lhs.y,layout);
    }));
  }
  const native = await importXmind(await exportXmind('Test',content));
  assert.equal(native.content.nodes[1].task,'doing');
  assert.equal(native.content.nodes[1].marker,'star');
  const {buffer} = await exportFile({type:'mind',name:'Test',content});
  const saved = await importFile(buffer,'test.json');
  assert.equal(saved.content.nodes[1].branchOrder,0);
  assert.equal(saved.content.nodes[1].task,'doing');
});

test('distribute handles unequal widths and moves the group without changing spacing',()=>{
  const objects = [0,31,51].map((x,i)=>({x,y:i,width:10+i*2,height:15}));
  assert.ok(arrangeObjects(objects,'distribute-x'));
  assert.equal(objects[1].x-10,objects[2].x-objects[1].x-12);
  const moved = translateObjects(objects,1000,1000);
  assert.equal(moved[2].x,86);
  assert.equal(moved[1].x-moved[0].x,objects[1].x-objects[0].x);
  assert.equal(moved[2].y,85);
  arrangeObjects(objects,'width');
  assert(objects.every(item=>item.width===10));
});

test('templates contain native editable objects and links skip hidden slides',async()=>{
  const slides=Object.keys(templateNames).map(key=>makeTemplate(key,{},'en'));
  for(const slide of slides){
    assert(slide.objects.length>1);
    assert(slide.objects.every(item=>item.width>0 && item.x+item.width<=100 && item.y+item.height<=100));
  }
  slides[1].hidden=true;
  const [toc]=makeContents(slides,slides[0],'ja');
  assert.equal(toc.objects.length,10);
  assert(!toc.objects.some(item=>item.actionSlide===slides[1].id));
  const output=slideOutline('# Plan\n- First\n# Next\n  Finish',2,slides[0]);
  assert.equal(output.slides[0].subtitle,'First');
  assert.equal(output.slides[1].title,'Next');
  assert.ok(slideOutline('A\nB',1,{}).error);
  const {buffer}=await exportFile({type:'slide',name:'Plan',content:{slides:[toc,...slides]}});
  const packageFile=await JSZip.loadAsync(buffer);
  assert.match(await packageFile.file('ppt/slides/slide1.xml').async('string'),/hlinkClick/);
  const imported=await importFile(buffer,'Plan.pptx');
  assert.equal(imported.content.slides[1].objects.length,6);
  assert.equal(imported.content.slides[0].objects[0].actionSlide,imported.content.slides[1].id);
});


test('native XLSX preserves styled cells, formulas, fixed labels, five kinds of highlights and extra sheets', async () => {
  const header = {bold:true,italic:true,background:'#2563eb',color:'#ffffff',align:'center'};
  const rules = [
    ['duplicate','A2:A4',''], ['contains','A2:A3','a "b" & *'], ['blank','C2:C4',''],
    ['above','B2:B4','0.2'], ['below','B2:B3','0.1']
  ].map(([mode, range, value]) => ({mode,range,value,color:'#c4d5ff'}));
  const content = {...emptySheet(),cells:{A1:'ID',A2:'001', A3:'001',A4:'=1+1',B1:'Share',B2:'0.25',B3:'=B2*2',B4:'=B3'},
    styles:{A1:header,B3:{bold:true}},kinds:{A2:'s',A3:'s',A4:'s'}, numberFormats:{B3:'0.00%'},conditional:rules,
    freeze:{rows:1,columns:0},extraSheets:[reportSheet('Stats',[['Label','Value'],['West',9]],true)]};
  const {buffer} = await exportFile({type:'sheet',name:'Sales',content});
  const {content:restored} = await importFile(buffer,'Sales.xlsx');
  assert.deepEqual(restored.styles.A1,header);
  assert.equal(restored.styles.B3.bold,true);
  assert.equal(restored.numberFormats.B3,'0.00%');
  assert.deepEqual(restored.conditional,rules);
  assert.equal(restored.freeze.rows,1);
  assert.equal(sheetValue(restored,'B4'),.5);
  assert.equal(sheetValue(restored,'A2'),'001');
  assert.equal(sheetValue(restored,'A4'),'=1+1');
  assert.equal(restored.extraSheets[0].styles.A1.bold,true);
  assert.equal(restored.extraSheets[0].cells.B2,'9');
});

test('spreadsheet clipboard respects filtered rows and never truncates or partially applies a rejected paste', () => {
  const sheet = { ...emptySheet(), cells:{ A1:'Group', A2:'X', A3:'Y', A4:'X', B3:'unchanged' },
    filter:{range:'A1:B4',column:0,value:'X'} };
  const matrix = readClipboard('"A\tB"\t"Two\nlines"\r\n"""Hello"""\tD\r\n');
  assert.equal(matrix[0][0].value,'A\tB');
  assert.equal(matrix[0][1].value,'Two\nlines');
  assert.equal(matrix[1][0].value,'"Hello"');
  const target = pasteCells(sheet,cellRange('B2'),matrix);
  assert.deepEqual(target,cellRange('B2:C4'));
  assert.equal(sheet.cells.B3,'unchanged');
  const copy = copyCells(sheet,target,key => sheet.cells[key]);
  assert.deepEqual(readClipboard(copy.text),matrix);
  const original = structuredClone(sheet);
  assert.throws(() => pasteCells(sheet,cellRange('A1000'),matrix));
  assert.throws(() => readClipboard('"\t'));
  assert.throws(() => readClipboard(Array(102).fill('a').join('\t')));
  assert.deepEqual(sheet,original);
  sheet.validation = [{ range:'C4:C4', options:['approved'] }];
  const guarded = structuredClone(sheet);
  assert.throws(() => pasteCells(sheet,target,readClipboard('not allowed')));
  assert.deepEqual(sheet,guarded);
  pasteCells(sheet,target,readClipboard('approved'));
  assert.equal(sheet.cells.B3,'unchanged');
  assert.equal(sheet.cells.C4,'approved');
});

test('in-editor copies shift mixed references and keep formats, literal identifiers and formulas independent', () => {
  const source = { ...emptySheet(), cells:{ A1:'001', B1:'=A1+$A$1' }, kinds:{A1:'s'},
    styles:{ B1:{ bold:true } }, numberFormats:{B1:'0.00'} };
  const copy = copyCells(source,cellRange('A1:B1'),key=>sheetValue(source,key));
  assert.equal(copy.text,'001\t2');
  pasteCells(source,cellRange('C2'),copy.rows);
  assert.equal(source.cells.D2,'=C2+$A$1');
  assert.equal(source.kinds.C2,'s');
  assert.equal(source.styles.D2.bold,true);
  assert.equal(source.numberFormats.D2,'0.00');
  source.styles.D2.bold=false;
  assert.equal(source.styles.B1.bold,true);
});

test('multi-criteria formulas support wildcards, literal escapes, bounds and mismatched ranges', () => {
  const cells = { A1:'North', A2:'north-1', A3:'North*', A4:'South', B1:'2', B2:'4', B3:'6', B4:'8' };
  const calc = expr => calculate('C1',{...cells,C1:'='+expr});
  assert.equal(calc('SUMIFS(B1:B4,A1:A4,"north*",B1:B4,">2")'),10);
  assert.equal(calc('AVERAGEIFS(B1:B4,A1:A4,"north*")'),4);
  assert.equal(calc('COUNTIFS(A1:A4,"*th?",B1:B4,">0")'),1);
  assert.equal(calc('COUNTIF(A1:A4,"north~*")'),1);
  assert.equal(calc('MINIFS(B1:B4,A1:A4,"*th*")'),2);
  assert.equal(calc('MAXIFS(B1:B4,A1:A4,"<>*th")'),6);
  assert.equal(calc('COUNTIFS(A1:A4,"*",B1:B3,">0")'),'#VALUE!');
  assert.equal(calc('SUMIFS(B1:B4,A1:A3)'),'#VALUE!');
});

test('map transfers restrict scope, protect literal titles and keep private notes opt-in',async () => {
  const content = blankContent('mind');
  const root = content.nodes[0];
  const rows = parseOutline('Review\n  - [x] =2*2\n  - [ ] 001\n  - [ ] C\n  - [ ] D\n  - [ ] E\n  - [ ] F\nOther',50).rows;
  const branch = organizeMind(content,root.id,'outline',rows);
  content.nodes[2].note='Speaker note';
  const original = structuredClone(content);
  const book = transferMap(content.nodes,branch,'tasks',false,'ja');
  assert.equal(book.content.cells.A1,'トピック');
  assert.equal(book.content.cells.A2,'=2*2');
  assert.equal(book.content.cells.A3,'001');
  assert.equal(book.content.kinds.A2,'s');
  assert.equal(book.content.kinds.A3,'s');
  assert.equal(book.content.cells.B2,'Review');
  assert.equal(book.content.cells.F2,undefined);
  assert.doesNotMatch(JSON.stringify(book), /Speaker note|Other/);
  const imported = await importFile((await exportFile(book)).buffer,'Tasks.xlsx');
  assert.equal(sheetValue(imported.content,'A2'),'=2*2');
  const deck = transferMap(content.nodes,branch,'slides',true,'en');
  assert.equal(deck.content.slides.length,3);
  assert.match(deck.content.slides[1].notes,/Speaker note/);
  assert.ok(deck.content.slides[1].objects.some(item=>item.text==='Done'));
  assert.doesNotMatch(JSON.stringify(deck),/Other/);
  assert.deepEqual(content,original);
  assert.equal(transferMap(content.nodes,root.id,'topics',true,'en').content.cells.F4,'Speaker note');
});
