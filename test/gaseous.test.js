// Gaseous as a synced account, against a stand-in that answers as its 2.0.0 server does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { gaseous } from '../src/providers/gaseous.js';

const HOUR = 3_600_000; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const bare = (t) => new Date(t).toISOString().slice(0, 19); // (its times are UTC and do not say so)

function service() {
  const s = { user: 'u-1', games: [], over: {}, signIns: 0, asked: [] };
  /** plays: { console: minutes }. The full list shows one console's time only, as the server's does. */
  s.game = (id, name, plays, at) => ({ id, name, plays, at, map: (id ?? 9000) * 10 });
  const fetch = async (url, o) => {
    const u = new URL(url); assert.equal(u.origin, 'http://gas.test:5198'); assert.equal(o.redirect, 'manual');
    const path = u.pathname.replace('/api', ''); s.asked.push(path);
    if (s.over[path]) return s.over[path](u);
    if (path === '/v1.0/Account/Login') {
      s.signIns++; const b = JSON.parse(o.body);
      if (b.Password !== 'pw' || b.Email !== 'me') return Response.json({ title: 'Unauthorized' }, { status: 401 });
      return Response.json({ success: true }, { headers: { 'set-cookie': 'Gaseous.Identity=ABC-1_x; expires=Wed, 24 Mar 2027 02:56:51 GMT; path=/; samesite=lax; httponly' } });
    }
    assert.equal(o.headers.Cookie, 'Gaseous.Identity=ABC-1_x');
    if (path === '/v1.0/Account/Profile/Basic') return Response.json({ userId: s.user, userName: 'me' });
    if (path === '/v1.1/Filter/Platforms') return Response.json([{ id: 19, name: 'SNES', gameCount: 3 }, { id: 24, name: 'GBA', gameCount: 1 }]);
    if (path === '/v1.1/Games') {
      const b = JSON.parse(o.body); assert.equal(b.MinPlayTime, 1); const page = Number(u.searchParams.get('pageNumber')); const size = Number(u.searchParams.get('pageSize'));
      const rows = s.games.filter((g) => (b.Platform.length ? g.plays[b.Platform[0]] : Object.values(g.plays)[0]) > 0);
      return Response.json({ games: rows.slice((page - 1) * size, page * size).map((g) => ({ ...(g.id ? { id: g.id } : {}), metadataMapId: g.map, metadataSource: g.id ? 'IGDB' : 'None', name: g.name })) });
    }
    const one = s.games.find((g) => path === `/v1.1/Statistics/Games/${g.map}`);
    if (!one?.id) return new Response(null, { status: 204 });
    const total = Object.values(one.plays).reduce((a, b) => a + b, 0);
    return Response.json({ sessionId: '0', gameId: one.map, sessionStart: bare(one.at), sessionLength: total, sessionEnd: bare(one.at + total * 60_000) });
  };
  const db = openDb(':memory:'); const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('gaseous', 'G', ?, ?, '{}')").run(Date.now() - 2 * DAY, JSON.stringify({ url: 'gas.test:5198', username: ' me ', password: 'pw' })).lastInsertRowid);
  return {
    s, db, id, error: () => svc.account(id).last_error,
    sync: async () => { const prev = globalThis.fetch; globalThis.fetch = fetch; try { await svc.sync(id); } catch { /* (read from last_error) */ } finally { globalThis.fetch = prev; } },
    ago: (ms) => { db.prepare('UPDATE entries SET last_synced_at = ?').run(Date.now() - ms); db.prepare('UPDATE accounts SET last_sync_at = ?').run(Date.now() - ms); },
    entries: () => db.prepare('SELECT ext_id x, playtime_min m FROM entries ORDER BY ext_id').all().map((r) => [r.x, r.m]),
    plays: () => db.prepare("SELECT minutes m, ended_at e FROM sessions WHERE kind = 'play'").all().map((r) => ({ ...r })),
  };
}

test('a game played on its second console counts, once, with the total of both', async () => {
  const { s, db, sync, entries } = service(); const at = Date.now() - 3 * DAY;
  s.games = [s.game(1026, 'Both', { 19: 60, 24: 30 }, at), s.game(2000, 'Second only', { 19: 0, 24: 45 }, at), s.game(3000, 'Never', { 19: 0 }, at), s.game(null, 'Unmatched', { 19: 20 }, at)];
  await sync();
  assert.deepEqual(entries(), [['IGDB-1026', 90], ['IGDB-2000', 45]]);
  assert.equal(db.prepare("SELECT last_played_at t FROM entries WHERE ext_id = 'IGDB-1026'").get().t, Math.floor(at / 1000) * 1000, 'read as UTC');
});

