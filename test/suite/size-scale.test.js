// The style sheet keeps to one short list of text sizes and one of corner sizes, so a page never shows
// 13px beside 13.4px. A new size is a choice: use the nearest one here, or add it to the list on purpose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const TEXT = [10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 26, 28, 30, 34, 40, 44];
const CORNERS = [0, 2, 4, 6, 8, 10, 12, 16, 22, 99]; // 99: a pill

const dir = new URL('../../public/', import.meta.url);
const files = readdirSync(dir, { recursive: true }).filter((f) => /\.(css|js)$/.test(f));
const line = (text, at) => text.slice(0, at).split('\n').length;

test('text sizes in rem come from one list', () => {
  const odd = [];
  for (const f of files) {
    const text = readFileSync(new URL(f, dir), 'utf8');
    for (const m of text.matchAll(/font-size:\s*(\d*\.?\d+)rem/g)) {
      const px = Number(m[1]) * 16;
      if (!TEXT.some((n) => Math.abs(n - px) < 0.01)) odd.push(`${f}:${line(text, m.index)} ${m[1]}rem (${px}px)`);
    }
  }
  assert.deepEqual(odd, []);
});

test('corners come from one list, outside the iPhone app\'s own look', () => {
  const css = readFileSync(new URL('app.css', dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const odd = [];
  for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    if (m[1].includes('in-app')) continue;
    for (const r of m[2].matchAll(/border-radius:\s*(\d+)px\s*(?:;|$|!)/g)) {
      if (!CORNERS.includes(Number(r[1]))) odd.push(`app.css:${line(css, m.index + m[1].length)} ${r[1]}px`);
    }
  }
  assert.deepEqual(odd, []);
});
