import { contextActions } from './context-actions.mjs';
import { selectionControls, translateObjects, extent } from './slide-arrange.mjs';
import { uuidv4 } from 'lib0/random';
import { embeddedImage, officeLink, validColor } from '../model.mjs';
import { attachmentName, maxAttachmentBytes, clamp, diagramPositions, slideAnimations, slideDiagramKinds, slideDirections, slideFonts, slideMediaType, slideObject, slideObjectNames, slideShapes, smartArtGeometry, smartArtLayouts, smartArtOutline, smartArtText } from '../slide-model.mjs';
import { sheetChartTypes } from '../sheet-charts.mjs';
import { action, editDialog, el, field, iconAction, iconSelect, imageField, selectField, toolGroup } from './ui.mjs';
import { draw } from './sheet-charts.mjs';
import { captureImage, drawInk } from './office-capture.mjs';
import { formulaPresets, renderFormula } from '../slide-formulas.mjs';
import { downloadFile } from './ui.mjs';

const geometry = {
  rect: ['rect', { x: 1, y: 1, width: 98, height: 98 }],
  roundRect: ['rect', { x: 1, y: 1, width: 98, height: 98, rx: 14 }],
  ellipse: ['ellipse', { cx: 50, cy: 50, rx: 49, ry: 49 }],
  triangle: ['polygon', { points: '50,1 99,99 1,99' }],
  diamond: ['polygon', { points: '50,1 99,50 50,99 1,50' }],
  rightArrow: ['polygon', { points: '1,27 58,27 58,1 99,50 58,99 58,73 1,73' }],
  hexagon: ['polygon', { points: '24,1 76,1 99,50 76,99 24,99 1,50' }],
  star5: ['polygon', { points: '50,2 62,35 97,37 70,59 79,96 50,75 21,96 30,59 3,37 38,35' }],
  chevron: ['polygon', { points: '2,1 67,1 98,50 67,99 2,99 33,50' }],
  heart: ['path', { d: 'M50 95 C28 76 2 56 2 31 C2 7 32 -4 50 21 C68 -4 98 7 98 31 C98 56 72 76 50 95Z' }],
};

const isText = object => object.type === 'text' || object.type === 'wordart';
const numericText = /^(.*?)([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)([^\d]*)$/s;
const objectName = object => isText(object) ? object.text || slideObjectNames[object.type] :
  object.name || slideObjectNames[object.type] || '对象';

export function renderSlideObjects(layer, slide, renderControl) {
  layer.replaceChildren(...(slide.objects ?? []).map(object => {
    const label = objectName(object);
    const href = officeLink(object.url);
    const node = renderControl ? renderControl(object, label) : el(href ? 'a' : 'div', 'slide-object');
    if (!renderControl && href) {
      node.href = href;
      if (!window.harnessDesktop) node.target = '_blank';
      node.rel = 'noopener noreferrer';
      node.classList.add('slide-object-link');
    }
    if (!renderControl && object.actionSlide) {
      const jump = iconAction('right', '跳转到指定幻灯片', () => {
        node.dispatchEvent(new CustomEvent('slide-jump', { bubbles: true, detail: object.actionSlide }));
      });
      jump.classList.add('slide-object-hotspot');
      node.classList.add('slide-object-link');
      node.append(jump);
    }
    positionObject(node, object);
    if (isText(object)) {
      const value = (object.text ?? '').split('\n');
      const text = value.map((line, i) => (object.listStyle === 'number' ? i + 1 + '. ' : object.listStyle === 'bullet' ? '• ' : '') + line).join('\n');
      node.prepend(document.createTextNode(text));
      node.style.color = validColor(object.color, '#173573');
      node.style.fontSize = (object.size / 9.6) + 'cqw';
      node.style.fontFamily = object.font || 'var(--slide-font)';
      node.style.fontWeight = object.bold ? '700' : '';
      node.style.fontStyle = object.italic ? 'italic' : '';
      node.style.textDecoration = [object.underline ? 'underline' : '', object.strike ? 'line-through' : ''].filter(Boolean).join(' ');
      node.style.textAlign = object.align || 'left';
      node.style.lineHeight = String(Number(object.lineSpacing) || 1.2);
      node.style.letterSpacing = (Number(object.charSpacing) || 0) / 9.6 + 'cqw';
      node.style.paddingInlineStart = (Number(object.indent) || 0) / 9.6 + 'cqw';
      node.style.alignContent = ({ mid: 'center', bottom: 'end' })[object.valign] ?? 'start';
      node.style.writingMode = object.textDirection === 'vertical' ? 'vertical-rl' : 'horizontal-tb';
      if (['super', 'sub'].includes(object.script)) {
        const run = el(object.script === 'super' ? 'sup' : 'sub', '', text);
        node.firstChild.replaceWith(run);
      }
      if (object.fit === 'shrink') {
        const size = object.size / 9.6;
        const area = object.textDirection === 'vertical' ? object.height * .5625 : object.width;
        node.style.fontSize = Math.min(size, Math.max(.55, area / Math.max(1, ...value.map(line => [...line].length)))) + 'cqw';
      }
      node.classList.toggle('slide-object-wordart', Boolean(object.shadow));
    } else if (object.type === 'table') {
      const rows = (object.rows ?? []).map((row, index) => {
        const tr = el('tr');
        tr.append(...row.map(cell => el(index === 0 && object.header ? 'th' : 'td', '', cell)));
        return tr;
      });
      const table = el('table', 'slide-object-table');
      table.append(...rows);
      node.append(table);
    } else if (object.type === 'chart' && object.points?.length) {
      node.append(draw({ title: object.name, type: object.chartType }, object.points));
    } else if (['diagram', 'smartart'].includes(object.type)) {
      drawDiagram(node, object);
    } else if (object.type === 'formula') {
      const formula = el('span', 'slide-formula');
      try { formula.innerHTML = renderFormula(object.latex); }
      catch { formula.textContent = object.latex || '公式'; }
      node.append(formula);
    } else if (object.type === 'attachment') {
      const caption = el('span', 'slide-attachment', '附件 · ' + object.name);
      if (!renderControl) {
        caption.classList.add('slide-object-link');
        caption.title = '在编辑器中另存附件';
      }
      node.append(caption);
    } else if (object.type === 'picture') {
      if (embeddedImage(object.data)) {
        const img = el('img', 'slide-object-picture');
        img.alt = object.name || '';
        img.src = object.data;
        node.append(img);
      }
    } else if (object.type === 'video' || object.type === 'audio') {
      if (renderControl) {
        node.classList.add('slide-media-label');
        node.textContent = (object.type === 'video' ? '▶ ' : '♫ ') + label;
      } else if (typeof object.data === 'string' && /^data:(?:audio|video)\/(?:mp4|mpeg|wav|webm|ogg);base64,[a-z0-9+/=]+$/i.test(object.data)) {
        const media = el(object.type, 'slide-object-media');
        media.controls = true;
        media.preload = 'metadata';
        media.src = object.data;
        node.append(media);
      }
    } else {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 100 100');
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.setAttribute('aria-hidden', 'true');
      const [tag, attributes] = geometry[object.type] ?? geometry.rect;
      const shape = document.createElementNS(ns, tag);
      for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, String(value));
      shape.setAttribute('fill', validColor(object.fill, '#95baff'));
      shape.setAttribute('stroke', validColor(object.line, '#355fa9'));
      shape.setAttribute('stroke-width', '1.4');
      shape.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.append(shape);
      node.append(svg);
    }
    return node;
  }));
}

