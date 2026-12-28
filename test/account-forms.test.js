// What the Connect dialog is told about each service, and what it says about an address before trying it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { providers, providerInfo } from '../src/providers/index.js';

test('every service is in a group, and one that reports exact sessions says so', () => {
  const groups = new Set(['store', 'tracker', 'game', 'server', 'stats']);
  for (const p of providerInfo().filter((x) => !x.push)) {
    assert.ok(groups.has(p.group), p.id);
    const source = fs.readFileSync(new URL(`../src/providers/${p.id}.js`, import.meta.url), 'utf8');
    assert.equal(p.exact, /exactSession\(/.test(source), p.id);
    if (p.group === 'server') assert.ok(p.fields.some((f) => f.key === 'url'), p.id);
  }
  assert.equal(providers.custom.group, undefined);
});

test('an address that can’t work is called out before it is tried', async () => {
  // (the module draws on the page's own app.js, which needs a browser: only its function is taken)
  const source = fs.readFileSync(new URL('../public/addresshint.js', import.meta.url), 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '');
  const hint = new Function(`${source}; return addressHint;`)();
  for (const a of ['localhost:8080', 'http://127.0.0.1', '[::1]:80', '0.0.0.0']) {
    assert.match(hint(a, 'RomM', false), /container, Vestigo runs in/); assert.match(hint(a, 'RomM', true), /means this device/);
  }
  for (const a of ['192.168.1.20:8080', 'http://nas', 'romm.local', 'http://[fd00::1]:80']) { assert.equal(hint(a, 'RomM', false), ''); assert.match(hint(a, 'RomM', true), /home network/); }
  assert.match(hint('http://games.example.com', 'RomM', true), /https:\/\//); assert.equal(hint('http://games.example.com', 'RomM', false), '');
  for (const a of ['', ' ', 'https://games.example.com', 'http://', 'a b']) assert.equal(hint(a, 'RomM', true), '', a);
});
