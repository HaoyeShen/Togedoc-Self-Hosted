import mammoth from "mammoth";
import { imageSize } from "image-size";
import XLSX from "xlsx";
import JSZip from "jszip";
import { readZipText } from "./zip-safe.mjs";
import { XMLParser } from "fast-xml-parser";
import { Window } from 'happy-dom';
import pptxgen from "pptxgenjs";
import { boardContent } from './board-model.mjs';
import { exportWord, restoreWordPackage } from './word-package.mjs';
import { generateJSON } from "@tiptap/html/server";
import { posix } from 'node:path';
import MarkdownIt from 'markdown-it';
import { wordExtensions } from './word-schema.mjs';
import { calculate } from './formula.mjs';
import { embeddedImage, formats, generationData, limits, mindBorders, mindCard, mindBounds, mindConnector, mindFrames, mindLayouts, mindMarkers, mindShapes, mindThemes, officeLink, sheetName, slideLayouts, validColor } from './model.mjs';
import { cellRange } from './sheet-tools.mjs';
import { prepareSheetView } from './sheet-styles.mjs';
import { exportSheetSettings, importSheetSettings } from './sheet-xlsx.mjs';
import { clamp, slideImageFrame, slideDimensions, slideFonts, slideObject, slideObjectNames, slideShapes } from './slide-model.mjs';
import { finishSlidePackage, nativeGraphicData, putSlideObject, readSlidePackage, readTransition } from './slide-package.mjs';
import { readSlideTiming } from './slide-timing.mjs';
import { readOlePackage } from './slide-attachments.mjs';
import { readSmartArt, validSmartArt } from './slide-smartart.mjs';
import { pageMaster } from './slide-masters.mjs';
import { sectionModes, wordPageSettings, wordPaperSizes } from './word-pages.mjs';
import { exportXmind, importXmind } from './mind-xmind.mjs';

// Match CSS object-fit: contain. Use the same units as the supplied slide
// dimensions (inches on export, EMU when comparing with an imported shape).
function picturePlacement(image, slide, width, height) {
  const f = slideImageFrame(slide);
  const fw = width*f.imageWidth/100, fh = height*f.imageHeight/100;
  let w=fw, h=fh;
  try {
    const size=imageSize(Buffer.from(image.slice(image.indexOf(',')+1),'base64'));
    if (size.width>0 && size.height>0) {
      const scale=Math.min(fw/size.width,fh/size.height);
      w=size.width*scale;
      h=size.height*scale;
    }
  } catch { /* Retain the bounding box for unsupported raster encodings. */ }
  return {x:width*f.imageX/100+(fw-w)/2,y:height*f.imageY/100+(fh-h)/2,w,h};
}

function readPictureFrame(tag, image, saved, width, height) {
  const transform=tag?.['p:spPr']?.['a:xfrm'];
  const off=transform?.['a:off'], ext=transform?.['a:ext'];
  const x=Number(off?.['@_x']), y=Number(off?.['@_y']), w=Number(ext?.['@_cx']), h=Number(ext?.['@_cy']);
  if (![x,y,w,h].every(Number.isFinite) || w<=0 || h<=0 || width<=0 || height<=0)
    return saved ? slideImageFrame(saved) : {};
  // Keep the original floating-point container unless the picture was moved
  // externally. A native editor rounds coordinates to integer EMUs.
  if (saved) {
    const expected=picturePlacement(image,saved,width,height);
    if (Math.max(Math.abs(x-expected.x),Math.abs(y-expected.y),Math.abs(w-expected.w),Math.abs(h-expected.h))<=2)
      return slideImageFrame(saved);
  }
  return slideImageFrame({ imageX:x*100/width, imageY:y*100/height,
    imageWidth:w*100/width, imageHeight:h*100/height });
}

const markdown = new MarkdownIt({ html: false }).disable('image');

