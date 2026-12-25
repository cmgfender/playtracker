// What a phone does differently from a mouse and a keyboard. A touch screen keeps the last thing tapped "hovered",
// so a highlight on :hover stays lit after the finger is gone; and an iPhone shows the big digits only when asked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const PUBLIC = path.resolve(import.meta.dirname, '../public');
const css = fs.readFileSync(path.join(PUBLIC, 'app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));

/** Every rule with the @media around it: { line, sel, body, media }. */
function* rules() {
  const open = [];
  let from = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') {
      const sel = css.slice(from, i).trim().replace(/\s+/g, ' ');
      if (!sel.startsWith('@')) yield { line: css.slice(0, i).split('\n').length, sel, body: css.slice(i + 1, css.indexOf('}', i)), media: open.filter((s) => s.startsWith('@media')).join(' ') };
      open.push(sel); from = i + 1;
    } else if (css[i] === '}') { open.pop(); from = i + 1; } else if (css[i] === ';') from = i + 1;
  }
}

test('a highlight for the mouse is only for the mouse: nothing stays lit after a tap', () => {
  const lit = [...rules()].filter(({ sel, body, media }) => sel.includes(':hover')
    && !/hover: ?(hover|none)/.test(media)
    && !sel.includes('.chart') // a tap picks a line there, and it stays picked
    && !sel.includes(':is(:hover, :focus)') // (takes a highlight away)
    && !/^\s*((transform|transition): ?none;?\s*)+$/.test(body)); // (takes a movement back)
  assert.deepEqual(lit.map((r) => `app.css:${r.line} ${r.sel}`), [], 'put these inside @media (hover: hover)');
});

test('a field for a number brings up the digits', () => {
  const files = fs.readdirSync(PUBLIC, { recursive: true }).filter((f) => f.endsWith('.js'));
  const without = files.flatMap((f) => [...fs.readFileSync(path.join(PUBLIC, f), 'utf8').matchAll(/<input\b[^>]*type="number"[^>]*/g)]
    .filter(([tag]) => !tag.includes('inputmode=')).map(([tag]) => `${f}: ${tag.slice(0, 80)}`));
  assert.deepEqual(without, []);
});
