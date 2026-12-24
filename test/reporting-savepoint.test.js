// A game journal in Savepoint, against a stand-in that answers as its server did.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { savepoint } from '../src/reporting/savepoint.js';
import { appJson } from '../src/services/launchers.js';
import { importRows } from '../src/services/importer.js';

const CONFIG = { url: 'http://journal.local:8787/api', token: 'TOK' };
function net() {
  const s = { games: new Map(), next: 1, writes: 0 };
  s.add = (g) => { const id = s.next++; s.games.set(id, { id, alt_titles: [], status: null, rating: null, igdb_id: null, ...g, periods: (g.periods || []).map((p) => ({ id: s.next++, start_year: null, start_month: null, end_year: null, end_month: null, ongoing: false, hours: null, note: null, ...p })) }); return s.games.get(id); };
  s.fetch = async (url, o) => {
    const u = new URL(url); const b = o.body && JSON.parse(o.body); const say = (d, status = 200) => Response.json(d, { status });
    if (o.headers.Authorization !== 'Bearer TOK') return say({ error: 'Unauthorized.' }, 401);
    const path = u.pathname.replace('/api', ''); const id = Number(path.split('/')[2]);
    if (path === '/games' && o.method === 'GET') { const all = [...s.games.values()]; const at = Number(u.searchParams.get('offset') || 0); return say({ total: all.length, games: all.slice(at, at + Number(u.searchParams.get('limit'))) }); }
    if (o.method !== 'GET') s.writes++;
    if (path === '/games') {
      assert.equal(u.searchParams.get('autofill'), '0'); if (b.rating) assert.ok(Number.isInteger(b.rating * 2) && b.rating >= 0.5 && b.rating <= 5);
      const dup = [...s.games.values()].find((g) => (b.igdb_id && g.igdb_id === b.igdb_id) || g.title.toLowerCase() === b.title.toLowerCase());
      if (dup && ((b.igdb_id && dup.igdb_id === b.igdb_id) || !u.searchParams.has('allow_duplicate'))) return say({ error: 'already in the library', details: [{ id: dup.id }] }, 409);
      return say({ game: s.add(b), similar: [] }, 201);
    }
    if (path.endsWith('/periods')) { const g = s.games.get(id); g.periods.push({ id: s.next++, start_year: null, start_month: null, end_year: null, end_month: null, ...b }); return say(g, 201); }
    if (path.startsWith('/periods/')) { const g = [...s.games.values()].find((x) => x.periods.some((p) => p.id === id)); if (!g) return say({ error: 'No play period' }, 404); if (o.method === 'DELETE') g.periods = g.periods.filter((p) => p.id !== id); else Object.assign(g.periods.find((p) => p.id === id), b); return say(g); }
    const g = s.games.get(id); if (!g) return say({ error: 'No game' }, 404); if (o.method === 'PATCH') Object.assign(g, b); return say(g);
  };
  s.game = (title) => [...s.games.values()].find((g) => g.title === title);
  return s;
}
function start(s) {
  const l = library(); const r = new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [savepoint] }); r.configure('savepoint', { config: CONFIG, on: true });
  const play = (id, day, minutes) => {
    const entry = l.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(id).id; const at = Date.parse(`${day}T12:00:00`);
    const session = Number(l.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, created_at) VALUES (?, 'manual', 'play', ?, ?, ?, 1)").run(entry, minutes, at, at + minutes * 60_000).lastInsertRowid);
    l.db.prepare('DELETE FROM play_days WHERE session_id = ?').run(session);
    l.db.prepare("INSERT INTO play_days(session_id, entry_id, game_id, platform, day, minutes, ends, estimated) VALUES (?, ?, ?, 'steam', ?, ?, 1, 0)").run(session, entry, id, day, minutes);
  };
  return { ...l, r, play };
}
const spans = (g) => g.periods.map((p) => [p.start_year ?? null, p.start_month ?? null, p.end_month ?? null, p.hours, p.note]);

