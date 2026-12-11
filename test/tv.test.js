// What Vestigo on Apple TV leans on: read-only tokens, pairing by code, /showcase, and the
// embedded engine opened read-only on a copy of the iCloud library.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';
import * as V from '../src/embedded.js';
import { comparisons, bigCover } from '../src/services/showcase.js';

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
  else if (auth && cookie) { headers.Cookie = cookie; headers['Sec-Fetch-Site'] = 'same-origin'; } // (as a browser says)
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
  // asked again (a reply lost on the way): the same token, for a minute (test/ios-audit-fixes.test.js)
  assert.equal((await call(`/pair/${start.data.id}`, { auth: false })).data.token, done.data.token);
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
  // the 50 minutes end now; in the first 50 minutes after midnight part of them fell yesterday
  // (this ran on the real clock and failed every night from 00:00 to 00:50)
  const sinceMidnight = (Date.now() - new Date().setHours(0, 0, 0, 0)) / 60000;
  if (sinceMidnight >= 52) assert.equal(r.data.today.total_minutes, 50);
  else assert.ok(Math.abs(r.data.today.total_minutes - Math.min(50, sinceMidnight)) <= 2, `today ${r.data.today.total_minutes} min, ${Math.round(sinceMidnight)} min after midnight`);
  assert.equal(r.data.lifetime.total_minutes, 650);
  assert.equal(r.data.recent_games[0].title, 'Hollow Knight');
});

test('showcase has the TV extras: trophy case, records, series, comparisons, art', async () => {
  const r = await call('/showcase');
  for (const k of ['trophy_case', 'records', 'series', 'comparisons', 'art', 'clock', 'unlocks']) assert.ok(k in r.data, k);
  assert.ok(Array.isArray(r.data.unlocks));
  assert.equal(r.data.trophy_case.minutes, 650);
  assert.ok(Array.isArray(r.data.records.highlights));
  const id = r.data.recent_games[0].id;
  assert.deepEqual(Object.keys(r.data.art), [String(id)], 'art for the games the showcase names');
  assert.equal(r.data.art[id].hero, null, 'no wide art for a game added by hand with no IGDB match');
  // a Steam game gets Steam's library hero and logo, from the app id
  app.app.db.prepare("UPDATE games SET cover_url = 'https://cdn.cloudflare.steamstatic.com/steam/apps/367520/library_600x900.jpg' WHERE id = ?").run(id);
  const { gameArt } = await import('../src/services/showcase.js');
  const a = gameArt(app.app.db, [id, null, 'x'])[id];
  assert.equal(a.hero, 'https://cdn.cloudflare.steamstatic.com/steam/apps/367520/library_hero.jpg');
  assert.equal(a.logo, 'https://cdn.cloudflare.steamstatic.com/steam/apps/367520/logo.png');
  assert.equal(a.cover, 'https://cdn.cloudflare.steamstatic.com/steam/apps/367520/library_600x900_2x.jpg');
});

test('comparisons turn hours into things you can picture', () => {
  assert.deepEqual(comparisons(0), []);
  const c = comparisons(1629 * 60);
  assert.equal(c.find((x) => x.id === 'days').text, '67 full days, around the clock');
  assert.equal(c.find((x) => x.id === 'movies').value, 814);
  assert.ok(!c.some((x) => x.id === 'work_years' && x.value < 1));
  assert.equal(comparisons(150).length, 1, 'only what fits at least once');
});

test('covers are asked for at TV size where the host can scale', () => {
  assert.equal(bigCover('https://images.igdb.com/igdb/image/upload/t_cover_big/co1.jpg'), 'https://images.igdb.com/igdb/image/upload/t_1080p/co1.jpg');
  assert.equal(bigCover('https://store-images.s-microsoft.com/image/apps.1'), 'https://store-images.s-microsoft.com/image/apps.1?w=1200');
  assert.equal(bigCover('https://example.com/a.png'), 'https://example.com/a.png');
  assert.equal(bigCover(null), null);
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

test('Xbox art is asked for over https, at TV size', async () => {
  const { secure, bigCover: big } = await import('../src/services/showcase.js');
  assert.equal(secure('http://store-images.s-microsoft.com/image/apps.1'), 'https://store-images.s-microsoft.com/image/apps.1');
  assert.equal(secure('http://images-eds.xboxlive.com/image?url=a'), 'https://images-eds-ssl.xboxlive.com/image?url=a');
  assert.equal(secure('http://example.com/a.png'), 'http://example.com/a.png', 'unknown hosts are left alone');
  assert.equal(big('http://store-images.s-microsoft.com/image/apps.1'), 'https://store-images.s-microsoft.com/image/apps.1?w=1200');
});

test('showcase looks back at this month and season in years before, and has eras and legends', async () => {
  const { lookback, legendsShowcase } = await import('../src/services/showcase.js');
  const db = app.app.db;
  const s = db.prepare('SELECT session_id, entry_id, game_id, platform FROM play_days LIMIT 1').get();
  const put = db.prepare('INSERT INTO play_days (session_id, entry_id, game_id, platform, day, minutes) VALUES (?, ?, ?, ?, ?, ?)');
  const now = new Date('2026-12-07T12:00').getTime();
  put.run(s.session_id, s.entry_id, s.game_id, s.platform, '2024-12-10', 120);
  const sid = s.session_id;
  put.run(sid, s.entry_id, s.game_id, s.platform, '2025-01-15', 90); // the winter of 2024-25, not December
  put.run(sid, s.entry_id, s.game_id, s.platform, '2022-12-01', 45);
  put.run(sid, s.entry_id, s.game_id, s.platform, '2022-06-01', 300); // summer: in neither
  const L = lookback(db, { now });
  assert.equal(L.month.name, 'December');
  assert.deepEqual(L.month.years.map((y) => [y.year, y.years_ago, y.minutes]), [[2024, 2, 120], [2022, 4, 45]]);
  assert.equal(L.month.years[0].top[0].title, 'Hollow Knight');
  assert.equal(L.season.name, 'Winter');
  assert.deepEqual(L.season.years.map((y) => [y.label, y.years_ago, y.minutes]), [['Winter 2024–25', 2, 210], ['Winter 2022–23', 4, 45]]);
  const LS = legendsShowcase(db, app.app.settings, { now });
  assert.ok(Array.isArray(LS.eras) && Array.isArray(LS.legends));
  assert.ok(LS.chapters.length >= 1, 'the career in chapters');
  assert.equal(LS.chapters.find((c) => c.kind === 'game')?.title, 'Hollow Knight');
  const r = await call('/showcase');
  for (const k of ['lookback', 'eras', 'legends']) assert.ok(k in r.data, k);
});
