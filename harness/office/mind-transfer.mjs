import { cleanName, emptySlide, limits } from './model.mjs';
import { slideObject } from './slide-model.mjs';
import { reportSheet } from './sheet-operations.mjs';

// Exported labels become editable document content. Use the UI language at
// creation time, just as we do for a template inserted in the presentation tool.
const labels = {
  'zh-CN': ['主题','上级主题','任务状态','标签','概要','备注','待办','进行中','已完成','任务清单','主题清单'],
  'zh-TW': ['主題','上層主題','任務狀態','標籤','摘要','備註','待辦','進行中','已完成','任務清單','主題清單'],
  en: ['Topic','Parent','Task status','Tag','Summary','Notes','To do','In progress','Done','Tasks','Topics'],
  ja: ['トピック','親トピック','タスクの状態','タグ','概要','メモ','未着手','進行中','完了','タスク一覧','トピック一覧'],
};

export function transferMap(nodes, id, format, notes, language) {
  const root = nodes.find(node => node.id === id);
  if (!root) throw Error('请先选择要导出的主题。');
  const words = labels[language] ?? labels['zh-CN'];
  const status = node => ({todo:words[6], doing:words[7], done:words[8]})[node.task] || '';
  const children = new Map();
  for (const node of nodes) {
    if (!children.has(node.parent)) children.set(node.parent,[]);
    children.get(node.parent).push(node);
  }
  const seen = new Set();
  const rows = [];
  function collect(node,parent,depth) {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    rows.push({node,parent,depth});
    for (const child of children.get(node.id) ?? []) collect(child,node,depth+1);
  }
  collect(root,null,0);
  const name = cleanName(root.label,'Togedoc');
  if (format === 'topics' || format === 'tasks') {
    const selected = format === 'tasks' ? rows.filter(row=>status(row.node)) : rows;
    if (!selected.length) throw Error('所选范围没有任务，请先设置任务状态。');
    const title = words[format === 'topics' ? 10 : 9];
    const data = selected.map(({node,parent})=>[node.label,parent?.label,status(node),node.tag,node.summary,
      ...(notes ? [node.note] : [])].map(value => String(value ?? '')));
    const content = reportSheet(title,[words.slice(0,notes ? 6 : 5),...data],true);
    // User-authored labels such as 001 and =A1 stay literal in every exporter.
    for (const key of Object.keys(content.cells)) content.kinds[key] = 's';
    content.filter = {range:'A1:'+(notes ? 'F' : 'E')+(data.length+1),column:2};
    return {type:'sheet',name:cleanName(name+' - '+title),content,preview:data.map(row=>row.slice(0,3).filter(Boolean).join(' · '))};
  }

  const cover = {...emptySlide('cover'),title:root.label || name,subtitle:root.summary || root.tag || '',
    color:'#10254c',titleColor:'#ffffff',bodyColor:'#c8dcff',notes:notes ? root.note || '' : ''};
  const slides = [cover];
  const parts = [];
  for (const row of rows.slice(1)) {
    if (row.depth === 1) parts.push([]);
    parts.at(-1).push(row);
  }
  function pages(heading,points) {
    for (let start = 0; start < points.length; start += 5) {
      const batch = points.slice(start,start+5);
      const section = heading.label || name;
      const title = section + (points.length > 5 ? '  '+(start/5+1)+' / '+Math.ceil(points.length/5) : '');
      const page = {...emptySlide(),title,section,color:'#ffffff',titleColor:'#0f172a',objects:[]};
      if (notes) page.notes = [heading.note,...batch.map(({node}) => node.note && node.label+' — '+node.note)].filter(Boolean).join('\n');
      for (const [i,{node,depth}] of batch.entries()) {
        const x = 7 + Math.min(5, Math.max(0,depth-(heading === root ? 1 : 2)))*3;
        const y = 29+i*12;
        const badge = status(node);
        const label = String(node.label || '');
        page.objects.push({...slideObject('text'),text:String(start+i+1).padStart(2,'0'),x,y,width:6,height:10,
          size:16,bold:true,color:'#2563eb',valign:'mid',fit:'shrink'});
        page.objects.push({...slideObject('text'),text:label,x:x+7,y,width:(badge ? 71 : 87)-x,height:10,
          size:20,color:'#0f172a',valign:'mid',fit:'shrink'});
        if (badge) page.objects.push({...slideObject('text'),text:badge,x:79,y,width:15,height:10,
          size:15,color:'#355fa9',align:'right',valign:'mid',fit:'shrink'});
      }
      slides.push(page);
    }
  }
  // A flat list forms an overview. Deeper branches each start their own section.
  let leaves = [];
  for (const branch of parts) {
    if (branch.length === 1) { leaves.push(branch[0]); continue; }
    if (leaves.length) { pages(root,leaves); leaves = []; }
    pages(branch[0].node,branch.slice(1));
  }
  if (leaves.length) pages(root,leaves);
  if (slides.length > limits.slides) throw Error('幻灯片数量超出剩余容量。');
  return {type:'slide',name,content:{slides},preview:slides.map(page=>page.title)};
}
