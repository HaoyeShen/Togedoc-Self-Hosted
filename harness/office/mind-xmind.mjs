import JSZip from 'jszip';
import { Marker, Relationship, RootTopic, Summary, Topic, Workbook } from 'xmind-generator';
import { embeddedImage, layoutMind, limits, mapColors, mapNode, mindMarkers, officeLink } from './model.mjs';

const markers = {
  star: Marker.Star.orange, done: Marker.Task.done, question: Marker.Flag.blue, alert: Marker.Flag.red,
  smile: Marker.Smiley.smile, idea: Marker.Star.green, heart: Marker.Star.red,
};
const tasks = { todo: Marker.Task.start, doing: Marker.Task.half, done: Marker.Task.done };
const orientations = { right: 'org.xmind.ui.logic.right', left: 'org.xmind.ui.logic.left', both: 'org.xmind.ui.map', down: 'org.xmind.ui.org-chart.down' };

export async function exportXmind(name, content) {
  const groups = new Map();
  for (const node of content.nodes) {
    const list = groups.get(node.parent) ?? [];
    list.push(node);
    groups.set(node.parent, list);
  }
  const root = groups.get(null)?.[0];
  if (!root) throw Error('导图需要一个中心主题。');
  function build(node, builder) {
    const children = groups.get(node.id) ?? [];
    builder.ref('topic:' + node.id).children(children.map(child => build(child, Topic(child.label))));
    const note = [node.note, !children.length ? node.summary : ''].filter(Boolean).join('\n');
    if (note) builder.note(note);
    if (node.tag) builder.labels([node.tag]);
    const marks = [];
    if (Object.hasOwn(markers, node.marker) && !(node.task && node.marker === 'done')) marks.push(markers[node.marker]);
    if (Object.hasOwn(tasks, node.task)) marks.push(tasks[node.task]);
    if (marks.length) builder.markers(marks);
    if (embeddedImage(node.image)) {
      const [, type, data] = /^data:image\/(\w+);base64,(.+)$/.exec(node.image);
      builder.image({ name: 'image.' + type, data: Buffer.from(data, 'base64') });
    }
    if (node.summary && children.length) {
      builder.summaries([Summary(node.summary, { from: 'topic:' + children[0].id, to: 'topic:' + children.at(-1).id })]);
    }
    return builder;
  }
  const relations = (content.relations ?? []).map(({ from, to, label }) => Relationship(label, { from: 'topic:' + from, to: 'topic:' + to }));
  const builder = build(root, RootTopic(root.label).sheetTitle(name)).relationships(relations);
  const zip = await JSZip.loadAsync(await Workbook(builder).archive());
  const index = JSON.parse(await zip.file('content.json').async('string'));
  const sheet = index[0];
  sheet.rootTopic.structureClass = orientations[content.layout] ?? orientations.right;
  function enhance(native, node) {
    const href = officeLink(node.url);
    if (href) native.href = href;
    const children = groups.get(node.id) ?? [];
    if (node.boundary && children.length) native.boundaries = [{ id: crypto.randomUUID(), class: 'boundary', range: '(0,' + (children.length - 1) + ')' }];
    for (const [i, child] of (native.children?.attached ?? []).entries()) enhance(child, children[i]);
  }
  enhance(sheet.rootTopic, root);
  zip.file('content.json', JSON.stringify(index));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function importXmind(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  async function read(path, limit) {
    const entry = zip.file(path);
    if (!entry) return;
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      const stream = entry.internalStream('nodebuffer');
      stream.on('data', chunk => {
        size += chunk.length;
        if (size > limit) {
          stream.pause();
          reject(Error('XMind 文件内的资源超过导入上限。'));
        } else chunks.push(chunk);
      });
      stream.on('error', reject);
      stream.on('end', () => resolve(Buffer.concat(chunks, size)));
      stream.resume();
    });
  }
  const json = await read('content.json', 4_000_000);
  if (!json) throw Error('请选择包含 content.json 的新版 XMind 文件。');
  const [sheet] = JSON.parse(json.toString('utf8'));
  if (!sheet?.rootTopic) throw Error('XMind 文件缺少中心主题。');
  const nodes = [];
  const ids = new Map();
  let images = 0;
  async function visit(source, parent, color, depth = 0) {
    if (!source || typeof source.title !== 'string' || nodes.length >= limits.nodes || depth > 80) throw Error('XMind 主题格式无效或数量过多。');
    const node = mapNode(source.title.slice(0, 180), parent, color);
    nodes.push(node);
    ids.set(source.id, node.id);
    if (typeof source.notes?.plain?.content === 'string') node.note = source.notes.plain.content.trim().slice(0, 2000);
    if (typeof source.labels?.[0] === 'string') node.tag = source.labels[0].slice(0, 24);
    const mark = Object.keys(mindMarkers).find(key => source.markers?.some?.(value => value.markerId === markers[key]?.id));
    const task = Object.keys(tasks).find(key => source.markers?.some?.(value => value.markerId === tasks[key].id));
    if (task) node.task = task;
    if (mark && !(task && mark === 'done')) node.marker = mark;
    const url = officeLink(source.href);
    if (url) node.url = url;
    const summary = source.children?.summary?.find?.(item => item.id === source.summaries?.[0]?.topicId)?.title;
    if (typeof summary === 'string') node.summary = summary.slice(0, 80);
    if (source.boundaries?.length) node.boundary = true;
    const image = typeof source.image?.src === 'string' && /^xap:(resources\/[\w./-]+\.(png|jpeg|jpg|gif))$/i.exec(source.image.src);
    if (image) {
      const bytes = await read(image[1], Math.min(5_000_000, 10_000_000 - images));
      if (bytes) {
        images += bytes.length;
        const mime = image[2].toLowerCase() === 'jpg' ? 'jpeg' : image[2].toLowerCase();
        node.image = 'data:image/' + mime + ';base64,' + bytes.toString('base64');
      }
    }
    const children = Array.isArray(source.children?.attached) ? source.children.attached : [];
    for (const [i, child] of children.entries()) await visit(child, node.id, parent === null ? mapColors[i % mapColors.length] : color, depth + 1);
  }
  await visit(sheet.rootTopic, null, mapColors[0]);
  const layout = Object.keys(orientations).find(key => orientations[key] === sheet.rootTopic.structureClass) ?? 'right';
  const relations = Array.isArray(sheet.relationships) ? sheet.relationships.slice(0, limits.nodes).flatMap(item => {
    const from = ids.get(item?.end1Id), to = ids.get(item?.end2Id);
    return from && to && from !== to ? [{ from, to, label: typeof item.title === 'string' ? item.title.slice(0, 60) : '' }] : [];
  }) : [];
  return { type: 'mind', content: { layout, nodes: layoutMind(nodes, layout), relations },
    notice: '已导入 XMind 的首张导图。部分外部样式会使用 Harness 主题。' };
}
