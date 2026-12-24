// Online-Go.com as a synced account: its public games, oldest first, as sittings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { httpJson } from '../src/providers/http.js';
import { onlinego, liveGame } from '../src/providers/onlinego.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const NOW = Date.UTC(2026, 10, 20, 12);

/** A stand-in that pages and orders as the site does (checked against a real answer, Dec 23 2026). */
function site() {
  const s = { asked: [], games: [], fail: null, id: 7, order: 1 };
  s.play = (start, minutes, speed = 'live', more = {}) => s.games.push({ id: s.games.length + 1, source: 'play', started: new Date(start).toISOString(), ended: new Date(start + minutes * MIN).toISOString(), time_per_move: speed === 'live' ? 20 : 86400, time_control: 'byoyomi', time_control_parameters: JSON.stringify({ speed }), annulled: false, ...more });
  s.fetch = async (url) => {
    const u = new URL(url); assert.equal(u.origin, 'https://online-go.com');
    const q = Object.fromEntries(u.searchParams);
    if (u.pathname === '/api/v1/players/') { return Response.json({ count: 1, next: null, results: q.username.toLowerCase() === 'player' ? [{ id: s.id, username: 'Player' }] : [] }); }
    assert.equal(u.pathname, `/api/v1/players/${s.id}/games/`); assert.equal(q.ordering, 'ended'); assert.equal(q.ended__isnull, 'false');
    s.asked.push(+q.page);
    const f = s.fail?.(+q.page); if (f) return new Response('{"detail":"no"}', { status: f });
    const list = [...s.games].sort((a, b) => s.order * a.ended.localeCompare(b.ended));
    const n = +q.page_size; const at = (q.page - 1) * n;
    if (at && at >= list.length) return new Response('{"detail":"Invalid page."}', { status: 404 });
    return Response.json({ count: list.length, next: at + n < list.length ? 'more' : null, results: list.slice(at, at + n) });
  };
  return s;
}
async function on(s, fn) { const prev = globalThis.fetch; globalThis.fetch = s.fetch; try { return await fn(); } finally { globalThis.fetch = prev; } }
function service() {
  const db = openDb(':memory:'); const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('onlinego', 'Online-Go', ?, ?, '{}')").run(Date.now() - 2 * DAY, JSON.stringify({ username: 'Player' })).lastInsertRowid);
  return { db, svc, id, entry: () => db.prepare('SELECT * FROM entries WHERE account_id = ?').get(id), plays: () => db.prepare("SELECT started_at s, minutes m, confidence c FROM sessions WHERE kind = 'play' ORDER BY started_at").all().map((r) => ({ ...r })) };
}
const reader = (s) => (state, more = {}) => onlinego.fetchLibrary({ id: 1, config: { username: 'Player' }, state }, { http: (u, o, h) => httpJson(u, o, { ...h, retries: 0 }), getEntry: () => null, onDevice: () => true, ...more });

test('live games become sittings at their real times, once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = site(); const { svc, id, entry, plays } = service();
  const old = Date.UTC(2024, 1, 3, 20); const last = NOW - 3 * HOUR;
  s.play(old, 30); s.play(old + 33 * MIN, 20); s.play(old - 9 * DAY, 12 * 1440, 'correspondence'); s.play(old + DAY, 20, 'live', { source: 'sgf' }); s.play(last, 25);
  await on(s, async () => {
    await svc.sync(id);
    assert.equal(entry().title, 'Online-Go');
    assert.deepEqual(plays(), [{ s: old, m: 50, c: 'exact' }, { s: last, m: 25, c: 'exact' }]);
    t.mock.timers.tick(HOUR); await svc.sync(id);
    assert.equal(plays().length, 2); assert.equal(entry().playtime_min, 75);
    s.play(last + 2 * HOUR, 15); t.mock.timers.tick(HOUR); await svc.sync(id);
    assert.equal(entry().playtime_min, 90); assert.equal(entry().last_played_at, last + 135 * MIN);
  });
});

test('a long history is read a part at a time, and a failure or a shorter list loses nothing', async () => {
  const s = site(); const read = reader(s);
  for (let i = 0; i < 720; i++) s.play(Date.UTC(2020, 0, 1) + i * DAY, 30);
  await on(s, async () => {
    const a = await read({});
    assert.deepEqual([a.items[0].sessions.length, a.complete, a.state.page], [500, false, 11]); assert.match(a.warning, /follow in the next syncs/);
    s.fail = (p) => (p === 13 ? 500 : 0);
    const b = await read(a.state);
    assert.deepEqual([b.items[0].sessions.length, b.complete, b.state.page], [100, false, 13]);
    s.fail = null; const c = await read(b.state);
    assert.deepEqual([c.items[0].sessions.length, c.complete, c.warning], [120, true, null]);
    assert.equal((await read(c.state)).items.length, 0);
    s.games.splice(0, 400); s.play(Date.UTC(2023, 0, 1), 30); // (taken off the list there: the page reached is gone)
    assert.equal((await read(c.state)).items[0].sessions.length, 1);
    s.id = 8; assert.equal((await read(c.state)).items[0].sessions.length, 321, 'another player under that name starts over');
    s.order = -1; await assert.rejects(read({}), /does not know/);
  });
});

test('names, links and games whose times make no sense', async () => {
  const clean = (username) => onlinego.cleanConfig({ username }).username;
  assert.equal(clean('https://online-go.com/player/123/Some%20One?x=1'), 'Some One'); assert.equal(clean('https://online-go.com/u/Abc'), 'Abc'); assert.equal(clean(' @Abc '), 'Abc');
  for (const bad of ['', 'a/b', '?']) assert.equal(onlinego.checkConfig({ username: bad }).field, 'username');
  assert.equal(onlinego.checkConfig({ username: 'Some One' }), null);
  const g = { source: 'play', started: '2026-01-01T00:00:00Z', ended: '2026-01-01T00:30:00Z', time_per_move: 30, time_control_parameters: null };
  assert.equal(liveGame(g).end - liveGame(g).start, 30 * MIN);
  for (const bad of [null, { ...g, ended: null }, { ...g, ended: '2025-01-01T00:00:00Z' }, { ...g, ended: '2026-01-02T00:30:00Z' }, { ...g, time_per_move: 0 }, { ...g, time_control_parameters: '{"speed":"correspondence"}' }]) assert.equal(liveGame(bad), null);
  assert.ok(liveGame({ ...g, time_control_parameters: '{broken' }));
  const s = site(); await on(s, () => assert.rejects(onlinego.fetchLibrary({ config: { username: 'Nobody' } }, { http: httpJson, getEntry: () => null }), (e) => e.field === 'username' && /no player called “Nobody”/.test(e.message)));
});
