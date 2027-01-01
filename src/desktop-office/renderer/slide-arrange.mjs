import { action, el, iconAction, toolGroup } from './ui.mjs';

export function extent(objects) {
  const x = Math.min(...objects.map(item => item.x)), y = Math.min(...objects.map(item => item.y));
  const endX = Math.max(...objects.map(item => item.x + item.width));
  const endY = Math.max(...objects.map(item => item.y + item.height));
  return { x, y, width:endX - x, height:endY - y };
}

export function translateObjects(origins, dx, dy) {
  const box = extent(origins);
  const left = Math.max(-box.x, Math.min(dx, 100 - box.x - box.width));
  const top = Math.max(-box.y, Math.min(dy, 100 - box.y - box.height));
  return origins.map(item => ({ x:item.x + left, y:item.y + top }));
}

// Anchor to the selection when multiple objects are selected. A single object
// aligns to the slide. Distribute by gaps, respecting unequal object sizes.
export function arrangeObjects(items, type) {
  if (!items.length) return false;
  const box = items.length === 1 ? { x:0, y:0, width:100, height:100 } : extent(items);
  if (type === 'distribute-x' || type === 'distribute-y') {
    if (items.length < 3) return false;
    const axis = type.endsWith('x') ? 'x' : 'y', dimension = axis === 'x' ? 'width' : 'height';
    const ordered = [...items].sort((a,b) => a[axis]-b[axis]);
    const occupied = ordered.reduce((sum,item) => sum+item[dimension],0);
    const gap = (box[dimension] - occupied) / (items.length - 1);
    if (gap < 0) return false;
    let position = box[axis];
    for (const item of ordered) {
      item[axis] = position;
      position += item[dimension] + gap;
    }
    return true;
  }
  if (type === 'width' || type === 'height') {
    const axis = type === 'width' ? 'x' : 'y';
    for (const item of items) {
      item[type] = items[0][type];
      item[axis] = Math.min(100 - item[type],item[axis]);
    }
    return true;
  }
  const horizontal = ['left','middle-x','right'].includes(type);
  const axis = horizontal ? 'x' : 'y', dimension = horizontal ? 'width' : 'height';
  const factor = type.startsWith('middle') ? .5 : ['left','top'].includes(type) ? 0 : 1;
  for (const item of items) item[axis] = box[axis] + (box[dimension]-item[dimension])*factor;
  return true;
}

export function selectionControls(get, list, change, redraw, toast) {
  let enabled = false;
  const multi = iconAction('multi-pick','多选对象', () => {
    enabled = !enabled;
    multi.setAttribute('aria-pressed',String(enabled));
  });
  multi.setAttribute('aria-pressed','false');
  const all = iconAction('select-objects','全选本页对象',() => change(list().map(item => item.id)));
  const count = el('span','office-count');
  const specs = [
    ['left','左边缘对齐'],['middle-x','水平居中对齐'],['right','右边缘对齐'],
    ['top','顶端对齐'],['middle-y','垂直居中对齐'],['bottom','底端对齐'],
    ['distribute-x','横向等间距'],['distribute-y','纵向等间距'],['width','统一宽度'],['height','统一高度'],
  ];
  const controls = specs.map(([type,label]) => iconAction('objects-'+type,label,() => {
    if (!arrangeObjects(get(),type)) return toast('对象间距不足，请先拉开对象或减小尺寸。');
    redraw();
  }));
  return {
    groups:[toolGroup(multi,all,count), toolGroup(...controls.slice(0,6)), toolGroup(...controls.slice(6))],
    toggle: event => enabled || event.shiftKey || event.metaKey || event.ctrlKey,
    sync() {
      const n = get().length;
      count.textContent = n + '/' + list().length;
      all.disabled = multi.disabled = !list().length;
      controls.forEach((control,i) => { control.disabled = n < (i < 6 ? 1 : i < 8 ? 3 : 2); });
    },
  };
}
