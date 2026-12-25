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

test('consoles go by their names, and a last day is only as close as you said it', async (t) => {
  const s = await start(t); const post = async (path, body) => { const r = await s.call(`/api/v1${path}`, body); assert.equal(r.status, 200, await r.clone().text()); return r.json(); };
  const past = (title, played_on, history) => post('/games', { title, played_on, history: { minutes: 600, ...history } });
  await past('Pitfall!', 'Atari 2600', { year: 1983 });
  await past('Gears of War', 'Xbox 360', { first_played_at: '2007-03-01', last_played_at: '2007-06-30', coarse: true });
  await past('Doom', 'Sega Pluto', { first_played_at: '2001-02-03', last_played_at: '2001-02-09' });
  await post('/games', { title: 'Tetris', playtime_min: 60 });
  const both = add(s.db, 'Portal', { at: new Date(2026, 3, 2, 21).getTime() }); // a Steam copy with a day of its own, and an older play known by its year
  await post(`/games/${both}/playthroughs`, { platform: 'PS3', year: 2011, minutes: 300 });
  const rows = parseCsv(await (await fetch(s.origin + (await s.link('sheet-games')).path)).text());
  const cell = (title, name) => { const r = rows.find((x) => (Array.isArray(x) ? x[0] : x.title ?? x.Title) === title); return Array.isArray(r) ? r[rows[0].indexOf(name)] : r[name] ?? r[name.toLowerCase().replace(' ', '_')]; };
  assert.deepEqual(['Pitfall!', 'Gears of War', 'Doom', 'Tetris', 'Portal'].map((x) => [cell(x, 'Platforms'), cell(x, 'Last played')]), [
    ['Atari 2600', '1983'], ['Xbox 360', '2007-06'], ['Sega Pluto', '2001-02-09'], ['Added by hand', ''], ['PlayStation 3, Steam', '2026-04-02']]);
});

test('a private link that fails says so, instead of leaving the spreadsheet or calendar waiting', async (t) => {
  const s = await start(t); add(s.db, 'Hades'); const links = [await s.link('sheet-games'), await s.link('sheet-plays'), await s.link('calendar')];
  s.db.exec('ALTER TABLE games RENAME COLUMN title TO lost');
  for (const l of links) assert.equal((await fetch(s.origin + l.path, { signal: AbortSignal.timeout(5000) })).status, 500, l.scope);
  assert.ok(lines.some((x) => /request failed/.test(x))); for (const l of links) assert.ok(!lines.join('').includes(l.token), 'never logged');
});
