import JSZip from 'jszip';
import { clamp, slideImageFrame, diagramPositions, morphModes, slideFonts, slideMediaData, slideShapes, slideTransitions, smartArtGeometry, transitionOptions } from './slide-model.mjs';
import { embeddedImage, officeLink, validColor } from './model.mjs';
import { writeSlideTiming } from './slide-timing.mjs';
import { formulaOmml } from './slide-formulas.mjs';
import { makeOlePackage } from './slide-attachments.mjs';
import { addPageMasters } from './slide-masters.mjs';
import { validSmartArt, writeSmartArt } from './slide-smartart.mjs';

const relationBase = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const p = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const compatibility = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const a14 = 'http://schemas.microsoft.com/office/drawing/2010/main';
const math = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
const attachmentIcon = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAApklEQVR42u3asQ3DMAwEQM/oymtkQ6+RCdy4TJ8UniASRcrwCb/AFXxQAJfzc9w6CwAAAAAAwHMA62trziyAb9MbZ0gC7O99kCEPMMiQChhhyAaEGwoAsYYaQKChDBBlqASEGIoB/YZ6QKdhCkCPYRZAs2EiQJshCfDX3goAAJAI6PklXwEwAwAAWkgLAQBoIQAzAAAAAADwDEBCHHsAAAAAAADcJj/SK0bsAPDxagAAAABJRU5ErkJggg==';
const xmlHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const escape = value => String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

export const slideXmlList = value => value == null ? [] : Array.isArray(value) ? value : [value];

export function nativeGraphicData(frame, chart) {
  const data = frame?.['a:graphic']?.['a:graphicData'];
  const table = data?.['a:tbl'];
  if (table) {
    const rows = slideXmlList(table['a:tr']).slice(0, 100).map(row =>
      slideXmlList(row['a:tc']).slice(0, 30).map(cell =>
        slideXmlList(cell['a:txBody']?.['a:p']).map(p => slideXmlList(p['a:r'])
          .map(run => run['a:t']?.['#text'] ?? run['a:t'] ?? '').join('')).join('\n')));
    return rows.length ? { type: 'table', rows, header: ['1', 'true'].includes(table['a:tblPr']?.['@_firstRow']) } : null;
  }
  const chartRoot = chart?.['c:chartSpace']?.['c:chart'];
  const plot = chartRoot?.['c:plotArea'];
  const [native, chartType] = plot?.['c:barChart'] ? [plot['c:barChart'], 'column'] :
    plot?.['c:lineChart'] ? [plot['c:lineChart'], 'line'] : [plot?.['c:pieChart'], 'pie'];
  if (!native) return null;
  const [series] = slideXmlList(native['c:ser']);
  if (!series) return null;
  const cat = series['c:cat'];
  const value = series['c:val'];
  const labelCache = cat?.['c:strRef']?.['c:strCache'] ?? cat?.['c:numRef']?.['c:numCache'] ?? cat?.['c:strLit'];
  const valueCache = value?.['c:numRef']?.['c:numCache'] ?? value?.['c:numLit'];
  const labels = new Map(slideXmlList(labelCache?.['c:pt']).map(point => [point['@_idx'], String(point['c:v'] ?? '')]));
  const points = slideXmlList(valueCache?.['c:pt']).slice(0, 100).flatMap(point => {
    const value = Number(point['c:v']);
    return Number.isFinite(value) ? [{ value, label: labels.get(point['@_idx']) ?? String(Number(point['@_idx']) + 1) }] : [];
  });
  const title = slideXmlList(chartRoot?.['c:title']?.['c:tx']?.['c:rich']?.['a:p'])
    .flatMap(para => slideXmlList(para['a:r'])).map(run => run['a:t']?.['#text'] ?? run['a:t']).filter(Boolean).join(' ');
  return points.length ? { type: 'chart', chartType, name: title || '数据图表', points } : null;
}

