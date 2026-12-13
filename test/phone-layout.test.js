import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Run just the title observer from the browser module against a moving header.
const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const observer = source.slice(source.indexOf('let titleWatch ='), source.indexOf('function goBack()'));
assert.ok(observer.includes('function watchTitle('));

test('a header sliding off the top never forms a double-negative IntersectionObserver margin', () => {
  let margin;
  const header = { bottom: 55.8 };
  const bar = { getBoundingClientRect: () => header };
  const title = { classList: { toggle() {} } };
  class Observer {
    constructor(callback, options) { margin = options.rootMargin; }
    observe() {}
    disconnect() {}
  }
  const watch = new Function('$', 'IntersectionObserver', observer + '\nreturn watchTitle;')(() => ({}), Observer);
  for (const [bottom, expected] of [[55.8, '-56px'], [-12, '0px'], [0, '0px'], [NaN, '0px']]) {
    header.bottom = bottom;
    watch(bar, title, true);
    assert.equal(margin, expected + ' 0px 0px 0px');
  }
});

test('the mobile offline bar gives Retry the right safe area independently of the left', () => {
  const css = readFileSync(new URL('../public/app.css', import.meta.url), 'utf8');
  const mobile = css.match(/\.offline-bar \{ left: 0;[^}]*\}/)?.[0];
  assert.ok(mobile);
  assert.match(mobile, /safe-area-inset-right.*safe-area-inset-left/);
});
