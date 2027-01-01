import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import * as Y from 'yjs';
import { exportFile, importFile } from '../office/formats.mjs';
import { calculate } from '../office/formula.mjs';
import { blankContent } from '../office/model.mjs';
import { readModel, writeModel } from '../office/renderer/team-model.mjs';
import { readFile, readdir } from 'node:fs/promises';
import { transform } from 'esbuild';
import { handleRequest } from '../service.mjs';

// Support Node 20 as well as runtimes with built-in TypeScript support.
const markdown = await readFile(new URL('../office/renderer/studio/markdown.ts', import.meta.url), 'utf8');
const { code } = await transform(markdown, { loader: 'ts', format: 'esm' });
const { wordJsonToMarkdown } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

const text = value => ({ type:'text', text:value });
const paragraph = (...content) => ({ type:'paragraph',content });
const word = { type:'doc', content:[
  paragraph(text('Equation '),{ type:'mathInline',attrs:{latex:'\\frac{a}{b}'} }),
  { type:'mathBlock',attrs:{latex:'x^2+y^2'} },
  { type:'taskList',content:[
    { type:'taskItem',attrs:{checked:true},content:[paragraph(text('Done'))] },
    { type:'taskItem',attrs:{checked:false},content:[paragraph(text('Next'))] },
  ]},
  { type:'callout',attrs:{tone:'info'},content:[paragraph(text('Line A')),paragraph(text('Line B'))] },
] };

test('DOCX carries native formula, task states, and both paragraphs of the callout',async()=>{
  const { buffer } = await exportFile({ name:'Studio',type:'word',content:word });
  const xml = await (await JSZip.loadAsync(buffer)).file('word/document.xml').async('string');
  for (const fragment of ['<m:f>','<m:sSup>','☑','☐','Done','Next','Line A','Line B'])
    assert.ok(xml.includes(fragment),fragment);
  assert.ok(!xml.includes('<a:rPr>'));
  assert.equal((await importFile(buffer,'Studio.docx')).type,'word');
  assert.deepEqual((await importFile(buffer,'Studio.docx')).content,word);
});

test('Word authoring uses the same schema for Y.Doc and Markdown',()=>{
  const doc=new Y.Doc();
  try {
    writeModel(doc,'word',null,word,{replaceWord:true});
    const restored = readModel(doc,'word');
    const markdown = wordJsonToMarkdown(restored);
    for (const fragment of ['\\frac{a}{b}','x^2+y^2','[x] Done','[ ] Next','Line A','Line B'])
      assert.ok(markdown.includes(fragment),fragment);
  } finally { doc.destroy(); }
});

test('whiteboard strokes and Unicode labels survive JSON and Y.Doc interchange',async()=>{
  const data = { x:2.5,y:-10.25,time:100,size:4,color:'#2563eb' };
  const content={objects:[
    {...data,id:'a',kind:'pen',points:[[0,0],[3.5,-4],[80,120]]},
    {...data,id:'b',kind:'text',text:'白板\n📝'},
  ]};
  const {buffer}=await exportFile({ name:'Board',type:'board',content });
  const imported=await importFile(buffer,'Board.json');
  assert.deepEqual(imported,{ type:'board',content });
  const doc=new Y.Doc();
  try {
    writeModel(doc,'board',null,content);
    assert.deepEqual(readModel(doc,'board'),content);
  } finally { doc.destroy(); }
  await assert.rejects(()=>importFile(Buffer.from(JSON.stringify({app:'Togedoc',type:'board',
    content:{objects:[content.objects[0],content.objects[0]]}})),'invalid.json'));
});

test('PPTX preserves percentages even when contain-fit changes the native rectangle',async()=>{
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aOQAAAAASUVORK5CYII=';
  const frame={imageX:17.243773,imageY:-3.2146,imageWidth:36.26542,imageHeight:52.2123};
  for (const size of ['wide','standard','portrait']) {
    const content={ ...blankContent('slide'),size };
    Object.assign(content.slides[0],frame,{image});
    const {buffer}=await exportFile({name:'Image test',type:'slide',content});
    const zip=await JSZip.loadAsync(buffer);
    const xml=await zip.file('ppt/slides/slide1.xml').async('string');
    const bounds=xml.match(/<p:pic>[\s\S]*?<a:ext cx="(\d+)" cy="(\d+)"/);
    assert.ok(bounds);
    assert.equal(bounds[1],bounds[2]);
    const {content:result}=await importFile(buffer,'Image.pptx');
    for (const [key,value] of Object.entries(frame)) assert.equal(result.slides[0][key],value);
  }
});

test('MEDIAN handles an even number of mixed string and numeric inputs',()=>{
  assert.equal(Number(calculate('B1',{A1:4,A2:'1',A3:29,A4:'6',B1:'=MEDIAN(A1:A4)'})),5);
});


test('the protocol and web server can load the same whitelisted controls, artwork and fonts', async () => {
  const optimized = await readdir(new URL('../public/assets/optimized/', import.meta.url));
  const paths = [
    '/studio-controls.mjs', '/studio-controls.css', '/text-menu.mjs', '/studio-motion.css',
    '/studio-editors.css', '/studio-shell.css', '/assets/studio-public-sans.woff2',
    '/katex/katex.min.css', '/katex/fonts/KaTeX_Main-Regular.woff2',
    ...optimized.filter(name => name.endsWith('.webp')).map(name => '/assets/optimized/' + name),
  ];
  for (const origin of ['http://127.0.0.1:4173', 'harness://app']) {
    for (const path of paths) {
      const response = await handleRequest(new Request(origin + path), origin);
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get('Content-Type'), /^(text\/(css|javascript)|image\/webp|font\/woff2)/);
      assert.ok((await response.arrayBuffer()).byteLength > 0, path);
    }
    const missing = await handleRequest(new Request(origin + '/unlisted-studio.js'), origin);
    assert.equal(missing.status, 404);
  }
});