const effects = {
  cut: 'cut', fade: 'fade', push: 'push', wipe: 'wipe', circle: 'circle', dissolve: 'dissolve',
  newsflash: 'newsflash', wheel: 'wheel', blinds: 'blinds', comb: 'comb', pull: 'pull', split: 'split',
};
const directions = { left: 'r', right: 'l', up: 'u', down: 'd' };

function transition(slide, soundId) {
  const { direction, duration, auto, click, morph } = transitionOptions(slide);
  const effect = effects[slide.transition];
  const smooth = slide.transition === 'morph';
  if (!effect && !slide.transitionOptions && !smooth) return '';
  const side = ['push', 'wipe', 'pull'].includes(effect);
  const vertical = direction === 'up' || direction === 'down';
  const axis = vertical ? 'vert' : 'horz';
  const attr = side ? ' dir="' + directions[direction] + '"' : effect === 'split' ? ' orient="' + axis + '" dir="out"' :
    ['blinds', 'comb'].includes(effect) ? ' dir="' + axis + '"' : effect === 'wheel' ? ' spokes="4"' : '';
  const attributes = ' spd="' + (duration >= 950 ? 'slow' : duration <= 300 ? 'fast' : 'med') +
    '" advClick="' + Number(click) + '"' + (auto ? ' advTm="' + Math.round(auto) + '"' : '');
  const sound = soundId ? '<p:sndAc><p:stSnd><p:snd r:embed="' + soundId + '" name="提示音"/></p:stSnd></p:sndAc>' : '';
  const write = payload => '<p:transition xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="p14" p14:dur="' +
    Math.round(duration) + '"' + attributes + '>' + payload + sound + '</p:transition>';
  if (smooth) return '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" ' +
    'xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main"><mc:Choice Requires="p159">' +
    write('<p159:morph option="' + (morph ?? 'byObject') + '"/>') + '</mc:Choice><mc:Fallback>' + write('<p:fade/>') + '</mc:Fallback></mc:AlternateContent>';
  return write(effect ? '<p:' + effect + attr + '/>' : '');
}

export function readTransition(document) {
  const choices = slideXmlList(document?.['mc:AlternateContent']).flatMap(item => slideXmlList(item['mc:Choice']));
  const morph = choices.map(choice => choice['p:transition']).find(value => value && Object.hasOwn(value, 'p159:morph'));
  const native = morph ?? document?.['p:transition'];
  if (!native) return {};
  const effect = morph ? 'morph' : Object.keys(effects).find(key => Object.hasOwn(native, 'p:' + effects[key]));
  const props = native['p:' + effects[effect]];
  const direction = Object.keys(directions).find(key => directions[key] === props?.['@_dir']) ??
    (props?.['@_orient'] === 'vert' || props?.['@_dir'] === 'vert' ? 'up' : 'left');
  const duration = Number(native['@_p14:dur']) || ({ slow: 1000, med: 500, fast: 250 })[native['@_spd']] || 500;
  return { transition: Object.hasOwn(slideTransitions, effect) ? effect : 'none',
    transitionOptions: transitionOptions({ transitionOptions: { direction, duration, auto: Number(native['@_advTm']),
      click: !['0', 'false'].includes(native['@_advClick']), sound: native['p:sndAc'] ? 'chime' : 'none',
      ...(morph ? { morph: Object.hasOwn(morphModes, morph['p159:morph']?.['@_option']) ? morph['p159:morph']['@_option'] : 'byObject' } : {}) } }) };
}

