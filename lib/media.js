'use strict';
// Creative files of the Ad loader. Each file is stored once under the first 16 hex characters of its sha256, so a
// different file always gets a different id and a version's content hash changes when its file changes. The server
// measures type, pixels and length from the file's own bytes, never from what the browser says. Uploads are streamed
// to disk: the service is killed above 512 MB of memory and videos can weigh hundreds of MB.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dir = () => process.env.MEDIA_DIR || path.join(__dirname, '..', 'data', 'media');
const ID = /^[a-f0-9]{16}\.(jpg|png|gif|webp|mp4|mov)$/;
const fileOf = (id) => (ID.test(String(id || '')) ? path.join(dir(), id) : null);

// What the first bytes say the file is. HEIC and AVIF share the MP4 container but are still images no network takes.
function sniff(head) {
  if (head.length >= 8 && head.readUInt32BE(0) === 0x89504e47) return { mime: 'image/png', ext: 'png', kind: 'image' };
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg', kind: 'image' };
  if (head.length >= 6 && /^GIF8[79]a$/.test(head.toString('latin1', 0, 6))) return { mime: 'image/gif', ext: 'gif', kind: 'image' };
  if (head.length >= 12 && head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp', kind: 'image' };
  if (head.length >= 12 && head.toString('latin1', 4, 8) === 'ftyp') {
    const brand = head.toString('latin1', 8, 12);
    if (/^(heic|heix|mif1|msf1|avif|avis)$/.test(brand)) return { mime: 'image/heic', ext: '', kind: 'image', unsupported: true };
    return brand === 'qt  ' ? { mime: 'video/quicktime', ext: 'mov', kind: 'video' } : { mime: 'video/mp4', ext: 'mp4', kind: 'video' };
  }
  return null;
}

const reader = (fd) => (pos, len) => {
  const b = Buffer.alloc(len);
  return b.subarray(0, fs.readSync(fd, b, 0, len, pos));
};

// JPEG: the frame header gives the pixels; EXIF orientation 5 to 8 means the picture is shown turned a quarter.
function jpegSize(read, size) {
  let pos = 2, turned = false;
  while (pos + 4 <= size) {
    const h = read(pos, 4);
    if (h.length < 4 || h[0] !== 0xff) return null;
    const m = h[1];
    if (m === 0xff) { pos += 1; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { pos += 2; continue; }
    const len = h.readUInt16BE(2);
    if ((m >= 0xc0 && m <= 0xcf) && ![0xc4, 0xc8, 0xcc].includes(m)) {
      const f = read(pos + 5, 4);
      const w = f.readUInt16BE(2), hgt = f.readUInt16BE(0);
      return turned ? { width: hgt, height: w } : { width: w, height: hgt };
    }
    if (m === 0xe1) turned = exifTurned(read(pos + 4, Math.min(len - 2, 65533)));
    pos += 2 + len;
  }
  return null;
}
function exifTurned(b) {
  if (b.length < 14 || b.toString('latin1', 0, 4) !== 'Exif') return false;
  const t = b.subarray(6), le = t.toString('latin1', 0, 2) === 'II';
  const u16 = (o) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o)), u32 = (o) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  try {
    const ifd = u32(4), n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (u16(e) === 0x0112) return u16(e + 8) >= 5;
    }
  } catch (e) { /* a short or broken EXIF block: keep the stored orientation */ }
  return false;
}
// GIF: animated when it holds more than one frame.
function gifFrames(buf) {
  let pos = 13, frames = 0;
  if (buf[10] & 0x80) pos += 3 * (1 << ((buf[10] & 7) + 1));
  const skipBlocks = () => { while (pos < buf.length && buf[pos] !== 0) pos += buf[pos] + 1; pos += 1; };
  while (pos < buf.length) {
    const b = buf[pos];
    if (b === 0x3b) break;
    if (b === 0x21) { pos += 2; skipBlocks(); continue; }
    if (b !== 0x2c) break;
    frames += 1;
    const flags = buf[pos + 9];
    pos += 10;
    if (flags & 0x80) pos += 3 * (1 << ((flags & 7) + 1));
    pos += 1;
    skipBlocks();
  }
  return frames;
}
function webpSize(b) {
  const chunk = b.toString('latin1', 12, 16);
  if (chunk === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  if (chunk === 'VP8L') { const v = b.readUInt32LE(21); return { width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 }; }
  if (chunk === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3), animated: !!(b[20] & 0x02) };
  return null;
}

