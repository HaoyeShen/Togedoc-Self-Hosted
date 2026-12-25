import { smartArtGeometry, smartArtLayouts } from './slide-model.mjs';
import { validColor } from './model.mjs';

const diagram = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';
const drawing = 'http://schemas.microsoft.com/office/drawing/2008/diagram';
const main = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const namespaces = 'xmlns:dgm="' + diagram + '" xmlns:a="' + main + '"';
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const relDrawing = 'http://schemas.microsoft.com/office/2007/relationships/diagramDrawing';
const contentType = 'application/vnd.openxmlformats-officedocument.drawingml.';
const token = () => '{' + crypto.randomUUID().toUpperCase() + '}';
const esc = text => String(text).replace(/[&<>"'\u0000-\u001f]/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;', '\t': '&#9;' })[c] ?? '');
const list = value => value == null ? [] : Array.isArray(value) ? value : [value];

export function validSmartArt(nodes) {
  if (!Array.isArray(nodes) || nodes.length < 1 || nodes.length > 40) return false;
  const levels = [];
  return nodes.every((node, index) => {
    if (!node || typeof node.label !== 'string' || node.label.length > 100 || !Number.isInteger(node.parent) ||
        node.parent < -1 || node.parent >= index) return false;
    levels[index] = node.parent < 0 ? 0 : levels[node.parent] + 1;
    return levels[index] < 8;
  });
}

export function smartArtFrame(shape, references, geometry) {
  const nonVisual = /<p:cNvPr\b[^>]*(?:\/>|>[\s\S]*?<\/p:cNvPr>)/.exec(shape)?.[0];
  return '<p:graphicFrame><p:nvGraphicFramePr>' + nonVisual +
    '<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm>' + geometry + '</p:xfrm>' +
    '<a:graphic><a:graphicData uri="' + diagram + '"><dgm:relIds xmlns:dgm="' + diagram + '"' +
    Object.entries(references).map(([key, id]) => ' r:' + key + '="' + id + '"').join('') +
    '/></a:graphicData></a:graphic></p:graphicFrame>';
}

export async function writeSmartArt(zip, item, shape, key, rels, addRelation, overrides) {
  if (!validSmartArt(item.diagramNodes)) return shape;
  const geometry = /<a:xfrm[^>]*>([\s\S]*?)<\/a:xfrm>/.exec(shape)?.[1];
  const size = geometry && /<a:ext cx="(\d+)" cy="(\d+)"/.exec(geometry);
  if (!size) return shape;
  const width = Number(size[1]), height = Number(size[2]);
  const kind = Object.hasOwn(smartArtLayouts, item.diagramType) ? item.diagramType : 'list';
  const title = smartArtLayouts[kind], base = 'urn:togedoc:harness:smartart:';
  const layoutId = base + kind, styleId = base + 'style', colorId = base + 'colors';
  const doc = token(), root = token();
  const ids = item.diagramNodes.map(token), presentation = item.diagramNodes.map(token);
  const edges = item.diagramNodes.map((node, index) => ({
    id: token(), from: ids[node.parent] ?? doc, to: ids[index], par: token(), sibling: token(),
  }));
  const relations = {};
  const drawingId = 'rIdHarnessSmartDrawing' + key;
  const point = (id, label, attrs = '', properties = '') => '<dgm:pt modelId="' + id + '"' + attrs + '>' +
    '<dgm:prSet' + properties + '/><dgm:spPr/>' + (label ? textBody('dgm:t', label) : '') + '</dgm:pt>';
  const order = new Map();
  function connect(from, to, type, id = token(), transitions = '') {
    const orderKey = from + type;
    const index = order.get(orderKey) ?? 0;
    order.set(orderKey, index + 1);
    return '<dgm:cxn modelId="' + id + '" type="' + type + '" srcId="' + from + '" destId="' + to +
      '" srcOrd="' + index + '" destOrd="0"' + (type !== 'parOf' ? ' presId="' + layoutId + '"' : '') + transitions + '/>';
  }
  const model = '<dgm:dataModel ' + namespaces + '><dgm:ptLst>' +
    point(doc, '', ' type="doc"', ' loTypeId="' + layoutId + '" loCatId="' + kind + '" qsTypeId="' + styleId +
      '" qsCatId="simple" csTypeId="' + colorId + '" csCatId="accent1"') +
    point(root, '', ' type="pres"', ' presAssocID="' + doc + '" presName="diagram" presStyleCnt="0"') +
    item.diagramNodes.map((node, i) => point(ids[i], node.label) + point(presentation[i], '', ' type="pres"',
      ' presAssocID="' + ids[i] + '" presName="node" presStyleLbl="node" presStyleIdx="' + i + '" presStyleCnt="' + ids.length + '"')).join('') +
    edges.map(edge => point(edge.par, '', ' type="parTrans" cxnId="' + edge.id + '"') +
      point(edge.sibling, '', ' type="sibTrans" cxnId="' + edge.id + '"')).join('') +
    '</dgm:ptLst><dgm:cxnLst>' +
    edges.map(edge => connect(edge.from, edge.to, 'parOf', edge.id,
      ' parTransId="' + edge.par + '" sibTransId="' + edge.sibling + '"')).join('') +
    connect(doc, root, 'presOf') + ids.map((id, i) => connect(id, presentation[i], 'presOf') +
      connect(presentation[item.diagramNodes[i].parent] ?? root, presentation[i], 'presParOf')).join('') +
    '</dgm:cxnLst><dgm:bg/><dgm:whole/><dgm:extLst><a:ext uri="' + drawing +
    '"><dsp:dataModelExt xmlns:dsp="' + drawing + '" relId="' + drawingId + '" minVer="' + diagram +
    '"/></a:ext></dgm:extLst></dgm:dataModel>';

  const titleMarkup = '<dgm:title val="' + title + '"/><dgm:desc val="Togedoc SmartArt"/>';
  const category = type => titleMarkup + '<dgm:catLst><dgm:cat type="' + type + '" pri="100"/></dgm:catLst>';
  const algorithm = ({ list: 'lin', process: 'snake', cycle: 'cycle', hierarchy: 'hierRoot',
    relationship: 'cycle', matrix: 'snake', pyramid: 'pyra' })[kind];
  const layout = '<dgm:layoutDef ' + namespaces + ' uniqueId="' + layoutId + '">' + category(kind) +
    '<dgm:layoutNode name="diagram"><dgm:alg type="' + algorithm + '"/><dgm:shape/><dgm:presOf/>' +
    '<dgm:forEach name="nodes" axis="des" ptType="node"><dgm:layoutNode name="node" styleLbl="node">' +
    '<dgm:alg type="tx"/><dgm:shape type="roundRect"/><dgm:presOf/></dgm:layoutNode></dgm:forEach>' +
    '</dgm:layoutNode></dgm:layoutDef>';
  const style = '<dgm:styleDef ' + namespaces + ' uniqueId="' + styleId + '">' + category('simple') +
    '<dgm:styleLbl name="node"><dgm:style><a:lnRef idx="1"><a:schemeClr val="accent1"/></a:lnRef>' +
    '<a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef>' +
    '<a:fontRef idx="minor"><a:schemeClr val="tx1"/></a:fontRef></dgm:style></dgm:styleLbl></dgm:styleDef>';
  const fill = validColor(item.fill, '#93b59a').slice(1);
  const line = validColor(item.line, '#527158').slice(1);
  const color = '<dgm:colorsDef ' + namespaces + ' uniqueId="' + colorId + '">' + category('accent1') +
    '<dgm:styleLbl name="node"><dgm:fillClrLst meth="repeat"><a:srgbClr val="' + fill +
    '"/></dgm:fillClrLst><dgm:linClrLst meth="repeat"><a:srgbClr val="' + line +
    '"/></dgm:linClrLst></dgm:styleLbl></dgm:colorsDef>';
  const { boxes, links } = smartArtGeometry(kind, item.diagramNodes);
  let next = 0;
  const drawShape = (id, x, y, w, h, preset, paint, flip, label) =>
    '<dsp:sp modelId="' + id + '"><dsp:nvSpPr><dsp:cNvPr id="' + (++next) + '" name=""/><dsp:cNvSpPr/></dsp:nvSpPr>' +
    '<dsp:spPr><a:xfrm' + (flip ? ' flipV="1"' : '') + '><a:off x="' + Math.round(x * width / 100) +
    '" y="' + Math.round(y * height / 100) + '"/><a:ext cx="' + Math.round(w * width / 100) +
    '" cy="' + Math.round(h * height / 100) + '"/></a:xfrm><a:prstGeom prst="' + preset +
    '"><a:avLst/></a:prstGeom>' + paint + '<a:ln w="12700"><a:solidFill><a:srgbClr val="' + line +
    '"/></a:solidFill></a:ln></dsp:spPr>' + (label ? textBody('dsp:txBody', label, Math.round(Math.min(14, 7 + h / 4) * 100)) : '') + '</dsp:sp>';
  const center = box => [box.x + box.w / 2, box.y + box.h / 2];
  const cache = '<dsp:drawing xmlns:dsp="' + drawing + '" xmlns:a="' + main + '"><dsp:spTree>' +
    '<dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr><dsp:grpSpPr/>' +
    links.map(([from, to]) => {
      const [x1, y1] = center(boxes[from]), [x2, y2] = center(boxes[to]);
      return drawShape(token(), Math.min(x1, x2), Math.min(y1, y2), Math.abs(x1 - x2), Math.abs(y1 - y2),
        'line', '<a:noFill/>', (x2 - x1) * (y2 - y1) < 0);
    }).join('') +
    boxes.map(({ x, y, w, h, label }, i) => drawShape(presentation[i], x, y, w, h, 'roundRect',
      '<a:solidFill><a:srgbClr val="' + fill + '"/></a:solidFill>', false, label)).join('') +
    '</dsp:spTree></dsp:drawing>';

  for (const [ref, type, suffix, mime, body] of [
    ['dm', 'diagramData', '-data.xml', contentType + 'diagramData+xml', model],
    ['lo', 'diagramLayout', '-layout.xml', contentType + 'diagramLayout+xml', layout],
    ['qs', 'diagramQuickStyle', '-style.xml', contentType + 'diagramStyle+xml', style],
    ['cs', 'diagramColors', '-colors.xml', contentType + 'diagramColors+xml', color],
    ['', relDrawing, '-drawing.xml', 'application/vnd.ms-office.drawingml.diagramDrawing+xml', cache],
  ]) {
    const name = 'harness-' + key + suffix;
    const path = 'ppt/diagrams/' + name;
    const id = ref ? 'rIdHarnessSmart' + key + ref : drawingId;
    if (ref) relations[ref] = id;
    zip.file(path, head + body);
    overrides.push('<Override PartName="/' + path + '" ContentType="' + mime + '"/>');
    await addRelation(rels, id, type, '../diagrams/' + name);
  }
  return smartArtFrame(shape, relations, geometry);
}

function textBody(tag, label, size) {
  return '<' + tag + '><a:bodyPr anchor="ctr" lIns="18000" rIns="18000" tIns="0" bIns="0"/><a:lstStyle/>' +
    '<a:p><a:pPr algn="ctr"/><a:r>' + (size ? '<a:rPr sz="' + size + '"><a:solidFill><a:srgbClr val="243D2D"/></a:solidFill></a:rPr>' : '') +
    '<a:t>' + esc(label) + '</a:t></a:r></a:p></' + tag + '>';
}

export function readSmartArt(data, layout) {
  const root = data?.['dgm:dataModel'];
  if (!root) return null;
  const points = new Map(list(root['dgm:ptLst']?.['dgm:pt']).flatMap(point => {
    const id = point['@_modelId'];
    if (!id || point['@_type'] && point['@_type'] !== 'node') return [];
    const label = list(point['dgm:t']?.['a:p']).flatMap(para => list(para['a:r']))
      .map(run => run['a:t']?.['#text'] ?? run['a:t'] ?? '').join(' ').slice(0, 100);
    return [[id, label || '节点']];
  }));
  const source = list(root['dgm:cxnLst']?.['dgm:cxn']).filter(edge =>
    (!edge['@_type'] || edge['@_type'] === 'parOf') && points.has(edge['@_destId']));
  const children = new Map();
  for (const edge of source) {
    const id = points.has(edge['@_srcId']) ? edge['@_srcId'] : '';
    const items = children.get(id) ?? [];
    if (items.length < 40) items.push([edge['@_destId'], Number(edge['@_srcOrd']) || 0]);
    children.set(id, items);
  }
  const nodes = [], seen = new Set();
  function walk(id, parent, depth) {
    if (nodes.length >= 40 || depth >= 8 || seen.has(id)) return;
    seen.add(id);
    const index = nodes.length;
    nodes.push({ label: points.get(id), parent });
    for (const [child] of (children.get(id) ?? []).sort((a, b) => a[1] - b[1])) walk(child, index, depth + 1);
  }
  for (const [id] of (children.get('') ?? []).sort((a, b) => a[1] - b[1])) walk(id, -1, 0);
  for (const id of points.keys()) walk(id, -1, 0);
  const nativeName = layout?.['dgm:layoutDef']?.['@_uniqueId'] ?? '';
  const kind = nativeName.split(':').at(-1);
  const category = list(layout?.['dgm:layoutDef']?.['dgm:catLst']?.['dgm:cat'])[0]?.['@_type'];
  const diagramType = Object.hasOwn(smartArtLayouts, kind) ? kind : Object.hasOwn(smartArtLayouts, category) ?
    category : nodes.some(node => node.parent >= 0) ? 'hierarchy' : 'list';
  return nodes.length ? { type: 'smartart', diagramType, diagramNodes: nodes, nativeSmartArt: true } : null;
}