function drawDiagram(node, object) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 300 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  const { boxes: parts, links } = object.type === 'smartart' ? smartArtGeometry(object.diagramType, object.diagramNodes ?? []) :
    { boxes: diagramPositions(object.diagramType, object.labels ?? []), links: (object.labels ?? []).slice(1)
      .map((_, index) => [object.diagramType === 'process' ? index : 0, index + 1]) };
  const make = (tag, attrs, content) => {
    const item = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) item.setAttribute(key, String(value));
    if (content) item.textContent = content;
    svg.append(item);
  };
  const center = box => [(box.x + box.w / 2) * 3, box.y + box.h / 2];
  for (const [from, to] of links) {
    const [x1, y1] = center(parts[from]), [x2, y2] = center(parts[to]);
    make('line', { x1, y1, x2, y2, stroke: validColor(object.line, '#628ad2'), 'stroke-width': 1.5 });
  }
  for (const part of parts) {
    const [x, y] = center(part);
    make('rect', { x: part.x * 3, y: part.y, width: part.w * 3, height: part.h, rx: 5, fill: validColor(object.fill, '#95baff') });
    make('text', { x, y, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#193461', 'font-size': Math.min(10, part.h * .72, part.w * 2.8 / Math.max(4, part.label.length)) }, part.label);
  }
  node.append(svg);
}

function positionObject(node, object) {
  Object.assign(node.style, {
    left: object.x + '%', top: object.y + '%', width: object.width + '%', height: object.height + '%',
    transform: 'rotate(' + (object.rotation ?? 0) + 'deg)',
  });
}

export function slideObjectEditor(host, preview, current, save, toast, getView, canEdit, getDeck, context) {
  const layer = el('div', 'slide-object-layer');
  preview.append(layer);
  let selected, selectionSlide;
  let selection = new Set();
  const getSelection = () => [...selection].map(id => objects().find(item => item.id === id)).filter(Boolean);
  const grouping = selectionControls(getSelection, () => objects(), setSelection, () => { save(); refresh(); }, toast);
  const objects = () => current().objects ?? [];
  const active = () => objects().find(item => item.id === selected);
  function newObject(type) {
    const object = slideObject(type);
    if (!objects().length) return object;
    const candidates = [[52,55], [17,55], [52,78], [17,78], [68,30], [34,30], [4,30], [68,5], [35,5], [4,5]];
    const score = (x, y) => objects().reduce((area, item) => area +
      Math.max(0, Math.min(x + object.width, item.x + item.width) - Math.max(x, item.x)) *
      Math.max(0, Math.min(y + object.height, item.y + item.height) - Math.max(y, item.y)), 0);
    const [best] = candidates.map(([x, y]) => ({ x, y, area: score(x, y) })).sort((a, b) => a.area - b.area);
    return { ...object, x: best.x, y: best.y };
  }
  const shape = iconSelect('shape', '插入形状', [['', '选择形状'], ...Object.entries(slideShapes)], '');
  shape.input.addEventListener('change', () => {
    if (shape.input.value) insert(shape.input.value);
    shape.input.value = '';
  });
  const addText = iconAction('text-box', '插入文本框', () => insert('text'));
  const addArt = iconAction('word-art', '插入艺术字', () => edit(newObject('wordart'), true));
  const addTable = iconAction('table', '插入表格', () => edit(newObject('table'), true));
  const addChart = iconAction('chart', '插入图表', () => edit(newObject('chart'), true));
  const addDiagram = iconAction('layout', '插入流程图或思维导图', () => edit(newObject('diagram'), true));
  const addSmartArt = iconAction('smart-art', '插入 SmartArt', () => edit(newObject('smartart'), true));
  const addFormula = iconAction('sigma', '插入可编辑公式', () => edit(newObject('formula'), true));
  const attachInput = el('input');
  attachInput.type = 'file';
  attachInput.hidden = true;
  attachInput.addEventListener('change', () => {
    const picked = attachInput.files[0], slide = current();
    attachInput.value = '';
    if (!picked) return;
    if (!picked.size || picked.size > maxAttachmentBytes) return toast('请选择 8 MB 以下的非空文件。');
    const reader = new FileReader();
    reader.onerror = () => toast('无法读取附件。');
    reader.onload = () => {
      if (slide !== current() || !host.isConnected) return;
      add({ ...newObject('attachment'), name: attachmentName(picked.name), data: reader.result.split(',')[1] });
    };
    reader.readAsDataURL(picked);
  });
  const attachment = iconAction('attachment', '插入文件附件或 OLE 包对象', () => attachInput.click());
  const saveAttachment = iconAction('download', '另存所选附件', async () => {
    const object = active();
    if (object?.type !== 'attachment') return;
    try {
      const data = Uint8Array.from(atob(object.data), char => char.charCodeAt(0));
      if (context?.saveLocal) await context.saveLocal(attachmentName(object.name), data.buffer, 'application/octet-stream');
      else downloadFile(data, 'application/octet-stream', attachmentName(object.name));
    } catch { toast('无法读取该附件。'); }
  });
  const symbols = iconSelect('symbol', '插入符号', [['', '选择符号'], ...['©', '®', '™', '±', '×', '÷', '≈', '≠', '≤', '≥', '∞', '∑', '√', 'π', 'Ω', '→', '✓'].map(item => [item, item])], '');
  symbols.input.addEventListener('change', () => {
    if (symbols.input.value) add({ ...newObject('text'), text: symbols.input.value, width: 12, height: 12 });
    symbols.input.value = '';
  });
  let target;
  const imageInput = imageField((data, name) => {
    if (target !== current()) return;
    add({ ...newObject('picture'), name, data });
  }, toast);
  const addPicture = iconAction('image-drag', '插入可拖动图片', () => { target = current(); imageInput.click(); });
  const addCapture = iconAction('capture', '截屏并插入', () => {
    const slide = current();
    void captureImage(data => {
      if (host.isConnected && slide === current()) add({ ...newObject('picture'), data, name: '截屏' });
    }, toast);
  });
  addCapture.hidden = !navigator.mediaDevices?.getDisplayMedia;
  const ink = iconAction('pen', '幻灯片画笔', () => drawInk(host, data => add({ ...slideObject('picture'), data, name: '笔迹', x: 10, y: 10, width: 80, height: 80 })));
  const mediaInput = el('input');
  mediaInput.type = 'file';
  mediaInput.accept = Object.keys(slideMediaType).join(',');
  mediaInput.hidden = true;
  mediaInput.addEventListener('change', () => {
    const file = mediaInput.files[0], started = target;
    mediaInput.value = '';
    if (!file) return;
    if (!slideMediaType[file.type] || file.size > 8 * 1024 * 1024) return toast('请选择 8 MB 以下的 MP4、MP3 或 WAV 文件。');
    const reader = new FileReader();
    reader.onerror = () => toast('无法读取音视频文件。');
    reader.onload = () => {
      if (started === current()) add({ ...newObject(file.type.split('/')[0]), name: file.name, data: reader.result });
    };
    reader.readAsDataURL(file);
  });
  const addMedia = iconAction('media', '插入本地音频或视频', () => { target = current(); mediaInput.click(); });
  const properties = iconAction('settings', '编辑对象属性', edit);
  const motion = iconAction('animation', '编辑对象动画', editMotion);
  const sequence = iconAction('motion-stagger', '所选对象依次淡入', () => {
    const group = getSelection();
    if (!canEdit() || !group.length) return;
    const remaining = objects().filter(item => !selection.has(item.id) && item.animation);
    remaining.sort((a,b) => (a.animation.order ?? objects().indexOf(a)) - (b.animation.order ?? objects().indexOf(b)));
    remaining.forEach((item,i) => { item.animation.order = i; });
    group.forEach((item,i) => { item.animation = { effect:'fade', start:i ? 'after' : 'with', delay:0,
      duration:350, direction:'left', order:remaining.length+i }; });
    save();
    refresh();
  });
  const motionRemove = iconAction('animation-off', '删除所选对象动画', () => {
    if (!getSelection().some(item => item.animation)) return;
    for (const item of getSelection()) delete item.animation;
    save();
    refresh();
  });
  let copiedMotion;
  const brush = iconAction('animation-brush', '动画刷', () => {
    if (!active()) return;
    if (!copiedMotion) {
      if (!active().animation) return toast('先选择已有动画的对象。');
      copiedMotion = structuredClone(active().animation);
      brush.setAttribute('aria-pressed', 'true');
      toast('选择目标对象后再次点击动画刷。');
    } else {
      for (const item of getSelection()) item.animation = structuredClone(copiedMotion);
      copiedMotion = null;
      brush.setAttribute('aria-pressed', 'false');
      save();
      refresh();
    }
  });
  function duplicate(items) {
    if (!items?.length || !canEdit()) return;
    if (objects().length + items.length > 50) return toast('每页最多支持 50 个独立对象。');
    const positions = translateObjects(items,3,3);
    const group = items.map((item,i) => ({ ...structuredClone(item), id:uuidv4(), ...positions[i] }));
    (current().objects ??= []).push(...group);
    selection = new Set(group.map(item => item.id));
    save();
    refresh();
  }
  const copy = iconAction('copy', '复制对象', () => duplicate(objects().filter(item => selection.has(item.id))));
  const front = iconAction('bring-front', '将对象置于顶层', () => stack(true));
  const back = iconAction('send-back', '将对象置于底层', () => stack(false));
  let clipboard, styles;
  const paste = iconAction('paste', '粘贴剪切的对象', () => duplicate(clipboard));
  const styleKeys = ['size','color','font','align','bold','italic','underline','strike','shadow','fill','line',
    'listStyle','valign','textDirection','script','fit','lineSpacing','charSpacing','indent'];
  const styleBrush = iconAction('format-painter', '对象格式刷', () => {
    const target = active();
    if (!target) return;
    if (styles) {
      for (const item of getSelection()) for (const key of styleKeys)
        if (Object.hasOwn(styles, key)) item[key] = styles[key];
      styles = null;
      styleBrush.setAttribute('aria-pressed','false');
      save();
      refresh();
    } else {
      styles = Object.fromEntries(styleKeys.filter(key => Object.hasOwn(target, key)).map(key => [key, target[key]]));
      styleBrush.setAttribute('aria-pressed','true');
      toast('选择目标对象后再次点击格式刷。');
    }
  });
  const remove = iconAction('remove', '删除对象', () => {
    if (!canEdit() || !selection.size) return;
    current().objects = objects().filter(item => !selection.has(item.id));
    selection.clear();
    selected = null;
    save();
    refresh();
  });
  const cut = iconAction('cut', '剪切对象', () => {
    if (!active()) return;
    clipboard = structuredClone(objects().filter(item => selection.has(item.id)));
    remove.click();
  });
  const center = iconAction('align-center', '按画布居中排列对象', () => {
    const object = active();
    if (!object) return;
    const choice = selectField('居中排列', [['both', '水平和垂直'], ['x', '水平'], ['y', '垂直']], 'both');
    editDialog(host, '按画布居中排列对象', [['方向', choice]], () => {
      const group = getSelection();
      if (!group.length || !canEdit()) return;
      const box = extent(group);
      const positions = translateObjects(group, choice.value === 'y' ? 0 : (100-box.width)/2-box.x,
        choice.value === 'x' ? 0 : (100-box.height)/2-box.y);
      group.forEach((item,i) => Object.assign(item,positions[i]));
      save();
      refresh();
    });
  });

  function insert(type) {
    if (objects().length >= 50) return toast('每页最多支持 50 个独立对象。');
    const object = newObject(type);
    add(object);
  }

  function add(object) {
    if (objects().length >= 50) return toast('每页最多支持 50 个独立对象。');
    (current().objects ??= []).push(object);
    selection = new Set([object.id]);
    save();
    refresh();
  }

  function edit(object = active(), inserting = false) {
    if (!object?.id) object = active();
    if (!object) return;
    const label = (inserting ? '插入' : '编辑') + slideObjectNames[object.type];
    const specs = [['x', '横向位置 %', 0, 97], ['y', '纵向位置 %', 0, 97], ['width', '宽度 %', 3, 100],
      ['height', '高度 %', 3, 100], ['rotation', '旋转角度', -360, 360]];
    if (isText(object)) specs.push(['size', '字号', 6, 100], ['charSpacing', '字距（磅）', -3, 24], ['indent', '缩进（磅）', 0, 120]);
    const fields = specs.map(([key, text, min, max]) => {
      const input = field('input', text, String(object[key] ?? 0));
      Object.assign(input, { type: 'number', min: String(min), max: String(max), step: 'any', required: true });
      return [key, text, input];
    });
    if (isText(object)) {
      const input = field('textarea', '文本框文字', object.text);
      input.maxLength = 3000;
      fields.unshift(['text', '文本框文字', input]);
      fields.push(['font', '字体', selectField('对象字体', [['', '跟随母版'], ...slideFonts.map(font => [font, font])], object.font ?? '')],
        ['align', '对齐', selectField('文字对齐', [['left', '左对齐'], ['center', '居中'], ['right', '右对齐'], ['justify', '两端对齐']], object.align ?? 'left')],
        ['valign', '垂直对齐', selectField('垂直对齐', [['top', '顶端'], ['mid', '居中'], ['bottom', '底端']], object.valign ?? 'top')],
        ['textDirection', '文字方向', selectField('文字方向', [['horizontal', '横排'], ['vertical', '竖排']], object.textDirection ?? 'horizontal')],
        ['listStyle', '列表', selectField('列表样式', [['', '普通文字'], ['bullet', '项目符号'], ['number', '编号列表']], object.listStyle ?? '')],
        ['script', '上标和下标', selectField('上标和下标', [['', '普通'], ['super', '上标'], ['sub', '下标']], object.script ?? '')],
        ['lineSpacing', '行距', selectField('行距', [1, 1.15, 1.2, 1.5, 2, 3].map(n => [String(n), String(n) + ' 倍']), String(object.lineSpacing ?? 1.2))],
        ['fit', '文字适应方式', selectField('文字适应方式', [['none', '固定字号'], ['shrink', '溢出时缩小文字'], ['resize', '调整文本框以容纳文字']], object.fit ?? 'none')]);
      for (const [key, description] of [['bold', '加粗'], ['italic', '斜体'], ['underline', '下划线'], ['strike', '删除线'], ['shadow', '文字阴影']]) {
        const input = field('input', description);
        input.type = 'checkbox';
        input.checked = Boolean(object[key]);
        fields.push([key, description, input]);
      }
    } else if (Object.hasOwn(slideShapes, object.type)) {
      fields.unshift(['type', '形状类型', selectField('形状类型', Object.entries(slideShapes), object.type)]);
    }
    for (const [key, text] of isText(object) ? [['color', '文字颜色']] :
      Object.hasOwn(slideShapes, object.type) || ['diagram', 'smartart'].includes(object.type) ? [['fill', '填充颜色'], ['line', '轮廓颜色']] : []) {
      const color = field('input', text);
      color.type = 'color';
      color.value = object[key];
      fields.push([key, text, color]);
    }
    const entries = fields.map(([, name, input]) => [name, input]);
    const data = field('textarea', '对象数据');
    const name = field('input', '对象名称', object.name ?? '');
    const url = field('input', '对象超链接', object.url ?? '');
    const jumpTo = selectField('单击后跳到幻灯片', [['', '不跳转'], ...getDeck().slides
      .filter(slide => slide !== current()).map(slide => [slide.id, slide.title || '第 ' + (getDeck().slides.indexOf(slide) + 1) + ' 页'])], object.actionSlide ?? '');
    let kind;
    if (object.type === 'table') {
      data.value = object.rows?.map(row => row.join('\t')).join('\n') ?? '项目\t进度\n事项 A\t已完成';
      const header = field('input', '首行为表头'); header.type = 'checkbox'; header.checked = object.header !== false;
      fields.push(['header', '首行为表头', header]);
      entries.unshift(['表格数据（用 Tab 或逗号分列）', data], ['首行为表头', header]);
    } else if (object.type === 'chart') {
      data.value = object.points?.map(item => item.label + '\t' + item.value).join('\n') ?? '第一季度\t8\n第二季度\t13\n第三季度\t16';
      kind = selectField('图表类型', Object.entries(sheetChartTypes), object.chartType ?? 'column');
      entries.unshift(['图表名称', name], ['图表类型', kind], ['数据（分类、数值各一列）', data]);
    } else if (object.type === 'diagram') {
      data.value = object.labels?.join('\n') ?? '开始\n执行\n完成';
      kind = selectField('结构图类型', Object.entries(slideDiagramKinds), object.diagramType ?? 'process');
      entries.unshift(['结构图类型', kind], ['每行一个节点', data]);
    } else if (object.type === 'smartart') {
      data.value = smartArtText(object.diagramNodes ?? []) || '项目\n  计划\n  执行\n    交付';
      data.maxLength = 4800;
      data.setAttribute('aria-label', 'SmartArt 节点大纲');
      kind = selectField('SmartArt 布局', Object.entries(smartArtLayouts), object.diagramType ?? 'hierarchy');
      const exportMode = selectField('SmartArt 导出方式', [['group', '保留布局 · 可编辑图组'], ['native', '原生 SmartArt · 由 PowerPoint 排版']],
        object.nativeSmartArt === true ? 'native' : 'group');
      fields.push(['nativeSmartArt', '导出方式', exportMode]);
      const sample = el('div', 'slide-smartart-preview');
      const update = () => {
        sample.replaceChildren();
        const diagramNodes = smartArtOutline(data.value);
        if (diagramNodes) drawDiagram(sample, { ...object, diagramNodes, diagramType: kind.value });
      };
      kind.addEventListener('change', update);
      data.addEventListener('input', update);
      data.addEventListener('keydown', event => {
        if (event.key !== 'Tab' || event.shiftKey) return;
        event.preventDefault();
        data.setRangeText('  ', data.selectionStart, data.selectionEnd, 'end');
        update();
      });
      update();
      entries.unshift(['布局', kind], ['节点大纲（每行一个节点，用空格缩进）', data], ['预览', sample], ['导出方式', exportMode]);
    } else if (object.type === 'formula') {
      data.value = object.latex ?? formulaPresets.fraction[1];
      data.setAttribute('aria-label', 'LaTeX 公式');
      data.maxLength = 1800;
      const examples = selectField('公式示例', [['', '选择示例'], ...Object.entries(formulaPresets).map(([key, item]) => [key, item[0]])], '');
      const sample = el('div', 'slide-formula-preview');
      const drawFormula = () => {
        try { sample.innerHTML = renderFormula(data.value); }
        catch { sample.textContent = '检查公式语法后预览。'; }
      };
      examples.addEventListener('change', () => { if (examples.value) data.value = formulaPresets[examples.value][1]; drawFormula(); });
      data.addEventListener('input', drawFormula);
      drawFormula();
      entries.unshift(['公式示例', examples], ['LaTeX 公式', data], ['公式预览', sample]);
    }
    if (!['audio', 'video', 'attachment'].includes(object.type)) entries.push(['超链接', url], ['单击动作', jumpTo]);
    editDialog(host, label, entries, () => {
      const href = officeLink(url.value);
      if (url.value.trim() && !href) return '请输入完整的 HTTP、HTTPS 或 mailto 链接。';
      if (href && jumpTo.value) return '请在超链接和幻灯片跳转中选择一项。';
      const rows = data.value.trim().split(/\r?\n/).filter(line => line.trim()).map(line => line.split(line.includes('\t') ? '\t' : /[，,]/).map(cell => cell.trim().slice(0, 120)));
      if (object.type === 'table') {
        if (!rows.length || rows.length > 15 || rows.some(row => row.length !== rows[0].length) || rows[0].length > 10) return '请输入列数一致的数据，支持 1–15 行、1–10 列。';
        object.rows = rows;
      } else if (object.type === 'chart') {
        if (!rows.length || rows.length > 30 || rows.some(row => row.length !== 2 || !row[1] || !Number.isFinite(Number(row[1])))) return '请输入 1–30 组分类和数值。';
        const points = rows.map(([label, value]) => ({ label, value: Number(value) }));
        if (kind.value === 'pie' && (points.some(item => item.value < 0) || !points.some(item => item.value > 0))) return '饼图需要非负数值，且至少有一个正数。';
        Object.assign(object, { name: name.value.trim().slice(0, 100) || '数据图表', chartType: kind.value, points });
      } else if (object.type === 'diagram') {
        const labels = data.value.split(/\r?\n/).map(line => line.trim().slice(0, 32)).filter(Boolean);
        if (labels.length < 2 || labels.length > 8) return '请输入 2–8 个节点。';
        Object.assign(object, { labels, diagramType: kind.value });
      } else if (object.type === 'smartart') {
        const diagramNodes = smartArtOutline(data.value);
        if (!diagramNodes) return '请输入 1–40 个节点，最多 8 层。';
        Object.assign(object, { diagramNodes, diagramType: kind.value });
      } else if (object.type === 'formula') {
        try { renderFormula(data.value); }
        catch { return '公式无效，请检查 LaTeX 语法。'; }
        object.latex = data.value.trim();
      }
      for (const [key, , input] of fields) object[key] = input.type === 'number' ? input.valueAsNumber :
        input.type === 'checkbox' ? input.checked : key === 'nativeSmartArt' ? input.value === 'native' : input.value;
      object.url = href;
      object.actionSlide = jumpTo.value;
      object.x = Math.min(object.x, 100 - object.width);
      if (object.fit === 'resize' && isText(object) && object.textDirection !== 'vertical') {
        const lines = object.text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil([...line].length * object.size / 9.6 / object.width)), 0);
        object.height = clamp(lines * object.size * Number(object.lineSpacing || 1.2) / 5.4, 3, 100);
      }
      object.y = Math.min(object.y, 100 - object.height);
      if (inserting) add(object);
      else { save(); refresh(); }
    });
  }

  function stack(onTop) {
    const list = objects();
    const picked = list.filter(item => selection.has(item.id));
    const remaining = list.filter(item => !selection.has(item.id));
    if (!picked.length || !remaining.length) return;
    current().objects = onTop ? [...remaining,...picked] : [...picked,...remaining];
    save();
    refresh();
  }

  function editMotion() {
    const object = active();
    if (!object) return;
    const animation = object.animation;
    const effect = selectField('入场效果', Object.entries(slideAnimations), animation?.effect ?? 'none');
    const delay = field('input', '延迟毫秒', String(animation?.delay ?? 0));
    const duration = field('input', '时长毫秒', String(animation?.duration ?? 500));
    const start = selectField('动画开始方式', [['with', '与上一动画同时'], ['after', '上一动画之后'], ['click', '单击时']], animation?.start ?? 'with');
    const direction = selectField('动画方向', Object.entries(slideDirections), animation?.direction ?? 'left');
    Object.assign(delay, { type: 'number', min: '0', max: '15000', step: '50', required: true });
    Object.assign(duration, { type: 'number', min: '100', max: '5000', step: '50', required: true });
    editDialog(host, '编辑对象动画', [['入场效果', effect], ['开始方式', start], ['方向', direction], ['入场延迟（毫秒）', delay], ['动画时长（毫秒）', duration]], () => {
      if (effect.value === 'number' && (!isText(object) || !numericText.test(object.text))) return '动态数字需要含有数字的文本框或艺术字。';
      if (effect.value === 'none') delete object.animation;
      else object.animation = { effect: effect.value, delay: delay.valueAsNumber, duration: duration.valueAsNumber, start: start.value, direction: direction.value };
      save();
      refresh();
    });
  }
  function pane(animations = false) {
    const dialog = el('dialog', 'office-edit-dialog');
    const heading = animations ? '动画窗格' : '选择窗格';
    dialog.setAttribute('aria-label', heading);
    dialog.append(el('h3', '', heading));
    const list = el('div', 'slide-object-pane');
    function render() {
      const items = objects().filter(item => !animations || item.animation).sort((a, b) =>
        animations ? (a.animation.order ?? objects().indexOf(a)) - (b.animation.order ?? objects().indexOf(b)) : 0);
      list.replaceChildren(...items.map((object, index) => {
        const row = el('div', 'office-version-row');
        row.append(action(objectName(object), () => { select(object.id); dialog.close(); }));
        if (animations) {
          row.append(iconAction('up', '将此动画前移', () => {
            if (index === 0) return;
            [items[index - 1], items[index]] = [items[index], items[index - 1]];
            items.forEach((item, position) => { item.animation.order = position; });
            save();
            render();
          }));
        }
        return row;
      }));
      if (!items.length) list.append(el('p', 'office-muted', '此页暂无' + (animations ? '动画' : '独立对象')));
    }
    render();
    dialog.append(list, action('关闭', () => dialog.close()));
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    host.append(dialog);
    dialog.showModal();
  }

  const grip = iconAction('resize-object', '拖动调整对象大小', () => {}, 'slide-resize-grip');
  preview.append(grip);
  function positionGrip() {
    const object = active();
    grip.hidden = !canEdit() || !object || selection.size !== 1 || !!object.rotation;
    if (!grip.hidden) {
      grip.style.left = (object.x + object.width) + '%';
      grip.style.top = (object.y + object.height) + '%';
    }
  }
  function resize(object, width, height, ratio) {
    if (ratio) {
      width = clamp(width,Math.max(3,3*ratio),Math.min(100-object.x,(100-object.y)*ratio));
      height = width / ratio;
    }
    object.width = clamp(width,3,100-object.x);
    object.height = clamp(height,3,100-object.y);
    const target = [...layer.children].find(node => node.dataset.id === object.id);
    if (target) positionObject(target,object);
    positionGrip();
  }
  let sizing;
  grip.addEventListener('pointerdown',event => {
    if (!canEdit() || !active() || event.button !== 0) return;
    const object = active(), bounds = layer.getBoundingClientRect();
    sizing = { object, bounds, id:event.pointerId, x:event.clientX, y:event.clientY, w:object.width,h:object.height };
    grip.setPointerCapture(event.pointerId);
  });
  grip.addEventListener('pointermove',event => {
    if (!sizing || !canEdit() || event.pointerId !== sizing.id || active() !== sizing.object) return;
    const {object,bounds,x,y,w,h} = sizing;
    if (!bounds.width || !bounds.height) return;
    resize(object, w + 100*(event.clientX-x)/bounds.width, h + 100*(event.clientY-y)/bounds.height,
      event.shiftKey ? w/h : undefined);
  });
  const finishResize = () => {
    if (sizing && canEdit() && sizing.object === active() && (sizing.w !== active().width || sizing.h !== active().height)) save();
    sizing = undefined;
  };
  grip.addEventListener('pointerup',finishResize);
  grip.addEventListener('lostpointercapture',finishResize);
  grip.addEventListener('keydown',event => {
    if (!canEdit() || !active() || !['ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const object = active();
    const step = event.shiftKey ? 5 : 1;
    resize(object,object.width+step*((event.key === 'ArrowRight')-(event.key === 'ArrowLeft')),
      object.height+step*((event.key === 'ArrowDown')-(event.key === 'ArrowUp')));
    save('resize:' + object.id);
  });

  function select(id) {
    setSelection(id ? [id] : []);
  }

  function setSelection(ids) {
    const available = new Set(objects().map(item => item.id));
    selection = new Set(ids.filter(id => available.has(id)));
    selected = [...selection].at(-1);
    for (const node of layer.children) node.setAttribute('aria-pressed',String(selection.has(node.dataset.id)));
    const n = selection.size;
    properties.disabled = motion.disabled = n !== 1;
    remove.disabled = cut.disabled = center.disabled = !n;
    styleBrush.disabled = !n || n > 1 && !styles;
    paste.disabled = !clipboard || objects().length + clipboard.length > 50;
    saveAttachment.disabled = n !== 1 || active()?.type !== 'attachment';
    motionRemove.disabled = !getSelection().some(item => item.animation);
    motion.setAttribute('aria-pressed', String(Boolean(active()?.animation)));
    copy.disabled = !n || objects().length + n > 50;
    front.disabled = !n || objects().slice(-n).every(item => selection.has(item.id));
    back.disabled = !n || objects().slice(0,n).every(item => selection.has(item.id));
    grouping.sync();
    sequence.disabled = !n;
    positionGrip();
  }

  function toggle(id) {
    if (!selection.delete(id)) selection.add(id);
    setSelection([...selection]);
  }
  function originals() {
    return getSelection().map(({x,y,id,width,height}) => ({x,y,id,width,height}));
  }
  function moveGroup(origins,dx,dy) {
    const positions = translateObjects(origins,dx,dy);
    const elements = new Map([...layer.children].map(node => [node.dataset.id,node]));
    origins.forEach((item,i) => {
      const object = objects().find(obj => obj.id === item.id);
      const button = elements.get(item.id);
      if (object && button) {
        Object.assign(object,positions[i]);
        positionObject(button,object);
      }
    });
    positionGrip();
  }

  function refresh() {
    if (selectionSlide !== current().id) {
      selection.clear();
      selectionSlide = current().id;
    }
    renderSlideObjects(layer, current(), (object, label) => {
      const node = action('', event => {
        if (event.detail === 0) {
          if (grouping.toggle(event)) toggle(object.id);
          else select(object.id);
        }
      }, 'slide-object slide-object-editable');
      node.setAttribute('aria-label', label);
      node.title = label;
      node.dataset.id = object.id;
      node.addEventListener('dblclick', () => { if (canEdit()) { select(object.id); edit(); } });
      contextActions(node, () => {
        if (!selection.has(object.id)) select(object.id);
        const run = fn => canEdit() ? () => {
          if (node.isConnected && canEdit()) fn();
        } : null;
        return {
          editObject: run(() => { select(object.id); edit(); }),
          selectObjects: () => setSelection(objects().map(item => item.id)),
          copyObject: copy.disabled ? null : run(() => copy.click()),
          removeObject: run(() => remove.click()),
        };
      });
      let drag;
      node.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !canEdit()) return;
        const modify = grouping.toggle(event);
        const collapse = !modify && selection.has(object.id) && selection.size > 1;
        if (modify) toggle(object.id);
        else if (!collapse) select(object.id);
        if (!selection.has(object.id)) return;
        const rect = layer.getBoundingClientRect();
        drag = { id:event.pointerId, x:event.clientX, y:event.clientY, origins:originals(), collapse,
          width:rect.width, height:rect.height };
        node.setPointerCapture(event.pointerId);
      });
      node.addEventListener('pointermove', event => {
        if (!drag || event.pointerId !== drag.id || !drag.width || !drag.height || !canEdit()) return;
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
        if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
        drag.moved = true;
        const precision = getView()?.snap ? 2 : .1;
        const anchor = drag.origins.find(item => item.id === object.id);
        const snap = (v,delta,extent) => Math.round((v + delta / extent * 100) / precision) * precision - v;
        moveGroup(drag.origins,snap(anchor.x,dx,drag.width),snap(anchor.y,dy,drag.height));
      });
      const complete = () => {
        if (drag && node.isConnected && canEdit()) {
          if (drag.moved) save();
          else if (drag.collapse) select(object.id);
        }
        drag = null;
      };
      node.addEventListener('pointerup',complete);
      node.addEventListener('lostpointercapture',complete);
      node.addEventListener('keydown',event => {
        if (!canEdit() || event.isComposing || event.altKey) return;
        if (event.ctrlKey || event.metaKey) {
          const key = event.key.toLowerCase();
          if (!['a','d','x','v'].includes(key)) return;
          event.preventDefault();
          if (key === 'a') setSelection(objects().map(item => item.id));
          else ({ d:copy, x:cut, v:paste })[key].click();
          return;
        }
        if (event.key === 'Escape') { event.preventDefault(); select(null); return; }
        if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove.click(); return; }
        if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        if (!selection.has(object.id)) select(object.id);
        const amount = event.shiftKey ? 5 : 1;
        const dx = event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : 0;
        const dy = event.key === 'ArrowUp' ? -amount : event.key === 'ArrowDown' ? amount : 0;
        moveGroup(originals(),dx,dy);
        save('move:' + [...selection].join(','));
      });
      return node;
    });
    setSelection([...selection]);
  }

  return { refresh, alignment:grouping.groups,
    basic: toolGroup(shape.control, addText, addArt, symbols.control),
    insert: toolGroup(addTable, addChart, addSmartArt, addDiagram, addPicture, imageInput, addMedia, mediaInput),
    artwork: toolGroup(addCapture, ink, addFormula, attachment, attachInput, saveAttachment),
    arrange: toolGroup(properties, copy, front, back, remove, iconAction('layers', '选择窗格', () => pane())),
    formatting: toolGroup(cut, paste, styleBrush, center),
    animation: toolGroup(motion, sequence, brush, motionRemove, iconAction('animation-panel', '动画窗格', () => pane(true))),
  };
}

