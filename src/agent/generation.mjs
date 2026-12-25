import * as Y from 'yjs';
import { generationData, generationShapes, blankContent } from '../desktop-office/model.mjs';
import { readModel, writeModel } from '../desktop-office/renderer/team-model.mjs';
import { applyOperations } from '../desktop-office/renderer/agent-edits.mjs';
import { uuidv4 } from 'lib0/random';

export const shapes = { ...generationShapes,
  python: '{"title":"文件名","source":"完整 Python 源代码"}',
  board: '{"title":"文件名","notes":[{"text":"便签文字","x":40,"y":60,"color":"#125ac8"}]}',
};
export function generatedFile(type, output) {
  if (typeof output !== 'string' || output.length > 500000) throw Error('生成内容为空或超过长度限制。');
  if (type === 'python' || type === 'board') {
    let data;
    try { data = JSON.parse(output.slice(output.indexOf('{'), output.lastIndexOf('}')+1)); }
    catch {
      const code = type === 'python' && /^```(?:python|py)\s*\n([\s\S]+?)\n```$/i.exec(output.trim());
      if (!code) throw Error('模型返回的文件格式无效，请重试。');
      data = {source:code[1]};
    }
    const name = String(data.title || (type === 'python' ? 'Python 脚本' : '白板')).trim().slice(0,120);
    if (type === 'python') {
      if (typeof data.source !== 'string' || !data.source.trim() || data.source.length > 180000 || data.source.includes('\0')) throw Error('模型没有返回有效的 Python 源码。');
      return { name, content:{source:data.source} };
    }
    if (!Array.isArray(data.notes) || !data.notes.length || data.notes.length>150) throw Error('白板需要 1 至 150 条便签。');
    const objects = data.notes.map((note,i) => {
      if (typeof note?.text!=='string' || !note.text.trim() || note.text.length>3000) throw Error('白板便签内容无效。');
      const coord=(n, fallback)=>Number.isFinite(n)&&Math.abs(n)<=10000?n:fallback;
      return {id:uuidv4(),kind:'text',text:note.text,x:coord(note.x,40+i%3*200),y:coord(note.y,50+Math.floor(i/3)*85),
        size:20,color:/^#[\da-f]{6}$/i.test(note.color)?note.color:'#125ac8',time:Date.now()+i};
    });
    return {name,content:{objects}};
  }
  // Some compatible models return the requested Markdown directly.
  const plainMarkdown = type==='word' && !/^\s*(?:\{|```)/.test(output) && /^#{1,6}\s+\S/m.test(output);
  const file = plainMarkdown ? {name:output.match(/^#{1,6}\s+(.+)$/m)[1].trim().slice(0,120),markdown:output} : generationData(type, output);
  if (type === 'sheet' && ![file.content,...(file.content.extraSheets||[])].some(s=>Object.keys(s.cells).length)) throw Error('模型返回的表格没有单元格内容。');
  if (type !== 'word') return file;
  const result = applyOperations({type,name:file.name,content:blankContent('word')},[{action:'replace_document',markdown:file.markdown}]);
  return {name:file.name, content:result.content};
}
export function initializeGenerated(doc,type,content) {
  if(type === 'python') { const code=doc.getText('source'); code.delete(0,code.length);code.insert(0,content.source);return; }
  if(type === 'board') {
    const board=doc.getMap('board');
    for (const obj of content.objects) { const map=new Y.Map(); for (const [key,value] of Object.entries(obj)) map.set(key,key==='text'?new Y.Text(value):value); board.set(obj.id,map); }
    return;
  }
  writeModel(doc,type,readModel(doc,type),content,{replaceWord:type==='word'});
}
