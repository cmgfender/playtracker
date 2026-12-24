// Tachi (Kamaitachi, Bokutachi) as a synced account: the sessions it makes of rhythm game scores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { httpJson } from '../src/providers/http.js';
import { tachi } from '../src/providers/tachi.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const NOW = Date.UTC(2026, 10, 20, 12);

function site(origin = 'https://kamai.tachi.ac') {
  const s = { list: [], body: undefined, n: 0 };
  s.play = (game, start, minutes, more = {}) => s.list.push({ sessionID: `Q${++s.n}`, name: 'A session', desc: null, highlight: false, game, timeStarted: start, timeEnded: start + minutes * MIN, ...more });
  s.fetch = async (url) => {
    const u = new URL(url); assert.equal(u.origin, origin);
    const body = u.pathname === '/api/v1/users/player' ? { id: 12, username: 'player' } : u.pathname === '/api/v1/users/player/sessions/calendar' ? (s.body === undefined ? s.list : s.body) : null;
    return body === null ? Response.json({ success: false, description: 'no' }, { status: s.body === null ? 200 : 404 }) : Response.json({ success: true, description: 'ok', body });
  };
  return s;
}
async function on(s, fn) { const prev = globalThis.fetch; globalThis.fetch = s.fetch; try { return await fn(); } finally { globalThis.fetch = prev; } }

test('each session once, after it can no longer grow, and one game for all its ways to play', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = site(); const db = openDb(':memory:'); const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('tachi', 'Tachi', ?, ?, '{}')").run(NOW - 2 * DAY, JSON.stringify({ site: 'Kamaitachi', username: 'player' })).lastInsertRowid);
  const totals = () => Object.fromEntries(db.prepare('SELECT title, playtime_min m FROM entries WHERE account_id = ?').all(id).map((e) => [e.title, e.m]));
  s.play('iidx-sp', NOW - 9 * DAY, 90); s.play('iidx-dp', NOW - 8 * DAY, 30); s.play('sdvx', NOW - 7 * DAY, 45); s.play('jubeat', NOW - 6 * DAY, 0); s.play('newgame', NOW - 5 * DAY, 20); s.play('sdvx', NOW - 2 * HOUR, 60); s.play('sdvx', null, 5, { timeEnded: null });
  await on(s, async () => {
    await svc.sync(id); assert.deepEqual(totals(), { 'beatmania IIDX': 120, 'SOUND VOLTEX': 45, newgame: 20 });
    s.list[5].timeEnded += 30 * MIN; t.mock.timers.tick(4 * HOUR); await svc.sync(id); await svc.sync(id);
    assert.equal(totals()['SOUND VOLTEX'], 135); assert.equal(db.prepare("SELECT COUNT(*) n FROM sessions WHERE kind = 'play' AND confidence = 'exact'").get().n, 5);
    s.body = 'x'; await svc.sync(id).catch(() => {}); assert.match(svc.account(id).last_error, /no list of sessions/); assert.equal(totals()['SOUND VOLTEX'], 135);
  });
});

test('links, names, and answers that say nothing', async () => {
  assert.deepEqual(tachi.cleanConfig({ site: 'Kamaitachi', username: 'https://boku.tachi.ac/u/player/games/bms' }), { site: 'Bokutachi', username: 'player' });
  assert.equal(tachi.checkConfig({ site: 'Other', username: 'player' }).field, 'site'); assert.equal(tachi.checkConfig({ site: 'Bokutachi', username: 'a b' }).field, 'username'); assert.equal(tachi.checkConfig({ site: 'Bokutachi', username: 'player' }), null);
  const s = site('https://boku.tachi.ac'); const read = (username) => tachi.fetchLibrary({ config: { site: 'Bokutachi', username }, state: {} }, { http: (u, o, h) => httpJson(u, o, { ...h, retries: 0 }), getEntry: () => null });
  await on(s, async () => { assert.deepEqual((await read('player')).items, []); await assert.rejects(read('nobody'), /no player called/); s.body = null; await assert.rejects(read('player'), /does not know/); });
});
