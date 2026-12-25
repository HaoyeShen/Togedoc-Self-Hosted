import CFB from 'cfb';
import { attachmentName, maxAttachmentBytes } from './slide-model.mjs';

const nativeStream = '\u0001Ole10Native';
const packageClass = '0003000c00000000c000000000000046';
const integer = (value, length) => {
  const buffer = Buffer.alloc(length);
  if (length === 2) buffer.writeUInt16LE(value);
  else buffer.writeUInt32LE(value);
  return buffer;
};

export function makeOlePackage(name, data) {
  const bytes = Buffer.from(data, 'base64');
  if (!bytes.length || bytes.length > maxAttachmentBytes) throw Error('附件已超出 8 MB。');
  const safeName = attachmentName(name);
  const short = Buffer.from(safeName.replace(/[^\x20-\x7e]/g, '_') + '\0', 'ascii');
  const long = Buffer.from(safeName, 'utf16le');
  const unicode = Buffer.concat([integer(long.length / 2, 4), long]);
  const payload = Buffer.concat([integer(2, 2), short, short, integer(0, 2), integer(3, 2),
    integer(short.length, 4), short, integer(bytes.length, 4), bytes, integer(0, 2), unicode, unicode, unicode]);
  const compound = CFB.utils.cfb_new({ root: 'Root Entry', CLSID: packageClass });
  CFB.utils.cfb_add(compound, nativeStream, Buffer.concat([integer(payload.length, 4), payload]));
  CFB.utils.cfb_add(compound, '\u0001Ole', Buffer.concat([Buffer.from([1, 0, 0, 2]), Buffer.alloc(16)]));
  return CFB.write(compound, { type: 'buffer' });
}

export function readOlePackage(buffer) {
  if (buffer.length > maxAttachmentBytes + 1024 * 1024) return null;
  try {
    const entry = CFB.find(CFB.read(buffer, { type: 'buffer' }), '/' + nativeStream);
    const bytes = entry && Buffer.from(entry.content);
    if (!bytes || bytes.length < 20 || bytes.readUInt16LE(4) !== 2) return null;
    let pos = 6;
    function string() {
      const end = bytes.indexOf(0, pos);
      if (end < pos || end - pos > 140 * 4) throw Error();
      const value = bytes.subarray(pos, end).toString('utf8');
      pos = end + 1;
      return value;
    }
    let name = string();
    string();
    pos += 4;
    pos += 4 + bytes.readUInt32LE(pos);
    const length = bytes.readUInt32LE(pos);
    const end = pos + 4 + length;
    if (!length || length > maxAttachmentBytes || end > bytes.length) return null;
    if (end + 6 <= bytes.length) {
      const chars = bytes.readUInt32LE(end + 2);
      if (chars <= 140 && end + 6 + chars * 2 <= bytes.length) name = bytes.subarray(end + 6, end + 6 + chars * 2).toString('utf16le');
    }
    return { name: attachmentName(name), data: bytes.subarray(pos + 4, end).toString('base64') };
  } catch { return null; }
}
