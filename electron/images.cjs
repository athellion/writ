// Pictures: what kind they are and how big, read from the first bytes of the file itself (so no
// picture library is needed), and turning them into the "data:" addresses the page keeps them as.
//
// A picture in a Word document lives inside the document as data (the editor keeps it as a
// "data:image/png;base64,…" address), so a document stays one file, as Word's do.

// The width of the writing on an A4 page with 2.5 cm margins, in screen pixels (16 cm at 96 per inch):
// pictures are never shown or saved wider than this.
const TEXT_WIDTH = 605;

// { type: 'png' | 'jpg' | 'gif' | 'bmp', width, height } for a picture's bytes, or null.
function pictureInfo(buf) {
  if (!buf || buf.length < 24) return null;
  // PNG: the size is in the first block (IHDR)
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') {
    return { type: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // GIF
  if (buf.toString('latin1', 0, 3) === 'GIF') return { type: 'gif', width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  // BMP
  if (buf[0] === 0x42 && buf[1] === 0x4d) return { type: 'bmp', width: Math.abs(buf.readInt32LE(18)), height: Math.abs(buf.readInt32LE(22)) };
  // JPEG: walk the blocks until the one that says the size (SOF0–SOF15, apart from the few that aren't)
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: 'jpg', width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      }
      i += 2 + len;
    }
    return { type: 'jpg', width: 0, height: 0 };
  }
  return null;
}

// The bytes of a "data:" address (or null if it isn't one).
function fromDataUrl(src) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(String(src || ''));
  if (!m) return null;
  return m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]), 'utf8');
}

const MIME = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp' };
const toDataUrl = (buf, type) => `data:${MIME[type] || 'application/octet-stream'};base64,${buf.toString('base64')}`;

// The size a picture is shown and saved at: the size asked for (as Word or the person left it), else
// its own size, never wider than the writing on the page, always in its own proportions.
function fitted(info, width, height) {
  let w = Number(width) || 0;
  let h = Number(height) || 0;
  if (!w && info?.width) {
    w = info.width;
    h = info.height;
  } else if (w && !h && info?.width) h = (w * info.height) / info.width;
  if (!w || !h) return null;
  if (w > TEXT_WIDTH) {
    h = (h * TEXT_WIDTH) / w;
    w = TEXT_WIDTH;
  }
  return { width: Math.round(w), height: Math.round(h) };
}

module.exports = { pictureInfo, fromDataUrl, toDataUrl, fitted, TEXT_WIDTH, MIME };
