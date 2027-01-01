import { uuidv4 } from 'lib0/random';
// Percentages of the slide, kept as numbers until a native format requires
// integer coordinates. A negative origin is valid for a partially cropped pic.
export function slideImageFrame(slide) {
  const pct = (key, fallback, min) => {
    const n = slide?.[key];
    return Number.isFinite(n) && n >= min && n <= 100 ? n : fallback;
  };
  return {
    imageX:pct('imageX',65,-100), imageY:pct('imageY',23,-100),
    imageWidth:pct('imageWidth',30,1), imageHeight:pct('imageHeight',58,1),
  };
}

export const slideShapes = {
  rect: '矩形', roundRect: '圆角矩形', ellipse: '椭圆', triangle: '三角形', diamond: '菱形', rightArrow: '右箭头',
  hexagon: '六边形', star5: '五星', chevron: '燕尾箭头', heart: '心形',
};

export const slideTransitions = {
  none: '无切换', morph: '平滑', cut: '切出', fade: '淡出', push: '推入', wipe: '擦除', circle: '形状',
  dissolve: '溶解', newsflash: '新闻快报', wheel: '轮辐', blinds: '百叶窗', comb: '梳理', pull: '抽出', split: '分割',
};
export const slideAnimations = { none: '无动画', number: '动态数字', blinds: '百叶窗', wipe: '擦除', appear: '出现',
  fly: '飞入', box: '盒状', slow: '缓慢进入', stairs: '阶梯状', diamond: '菱形', wheel: '轮子', fade: '淡入' };
export const slideDirections = { left: '自左向右', right: '自右向左', up: '自下向上', down: '自上向下' };
export const morphModes = { byObject: '按对象', byWord: '按词语', byChar: '按字符' };
export const slideFonts = ['Microsoft YaHei', 'PingFang SC', 'SimSun', 'Arial', 'Aptos', 'Times New Roman', 'Georgia'];
export const slideSizes = { wide: '宽屏 16:9', standard: '标准 4:3', portrait: '竖屏 9:16', custom: '自定义尺寸' };
export const slidePresets = {
  sage: ['钴蓝雾白', '#eef4ff', '#173573', '#334155', '#5788dd'],
  business: ['商务蓝', '#eaf1fa', '#233d6a', '#344d62', '#5b84c5'],
  paper: ['暖杏汇报', '#f9efe5', '#6d412a', '#705248', '#b68355'],
  ink: ['水墨白', '#f4f4f0', '#1e293b', '#475569', '#94a3b8'],
  violet: ['浅紫简报', '#f3eef8', '#473462', '#594e69', '#a889bd'],
};

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function slideDimensions(value) {
  const size = value?.size;
  if (size === 'standard') return { size, width: 10, height: 7.5 };
  if (size === 'portrait') return { size, width: 7.5, height: 40 / 3 };
  if (size === 'custom' && Number.isFinite(value.width) && Number.isFinite(value.height) && value.width >= 3 &&
      value.height >= 3 && value.width <= 30 && value.height <= 30) return { size, width: value.width, height: value.height };
  return { size: 'wide', width: 40 / 3, height: 7.5 };
}

export function transitionOptions(slide) {
  const options = slide.transitionOptions;
  return {
    duration: clamp(Number(options?.duration) || 500, 100, 10000),
    direction: Object.hasOwn(slideDirections, options?.direction) ? options.direction : 'left',
    auto: clamp(Number(options?.auto) || 0, 0, 600000),
    click: options?.click !== false,
    sound: options?.sound === 'chime' ? 'chime' : 'none',
    ...(Object.hasOwn(morphModes, options?.morph) ? { morph: options.morph } : {}),
  };
}

export const slideObjectNames = { text: '文本框', wordart: '艺术字', table: '表格', chart: '图表', diagram: '结构图', picture: '图片对象', audio: '音频', video: '视频',
  formula: '公式', attachment: '嵌入附件', smartart: 'SmartArt', ...slideShapes };
export const maxAttachmentBytes = 8 * 1024 * 1024;
export const attachmentName = name => String(name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 140) || '附件.bin';
export const slideDiagramKinds = { process: '流程图', hierarchy: '层级结构图', mind: '放射式思维导图' };
export const smartArtLayouts = { list: '列表', process: '流程', cycle: '循环', hierarchy: '层次结构', relationship: '关系', matrix: '矩阵', pyramid: '金字塔' };
export const slideMediaType = { 'video/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav' };

