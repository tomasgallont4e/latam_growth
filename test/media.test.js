'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'media-test-'));
process.env.MEDIA_DIR = tmp;
const media = require('../lib/media');

const write = (name, buf) => { const f = path.join(tmp, name); fs.writeFileSync(f, buf); return f; };
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const box = (type, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]); };

function png(w, h) {
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), u32(13), Buffer.from('IHDR'), u32(w), u32(h), Buffer.from([8, 6, 0, 0, 0]), u32(0)]);
}
function jpeg(w, h, orientation) {
  const app0 = Buffer.concat([Buffer.from([0xff, 0xe0]), u16(16), Buffer.from('JFIF\0'), Buffer.alloc(9)]);
  const tiff = Buffer.concat([Buffer.from('MM'), u16(42), u32(8), u16(1), u16(0x0112), u16(3), u32(1), u16(orientation || 1), u16(0), u32(0)]);
  const exifBody = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
  const app1 = orientation ? Buffer.concat([Buffer.from([0xff, 0xe1]), u16(exifBody.length + 2), exifBody]) : Buffer.alloc(0);
  const sof = Buffer.concat([Buffer.from([0xff, 0xc0]), u16(17), Buffer.from([8]), u16(h), u16(w), Buffer.from([3]), Buffer.alloc(9)]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, app1, sof, Buffer.from([0xff, 0xd9])]);
}
function gif(w, h, frames) {
  const le = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
  const frame = Buffer.concat([Buffer.from([0x2c]), le(0), le(0), le(w), le(h), Buffer.from([0x00, 0x02, 0x01, 0x00, 0x00])]);
  return Buffer.concat([Buffer.from('GIF89a'), le(w), le(h), Buffer.from([0, 0, 0]), ...Array(frames).fill(frame), Buffer.from([0x3b])]);
}
// An MP4 with one video track: length, pixels, rotation matrix, codec and frame count are what the parser reads.
function mp4({ w, h, seconds, fps = 30, rotate = false, audio = true }) {
  const matrix = rotate ? [0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000] : [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];
  const mat = Buffer.alloc(36); matrix.forEach((v, i) => mat.writeInt32BE(v, i * 4));
  const tkhd = box('tkhd', Buffer.alloc(40), mat, u32(w * 65536), u32(h * 65536));
  const mdhd = box('mdhd', Buffer.alloc(12), u32(30000), u32(seconds * 30000), Buffer.alloc(4));
  const track = (handler, codec, extra) => box('trak', handler === 'vide' ? tkhd : box('tkhd', Buffer.alloc(84)), box('mdia', mdhd,
    box('hdlr', Buffer.alloc(8), Buffer.from(handler), Buffer.alloc(13)),
    box('minf', box('stbl', box('stsd', Buffer.alloc(4), u32(1), u32(16), Buffer.from(codec), Buffer.alloc(8)), extra))));
  const moov = box('moov', box('mvhd', Buffer.alloc(12), u32(1000), u32(seconds * 1000), Buffer.alloc(80)),
    track('vide', 'avc1', box('stsz', Buffer.alloc(4), u32(0), u32(seconds * fps))), ...(audio ? [track('soun', 'mp4a', Buffer.alloc(0))] : []));
  return Buffer.concat([box('ftyp', Buffer.from('isom'), u32(512), Buffer.from('isomavc1')), moov, box('mdat', Buffer.alloc(64))]);
}

test('images are measured from their bytes: PNG, JPEG (turned by EXIF), animated GIF', () => {
  assert.deepStrictEqual(media.measure(write('a.png', png(1200, 628))), { mime: 'image/png', ext: 'png', kind: 'image', bytes: 33, width: 1200, height: 628 });
  const j = media.measure(write('a.jpg', jpeg(1080, 1350)));
  assert.deepStrictEqual([j.mime, j.width, j.height], ['image/jpeg', 1080, 1350]);
  const turned = media.measure(write('b.jpg', jpeg(1920, 1080, 6)));
  assert.deepStrictEqual([turned.width, turned.height], [1080, 1920], 'orientation 6 is shown portrait');
  assert.strictEqual(media.measure(write('a.gif', gif(600, 600, 3))).animated, true);
  assert.strictEqual(media.measure(write('b.gif', gif(600, 600, 1))).animated, false);
});

test('videos are measured from the MP4 boxes: length, pixels after rotation, codec, audio and frame rate', () => {
  const v = media.measure(write('a.mp4', mp4({ w: 1920, h: 1080, seconds: 15 })));
  assert.deepStrictEqual({ kind: v.kind, mime: v.mime, width: v.width, height: v.height, duration_s: v.duration_s, codec: v.codec, audio: v.audio, fps: v.fps },
    { kind: 'video', mime: 'video/mp4', width: 1920, height: 1080, duration_s: 15, codec: 'avc1', audio: 'mp4a', fps: 30 });
  const portrait = media.measure(write('b.mp4', mp4({ w: 1920, h: 1080, seconds: 8, rotate: true, audio: false })));
  assert.deepStrictEqual([portrait.width, portrait.height, portrait.audio], [1080, 1920, ''], 'a phone video recorded turned is portrait');
});

test('files that are not creatives are refused with a reason', () => {
  assert.match(media.measure(write('x.txt', Buffer.from('hello world, not an image at all.'))).error, /not a JPG/);
  const heic = Buffer.concat([u32(24), Buffer.from('ftypheic'), u32(0), Buffer.from('mif1heic')]);
  assert.match(media.measure(write('x.heic', heic)).error, /HEIC/);
  assert.match(media.measure(write('x.mp4', Buffer.concat([box('ftyp', Buffer.from('isom'), u32(0)), box('mdat', Buffer.alloc(32))]))).error, /moov/);
});

test('an upload is streamed to disk, stored once by content, and stopped past the limit', async () => {
  const send = (buf, max) => { const s = new PassThrough(); const p = media.receive(s, max); s.end(buf); return p; };
  const r = await send(png(1080, 1080), 1024);
  assert.strictEqual(r.bytes, 33);
  const id = media.commit(r.tmp, r.sha256, 'png');
  assert.match(id, media.ID);
  const again = await send(png(1080, 1080), 1024);
  assert.strictEqual(media.commit(again.tmp, again.sha256, 'png'), id, 'same bytes, same id');
  assert.ok(media.exists(id));
  await assert.rejects(send(Buffer.alloc(5000), 1024), (e) => e.status === 413);
  assert.deepStrictEqual(fs.readdirSync(tmp).filter((f) => f.startsWith('.up-')), [], 'no temporary file left behind');
  media.remove(id);
  assert.strictEqual(media.exists(id), false);
  assert.strictEqual(media.fileOf('../server.js'), null, 'ids outside the pattern never reach the disk');
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
