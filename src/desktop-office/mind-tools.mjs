import { layoutMind, limits, mapColors, mapNode } from './model.mjs';

export function descendants(nodes, root) {
  const children = new Map();
  for (const node of nodes) {
    if (!children.has(node.parent)) children.set(node.parent, []);
    children.get(node.parent).push(node.id);
  }
  const result = new Set([root]);
  for (const id of result) for (const child of children.get(id) ?? []) result.add(child);
  return result;
}

// Y.Map enumeration is not a persistent sibling order. Only explicitly
// reordered branches have positions. New peers are appended by default.
export function orderedNodes(nodes) {
  if (!nodes.some(node => Number.isInteger(node.branchOrder))) return nodes;
  const peers = new Map();
  for (const node of nodes) {
    if (!peers.has(node.parent)) peers.set(node.parent, []);
    peers.get(node.parent).push(node);
  }
  const next = [];
  const rank = node => Number.isInteger(node.branchOrder) ? node.branchOrder : Infinity;
  const visit = parent => {
    for (const node of (peers.get(parent) ?? []).sort((a,b) => rank(a) - rank(b))) {
      next.push(node);
      visit(node.id);
    }
  };
  visit(null);
  return next.length === nodes.length ? next : nodes;
}

export function branchActions(nodes, node) {
  const parent = nodes.find(item => item.id === node.parent);
  const peers = nodes.filter(item => item.parent === node.parent);
  const index = peers.indexOf(node);
  const previous = peers[index - 1], following = peers[index + 1];
  return { parent, peers, previous, following, index };
}

export function organizeMind(content, id, command, rows) {
  const { nodes } = content;
  const node = nodes.find(item => item.id === id);
  if (!node) return;
  const { parent, peers, previous, following, index } = branchActions(nodes, node);
  const positions = list => list.forEach((item, i) => { item.branchOrder = i; });
  let selected = node;
  if (command === 'outline') {
    if (!rows?.length || nodes.length + rows.length > limits.nodes) return;
    const added = [];
    let child = nodes.filter(item => item.parent === id).length;
    for (const row of rows) {
      const target = row.parent === -1 ? node : added[row.parent];
      if (!target) return;
      const color = target.parent === null ? mapColors[child++ % mapColors.length] : target.color;
      const entry = mapNode(row.text, target.id, color);
      if (row.task) entry.task = row.task;
      added.push(entry);
    }
    nodes.push(...added);
    selected = added[0];
  } else if (!parent) return;
  else if (command === 'duplicate') {
    const branch = descendants(nodes, id);
    if (nodes.length + branch.size > limits.nodes) return;
    const copies = nodes.filter(item => branch.has(item.id)).map(item => ({
      ...structuredClone(item), id: mapNode('').id
    }));
    const ids = new Map(nodes.filter(item => branch.has(item.id)).map((item, i) => [item.id, copies[i].id]));
    const relations = (content.relations ?? []).filter(edge => ids.has(edge.from) && ids.has(edge.to));
    if (relations.length + (content.relations?.length ?? 0) > limits.nodes) return;
    for (const copy of copies) if (ids.has(copy.parent)) copy.parent = ids.get(copy.parent);
    nodes.push(...copies);
    if (relations.length) content.relations.push(...relations.map(edge => ({ ...edge, from: ids.get(edge.from), to: ids.get(edge.to) })));
    selected = copies.find(copy => copy.id === ids.get(id));
    peers.splice(index + 1, 0, selected);
    positions(peers);
  } else if (command === 'wrap') {
    if (nodes.length >= limits.nodes) return;
    selected = mapNode('新主题', node.parent, node.color);
    nodes.push(selected);
    node.parent = selected.id;
    peers[index] = selected;
    positions(peers);
    delete node.branchOrder;
  } else if (command === 'promote') {
    if (parent.parent === null) return;
    const targets = nodes.filter(item => item.parent === parent.parent);
    targets.splice(targets.indexOf(parent) + 1, 0, node);
    node.parent = parent.parent;
    positions(targets);
  } else if (command === 'indent' && previous) {
    node.parent = previous.id;
    delete node.branchOrder;
  } else if ((command === 'up' && previous) || (command === 'down' && following)) {
    const next = index + (command === 'up' ? -1 : 1);
    [peers[next], peers[index]] = [peers[index], peers[next]];
    positions(peers);
  } else return;
  nodes.splice(0, nodes.length, ...orderedNodes(nodes));
  layoutMind(nodes, content.layout);
  return selected.id;
}
