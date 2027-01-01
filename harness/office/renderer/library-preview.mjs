import { el } from './ui.mjs';
import { validColor } from '../model.mjs';
import { colName } from '../formula.mjs';

// Bounded, text-only thumbnails. Never inject document HTML or fetch external URLs.
function text(node) {
  if (!node) return '';
  if (typeof node.text === 'string') return node.text.slice(0, 110);
  return (node.content || []).slice(0, 8).map(text).join('').slice(0, 110);
}

function boardPreview(root, objects) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  function point(x, y) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  for (const item of objects.slice(0, 30)) {
    const ink = validColor(item.color, '#2563eb');
    point(item.x, item.y);
    if (item.kind === 'pen') {
      const line = document.createElementNS(ns, 'polyline');
      const pts = [];
      const step = Math.max(1, Math.ceil(item.points.length / 70));
      for (let i = 0; i < item.points.length; i += step) {
        const [dx, dy] = item.points[i];
        point(item.x + dx, item.y + dy);
        pts.push((item.x + dx) + ',' + (item.y + dy));
      }
      line.setAttribute('points', pts.join(' '));
      line.setAttribute('stroke', ink);
      line.setAttribute('stroke-width', String(item.size));
      line.setAttribute('stroke-linecap', 'round');
      line.setAttribute('fill', 'none');
      svg.append(line);
    } else {
      const label = document.createElementNS(ns, 'text');
      label.textContent = item.text.slice(0, 30);
      label.setAttribute('fill', ink);
      label.setAttribute('font-size', String(item.size));
      label.setAttribute('x', String(item.x));
      label.setAttribute('y', String(item.y + item.size));
      point(item.x + label.textContent.length * item.size, item.y + item.size * 1.3);
      svg.append(label);
    }
  }
  if (objects.length) {
    svg.setAttribute('viewBox', [left - 20, top - 20, Math.max(240, right - left + 40), Math.max(100, bottom - top + 40)].join(' '));
    root.append(svg);
  }
}

export function thumbnail(file, fileIcon) {
  const root = el('span', 'library-thumbnail ' + file.type);
  root.setAttribute('aria-hidden', 'true');
  const data = file.content;
  if (file.type === 'word') {
    for (const node of (data.content || []).slice(0, 8)) {
      const value = text(node);
      if (value) root.append(el('span', node.type === 'heading' ? 'preview-title' : '', value));
    }
  } else if (file.type === 'sheet' && Object.keys(data.cells).length) {
    const table = el('span', 'preview-cells');
    for (let row = 1; row <= 6; row++) {
      for (let col = 0; col < 4; col++) {
        const key = colName(col) + row;
        const raw = String(data.cells[key] ?? '');
        table.append(el('span', '', raw.startsWith('=') ? 'ƒx' : raw.slice(0, 14)));
      }
    }
    root.append(table);
  } else if (file.type === 'slide') {
    const slide = data.slides[0];
    if (slide && (slide.title || slide.subtitle)) {
      root.style.backgroundColor = validColor(slide.color);
      const title = el('b', '', (slide.title || '').slice(0, 55));
      title.style.color = validColor(slide.titleColor, '#0f172a');
      const body = el('span', '', (slide.subtitle || '').slice(0, 90));
      body.style.color = validColor(slide.bodyColor, '#475569');
      root.append(title, body);
    }
  } else if (file.type === 'mind') {
    const center = data.nodes.find(node => node.parent === null);
    if (center) {
      const tree = el('span', 'preview-tree');
      tree.append(el('b', '', center.label));
      const children = el('span');
      for (const node of data.nodes.filter(n => n.parent === center.id).slice(0, 3))
        children.append(el('span', '', node.label));
      if (children.childElementCount) tree.append(children);
      root.append(tree);
    }
  } else if (file.type === 'board') boardPreview(root, data.objects);
  else if (file.type === 'python' && data.source) root.append(el('code', '', data.source.slice(0, 240)));
  if (!root.childElementCount) {
    root.classList.add('blank');
    root.append(fileIcon(file.type));
  }
  return root;
}