export function generatedFile(type, output) {
  if (!Object.hasOwn(formats, type)) throw new Error('请选择支持的文档类型。');
  const generated = generationData(type, output);
  if (type === 'word') {
    return { name: generated.name, content: generateJSON(markdown.render(generated.markdown), wordExtensions) };
  }
  return generated;
}
async function importFile(buffer, filename) {
  const ext = filename.split(".").pop()?.toLowerCase();
  if (ext === 'py') {
    const source = new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/\r\n?/g, '\n');
    if (source.includes('\0')) throw Error('请选择 UTF-8 编码的 Python 源文件。');
    return { type: 'python', content: { source } };
  }
  if (ext === "docx") {
    const restored = await restoreWordPackage(buffer);
    if (restored) return { type: 'word', content: restored };
    const pages = await importWordPages(buffer);
    const result = await mammoth.convertToHtml({ buffer: pages?.buffer ?? buffer },
      { styleMap: ["br[type='page'] => br[data-word-page-break='true']"] });
    const html = result.value.replace(/<p>(<br data-word-page-break="true"\s*\/?>)<\/p>/g, '$1')
      .replace(/<br data-word-page-break="true"\s*\/?>/g, '<hr data-word-page-break="true" />');
    const content = generateJSON(restoreFootnotes(html), wordExtensions);
    if (pages) {
      content.pageSettings = pages.sections[0].settings;
      for (const [index, node] of (content.content ?? []).entries()) {
        const tag = node.type === 'paragraph' && node.content?.length === 1 && node.content[0].text;
        const next = tag && pages.markers.get(tag);
        if (next) content.content[index] = { type: 'wordBlock', attrs: { kind: 'section', mode: next.mode, settings: next.settings } };
      }
    }
    return {
      type: "word",
      content,
      notice: "已导入文档文字、常用页面设置、表格和图片。复杂版式可能与原文件不同。"
    };
  }
  if (ext === "txt" || ext === "md")
    return {
      type: "word",
      content: {
        type: "doc",
        content: buffer.toString("utf8").split("\n").map((text) => ({
          type: "paragraph",
          ...text ? { content: [{ type: "text", text }] } : {}
        }))
      }
    };
  if (["xlsx", "xls", "csv"].includes(ext || "")) {
    const book = XLSX.read(buffer, { type: "buffer", cellStyles: true, cellNF: true });
    if (!book.SheetNames.length || book.SheetNames.length > limits.sheets) throw Error("工作簿需要 1–30 张工作表。");
    const sheets = book.SheetNames.map((name) => {
      const ws = book.Sheets[name], cells = {}, kinds = {}, numberFormats = {}, notes = {};
      const range = XLSX.utils.decode_range(ws["!ref"] || "A1");
      if (range.e.r >= 1e3 || range.e.c >= 100)
        throw Error(
          "当前版本支持每张工作表最多 1000 行、100 列，请缩小表格后导入。"
        );
      Object.keys(ws).filter((k) => !k.startsWith("!")).forEach((k) => {
        cells[k] = ws[k].f ? "=" + ws[k].f : String(ws[k].v ?? "");
        if (!ws[k].f && ["s", "b"].includes(ws[k].t)) kinds[k] = ws[k].t;
        if (typeof ws[k].z === 'string' && ws[k].z !== 'General' && ws[k].z.length <= 128) numberFormats[k] = ws[k].z;
        const note = ws[k].c?.map(comment => comment.t).filter(Boolean).join('\n');
        if (note) notes[k] = note;
      });
      return {
        name,
        cells,
        kinds,
        numberFormats,
        notes,
        rows: Math.min(1e3, Math.max(40, range.e.r + 5)),
        columns: Math.min(100, Math.max(12, range.e.c + 2)),
        styles: {}
      };
    });
    if (ext === 'xlsx') await importSheetSettings(buffer, sheets);
    return {
      type: "sheet",
      content: { ...sheets[0], extraSheets: sheets.slice(1) },
      notice: "已导入所有工作表的数据与公式。宏、图表和复杂格式暂不支持。"
    };
  }
  if (ext === "pptx") {
    return importSlides(buffer);
  }
  if (ext === 'xmind') return importXmind(buffer);
  if (ext === "json") {
    const value = JSON.parse(buffer.toString("utf8"));
    if (value?.app === 'Togedoc' && value.type === 'board')
      return { type: 'board', content: boardContent(value.content) };
    const content = value.content || value;
    if (!Array.isArray(content.nodes) || !content.nodes.length || content.nodes.length > 500)
      throw Error(
        "请选择有效的 Togedoc 思维导图 JSON 文件（最多 500 个节点）。"
      );
    const ids = new Set(content.nodes.map((n) => n.id));
    for (const n of content.nodes)
      if (typeof n.id !== "string" || typeof n.label !== "string" || !Number.isFinite(n.x) || !Number.isFinite(n.y) || Math.abs(n.x) > 150000 || Math.abs(n.y) > 150000 || !/^#[0-9a-f]{6}$/i.test(n.color) || n.parent !== null && !ids.has(n.parent))
        throw Error("思维导图节点格式无效。");
    for (const n of content.nodes) {
      const seen = /* @__PURE__ */ new Set();
      let current = n;
      while (current) {
        if (seen.has(current.id)) throw Error("思维导图不能包含循环引用。");
        seen.add(current.id);
        current = content.nodes.find((p) => p.id === current.parent);
      }
    }
    if (ids.size !== content.nodes.length || content.nodes.filter((n) => n.parent === null).length !== 1)
      throw Error("思维导图需要一个中心主题和唯一的节点编号。");
    const shiftX = Math.max(0, 28 - Math.min(...content.nodes.map(node => node.x)));
    const shiftY = Math.max(0, 28 - Math.min(...content.nodes.map(node => node.y)));
    const nodes = content.nodes.map(({ id, label, x, y, color, parent, marker, note, url, tag, image, fill, border, shape, boundary, summary, task, branchOrder }) =>
      ({ id, label: label.slice(0, 180), x: x + shiftX, y: y + shiftY, color, parent,
        ...(['todo', 'doing', 'done'].includes(task) ? { task } : {}),
        ...(Number.isInteger(branchOrder) && branchOrder >= 0 && branchOrder < limits.nodes ? { branchOrder } : {}),
        ...(Object.hasOwn(mindMarkers, marker) ? { marker } : {}),
        ...(typeof note === 'string' && note ? { note: note.slice(0, 2000) } : {}),
        ...(typeof tag === 'string' && tag ? { tag: tag.slice(0, 24) } : {}),
        ...(typeof summary === 'string' && summary ? { summary: summary.slice(0, 80) } : {}),
        ...(validColor(fill, '') ? { fill } : {}),
        ...(boundary === true ? { boundary } : {}),
        ...(embeddedImage(image) ? { image } : {}),
        ...(Object.hasOwn(mindShapes, shape) ? { shape } : {}),
        ...(Object.hasOwn(mindBorders, border) ? { border } : {}),
        ...(officeLink(url) ? { url: officeLink(url) } : {}) }));
    const relations = Array.isArray(content.relations) ? content.relations.slice(0, limits.nodes).flatMap(relation =>
      relation && relation.from !== relation.to && ids.has(relation.from) && ids.has(relation.to) ?
        [{ from: relation.from, to: relation.to, label: typeof relation.label === 'string' ? relation.label.slice(0, 60) : '' }] : []) : [];
    return { type: 'mind', content: { nodes, relations,
      ...(validColor(content.background, '') ? { background: content.background } : {}),
      ...(Object.hasOwn(mindLayouts, content.layout) ? { layout: content.layout } : {}),
      ...(Object.hasOwn(mindThemes, content.theme) ? { theme: content.theme } : {}) } };
  }
  throw Error(
    "支持导入 .docx、.pptx、.xlsx、.xls、.csv、.txt、.md、.py、.xmind 和白板或思维导图 .json 文件。"
  );
}
function restoreFootnotes(html) {
  if (!html.includes('id="footnote-ref-')) return html;
  const window = new Window({ settings: {
    enableJavaScriptEvaluation: false, disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true,
    enableCSSFileLoading: false, disableCSSFileLoading: true, enableImageFileLoading: false,
    enableFileSystemHttpRequests: false, enableIframePageLoading: false, disableIframePageLoading: true,
    navigation: { disableMainFrameNavigation: true, disableChildFrameNavigation: true, disableChildPageNavigation: true },
  } });
  try {
    const root = window.document.createElement('div');
    root.innerHTML = html;
    for (const anchor of root.querySelectorAll('sup > a[id^="footnote-ref-"]')) {
      const target = anchor.getAttribute('href');
      if (!/^#footnote-\d+$/.test(target)) continue;
      const note = root.querySelector(target);
      if (!note) continue;
      const body = note.cloneNode(true);
      for (const backlink of body.querySelectorAll('a[href^="#footnote-ref-"]')) backlink.remove();
      const parts = Array.from(body.querySelectorAll('p'));
      const text = (parts.length ? parts.map(part => (part.textContent || '').trim()).join('\n') : (body.textContent || '').trim()).slice(0, 2000);
      const ref = window.document.createElement('sup');
      ref.setAttribute('data-footnote-id', crypto.randomUUID());
      ref.setAttribute('data-footnote-text', text);
      const wrapper = anchor.parentElement;
      const before = wrapper.cloneNode(false), after = wrapper.cloneNode(false);
      while (wrapper.firstChild !== anchor) before.append(wrapper.firstChild);
      while (anchor.nextSibling) after.append(anchor.nextSibling);
      wrapper.replaceWith(...[before, ref, after].filter(node => node === ref || node.hasChildNodes()));
    }
    for (const note of root.querySelectorAll('li[id^="footnote-"]')) {
      const container = note.parentElement;
      note.remove();
      if (!container.children.length) container.remove();
    }
    return root.innerHTML;
  } finally {
    void window.happyDOM?.close?.();
  }
}

async function importWordPages(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const parser = new XMLParser({ ignoreAttributes: false, parseTagValue: false });
  const read = async path => readZipText(zip, path, 25_000_000);
  const [source, rels, documentSettings] = await Promise.all(
    ['word/document.xml', 'word/_rels/document.xml.rels', 'word/settings.xml'].map(read));
  const document = parser.parse(source)?.['w:document'];
  const body = document?.['w:body'];
  if (!body?.['w:sectPr']) return null;
  const relationships = parser.parse(rels)?.Relationships?.Relationship;
  const list = value => value == null ? [] : Array.isArray(value) ? value : [value];
  const enabled = tag => tag !== undefined && !['0', 'false', 'off'].includes(tag?.['@_w:val']);
  const evenDifferent = enabled(parser.parse(documentSettings)?.['w:settings']?.['w:evenAndOddHeaders']);
  async function part(section, type, variant, previous) {
    const id = list(section['w:' + type + 'Reference']).find(ref => ref['@_w:type'] === variant)?.['@_r:id'];
    if (!id) return previous ?? { text: '', page: false, watermark: '' };
    const target = list(relationships).find(rel => rel['@_Id'] === id && rel['@_TargetMode'] !== 'External')?.['@_Target'];
    const xml = await read(archivePath('word/document.xml', target));
    const page = /<w:instrText(?:\s[^>]*)?>\s*PAGE\s*<\/w:instrText>|w:instr="\s*PAGE\s*"/.test(xml);
    const decode = value => value.replace(/&(amp|lt|gt|quot|apos);/g, (_, entity) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[entity]);
    const withoutFields = xml.replace(/<w:r(?:\s[^>]*)?>\s*<w:fldChar\s+w:fldCharType="begin"\s*\/\s*>[\s\S]*?<w:fldChar\s+w:fldCharType="end"\s*\/\s*>\s*<\/w:r>/g, '')
      .replace(/<w:fldSimple\b[^>]*>[\s\S]*?<\/w:fldSimple>/g, '');
    const tokens = [...withoutFields.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map(match =>
      decode(match[1]));
    return { text: tokens.join('').trimEnd(), page, watermark: decode(/<v:textpath\b[^>]*\bstring="([^"]*)"/.exec(xml)?.[1] ?? '') };
  }
  const breaks = [];
  const stamp = 'HarnessSection' + crypto.randomUUID().replaceAll('-', '');
  const patched = source.replace(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g, paragraph => {
    if (!/<w:pPr(?:\s[^>]*)?>[\s\S]*?<w:sectPr\b/.test(paragraph) || breaks.length >= 199) return paragraph;
    const section = parser.parse(paragraph)?.['w:p']?.['w:pPr']?.['w:sectPr'];
    if (!section) return paragraph;
    const tag = stamp + breaks.length;
    breaks.push({ section, tag });
    return paragraph + '<w:p><w:r><w:t>' + tag + '</w:t></w:r></w:p>';
  });
  const sections = [], markers = new Map();
  let prior = [];
  for (const section of [...breaks.map(item => item.section), body['w:sectPr']]) {
    const dims = section['w:pgSz'];
    const orientation = dims?.['@_w:orient'] === 'landscape' ? 'landscape' : 'portrait';
    const width = Number(dims?.[orientation === 'landscape' ? '@_w:h' : '@_w:w']);
    const height = Number(dims?.[orientation === 'landscape' ? '@_w:w' : '@_w:h']);
    const size = Object.entries(wordPaperSizes).find(([, s]) => Math.abs(s.width - width) < 36 && Math.abs(s.height - height) < 36)?.[0];
    const margins = section['w:pgMar'];
    const toMm = side => Math.round(Number(margins?.['@_w:' + side]) / 1440 * 25.4 * 10) / 10;
    const variants = ['default', 'first', 'even'].flatMap(variant => [['header', variant], ['footer', variant]]);
    prior = await Promise.all(variants.map(([type, variant], index) => part(section, type, variant, prior[index])));
    const [header, footer, firstHeader, firstFooter, evenHeader, evenFooter] = prior;
    const start = section['w:pgNumType']?.['@_w:start'];
    const mode = section['w:type']?.['@_w:val'];
    sections.push({ mode: sectionModes.includes(mode) ? mode : 'nextPage', settings: wordPageSettings({
      size, orientation, columns: Number(section['w:cols']?.['@_w:num']),
      top: toMm('top'), right: toMm('right'), bottom: toMm('bottom'), left: toMm('left'), gutter: toMm('gutter'),
      header: header.text, footer: footer.text, pageNumbers: footer.page || firstFooter.page || evenFooter.page,
      firstDifferent: enabled(section['w:titlePg']), firstHeader: firstHeader.text, firstFooter: firstFooter.text,
      evenDifferent, evenHeader: evenHeader.text, evenFooter: evenFooter.text,
      lineNumbers: enabled(section['w:lnNumType']), restartPageNumbers: start !== undefined, pageNumberStart: Number(start),
      vertical: ['tbRl', 'tbRlV'].includes(section['w:textDirection']?.['@_w:val']),
      border: '#' + section['w:pgBorders']?.['w:top']?.['@_w:color'],
      background: '#' + document?.['w:background']?.['@_w:color'], watermark: header.watermark || firstHeader.watermark,
    }) });
  }
  for (const [index, item] of breaks.entries()) markers.set(item.tag, sections[index + 1]);
  if (breaks.length) zip.file('word/document.xml', patched);
  return { sections, markers, buffer: breaks.length ? await zip.generateAsync({ type: 'nodebuffer' }) : buffer };
}

async function importSlides(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const parser = new XMLParser({ ignoreAttributes: false, parseTagValue: false });
  async function xml(path) {
    const text = await readZipText(zip, path, 15_000_000);
    return text ? parser.parse(text) : {};
  }
  const list = value => value == null ? [] : Array.isArray(value) ? value : [value];
  function paragraphs(shape) {
    return list(shape?.['p:txBody']?.['a:p']).map(p => [ ...list(p?.['a:r']), ...list(p?.['a:fld']) ]
      .map(run => typeof run?.['a:t'] === 'object' ? run['a:t']['#text'] : run?.['a:t']).filter(Boolean).join('')).join('\n');
  }
  function textColor(shape) {
    const paragraphs = list(shape?.['p:txBody']?.['a:p']);
    for (const item of paragraphs) {
      for (const run of list(item?.['a:r'])) {
        const color = run?.['a:rPr']?.['a:solidFill']?.['a:srgbClr']?.['@_val'];
        if (color) return validColor('#' + color, '') || undefined;
      }
    }
    return undefined;
  }
  const [presentation, meta] = await Promise.all([xml('ppt/presentation.xml'), readSlidePackage(xml)]);
  const size = presentation['p:presentation']?.['p:sldSz'];
  const slideWidth = Number(size?.['@_cx']) || 12192000, slideHeight = Number(size?.['@_cy']) || 6858000;
  const presentationRels = list((await xml('ppt/_rels/presentation.xml.rels')).Relationships?.Relationship);
  const slideOrder = list(presentation['p:presentation']?.['p:sldIdLst']?.['p:sldId']);
  const ordered = slideOrder.map(id => presentationRels.find(rel => rel['@_Id'] === id['@_r:id'])?.['@_Target'])
    .filter(Boolean).map(path => archivePath('ppt/presentation.xml', path)).filter(path => /^ppt\/slides\/[^/]+\.xml$/.test(path));
  const paths = ordered.length ? ordered : Object.keys(zip.files)
    .filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path))
    .sort((a, b) => Number(a.match(/slide(\d+)/)[1]) - Number(b.match(/slide(\d+)/)[1]));
  if (!paths.length || paths.length > limits.slides) throw Error('演示文稿需要 1–200 页幻灯片。');

  const slides = await Promise.all(paths.map(async (path, index) => {
    const document = (await xml(path))['p:sld'];
    const slide = document?.['p:cSld'];
    const tree = slide?.['p:spTree'];
    const shapeName = shape => shape?.['p:nvSpPr']?.['p:cNvPr']?.['@_name'] ?? '';
    const allShapes = list(tree?.['p:sp']);
    const shapes = allShapes.filter(shape => !['togedoc-brand', 'togedoc-footer'].includes(shapeName(shape)) &&
      !shapeName(shape).startsWith('togedoc-object-'));
    const title = shapes.find(shape => shapeName(shape).startsWith('togedoc-title') ||
      ['title', 'ctrTitle'].includes(shape?.['p:nvSpPr']?.['p:nvPr']?.['p:ph']?.['@_type'])) ?? shapes[0];
    const layout = shapeName(title).slice('togedoc-title-'.length);
    const preferences = Array.isArray(meta.pages) ? meta.pages[index] : null;
    const nativeTransitions = readTransition(document);
    const animations = readSlideTiming(document?.['p:timing']);
    const byPosition = new Map();
    const objects = allShapes.flatMap(shape => {
      const name = shapeName(shape);
      if (!name.startsWith('togedoc-object-')) return [];
      const props = shape['p:spPr'];
      const transform = props?.['a:xfrm'];
      if (!transform) return [];
      const type = /^togedoc-object-(text|wordart)(?:-\d+)?$/.exec(name)?.[1] ?? props?.['a:prstGeom']?.['@_prst'];
      if (!['text', 'wordart'].includes(type) && !Object.hasOwn(slideShapes, type)) return [];
      const object = slideObject(type);
      const animation = animations.get(shape['p:nvSpPr']?.['p:cNvPr']?.['@_id']);
      if (animation) object.animation = animation;
      object.width = clamp(100 * Number(transform['a:ext']?.['@_cx']) / slideWidth || object.width, 3, 100);
      object.height = clamp(100 * Number(transform['a:ext']?.['@_cy']) / slideHeight || object.height, 3, 100);
      object.x = clamp(100 * Number(transform['a:off']?.['@_x']) / slideWidth || 0, 0, 100 - object.width);
      object.y = clamp(100 * Number(transform['a:off']?.['@_y']) / slideHeight || 0, 0, 100 - object.height);
      object.rotation = clamp((Number(transform['@_rot']) || 0) / 60000, -360, 360);
      if (['text', 'wordart'].includes(object.type)) {
        object.text = paragraphs(shape).slice(0, 3000);
        object.color = textColor(shape) ?? object.color;
        const paragraph = list(shape?.['p:txBody']?.['a:p'])[0];
        const run = list(paragraph?.['a:r'])[0];
        const style = run?.['a:rPr'];
        object.size = clamp(Number(style?.['@_sz']) / 100 || object.size, 6, 100);
        for (const [key, attr] of [['bold','b'], ['italic','i'], ['underline','u'], ['strike','strike']]) {
          const value = style?.['@_' + attr];
          if (value && !['0', 'none', 'noStrike'].includes(value)) object[key] = true;
        }
        const font = style?.['a:latin']?.['@_typeface'];
        if (slideFonts.includes(font)) object.font = font;
        const paragraphProps = paragraph?.['a:pPr'];
        const align = { l: 'left', ctr: 'center', r: 'right', just: 'justify' }[paragraphProps?.['@_algn']];
        if (align) object.align = align;
        if (paragraphProps?.['a:buAutoNum']) object.listStyle = 'number';
        else if (paragraphProps?.['a:buChar']) object.listStyle = 'bullet';
        const space = Number(paragraphProps?.['a:lnSpc']?.['a:spcPct']?.['@_val']);
        if (space > 0 && space <= 300000) object.lineSpacing = space / 100000;
        const baseline = Number(style?.['@_baseline']);
        if (baseline) object.script = baseline > 0 ? 'super' : 'sub';
        const body = shape?.['p:txBody']?.['a:bodyPr'];
        if (body?.['@_vert'] && body['@_vert'] !== 'horz') object.textDirection = 'vertical';
        if (body?.['@_anchor'] === 'ctr') object.valign = 'mid';
        else if (body?.['@_anchor'] === 'b') object.valign = 'bottom';
      } else {
        object.fill = validColor('#' + props?.['a:solidFill']?.['a:srgbClr']?.['@_val'], object.fill);
        object.line = validColor('#' + props?.['a:ln']?.['a:solidFill']?.['a:srgbClr']?.['@_val'], object.line);
      }
      const order = /-(\d+)$/.exec(name)?.[1];
      if (order !== undefined) byPosition.set(Number(order), object);
      return [object];
    }).slice(0, 50);
    const relFile = posix.join(posix.dirname(path), '_rels', posix.basename(path) + '.rels');
    const relations = list((await xml(relFile)).Relationships?.Relationship);
    const extras = [];
    for (const graphic of list(tree?.['p:graphicFrame']).slice(0, 50)) {
      const graphicName = graphic['p:nvGraphicFramePr']?.['p:cNvPr']?.['@_name'] ?? '';
      const frameData = graphic['a:graphic']?.['a:graphicData'];
      const part = id => {
        const relation = id && relations.find(rel => rel['@_Id'] === id && rel['@_TargetMode'] !== 'External');
        return relation && archivePath(path, relation['@_Target']);
      };
      const chart = part(frameData?.['c:chart']?.['@_r:id']);
      const diagram = frameData?.['dgm:relIds'];
      const ole = part(frameData?.['p:oleObj']?.['@_r:id']);
      const attachment = ole && zip.file(ole) && readOlePackage(await zip.file(ole).async('nodebuffer'));
      const native = diagram ? readSmartArt(await xml(part(diagram['@_r:dm'])), await xml(part(diagram['@_r:lo']))) :
        attachment ? { type: 'attachment', ...attachment } : nativeGraphicData(graphic, chart ? await xml(chart) : null);
      if (!native) continue;
      const transform = graphic['p:xfrm'];
      const object = { ...slideObject(native.type), ...native };
      object.width = clamp(100 * Number(transform?.['a:ext']?.['@_cx']) / slideWidth || object.width, 3, 100);
      object.height = clamp(100 * Number(transform?.['a:ext']?.['@_cy']) / slideHeight || object.height, 3, 100);
      object.x = clamp(100 * Number(transform?.['a:off']?.['@_x']) / slideWidth || 0, 0, 100 - object.width);
      object.y = clamp(100 * Number(transform?.['a:off']?.['@_y']) / slideHeight || 0, 0, 100 - object.height);
      const order = /^togedoc-object-(?:table|chart|smartart|attachment)-(\d+)$/.exec(graphicName)?.[1];
      if (order === undefined) extras.push(object);
      else byPosition.set(Number(order), object);
    }
    const notesRef = relations.find(rel => rel['@_Type']?.endsWith('/notesSlide') && rel['@_TargetMode'] !== 'External');
    const notesFile = notesRef && archivePath(path, notesRef['@_Target']);
    const notesTree = notesFile && (await xml(notesFile))['p:notes']?.['p:cSld']?.['p:spTree'];
    const notes = list(notesTree?.['p:sp']).filter(shape => shape?.['p:nvSpPr']?.['p:nvPr']?.['p:ph']?.['@_type'] === 'body')
      .map(paragraphs).filter(Boolean).join('\n');
    const pictures = list(tree?.['p:pic']);
    const pictureName = item => item?.['p:nvPicPr']?.['p:cNvPr']?.['@_name'] ?? '';
    const imageTag = pictures.find(item => !pictureName(item).startsWith('togedoc-object-'));
    async function readAsset(embed, types) {
      const rel = embed && relations.find(item => item['@_Id'] === embed && item['@_TargetMode'] !== 'External');
      const pathToAsset = rel && archivePath(path, rel['@_Target']);
      const type = pathToAsset && pathToAsset.split('.').at(-1).toLowerCase();
      const item = type && types[type] && zip.file(pathToAsset);
      if (!item) return '';
      const data = await item.async('base64');
      return data.length <= 11_200_000 ? 'data:' + types[type] + ';base64,' + data : '';
    }
    const imageTypes = { png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', gif: 'image/gif' };
    const imageData = await readAsset(imageTag?.['p:blipFill']?.['a:blip']?.['@_r:embed'], imageTypes);
    if (Array.isArray(preferences?.objects)) {
      const restored = [];
      for (const [position, raw] of preferences.objects.slice(0, 50).entries()) {
        if (!raw || !Object.hasOwn(slideObjectNames, raw.type)) continue;
        const object = { ...slideObject(raw.type), ...raw, id: typeof raw.id === 'string' && /^[a-z0-9-]{1,70}$/i.test(raw.id) ? raw.id : crypto.randomUUID() };
        for (const [key, min, max] of [['x', 0, 97], ['y', 0, 97], ['width', 3, 100], ['height', 3, 100], ['rotation', -360, 360]]) {
          const number = Number(raw[key]);
          object[key] = clamp(Number.isFinite(number) ? number : object[key], min, max);
        }
        if (byPosition.has(position) && byPosition.get(position).type === raw.type) {
          const native = byPosition.get(position);
          Object.assign(object, native, { id: object.id }, object.animation ? { animation: object.animation } : {},
            raw.type === 'table' ? { header: raw.header } : raw.type === 'smartart' ? { fill: raw.fill, line: raw.line } : {});
        }
        if (['picture', 'video', 'audio'].includes(object.type)) {
          const asset = pictures.find(item => pictureName(item) === 'togedoc-object-' + object.type + '-' + position);
          const ref = object.type === 'picture' ? asset?.['p:blipFill']?.['a:blip']?.['@_r:embed'] :
            asset?.['p:nvPicPr']?.['p:nvPr']?.['a:videoFile']?.['@_r:link'];
          object.data = await readAsset(ref, object.type === 'picture' ? imageTypes : { mp4: 'video/mp4', mp3: 'audio/mpeg', wav: 'audio/wav' });
          if (!object.data) continue;
        }
        if (object.type === 'diagram' && (!Array.isArray(object.labels) || object.labels.some(label => typeof label !== 'string'))) continue;
        if (object.type === 'smartart' && !validSmartArt(object.diagramNodes)) continue;
        if (object.type === 'formula' && (typeof object.latex !== 'string' || object.latex.length > 1800)) continue;
        if (object.type === 'attachment') {
          const relation = relations.find(item => item['@_Id'] === 'rIdHarnessOle' + position && item['@_TargetMode'] !== 'External');
          const entry = relation && zip.file(archivePath(path, relation['@_Target']));
          const attachment = entry && readOlePackage(await entry.async('nodebuffer'));
          if (!attachment) continue;
          Object.assign(object, attachment);
        }
        if (object.type === 'table' && (!Array.isArray(object.rows) || object.rows.some(row => !Array.isArray(row) || row.some(cell => typeof cell !== 'string')))) continue;
        if (object.type === 'chart' && (!Array.isArray(object.points) || object.points.some(point => !point || typeof point.label !== 'string' || !Number.isFinite(point.value)))) continue;
        restored.push(object);
      }
      if (restored.length) objects.splice(0, objects.length, ...restored);
    }
    objects.push(...extras.slice(0, Math.max(0, 50 - objects.length)));
    const commentLink = relations.find(item => item['@_Type']?.endsWith('/comments') && item['@_TargetMode'] !== 'External');
    const commentPath = commentLink && archivePath(path, commentLink['@_Target']);
    const comment = commentPath ? (await xml(commentPath))['p:cmLst']?.['p:cm'] : null;
    const comments = list(comment).slice(0, 100).map(entry => ({ id: crypto.randomUUID(),
      text: String(entry['p:text']?.['#text'] ?? entry['p:text'] ?? '').slice(0, 1600), created: Date.parse(entry['@_dt']) || Date.now() })).filter(entry => entry.text);
    const background = slide?.['p:bg']?.['p:bgPr']?.['a:solidFill']?.['a:srgbClr']?.['@_val'];
    return {
      id: typeof preferences?.id === 'string' ? preferences.id.slice(0, 90) : crypto.randomUUID(), title: shapeName(title).startsWith('togedoc-title') ? paragraphs(title) : paragraphs(title) || '第 ' + (index + 1) + ' 页',
      subtitle: shapes.filter(shape => shape !== title).map(paragraphs).filter(Boolean).join('\n\n'),
      titleColor: textColor(title), bodyColor: textColor(shapes.find(shape => shape !== title)),
      color: validColor('#' + background), layout: Object.hasOwn(slideLayouts, layout) ? layout : index ? 'content' : 'cover',
      ...(objects.length ? { objects } : {}), ...nativeTransitions, hidden: ['0','false'].includes(document?.['@_show']),
      ...(typeof preferences?.section === 'string' ? { section: preferences.section.slice(0,70) } : {}),
      ...(typeof preferences?.theme === 'string' ? { theme: preferences.theme } : {}),
      ...(comments.length ? { comments } : {}), notes, ...(imageData ? { image:imageData,
        ...readPictureFrame(imageTag,imageData,preferences?.imageFrame,slideWidth,slideHeight) } : {}),
    };
  }));
  const native = slideDimensions({ size: meta.size || (Math.abs(slideWidth / slideHeight - 16/9) < .002 ? 'wide' : 'custom'), width: slideWidth / 914400, height: slideHeight / 914400 });
  const master = meta.master && typeof meta.master === 'object' ? { ...meta.master, font: slideFonts.includes(meta.master.font) ? meta.master.font : slideFonts[0] } : null;
  const show = meta.show && typeof meta.show === 'object' ? { loop: meta.show.loop === true, countdown: Number(meta.show.countdown) || 0,
    sequence: Array.isArray(meta.show.sequence) ? meta.show.sequence.filter(id => slides.some(slide => slide.id === id)).slice(0, 200) : [] } : null;
  return { type: 'slide', content: { slides, ...native, ...(master ? { master } : {}), ...(show ? { show } : {}),
    ...(meta.notesMaster ? { notesMaster: pageMaster(meta.notesMaster, 'notes') } : {}),
    ...(meta.handoutMaster ? { handoutMaster: pageMaster(meta.handoutMaster, 'handout') } : {}),
    ...(meta.review?.locked === true ? { review: { locked: true } } : {}) },
    notice: meta.pages ? undefined : '已导入可识别的文字、版式、切换、批注与讲稿，外部文件的复杂对象可能需要调整。' };
}

function archivePath(source, target) {
  if (typeof target !== 'string') return '';
  return target.startsWith('/') ? target.slice(1) : posix.normalize(posix.join(posix.dirname(source), target));
}

async function exportFile(file, variant) {
  const content = file.content;
  if (file.type === 'board') {
    const json = { app: 'Togedoc', type: 'board', content: boardContent(content) };
    return { buffer: Buffer.from(JSON.stringify(json)), mime: 'application/json', ext: 'json' };
  }
  if (file.type === 'python') return { buffer: Buffer.from(content.source, 'utf8'), mime: 'text/plain; charset=utf-8', ext: 'py' };
  if (file.type === 'word') return exportWord(file);
  if (file.type === "sheet") {
    const book = XLSX.utils.book_new();
    const names = new Set();
    const sheets = [content, ...content.extraSheets || []];
    sheets.forEach((s, i) => {
      const ws = {};
      let maxRow = 0, maxCol = 0;
      const calculationCache = new Map();
      Object.entries(s.cells || {}).forEach(([k, v]) => {
        if (!/^[A-Z]+\d+$/.test(k) || v === "") return;
        const raw = String(v);
        const pos = XLSX.utils.decode_cell(k);
        maxRow = Math.max(maxRow, pos.r);
        maxCol = Math.max(maxCol, pos.c);
        const kind = s.kinds?.[k];
        if (raw.startsWith('=') && kind !== 's') {
          const value = calculate(k, s.cells, undefined, calculationCache, s.kinds);
          const error = typeof value === 'string' && /^#(?:REF!|DIV\/0!|N\/A|NAME\?|VALUE!|NUM!|CYCLE!|ERROR!|RANGE!)$/.test(value);
          ws[k] = { t: error || typeof value === 'number' ? 'n' : 'str', f: raw.slice(1), ...(!error && { v: value }) };
        } else if (kind === 'b') {
          ws[k] = { t: 'b', v: raw === 'true' };
        } else if (kind !== 's' && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw) && Number.isFinite(Number(raw))) {
          ws[k] = { t: 'n', v: Number(raw) };
        } else {
          ws[k] = { t: 's', v: raw };
        }
        const format = s.numberFormats?.[k];
        if (typeof format === 'string' && format.length <= 128 && ws[k].t === 'n') ws[k].z = format;
      });
      for (const [key, note] of Object.entries(s.notes ?? {})) {
        const pos = cellRange(key);
        if (!pos || !note) continue;
        maxRow = Math.max(maxRow, pos.bottom);
        maxCol = Math.max(maxCol, pos.right);
        (ws[key] ??= { t: 's', v: '' }).c = [{ a: 'Togedoc', t: note }];
      }
      ws["!ref"] = XLSX.utils.encode_range({
        s: { r: 0, c: 0 },
        e: { r: maxRow, c: maxCol }
      });
      ws["!cols"] = Array.from({ length: maxCol + 1 }, () => ({ wch: 20 }));
      prepareSheetView(ws,s);
      const base = sheetName(s.name, '工作表 ' + (i + 1));
      let name = base;
      for (let n = 2; names.has(name.toLowerCase()); n++) {
        const suffix = ' (' + n + ')';
        name = base.slice(0, 31 - suffix.length) + suffix;
      }
      names.add(name.toLowerCase());
      XLSX.utils.book_append_sheet(book, ws, name);
    });
    return {
      buffer: await exportSheetSettings(XLSX.write(book, { type: "buffer", bookType: "xlsx" }), sheets, book.SheetNames),
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ext: "xlsx"
    };
  }
  if (file.type === "slide") {
    const pptx = new pptxgen();
    const size = slideDimensions(content);
    pptx.defineLayout({ name: "HARNESS", width: size.width, height: size.height });
    pptx.layout = "HARNESS";
    const sx = size.width / (40 / 3), sy = size.height / 7.5;
    const font = slideFonts.includes(content.master?.font) ? content.master.font : slideFonts[0];
    pptx.author = "Togedoc Harness";
    pptx.title = file.name;
    pptx.subject = "Created with Togedoc";
    pptx.theme = {
      headFontFace: font,
      bodyFontFace: font
    };
    const master = content.master;
    if (master) {
      const objects = [];
      const furniture = (value, y) => ({ text: { text: value, options: { x: .8*sx, y: y*sy, w: 9*sx, h: .25*sy, fontFace: font, fontSize: 10, color: '52637c', margin: 0 } } });
      if (master.header) objects.push(furniture(master.header, .22));
      if (master.footer) objects.push(furniture(master.footer, 7.05));
      if (master.band) objects.push({ rect: { x: 0, y: 0, w: size.width, h: .11*sy, line: { transparency: 100 }, fill: { color: validColor(master.accent, '#5788dd').slice(1) } } });
      pptx.defineSlideMaster({ title: 'HARNESS_MASTER', objects, background: { color: validColor(master.background).slice(1) },
        ...(master.pageNumbers ? { slideNumber: { x: 11.6*sx, y: 7.05*sy, w: 1.2*sx, h: .24*sy, fontFace: font, fontSize: 9 } } : {}) });
    }
    content.slides.forEach((s, i) => {
      const slide = pptx.addSlide(master ? { masterName: 'HARNESS_MASTER' } : undefined);
      slide.hidden = !!s.hidden;
      slide.background = { color: validColor(s.color).slice(1) };
      slide.addText(s.title, {
        objectName: "togedoc-title-" + s.layout,
        x: .8*sx,
        y: (s.objects?.length && s.layout === "content" ? .55 : s.layout === "statement" ? 2 : 1.5)*sy,
        w: (s.image ? 7 : 11.5)*sx,
        h: (s.layout === "content" ? 1 : 2.2)*sy,
        fit: "shrink",
        fontSize: s.layout === "content" ? 32 : 42,
        bold: true,
        fontFace: font,
        color: validColor(s.titleColor, '#173573').slice(1),
        breakLine: false,
        margin: 0
      });
      slide.addText(s.subtitle, {
        objectName: "togedoc-body",
        x: .8*sx,
        y: (s.layout === "content" ? 2.5 : 3.8)*sy,
        w: (s.image ? 7 : 11.5)*sx,
        h: (s.layout === "content" ? 4 : 2.4)*sy,
        fit: "shrink",
        fontSize: 18,
        fontFace: font,
        color: validColor(s.bodyColor, '#334155').slice(1),
        margin: 0,
        paraSpaceAfter: 10
      });
      if (embeddedImage(s.image)) {
        slide.addImage({ data:s.image, objectName:"togedoc-primary-picture",
          ...picturePlacement(s.image,s,size.width,size.height) });
      }
      for (const [index, object] of (s.objects ?? []).entries()) {
        const frame = {
          x: object.x / 100 * size.width, y: object.y / 100 * size.height,
          w: object.width / 100 * size.width, h: object.height / 100 * size.height,
          rotate: ((object.rotation ?? 0) + 360) % 360, objectName: 'togedoc-object-' + object.type + '-' + index,
        };
        putSlideObject(slide, object, frame, content);
      }
      if (!master) slide.addText(
        `${String(i + 1).padStart(2, "0")} / ${String(content.slides.length).padStart(2, "0")}`,
        {
          objectName: "togedoc-footer",
          x: 11.6*sx,
          y: 7*sy,
          w: sx,
          h: .2*sy,
          fontSize: 9,
          color: "526456"
        }
      );
      if (s.notes) slide.addNotes(s.notes);
    });
    const buffer = await finishSlidePackage(await pptx.write({ outputType: 'nodebuffer' }), content);
    return {
      buffer,
      mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ext: "pptx"
    };
  }
  if (variant === 'svg') return { buffer: Buffer.from(mindSvg(content)), mime: 'image/svg+xml', ext: 'svg' };
  if (variant === 'xmind') return { buffer: await exportXmind(file.name, content), mime: 'application/vnd.xmind.workbook', ext: 'xmind' };
  return {
    buffer: Buffer.from(
      JSON.stringify(
        { app: "Togedoc", version: 1, name: file.name, content },
        null,
        2
      )
    ),
    mime: "application/json",
    ext: "json"
  };
}
function mindSvg({ nodes, layout, theme, background, relations = [] }) {
  const { width, height } = mindBounds(nodes);
  const style = mindThemes[theme] ?? mindThemes.sage;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const escape = text => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'})[char]);
  const canvas = validColor(background, style.background);
  const frames = mindFrames(nodes).map(({ node, left, top, right, bottom }) => {
    const edge = validColor(node.color, '#2563eb');
    const bounds = '<rect x="' + (left - 8) + '" y="' + (top - 8) + '" width="' + (right - left + 16) + '" height="' + (bottom - top + 16) +
      '" rx="11" fill="' + edge + '" fill-opacity=".08" stroke="' + (node.boundary ? edge : 'none') + '" stroke-dasharray="5 4"/>';
    return bounds + (node.summary ? '<text x="' + ((left + right) / 2) + '" y="' + (bottom + 23) +
      '" font-family="sans-serif" font-size="11" text-anchor="middle" fill="' + style.ink + '">' + escape(node.summary) + '</text>' : '');
  });
  const lines = nodes.flatMap(node => {
    const parent = byId.get(node.parent);
    if (!parent) return [];
    return ['<path d="' + mindConnector(parent, node, layout) + '" fill="none" stroke="' + validColor(node.color, '#2563eb') + '" stroke-width="2" opacity=".7"/>'];
  });
  const relationLines = relations.flatMap(relation => {
    const from = byId.get(relation.from), to = byId.get(relation.to);
    if (!from || !to) return [];
    return ['<path d="' + mindConnector(from, to, layout, true) + '" fill="none" stroke="#b58758" stroke-width="2" stroke-dasharray="6 4"/>',
      relation.label ? '<text x="' + ((from.x + to.x) / 2 + 92) + '" y="' + Math.max(10, (from.y + to.y) / 2 - 14) +
        '" text-anchor="middle" font-size="11" font-family="sans-serif" fill="' + style.ink + '">' + escape(relation.label) + '</text>' : ''];
  });
  const boxes = nodes.map(node => {
    const card = mindCard(node);
    const center = (card.width + (node.image ? 31 : 0)) / 2;
    const dash = node.border === 'dashed' ? '4 3' : node.border === 'dotted' ? '1 2' : 'none';
    const radius = node.shape === 'rectangle' ? 0 : node.shape === 'pill' ? 19 : 8;
    const image = embeddedImage(node.image);
    const tag = node.tag ? '<text x="' + center + '" y="' + (card.height - 5) + '" fill="' + style.ink +
      '" text-anchor="middle" font-size="8" font-family="sans-serif">' + escape(node.tag) + '</text>' : '';
    const box = '<g transform="translate(' + node.x + ' ' + node.y + ')"><rect width="' + card.width + '" height="' + card.height + '" rx="' + radius + '" fill="' +
      validColor(node.fill, style.surface) + '" stroke="' + validColor(node.color, '#2563eb') + '" stroke-dasharray="' + dash + '"/>' +
      (image ? '<image x="9" y="6" width="27" height="26" href="' + image + '" preserveAspectRatio="xMidYMid meet"/>' : '') +
      card.lines.map((line, i) => '<text x="' + center + '" y="' + (23 + 18 * i) + '" fill="' + style.ink +
      '" text-anchor="middle" font-size="13" font-family="sans-serif">' + escape(line) + '</text>').join('') + tag + '<title>' +
      escape([node.label, node.tag, node.note].filter(Boolean).join('\n')) + '</title></g>';
    const url = officeLink(node.url);
    return url ? '<a href="' + escape(url) + '">' + box + '</a>' : box;
  });
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + height + '" width="' + width + '" height="' + height +
    '"><rect width="100%" height="100%" fill="' + canvas + '"/>' + frames.join('') + lines.join('') + relationLines.join('') + boxes.join('') + '</svg>';
}

export { exportFile, importFile };
