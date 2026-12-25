// Changing pages must not restyle everything on screen. Three kinds of rule in app.css did exactly that:
// a :has() rule ending in "* + *" (any element added anywhere restyled the whole page), rules hung on
// #view (the page being left gives up that id, so everything on it was styled again just before it went),
// and a value set on the whole document for what one page holds (everything inherits it).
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

test('what a page holds changes no value for the whole document', () => {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2].trim()]);
  const onDocument = (s) => s.split(/,(?![^(]*\))/).some((one) => /^(html|:root|body)\S*:has\(/.test(one.trim()) && !/\)\s+\S/.test(one.trim()));
  assert.ok(onDocument('html:has(.main .fab)') && !onDocument('body:has(.main .fab) .toasts'), 'the check itself');
  assert.deepEqual(rules.filter(([s]) => onDocument(s)), []);
});