export function putSlideObject(slide, object, frame, deck) {
  const href = officeLink(object.url);
  const target = object.actionSlide ? deck.slides.findIndex(slide => slide.id === object.actionSlide) : -1;
  const hyperlink = href ? { hyperlink: { url: href } } : target >= 0 ? { hyperlink: { slide: target + 1 } } : {};
  const fontFace = slideFonts.includes(object.font) ? object.font : deck.master?.font ?? slideFonts[0];
  if (object.type === 'text' || object.type === 'wordart') {
    const bullet = object.listStyle === 'number' ? { type: 'number', indent: Number(object.indent) || 18 } :
      object.listStyle === 'bullet' ? { indent: Number(object.indent) || 18 } : undefined;
    const plain = object.text ?? '';
    const runs = bullet ? plain.split('\n').map((text, i, lines) => ({ text, options: { bullet, breakLine: i < lines.length - 1 } })) : plain;
    slide.addText(runs, { ...frame, ...hyperlink, fontFace, margin: bullet ? 0 : [0, 0, 0, Number(object.indent) || 0],
      valign: ({ mid: 'middle', bottom: 'bottom' })[object.valign] ?? 'top', align: object.align,
      vert: object.textDirection === 'vertical' ? 'eaVert' : 'horz',
      superscript: object.script === 'super', subscript: object.script === 'sub', charSpacing: Number(object.charSpacing) || undefined,
      lineSpacingMultiple: Number(object.lineSpacing) || undefined, fit: ['none', 'shrink', 'resize'].includes(object.fit) ? object.fit : 'none',
      color: validColor(object.color, '#173573').slice(1), fontSize: object.size,
      bold: object.bold, italic: object.italic, underline: object.underline ? { style: 'sng' } : undefined,
      strike: object.strike ? 'sngStrike' : undefined, shadow: object.shadow ? { type: 'outer', color: '769781', opacity: .45, blur: 4, angle: 45, offset: 2 } : undefined });
  } else if (Object.hasOwn(slideShapes, object.type)) {
    slide.addShape(object.type, { ...frame, ...hyperlink, fill: { color: validColor(object.fill, '#95baff').slice(1) },
      line: { color: validColor(object.line, '#355fa9').slice(1), width: 1.1 } });
  } else if (object.type === 'table' && object.rows?.length) {
    const size = clamp(12 * frame.w / Math.max(3, object.rows[0].length), 7, 14);
    slide.addTable(object.rows.map((row, index) => row.map(cell => ({ text: cell,
      options: index === 0 && object.header ? { bold: true, fill: { color: 'E5EFE8' } } : {} }))),
    { ...frame, fontFace, fontSize: size, border: { color: 'CCDAD0', pt: .5 }, autoPage: false, margin: .035,
      rowH: frame.h / object.rows.length });
  } else if (object.type === 'chart' && object.points?.length) {
    const type = { column: 'bar', line: 'line', pie: 'pie' }[object.chartType];
    if (type) slide.addChart(type, [{ name: object.name, labels: object.points.map(point => point.label), values: object.points.map(point => point.value) }],
      { ...frame, barDir: 'col', showTitle: true, title: object.name, showLegend: type === 'pie', showValue: false,
        chartColors: ['568768', '6388B6', 'C9935B', '9A77AD'], showMarker: type === 'line', titleFontSize: 12 });
  } else if ((object.type === 'diagram' && object.labels?.length) ||
      (object.type === 'smartart' && object.nativeSmartArt !== true && validSmartArt(object.diagramNodes))) {
    const grouped = object.type === 'smartart';
    const { boxes, links } = grouped ? smartArtGeometry(object.diagramType, object.diagramNodes) : {
      boxes: diagramPositions(object.diagramType, object.labels),
      links: object.labels.slice(1).map((_, index) => [object.diagramType === 'process' ? index : 0, index + 1]),
    };
    if (grouped) slide.addText('', { ...frame, ...hyperlink, margin: 0 });
    const center = box => [frame.x + (box.x + box.w / 2) * frame.w / 100, frame.y + (box.y + box.h / 2) * frame.h / 100];
    for (const [from, to] of links) {
      const [x1, y1] = center(boxes[from]), [x2, y2] = center(boxes[to]);
      slide.addShape('line', { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x1 - x2), h: Math.abs(y1 - y2),
        flipV: (x2 - x1) * (y2 - y1) < 0, line: { color: validColor(object.line, '#628ad2').slice(1), width: 1.2 },
        objectName: frame.objectName + '-link-' + from + '-' + to });
    }
    for (const [index, box] of boxes.entries()) {
      slide.addText(box.label, { x: frame.x + box.x * frame.w / 100, y: frame.y + box.y * frame.h / 100, w: box.w * frame.w / 100,
        h: box.h * frame.h / 100, shape: 'roundRect', align: 'center', valign: 'mid', margin: .02, fontSize: clamp(frame.w * 2.5, 6, 14),
        fontFace, fill: { color: validColor(object.fill, '#95baff').slice(1) }, color: '243D2D', objectName: frame.objectName + '-node-' + index });
    }
  } else if (object.type === 'picture' && embeddedImage(object.data)) {
    slide.addImage({ ...frame, ...hyperlink, data: object.data });
  } else if (['audio', 'video'].includes(object.type)) {
    const media = slideMediaData(object.data);
    if (media) slide.addMedia({ ...frame, type: object.type, data: object.data, extn: media.ext });
  } else if (object.type === 'formula') {
    slide.addText(object.latex || '公式', { ...frame, ...hyperlink, fontFace: 'Cambria Math', fontSize: 18, align: 'center', valign: 'mid', margin: 0 });
  } else if (object.type === 'attachment') {
    slide.addText('附件 · ' + object.name, { ...frame, fontFace, fontSize: 14, align: 'center', valign: 'mid',
      fill: { color: 'EDF5E9' }, line: { color: 'AAC1AD', width: 1 } });
  } else if (object.type === 'smartart') {
    slide.addText(object.diagramNodes?.map(node => node.label).join(' · ') || 'SmartArt',
      { ...frame, ...hyperlink, margin: 0, fontFace, valign: 'mid', align: 'center' });
  }
}

