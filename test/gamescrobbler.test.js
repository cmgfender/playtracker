// GameScrobbler as a synced account, against a stand-in written from its API documentation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService, applyItems } from '../src/services/sync.js';
import { gamescrobbler } from '../src/providers/gamescrobbler.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const iso = (t) => new Date(t).toISOString();

function site() {
  const s = { asked: [], sessions: [], totals: new Map(), names: new Map(), preparing: false, status: 0, me: 'u-1', page: 2 };
  s.play = (game, start, minutes, more = {}) => { const x = { id: `s-${s.sessions.length + 1}`, gameId: game, gameTitle: s.names.get(game) || game, startedAt: iso(start), endedAt: iso(start + minutes * MIN), durationSeconds: minutes * 60, isActive: false, estimated: false, countsTowardTotals: true, writer: 'provider', ...more }; s.sessions.push(x); if (!more.untold) s.totals.set(game, (s.totals.get(game) || 0) + minutes * 60); return x; };
  s.fetch = async (url, o) => {
    const u = new URL(url); assert.equal(u.origin, 'https://api.gamescrobbler.com'); assert.equal(o.redirect, 'manual');
    const path = u.pathname.slice('/v1'.length); s.asked.push(path);
    if (s.status || o.headers.Authorization !== 'Bearer gsp_testtoken1') return Response.json({ error: { code: 'invalid_token', message: 'Authentication required' } }, { status: s.status || 401 });
    if (path === '/me') return Response.json({ id: s.me, handle: 'player', displayName: 'Player' });
    const paged = (all) => { const at = Number(u.searchParams.get('cursor') || 0); const items = all.slice(at, at + s.page); return Response.json({ items, nextCursor: at + s.page < all.length ? String(at + s.page) : null }); };
    if (path === '/me/library') return s.preparing ? Response.json({ status: 'preparing' }, { status: 202, headers: { 'Retry-After': '5' } }) : paged([...s.totals].map(([gameId, playtimeSeconds]) => ({ gameId, title: s.names.get(gameId) || gameId, playtimeSeconds })));
    if (path === '/me/sessions') { const from = Date.parse(u.searchParams.get('from')); assert.ok(Number.isFinite(from)); return paged(s.sessions.filter((x) => Date.parse(x.startedAt) >= from).sort((a, b) => b.startedAt.localeCompare(a.startedAt))); }
    return Response.json({ error: { code: 'not_found' } }, { status: 404 });
  };
  return s;
}
function service(s) {
  const db = openDb(':memory:'); const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('gamescrobbler', 'GS', ?, ?, '{}')").run(Date.now() - 2 * DAY, JSON.stringify({ token: 'gsp_testtoken1' })).lastInsertRowid);
  const state = () => JSON.parse(db.prepare('SELECT state FROM accounts WHERE id = ?').get(id).state);
  return {
    db, svc, id, state,
    sync: async () => { const prev = globalThis.fetch; globalThis.fetch = s.fetch; try { return await svc.sync(id); } finally { globalThis.fetch = prev; } },
    // (the next sync reads the totals again, as one a day later does)
    nextDay: () => db.prepare('UPDATE accounts SET state = ? WHERE id = ?').run(JSON.stringify({ ...state(), library_at: state().library_at - DAY }), id),
    entry: (ext) => db.prepare('SELECT * FROM entries WHERE account_id = ? AND ext_id = ?').get(id, ext),
    plays: () => db.prepare("SELECT s.started_at s, s.minutes m, s.confidence c FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.account_id = ? AND s.kind = 'play' AND s.confidence = 'exact' ORDER BY s.started_at").all(id).map((r) => ({ ...r })),
  };
}

test('sessions keep their times, and what no session explains is history', async () => {
  const s = site(); const now = Date.now();
  s.names.set('g1', 'Alan Wake 2').set('g2', 'Overwatch 2').set('g3', 'Anno 1800');
  s.totals.set('g1', 600 * 60); // (played before it watched)
  s.play('g1', now - 40 * DAY, 90); s.play('g1', now - 2 * DAY, 30); s.play('g1', now - 3 * DAY, 45, { estimated: true });
  s.play('g2', now - 5 * HOUR, 60); s.play('g2', now - 4 * DAY, 500, { countsTowardTotals: false, untold: true });
  s.totals.set('g3', 1200 * 60);
  const v = service(s);
  await v.sync();
  assert.equal(v.entry('g1').playtime_min, 765); assert.equal(v.entry('g1').baseline_min, 645);
  assert.equal(v.entry('g2').playtime_min, 60); assert.equal(v.entry('g2').baseline_min, 0);
  assert.equal(v.entry('g3').playtime_min, 1200); assert.equal(v.entry('g3').baseline_min, 1200);
  assert.deepEqual(v.plays().map((p) => p.m), [90, 30, 60]);
  // the totals are not read again the same day, and nothing is written twice
  s.asked.length = 0; await v.sync();
  assert.ok(!s.asked.includes('/me/library'));
  v.nextDay(); await v.sync();
  assert.equal(v.entry('g1').playtime_min, 765); assert.equal(v.plays().length, 3);
  s.play('g1', Date.now() - 20 * MIN + 200, 20); await new Promise((ok) => setTimeout(ok, 250)); await v.sync();
  assert.equal(v.entry('g1').playtime_min, 785);
  v.nextDay(); await v.sync(); v.nextDay(); await v.sync();
  assert.equal(v.entry('g1').playtime_min, 785); assert.equal(v.entry('g1').baseline_min, 645);
});

