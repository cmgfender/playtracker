// Changing pages must not restyle everything on screen. Two kinds of rule in app.css did exactly that:
// a :has() rule ending in "* + *" (any element added anywhere restyled the whole page), and rules hung on
// #view (the page being left gives up that id, so everything on it was styled again just before it went).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../public/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim()).filter((s) => s && !s.startsWith('@'));

test('no :has() rule reaches every sibling', () => {
  assert.ok(selectors.length > 2000, `the stylesheet was read (${selectors.length} rules)`);
  assert.deepEqual(selectors.filter((s) => /:has\(/.test(s) && /\*\s*[+~]\s*\*/.test(s)), []);
});

test('no rule hangs on #view', () => {
  assert.deepEqual(selectors.filter((s) => /#view(?![\w-])/.test(s)), []);
});
