// The private spreadsheet link: what it shows, and what it never opens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { parseCsv } from '../src/services/importer.js';

const lines = []; const keep = (...a) => lines.push(JSON.stringify(a)); const log = { info: keep, warn: keep, error: keep, debug: keep };
async function start(t) {
  const app = createApp({ dbFile: ':memory:', password: 'pw123456', log, scheduler: false }); await new Promise((r) => app.server.listen(0, '127.0.0.1', r)); t.after(() => app.close());
  const origin = `http://127.0.0.1:${app.server.address().port}`; const json = { 'content-type': 'application/json' };
  const cookie = (await fetch(`${origin}/api/v1/auth/login`, { method: 'POST', headers: json, body: '{"password":"pw123456"}' })).headers.get('set-cookie').split(';')[0];
  const call = (path, body, method = body ? 'POST' : 'GET') => fetch(origin + path, { method, headers: { ...json, cookie }, body: body && JSON.stringify(body) });
  return { db: app.app.db, origin, call, link: async (scope) => (await call('/api/v1/tokens', { scope })).json() };
}
function add(db, title, { status = 'playing', minutes = 90, hidden = 0, at = new Date(2026, 4, 20, 21).getTime(), ext = String(Math.random()), rating = null, note = null } = {}) {
  const g = Number(db.prepare('INSERT INTO games(title, norm_title, status, rating, notes, hidden, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, 1)').run(title, title.toLowerCase(), status, rating, note, hidden).lastInsertRowid);
  const e = Number(db.prepare("INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, last_played_at, first_seen_at) VALUES (?, 'steam', ?, ?, ?, ?, 1)").run(g, ext, title, minutes, at).lastInsertRowid);
  db.prepare("INSERT INTO sessions(entry_id, minutes, started_at, ended_at, kind, source, created_at) VALUES (?, ?, ?, ?, 'play', 'manual', 1)").run(e, minutes, at - minutes * 60_000, at); return g;
}

test('each link shows its own table, without notes, hidden games or assumed hours', async (t) => {
  const s = await start(t); add(s.db, 'Hades, "II"', { rating: 9, note: 'SECRET' }); add(s.db, 'Hidden One', { hidden: 1 }); add(s.db, '=HYPERLINK("x")', { minutes: 30 }); add(s.db, 'Assumed', { ext: 'assumed:1', minutes: 600 });
  const games = await s.link('sheet-games'); const plays = await s.link('sheet-plays'); const r = await fetch(s.origin + games.path); assert.match(r.headers.get('content-type'), /^text\/csv/); assert.equal(r.headers.get('cache-control'), 'no-store');
  const text = await r.text(); assert.ok(!/SECRET|Hidden One/.test(text)); assert.match(text, /^Title,Status,Hours,Rating,/); assert.match(text, /"Hades, ""II""",Playing,1\.5,9,Steam/); assert.match(text, /Assumed,Playing,0,/); assert.match(text, /'=HYPERLINK/, 'a title is no formula');
  const p = await (await fetch(s.origin + plays.path)).text(); assert.match(p, /^Day,Title,Platform,Minutes\r\n/); assert.match(p, /2026-05-20,"Hades, ""II""",Steam,90/); assert.ok(!/Hidden One/.test(p));
  assert.ok(parseCsv(text).length >= 3);
});

test('the link opens nothing else, and is gone when revoked', async (t) => {
  const s = await start(t); const l = await s.link('sheet-games'); const cal = await s.link('calendar');
  for (const headers of [{ authorization: `Bearer ${l.token}` }, { 'x-api-key': `sheet:${l.token}` }]) assert.equal((await fetch(`${s.origin}/api/v1/games`, { headers })).status, 401);
  for (const path of [`/sheet/${cal.token}.csv`, `/calendar/${l.token}.ics`, `/sheet/${'a'.repeat(32)}.csv`, '/sheet/', l.path.replace('.csv', '')]) assert.equal((await fetch(s.origin + path)).status, 404, path);
  assert.equal((await fetch(s.origin + l.path, { method: 'POST' })).status, 405); assert.equal((await fetch(`${s.origin}/api/v1/tokens`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"scope":"sheet-games"}' })).status, 401);
  assert.equal((await s.call(`/api/v1/tokens/${l.id}`, null, 'DELETE')).status, 200); assert.equal((await fetch(s.origin + l.path)).status, 404); assert.ok(!lines.join('').includes(l.token), 'never logged');
});