function shapeFor(xml, name) {
  return Array.from(xml.matchAll(/<p:sp(?:\s[^>]*)?>[\s\S]*?<\/p:sp>/g), match => match[0])
    .find(fragment => fragment.includes('name="' + name + '"'));
}

function groupDiagram(xml, shape, name) {
  const identity = /<p:cNvPr\b[^>]*(?:\/>|>[\s\S]*?<\/p:cNvPr>)/.exec(shape)?.[0];
  const frame = /<a:xfrm([^>]*)>([\s\S]*?)<\/a:xfrm>/.exec(shape);
  if (!identity || !frame) return xml;
  const children = [];
  xml = xml.replace(/<p:sp(?:\s[^>]*)?>[\s\S]*?<\/p:sp>/g, child => {
    if (!child.includes('name="' + name + '-')) return child;
    children.push(child);
    return '';
  });
  const childTransform = frame[2].replace(/<a:(off|ext)/g, (_, tag) => tag === 'off' ? '<a:chOff' : '<a:chExt');
  return xml.replace(shape, () => '<p:grpSp><p:nvGrpSpPr>' + identity + '<p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm' + frame[1] + '>' + frame[2] + childTransform + '</a:xfrm></p:grpSpPr>' + children.join('') + '</p:grpSp>');
}

function mathShape(shape, latex) {
  const content = '<a:p><a:pPr algn="ctr"/><a14:m xmlns:a14="' + a14 + '" xmlns:m="' + math + '">' +
    '<m:oMathPara>' + formulaOmml(latex) + '</m:oMathPara></a14:m><a:endParaRPr lang="en-US"/></a:p>';
  const withMath = shape.replace(/<a:p(?:\s[^>]*)?>[\s\S]*?<\/a:p>/, () => content);
  return '<mc:AlternateContent xmlns:mc="' + compatibility + '" xmlns:a14="' + a14 + '"><mc:Choice Requires="a14">' +
    withMath + '</mc:Choice><mc:Fallback>' + shape + '</mc:Fallback></mc:AlternateContent>';
}

