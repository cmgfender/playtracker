// What a browser from before 2023 lacks and every page needs: an iPad that stops at iPadOS 15, Safari on
// macOS Mojave, the last Chrome for Windows 7. A newer browser does nothing here. No imports, and imported
// first. (One from before the autumn of 2020 cannot read the scripts at all: index.html tells it so.)

const add = (on, name, value) => { if (!on[name]) Object.defineProperty(on, name, { value, writable: true, configurable: true }); };

// spring 2022: Safari 15.4, Chrome 93
add(Object, 'hasOwn', (o, key) => Object.prototype.hasOwnProperty.call(Object(o), key));
for (const type of [Array, String, Object.getPrototypeOf(Int8Array)]) {
  add(type.prototype, 'at', function at(n) {
    const i = Math.trunc(n) || 0;
    return this[i < 0 ? this.length + i : i];
  });
}

const MIXES = typeof document === 'undefined' || !!globalThis.CSS?.supports?.('color', 'color-mix(in srgb, red, blue)');

/** The arguments of a CSS function: "var(--a, var(--b)) 30%, #fff" is two. */
function args(text) {
  const out = ['']; let depth = 0;
  for (const c of text) {
    if (c === '(') depth++; else if (c === ')') depth--;
    if (c === ',' && !depth) out.push(''); else out[out.length - 1] += c;
  }
  return out.map((x) => x.trim());
}

/** A color as [red, green, blue, alpha], with `value` (name => text) saying what a custom property is; null when that is not known. */
function channels(color, value) {
  let c = color;
  for (let i = 0; i < 6 && /^var\(/.test(c); i++) { const [name, ...rest] = args(c.slice(4, -1)); c = (value(name) || rest.join(', ')).trim(); }
  if (c.includes('color-mix(')) c = plainColors(c, value);
  if (c === 'transparent') return [0, 0, 0, 0];
  if (c === 'white') return [255, 255, 255, 1];
  if (c === 'black') return [0, 0, 0, 1];
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(c)?.[1];
  if (hex) return [...(hex.length === 3 ? hex.replace(/./g, '$&$&') : hex).match(/../g).map((x) => parseInt(x, 16)), 1];
  const n = /^rgba?\(([^()]+)\)$/.exec(c)?.[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return n && n.length >= 3 && n.every(Number.isFinite) ? [n[0], n[1], n[2], n[3] ?? 1] : null;
}

/**
 * CSS for a browser without color-mix() (Safari before 16.2, Chrome before 111, Firefox before 113), which
 * drops every rule that has one: white words on a white card, black bars in a chart. Each mix is worked out
 * from the page's own colors. Where a color is only known further in, the stronger of the two stands for
 * both, and a faint tint is a gray one.
 */
export function plainColors(css, value = () => '') {
  // (the innermost first: a mix can be mixed again)
  const MIX = /color-mix\(\s*in\s+\w+\s*,((?:(?!color-mix\()[^()]|\((?:(?!color-mix\()[^()]|\((?:[^()]|\([^()]*\))*\))*\))*)\)/g;
  const plain = (all, inside) => {
    const parts = args(inside);
    const share = Number(/\s([\d.]+)%$/.exec(parts[0])?.[1] ?? 50) / 100;
    const [first, second] = parts.map((x) => x.replace(/\s+[\d.]+%$/, ''));
    const [a, b] = [channels(first, value), channels(second, value)];
    if (a && b) {
      const alpha = a[3] * share + b[3] * (1 - share);
      const [red, green, blue] = [0, 1, 2].map((i) => (alpha ? Math.round((a[i] * a[3] * share + b[i] * b[3] * (1 - share)) / alpha) : 0));
      return `rgba(${red}, ${green}, ${blue}, ${Math.round(alpha * 1000) / 1000})`;
    }
    if (second !== 'transparent') return share >= 0.5 ? first : second;
    return share >= 0.4 ? first : `rgba(128, 132, 160, ${share})`;
  };
  let out = css.replace(/(gradient\([^,()]*?)\s+in\s+\w+(?=\s*,)/g, '$1'); // (nor does it know "140deg in oklab")
  for (let i = 0; i < 4 && out.includes('color-mix('); i++) out = out.replace(MIX, plain);
  return out;
}

const ownColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
/** A color or a piece of markup a script writes, as this browser can read it. */
export const cssColor = MIXES ? (text) => text : (text) => plainColors(text, ownColor);

if (!MIXES) {
  const sheets = [...document.querySelectorAll('link[rel="stylesheet"]')].map((link) => ({ link, css: '', style: null }));
  let known = new Map(); // the page's own colors, each asked for once
  const draw = () => {
    if (known.size && [...known].every(([name, was]) => ownColor(name) === was)) return;
    known = new Map();
    const value = (name) => { if (!known.has(name)) known.set(name, ownColor(name)); return known.get(name); };
    for (const s of sheets) {
      if (!s.css) continue;
      const css = plainColors(s.css, value);
      if (s.style) { if (s.style.textContent !== css) s.style.textContent = css; continue; }
      s.style = document.createElement('style');
      s.style.textContent = css;
      s.link.after(s.style);
    }
  };
  Promise.all(sheets.map(async (s) => {
    try { const r = await fetch(s.link.href); if (r.ok) s.css = await r.text(); } catch { /* the sheet it has stays */ }
  })).then(() => {
    draw();
    // another theme or accent mixes other colors
    new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-contrast', 'style'] });
  });
}