test('a game with its hours by year, changed in place, and nothing sent twice', async () => {
  const s = net(); const { db, add, r, play } = start(s); const a = add('Hades', { minutes: 600, rating: 9, igdb: 11 }); play(a, '2024-03-05', 60); play(a, '2024-11-05', 60); play(a, '2025-02-01', 120); add('Later', { status: 'backlog', minutes: 0 });
  await r.send('savepoint'); const g = s.game('Hades');
  assert.deepEqual([g.status, g.rating, g.igdb_id, s.game('Later').status, s.game('Later').periods], ['playing', 4.5, 11, 'want_to_play', []]);
  assert.deepEqual(spans(g), [[null, null, null, 6, 'From Vestigo'], [2024, 3, 11, 2, 'From Vestigo'], [2025, 2, 2, 2, 'From Vestigo']]);
  play(a, '2025-04-01', 60); db.prepare("UPDATE games SET status = 'beaten' WHERE id = ?").run(a); s.writes = 0; await r.send('savepoint');
  assert.equal(s.writes, 3); assert.equal(g.status, 'finished'); assert.deepEqual(spans(g)[0][3], 5); assert.deepEqual(spans(g)[2], [2025, 2, 4, 3, 'From Vestigo']);
  s.writes = 0; await r.send('savepoint', { all: true }); assert.equal(s.writes, 0); assert.equal(s.games.size, 2);
});

test('a same-named copy IGDB does not know never takes the place of the one it knows', async () => {
  const s = net(); const { add, r } = start(s); add('Hades', { minutes: 6000, igdb: 11 }); add('Hades', { minutes: 90 });
  await r.send('savepoint'); const [g, ...more] = s.games.values();
  assert.equal(more.length, 0); assert.equal(g.periods.reduce((h, p) => h + p.hours, 0), 100);
  s.writes = 0; await r.send('savepoint', { all: true }); assert.equal(s.writes, 0);
});

test('a game renamed or matched again here stays one game there', async () => {
  const s = net(); const { db, add, r } = start(s); const a = add('Wrong', { minutes: 600 }); const b = add('Rematch', { minutes: 300, igdb: 5 }); const c = add('Gone', { status: 'backlog', minutes: 0 });
  await r.send('savepoint'); db.exec(`UPDATE games SET title = 'Right' WHERE id = ${a}; UPDATE game_meta SET igdb_id = 6 WHERE game_id = ${b}`); await r.send('savepoint');
  assert.equal(s.games.size, 3); assert.equal(s.game('Right').periods.length, 1); assert.equal(s.game('Rematch').igdb_id, 6);
  // two games that trade names are still themselves
  db.exec(`UPDATE games SET title = 'Rematch' WHERE id = ${a}; UPDATE games SET title = 'Right' WHERE id = ${b}`); await r.send('savepoint');
  assert.equal(s.games.size, 3); assert.equal([...s.games.values()].find((g) => g.igdb_id === 6).title, 'Right');
  // a deleted game's number is used again: what was sent for it says nothing about the new one
  db.exec(`DELETE FROM entries WHERE game_id = ${c}; DELETE FROM games WHERE id = ${c}`); assert.equal(add('New', { status: 'backlog', minutes: 0 }), c); db.exec(`UPDATE games SET created_at = 2 WHERE id = ${c}`);
  await r.send('savepoint'); assert.equal(s.games.size, 4); assert.ok(s.game('New')); assert.ok(s.game('Gone'));
});

test('what you wrote there stays: a status, a rating, your own hours', async () => {
  const s = net(); const { db, add, r } = start(s); const a = add('Hades', { rating: 9 }); const b = add('Celeste'); add('Doom', { igdb: 5 });
  s.add({ title: 'HADES', status: 'dropped', periods: [{ start_year: 2020, hours: 40 }] }); s.add({ title: 'Doom', igdb_id: 6 });
  await r.send('savepoint'); assert.equal(s.games.size, 4); // (two games called Doom, which IGDB tells apart)
  assert.deepEqual([s.game('HADES').status, s.game('HADES').rating, s.game('HADES').periods.length], ['dropped', 4.5, 1]);
  s.game('Celeste').status = 'on_hold'; s.game('Celeste').rating = 1; db.prepare("UPDATE games SET status = 'beaten', rating = 7 WHERE id IN (?, ?)").run(a, b); await r.send('savepoint');
  assert.deepEqual([s.game('HADES').status, s.game('HADES').rating, s.game('Celeste').status, s.game('Celeste').rating], ['dropped', 3.5, 'on_hold', 1]);
});

