// The brand seam: the app's identity lives in src/brand.js, public/brand.js and public/brand.css.
// A sister app built from this code (Specto) replaces those files and keeps its own copy through
// every merge, so a key the code starts reading must exist in each of them: these tests say which.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND as SERVER } from '../src/brand.js';
import { BRAND as UI } from '../public/brand.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function jsFiles(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true, recursive: true })
    .filter((d) => d.isFile() && d.name.endsWith('.js'))
    .map((d) => path.join(d.parentPath, d.name));
}

for (const [dir, brand] of [['src', SERVER], ['public', UI]]) {
  test(`${dir}: every BRAND key the code reads is in ${dir}/brand.js`, () => {
    const used = new Set();
    for (const f of jsFiles(dir)) for (const m of fs.readFileSync(f, 'utf8').matchAll(/(?<![\w/])BRAND\.([A-Za-z_$][\w$]*)/g)) used.add(m[1]);
    assert.ok(used.size > 5, 'the code reads the brand');
    assert.deepEqual([...used].filter((k) => !(k in brand)).sort(), []);
  });
}

test('the web UI and the server agree on the name and the default accent', () => {
  assert.equal(UI.name, SERVER.name);
  assert.equal(UI.accent, SERVER.accent);
  assert.equal(UI.accents[0][0], UI.accent, 'the default is the first preset');
  assert.match(UI.accents[0][1], /\(default\)$/);
});

test('brand.css paints the default accent and the logo tile, and app.css holds no brand colour', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public/brand.css'), 'utf8');
  const root = /:root\s*\{([^}]*)\}/.exec(css)[1];
  const v = (k) => new RegExp(`--${k}:\\s*([^;]+);`).exec(root)?.[1].trim();
  assert.equal(v('accent'), UI.accent);
  for (const k of ['accent2', 'brand-grad', 'brand-glow']) assert.ok(v(k), `--${k} is set`);
  const app = fs.readFileSync(path.join(ROOT, 'public/app.css'), 'utf8');
  assert.doesNotMatch(app, /--(accent|accent2|brand-grad|brand-glow):/, 'app.css reads these, it does not set them');
  assert.ok(app.indexOf('var(--brand-grad)') > 0 && app.indexOf('var(--brand-glow)') > 0);
  const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  assert.ok(html.indexOf('href="/brand.css"') > 0 && html.indexOf('href="/brand.css"') < html.indexOf('href="/app.css"'), 'brand.css loads first');
});

test('a full icon, when the brand has one, fills the logo tile and keeps its ids to itself', () => {
  assert.ok('icon' in UI, 'icon is set, to an <svg> or null');
  if (!UI.icon) return;
  assert.match(UI.icon, /^<svg [^>]*style='[^']*width:100%;height:100%/, 'it fills the tile (app.css sizes a mark smaller)');
  const ids = [...UI.icon.matchAll(/\bid='([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((id) => !id.startsWith('brand-')), [], 'it sits inline beside other SVGs');
});

test('the mark and the glyph are drawn in currentColor, so the tile and the icon set colour them', () => {
  assert.match(UI.mark, /^<svg [^>]*viewBox='0 0 24 24'/);
  assert.match(UI.mark, /currentColor/);
  assert.doesNotMatch(UI.mark, /#[0-9a-f]{3,8}\b/i, 'no colour of its own');
  assert.doesNotMatch(UI.glyph, /<svg/, 'the glyph is paths for icon()');
});
