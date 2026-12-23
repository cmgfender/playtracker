// Questarr as a synced account, against a stand-in for a server written from its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService, applyItems } from '../src/services/sync.js';
import { lifetime } from '../src/services/stats.js';
import { httpJson } from '../src/providers/http.js';
import { questarr } from '../src/providers/questarr.js';
import { exactSession } from '../src/services/sync/exact.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const iso = (t) => new Date(t).toISOString();

function server() {
  const s = { asked: [], games: [{ id: 'u-1', title: 'Cyberpunk 2077', coverUrl: 'https://images.example/c.jpg' }, { id: 'u-2', title: 'Alan Wake 2', coverUrl: null }, { id: 'u-3', title: 'Hades', coverUrl: null }], sessions: [], fail: null, base: 'http://questarr.test:5000/q' };
  s.play = (game, start, minutes, source = 'playnite') => { const x = { game, source, startedAt: iso(start), endedAt: iso(start + minutes * MIN), minutes }; s.sessions.push(x); return x; };
  const reply = (b, status = 200) => new Response(typeof b === 'string' ? b : JSON.stringify(b), { status });
  s.fetch = async (url, opts) => {
    assert.ok(String(url).startsWith(`${s.base}/api/`), `asked ${url}`);
    assert.equal(opts.redirect, 'manual');
    const path = new URL(url).pathname.slice('/q/api'.length); s.asked.push(path);
    const f = s.fail?.(path); if (f) return reply({ error: 'no' }, f);
    if (path === '/auth/login') { const b = JSON.parse(opts.body); return b.password === 'right' ? reply({ token: 'jwt', user: { id: 'me-1', username: b.username } }) : reply({ error: 'Invalid credentials' }, 401); }
    if (opts.headers.Authorization !== 'Bearer jwt') return reply({ error: 'no' }, 401);
    if (path === '/integration/library') return reply({ games: s.games, count: s.games.length });
    if (path === '/stats/play-time/export') return reply({ sessions: [...s.sessions].sort((a, b) => a.startedAt.localeCompare(b.startedAt)) });
    return reply({ error: 'no' }, 404);
  };
  return s;
}
async function on(s, fn) { const prev = globalThis.fetch; globalThis.fetch = s.fetch; try { return await fn(); } finally { globalThis.fetch = prev; } }
function service() {
  const db = openDb(':memory:');
  const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('questarr', 'Questarr', ?, ?, '{}')").run(Date.now() - 2 * DAY, JSON.stringify({ url: 'questarr.test:5000/q/', username: 'me', password: 'right' })).lastInsertRowid);
  return { db, svc, id, entry: (ext) => db.prepare('SELECT * FROM entries WHERE account_id = ? AND ext_id = ?').get(id, ext), plays: () => db.prepare("SELECT s.*, e.account_id FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.kind = 'play' ORDER BY s.started_at").all() };
}
const adds = (db) => { for (const e of db.prepare('SELECT * FROM entries').all()) assert.equal(e.playtime_min, e.baseline_min + db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ? AND kind = 'play'").get(e.id).m, e.title); };

test('real sessions are written once, worked-out ones are not', async () => {
  const s = server(); const now = Date.now();
  s.play('Cyberpunk 2077', now - 50 * DAY, 90); s.play('Cyberpunk 2077', now - 5 * DAY, 45, 'timer');
  s.play('Cyberpunk 2077', now - 60 * DAY, 3000, 'playnite_import'); s.play('Alan Wake 2', now - 60 * DAY, 300, 'steam_import');
  s.play('Unknown game', now - 60 * DAY, 30, 'manual');
  const { db, svc, id, entry, plays } = service();
  await on(s, async () => {
    await svc.sync(id);
    assert.equal(entry('u-1').playtime_min, 135);
    assert.equal(entry('u-1').cover_url, 'https://images.example/c.jpg');
    assert.equal(entry('u-2'), undefined);
    assert.deepEqual(plays().map((p) => [p.started_at, p.minutes, p.confidence]), [[now - 50 * DAY, 90, 'exact'], [now - 5 * DAY, 45, 'exact']]);
    await svc.sync(id);
    assert.equal(plays().length, 2);
    // one added by hand for last month is found though it is older than those already here
    s.play('Cyberpunk 2077', now - 30 * DAY, 20, 'manual'); s.play('Cyberpunk 2077', now - HOUR, 30);
    await svc.sync(id);
    assert.equal(entry('u-1').playtime_min, 185);
    assert.equal(plays().length, 4);
    adds(db);
    // one deleted here stays deleted, one moved there is not a second sitting
    db.prepare('DELETE FROM sessions WHERE id = ?').run(plays()[0].id);
    s.sessions.find((x) => x.minutes === 45).startedAt = iso(now - 5 * DAY + 5 * MIN);
    await svc.sync(id);
    assert.equal(plays().length, 3);
    assert.equal(lifetime(db).games_played ?? 1, 1);
  });
});

test('a game another account reads is left to it, and a shared sitting counts once', async () => {
  const s = server(); const now = Date.now();
  const { db, svc, id, entry, plays } = service();
  const steam = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('steam', 'Steam', ?, '{}', '{}')").run(now - 9 * DAY).lastInsertRowid);
  applyItems(db, svc.account(steam), [{ extId: '1145360', title: 'Hades', playtimeMin: 600, lastPlayedAt: now - DAY }], { settings: svc.settings.all(), now, initial: true });
  s.play('Hades', now - DAY, 60); s.play('Alan Wake 2', now - 2 * DAY, 60);
  await on(s, async () => {
    await svc.sync(id);
    assert.equal(entry('u-3'), undefined);
    assert.equal(entry('u-2').playtime_min, 60);
    // you logged the same evening by hand on another copy
    const g = entry('u-2').game_id;
    const e = Number(db.prepare("INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, 'manual', 'manual:x', 'Alan Wake 2', 50, ?)").run(g, now).lastInsertRowid);
    db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, confidence, created_at) VALUES (?, 'manual', 'play', 50, ?, ?, ?, ?, 'exact', ?)").run(e, now - 6 * HOUR, now - 5 * HOUR, now - 6 * HOUR, now - 5 * HOUR, now);
    s.play('Alan Wake 2', now - 6 * HOUR + 4 * MIN, 45);
    await svc.sync(id);
    assert.equal(entry('u-2').playtime_min, 60);
    assert.equal(plays().length, 2);
    adds(db);
  });
});

test('what is wrong is said plainly', async () => {
  assert.equal(questarr.checkConfig({ url: 'questarr.local:5000' }), null);
  assert.equal(questarr.checkConfig({ url: 'http://' }).field, 'url');
  const s = server();
  const read = (password = 'right') => questarr.fetchLibrary({ config: { url: s.base, username: 'me', password }, state: {} }, { http: (u, o, h) => httpJson(u, o, { ...h, retries: 0 }), getEntry: () => null });
  await on(s, async () => {
    assert.deepEqual((await read()).items, []);
    await assert.rejects(read('wrong'), (e) => e.auth && e.field === 'password' && /did not accept/.test(e.message));
    s.fail = (p) => (p.startsWith('/stats') ? 404 : 0);
    await assert.rejects(read(), /Update Questarr/);
    s.fail = (p) => (p === '/auth/login' ? 404 : 0);
    await assert.rejects(read(), (e) => e.field === 'url' && /not a Questarr server/.test(e.message));
    s.fail = () => 301;
    await assert.rejects(read(), (e) => e.field === 'url' && /another address/.test(e.message));
    s.fail = null; s.sessions = null;
    s.fetch = ((f) => async (u, o) => (String(u).includes('export') ? new Response('{}') : f(u, o)))(s.fetch); globalThis.fetch = s.fetch;
    await assert.rejects(read(), /incomplete list/);
  });
});

test('a session of more than a week is a mistyped date, not play', () => {
  const start = Date.UTC(2026, 0, 1);
  assert.equal(exactSession({ id: 1, start, end: start + 7 * DAY }).minutes, 10_080);
  assert.equal(exactSession({ id: 1, start, end: start + 7 * DAY + MIN }), null);
  assert.equal(exactSession({ id: 1, start, end: start + 30 * DAY, ms: 60 * MIN }).minutes, 60);
});

test('a session Vestigo sent there is not read back', async () => {
  const s = server(); const now = Date.now(); s.play('Hades', now - DAY, 30); s.play('Hades', now - 2 * DAY, 40);
  const { items } = await questarr.fetchLibrary({ id: 1, config: { url: 'questarr.test:5000/q', username: 'me', password: 'right' }, state: {} },
    { http: (u, o, h) => on(s, () => httpJson(u, o, h)), getEntry: () => undefined, reported: (t) => new Set(t === 'questarr' ? [String(now - DAY)] : []) });
  assert.deepEqual(items.map((i) => i.playtimeMin), [40]);
});
