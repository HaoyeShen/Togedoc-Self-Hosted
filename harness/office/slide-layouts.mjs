import { emptySlide, validColor } from './model.mjs';
import { slideObject } from './slide-model.mjs';

// Seed text becomes document data at insertion time. Localize it once, never
// translate a slide's authored text later when the interface language changes.
const labels = {
  '双栏对比':['Two-way comparison','雙欄比較','2 列比較'],
  '项目里程碑':['Project milestones','專案里程碑','プロジェクトの節目'],
  '核心指标':['Key metrics','核心指標','主要な指標'],
  '行动步骤':['Action plan','行動步驟','実行手順'],
  '四象限分析':['Quadrant analysis','四象限分析','4 象限分析'],
  '重点引语':['Featured quote','重點引言','引用'],
  '方案 A':['Option A','方案 A','プラン A'], '方案 B':['Option B','方案 B','プラン B'],
  '主要优势':['Strengths','主要優勢','強み'], '实施成本':['Implementation cost','實施成本','導入コスト'],
  '关键风险':['Risks','主要風險','主なリスク'], '下一步':['Next step','下一步','次のステップ'],
  '调研':['Research','調查','調査'], '设计':['Design','設計','設計'], '验证':['Testing','驗證','検証'],
  '交付':['Delivery','交付','納品'], '进度':['Progress','進度','進捗'], '预算':['Budget','預算','予算'],
  '完成率':['Completion','完成率','完了率'], '目标':['Goal','目標','目標'], '做法':['Action','做法','方法'],
  '结果':['Outcome','結果','結果'], '优势':['Strengths','優勢','強み'], '挑战':['Challenges','挑戰','課題'],
  '机会':['Opportunities','機會','機会'], '风险':['Risks','風險','リスク'],
  '补充说明':['Supporting details','補充說明','補足説明'], '输入引语':['Enter a quote','輸入引言','引用を入力'],
  '署名':['Attribution','署名','出典'], '目录':['Contents','目錄','目次'], '未命名页':['Untitled','未命名頁','無題'],
};
export const templateNames = { compare:'双栏对比', timeline:'项目里程碑', numbers:'核心指标', steps:'行动步骤', matrix:'四象限分析', quote:'重点引语' };
export const slideText = (key, language) => labels[key]?.[{en:0,'zh-TW':1,ja:2}[language]] ?? key;

export function contentSlide(base) {
  const slide = emptySlide('content');
  for (const key of ['color','titleColor','bodyColor','section']) if (base?.[key]) slide[key] = base[key];
  return slide;
}

function builder(slide) {
  const background = validColor(slide.color,'#ffffff');
  const dark = parseInt(background.slice(1,3),16)*.3 + parseInt(background.slice(3,5),16)*.59 + parseInt(background.slice(5),16)*.11 < 136;
  const ink = dark ? '#f8fafc' : '#0f172a', body = dark ? '#cbd5e1' : '#475569';
  const accent = dark ? '#93baff' : '#2563eb', soft = dark ? '#1e3151' : '#eaf1ff';
  slide.titleColor = ink;
  slide.bodyColor = body;
  slide.objects = [];
  function shape(type, x,y,width,height,fill) {
    slide.objects.push({...slideObject(type), x,y,width,height,fill,line:fill});
  }
  function text(value,x,y,width,height,size,color = ink,bold = false,align = 'left',options = {}) {
    slide.objects.push({...slideObject('text'), x,y,width,height, size, text:value, color,bold,align,
      valign:'mid',fit:'shrink',...options});
  }
  return {text,shape,ink,body,accent,soft};
}