test('what is wrong is said plainly', async () => {
  const s = net(); const { r } = start(s); assert.match((await r.test('savepoint', CONFIG)).message, /It has 0 games/);
  await assert.rejects(r.test('savepoint', { ...CONFIG, token: 'no' }), /turned down the API token/); await assert.rejects(new Reporting({ ...library(), fetch: s.fetch, targets: [savepoint] }).test('savepoint', { url: CONFIG.url }), /asks for an API token/);
  r.fetch = async () => new Response('no', { status: 404 }); await assert.rejects(r.test('savepoint', CONFIG), /not found at that address/);
});

test('a title longer than it keeps is still found there', async () => {
  const s = net(); const { db, add, r } = start(s); const a = add('Long '.repeat(100).trim()); await r.send('savepoint');
  for (const item of s.games.values()) assert.ok(item.title.length <= 300);
  db.prepare("UPDATE games SET rating = 8 WHERE id = ?").run(a); db.prepare('DELETE FROM reports_sent').run(); await r.send('savepoint'); assert.equal(s.games.size, 1);
});

test('whatever it answers, every game is there once with its hours once', async () => {
  await damaged(async (spoil, what) => {
    const s = net(); const { db, add, r, play } = start(s); const a = add('A', { minutes: 120 }); play(a, '2024-03-05', 60); add('B');
    r.fetch = spoil(s.fetch); await r.send('savepoint').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    db.prepare("UPDATE games SET status = 'dropped' WHERE id = ?").run(a); r.fetch = s.fetch; await r.send('savepoint').catch(() => r.send('savepoint'));
    assert.equal(s.games.size, 2, what); assert.equal(s.game('A').status, 'dropped', what); assert.deepEqual(spans(s.game('A')).map((p) => [p[0], p[3]]), [[null, 1], [2024, 1]], what); assert.equal(r.status('savepoint').pending, 0, what);
  });
});

test('its export comes in, without the hours Vestigo wrote there', () => {
  const out = appJson({ app: 'savepoint', version: 1, games: [
    { title: 'Hades', status: 'finished', rating: 4.5, favorite: true, liked: 'the story', notes: 'n', periods: [{ start_year: 2021, start_month: 2, end_year: 2021, end_month: 5, hours: 12.5, platform: 'Nintendo Switch', note: 'on the train' }, { start_year: 2024, hours: 30, note: 'From Vestigo' }] },
    { title: 'No', status: 'not_interested', periods: [] }, { title: 'Soon', status: 'want_to_play' }, null] });
  assert.equal(out.source_app, 'Savepoint'); assert.equal(out.left_out, 2); const [h, soon] = out.rows;
  assert.deepEqual([h.playtime_minutes, h.status, h.rating, h.platform, h.started_on, h.beaten_on, h.favorite], [750, 'beaten', 9, 'switch', '2021-02', '2021-05', true]); assert.match(h.notes, /Liked: the story\n\nn\n\non the train/);
  assert.deepEqual([soon.status, soon.playtime_minutes, soon.platform], ['backlog', 0, 'import']);
});

test('a wish you sent there stays a wish when its export comes in', async () => {
  const s = net(); const { db, add, r } = start(s); const wish = add('Later', { status: 'wishlist' }); await r.send('savepoint');
  const rows = appJson({ app: 'savepoint', version: 1, games: [...s.games.values()] }).rows; const copies = () => db.prepare('SELECT COUNT(*) n FROM entries').get().n; const before = copies();
  importRows(db, rows, { settings: {} });
  assert.equal(db.prepare('SELECT status FROM games WHERE id = ?').get(wish).status, 'wishlist'); assert.equal(copies(), before);
});
