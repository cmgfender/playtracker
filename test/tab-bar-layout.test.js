// One rule for "tab bar or sidebar", in the stylesheet and in the pages.
// Run: node --test test/tab-bar-layout.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('the stylesheet and the pages agree on where the tab bar stands', () => {
  const css = readFileSync(new URL('../public/app.css', import.meta.url), 'utf8');
  const layout = readFileSync(new URL('../public/device.js', import.meta.url), 'utf8').match(/PHONE_LAYOUT = '([^']+)'/)[1];
  const rules = [...css.matchAll(/@media\s*([^{]*(?:max-width:\s*860px|min-width:\s*861px)[^{]*?)\s*\{/g)].map((m) => m[1]);
  assert.ok(rules.length > 25);
  // a rule for one of the two alone leaves a phone on its side with half of each
  const wide = '(min-width: 861px) and (min-height: 501px), (min-width: 1001px), (min-width: 861px) and (pointer: fine)';
  for (const rule of rules) assert.ok(rule === layout || rule === wide, rule);
});
