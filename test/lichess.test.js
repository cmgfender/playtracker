// Lichess as a synced account: one total for all of chess, compared from one sync to the next.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { copyConsoles } from '../src/services/legends/consoles.js';
import { httpJson } from '../src/providers/http.js';
import { lichess } from '../src/providers/lichess.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

/** lichess.org as its API description has it. */
function site() {
  const s = { asked: [], user: { id: 'player', username: 'Player', createdAt: Date.UTC(2020, 0, 1), playTime: { total: 36_059, tv: 0 } }, last: null, status: { id: 'player', name: 'Player' }, fail: null };
  s.fetch = async (url, opts) => {
    const u = new URL(url);
    assert.equal(u.origin, 'https://lichess.org');
    assert.equal(opts.headers['User-Agent'], 'Vestigo');
    s.asked.push(u.pathname);
    const f = s.fail?.(u.pathname); if (f) return new Response('{"error":"no"}', { status: f });
    const json = (b, end = '') => new Response(JSON.stringify(b) + end, { status: 200 });
    if (u.pathname.toLowerCase() === '/api/user/player') return json(s.user);
    if (u.pathname === '/api/games/user/player') { assert.equal(u.searchParams.get('max'), '1'); return s.last ? json({ id: 'g', lastMoveAt: s.last }, '\n') : new Response(''); }
    if (u.pathname === '/api/users/status') return json([s.status]);
    return new Response('{"error":"Not found"}', { status: 404 });
  };
  return s;
}
async function on(s, fn) { const prev = globalThis.fetch; globalThis.fetch = s.fetch; try { return await fn(); } finally { globalThis.fetch = prev; } }

function service(username = 'Player') {
  const db = openDb(':memory:');
  const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('lichess', 'Lichess', ?, ?, '{}')").run(Date.now() - 2 * DAY, JSON.stringify({ username })).lastInsertRowid);
  return { db, svc, id, entry: () => db.prepare('SELECT * FROM entries WHERE account_id = ?').get(id), plays: () => db.prepare("SELECT * FROM sessions WHERE kind = 'play' ORDER BY id").all() };
}

test('the first sync is history, later play is a session', async () => {
  const s = site(); s.last = Date.now() - 40 * DAY;
  const { db, svc, id, entry, plays } = service();
  await on(s, async () => {
    await svc.sync(id);
    assert.equal(entry().title, 'Lichess');
    assert.equal(entry().playtime_min, 600);
    assert.equal(entry().baseline_min, 600);
    assert.equal(entry().last_played_at, s.last);
    assert.equal(plays().length, 0);

    s.asked.length = 0;
    await svc.sync(id);
    assert.deepEqual(s.asked, ['/api/user/Player'], 'nothing played: one request');

    db.prepare('UPDATE entries SET last_synced_at = ?').run(Date.now() - 5 * HOUR);
    db.prepare('UPDATE accounts SET last_sync_at = ?').run(Date.now() - 5 * HOUR);
    s.user.playTime.total += 45 * 60; s.last = Date.now() - HOUR;
    await svc.sync(id);
    assert.equal(entry().playtime_min, 645);
    assert.equal(plays().length, 1);
    assert.equal(plays()[0].minutes, 45);
    assert.equal(plays()[0].ended_at, s.last);
  });
});

test('an answer without the time, or a failed one, changes nothing', async () => {
  const s = site(); s.last = Date.now() - DAY;
  const { svc, id, entry, plays } = service();
  await on(s, async () => {
    await svc.sync(id);
    const total = s.user.playTime;
    delete s.user.playTime;
    await svc.sync(id).catch(() => {});
    assert.equal(entry().playtime_min, 600);
    assert.match(svc.account(id).last_error, /did not say how long/);
    s.user.playTime = { ...total, total: total.total + 1800 }; s.fail = (p) => (p.startsWith('/api/games') ? 404 : 0);
    await svc.sync(id);
    assert.equal(entry().playtime_min, 630, 'the total counts without the last game');
    assert.equal(plays().length, 1);
  });
});

test('a player who has not played yet has no game', async () => {
  const s = site(); s.user.playTime = { total: 0, tv: 0 };
  const { svc, id, entry } = service();
  await on(s, async () => { await svc.sync(id); assert.equal(entry(), undefined); assert.equal(svc.account(id).last_status, 'ok'); });
});

test('live play', async () => {
  const s = site(); s.last = Date.now() - DAY;
  const { svc, id } = service();
  await on(s, async () => {
    await svc.sync(id);
    const ctx = svc.ctxFor(svc.account(id), {});
    assert.deepEqual((await lichess.presence(svc.account(id), ctx)).playing, []);
    s.status = { id: 'player', name: 'Player', online: true, playing: true };
    assert.deepEqual((await lichess.presence(svc.account(id), ctx)).playing, [{ extId: 'lichess', title: 'Lichess' }]);
  });
});

test('names', async () => {
  assert.equal(lichess.cleanConfig({ username: 'https://lichess.org/@/Player/all' }).username, 'Player');
  assert.equal(lichess.cleanConfig({ username: ' @Player ' }).username, 'Player');
  assert.equal(lichess.checkConfig({ username: 'Player' }), null);
  assert.equal(lichess.checkConfig({ username: '../user' }).field, 'username');
  assert.deepEqual(copyConsoles('lichess', {}).keys ?? [], []);
  const s = site();
  const read = (username) => lichess.fetchLibrary({ config: { username }, state: {} }, { http: (u, o, h) => httpJson(u, o, { ...h, retries: 0 }), getEntry: () => null });
  await on(s, async () => {
    await assert.rejects(read('nobody'), (e) => e.field === 'username' && /no player called/.test(e.message));
    s.user.disabled = true;
    await assert.rejects(read('player'), /closed/);
  });
});
