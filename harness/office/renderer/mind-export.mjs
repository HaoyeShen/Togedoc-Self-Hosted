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