// MP4 and MOV: walk the boxes by their headers, never loading the file. The movie header gives the length; the video
// track gives the pixels (turned when its matrix rotates a quarter, as phones record portrait), the codec and the frames.
function boxes(read, start, end) {
  const out = [];
  let pos = start;
  while (pos + 8 <= end) {
    const h = read(pos, 16);
    if (h.length < 8) break;
    let size = h.readUInt32BE(0), hdr = 8;
    if (size === 1) { if (h.length < 16) break; size = Number(h.readBigUInt64BE(8)); hdr = 16; } else if (size === 0) size = end - pos;
    if (size < hdr) break;
    out.push({ type: h.toString('latin1', 4, 8), at: pos + hdr, end: Math.min(pos + size, end) });
    pos += size;
  }
  return out;
}
const child = (read, box, type) => (box ? boxes(read, box.at, box.end).find((b) => b.type === type) : null);
function timing(read, box) {
  const b = read(box.at, 32);
  return b[0] === 1 ? { scale: b.readUInt32BE(20), length: Number(b.readBigUInt64BE(24)) } : { scale: b.readUInt32BE(12), length: b.readUInt32BE(16) };
}
function videoInfo(read, size) {
  const moov = boxes(read, 0, size).find((b) => b.type === 'moov');
  if (!moov) return { error: 'The video has no index (moov box). Export it again as MP4.' };
  const mvhd = child(read, moov, 'mvhd');
  const mt = mvhd ? timing(read, mvhd) : { scale: 0, length: 0 };
  const out = { duration_s: mt.scale ? Math.round((mt.length / mt.scale) * 100) / 100 : 0, audio: '' };
  for (const trak of boxes(read, moov.at, moov.end).filter((b) => b.type === 'trak')) {
    const mdia = child(read, trak, 'mdia');
    const hdlr = child(read, mdia, 'hdlr');
    const handler = hdlr ? read(hdlr.at + 8, 4).toString('latin1') : '';
    const stbl = child(read, child(read, mdia, 'minf'), 'stbl');
    const stsd = child(read, stbl, 'stsd');
    const codec = stsd ? read(stsd.at + 12, 4).toString('latin1').trim() : '';
    if (handler === 'soun' && !out.audio) out.audio = codec;
    if (handler !== 'vide' || out.width) continue;
    const tkhd = child(read, trak, 'tkhd');
    if (tkhd) {
      const b = read(tkhd.at, 96), o = b[0] === 1 ? 52 : 40;
      let w = Math.round(b.readUInt32BE(o + 36) / 65536), h = Math.round(b.readUInt32BE(o + 40) / 65536);
      if (b.readInt32BE(o) === 0 && b.readInt32BE(o + 16) === 0) [w, h] = [h, w];
      Object.assign(out, { width: w, height: h });
    }
    out.codec = codec;
    const mdhd = child(read, mdia, 'mdhd'), stsz = child(read, stbl, 'stsz');
    if (mdhd && stsz) {
      const t = timing(read, mdhd), count = read(stsz.at + 8, 4).readUInt32BE(0);
      if (t.length && count) out.fps = Math.round((count / (t.length / t.scale)) * 100) / 100;
    }
  }
  if (!out.width) return { error: 'No video track found in the file.' };
  return out;
}

// Everything the rules need, read from the file on disk.
function measure(file) {
  const size = fs.statSync(file).size;
  const fd = fs.openSync(file, 'r');
  try {
    const read = reader(fd);
    const head = read(0, 64);
    const t = sniff(head);
    if (!t) return { error: 'This is not a JPG, PNG, GIF, WebP, MP4 or MOV file.' };
    if (t.unsupported) return { error: 'HEIC and AVIF images are not accepted by the networks. Export it as JPG or PNG.' };
    const base = { mime: t.mime, ext: t.ext, kind: t.kind, bytes: size };
    if (t.kind === 'video') { const v = videoInfo(read, size); return v.error ? v : { ...base, ...v }; }
    let dims = null;
    if (t.ext === 'png') dims = { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
    else if (t.ext === 'jpg') dims = jpegSize(read, size);
    else if (t.ext === 'webp') dims = webpSize(read(0, 32));
    else if (t.ext === 'gif') { const all = read(0, size); dims = { width: all.readUInt16LE(6), height: all.readUInt16LE(8), animated: gifFrames(all) > 1 }; }
    if (!dims || !dims.width || !dims.height) return { error: 'Could not read the image size. Export it again as JPG or PNG.' };
    return { ...base, ...dims };
  } finally { fs.closeSync(fd); }
}

// Streams the request body to a temporary file while hashing it, and stops as soon as it passes maxBytes.
function receive(req, maxBytes) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(dir(), { recursive: true });
    const tmp = path.join(dir(), `.up-${crypto.randomBytes(8).toString('hex')}`);
    const out = fs.createWriteStream(tmp);
    const hash = crypto.createHash('sha256');
    let bytes = 0, settled = false;
    const fail = (status, message) => {
      if (settled) return;
      settled = true;
      req.unpipe(out); out.destroy();
      fs.rm(tmp, { force: true }, () => {});
      reject(Object.assign(new Error(message), { status }));
    };
    req.on('data', (c) => {
      bytes += c.length;
      if (bytes > maxBytes) fail(413, `The file is larger than ${Math.round(maxBytes / 1048576)} MB, the most this format takes.`);
      else hash.update(c);
    });
    req.on('aborted', () => fail(400, 'The upload was interrupted.'));
    req.on('error', () => fail(400, 'The upload was interrupted.'));
    out.on('error', () => fail(500, 'Could not save the file on the server.'));
    out.on('finish', () => {
      if (settled) return;
      settled = true;
      if (!bytes) { fs.rm(tmp, { force: true }, () => {}); return reject(Object.assign(new Error('The file is empty.'), { status: 400 })); }
      resolve({ tmp, bytes, sha256: hash.digest('hex') });
    });
    req.pipe(out);
  });
}

// Moves a measured upload to its permanent name. The same file uploaded twice is kept once.
function commit(tmp, sha256, ext) {
  const id = `${sha256.slice(0, 16)}.${ext}`;
  const dest = path.join(dir(), id);
  if (fs.existsSync(dest)) fs.rmSync(tmp, { force: true }); else fs.renameSync(tmp, dest);
  return id;
}
const discard = (tmp) => fs.rmSync(tmp, { force: true });
function remove(id) { const f = fileOf(id); if (f) fs.rmSync(f, { force: true }); }
function exists(id) { const f = fileOf(id); return !!f && fs.existsSync(f); }

module.exports = { ID, dir, fileOf, sniff, measure, receive, commit, discard, remove, exists, videoInfo, gifFrames };
