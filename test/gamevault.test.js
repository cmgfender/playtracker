// GameVault as a synced account, against a stand-in for a server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';
import { gamevault } from '../src/providers/gamevault.js';
import { httpJson } from '../src/providers/http.js';
import { copyConsoles } from '../src/services/legends/consoles.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

function server({ user = 'plåyer', password = 'pä:ss' } = {}) {
  const s = { asked: [], rows: [], born: '2024-01-01T00:00:00.000Z', open: 0, fail: null };
  const reply = (body, status = 200) => new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  s.fetch = async (url, opts) => {
    const u = new URL(url); const path = u.pathname;
    s.asked.push(path);
    assert.equal(u.host, 'vault.test:8080');
    if (s.fail?.(path)) return reply({ message: 'no' }, s.fail(path));
    if (path === '/api/auth/basic/login') {
      if (opts.headers.Authorization !== `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`) return reply({ message: 'no' }, 401);
      s.open++; return reply({ access_token: 'A', refresh_token: 'R' });
    }
    if (path === '/api/auth/revoke') { assert.deepEqual(JSON.parse(opts.body), { refresh_token: 'R' }); s.open--; return reply(undefined, 201); }
    assert.equal(opts.headers.Authorization, 'Bearer A');
    if (path === '/api/users/me') return reply({ id: 3, username: user, created_at: s.born });
    if (path === '/api/progresses') {
      assert.equal(u.searchParams.get('filter.user.id'), '$eq:3');
      const l = Number(u.searchParams.get('limit')); const p = Number(u.searchParams.get('page'));
      return reply({ data: s.rows.slice((p - 1) * l, p * l), meta: {} });
    }
    return reply({}, 404);
  };
  s.game = (id, title, minutes, last, extra = {}) => ({ id: id * 10, minutes_played: minutes, state: 'PLAYING', last_played_at: last && new Date(last).toISOString(), user: { id: 3 }, game: { id, title, ...extra } });
  return s;
}
async function withServer(s, fn) {
  const prev = globalThis.fetch; globalThis.fetch = s.fetch;
  try { return await fn(); } finally { globalThis.fetch = prev; }
}

test('totals become history first, then sessions; every sign-in is ended', async () => {
  const s = server(); const now = Date.now();
  s.rows = [
    s.game(1, 'example quest', 600, now - 20 * DAY, { metadata: { title: 'Example Quest', cover: { source_url: 'https://images.example/q.jpg' } } }),
    s.game(2, 'Example Racer', 0, null), { id: 5, minutes_played: 50, user: { id: 3 }, game: null },
    ...Array.from({ length: 600 }, (_, i) => s.game(100 + i, `Example ${i}`, 10, now - 100 * DAY)),
  ];
  const db = openDb(':memory:');
  const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('gamevault', 'Vault', ?, ?, '{}')").run(now, JSON.stringify({ url: 'vault.test:8080', username: 'plåyer', password: 'pä:ss' })).lastInsertRowid);
  const entry = (x) => db.prepare('SELECT * FROM entries WHERE account_id = ? AND ext_id = ?').get(id, String(x));
  await withServer(s, async () => {
    await svc.sync(id);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM entries').get().n, 601, 'both pages, without the unplayed game');
    assert.equal(entry(1).title, 'Example Quest');
    assert.equal(entry(1).cover_url, 'https://images.example/q.jpg');
    assert.equal(entry(1).playtime_min, 600);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sessions WHERE kind = 'play'").get().n, 0);
    db.prepare('UPDATE entries SET last_synced_at = ? WHERE account_id = ?').run(now - 5 * HOUR, id);
    db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now - 5 * HOUR, id);
    s.rows[0] = s.game(1, 'example quest', 690, now - HOUR); s.rows.splice(5, 10);
    await svc.sync(id);
    const play = db.prepare("SELECT * FROM sessions WHERE kind = 'play'").all();
    assert.deepEqual(play.map((p) => [p.minutes, Math.round((now - p.ended_at) / MIN)]), [[90, 60]]);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM entries WHERE missing_since IS NOT NULL').get().n, 0, 'a game removed from the server keeps its play');
    // an answer without a readable date is no new server
    const born = s.born;
    for (const b of [null, born]) { s.born = b; await svc.sync(id); }
    assert.equal(db.prepare('SELECT COUNT(*) n FROM entries').get().n, 601);
    // set up again: game 1 is another game
    s.born = '2026-06-01T00:00:00.000Z'; s.rows = [s.game(1, 'Example Puzzle', 30, now - HOUR)];
    await svc.sync(id);
    assert.equal(entry(1).playtime_min, 690);
    assert.equal(entry('1-1').title, 'Example Puzzle');
    assert.equal(s.open, 0, 'no session is left behind');
  });
});

test('what is wrong is said plainly, and a failed read signs out too', async () => {
  const s = server();
  const read = (password = 'pä:ss') => gamevault.fetchLibrary({ config: { url: 'vault.test:8080', username: 'plåyer', password }, state: {} }, { http: (u, o, h) => httpJson(u, o, { ...h, retries: 0 }), getEntry: () => null });
  await withServer(s, async () => {
    await assert.rejects(read('x'), (e) => e.auth && e.field === 'password');
    s.fail = (p) => (p === '/api/auth/basic/login' ? 406 : 0);
    await assert.rejects(read(), /not activated/);
    s.fail = (p) => (p === '/api/progresses' ? 400 : 0);
    await assert.rejects(read());
    assert.equal(s.open, 0);
    s.fail = () => 302;
    await assert.rejects(read(), (e) => e.field === 'url' && /another address/.test(e.message));
  });
  assert.equal(copyConsoles('gamevault', {}).place, 'gamevault');
});
