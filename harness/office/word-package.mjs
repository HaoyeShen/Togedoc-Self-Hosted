import { createHash } from 'node:crypto';
import JSZip from 'jszip';
import { readZipText } from './zip-safe.mjs';
import {
  ImportedXmlComponent, Bookmark, CommentRangeEnd, CommentRangeStart, CommentReference, DeletedTextRun, Document, EndnoteReferenceRun,
  ExternalHyperlink, Footer, FootnoteReferenceRun, Header, HeadingLevel, ImageRun, InsertedTextRun,
  Packer, PageBreak, PageNumber, Paragraph, SimpleField, Table, TableCell, TableOfContents, TableRow, TextRun, WidthType,
} from 'docx';
import { officeLink, validColor } from './model.mjs';
import { wordPageSettings, wordPaperSizes, wordSections, wordThemes } from './word-pages.mjs';
import { catalogNames } from './word-references.mjs';
import { formulaOmml } from './slide-formulas.mjs';

const dateOf = value => new Date(Number(value) > 0 && Number(value) < 8.64e15 ? Number(value) : Date.now());
const bookmarkName = value => typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{1,38}$/.test(value) ? value : '';
const xmlEscape = value => String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')
  .replace(/[&<>"']/g, s => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;' })[s]);
const hash = data => createHash('sha256').update(data).digest('hex');
async function documentHash(zip) {
  const parts = Object.keys(zip.files).filter(path => /^word\/(?:document|settings|comments\w*|footnotes|endnotes|header\d+|footer\d+|styles|numbering)\.xml$/.test(path) ||
    path.startsWith('word/media/') && !zip.files[path].dir).sort();
  const digest = createHash('sha256');
  for (const path of parts) {
    digest.update(path + '\0');
    digest.update(hash(await zip.file(path).async('nodebuffer')));
  }
  return digest.digest('hex');
}

function runProperties(marks, theme) {
  const has = (t) => marks.some((m) => m.type === t);
  const style = marks.find(mark => mark.type === 'textStyle')?.attrs;
  const points = /^(\d+(?:\.\d+)?)(pt|px)$/.exec(style?.fontSize || '');
  const size = points ? Math.max(2, Math.min(192, Math.round(Number(points[1]) * (points[2] === 'pt' ? 2 : 1.5)))) : 22;
  const color = validColor(style?.color, '').slice(1) || undefined;
  const highlight = validColor(style?.backgroundColor, '').slice(1);
  return {
    bold: has("bold"),
    italics: has("italic"),
    strike: has("strike"),
    superScript: has('superscript'),
    subScript: has('subscript'),
    underline: has("underline") ? {} : void 0,
    font: typeof style?.fontFamily === 'string' && /^[\p{L}\p{N} ._-]{1,60}$/u.test(style.fontFamily) ? style.fontFamily : theme.font,
    size, color, ...(highlight ? { shading: { fill: highlight } } : {})
  };
}

// The embedded document retains exact LaTeX for editing in Togedoc. Supply
// native Office Math too, so other word processors can display the equation.
function mathRun(node) {
  const latex = String(node.attrs?.latex || '');
  try {
    const xml = formulaOmml(latex, 'word');
    if (xml.includes('<m:t>')) {
      const [omml] = ImportedXmlComponent.fromXmlString(xml).root;
      if (omml?.rootKey === 'm:oMath') return omml;
    }
  } catch { /* Incomplete expressions still have a readable representation. */ }
  return new TextRun({text:latex,font:'Cambria Math'});
}

function inline(nodes = [], context) {
  return nodes.flatMap((n) => {
    if (n.type === 'mathInline' || n.type === 'mathBlock') return [mathRun(n)];
    if (n.type === "hardBreak") return [new TextRun({ break: 1 })];
    if (n.type === 'footnote' || n.type === 'endnote') {
      const text = typeof n.attrs?.text === 'string' ? n.attrs.text.slice(0, 2000) : '';
      const Reference = n.type === 'footnote' ? FootnoteReferenceRun : EndnoteReferenceRun;
      return text ? [new Reference({ children: text.split('\n').map(line => new Paragraph(line)) })] : [];
    }
    if (n.type === 'wordReference') {
      const anchor = bookmarkName(n.attrs?.anchor);
      return anchor ? [new SimpleField('REF ' + anchor + ' \\h', n.attrs?.label || '引用')] : [];
    }
    if (n.type === "text") {
      const marks = n.marks || [];
      const options = { text: n.text || '', ...runProperties(marks, context.theme) };
      const format = marks.find(mark => mark.type === 'trackedFormat');
      if (format) options.revision = { id: ++context.changeId, author: 'Togedoc',
        date: dateOf(format.attrs?.created).toISOString(), ...runProperties(format.attrs?.before ?? [], context.theme) };
      const insertion = marks.find(mark => mark.type === 'trackedInsertion');
      const deletion = marks.find(mark => mark.type === 'trackedDeletion');
      const change = deletion ?? insertion;
      const changeOptions = change ? { id: ++context.changeId, author: 'Togedoc', date: dateOf(change.attrs?.created).toISOString() } : null;
      const run = deletion ? new DeletedTextRun({ ...options, ...changeOptions }) :
        insertion ? new InsertedTextRun({ ...options, ...changeOptions }) : new TextRun(options);
      const comment = context.spans.get(n);
      const index = marks.find(mark => mark.type === 'wordIndex');
      const fields = [];
      if (index?.attrs?.text && !context.index.has(index.attrs.id)) {
        context.index.add(index.attrs.id);
        fields.push(new SimpleField('XE "' + index.attrs.text.replace(/["\\]/g, '').slice(0, 100) + '"'));
      }
      if (comment?.start) fields.push(new CommentRangeStart(comment.start.id));
      const link = marks.find((m) => m.type === "link");
      const url = officeLink(link?.attrs?.href);
      fields.push(url && !change ? new ExternalHyperlink({ children: [run], link: url }) : run);
      if (comment?.end) fields.push(new CommentRangeEnd(comment.end.id), new TextRun({ children: [new CommentReference(comment.end.id)] }));
      return fields;
    }
    return inline(n.content, context);
  });
}
function paragraphProperties(n) {
  return {
    heading: n.type === "heading" ? [
      HeadingLevel.HEADING_1,
      HeadingLevel.HEADING_2,
      HeadingLevel.HEADING_3
    ][Math.min(3, n.attrs?.level || 1) - 1] : void 0,
    alignment: n.attrs?.textAlign || "left",
    spacing: { after: 180, line: [1, 1.15, 1.5, 2, 3].includes(n.attrs?.lineSpacing) ? Math.round(n.attrs.lineSpacing * 240) : 340 },
    ...(Number.isInteger(n.attrs?.indent) && n.attrs.indent >= 0 && n.attrs.indent <= 4 ?
      { indent: { firstLine: n.attrs.indent * 220, firstLineChars: n.attrs.indent * 100 } } : {}),
  };
}

function blocks(nodes = [], context) {
  return nodes.flatMap((n) => {
    if (n.type === "table")
      return [
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: (n.content || []).map(
            (r) => new TableRow({
              children: (r.content || []).map(
                (c) => new TableCell({
                  children: blocks(c.content, context),
                  columnSpan: c.attrs?.colspan || 1,
                  rowSpan: c.attrs?.rowspan || 1
                })
              ),
              tableHeader: r.content?.every(cell => cell.type === 'tableHeader'),
            })
          )
        })
      ];
    if (n.type === 'mathBlock')
      return [new Paragraph({children:[mathRun(n)],alignment:'center',spacing:{before:120,after:180}})];
    if (n.type === 'taskList') return (n.content || []).flatMap(item => {
      const [first, ...rest] = item.content || [];
      const marker = new TextRun({text:item.attrs?.checked ? '☑ ' : '☐ ',font:'Segoe UI Symbol'});
      const plain = first?.type === 'paragraph';
      return [
        new Paragraph({children:[marker,...(plain ? inline(first.content,context) : [])],spacing:{after:120}}),
        ...blocks(plain ? rest : item.content,context),
      ];
    });
    if (n.type === 'callout') {
      const fill = {tip:'EEF2FF',warning:'FFF6DA',danger:'FFF1F2'}[n.attrs?.tone];
      return (n.content || []).flatMap(child => child.type === 'paragraph' ?
        [new Paragraph({...paragraphProperties(child),children:inline(child.content,context),
          shading:{fill:typeof fill === 'string' ? fill : 'EFF6FF'},indent:{left:190,right:190}})] :
        blocks([child],context));
    }
    if (n.type === "bulletList" || n.type === "orderedList")
      return (n.content || []).flatMap(
        (li, i) => (li.content || []).map(
          (p) => new Paragraph({
            children: [
              ...n.type === "orderedList" ? [new TextRun(`${i + 1}. `)] : [],
              ...inline(p.content, context)
            ],
            ...n.type === "bulletList" ? { bullet: { level: 0 } } : {},
            spacing: { after: 120 }
          })
        )
      );
    if (n.type === "image") {
      const match = /^data:image\/(png|jpe?g|gif);base64,(.+)$/.exec(
        n.attrs?.src || ""
      );
      if (!match) return [new Paragraph("[图片]")];
      return [
        new Paragraph({
          children: [
            new ImageRun({
              data: Buffer.from(match[2], "base64"),
              type: match[1] === "jpg" ? "jpeg" : match[1],
              transformation: { width: 440, height: 280 }
            })
          ]
        })
      ];
    }
    if (n.type === "blockquote") return blocks(n.content, context);
    if (n.type === "horizontalRule")
      return [new Paragraph("─────────────────────────────────")];
    if (n.type === 'pageBreak') return [new Paragraph({ children: [new PageBreak()] })];
    if (n.type === 'wordBlock') {
      const attrs = n.attrs ?? {};
      if (attrs.kind === 'cover') return [
        new Paragraph({ text: attrs.title || '文档标题', heading: HeadingLevel.TITLE, alignment: 'center', spacing: { before: 3100, after: 440 } }),
        new Paragraph({ text: attrs.subtitle || '', alignment: 'center' }),
        new Paragraph({ children: [new PageBreak()] }),
      ];
      if (attrs.kind === 'toc') return [new TableOfContents('目录', { hyperlink: true, headingStyleRange: '1-' + Math.min(3, Math.max(1, Number(attrs.level) || 3)) })];
      if (attrs.kind === 'index') return [new Paragraph({ children: [new SimpleField('INDEX')], spacing: { before: 240 } })];
      if (['figures', 'tables'].includes(attrs.kind)) return [new TableOfContents(catalogNames[attrs.kind], { hyperlink: true, captionLabel: attrs.kind === 'figures' ? '图' : '表' })];
      return [];
    }
    let children = inline(n.content, context);
    if (n.attrs?.caption) {
      const caption = n.attrs.caption;
      const name = caption.kind === 'table' ? '表' : '图';
      const seq = ++context.caption[caption.kind === 'table' ? 'table' : 'figure'];
      children = [new TextRun(name + ' '), new SimpleField('SEQ ' + name + ' \\* ARABIC', String(seq)), new TextRun(' ' + (caption.label ?? ''))];
    }
    const anchor = bookmarkName(n.attrs?.bookmark);
    if (anchor) children = [new Bookmark({ id: anchor, children })];
    return [
      new Paragraph({
        children,
        ...paragraphProperties(n),
        ...(n.attrs?.paragraphRevision ? { revision: { id: ++context.changeId, author: 'Togedoc',
          date: dateOf(n.attrs.paragraphRevision.created).toISOString(), ...paragraphProperties(n.attrs.paragraphRevision.before ?? {}) } } : {}),
      })
    ];
  });
}
function commentsOf(content) {
  const records = new Map();
  const spans = new Map();
  function visit(node) {
    if (node.type === 'text') {
      for (const mark of node.marks ?? []) {
        if (mark.type !== 'wordComment' || !mark.attrs?.id || typeof mark.attrs.text !== 'string') continue;
        const current = records.get(mark.attrs.id);
        if (current) current.last = node;
        else records.set(mark.attrs.id, { id: records.size, first: node, last: node,
          text: mark.attrs.text.slice(0, 1200), date: dateOf(mark.attrs.created) });
      }
    }
    for (const child of node.content ?? []) visit(child);
  }
  visit(content);
  const comments = [];
  for (const comment of records.values()) {
    spans.set(comment.first, { ...spans.get(comment.first), start: comment });
    spans.set(comment.last, { ...spans.get(comment.last), end: comment });
    comments.push({ id: comment.id, author: 'Togedoc', initials: 'T', date: comment.date, children: [new Paragraph(comment.text)] });
  }
  return { comments, spans };
}

export async function exportWord(file) {
  const content = file.content;
  const first = wordPageSettings(content.pageSettings);
  const theme = wordThemes[first.theme];
  const mm = value => Math.round(value / 25.4 * 1440);
  const collected = commentsOf(content);
  const context = { ...collected, theme, changeId: 0, index: new Set(), caption: { figure: 0, table: 0 } };
  const entries = wordSections(content);
  const headerMarks = new Map();
  function properties(settings, mode, index) {
    const { width, height } = wordPaperSizes[settings.size];
    const edge = settings.border ? { style: 'single', size: 10, color: settings.border.slice(1), space: 20 } : undefined;
    return {
      type: mode,
      titlePage: settings.firstDifferent,
      page: {
        size: { width, height, orientation: settings.orientation },
        margin: { top: mm(settings.top), bottom: mm(settings.bottom), left: mm(settings.left), right: mm(settings.right), header: 360, footer: 360, gutter: mm(settings.gutter) },
        ...(settings.pageNumbers && (!index || settings.restartPageNumbers) ? { pageNumbers: { start: Math.round(settings.pageNumberStart) } } : {}),
        ...(settings.vertical ? { textDirection: 'tbRl' } : {}),
        ...(edge ? { borders: { pageBorders: { offsetFrom: 'page' }, pageBorderTop: edge, pageBorderLeft: edge,
          pageBorderRight: edge, pageBorderBottom: edge } } : {}),
      },
      ...(settings.manuscript ? { grid: { type: 'linesAndChars', linePitch: 360, charSpace: 0 } } : {}),
      ...(settings.lineNumbers ? { lineNumbers: { countBy: 1, start: 1, restart: 'continuous' } } : {}),
      column: { count: settings.columns, space: 340, equalWidth: true },
    };
  }
  const headersUsed = entries.some(({ settings }) => settings.header || settings.firstHeader || settings.evenHeader || settings.watermark || settings.background !== first.background);
  const footersUsed = entries.some(({ settings }) => settings.footer || settings.firstFooter || settings.evenFooter || settings.pageNumbers);
  const even = entries.some(({ settings }) => settings.evenDifferent);
  const markerPrefix = 'HarnessPageDecor' + crypto.randomUUID().replaceAll('-', '');
  const sections = entries.map(({ blocks: segment, settings, mode, revision }, index) => {
    const section = {
      properties: properties(settings, mode, index),
      children: segment.length ? blocks(segment, context) : [new Paragraph('')],
    };
    if (revision) section.properties.revision = {
      id: ++context.changeId, author: 'Togedoc', date: dateOf(revision.created).toISOString(),
      ...properties(wordPageSettings({ ...(index ? first : {}), ...revision.before }), mode, index),
    };
    function header(text) {
      const children = [new Paragraph(text)];
      if (settings.watermark || settings.background !== first.background) {
        const marker = markerPrefix + headerMarks.size;
        headerMarks.set(marker, settings);
        children.push(new Paragraph(marker));
      }
      return new Header({ children });
    }
    function footer(text) {
      const children = [new TextRun(text)];
      if (settings.pageNumbers) children.push(new TextRun({ children: [text ? '　' : '', PageNumber.CURRENT] }));
      return new Footer({ children: [new Paragraph({ children, alignment: 'center' })] });
    }
    if (headersUsed) section.headers = { default: header(settings.header), ...(settings.firstDifferent ? { first: header(settings.firstHeader) } : {}),
      ...(even ? { even: header(settings.evenDifferent ? settings.evenHeader : settings.header) } : {}) };
    if (footersUsed) section.footers = { default: footer(settings.footer), ...(settings.firstDifferent ? { first: footer(settings.firstFooter) } : {}),
      ...(even ? { even: footer(settings.evenDifferent ? settings.evenFooter : settings.footer) } : {}) };
    return section;
  });
  const doc = new Document({
    creator: 'Togedoc Harness',
    title: file.name,
    sections,
    ...(first.theme !== 'default' ? { styles: { default: {
      document: { run: { font: theme.font, color: theme.ink.slice(1) } },
      heading1: { run: { font: theme.font, color: theme.heading.slice(1), size: 40, bold: true }, paragraph: { spacing: { before: 220, after: 120 }, outlineLevel: 0 } },
      heading2: { run: { font: theme.font, color: theme.heading.slice(1), size: 32, bold: true }, paragraph: { spacing: { before: 190, after: 110 }, outlineLevel: 1 } },
      heading3: { run: { font: theme.font, color: theme.heading.slice(1), size: 26, bold: true }, paragraph: { spacing: { before: 150, after: 100 }, outlineLevel: 2 } },
    } } } : {}),
    ...(first.background ? { background: { color: first.background.slice(1) } } : {}),
    evenAndOddHeaderAndFooters: even,
    ...(collected.comments.length ? { comments: { children: collected.comments } } : {}),
    ...(content.review?.locked ? { protection: { type: 'readOnly' } } : {}),
    features: { trackRevisions: content.review?.tracking === true, updateFields: true },
  });
  const zip = await JSZip.loadAsync(await Packer.toBuffer(doc));
  for (const [kind, rule] of [['footnote', first.footnoteRule], ['endnote', first.endnoteRule]]) {
    const path = 'word/' + kind + 's.xml';
    if (rule === 'default' || !zip.file(path)) continue;
    const notePart = await zip.file(path).async('string');
    const target = new RegExp('<w:' + kind + '\\b[^>]*w:type="separator"[^>]*>[\\s\\S]*?</w:' + kind + '>');
    zip.file(path, notePart.replace(target, body => body.replace('<w:separator/>', rule === 'full' ? '<w:continuationSeparator/>' : '')));
  }
  if (headerMarks.size) {
    for (const path of Object.keys(zip.files).filter(key => /^word\/header\d+\.xml$/.test(key))) {
      let xml = await zip.file(path).async('string');
      for (const [marker, settings] of headerMarks) {
        if (!xml.includes(marker)) continue;
        const dimensions = wordPaperSizes[settings.size];
        const width = (settings.orientation === 'landscape' ? dimensions.height : dimensions.width) / 20;
        const height = (settings.orientation === 'landscape' ? dimensions.width : dimensions.height) / 20;
        const background = settings.background !== first.background ? '<w:r><w:pict><v:rect xmlns:v="urn:schemas-microsoft-com:vml" id="HarnessPageFill" style="position:absolute;left:0;top:0;width:' + width + 'pt;height:' + height +
          'pt;z-index:-251658244;mso-position-horizontal-relative:page;mso-position-vertical-relative:page" fillcolor="' + (settings.background || '#FFFFFF') + '" stroked="f"/></w:pict></w:r>' : '';
        const watermark = settings.watermark ? '<w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml" id="HarnessWatermark" type="#_x0000_t136" ' +
          'style="position:absolute;width:460pt;height:70pt;rotation:315;z-index:-251654144;mso-position-horizontal:center;mso-position-horizontal-relative:page;mso-position-vertical:center;mso-position-vertical-relative:page" fillcolor="#AAAAAA" stroked="f">' +
          '<v:fill opacity=".22"/><v:textpath on="t" fitshape="t" style="font-family:Microsoft YaHei;font-size:1pt" string="' +
          xmlEscape(settings.watermark) + '"/></v:shape></w:pict></w:r>' : '';
        xml = xml.replace(new RegExp('<w:p(?:\\s[^>]*)?>(?:(?!</w:p>)[\\s\\S])*?' + marker + '(?:(?!</w:p>)[\\s\\S])*?</w:p>'),
          () => '<w:p>' + background + watermark + '</w:p>');
      }
      zip.file(path, xml);
    }
  }
  const meta = 'customXml/harness-word.xml';
  zip.file(meta, '<?xml version="1.0" encoding="UTF-8"?><h:word xmlns:h="urn:togedoc:harness:word:1" sha="' + await documentHash(zip) + '">' +
    Buffer.from(JSON.stringify(content)).toString('base64') + '</h:word>');
  const rels = 'word/_rels/document.xml.rels';
  const relationships = await zip.file(rels).async('string');
  zip.file(rels, relationships.replace('</Relationships>',
    '<Relationship Id="rIdHarnessContent" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../' + meta + '"/></Relationships>'));
  return { buffer: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' };
}

export async function restoreWordPackage(buffer) {
  try {
    const zip = await JSZip.loadAsync(buffer);
    if (!zip.file('customXml/harness-word.xml')) return null;
    const xml = await readZipText(zip, 'customXml/harness-word.xml', 30_000_000);
    const match = /sha="([0-9a-f]{64})">([A-Za-z0-9+/]+={0,2})<\/h:word>$/.exec(xml);
    if (!match) return null;
    if (await documentHash(zip) !== match[1]) return null;
    const content = JSON.parse(Buffer.from(match[2], 'base64').toString('utf8'));
    return content?.type === 'doc' && Array.isArray(content.content) ? content : null;
  } catch { return null; }
}
