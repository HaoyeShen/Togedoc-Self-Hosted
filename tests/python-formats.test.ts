import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import JSZip from 'jszip';
import {defaults} from '../server/models.js';
import {importNativeFile} from '../server/formats.js';

const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const paragraph=(text:string)=>({type:'paragraph',content:[{type:'text',text,marks:[{type:'bold'},{type:'textStyle',attrs:{color:'#b23445'}}]}]});
test('Python Office conversion preserves tables, images, multiple sheets, formulas and slide notes',async()=>{
 const samples=[
 {type:'word',ext:'docx',content:{type:'doc',content:[paragraph('格式检查'),{type:'table',content:[{type:'tableRow',content:[{type:'tableCell',content:[paragraph('表格内容')]}]}]},{type:'image',attrs:{src:image}}]}},
 {type:'sheet',ext:'xlsx',content:{name:'预算',cells:{A1:'12',B1:'=SUM(A1:A2)'},styles:{A1:{color:'#25664b'}},rows:40,columns:12,extraSheets:[{id:'second',name:'明细',cells:{A1:'中文'},rows:40,columns:12}]}},
 {type:'slide',ext:'pptx',content:{slides:[{...defaults('slide').slides[0],image,titleColor:'#245aa4',bodyColor:'#936235',notes:'演讲备注'}]}}
 ];
 const code=`import sys,json,base64\nfrom python_server.formats import export_file,import_file\nresults=[]\nfor f in json.load(sys.stdin):\n data=export_file(f['type'],f['content']); kind,content=import_file(data,'sample.'+f['ext'])\n results.append({'file':base64.b64encode(data).decode(),'content':content})\njson.dump(results,sys.stdout,ensure_ascii=False)\n`;
 const result=spawnSync(process.env.PYTHON_EXECUTABLE||'python3',['-c',code],{input:JSON.stringify(samples),encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 const outputs=JSON.parse(result.stdout);
 const word=outputs[0].content;
 assert(word.content.some((n:any)=>n.type==='table'));
 assert(word.content.some((n:any)=>n.type==='image'));
 assert(word.content[0].content[0].marks.some((m:any)=>m.type==='bold'));
 assert.equal(word.content[0].content[0].marks.find((m:any)=>m.type==='textStyle').attrs.color.toLowerCase(),'#b23445');
 assert.equal(outputs[2].content.slides[0].titleColor.toLowerCase(),'#245aa4');
 assert.equal(outputs[2].content.slides[0].bodyColor.toLowerCase(),'#936235');
 const sheet=outputs[1].content;
 assert.equal(sheet.styles.A1.color.toLowerCase(),'#25664b');
 assert.equal(sheet.cells.B1,'=SUM(A1:A2)'); assert.equal(sheet.extraSheets[0].name,'明细');
 for(const [i,sample] of samples.entries()){
  const bytes=Buffer.from(outputs[i].file,'base64');
  const imported=await importNativeFile(bytes,'sample.'+sample.ext);
  assert.equal(imported.type,sample.type);
 }
 const slide=await JSZip.loadAsync(Buffer.from(outputs[2].file,'base64'));
 assert(Object.keys(slide.files).some(n=>n.startsWith('ppt/media/image')));
 assert((await slide.file('ppt/notesSlides/notesSlide1.xml')!.async('string')).includes('演讲备注'));
});
