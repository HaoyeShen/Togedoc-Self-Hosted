import { contextActions } from './context-actions.mjs';
import { embeddedImage, layoutMind, limits, mapColors, mapNode, mindBorders, mindCard, mindBounds, mindConnector, mindFrames, mindLayouts, mindMarkers, mindShapes, mindThemes, officeLink, validColor } from '../model.mjs';
import { action, editDialog, el, field, iconAction, iconColor, iconSelect, imageField, selectField, toolGroup, toolPages } from './ui.mjs';
import { glyph } from './icons.mjs';

const svgNS = 'http://www.w3.org/2000/svg';

export function mindEditor(host, file, save, toast, context) {
  let nodes = file.content.nodes;
  let selected = (nodes.find(node => node.parent === null) ?? nodes[0])?.id;
  let zoom = 1;
  const collapsed = new Set();
  const tools = el('div', 'office-editor-toolbar');
  const viewport = el('div', 'mind-scroll');
  const bounds = el('div', 'mind-space');
  const canvas = el('div', 'mind-canvas');
  const edges = document.createElementNS(svgNS, 'svg');
  edges.setAttribute('aria-hidden', 'true');
  canvas.append(edges);
  bounds.append(canvas);
  viewport.append(bounds);
  const outline = el('div', 'mind-outline');
  outline.hidden = true;
  outline.setAttribute('aria-label', '思维导图大纲');
  host.append(tools, viewport, outline);
  const name = field('input', '主题名称');
  name.maxLength = 180;
  const color = iconColor('palette', '主题颜色', '#2563eb');
  const zoomSelect = iconSelect('zoom', '导图缩放', [['0', '适合画布'], ['0.5', '50%'], ['0.75', '75%'], ['1', '100%'], ['1.25', '125%'], ['1.5', '150%']], '1');
  const add = iconAction('branch', '添加子主题', () => addNode(current()));
  const sibling = iconAction('sibling', '添加同级主题', () => addNode(nodes.find(node => node.id === current().parent)));
  const remove = iconAction('remove', '删除分支', () => {
    const node = current();
    if (node.parent === null) return;
    editDialog(host, '删除「' + node.label + '」及其子主题？', [], () => {
      if (node.parent === null || !nodes.some(item => item.id === node.id)) return;
      const descendants = subtree(node.id);
      nodes = nodes.filter(item => !descendants.has(item.id));
      if (file.content.relations) file.content.relations = file.content.relations.filter(relation => !descendants.has(relation.from) && !descendants.has(relation.to));
      for (const id of descendants) collapsed.delete(id);
      selected = node.parent;
      file.content.nodes = nodes;
      save();
      renderCanvas();
    }, '删除');
  });
  const folding = iconAction('collapse', '折叠所选分支', () => {
    if (!collapsed.delete(selected)) collapsed.add(selected);
    renderCanvas();
  });
  const expand = iconAction('expand', '展开全部分支', () => {
    collapsed.clear();
    renderCanvas();
  });
  const fitButton = iconAction('fit', '缩放到适合画布', fit);
  const center = iconAction('center', '定位中心主题', () => {
    selected = nodes.find(node => node.parent === null).id;
    updateSelection();
    if (outline.hidden) buttons.get(selected)?.scrollIntoView({ block: 'center', inline: 'center' });
    else outline.querySelector('input')?.focus();
  });
  const findTopicBtn = iconAction('search', '查找主题', findTopic);
  const exportMdBtn = iconAction('notes', '导出 Markdown 大纲 (.md)', exportMindMarkdown);
  const exportSvgBtn = iconAction('image', '导出 SVG 矢量图 (.svg)', exportMindSvg);
  const layout = iconSelect('layout', '导图结构', Object.entries(mindLayouts), 'right');
  const theme = iconSelect('palette', '导图主题', Object.entries(mindThemes).map(([id, styles]) => [id, styles.label]), 'cobalt');
  const marker = iconSelect('flag', '主题标记', [
    ['', '无标记'], ['star', '星标'], ['done', '已完成'], ['question', '问题'], ['alert', '重点'], ['smile', '微笑'], ['idea', '灵感'], ['heart', '爱心'],
  ], '');
  const move = iconAction('branch', '移动主题到其他分支', moveNode);
  const annotations = iconAction('notes', '编辑主题备注与链接', editAnnotations);
  const relation = iconAction('link', '编辑主题关系线', editRelations);
  const details = iconAction('shape', '节点形状与样式', editNodeStyle);
  const frame = iconAction('boundary', '添加或取消分支外框', () => {
    const node = current();
    if (node.boundary) delete node.boundary;
    else node.boundary = true;
    save();
    drawEdges();
    updateSelection();
  });
  const summary = iconAction('outline', '编辑分支概要', () => {
    const node = current();
    const text = field('input', '概要内容', node.summary ?? '');
    text.maxLength = 80;
    editDialog(host, '分支概要', [['概要（留空移除）', text]], () => {
      if (text.value.trim()) node.summary = text.value.trim();
      else delete node.summary;
      save();
      drawEdges();
      updateSelection();
    });
  });
  let pendingImage;
  let destroyed = false;
  const image = imageField(src => {
    const node = nodes.find(item => item.id === pendingImage);
    if (destroyed || !node || !embeddedImage(src)) return;
    node.image = src;
    save();
    renderCanvas();
  }, toast);
  const insertImage = iconAction('image', '插入主题图片', () => { pendingImage = selected; image.click(); });
  const imagePreview = iconAction('zoom', '预览主题图片', () => {
    const src = current().image;
    if (!embeddedImage(src)) return;
    const modal = el('dialog', 'office-edit-dialog mind-image-preview');
    modal.setAttribute('aria-label', '主题图片');
    const picture = el('img');
    picture.alt = current().label;
    picture.src = src;
    modal.append(iconAction('close', '关闭图片预览', () => modal.close()), picture);
    modal.addEventListener('close', () => modal.remove(), { once: true });
    host.append(modal);
    modal.showModal();
  });
  const removeImage = iconAction('image-off', '移除主题图片', () => {
    delete current().image;
    save();
    renderCanvas();
  });
  const outlineControl = iconAction('outline', '切换导图与大纲', () => {
    outline.hidden = !outline.hidden;
    viewport.hidden = !outline.hidden;
    outlineControl.setAttribute('aria-pressed', String(!outline.hidden));
    fitButton.disabled = zoomSelect.input.disabled = !outline.hidden;
    if (!outline.hidden) renderOutline();
  });
  outlineControl.setAttribute('aria-pressed', 'false');
  toolPages(tools, [
    ['主题与分支', 'branch', toolGroup(add, sibling, remove, move), toolGroup(folding, expand, findTopicBtn)],
    ['标记与关系', 'flag', toolGroup(marker.control, annotations, relation, summary, frame)],
    ['结构与样式', 'layout', toolGroup(layout.control, theme.control, color.control, details,
      iconAction('palette', '编辑画布底色', editBackground)),
      toolGroup(iconAction('layout', '自动布局', () => {
        layoutMind(nodes, file.content.layout);
        save();
        renderCanvas();
        viewport.scrollTo(0, 0);
      }))],
    ['视图', 'outline', toolGroup(outlineControl, zoomSelect.control, fitButton, center, exportMdBtn, exportSvgBtn)],
    ['图片', 'image', toolGroup(insertImage, imagePreview, removeImage, image)],
  ], name);

  function findTopic() {
    const q = field('input', '关键词', '');
    editDialog(host, '查找主题', [['主题关键词', q]], () => {
      const keyword = q.value.trim().toLowerCase();
      if (!keyword) return '请输入关键词。';
      const hit = nodes.find(n => (n.label || '').toLowerCase().includes(keyword));
      if (!hit) return '未找到匹配的主题。';
      selected = hit.id;
      for (let p = nodes.find(item => item.id === hit.parent); p; p = nodes.find(item => item.id === p.parent)) {
        collapsed.delete(p.id);
      }
      renderCanvas();
      buttons.get(hit.id)?.scrollIntoView({ block: 'center', inline: 'center' });
      toast(`已定位到「${hit.label}」。`);
    }, '查找并定位');
  }

  function exportMindMarkdown() {
    const byParent = new Map();
    for (const node of nodes) {
      const list = byParent.get(node.parent) ?? [];
      list.push(node);
      byParent.set(node.parent, list);
    }
    const lines = [];
    const walk = (parentId, depth) => {
      for (const n of byParent.get(parentId) ?? []) {
        if (depth === 0) lines.push('# ' + (n.label || '中心主题'));
        else lines.push('  '.repeat(depth - 1) + '- ' + (n.label || '未命名主题') + (n.note ? ` — ${n.note}` : ''));
        walk(n.id, depth + 1);
      }
    };
    walk(null, 0);
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const filename = (file.name || 'mindmap').replace(/\.[^.]+$/, '') + '.md';
    if (context?.saveLocal) {
      void blob.arrayBuffer().then(bytes => context.saveLocal(filename,bytes,blob.type)).catch(()=>toast('文件导出失败。'));
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('已导出 Markdown 大纲。');
  }

  function exportMindSvg() {
    const visible = visibleNodes();
    const { width, height } = mindBounds(visible);
    const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const rects = visible.map(n => {
      const card = mindCard(n);
      const fill = n.parent === null ? '#2563eb' : (validColor(n.fill, '#ffffff'));
      const textCol = n.parent === null ? '#ffffff' : '#0f172a';
      const stroke = validColor(n.color, '#2563eb');
      return `<rect x="${n.x}" y="${n.y}" width="${card.width}" height="${card.height}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="2"/>` +
        `<text x="${n.x + card.width / 2}" y="${n.y + card.height / 2 + 4}" text-anchor="middle" font-family="sans-serif" font-size="13" fill="${textCol}">${esc(n.label)}</text>`;
    }).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
      `<rect width="100%" height="100%" fill="#f8fafc"/>${edges.innerHTML}${rects}</svg>`;
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const filename = (file.name || 'mindmap').replace(/\.[^.]+$/, '') + '.svg';
    if (context?.saveLocal) {
      void blob.arrayBuffer().then(bytes => context.saveLocal(filename,bytes,blob.type)).catch(()=>toast('文件导出失败。'));
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('已导出 SVG 矢量图。');
  }

  layout.input.addEventListener('change', () => {
    file.content.layout = layout.input.value;
    layoutMind(nodes, file.content.layout);
    save();
    renderCanvas();
    if (outline.hidden) fit();
  });
  theme.input.addEventListener('change', () => {
    file.content.theme = theme.input.value;
    save();
    renderCanvas();
  });
  marker.input.addEventListener('change', () => {
    const node = current();
    if (marker.input.value) node.marker = marker.input.value;
    else delete node.marker;
    save();
    renderCanvas();
  });
  const current = () => nodes.find(node => node.id === selected);
  const buttons = new Map();

  function subtree(id) {
    const descendants = new Set([id]);
    let size = 0;
    while (size !== descendants.size) {
      size = descendants.size;
      for (const item of nodes) if (descendants.has(item.parent)) descendants.add(item.id);
    }
    return descendants;
  }

  function moveNode() {
    const node = current();
    const excluded = subtree(node.id);
    const choices = nodes.filter(item => !excluded.has(item.id));
    const input = selectField('新父主题', choices.map(item => [item.id, item.label || '未命名主题']), node.parent);
    editDialog(host, '移动主题到其他分支', [['新父主题', input]], () => {
      if (!input.value || node.parent === input.value) return;
      node.parent = input.value;
      for (let parent = nodes.find(item => item.id === node.parent); parent; parent = nodes.find(item => item.id === parent.parent)) collapsed.delete(parent.id);
      layoutMind(nodes, file.content.layout);
      save();
      renderCanvas();
      buttons.get(node.id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  function editAnnotations() {
    const node = current();
    const note = field('textarea', '主题备注', node.note ?? '');
    const url = field('input', '主题链接', node.url ?? '');
    const tag = field('input', '主题标签', node.tag ?? '');
    note.maxLength = 2000;
    url.maxLength = 2048;
    tag.maxLength = 24;
    const { buttons } = editDialog(host, '主题备注与链接', [['备注', note], ['链接', url], ['标签', tag]], () => {
      const href = officeLink(url.value);
      if (url.value.trim() && !href) return '请输入完整的 HTTP、HTTPS 或 mailto 链接。';
      if (note.value.trim()) node.note = note.value.trim();
      else delete node.note;
      if (href) node.url = href;
      else delete node.url;
      if (tag.value.trim()) node.tag = tag.value.trim();
      else delete node.tag;
      save();
      renderCanvas();
    });
    if (officeLink(node.url)) {
      const link = el('a', 'office-button', '打开当前链接');
      link.href = node.url;
      if (!window.harnessDesktop) link.target = '_blank';
      link.rel = 'noopener noreferrer';
      buttons.prepend(link);
    }
  }

  function editNodeStyle() {
    const node = current();
    const choice = selectField('节点形状', Object.entries(mindShapes), node.shape ?? 'rounded');
    const border = selectField('边框类型', Object.entries(mindBorders), node.border ?? 'solid');
    const fill = field('input', '节点填充颜色');
    const currentTheme = mindThemes[file.content.theme] ?? mindThemes.cobalt;
    fill.type = 'color';
    fill.value = validColor(node.fill, currentTheme.surface);
    const custom = field('input', '使用自定义填充');
    custom.type = 'checkbox';
    custom.checked = Boolean(node.fill);
    fill.addEventListener('input', () => { custom.checked = true; });
    editDialog(host, '节点形状与样式', [['形状', choice], ['边框', border], ['自定义填充', custom], ['填充颜色', fill]], () => {
      node.shape = choice.value;
      node.border = border.value;
      if (custom.checked) node.fill = fill.value;
      else delete node.fill;
      save();
      renderCanvas();
    });
  }

  function editBackground() {
    const custom = field('input', '使用自定义画布颜色');
    custom.type = 'checkbox';
    custom.checked = Boolean(file.content.background);
    const color = field('input', '画布颜色');
    color.type = 'color';
    color.value = validColor(file.content.background, mindThemes[file.content.theme]?.background ?? mindThemes.cobalt.background);
    color.addEventListener('input', () => { custom.checked = true; });
    editDialog(host, '画布底色', [['自定义底色', custom], ['底色', color]], () => {
      if (custom.checked) file.content.background = color.value;
      else delete file.content.background;
      save();
      renderCanvas();
    });
  }

  function editRelations() {
    const from = current().id;
    const relations = file.content.relations ?? [];
    const find = to => relations.find(item => item.from === from && item.to === to || item.to === from && item.from === to);
    const choices = nodes.filter(item => item.id !== from);
    const select = selectField('关联主题', choices.map(node => [node.id, (find(node.id) ? '已连接 · ' : '') + (node.label || '未命名主题')]), choices[0]?.id);
    const label = field('input', '关系说明', find(select.value)?.label ?? '');
    label.maxLength = 60;
    select.addEventListener('change', () => { label.value = find(select.value)?.label ?? ''; });
    const { dialog, buttons } = editDialog(host, '主题关系线', [['关联主题', select], ['关系说明', label]], () => {
      const existing = find(select.value);
      if (existing) existing.label = label.value.trim();
      else {
        if (relations.length >= limits.nodes) return '这张导图的关系线数量已达上限。';
        relations.push({ from, to: select.value, label: label.value.trim() });
      }
      file.content.relations = relations;
      save();
      drawEdges();
      updateSelection();
    });
    buttons.prepend(action('删除这条关系线', () => {
      file.content.relations = relations.filter(item => item !== find(select.value));
      save();
      drawEdges();
      updateSelection();
      dialog.close();
    }));
  }

  function visibleNodes() {
    const byId = new Map(nodes.map(node => [node.id, node]));
    return nodes.filter(node => {
      let parent = byId.get(node.parent);
      while (parent) {
        if (collapsed.has(parent.id)) return false;
        parent = byId.get(parent.parent);
      }
      return true;
    });
  }

  function fit() {
    const { width, height } = mindBounds(visibleNodes());
    zoom = Math.max(.1, Math.min(1.25, (viewport.clientWidth - 20) / width, (viewport.clientHeight - 20) / height));
    zoomSelect.input.value = '0';
    resizeCanvas();
    viewport.scrollTo(0, 0);
  }

  function addNode(parent) {
    if (!parent || nodes.length >= limits.nodes) return;
    collapsed.delete(parent.id);
    const children = nodes.filter(node => node.parent === parent.id);
    const newColor = parent.parent ? parent.color : mapColors[children.length % mapColors.length];
    const node = mapNode('新主题', parent.id, newColor);
    nodes.push(node);
    if (file.content.layout && file.content.layout !== 'right') layoutMind(nodes, file.content.layout);
    else {
      node.x = parent.x + mindCard(parent).width + 55;
      node.y = children.length ? Math.max(...children.map(item => item.y + mindCard(item).height)) + 20 : parent.y;
    }
    selected = node.id;
    save();
    renderCanvas();
    buttons.get(node.id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const input = outline.hidden ? name : Array.from(outline.querySelectorAll('input')).find(item => item.dataset.node === node.id);
    input?.focus();
    input?.select();
  }

  function resizeCanvas() {
    const { width, height } = mindBounds(visibleNodes());
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    canvas.style.transform = 'scale(' + zoom + ')';
    bounds.style.width = width * zoom + 'px';
    bounds.style.height = height * zoom + 'px';
    edges.setAttribute('width', String(width));
    edges.setAttribute('height', String(height));
    edges.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
  }

  function drawEdges() {
    const visible = visibleNodes();
    const byId = new Map(visible.map(node => [node.id, node]));
    const frames = mindFrames(visible).flatMap(({ node, left, top, right, bottom }) => {
      const rect = document.createElementNS(svgNS, 'rect');
      for (const [key, value] of Object.entries({ x: left - 8, y: top - 8, width: right - left + 16, height: bottom - top + 16, rx: 11 })) {
        rect.setAttribute(key, String(value));
      }
      rect.setAttribute('fill', validColor(node.color, mapColors[0]) + '13');
      rect.setAttribute('stroke', node.boundary ? validColor(node.color, mapColors[0]) : 'none');
      rect.setAttribute('stroke-dasharray', '5 4');
      if (!node.summary) return [rect];
      const text = document.createElementNS(svgNS, 'text');
      text.setAttribute('x', String((left + right) / 2));
      text.setAttribute('y', String(bottom + 23));
      text.setAttribute('class', 'mind-relation-label');
      text.setAttribute('text-anchor', 'middle');
      text.textContent = node.summary;
      return [rect, text];
    });
    function path(from, to, color, relationship = false) {
      const edge = document.createElementNS(svgNS, 'path');
      edge.setAttribute('d', mindConnector(from, to, file.content.layout, relationship));
      edge.setAttribute('fill', 'none');
      edge.setAttribute('stroke', color);
      edge.setAttribute('stroke-width', '2');
      edge.setAttribute('opacity', '.75');
      if (relationship) edge.setAttribute('stroke-dasharray', '6 4');
      return edge;
    }
    const branches = visible.flatMap(node => {
      const parent = byId.get(node.parent);
      return parent ? [path(parent, node, validColor(node.color, mapColors[0]))] : [];
    });
    const relations = (file.content.relations ?? []).flatMap(({ from, to, label }) => {
      const start = byId.get(from), end = byId.get(to);
      if (!start || !end) return [];
      const line = path(start, end, '#2563eb', true);
      if (!label) return [line];
      const text = document.createElementNS(svgNS, 'text');
      text.setAttribute('x', String((start.x + end.x) / 2 + 92));
      text.setAttribute('y', String(Math.max(10, (start.y + end.y) / 2 - 14)));
      text.setAttribute('class', 'mind-relation-label');
      text.setAttribute('text-anchor', 'middle');
      text.textContent = label;
      return [line, text];
    });
    edges.replaceChildren(...frames, ...branches, ...relations);
  }

  function updateSelection() {
    const node = current();
    name.value = node.label;
    color.sync(validColor(node.color, '#2563eb'));
    marker.input.value = node.marker ?? '';
    const folded = collapsed.has(node.id);
    folding.disabled = !nodes.some(item => item.parent === node.id);
    folding.title = folded ? '展开所选分支' : '折叠所选分支';
    folding.setAttribute('aria-label', folding.title);
    folding.setAttribute('aria-pressed', String(folded));
    folding.replaceChildren(glyph(folded ? 'expand' : 'collapse'));
    expand.disabled = !collapsed.size;
    add.disabled = nodes.length >= limits.nodes;
    sibling.disabled = nodes.length >= limits.nodes || node.parent === null;
    remove.disabled = node.parent === null;
    move.disabled = remove.disabled;
    relation.disabled = nodes.length < 2;
    relation.setAttribute('aria-pressed', String((file.content.relations ?? []).some(item => item.from === node.id || item.to === node.id)));
    annotations.setAttribute('aria-pressed', String(Boolean(node.note || node.url)));
    frame.setAttribute('aria-pressed', String(Boolean(node.boundary)));
    summary.setAttribute('aria-pressed', String(Boolean(node.summary)));
    imagePreview.disabled = removeImage.disabled = !node.image;
    for (const [id, button] of buttons) button.setAttribute('aria-pressed', String(id === selected));
    resizeCanvas(); drawEdges();
    for (const input of outline.querySelectorAll('input')) input.classList.toggle('mind-outline-selection', input.dataset.node === selected);
  }

  function position(button, node) {
    button.style.left = node.x + 'px';
    button.style.top = node.y + 'px';
    button.style.borderColor = validColor(node.color, '#2563eb');
    button.style.borderRadius = { rounded: '8px', rectangle: '0', pill: '999px' }[node.shape] ?? '';
    button.style.borderStyle = node.border ?? '';
    button.style.setProperty('--mind-node-fill', validColor(node.fill, ''));
  }

  function renderCanvas() {
    theme.input.value = file.content.theme ?? 'cobalt';
    layout.input.value = file.content.layout ?? 'right';
    const styles = mindThemes[theme.input.value] ?? mindThemes.cobalt;
    for (const surface of [viewport, outline]) {
      for (const key of ['background', 'surface', 'ink']) surface.style.setProperty('--map-' + key, styles[key]);
      if (file.content.background) surface.style.setProperty('--map-background', validColor(file.content.background, styles.background));
    }
    for (const button of buttons.values()) button.remove();
    buttons.clear();
    for (const node of visibleNodes()) {
      const button = action('', () => {
        selected = node.id;
        updateSelection();
      }, 'mind-node' + (node.parent === null ? ' mind-root' : ''));
      updateNodeLabel(button, node);
      if (collapsed.has(node.id)) button.classList.add('mind-node-folded');
      position(button, node);
      let drag;
      function editTopic() {
        selected = node.id;
        updateSelection();
        name.focus();
        name.select();
      }
      button.addEventListener('dblclick', editTopic);
      contextActions(button, () => ({
        editTopic,
        addTopic: nodes.length < limits.nodes ? () => addNode(node) : null,
      }));
      button.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: node.x, top: node.y, moving: false };
        button.setPointerCapture(event.pointerId);
      });
      button.addEventListener('pointermove', event => {
        if (!drag || drag.id !== event.pointerId) return;
        const dx = (event.clientX - drag.x) / zoom;
        const dy = (event.clientY - drag.y) / zoom;
        if (!drag.moving && Math.abs(dx) + Math.abs(dy) < 4) return;
        drag.moving = true;
        node.x = Math.max(12, Math.round(drag.left + dx));
        node.y = Math.max(12, Math.round(drag.top + dy));
        position(button, node);
        resizeCanvas();
        drawEdges();
      });
      const complete = () => {
        if (drag?.moving) save();
        drag = null;
      };
      button.addEventListener('pointerup', complete);
      button.addEventListener('lostpointercapture', complete);
      buttons.set(node.id, button);
      canvas.append(button);
    }
    resizeCanvas();
    drawEdges();
    updateSelection();
    if (!outline.hidden) renderOutline();
  }

  function updateNodeLabel(button, node) {
    if (!button) return;
    const label = node.label || '未命名主题';
    button.setAttribute('aria-label', label);
    const card = mindCard(node);
    button.style.width = card.width + 'px';
    button.style.height = card.height + 'px';
    const text = el('span', 'mind-node-text', card.lines.join('\n'));
    if (node.tag) text.append(el('small', 'mind-node-tag', node.tag));
    button.replaceChildren(text);
    if (embeddedImage(node.image)) {
      const thumbnail = el('img', 'mind-node-image');
      thumbnail.alt = '';
      thumbnail.src = node.image;
      button.prepend(thumbnail);
    }
    button.title = [label, node.tag, node.note, node.url].filter(Boolean).join('\n');
  }

  function renderOutline() {
    const byParent = new Map();
    for (const node of nodes) {
      const siblings = byParent.get(node.parent) ?? [];
      siblings.push(node);
      byParent.set(node.parent, siblings);
    }
    function list(parent) {
      const tree = el('ul');
      for (const node of byParent.get(parent) ?? []) {
        const item = el('li');
        const input = field('input', '大纲主题', node.label);
        input.dataset.node = node.id;
        input.maxLength = 180;
        input.classList.toggle('mind-outline-selection', node.id === selected);
        input.addEventListener('focus', () => { selected = node.id; updateSelection(); });
        input.addEventListener('input', () => {
          node.label = name.value = input.value;
          updateNodeLabel(buttons.get(node.id), node);
          resizeCanvas(); drawEdges();
          save();
        });
        input.addEventListener('keydown', event => {
          if (event.key !== 'Enter' || event.isComposing) return;
          event.preventDefault();
          addNode(event.shiftKey || node.parent === null ? node : nodes.find(item => item.id === node.parent));
        });
        item.append(input);
        if (byParent.has(node.id) && !collapsed.has(node.id)) item.append(list(node.id));
        tree.append(item);
      }
      return tree;
    }
    outline.replaceChildren(list(null));
  }

  name.addEventListener('input', () => {
    const node = current();
    node.label = name.value;
    const button = buttons.get(node.id);
    updateNodeLabel(button, node);
    resizeCanvas(); drawEdges();
    for (const input of outline.querySelectorAll('input')) if (input.dataset.node === node.id) input.value = node.label;
    save();
  });
  color.input.addEventListener('input', () => {
    const node = current();
    node.color = color.input.value;
    position(buttons.get(node.id), node);
    drawEdges();
    save();
  });
  zoomSelect.input.addEventListener('change', () => {
    if (zoomSelect.input.value === '0') return fit();
    zoom = Number(zoomSelect.input.value);
    resizeCanvas();
  });
  renderCanvas();
  return {
    destroy() { destroyed = true; },
    refresh(focus) {
      nodes = file.content.nodes;
      if (focus?.node && nodes.some(node => node.id === focus.node)) {
        selected = focus.node;
        for (let node = current(); node?.parent; node = nodes.find(item => item.id === node.parent)) collapsed.delete(node.parent);
      }
      for (const id of collapsed) if (!nodes.some(node => node.id === id)) collapsed.delete(id);
      if (!current()) selected = nodes.find(node => node.parent === null).id;
      renderCanvas();
      if (focus?.node) buttons.get(selected)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    },
  };
}
