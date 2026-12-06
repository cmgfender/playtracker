// src/embedded.js is what the iOS app's on-device engine calls (in JavaScriptCore there; in Node here).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as V from '../src/embedded.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-embedded-'));
after(() => { V.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });
const call = async (method, url, body) => {
  const r = await V.handle({ method, url, headers: { 'content-type': 'application/json', host: 'x', origin: 'https://evil.example' }, body: body ? Buffer.from(JSON.stringify(body)).toString('base64') : null });
  return { status: r.status, json: JSON.parse(Buffer.from(r.body).toString('utf8') || 'null') };
};

test('embedded: closed library answers 503', async () => {
  assert.equal((await call('GET', '/api/v1/health')).status, 503);
});

test('embedded: start, health says ios, and the platform subset holds', async () => {
  const info = V.start({ dbFile: path.join(tmp, 'v.db'), scheduler: false, platforms: ['steam'] });
  assert.equal(info.running, true);
  assert.equal(info.schemaVersion, V.schemaVersion);
  const h = await call('GET', '/api/v1/health');
  assert.equal(h.json.runtime, 'ios');
  const p = await call('GET', '/api/v1/platforms');
  assert.deepEqual(p.json.map((x) => x.id).sort(), ['custom', 'steam']);
  assert.equal((await call('POST', '/api/v1/accounts', { platform: 'xbox', config: { api_key: 'k' } })).status, 400);
  const c = await call('POST', '/api/v1/accounts', { platform: 'custom', name: 'Switch', config: { platform_label: 'Switch' } });
  assert.equal(c.status, 200);
});

test('embedded: snapshot writes a readable copy, syncDue resolves', async () => {
  const dest = path.join(tmp, 'snap.db');
  V.snapshot(dest);
  assert.ok(fs.statSync(dest).size > 0);
  const r = await V.syncDue();
  assert.equal(typeof r, 'object');
});

test('embedded: stop then start keeps the data', async () => {
  V.stop();
  V.start({ dbFile: path.join(tmp, 'v.db'), scheduler: false });
  const a = await call('GET', '/api/v1/accounts');
  assert.ok(a.json.some((x) => x.name === 'Switch'));
  const p = await call('GET', '/api/v1/platforms');
  assert.ok(p.json.length >= 5, 'no subset given: every platform');
});
