// Drop as a synced account, against a stand-in written from its server's source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { drop } from '../src/providers/drop.js';

const HOUR = 3_600_000; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

function service() {
  const s = { me: { id: 'u-1', username: 'me', displayName: 'Me' }, games: [], over: {} };
  s.game = (id, mName, seconds, at) => ({ gameId: id, game: { id, mName, playtime: seconds == null ? [] : [{ gameId: id, userId: 'u-1', seconds, updatedAt: new Date(at).toISOString() }] } });
  const fetch = async (url, o) => {
    const u = new URL(url); assert.equal(u.origin, 'http://drop.test:3000'); assert.equal(o.redirect, 'manual');
    const path = u.pathname.replace('/api/v1', '');
    if (s.over[path]) return s.over[path]();
    if (o.headers.Authorization !== 'Bearer T') return path === '/user' ? new Response(null, { status: 204 }) : Response.json({}, { status: 403 });
    if (path === '/user') return Response.json(s.me);
    if (path === '/collection/default') return Response.json({ id: 'c', isDefault: true, entries: s.games });
    return Response.json({}, { status: 404 });
  };
  const db = openDb(':memory:'); const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('drop', 'D', ?, ?, '{}')").run(Date.now() - 2 * DAY, JSON.stringify({ url: 'drop.test:3000', token: ' Bearer T ' })).lastInsertRowid);
  return {
    s, db, id, error: () => svc.account(id).last_error,
    sync: async () => { const prev = globalThis.fetch; globalThis.fetch = fetch; try { await svc.sync(id); } catch { /* (read from last_error) */ } finally { globalThis.fetch = prev; } },
    entries: () => db.prepare('SELECT ext_id x, playtime_min m FROM entries ORDER BY id').all().map((r) => [r.x, r.m]),
    plays: () => db.prepare("SELECT minutes m, ended_at e FROM sessions WHERE kind = 'play'").all().map((r) => ({ ...r })),
  };
}

test('totals are history first, then play that ends when Drop last counted', async () => {
  const { s, db, sync, entries, plays } = service(); const now = Date.now();
  s.games = [s.game('a', 'Hades', 36_000, now - 9 * DAY), s.game('b', 'Never played', null), s.game('c', 'A moment', 20, now), { gameId: 'x', game: null }];
  await sync(); assert.deepEqual(entries(), [['a', 600]]);
  db.prepare('UPDATE entries SET last_synced_at = ?').run(now - 5 * HOUR); db.prepare('UPDATE accounts SET last_sync_at = ?').run(now - 5 * HOUR);
  s.games[0] = s.game('a', 'Hades', 36_000 + 45 * 60, now - HOUR); await sync();
  assert.deepEqual(entries(), [['a', 645]]); assert.deepEqual(plays(), [{ m: 45, e: now - HOUR }]);
  s.games = []; await sync(); assert.deepEqual(entries(), [['a', 645]], 'taken out of the library, kept here');
});

test('a bad token, an old server and odd answers say what is wrong and change nothing', async () => {
  const { s, db, id, sync, entries, error } = service(); s.games = [s.game('a', 'Hades', 36_000, Date.now() - DAY)]; await sync();
  const bad = async (over, says) => { s.over = over; await sync(); assert.match(error(), says); assert.deepEqual(entries(), [['a', 600]]); };
  await bad({ '/collection/default': () => Response.json({}, { status: 403 }) }, /turned down the token/);
  await bad({ '/collection/default': () => Response.json({ entries: [{ game: { id: 'a', mName: 'Hades' } }] }) }, /Update Drop/);
  await bad({ '/collection/default': () => Response.json({ entries: null }) }, /no library/);
  await bad({ '/user': () => new Response('<html>hi</html>') }, /not as Drop does/);
  await bad({ '/user': () => new Response(null, { status: 302, headers: { location: 'https://x' } }) }, /another address/);
  db.prepare('UPDATE accounts SET config = ? WHERE id = ?').run(JSON.stringify({ url: 'drop.test:3000', token: 'old' }), id);
  await bad({}, /turned down the token/);
});

test('another person on the server is kept apart', async () => {
  const { s, sync, entries } = service(); s.games = [s.game('a', 'Hades', 36_000, Date.now() - DAY)]; await sync();
  s.me = { id: 'u-2', username: 'other' }; s.games = [s.game('a', 'Hades', 600, Date.now() - DAY)]; await sync();
  assert.deepEqual(entries(), [['a', 600], ['1-a', 10]]);
  assert.equal(drop.checkConfig({ url: 'http://me:pw@drop.test' }).field, 'url');
});
