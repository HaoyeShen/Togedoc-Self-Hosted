// Matches the board objects shared by the browser and the Python server.
// Only persist supported fields. File import must not create executable DOM.
export function boardContent(value) {
  const objects = value?.objects;
  if (!Array.isArray(objects) || objects.length > 20000) throw Error('白板最多可包含 20000 个对象。');
  const ids = new Set();
  const finite = (n, limit = 10000000) => Number.isFinite(n) && Math.abs(n) <= limit;
  const point = p => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]);
  return { objects: objects.map(item => {
    const { id, x, y, time, kind, size, color, points, text } = item || {};
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id) || ids.has(id) ||
      !finite(x) || !finite(y) || !finite(time, 1e15) || !finite(size, 120) || size <= 0 ||
      typeof color !== 'string' || !/^#[a-f0-9]{6}$/i.test(color)) throw Error('白板对象的编号、坐标或样式无效。');
    ids.add(id);
    const data = { id, x, y, time, kind, size, color };
    if (kind === 'pen' && Array.isArray(points) && points.length && points.length <= 200000 && points.every(point))
      return { ...data, points };
    if (kind === 'text' && typeof text === 'string' && [...text].length <= 30000) return { ...data, text };
    throw Error('白板笔迹或文本格式无效。');
  }) };
}
