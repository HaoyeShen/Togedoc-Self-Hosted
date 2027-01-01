export async function rasterizeMind(source, type) {
  const image = new Image();
  image.src = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(new Blob([source], { type: 'image/svg+xml' }));
  });
  await image.decode();
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height) throw Error('导图没有可用的画布。');
  const scale = Math.min(2, 7500 / Math.max(width, height), Math.sqrt(22_000_000 / (width * height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  const picture = await new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(Error('导图画布无法导出。'));
  }, type === 'pdf' ? 'image/jpeg' : 'image/png', .94));
  if (type === 'png') return picture;
  return pdfWithImage(await picture.arrayBuffer(), canvas.width, canvas.height);
}

function pdfWithImage(image, width, height) {
  const [pageWidth, pageHeight] = width >= height ? [842, 595] : [595, 842];
  const scale = Math.min((pageWidth - 48) / width, (pageHeight - 48) / height);
  const shownWidth = (width * scale).toFixed(3), shownHeight = (height * scale).toFixed(3);
  const x = ((pageWidth - shownWidth) / 2).toFixed(3), y = ((pageHeight - shownHeight) / 2).toFixed(3);
  const commands = 'q\n' + shownWidth + ' 0 0 ' + shownHeight + ' ' + x + ' ' + y + ' cm\n/Map Do\nQ\n';
  const buffers = [];
  const offsets = [0];
  let size = 0;
  function write(value) {
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value);
    size += bytes.byteLength;
    buffers.push(bytes);
  }
  function object(...values) {
    const id = offsets.length;
    offsets.push(size);
    write(id + ' 0 obj\n');
    values.forEach(write);
    write('\nendobj\n');
  }
  write('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object('<< /Type /Pages /Count 1 /Kids [3 0 R] >>');
  object('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pageWidth + ' ' + pageHeight +
    '] /Resources << /XObject << /Map 4 0 R >> >> /Contents 5 0 R >>');
  object('<< /Type /XObject /Subtype /Image /Width ' + width + ' /Height ' + height +
    ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + image.byteLength + ' >>\nstream\n', image, '\nendstream');
  object('<< /Length ' + commands.length + ' >>\nstream\n', commands, 'endstream');
  const xref = size;
  write('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
  for (const start of offsets.slice(1)) write(String(start).padStart(10, '0') + ' 00000 n \n');
  write('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return new Blob(buffers, { type: 'application/pdf' });
}

import { embeddedImage, mindCard, mindThemes, validColor } from '../model.mjs';

export function contrastInk(fill) {
  const [r,g,b] = fill.slice(1).match(/../g).map(pair => parseInt(pair, 16) / 255)
    .map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b > .179 ? '#0f172a' : '#ffffff';
}

export function mindSvg(content, visible, {width, height, x, y}, edges) {
  const styles = mindThemes[content.theme] ?? mindThemes.cobalt;
  const bg = validColor(content.background, styles.background);
  const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const rects = visible.map(n => {
    const card = mindCard(n);
    const fill = validColor(n.fill, n.parent === null ? '#2563eb' : styles.surface);
    const ink = contrastInk(fill);
    const stroke = validColor(n.color, '#2563eb');
    const radius = n.shape === 'rectangle' ? 0 : n.shape === 'pill' ? card.height / 2 : 8;
    const dash = n.border === 'dashed' ? '5 4' : n.border === 'dotted' ? '1 3' : 'none';
    const image = embeddedImage(n.image);
    const center = (card.width + (image ? 31 : 0)) / 2;
    return '<g transform="translate(' + n.x + ' ' + n.y + ')" fill="' + ink + '" text-anchor="middle">' +
      '<rect width="' + card.width + '" height="' + card.height + '" rx="' + radius + '" fill="' + fill +
      '" stroke="' + stroke + '" stroke-dasharray="' + dash + '" stroke-width="1.5"/>' +
      (image ? '<image x="7" y="6" width="27" height="26" href="' + image + '"/>' : '') +
      card.lines.map((line, i) => '<text x="' + center + '" y="' + (23 + i * 18) + '">' + esc(line) + '</text>').join('') +
      (n.tag ? '<text x="' + center + '" y="' + (card.height - 5) + '" font-size="10">' + esc(n.tag) + '</text>' : '') + '</g>';
  }).join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" font-size="13" font-family="sans-serif" width="' + width +
    '" height="' + height + '" viewBox="' + [x,y,width,height].join(' ') + '"><rect x="' + x + '" y="' + y +
    '" width="' + width + '" height="' + height + '" fill="' + bg + '"/><g fill="' + contrastInk(bg) + '">' +
    edges + '</g>' + rects + '</svg>';
}
