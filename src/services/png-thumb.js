// A small copy of a PNG, made without reading the whole picture into memory. A 4K screenshot is
// 33 MB once unpacked: here it is unpacked a row at a time and each row added straight into the
// small picture, so a thumbnail costs two rows and its own few hundred kilobytes.
//
// Reads 8 and 16 bit grey, colour and palette PNGs, with or without transparency (which is dropped).
// Returns null for what it does not read (interlaced files, odd sizes, anything damaged): the caller
// then shows the original.

import zlib from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
const MAX_SIDE = 16384;

/** The file's chunks, one at a time: { type, data }, from a stream of its bytes. */
async function* chunks(source) {
  let held = Buffer.alloc(0);
  let signed = false;
  for await (const piece of source) {
    held = held.length ? Buffer.concat([held, piece]) : piece;
    if (!signed) {
      if (held.length < 8) continue;
      if (!held.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
      held = held.subarray(8);
      signed = true;
    }
    while (held.length >= 8) {
      const length = held.readUInt32BE(0);
      // (a chunk is at most what one write of an encoder holds; a claim of gigabytes is a damaged file)
      if (length > 0x4000000) throw new Error('chunk too large');
      if (held.length < length + 12) break;
      const type = held.toString('latin1', 4, 8);
      yield { type, data: held.subarray(8, 8 + length) };
      held = held.subarray(length + 12);
      if (type === 'IEND') return;
    }
  }
}

function chunk(type, data) {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/**
 * A PNG no wider or taller than `width` from the PNG that `source` (a stream of the file's bytes) holds, or
 * null when it is not one this reads. A picture already that small is returned as null too: it is
 * its own thumbnail.
 */
export async function pngThumbnail(source, width = 480) {
  try {
    const parts = chunks(source);
    const first = await parts.next();
    if (first.done || first.value.type !== 'IHDR' || first.value.data.length !== 13) return null;
    const head = first.value.data;
    const w = head.readUInt32BE(0), h = head.readUInt32BE(4), depth = head[8], colour = head[9];
    if (!w || !h || w > MAX_SIDE || h > MAX_SIDE || head[10] !== 0 || head[11] !== 0 || head[12] !== 0) return null; // (interlaced: not read)
    if (!DEPTHS[colour]?.includes(depth) || (w <= width && h <= width)) return null;
    const channels = CHANNELS[colour];
    const rowBytes = Math.ceil((w * channels * depth) / 8);
    const step = Math.max(1, (channels * depth) >> 3); // bytes back to the same channel of the pixel before
    // (as large as fits a square of `width`: a tall picture is cut down by its height)
    const W = w >= h ? width : Math.max(1, Math.round((w * width) / h)), H = w >= h ? Math.max(1, Math.round((h * width) / w)) : width;
    let palette = null;

    // each column of the original adds into one column of the small picture
    const column = new Uint16Array(w);
    for (let x = 0; x < w; x++) column[x] = Math.min(W - 1, Math.floor((x * W) / w));
    const sums = new Float64Array(W * 3);
    const counts = new Uint32Array(W);
    const out = Buffer.alloc(H * (W * 3 + 1)); // (each row begins with its filter byte)
    const above = Buffer.alloc(W * 3); // the row before, as it reads once unpacked
    let outRow = 0, added = 0;
    const flush = () => {
      const at = outRow * (W * 3 + 1) + 1;
      for (let x = 0; x < W; x++) {
        const n = counts[x] || 1;
        out[at + x * 3] = Math.round(sums[x * 3] / n);
        out[at + x * 3 + 1] = Math.round(sums[x * 3 + 1] / n);
        out[at + x * 3 + 2] = Math.round(sums[x * 3 + 2] / n);
      }
      // stored as each pixel's difference from the one above ("Up"), which packs a picture far smaller
      if (outRow > 0) {
        out[at - 1] = 2;
        for (let i = W * 3 - 1; i >= 0; i--) out[at + i] = (out[at + i] - above[i]) & 255;
        for (let i = 0; i < W * 3; i++) above[i] = (above[i] + out[at + i]) & 255;
      } else out.copy(above, 0, at, at + W * 3);
      sums.fill(0); counts.fill(0); added = 0; outRow++;
    };
    const bytes = depth === 16 ? 2 : 1;
    const packed = depth < 8 ? { mask: (1 << depth) - 1, per: 8 / depth, scale: 255 / ((1 << depth) - 1) } : null;
    function add(row) {
      for (let x = 0; x < w; x++) {
        let r, g, b;
        if (colour === 2 || colour === 6) {
          const at = x * channels * bytes;
          r = row[at]; g = row[at + bytes]; b = row[at + 2 * bytes];
        } else {
          let v;
          if (packed) v = (row[Math.floor(x / packed.per)] >> (8 - depth * ((x % packed.per) + 1))) & packed.mask;
          else v = row[x * channels * bytes];
          if (colour === 3) { r = palette[v * 3] ?? 0; g = palette[v * 3 + 1] ?? 0; b = palette[v * 3 + 2] ?? 0; }
          else r = g = b = packed ? Math.round(v * packed.scale) : v;
        }
        const c = column[x] * 3;
        sums[c] += r; sums[c + 1] += g; sums[c + 2] += b;
        counts[column[x]]++;
      }
      added++;
    }

    let prev = new Uint8Array(rowBytes), cur = new Uint8Array(rowBytes);
    let filter = -1, filled = 0, y = 0;
    function unfilter() {
      if (filter === 1) { for (let i = step; i < rowBytes; i++) cur[i] = (cur[i] + cur[i - step]) & 255; }
      else if (filter === 2) { for (let i = 0; i < rowBytes; i++) cur[i] = (cur[i] + prev[i]) & 255; }
      else if (filter === 3) {
        for (let i = 0; i < rowBytes; i++) cur[i] = (cur[i] + (((i >= step ? cur[i - step] : 0) + prev[i]) >> 1)) & 255;
      } else if (filter === 4) {
        for (let i = 0; i < rowBytes; i++) {
          const a = i >= step ? cur[i - step] : 0, b = prev[i], c = i >= step ? prev[i - step] : 0;
          const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          cur[i] = (cur[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
        }
      } else if (filter !== 0) throw new Error('unknown filter');
    }
    function take(piece) {
      let at = 0;
      while (at < piece.length && y < h) {
        if (filter < 0) { filter = piece[at++]; filled = 0; continue; }
        const n = Math.min(rowBytes - filled, piece.length - at);
        cur.set(piece.subarray(at, at + n), filled);
        filled += n; at += n;
        if (filled < rowBytes) break;
        unfilter();
        const row = Math.min(H - 1, Math.floor((y * H) / h));
        if (row !== outRow && added) flush();
        add(cur);
        [prev, cur] = [cur, prev];
        filter = -1; y++;
      }
    }

    async function* packedData() {
      for await (const { type, data } of parts) {
        if (type === 'PLTE') palette = Buffer.from(data);
        else if (type === 'IDAT') yield data;
        else if (type === 'IEND') return;
      }
    }
    const inflate = zlib.createInflate();
    const reading = (async () => { for await (const piece of inflate) take(piece); })();
    // Fed by hand, waiting whenever the unpacker is full, so no more than a few pieces are held.
    const feeding = (async () => {
      try {
        for await (const data of packedData()) {
          if (inflate.destroyed) break;
          if (!inflate.write(data)) {
            await new Promise((go) => {
              const on = () => { inflate.off('drain', on); inflate.off('close', on); go(); };
              inflate.on('drain', on); inflate.on('close', on);
            });
          }
        }
        inflate.end();
      } catch (err) { inflate.destroy(err); }
    })();
    await Promise.all([feeding, reading]);
    if (y !== h || (colour === 3 && !palette)) return null;
    if (added) flush();
    if (outRow !== H) return null;

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
    ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(out, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
  } catch {
    return null;
  }
}