export function diagramPositions(kind, labels) {
  return labels.map((label, index) => {
    if (kind === 'process') return { label, x: 3 + 94 / labels.length * index, y: 30, w: 88 / labels.length, h: 40 };
    if (index === 0) return { label, x: 37, y: kind === 'hierarchy' ? 5 : 38, w: 26, h: 24 };
    if (kind === 'hierarchy') {
      return { label, x: 2 + (index - 1) * 96 / (labels.length - 1), y: 64, w: 92 / (labels.length - 1), h: 28 };
    }
    const angle = (index - 1) / Math.max(1, labels.length - 1) * Math.PI * 2 - Math.PI / 2;
    return { label, x: 38 + 36 * Math.cos(angle), y: 39 + 36 * Math.sin(angle), w: 24, h: 22 };
  });
}

export function smartArtOutline(text) {
  const nodes = [];
  const stack = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const indent = /^[ \t]*/.exec(line)[0].replace(/\t/g, '  ').length;
    while (stack.length && stack.at(-1).indent >= indent) stack.pop();
    if (nodes.length === 40 || stack.length >= 8) return null;
    const parent = stack.at(-1)?.index ?? -1;
    stack.push({ index: nodes.length, indent });
    nodes.push({ label: line.trim().slice(0, 100), parent });
  }
  return nodes.length ? nodes : null;
}

export function smartArtText(nodes) {
  const depth = [];
  return nodes.map(({ label, parent }, i) => {
    depth[i] = parent < 0 ? 0 : depth[parent] + 1;
    return '  '.repeat(depth[i]) + label;
  }).join('\n');
}

export function smartArtGeometry(layout, nodes) {
  const boxes = [];
  const links = [];
  const count = nodes.length;
  if (!count) return { boxes, links };
  const depths = nodes.map(() => 0);
  const groups = [];
  if (layout === 'hierarchy' || layout === 'pyramid') {
    for (const [{ parent }, index] of nodes.map((node, i) => [node, i])) {
      depths[index] = layout === 'pyramid' ? index : parent < 0 ? 0 : depths[parent] + 1;
      (groups[depths[index]] ??= []).push(index);
    }
  }
  const columns = layout === 'process' ? Math.min(5, count) : layout === 'list' ? 1 : Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  for (const [i, { label, parent }] of nodes.entries()) {
    let position;
    if (layout === 'cycle' || layout === 'relationship') {
      const center = layout === 'relationship' && i === 0;
      const angle = (i - Number(layout === 'relationship')) / Math.max(1, count - Number(layout === 'relationship')) * 2 * Math.PI - Math.PI / 2;
      const w = Math.min(28, 130 / count), h = Math.min(22, 105 / count);
      position = { x: 50 - w / 2 + (center ? 0 : 39 * Math.cos(angle)), y: 50 - h / 2 + (center ? 0 : 38 * Math.sin(angle)), w, h };
    } else if (groups.length) {
      const row = depths[i], items = groups[row];
      const width = layout === 'pyramid' ? 28 + 65 * (row + 1) / groups.length : 98 / items.length;
      position = { x: layout === 'pyramid' ? 50 - width / 2 : 1 + items.indexOf(i) * width + width * .05,
        y: 1 + 98 * row / groups.length, w: layout === 'pyramid' ? width : width * .9, h: 86 / groups.length };
    } else {
      position = { x: 2 + (i % columns) * 96 / columns, y: 2 + Math.floor(i / columns) * 96 / rows,
        w: 90 / columns, h: 84 / rows };
    }
    boxes.push({ label, ...position });
    if (i && layout === 'process') links.push([i - 1, i]);
    else if (layout === 'cycle' && count > 1) links.push([i, (i + 1) % count]);
    else if (i && layout === 'relationship') links.push([Math.max(0, parent), i]);
    else if (parent >= 0 && layout === 'hierarchy') links.push([parent, i]);
  }
  return { boxes, links };
}

export function slideMediaData(data) {
  const match = typeof data === 'string' && data.length <= 11_300_000 && /^data:([\w/-]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  return match && slideMediaType[match[1]] ? { mime: match[1], ext: slideMediaType[match[1]], data: match[2] } : null;
}

export function slideObject(type) {
  return {
    id: uuidv4(), type, x: 52, y: 55, width: 30, height: 19, rotation: 0,
    ...(['text', 'wordart'].includes(type) ? { text: '输入文字', color: '#173573', size: 22, ...(type === 'wordart' ? { bold: true, shadow: true } : {}) } : { fill: '#95baff', line: '#355fa9' }),
  };
}
