// public/older.js: the colors of the page for a browser without color-mix()
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { plainColors } from '../public/older.js';

const OWN = { '--accent': '#7656ff', '--panel': '#151922', '--ink': 'color-mix(in oklab, #7656ff 50%, white)', '--mark': 'var(--accent)' };
const plain = (css) => plainColors(css, (name) => OWN[name] || '');

test('a mix is worked out from the page\u2019s own colors', () => {
  assert.equal(plain('color-mix(in srgb, var(--accent) 12%, transparent)'), 'rgba(118, 86, 255, 0.12)');
  assert.equal(plain('color-mix(in srgb,#000 50%,#fff)'), 'rgba(128, 128, 128, 1)');
  assert.equal(plain('color-mix(in srgb, var(--mark) 100%, var(--panel))'), 'rgba(118, 86, 255, 1)', 'a property that names another');
  assert.equal(plain('color-mix(in srgb, var(--none, #0f0) 50%, transparent)'), 'rgba(0, 255, 0, 0.5)', 'a property with a value to fall back on');
  assert.equal(plain('color-mix(in srgb, var(--ink) 100%, black)'), 'rgba(187, 171, 255, 1)', 'a property that is a mix itself');
  assert.equal(plain('a { border: 1px solid color-mix(in srgb, color-mix(in oklab, #fff 50%, #000) 50%, transparent); }'), 'a { border: 1px solid rgba(128, 128, 128, 0.5); }', 'a mix of a mix');
});

test('a color known only further in: the stronger one stands for both, a faint tint is gray', () => {
  assert.equal(plain('color-mix(in srgb, var(--c) 60%, var(--panel))'), 'var(--c)');
  assert.equal(plain('color-mix(in srgb, var(--c, var(--d)) 30%, var(--panel))'), 'var(--panel)');
  assert.equal(plain('color-mix(in srgb, currentColor 45%, transparent)'), 'currentColor');
  assert.equal(plain('color-mix(in srgb, var(--c) 8%, transparent)'), 'rgba(128, 132, 160, 0.08)');
  assert.equal(plain('linear-gradient(140deg in oklab, var(--c), #fff)'), 'linear-gradient(140deg, var(--c), #fff)');
});

test('nothing in the app\u2019s stylesheets is left that such a browser drops', () => {
  for (const file of ['app.css', 'brand.css']) {
    const css = fs.readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');
    const out = plain(css); const count = (text, c) => text.split(c).length;
    assert.doesNotMatch(out, /color-mix\(|gradient\([^,()]* in /, file);
    assert.equal(count(out, '('), count(out, ')'), file); assert.equal(count(out, '{'), count(css, '{'), file);
  }
});