export function animateSlideObjects(layer, slide, offset, reduced) {
  const fade = [{ opacity: 0 }, { opacity: 1 }];
  const effects = {
    appear: [{ opacity: 0, offset: 0 }, { opacity: 0, offset: .999 }, { opacity: 1 }],
    fade, number: fade,
    wipe: [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0)' }],
    fly: [{ translate: '-48% 0', opacity: 0 }, { translate: '0 0', opacity: 1 }],
    slow: [{ translate: '-18% 0', opacity: 0 }, { translate: '0 0', opacity: 1 }],
    stairs: Array.from({ length: 9 }, (_, step) => {
      const points = [[0, 0], [100, 0], ...Array.from({ length: 9 }, (__, i) => [100 - 12.5 * i,
        clamp((step - 4 + i * .9) * 19, 0, 100)]), [0, 0]];
      return { clipPath: 'polygon(' + points.map(([x, y], index) => x + '% ' +
        (index < 2 || index === points.length - 1 || step === 0 ? 0 : step === 8 ? 100 : y) + '%').join(',') + ')' };
    }),
    blinds: [{ clipPath: 'inset(50% 0)' }, { clipPath: 'inset(0)' }],
    box: [{ scale: '.2', opacity: 0 }, { scale: '1', opacity: 1 }],
    diamond: [{ clipPath: 'polygon(50% 50%,50% 50%,50% 50%,50% 50%)' }, { clipPath: 'polygon(50% -50%,150% 50%,50% 150%,-50% 50%)' }],
    wheel: [{ rotate: '-150deg', opacity: 0 }, { rotate: '0deg', opacity: 1 }],
  };
  const queue = [];
  const animations = (slide.objects ?? []).flatMap((object, index) => object.animation && effects[object.animation.effect] ?
    [{ animation: object.animation, node: layer.children[index], order: object.animation.order ?? index }] : []).sort((a, b) => a.order - b.order);
  let end = offset, start = offset, group;
  for (const { animation, node } of animations) {
    const direction = animation.direction;
    let frames = effects[animation.effect];
    if (['fly', 'slow'].includes(animation.effect)) {
      const distance = animation.effect === 'slow' ? '18%' : '48%';
      frames = [{ translate: ({ right: distance + ' 0', up: '0 ' + distance, down: '0 -' + distance })[direction] ?? '-' + distance + ' 0', opacity: 0 }, frames[1]];
    }
    if (animation.effect === 'wipe') frames = [{ clipPath: 'inset(' + (({ right: '0 0 0 100%', up: '100% 0 0 0', down: '0 0 100% 0' })[direction] ?? '0 100% 0 0') + ')' }, frames[1]];
    const duration = reduced || animation.effect === 'appear' ? 1 : animation.duration;
    if (animation.start === 'click') {
      const steps = [];
      queue.push(() => { for (const step of steps) step(); });
      group = steps;
      start = end = 0;
    }
    const time = (animation.start === 'after' ? end : start) + (animation.delay || 0);
    end = Math.max(end, time + duration);
    if (animation.start === 'after') start = time;
    const play = () => {
      node.style.visibility = '';
      const text = node.firstChild?.nodeType === Node.TEXT_NODE ? node.firstChild : node.querySelector('sup,sub')?.firstChild;
      if (!reduced && animation.effect === 'number' && animateNumber(text, time, duration)) return;
      node.animate(reduced ? fade : frames, { duration, delay: time, fill: 'backwards',
        easing: animation.effect === 'stairs' ? 'steps(8, end)' : 'ease-out' });
    };
    if (group) {
      node.style.visibility = 'hidden';
      group.push(play);
    } else play();
  }
  return queue;
}

function animateNumber(node, delay, duration) {
  if (node?.nodeType !== Node.TEXT_NODE) return false;
  const original = node.data;
  const match = numericText.exec(original);
  if (!match) return false;
  const [, prefix, digits, suffix] = match;
  const value = Number(digits.replaceAll(',', ''));
  if (!Number.isFinite(value)) return false;
  const precision = Math.min(12, digits.split('.')[1]?.length ?? 0);
  const format = new Intl.NumberFormat('en-US', { useGrouping: digits.includes(','),
    minimumFractionDigits: precision, maximumFractionDigits: precision, signDisplay: digits.startsWith('+') ? 'always' : 'auto' });
  const start = performance.now() + delay;
  function tick(now) {
    if (!node.isConnected) return;
    const amount = clamp((now - start) / duration, 0, 1);
    node.data = amount >= 1 ? original : prefix + format.format(value * amount) + suffix;
    if (amount < 1) requestAnimationFrame(tick);
  }
  tick(performance.now());
  return true;
}
