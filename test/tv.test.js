// What Vestigo on Apple TV leans on: read-only tokens, pairing by code, /showcase, and the
// embedded engine opened read-only on a copy of the iCloud library.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';
import * as V from '../src/embedded.js';

const quiet = { info() {}, warn() {}, error() {} };
let app; let base;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-tv-'));

before(async () => {
  app = createApp({ dbFile: ':memory:', password: 'hunter22', log: quiet, scheduler: false });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
});
after(() => { app.close(); V.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });

let cookie = '';
async function call(p, { method = 'GET', body, token, auth = true } = {}) {
  const headers = { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  else if (auth && cookie) headers.Cookie = cookie;
  const res = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null, res };
}

test('sign in', async () => {
  const r = await call('/auth/login', { method: 'POST', body: { password: 'hunter22' }, auth: false });
  assert.equal(r.status, 200);
  cookie = r.res.headers.get('set-cookie').split(';')[0];
});

test('a read token reads stats and nothing else', async () => {
  const t = await call('/tokens', { method: 'POST', body: { name: 'Dash', scope: 'read' } });
  assert.equal(t.status, 200);
  assert.equal(t.data.scope, 'read');
  const tok = t.data.token;
  for (const p of ['/summary', '/showcase', '/widget', '/now-playing', '/stats?range=week', '/stats/lifetime', '/stats/heatmap', '/stats/year/2026', '/games', '/sessions', '/legends', '/auth/status']) {
    assert.equal((await call(p, { token: tok })).status, 200, p);
  }
  for (const p of ['/settings', '/tokens', '/accounts', '/logs', '/system', '/export', '/backups', '/platforms']) {
    assert.equal((await call(p, { token: tok })).status, 403, p);
  }
  assert.equal((await call('/sync', { method: 'POST', token: tok })).status, 403);
  assert.equal((await call('/tokens', { method: 'POST', body: { name: 'x' }, token: tok })).status, 403);
  // full tokens are as before; a bad scope is refused
  const full = await call('/tokens', { method: 'POST', body: { name: 'Script' } });
  assert.equal(full.data.scope, 'full');
  assert.equal((await call('/settings', { token: full.data.token })).status, 200);
  assert.equal((await call('/tokens', { method: 'POST', body: { name: 'x', scope: 'admin' } })).status, 400);
  const list = await call('/tokens');
  assert.deepEqual(list.data.map((x) => x.scope), ['read', 'full']);
});

test('pairing a TV by code', async () => {
  const start = await call('/pair', { method: 'POST', body: { name: 'Living room Apple TV' }, auth: false });
  assert.equal(start.status, 200);
  assert.match(start.data.code, /^[A-HJ-NP-Z]{6}$/);
  assert.ok(start.data.id.length >= 30);
  assert.deepEqual((await call(`/pair/${start.data.id}`, { auth: false })).data, { status: 'pending', code: start.data.code });
  // approving needs a signed-in person, and the right code
  assert.equal((await call('/pair/approve', { method: 'POST', body: { code: start.data.code }, auth: false })).status, 401);
  assert.equal((await call('/pair/approve', { method: 'POST', body: { code: 'ZZZZZZ' } })).status, 404);
  const ok = await call('/pair/approve', { method: 'POST', body: { code: start.data.code.toLowerCase().replace(/^(...)/, '$1-') } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.name, 'Living room Apple TV');
  const done = await call(`/pair/${start.data.id}`, { auth: false });
  assert.equal(done.data.status, 'paired');
  assert.equal(done.data.scope, 'read');
  // handed over once
  assert.equal((await call(`/pair/${start.data.id}`, { auth: false })).status, 404);
  assert.equal((await call('/showcase', { token: done.data.token })).status, 200);
  assert.equal((await call('/settings', { token: done.data.token })).status, 403);
  // a token cannot approve a pairing
  const again = await call('/pair', { method: 'POST', body: {}, auth: false });
  assert.equal((await call('/pair/approve', { method: 'POST', body: { code: again.data.code }, token: done.data.token })).status, 403);
  assert.equal((await call('/tokens')).data.find((x) => x.name === 'Living room Apple TV').scope, 'read');
});

test('showcase has every part, on an empty library too', async () => {
  const r = await call('/showcase');
  assert.equal(r.status, 200);
  for (const k of ['generated_at', 'year', 'lifetime', 'today', 'week', 'year_stats', 'heatmap', 'playing_now', 'recent_games', 'achievements', 'facts', 'milestones']) assert.ok(k in r.data, k);
  assert.ok(Array.isArray(r.data.playing_now));
  assert.ok(Array.isArray(r.data.milestones.coming));
});

test('showcase with play in it', async () => {
  const acc = await call('/accounts', { method: 'POST', body: { platform: 'custom', name: 'Switch', config: { platform_label: 'Switch' } } });
  await call('/settings', { method: 'PUT', body: { max_overage_minutes: 120 } });
  await call(`/accounts/${acc.data.id}/report`, { method: 'POST', body: { games: [{ id: 'g', title: 'Hollow Knight', playtime_minutes: 600 }] } });
  await call(`/accounts/${acc.data.id}/report`, { method: 'POST', body: { games: [{ id: 'g', title: 'Hollow Knight', playtime_minutes: 650 }] } });
  const r = await call('/showcase');
  assert.equal(r.data.today.total_minutes, 50);
  assert.equal(r.data.lifetime.total_minutes, 650);
  assert.equal(r.data.recent_games[0].title, 'Hollow Knight');
});

test('embedded engine read-only: reads, refuses writes, never syncs', async () => {
  const info = V.start({ dbFile: path.join(tmp, 'copy.db'), readOnly: true });
  assert.equal(info.readOnly, true);
  const h = async (method, url) => V.handle({ method, url, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? null : Buffer.from('{}').toString('base64') });
  assert.equal((await h('GET', '/api/v1/showcase')).status, 200);
  assert.equal((await h('POST', '/api/v1/accounts')).status, 403);
  assert.equal((await h('PUT', '/api/v1/settings')).status, 403);
  assert.deepEqual(await V.syncDue(), { ran: 0 });
});
