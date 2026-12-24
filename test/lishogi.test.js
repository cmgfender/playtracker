// Lishogi as a synced account: the same software as Lichess, on its own address and as its own game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { lishogi } from '../src/providers/lishogi.js';

const HOUR = 3_600_000; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

function site() {
  const s = { asked: [], user: { id: 'player', username: 'Player', createdAt: Date.UTC(2021, 0, 1), playTime: { total: 36_059, tv: 0 } }, last: Date.now() - DAY, playing: false };
  s.fetch = async (url, opts) => {
    const u = new URL(url); assert.equal(u.origin, 'https://lishogi.org'); assert.equal(opts.headers['User-Agent'], 'Vestigo'); s.asked.push(u.pathname);
    if (u.pathname.toLowerCase() === '/api/user/player') return Response.json(s.user);
    if (u.pathname === '/api/games/user/player') return new Response(`${JSON.stringify({ id: 'g', lastMoveAt: s.last })}\n`);
    if (u.pathname === '/api/users/status') return Response.json([{ id: 'player', name: 'Player', online: true, playing: s.playing }]);
    return new Response('{"error":"Not found"}', { status: 404 });
  };
  return s;
}
async function on(s, fn) { const prev = globalThis.fetch; globalThis.fetch = s.fetch; try { return await fn(); } finally { globalThis.fetch = prev; } }

test('one total for all of shogi, later play as a session, and live play', async () => {
  const s = site(); const db = openDb(':memory:'); const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('lishogi', 'Lishogi', ?, ?, '{}')").run(Date.now() - 2 * DAY, JSON.stringify({ username: 'Player' })).lastInsertRowid);
  const entry = () => db.prepare('SELECT * FROM entries WHERE account_id = ?').get(id);
  await on(s, async () => {
    await svc.sync(id); assert.equal(entry().title, 'Lishogi'); assert.equal(entry().playtime_min, 600); assert.equal(entry().baseline_min, 600);
    db.prepare('UPDATE entries SET last_synced_at = ?').run(Date.now() - 5 * HOUR); db.prepare('UPDATE accounts SET last_sync_at = ?').run(Date.now() - 5 * HOUR);
    s.user.playTime.total += 1800; s.last = Date.now() - HOUR; await svc.sync(id);
    assert.equal(entry().playtime_min, 630); assert.equal(db.prepare("SELECT ended_at e FROM sessions WHERE kind = 'play'").get().e, s.last);
    s.playing = true; const live = await lishogi.presence(svc.account(id), { http: async (u, o) => (await s.fetch(u, o)).json() });
    assert.deepEqual(live.playing, [{ extId: 'lishogi', title: 'Lishogi' }]);
    s.user = { id: 'player', username: 'Player', closed: true }; await svc.sync(id).catch(() => {}); assert.match(svc.account(id).last_error, /Lishogi account “Player” is closed/); assert.equal(entry().playtime_min, 630);
  });
});

test('names and links', () => {
  for (const [typed, want] of [['https://lishogi.org/@/Player/all', 'Player'], ['@Player', 'Player'], ['Player', 'Player']]) assert.equal(lishogi.cleanConfig({ username: typed }).username, want);
  assert.equal(lishogi.checkConfig({ username: 'https://lichess.org/@/Player' }).field, 'username'); assert.equal(lishogi.checkConfig({ username: 'Player' }), null);
});
