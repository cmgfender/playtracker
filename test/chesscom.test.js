// Chess.com as a synced account: its public games, each with a start and an end, as sittings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { httpJson } from '../src/providers/http.js';
import { chesscom, liveGame } from '../src/providers/chesscom.js';
import { sittings } from '../src/services/sync/exact.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const NOW = Date.UTC(2026, 10, 20, 12);
const pad = (n) => String(n).padStart(2, '0');

function site() {
  const s = { asked: [], games: [], fail: null, id: 7 };
  s.play = (start, minutes, time_class = 'blitz') => {
    const d = new Date(start); const end = start + minutes * MIN;
    s.games.push({ url: 'x', time_class, end_time: end / 1000, pgn: `[Event "Live Chess"]\n[UTCDate "${d.getUTCFullYear()}.${pad(d.getUTCMonth() + 1)}.${pad(d.getUTCDate())}"]\n[UTCTime "${d.toISOString().slice(11, 19)}"]\n\n1. e4 e5` });
  };
  const month = (g) => new Date(g.end_time * 1000).toISOString().slice(0, 7).replace('-', '/');
  s.fetch = async (url) => {
    const u = new URL(url); assert.equal(u.origin, 'https://api.chess.com');
    const path = u.pathname.replace('/pub/player/player', ''); s.asked.push(path);
    const f = s.fail?.(path); if (f) return new Response('{"message":"no"}', { status: f });
    if (path === '') return Response.json({ player_id: s.id, username: 'player', url: 'https://www.chess.com/member/Player' });
    if (path === '/games/archives') return Response.json({ archives: [...new Set(s.games.map(month))].sort().map((m) => `https://api.chess.com/pub/player/player/games/${m}`) });
    if (path.startsWith('/games/')) return Response.json({ games: s.games.filter((g) => month(g) === path.slice(7)) });
    return new Response('{"message":"not found"}', { status: 404 });
  };
  return s;
}
async function on(s, fn) { const prev = globalThis.fetch; globalThis.fetch = s.fetch; try { return await fn(); } finally { globalThis.fetch = prev; } }
function service() {
  const db = openDb(':memory:'); const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('chesscom', 'Chess.com', ?, ?, '{}')").run(Date.now() - 2 * DAY, JSON.stringify({ username: 'Player' })).lastInsertRowid);
  return { db, svc, id, entry: () => db.prepare('SELECT * FROM entries WHERE account_id = ?').get(id), plays: () => db.prepare("SELECT started_at s, ended_at e, minutes m, confidence c FROM sessions WHERE kind = 'play' ORDER BY started_at").all().map((r) => ({ ...r })) };
}

test('games become sittings at their real times, once, and a sitting that goes on is only added to', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = site(); const { svc, id, entry, plays } = service();
  const old = Date.UTC(2024, 1, 3, 20); const last = NOW - 3 * HOUR;
  s.play(old, 10); s.play(old + 12 * MIN, 8); s.play(old + 2 * HOUR, 5); s.play(old - 3 * DAY, 3 * 1440, 'daily');
  s.play(last, 10);
  await on(s, async () => {
    await svc.sync(id);
    assert.equal(entry().title, 'Chess.com');
    assert.deepEqual(plays(), [{ s: old, e: old + 20 * MIN, m: 18, c: 'exact' }, { s: old + 2 * HOUR, e: old + 125 * MIN, m: 5, c: 'exact' }, { s: last, e: last + 10 * MIN, m: 10, c: 'exact' }]);
    assert.equal(entry().playtime_min, 33); assert.equal(entry().first_played_at, old);
    s.asked.length = 0; t.mock.timers.tick(HOUR); await svc.sync(id);
    assert.deepEqual(s.asked, ['', '/games/archives', '/games/2026/11'], 'only the month in hand is read again');
    assert.equal(plays().length, 3);
    s.play(last + 11 * MIN, 9); t.mock.timers.tick(HOUR); await svc.sync(id);
    assert.equal(entry().playtime_min, 42); assert.equal(plays().length, 4);
    assert.equal(entry().last_played_at, last + 20 * MIN);
  });
});

test('years of games are read a part at a time, from the oldest, and a failure keeps its place', async () => {
  const s = site();
  for (let y = 2018; y < 2020; y++) for (let m = 0; m < 12; m++) s.play(Date.UTC(y, m, 5, 20), 30);
  const read = (state, more = {}) => chesscom.fetchLibrary({ id: 1, config: { username: 'Player' }, state }, { http: (u, o, h) => httpJson(u, o, { ...h, retries: 0 }), getEntry: () => null, onDevice: () => true, ...more });
  await on(s, async () => {
    const a = await read({});
    assert.equal(a.items[0].sessions.length, 12); assert.equal(a.complete, false); assert.match(a.warning, /^12 months of games still to read/);
    s.fail = (p) => (p === '/games/2019/03' ? 500 : 0);
    const b = await read(a.state);
    assert.deepEqual([b.items[0].sessions.length, b.complete], [2, false]);
    s.fail = null;
    const c = await read(b.state);
    assert.deepEqual([c.items[0].sessions.length, c.complete, c.warning], [10, true, null]);
    assert.equal((await read(c.state)).items.length, 0);
    s.id = 8; assert.equal((await read(c.state)).items[0].sessions.length, 12, 'another player under that name starts over');
    s.fail = () => 404; await assert.rejects(read({}), (e) => e.field === 'username' && /no player called “Player”/.test(e.message));
  });
});

test('years of daily games alone do not stop the live games after them from being read', async () => {
  const s = site();
  for (let y = 2018; y < 2020; y++) for (let m = 0; m < 12; m++) s.play(Date.UTC(y, m, 5, 20), 60, 'daily');
  s.play(Date.UTC(2020, 0, 5, 20), 30);
  const read = (state) => chesscom.fetchLibrary({ id: 1, config: { username: 'Player' }, state }, { http: (u, o, h) => httpJson(u, o, { ...h, retries: 0 }), getEntry: () => null, onDevice: () => true });
  await on(s, async () => {
    const a = await read({}); assert.deepEqual([a.items.length, a.complete], [0, false]);
    const b = await read(a.state); assert.match(b.warning, /^1 month of games still to read/);
    const c = await read(b.state); assert.deepEqual([c.items[0]?.sessions.length, c.complete], [1, true]);
    s.asked.length = 0; await read(c.state); assert.deepEqual(s.asked, ['', '/games/archives'], 'and nothing is read twice');
  });
});

test('names, and games whose times make no sense', () => {
  assert.equal(chesscom.cleanConfig({ username: 'https://www.chess.com/member/Some-One?x=1' }).username, 'Some-One');
  assert.equal(chesscom.checkConfig({ username: 'a b' }).field, 'username');
  const g = { time_class: 'rapid', end_time: Date.UTC(2026, 0, 1, 1) / 1000, pgn: '[UTCDate "2026.01.01"]\n[UTCTime "00:30:00"]' };
  assert.equal(liveGame(g).end - liveGame(g).start, 30 * MIN);
  for (const bad of [null, { ...g, pgn: '' }, { ...g, end_time: 0 }, { ...g, pgn: g.pgn.replace('00:30', '02:30') }, { ...g, pgn: g.pgn.replace('01.01', '01.00').replace('2026', '2025') }]) assert.equal(liveGame(bad), null);
  assert.deepEqual(sittings([{ start: 0, end: 10 }, { start: 5, end: 20 }]), [{ start: 0, end: 20, ms: 20 }]);
});