test('new play is what the total grew by, and a removed game keeps its hours', async () => {
  const { s, sync, ago, entries, plays } = service(); s.games = [s.game(1, 'Chrono', { 19: 600 }, Date.now() - 9 * DAY)]; await sync(); ago(5 * HOUR);
  s.games = [s.game(1, 'Chrono', { 19: 645 }, Date.now() - 2 * HOUR)]; await sync();
  assert.deepEqual(entries(), [['IGDB-1', 645]]); assert.deepEqual(plays().map((p) => p.m), [45]); assert.ok(plays()[0].e <= Date.now());
  s.games = []; await sync(); assert.deepEqual(entries(), [['IGDB-1', 645]]);
});

test('more than one page of played games all arrive', async () => {
  const { s, sync, entries } = service(); s.games = Array.from({ length: 501 }, (_, i) => s.game(i + 1, `Game ${i + 1}`, { 19: 10 }, Date.now() - DAY));
  await sync(); assert.equal(entries().length, 501);
});

test('a refused sign-in is asked once, and every odd answer says what is wrong and changes nothing', async () => {
  const { s, db, id, sync, entries, error } = service(); s.games = [s.game(1, 'Chrono', { 19: 600 }, Date.now() - DAY)]; await sync();
  const bad = async (over, says) => { s.over = over; await sync(); assert.match(error(), says); assert.deepEqual(entries(), [['IGDB-1', 600]]); };
  await bad({ '/v1.0/Account/Login': () => Response.json({ requiresTwoFactor: true, rememberMe: false }) }, /two-step sign-in/);
  await bad({ '/v1.0/Account/Login': () => new Response('<html>hi</html>') }, /not as Gaseous does/);
  await bad({ '/v1.0/Account/Login': () => new Response('', { status: 404 }) }, /sign-in was not found/);
  await bad({ '/v1.0/Account/Login': () => new Response(null, { status: 302, headers: { location: 'https://x' } }) }, /another address/);
  await bad({ '/v1.0/Account/Login': () => new Response('', { status: 429 }) }, /refusing more sign-ins/);
  await bad({ '/v1.1/Filter/Platforms': () => new Response('', { status: 404 }) }, /version 2 or later/);
  await bad({ '/v1.1/Games': () => Response.json({ games: null }) }, /incomplete list/);
  await bad({ '/v1.1/Statistics/Games/10': () => Response.json({}, { status: 500 }) }, /./);
  db.prepare('UPDATE accounts SET config = ? WHERE id = ?').run(JSON.stringify({ url: 'gas.test:5198', username: 'me', password: 'old' }), id);
  s.signIns = 0; await bad({}, /turned down the username or password/); assert.equal(s.signIns, 1, 'wrong tries lock the user out');
});

test('another user of the server is kept apart', async () => {
  const { s, sync, entries } = service(); s.games = [s.game(1, 'Chrono', { 19: 600 }, Date.now() - DAY)]; await sync();
  s.user = 'u-2'; s.games = [s.game(1, 'Chrono', { 19: 10 }, Date.now() - DAY)]; await sync();
  assert.deepEqual(entries(), [['1-IGDB-1', 10], ['IGDB-1', 600]]);
  assert.equal(gaseous.checkConfig({ url: 'http://me:pw@gas.test' }).field, 'url');
});

test('one game the server cannot total keeps its hours, and the others go on', async () => {
  const { s, db, id, sync, ago, entries, plays, error } = service();
  s.games = [s.game(1, 'Chrono', { 19: 600 }, Date.now() - 9 * DAY), s.game(2, 'Zelda', { 19: 100 }, Date.now() - 8 * DAY)];
  await sync(); ago(5 * HOUR);
  s.games[0].plays = { 19: 630 }; s.games[0].at = Date.now() - 2 * HOUR; s.games[1].plays = { 19: 120 }; s.games[1].at = Date.now() - 2 * HOUR;
  for (const status of [500, 404]) {
    s.over = { '/v1.1/Statistics/Games/20': () => Response.json({}, { status }) }; await sync();
    assert.deepEqual(entries(), [['IGDB-1', 630], ['IGDB-2', 100]]); assert.match(error(), /1 of 2 games/);
  }
  s.over = {}; await sync();
  assert.deepEqual(entries(), [['IGDB-1', 630], ['IGDB-2', 120]]); assert.equal(error(), null);
  assert.deepEqual(plays().map((p) => p.m).sort(), [20, 30]);
  assert.deepEqual(JSON.parse(db.prepare('SELECT state FROM accounts WHERE id = ?').get(id).state).unread, {});
});

test('a game the first sync could not total comes in later as history, not as play of today', async () => {
  const { s, sync, ago, entries, plays } = service();
  s.games = [s.game(1, 'Chrono', { 19: 600 }, Date.now() - 9 * DAY), s.game(2, 'Zelda', { 19: 900 }, Date.now() - 1 * HOUR)];
  s.over = { '/v1.1/Statistics/Games/20': () => Response.json({}, { status: 500 }) }; await sync();
  assert.deepEqual(entries(), [['IGDB-1', 600]]); ago(5 * HOUR);
  await sync(); ago(3 * HOUR); s.over = {}; await sync();
  assert.deepEqual(entries(), [['IGDB-1', 600], ['IGDB-2', 900]]); assert.deepEqual(plays(), []);
});
