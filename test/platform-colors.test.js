// The four big platforms stand next to each other in every stacked chart, and must not turn into one color for
// someone who can't tell red from green (about 1 man in 12). Xbox and Nintendo did.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../public/app.css', import.meta.url), 'utf8');
const [, dark, light] = css.match(/^:root[^{]*\{([\s\S]*?)\n\}[\s\S]*?\[data-theme=["']?light["']?\][^{]*\{([\s\S]*?)\n\}/m);
const color = (theme, name) => theme.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))[1];

/** How each kind of color vision sees linear red, green and blue (Machado, Oliveira and Fernandes 2009, complete loss). */
const SEEN = {
  'full color vision': [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
};
const linear = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
/** The color in OKLab, where equal distances look equally different (times 100: under 5 or so is one color at a glance). */
function lab(hex, seen) {
  const rgb = linear(hex);
  const [r, g, b] = seen.map((row) => Math.min(1, Math.max(0, row.reduce((sum, k, i) => sum + k * rgb[i], 0))));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}

for (const [name, theme] of [['dark', dark], ['light', light]]) {
  test(`Steam, Xbox, PlayStation and Nintendo are four colors to everyone (${name})`, () => {
    const four = ['steam', 'xbox', 'psn', 'nintendo'];
    for (const [eyes, seen] of Object.entries(SEEN)) {
      for (const [i, a] of four.entries()) {
        for (const b of four.slice(i + 1)) {
          const apart = 100 * Math.hypot(...lab(color(theme, a), seen).map((v, k) => v - lab(color(theme, b), seen)[k]));
          assert.ok(apart >= 10, `${a} and ${b}, ${eyes}: ${apart.toFixed(1)}`);
        }
      }
    }
  });
}