function attachmentFrame(shape, name, attachment, relation, preview) {
  const identity = /<p:cNvPr[^>]+\bid="(\d+)"/.exec(shape)?.[1];
  const transform = /<a:xfrm[^>]*>([\s\S]*?)<\/a:xfrm>/.exec(shape)?.[1];
  if (!identity || !transform) return shape;
  return '<mc:AlternateContent xmlns:mc="' + compatibility + '"><mc:Choice Requires="p">' +
    '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="' + identity + '" name="' + escape(name) +
    '"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm>' + transform + '</p:xfrm><a:graphic><a:graphicData uri="' +
    'http://schemas.openxmlformats.org/presentationml/2006/ole"><p:oleObj name="' + escape(attachment) + '" progId="Package" r:id="' + relation +
    '" showAsIcon="1"><p:embed/><p:pic><p:nvPicPr><p:cNvPr id="0" name="' + escape(attachment) + '"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>' +
    '<p:blipFill><a:blip r:embed="' + preview + '"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm>' + transform +
    '</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:oleObj></a:graphicData></a:graphic></p:graphicFrame></mc:Choice>' +
    '<mc:Fallback>' + shape + '</mc:Fallback></mc:AlternateContent>';
}

function chimeWav() {
  const count = 4000, rate = 16000;
  const buffer = Buffer.alloc(44 + count * 2);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) buffer.writeInt16LE(Math.round(6000 * Math.sin(2 * Math.PI * 660 * i / rate) * (1 - i / count) ** 3), 44 + 2 * i);
  return buffer;
}