export function makeTemplate(key,base,language) {
  const t = value => slideText(value,language);
  const slide = contentSlide(base);
  if (key === 'quote') slide.color = '#102449';
  const {text,shape,ink,body,accent,soft} = builder(slide);
  slide.title = t(templateNames[key]);
  if (key === 'compare') {
    [7,53].forEach((x,i) => {
      shape('roundRect',x,32,40,53,soft);
      text(t(i ? '方案 B' : '方案 A'),x+3,35,34,10,23,accent,true);
      const points = ['主要优势','实施成本','关键风险'].map(t).join('\n');
      text(points,x+3,48,34,32,18,body,false,'left',{listStyle:'bullet',lineSpacing:1.55});
    });
  } else if (key === 'timeline') {
    shape('rect',10,54,80,1,accent);
    ['调研','设计','验证','交付'].forEach((step,i) => {
      const x = 8 + i*22;
      text('Q'+(i+1),x,35,18,13,26,ink,true,'center');
      shape('ellipse',x+7.5,51.8,3,5.4,accent);
      text(t(step),x-1,62,20,12,19,body,false,'center');
    });
  } else if (key === 'numbers') {
    ['进度','预算','完成率'].forEach((label,i) => {
      const x = 6 + 30*i;
      text(i === 1 ? '0' : '0%',x,37,26,20,48,accent,true);
      text(t(label),x,58,26,10,18,ink,true);
      text(t('补充说明'),x,70,26,9,15,body);
    });
  } else if (key === 'steps') {
    ['目标','做法','结果'].forEach((label,i) => {
      const x = 6 + i*30;
      shape('chevron',x,34,28,22,i === 0 ? '#2563eb' : soft);
      text(t(label),x+4,38,18,14,19,i === 0 ? '#ffffff' : ink,true,'center');
      text(t('补充说明'),x+1,61,26,14,16,body,false,'center');
    });
  } else if (key === 'matrix') {
    ['优势','挑战','机会','风险'].forEach((label,i) => {
      const x = 7 + i%2*44, y = 30 + Math.floor(i/2)*30;
      shape('roundRect',x,y,42,27,soft);
      text(t(label),x+3,y+3,36,9,19,accent,true);
      text(t('补充说明'),x+3,y+13,36,9,16,body);
    });
  } else if (key === 'quote') {
    text('“',6,26,12,20,70,accent,true);
    text(t('输入引语'),15,40,72,25,36,ink,true);
    text('— '+t('署名'),15,70,70,10,17,body);
  }
  return slide;
}

export function makeContents(slides,base,language) {
  const targets = slides.filter(slide => !slide.hidden && !slide.isContents);
  const result = [];
  for (let i = 0; i < targets.length; i += 6) {
    const slide = contentSlide(base);
    const {text,accent,ink} = builder(slide);
    slide.isContents = true;
    slide.title = slideText('目录',language) + (targets.length > 6 ? '  '+(i/6+1)+' / '+Math.ceil(targets.length/6) : '');
    targets.slice(i,i+6).forEach((target,n) => {
      const y = 28+n*10;
      const action = {actionSlide:target.id};
      text(String(i+n+1).padStart(2,'0'),7,y,7,9,16,accent,true,'left',action);
      text(target.title || slideText('未命名页',language),16,y,77,9,20,ink,false,'left',action);
    });
    result.push(slide);
  }
  return result;
}

export function slideOutline(value,capacity,base) {
  const rows = [], slides = [];
  const markdown = /^\s*#{1,6}\s+\S/m.test(value);
  for (const raw of value.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^#{1,6}\s+/.test(line);
    const child = !heading && (markdown || /^\s/.test(raw) || /^[-*+]\s+/.test(line));
    const text = line.replace(/^(?:#{1,6}|[-*+])\s+/,'');
    if (!child || !slides.length) {
      if (slides.length >= capacity) return {error:'幻灯片数量超出剩余容量。'};
      if (text.length > 180) return {error:'单页标题不能超过 180 个字符。'};
      slides.push({...contentSlide(base),title:text});
      rows.push({text,level:0});
    } else {
      const slide = slides.at(-1);
      slide.subtitle += (slide.subtitle ? '\n' : '') + text;
      if (slide.subtitle.length > 4000) return {error:'单页正文过长，请拆分成多页。'};
      rows.push({text,level:1});
    }
  }
  return rows.length ? {slides,rows} : {error:'请先输入大纲。'};
}