test('a total that grows with no session waits for a second reading', async () => {
  const s = site(); const now = Date.now(); s.names.set('g1', 'Control'); s.play('g1', now - 3 * DAY, 60);
  const v = service(s); await v.sync();
  s.totals.set('g1', 360 * 60); s.names.set('g2', 'Celeste'); s.totals.set('g2', 100 * 60);
  v.nextDay(); await v.sync();
  assert.equal(v.entry('g1').playtime_min, 60); assert.equal(v.entry('g2'), undefined);
  v.nextDay(); await v.sync();
  assert.equal(v.entry('g1').playtime_min, 360); assert.equal(v.entry('g1').baseline_min, 300);
  assert.equal(v.entry('g2').playtime_min, 100);
});

test('a session that turns up for time already counted moves it, and is not added', async () => {
  const s = site(); const now = Date.now(); s.names.set('g1', 'Control'); s.totals.set('g1', 300 * 60);
  const v = service(s); await v.sync();
  s.play('g1', now - 5 * DAY, 120, { untold: true });
  await v.sync();
  assert.deepEqual([v.entry('g1').playtime_min, v.entry('g1').baseline_min], [300, 180]);
  for (let i = 0; i < 3; i++) { v.nextDay(); await v.sync(); }
  assert.deepEqual([v.entry('g1').playtime_min, v.entry('g1').baseline_min], [300, 180]);
  // one a device kept back, not in the total then, is made up for once the total has it
  s.play('g1', now - 6 * DAY, 60);
  for (let i = 0; i < 3; i++) { await v.sync(); v.nextDay(); }
  assert.deepEqual([v.entry('g1').playtime_min, v.entry('g1').baseline_min], [360, 180]);
});

test('sessions past the two weeks read again stay counted', async () => {
  const s = site(); const now = Date.now(); s.names.set('g1', 'Control'); s.totals.set('g1', 100 * 60);
  s.play('g1', now - 300 * DAY, 60); s.play('g1', now - 20 * DAY, 30); s.play('g1', now - DAY, 10);
  const v = service(s); await v.sync();
  for (let i = 0; i < 3; i++) { v.nextDay(); await v.sync(); }
  assert.deepEqual([v.entry('g1').playtime_min, v.entry('g1').baseline_min], [200, 100]);
});

test('a game another account reads is left to it', async () => {
  const s = site(); const now = Date.now(); s.names.set('g1', 'Hades').set('g2', 'Fortnite');
  s.totals.set('g1', 600 * 60); s.play('g1', now - DAY, 60); s.play('g2', now - DAY, 30);
  const v = service(s);
  const steam = Number(v.db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('steam', 'Steam', ?, '{}', '{}')").run(now - 9 * DAY).lastInsertRowid);
  applyItems(v.db, v.svc.account(steam), [{ extId: '1145360', title: 'Hades', playtimeMin: 660, lastPlayedAt: now - DAY }], { settings: v.svc.settings.all(), now, initial: true });
  await v.sync();
  assert.equal(v.entry('g1'), undefined); assert.equal(v.entry('g2').playtime_min, 30);
});

test('hours from a file are not added to the total', async () => {
  const s = site(); const now = Date.now(); s.names.set('g1', 'Control'); s.totals.set('g1', 540 * 60); s.play('g1', now - DAY, 60);
  const v = service(s);
  const g = Number(v.db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Control', 'control', ?, ?)").run(now, now).lastInsertRowid);
  v.db.prepare("INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at) VALUES (?, 'gamescrobbler', 'import:control', 'Control', 590, 590, ?)").run(g, now);
  await v.sync(); v.nextDay(); await v.sync();
  const total = v.db.prepare('SELECT SUM(playtime_min) m FROM entries WHERE game_id = ? AND excluded = 0').get(g).m;
  assert.equal(total, 600);
});

test('an expired token, a new library and a changed account are told apart', async () => {
  const s = site(); s.names.set('g1', 'Control'); s.totals.set('g1', 600);
  const v = service(s);
  s.preparing = true; await v.sync();
  assert.equal(v.state().library_at, undefined); assert.equal(v.entry('g1'), undefined);
  s.preparing = false; await v.sync();
  assert.equal(v.entry('g1').playtime_min, 10);
  s.status = 401; await assert.rejects(async () => { const r = await v.sync(); if (r?.error) throw new Error(r.error); }, /expired/);
  assert.equal(v.entry('g1').playtime_min, 10);
  s.status = 0; s.me = 'u-2'; s.totals.set('g1', 1200 * 60); await v.sync(); // (someone else's token)
  assert.equal(v.entry('g1').playtime_min, 10); assert.equal(v.entry('1-g1').playtime_min, 1200);
  assert.match(gamescrobbler.checkConfig({ token: 'abc' }).message, /gsp_/);
  assert.equal(gamescrobbler.checkConfig({ token: ' gsp_testtoken1 ' }), null);
});