export async function finishSlidePackage(buffer, deck) {
  const zip = await JSZip.loadAsync(buffer);
  const read = name => zip.file(name).async('string');
  const overrides = [];
  const spread = [];
  let commentIndex = 0;
  const addRelation = async (path, id, type, target) => {
    const xml = await read(path);
    zip.file(path, xml.replace('</Relationships>', '<Relationship Id="' + id + '" Type="' +
      (type.startsWith('http') ? type : relationBase + type) + '" Target="' + target + '"/></Relationships>'));
  };
  for (const [index, slide] of deck.slides.entries()) {
    const num = index + 1;
    const path = 'ppt/slides/slide' + num + '.xml';
    const rels = 'ppt/slides/_rels/slide' + num + '.xml.rels';
    let xml = await read(path);
    let sound;
    if (transitionOptions(slide).sound === 'chime') {
      sound = 'rIdHarnessChime';
      if (!zip.file('ppt/media/harness-chime.wav')) zip.file('ppt/media/harness-chime.wav', chimeWav());
      await addRelation(rels, sound, 'audio', '../media/harness-chime.wav');
    }
    xml = xml.replace('</p:sld>', transition(slide, sound) + writeSlideTiming(xml, slide) + '</p:sld>');
    for (const [position, item] of (slide.objects ?? []).entries()) {
      if (!['formula', 'attachment', 'smartart'].includes(item.type)) continue;
      const name = 'togedoc-object-' + item.type + '-' + position;
      const target = shapeFor(xml, name);
      if (!target) continue;
      if (item.type === 'formula') {
        if (typeof item.latex === 'string') xml = xml.replace(target, () => mathShape(target, item.latex));
      } else if (item.type === 'smartart') {
        if (item.nativeSmartArt === true) {
          const frame = await writeSmartArt(zip, item, target, num + 'x' + position, rels, addRelation, overrides);
          xml = xml.replace(target, () => frame);
        } else xml = groupDiagram(xml, target, name);
      } else if (typeof item.data === 'string') {
        const path = 'ppt/embeddings/harness-' + num + '-' + position + '.bin';
        const relationship = 'rIdHarnessOle' + position;
        zip.file(path, makeOlePackage(item.name, item.data));
        await addRelation(rels, relationship, 'oleObject', '../embeddings/' + path.split('/').at(-1));
        if (!zip.file('ppt/media/harness-attachment.png')) zip.file('ppt/media/harness-attachment.png', attachmentIcon, { base64: true });
        const preview = 'rIdHarnessOleIcon' + position;
        await addRelation(rels, preview, 'image', '../media/harness-attachment.png');
        overrides.push('<Override PartName="/' + path + '" ContentType="application/vnd.openxmlformats-officedocument.oleObject"/>');
        xml = xml.replace(target, () => attachmentFrame(target, name, item.name, relationship, preview));
      }
    }
    zip.file(path, xml);
    if (slide.comments?.length) {
      const filename = 'comment' + num + '.xml';
      const comments = slide.comments.slice(0, 100).map(comment => {
        const when = new Date(Number(comment.created) || Date.now());
        return '<p:cm authorId="0" dt="' + when.toISOString() + '" idx="' + (++commentIndex) +
          '"><p:pos x="0" y="0"/><p:text>' + escape(String(comment.text).slice(0, 1600)) + '</p:text></p:cm>';
      });
      zip.file('ppt/comments/' + filename, xmlHead + '<p:cmLst xmlns:p="' + p + '">' + comments.join('') + '</p:cmLst>');
      await addRelation(rels, 'rIdHarnessComments', 'comments', '../comments/' + filename);
      overrides.push('<Override PartName="/ppt/comments/' + filename + '" ContentType="application/vnd.openxmlformats-officedocument.presentationml.comments+xml"/>');
    }
    const entries = (slide.objects ?? []).map(({ data, ...object }) => object);
    spread.push({ id:slide.id, section:slide.section, theme:slide.theme, objects:entries,
      ...(slide.image ? {imageFrame:slideImageFrame(slide)} : {}) });
  }
  const presRels = 'ppt/_rels/presentation.xml.rels';
  if (commentIndex) {
    zip.file('ppt/commentAuthors.xml', xmlHead + '<p:cmAuthorLst xmlns:p="' + p + '"><p:cmAuthor id="0" name="Togedoc" initials="T" lastIdx="' +
      commentIndex + '" clrIdx="0"/></p:cmAuthorLst>');
    await addRelation(presRels, 'rIdHarnessAuthors', 'commentAuthors', 'commentAuthors.xml');
    overrides.push('<Override PartName="/ppt/commentAuthors.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.commentAuthors+xml"/>');
  }
  await addPageMasters(zip, deck, overrides, addRelation);
  const meta = { size: deck.size, master: deck.master, notesMaster: deck.notesMaster, handoutMaster: deck.handoutMaster,
    show: deck.show, review: deck.review, pages: spread };
  zip.file('customXml/harness-presentation.xml', xmlHead + '<h:settings xmlns:h="urn:togedoc:harness:presentation:1">' +
    Buffer.from(JSON.stringify(meta)).toString('base64') + '</h:settings>');
  await addRelation(presRels, 'rIdHarnessSettings', 'customXml', '../customXml/harness-presentation.xml');
  let types = await read('[Content_Types].xml');
  if (zip.file('ppt/media/harness-chime.wav') && !/Extension="wav"/i.test(types)) overrides.unshift('<Default Extension="wav" ContentType="audio/wav"/>');
  if (zip.file('ppt/media/harness-attachment.png') && !/Extension="png"/i.test(types)) overrides.unshift('<Default Extension="png" ContentType="image/png"/>');
  if (overrides.length) zip.file('[Content_Types].xml', types.replace('</Types>', overrides.join('') + '</Types>'));
  if (deck.show?.sequence?.length) {
    const indexes = deck.show.sequence.map(id => deck.slides.findIndex(slide => slide.id === id)).filter(index => index >= 0);
    if (indexes.length) {
      const path = 'ppt/presentation.xml';
      const xml = await read(path);
      const relationIds = [...xml.matchAll(/<p:sldId\b[^>]*?r:id="([^"]+)"/g)].map(match => match[1]);
      const custom = '<p:custShowLst><p:custShow name="Harness 自定义放映" id="0"><p:sldLst>' +
        indexes.map(index => '<p:sld r:id="' + relationIds[index] + '"/>').join('') + '</p:sldLst></p:custShow></p:custShowLst>';
      zip.file(path, xml.replace(/<p:(?:photoAlbum|custShowLst|defaultTextStyle|extLst)\b|<\/p:presentation>/, match => custom + match));
    }
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function readSlidePackage(read) {
  try {
    const document = await read('customXml/harness-presentation.xml');
    const value = document?.['h:settings'];
    const base64 = typeof value === 'string' ? value : value?.['#text'];
    if (typeof base64 !== 'string' || base64.length > 10_000_000) return {};
    const data = JSON.parse(Buffer.from(base64, 'base64').toString('utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch { return {}; }
}
