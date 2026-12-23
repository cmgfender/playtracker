// Small pictures for the Captures grids. A capture is the original file, often a 4K screenshot of
// many megabytes: a screen of them at full size is hundreds of megabytes to fetch and, decoded, more
// memory than a phone gives a page. So a tile asks for its file only when it comes into view, two at
// a time, and shows a picture cut down to the tile: by the server for a PNG, here for the rest.
// The small pictures live in this page's memory
// until it is left: nothing of a capture is stored on the device.

const WIDTH = 480;
const KEEP = 400;
const made = new Map(); // capture id -> object URL of its small picture
const waiting = []; // tiles in view, the newest first
let busy = 0;

// (the server sends a PNG screenshot already cut down, and any other file as it is)
const original = (id) => `/api/v1/captures/thumb/${encodeURIComponent(id)}`;

/** The tile's picture: at once when it was made earlier in this visit, else when it scrolls into view. */
export function thumb(id) {
  const ready = made.get(id);
  return `<img decoding="async" alt="" data-thumb="${id}"${ready ? ` src="${ready}"` : ''}>`;
}

async function shrink(id) {
  const res = await fetch(original(id), { credentials: 'same-origin' });
  if (!res.ok) throw new Error('gone');
  const blob = await res.blob();
  // (the file's size says little about the picture's: a dark 4K screenshot can be a 10 KB WebP, and
  // a grid of those, decoded, is gigabytes. So every picture is measured, and one already about the
  // tile's width is shown as it is)
  if (typeof createImageBitmap !== 'function') return URL.createObjectURL(blob);
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
    if (bitmap.width <= WIDTH * 2 && bitmap.height <= WIDTH * 2) return URL.createObjectURL(blob);
    const scale = Math.min(1, WIDTH / bitmap.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const small = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    canvas.width = canvas.height = 0; // (WebKit keeps a canvas's memory until it is emptied)
    return URL.createObjectURL(small || blob);
  } catch {
    return URL.createObjectURL(blob); // a picture this browser can't redraw is shown as it is
  } finally { bitmap?.close?.(); }
}

function next() {
  while (busy < 2 && waiting.length) {
    const img = waiting.pop();
    const id = img.dataset.thumb;
    if (!img.isConnected || img.src) continue;
    if (made.has(id)) { img.src = made.get(id); continue; }
    busy++;
    shrink(id).then((url) => {
      made.set(id, url);
      // (the oldest go once there are many: a tile that needs one again makes it again)
      for (const [old, was] of made) {
        if (made.size <= KEEP) break;
        made.delete(old); URL.revokeObjectURL(was);
      }
      for (const el of document.querySelectorAll(`img[data-thumb="${id}"]`)) if (!el.src) el.src = url;
    }, () => {
      if (img.isConnected) img.dispatchEvent(new Event('error'));
    }).finally(() => { busy--; next(); });
  }
}

/** Fill the tiles under `root` as they come into view. Returns what stops the watching. */
export function watchThumbs(root) {
  const tiles = [...root.querySelectorAll('img[data-thumb]:not([src])')];
  if (!tiles.length) return () => {};
  if (typeof IntersectionObserver !== 'function') {
    for (const img of tiles.reverse()) waiting.push(img);
    next();
    return () => {};
  }
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen.unobserve(e.target);
      waiting.push(e.target);
    }
    next();
  }, { rootMargin: '300px' });
  for (const img of tiles) seen.observe(img);
  return () => seen.disconnect();
}
