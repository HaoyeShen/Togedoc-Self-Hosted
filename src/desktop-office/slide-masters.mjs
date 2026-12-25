import { clamp } from './slide-model.mjs';
import { validColor } from './model.mjs';

export const handoutLayouts = { 1: '1 张', 2: '2 张', 3: '3 张含记事线', 4: '4 张', 6: '6 张', 9: '9 张' };

export function pageMaster(value, type) {
  const text = value => typeof value === 'string' ? value.slice(0, 120) : '';
  return {
    header: text(value?.header), footer: text(value?.footer), date: text(value?.date),
    pageNumbers: value?.pageNumbers !== false, background: validColor(value?.background, '#ffffff'),
    ink: validColor(value?.ink, '#34483a'), fontSize: clamp(Number(value?.fontSize) || 13, 8, 34),
    ...(type === 'notes' ? { slideSize: clamp(Number(value?.slideSize) || 70, 35, 90) } :
      { count: Object.hasOwn(handoutLayouts, value?.count) ? Number(value.count) : 6 }),
  };
}

const escape = text => String(text).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const emu = inches => Math.round(inches * 914400);
const root = 'http://schemas.openxmlformats.org';
const a = root + '/drawingml/2006/main', p = root + '/presentationml/2006/main', r = root + '/officeDocument/2006/relationships';
const prefix = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function position({ x, y, w, h }) {
  return '<a:xfrm><a:off x="' + emu(x) + '" y="' + emu(y) + '"/><a:ext cx="' + emu(w) + '" cy="' + emu(h) + '"/></a:xfrm>';
}

function masterShape(id, name, frame, aspect) {
  const { text = '', type, index, size, color, align = 'l' } = aspect;
  const body = '<a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="' + align + '"/>' +
    (text ? '<a:r><a:rPr sz="' + Math.round(size * 100) + '"><a:solidFill><a:srgbClr val="' + color.slice(1) +
    '"/></a:solidFill></a:rPr><a:t>' + escape(text) + '</a:t></a:r>' : '') + '</a:p>';
  return '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + escape(name) + '"/><p:cNvSpPr/><p:nvPr>' +
    (type ? '<p:ph type="' + type + '"' + (index == null ? '' : ' idx="' + index + '"') + '/>' : '') +
    '</p:nvPr></p:nvSpPr><p:spPr>' + position(frame) + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>' +
    '<p:txBody>' + body + '</p:txBody></p:sp>';
}

function pageFurniture(master) {
  const opts = { color: master.ink, size: master.fontSize };
  return [
    master.header ? masterShape(301, 'Harness Header', { x: .55, y: .3, w: 3.7, h: .49 }, { ...opts, text: master.header }) : '',
    master.footer ? masterShape(302, 'Harness Footer', { x: .55, y: 9.4, w: 4.8, h: .45 }, { ...opts, text: master.footer }) : '',
    master.date ? masterShape(303, 'Harness Date', { x: 4.75, y: .3, w: 2.2, h: .49 }, { ...opts, text: master.date, align: 'r' }) : '',
  ].join('');
}

function background(master) {
  return '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="' + master.background.slice(1) + '"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>';
}

export async function addPageMasters(zip, deck, overrides, addRelation) {
  const notes = deck.notesMaster && pageMaster(deck.notesMaster, 'notes');
  const handout = deck.handoutMaster && pageMaster(deck.handoutMaster, 'handout');
  const read = path => zip.file(path).async('string');
  if (notes) {
    const path = 'ppt/notesMasters/notesMaster1.xml';
    let xml = await read(path);
    xml = xml.replace(/<p:bg>[^]*?<\/p:bg>/, background(notes));
    const w = 7.5 * notes.slideSize / 100, h = Math.min(4, w * 9 / 16);
    xml = xml.replace(/<p:sp>[^]*?<\/p:sp>/g, shape => {
      if (shape.includes('type="sldImg"')) return shape.replace(/<a:xfrm>[^]*?<\/a:xfrm>/, position({ x: (7.5-w)/2,y: 1,w,h }));
      if (shape.includes('type="body"')) return shape.replace(/<a:xfrm>[^]*?<\/a:xfrm>/, position({ x:.66,y:h+1.28,w:6.18,h:7.9-h }));
      return shape;
    });
    xml = xml.replace('</p:spTree>', pageFurniture(notes) + '</p:spTree>');
    zip.file(path, xml);
    const files = Object.keys(zip.files).filter(path => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(path));
    for (const file of files) {
      let page = await read(file);
      page = page.replace(/<p:sp>[^]*?<\/p:sp>/g, shape => {
        if (shape.includes('type="body"')) return shape.replace(/<a:rPr\b([^>]*?)\/>/g,
          (_match, attrs) => '<a:rPr' + attrs + ' sz="' + Math.round(notes.fontSize * 100) + '"/>');
        if (shape.includes('type="sldNum"') && !notes.pageNumbers) return '';
        return shape;
      });
      zip.file(file, page);
    }
  }
  if (handout) {
    const path = 'ppt/handoutMasters/handoutMaster1.xml';
    const art = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
      '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
    const number = handout.pageNumbers ? masterShape(304, 'Page Number', { x: 6.2,y: 9.4,w:.8,h:.42 },
      { type: 'sldNum', index: 7, size: handout.fontSize, color: handout.ink, align: 'r' }) : '';
    zip.file(path, prefix + '<p:handoutMaster xmlns:a="' + a + '" xmlns:p="' + p + '" xmlns:r="' + r + '"><p:cSld>' +
      background(handout) + '<p:spTree>' + art + pageFurniture(handout) + number + '</p:spTree></p:cSld>' +
      '<p:clrMap accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" ' +
      'bg1="lt1" bg2="lt2" tx1="dk1" tx2="dk2" hlink="hlink" folHlink="folHlink"/><p:hf sldNum="' + Number(handout.pageNumbers) +
      '"/></p:handoutMaster>');
    zip.file('ppt/handoutMasters/_rels/handoutMaster1.xml.rels', prefix + '<Relationships xmlns="' + root + '/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="' + r + '/theme" Target="../theme/theme1.xml"/></Relationships>');
    overrides.push('<Override PartName="/' + path + '" ContentType="application/vnd.openxmlformats-officedocument.presentationml.handoutMaster+xml"/>');
    const id = 'rIdHarnessHandout';
    await addRelation('ppt/_rels/presentation.xml.rels', id, 'handoutMaster', 'handoutMasters/handoutMaster1.xml');
    const pres = 'ppt/presentation.xml';
    const xml = await read(pres);
    zip.file(pres, xml.replace(/<p:sldIdLst>/, '<p:handoutMasterIdLst><p:handoutMasterId r:id="' + id +
      '"/></p:handoutMasterIdLst><p:sldIdLst>'));
    const props = 'ppt/presProps.xml';
    const contents = await read(props);
    zip.file(props, contents.replace(/<p:presentationPr([^>]*?)\/>/,
      '<p:presentationPr$1><p:prnPr prnWhat="' + (handout.count === 1 ? 'slides' : 'handouts' + handout.count) + '" hiddenSlides="0"/></p:presentationPr>'));
  }
}
