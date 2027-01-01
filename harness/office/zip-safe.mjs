/** Read a JSZip entry with a hard decompressed byte cap to prevent ZIP bombs. */
export function readZipBytes(zip, path, limit = 30_000_000) {
  const entry = zip.file(path);
  if (!entry) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const stream = entry.internalStream('nodebuffer');
    stream.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        stream.pause();
        reject(new Error('文档压缩内容超出导入大小上限。'));
      } else {
        chunks.push(chunk);
      }
    });
    stream.on('error', reject);
    stream.on('end', () => resolve(Buffer.concat(chunks, size)));
    stream.resume();
  });
}

export async function readZipText(zip, path, limit = 30_000_000) {
  const bytes = await readZipBytes(zip, path, limit);
  return bytes ? bytes.toString('utf8') : '';
}
