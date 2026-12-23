// The server's small copies of PNG screenshots: every kind of PNG it reads, each row filter, files cut
// short or damaged, and the bytes arriving in pieces of any size.
import v8 from 'node:v8';
import vm from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';
import { pngThumbnail } from '../src/services/png-thumb.js';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function chunk(type, data) {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8);
  out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
/**
 * A PNG of w x h whose pixel (x, y) is colour(x, y) -> [r, g, b]. kind: rgb8, rgba8, rgb16, grey8,
 * grey16, greyA8, grey1, grey2, grey4, pal8, pal4 (palette and grey kinds take the red value).
 * Rows use the five filters in turn, and the packed data is cut into several IDAT chunks.
 */
function png(w, h, colour, kind = 'rgb8', { interlace = 0, idat = 3 } = {}) {
  const shape = { rgb8: [2, 8, 3], rgba8: [6, 8, 4], rgb16: [2, 16, 3], grey8: [0, 8, 1], grey16: [0, 16, 1], greyA8: [4, 8, 2], grey1: [0, 1, 1], grey2: [0, 2, 1], grey4: [0, 4, 1], pal8: [3, 8, 1], pal4: [3, 4, 1] }[kind];
  const [type, depth, channels] = shape;
  const rowBytes = Math.ceil((w * channels * depth) / 8), step = Math.max(1, (channels * depth) >> 3);
  const raw = Buffer.alloc(h * (rowBytes + 1));
  let prev = Buffer.alloc(rowBytes);
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(rowBytes);
    for (let x = 0; x < w; x++) {
      const [r, g, b] = colour(x, y);
      if (kind === 'rgb8') row.set([r, g, b], x * 3);
      else if (kind === 'rgba8') row.set([r, g, b, (x * 7) & 255], x * 4);
      else if (kind === 'rgb16') row.set([r, 99, g, 98, b, 97], x * 6);
      else if (kind === 'grey8' || kind === 'pal8') row[x] = r;
      else if (kind === 'grey16') row.set([r, 55], x * 2);
      else if (kind === 'greyA8') row.set([r, 200], x * 2);
      else { const per = 8 / depth; row[Math.floor(x / per)] |= (r & ((1 << depth) - 1)) << (8 - depth * ((x % per) + 1)); }
    }
    const filter = y % 5, at = y * (rowBytes + 1);
    raw[at] = filter;
    for (let i = 0; i < rowBytes; i++) {
      const a = i >= step ? row[i - step] : 0, b = prev[i], c = i >= step ? prev[i - step] : 0;
      raw[at + 1 + i] = (row[i] - [0, a, b, (a + b) >> 1, paeth(a, b, c)][filter]) & 255;
    }
    prev = row;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = type; ihdr[12] = interlace;
  const packed = zlib.deflateSync(raw);
  const parts = [SIGNATURE, chunk('IHDR', ihdr), chunk('tEXt', Buffer.from('Software\0test'))];
  if (type === 3) { const pal = Buffer.alloc(256 * 3); for (let i = 0; i < 256; i++) pal.set([i, 255 - i, (i * 3) & 255], i * 3); parts.push(chunk('PLTE', pal)); }
  const size = Math.ceil(packed.length / idat);
  for (let i = 0; i < packed.length; i += size) parts.push(chunk('IDAT', packed.subarray(i, i + size)));
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}
/** The pixels of a PNG this module wrote (8 bit colour, filters None and Up): { w, h, at(x, y) -> [r, g, b] }. */
function read(file) {
  assert.ok(file.subarray(0, 8).equals(SIGNATURE));
  const w = file.readUInt32BE(16), h = file.readUInt32BE(20);
  assert.deepEqual([file[24], file[25], file[28]], [8, 2, 0]);
  let at = 8; const data = [];
  while (at < file.length) {
    const n = file.readUInt32BE(at), type = file.toString('latin1', at + 4, at + 8);
    assert.equal(file.readUInt32BE(at + 8 + n), zlib.crc32(file.subarray(at + 4, at + 8 + n)), 'checksum of ' + type);
    if (type === 'IDAT') data.push(file.subarray(at + 8, at + 8 + n));
    at += n + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(data));
  assert.equal(raw.length, h * (w * 3 + 1));
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.from(raw.subarray(y * (w * 3 + 1) + 1, (y + 1) * (w * 3 + 1)));
    const filter = raw[y * (w * 3 + 1)];
    assert.ok(filter === 0 || filter === 2);
    if (filter === 2) for (let i = 0; i < row.length; i++) row[i] = (row[i] + rows[y - 1][i]) & 255;
    rows.push(row);
  }
  return { w, h, at: (x, y) => [...rows[y].subarray(x * 3, x * 3 + 3)] };
}
const pieces = (file, size) => Readable.from((function* () { for (let i = 0; i < file.length; i += size) yield file.subarray(i, i + size); })());
// a smooth picture: the mean of a block of it is close to its middle
const smooth = (x, y) => [Math.floor(x / 4) & 255, Math.floor(y / 3) & 255, Math.floor((x + y) / 8) & 255];

