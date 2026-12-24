// A picture to share (Year in review, the trophy case): drawn on a canvas in the browser, so it
// needs no server and leaves nothing behind. A friend can open a picture; a link to your own
// Vestigo server they cannot. 1080 x 1350 (4:5), the shape feeds and chats show whole.
//
// card: { kicker, big, bigLabel, titleLabel?, title?, rows: [[label, value]] (4 at most), list?: { title, items: [[name, value]] } (3), foot? }
import { BRAND } from './brand.js';

const W = 1080;
const H = 1350;
const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/** Shorten `text` with an ellipsis until it fits `max` pixels in the context's current font. */
function fit(ctx, text, max) {
  let t = String(text ?? '');
  if (ctx.measureText(t).width <= max) return t;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.replace(/.$/su, ''); // (an emoji goes whole)
  return `${t.trimEnd()}…`;
}

/** The same, but smaller letters first, down to `least` pixels: "1,234h 56m" keeps its minutes. Sets the font. */
function shrink(ctx, text, max, weight, size, least) {
  const font = (px) => { ctx.font = `${weight} ${px}px ${FONT}`; };
  font(size);
  const wide = ctx.measureText(String(text ?? '')).width;
  if (wide > max) font(Math.max(least, Math.floor((size * max) / wide)));
  return fit(ctx, text, max);
}

/** Draw the card; resolves to a PNG Blob. `accent`: the theme's accent colour. */
export function drawShareCard(card, { accent = BRAND.accent } = {}) {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  // a dark ground lit by the accent from the top left
  ctx.fillStyle = '#0e0d16';
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(160, 120, 40, 160, 120, 1100);
  glow.addColorStop(0, `${accent}cc`);
  glow.addColorStop(0.45, `${accent}33`);
  glow.addColorStop(1, '#0e0d1600');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  const X = 88;
  const R = W - 88;
  let y = 150;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255,255,255,0.78)';
  ctx.font = `600 34px ${FONT}`;
  ctx.fillText(fit(ctx, String(card.kicker || '').toUpperCase(), R - X), X, y);
  y += 190;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(shrink(ctx, card.big, R - X, 800, 200, 100), X, y);
  y += 84; // (below the comma of a figure at its largest)
  ctx.font = `500 48px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.86)';
  ctx.fillText(fit(ctx, card.bigLabel || '', R - X), X, y);
  if (card.titleLabel) {
    y += 84;
    ctx.font = `600 32px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(fit(ctx, String(card.titleLabel).toUpperCase(), R - X), X, y);
    y -= 30;
  }
  if (card.title) {
    y += 96;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(shrink(ctx, card.title, R - X, 700, 56, 36), X, y);
  }
  y += 70;
  // the figures: a label on the left, its value on the right, a hairline between rows
  for (const [label, value] of (card.rows || []).slice(0, 4)) {
    y += 76;
    ctx.font = `500 38px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(fit(ctx, label, 520), X, y);
    ctx.font = `700 40px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    const v = fit(ctx, value, R - X - 540);
    ctx.fillText(v, R - ctx.measureText(v).width, y);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(X, y + 28, R - X, 2);
  }
  if (card.list?.items?.length) {
    y += 110;
    ctx.font = `600 32px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(String(card.list.title || '').toUpperCase(), X, y);
    card.list.items.slice(0, 3).forEach(([name, value], i) => {
      y += 66;
      ctx.font = `700 40px ${FONT}`;
      ctx.fillStyle = '#ffffff';
      const n = `${i + 1}`;
      ctx.fillText(n, X, y);
      ctx.font = `600 40px ${FONT}`;
      const vv = String(value ?? '');
      const vw = vv ? ctx.measureText(vv).width : 0;
      ctx.fillText(fit(ctx, name, R - X - 60 - vw - 30), X + 60, y);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fillText(vv, R - vw, y);
    });
  }
  // the mark: the name, small, at the foot
  ctx.font = `700 36px ${FONT}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(BRAND.name, X, H - 92);
  ctx.font = `500 30px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  if (card.foot) {
    const foot = fit(ctx, card.foot, R - X - 220);
    ctx.fillText(foot, R - ctx.measureText(foot).width, H - 92);
  }
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture could not be made'))), 'image/png'));
}