test('every kind of PNG comes out as a small colour picture of the same scene', async () => {
  const w = 960, h = 540;
  const expected = {
    rgb8: smooth, rgba8: smooth, rgb16: smooth,
    grey8: (x, y) => { const v = smooth(x, y)[0]; return [v, v, v]; },
    grey16: (x, y) => { const v = smooth(x, y)[0]; return [v, v, v]; },
    greyA8: (x, y) => { const v = smooth(x, y)[0]; return [v, v, v]; },
    grey4: (x, y) => { const v = (smooth(x, y)[0] & 15) * 17; return [v, v, v]; },
    grey2: (x, y) => { const v = (smooth(x, y)[0] & 3) * 85; return [v, v, v]; },
    grey1: (x, y) => { const v = (smooth(x, y)[0] & 1) * 255; return [v, v, v]; },
    pal8: (x, y) => { const i = smooth(x, y)[0]; return [i, 255 - i, (i * 3) & 255]; },
    pal4: (x, y) => { const i = smooth(x, y)[0] & 15; return [i, 255 - i, (i * 3) & 255]; },
  };
  for (const [kind, colour] of Object.entries(expected)) {
    const small = await pngThumbnail(pieces(png(w, h, smooth, kind), 4096), 480);
    assert.ok(small, kind);
    const got = read(small);
    assert.deepEqual([got.w, got.h], [480, 270], kind);
    // each small pixel is the mean of the 2 x 2 block it stands for
    for (const [x, y] of [[0, 0], [479, 269], [100, 37], [333, 200], [1, 268]]) {
      const mean = [0, 1, 2].map((c) => Math.round([[0, 0], [1, 0], [0, 1], [1, 1]].reduce((t, [dx, dy]) => t + colour(x * 2 + dx, y * 2 + dy)[c], 0) / 4));
      assert.deepEqual(got.at(x, y), mean, `${kind} at ${x},${y}`);
    }
  }
});

test('the picture is the same however the bytes arrive, and sizes that do not divide evenly fit the square', async () => {
  const file = png(1001, 333, smooth);
  const whole = await pngThumbnail(pieces(file, file.length), 200);
  for (const size of [1, 7, 13, 1000]) assert.ok(whole.equals(await pngThumbnail(pieces(file, size), 200)), 'in pieces of ' + size);
  assert.deepEqual([read(whole).w, read(whole).h], [200, 67]);
  const tall = read(await pngThumbnail(pieces(png(300, 2000, smooth), 512), 200));
  assert.deepEqual([tall.w, tall.h], [30, 200]);
  const line = read(await pngThumbnail(pieces(png(5000, 2, smooth), 512), 200));
  assert.deepEqual([line.w, line.h], [200, 1]);
});

test('what it does not read is left to the original: small, interlaced, cut short, damaged, not a PNG', async () => {
  assert.equal(await pngThumbnail(pieces(png(480, 270, smooth), 512), 480), null);
  assert.equal(await pngThumbnail(pieces(png(960, 540, smooth, 'rgb8', { interlace: 1 }), 512), 480), null);
  const file = png(960, 540, smooth);
  for (const cut of [0, 5, 8, 20, 33, 60, file.length >> 1, file.length - 13]) {
    assert.equal(await pngThumbnail(pieces(file.subarray(0, cut), 64), 480), null, 'cut at ' + cut);
  }
  // (only the end marker cut: every row is there, so it is a picture)
  assert.equal(read(await pngThumbnail(pieces(file.subarray(0, file.length - 1), 64), 480)).w, 480);
  assert.equal(await pngThumbnail(pieces(Buffer.from('GIF89a' + 'x'.repeat(500)), 64), 480), null);
  assert.equal(await pngThumbnail(pieces(Buffer.alloc(0), 64), 480), null);
  // a header that claims a picture of a million pixels a side, or a chunk of gigabytes
  const huge = Buffer.from(file); huge.writeUInt32BE(1_000_000, 16);
  assert.equal(await pngThumbnail(pieces(huge, 512), 480), null);
  const long = Buffer.from(file); long.writeUInt32BE(0x7fffffff, 33);
  assert.equal(await pngThumbnail(pieces(long, 512), 480), null);
  // packed data of another picture's size: too little, or too much
  const less = Buffer.from(png(960, 540, smooth)); png(960, 300, smooth).copy(less, 33, 33); // (not a valid file: only must not throw or hang)
  assert.equal(await pngThumbnail(pieces(less, 512), 480), null);
  let seed = 11;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let i = 0; i < 200; i++) {
    const bad = Buffer.from(file);
    for (let k = 0; k <= rnd(3); k++) bad[rnd(bad.length)] = rnd(256);
    const out = await pngThumbnail(pieces(bad, 1 + rnd(4000)), 480);
    assert.ok(out === null || read(out).w === 480); // never a throw, never a hang, never a broken picture
  }
});

test('a 4K screenshot is read a row at a time', async () => {
  const file = png(3840, 2160, (x, y) => [(x * 13 + y) & 255, (y * 7) & 255, (x ^ y) & 255]);
  // what is held while it is read, looked at as it goes: never the 25 MB of pixels at once
  // (measured after a collection each time, so that what was let go does not count)
  v8.setFlagsFromString('--expose-gc');
  const collect = vm.runInNewContext('gc');
  collect();
  const before = process.memoryUsage().arrayBuffers;
  let most = 0, n = 0;
  const watched = (async function* () {
    for await (const piece of pieces(file, 65536)) {
      if (n++ % 8 === 0) { collect(); most = Math.max(most, process.memoryUsage().arrayBuffers - before); }
      yield piece;
    }
  })();
  const small = read(await pngThumbnail(watched, 480));
  assert.deepEqual([small.w, small.h], [480, 270]);
  assert.ok(most < 8 * 1048576, `held ${most} bytes`);
});
