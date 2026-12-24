// A library in Floppy, against a stand-in that answers as its server did.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { floppy } from '../src/reporting/floppy.js';
import { importYamtrack } from '../src/services/yamtrack.js';

const CONFIG = { url: 'http://media.local:8000/api/v1', token: 'TOK' };
const CODES = ['Planning', 'In progress', 'Paused', 'Completed', 'Dropped'];
function net() {
  const s = { entries: [], next: 1, writes: 0, down: false, keys: new Map() };
  s.add = (item, e = {}) => { const x = { consumption_id: s.next++, item: { source: 'manual', media_id: `m${s.next}`, ...item }, status: 0, score: null, progress: 0, start_date: null, end_date: null, source: '', ...e }; s.entries.push(x); return x; };
  const day = (d) => (d ? `${d}T00:00:00Z` : null);
  s.fetch = async (url, o) => {
    const u = new URL(url); const b = o.body && JSON.parse(o.body); const say = (d, status = 200) => Response.json(d, { status });
    if (o.headers.Authorization !== 'Bearer TOK') return say({ detail: 'Invalid token' }, 403);
    if (o.method === 'GET') { const at = Number(u.searchParams.get('offset') || 0); return say({ pagination: { total: s.entries.length }, results: s.entries.slice(at, at + 2) }); }
    s.writes++;
    if (o.method === 'POST') {
      const key = o.headers['Idempotency-Key']; assert.ok(key.length <= 200);
      if (s.keys.has(key)) { assert.equal(s.keys.get(key).body, o.body); return say({ ...s.keys.get(key).entry, idempotent_replayed: true }, 201); }
      if (b.source === 'igdb' && (s.down || b.media_id === '666')) return say({ detail: 'Internal Server Error.' }, 500);
      const [, h, m] = /^(\d+)h (\d+)min$/.exec(b.progress); assert.ok(b.start_date || b.start_date_cleared === '1');
      const entry = s.add({ source: b.source, ...(b.media_id ? { media_id: b.media_id } : {}), title: b.title || `IGDB ${b.media_id}` }, { status: CODES.indexOf(b.status), score: b.score ?? null, progress: h * 60 + +m, start_date: day(b.start_date), end_date: day(b.end_date), source: b.entry_source });
      s.keys.set(key, { body: o.body, entry }); return say(entry, 201);
    }
    const [, source, id, n] = /game\/([^/]+)\/([^/]+)\/history\/(\d+)\/$/.exec(u.pathname); const e = s.entries.find((x) => x.consumption_id === +n && x.item.source === source && x.item.media_id === id);
    if (!e) return say({ detail: 'Consumption entry not found.' }, 404);
    for (const [k, v] of Object.entries(b)) e[k] = k === 'status' ? CODES.indexOf(v) : /_date$/.test(k) ? day(v) : v;
    return say(e);
  };
  s.game = (title) => s.entries.filter((e) => e.item.title === title).map((e) => [CODES[e.status], e.score, e.progress, e.start_date?.slice(0, 10) ?? null, e.end_date?.slice(0, 10) ?? null, e.source]);
  return s;
}
function start(s) { const l = library(); const r = new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [floppy] }); r.configure('floppy', { config: CONFIG, on: true }); return { ...l, r, set: (id, sql) => l.db.exec(`UPDATE games SET ${sql} WHERE id = ${id}`) }; }

test('one entry a game, which follows the library and keeps what you change there', async () => {
  const s = net(); const { db, add, r, set } = start(s); const a = add('Hades', { minutes: 605, rating: 9, igdb: 11 }); const b = add('Tunic', { status: 'beaten', started_on: '2024-03-01', beaten_on: '2024-04-02' }); add('Later', { status: 'backlog', minutes: 0 });
  await r.send('floppy');
  assert.deepEqual(s.game('IGDB 11'), [['In progress', 9, 605, null, null, 'Vestigo']]); assert.deepEqual(s.game('Tunic'), [['Completed', null, 90, '2024-03-01', '2024-04-02', 'Vestigo']]); assert.deepEqual(s.game('Later'), [['Planning', null, 0, null, null, 'Vestigo']]);
  s.writes = 0; await r.send('floppy', { all: true }); assert.equal(s.writes, 0);
  const mine = s.entries.find((e) => e.item.title === 'Tunic'); mine.status = 4; mine.score = 3; mine.end_date = '2020-01-01T00:00:00Z';
  set(b, "status = 'completed', rating = 7, beaten_on = '2024-05-05', completed_on = '2024-05-05'"); set(a, "status = 'paused', rating = 8"); db.exec('UPDATE entries SET playtime_min = 60'); await r.send('floppy');
  assert.deepEqual(s.game('IGDB 11'), [['Paused', 8, 60, null, null, 'Vestigo']]); assert.deepEqual(s.game('Tunic'), [['Dropped', 3, 60, '2024-03-01', '2020-01-01', 'Vestigo']]); assert.equal(s.entries.length, 3);
});

test('a same-named copy IGDB does not know never takes the place of the one it knows', async () => {
  const s = net(); const { add, r } = start(s); add('Hades', { minutes: 6000, igdb: 11 }); add('Hades', { minutes: 90 });
  await r.send('floppy'); const [g, ...more] = s.entries;
  assert.equal(more.length, 0); assert.equal(g.progress, 6000);
  s.writes = 0; await r.send('floppy', { all: true }); assert.equal(s.writes, 0);
});

test('a game renamed here gets no second entry, and one with a deleted game’s number gets its own', async () => {
  const s = net(); const { db, add, r, set } = start(s); const a = add('Wrong', { minutes: 600 }); const c = add('Gone', { status: 'backlog', minutes: 0 }); await r.send('floppy');
  set(a, "title = 'Right'"); db.exec('UPDATE entries SET playtime_min = playtime_min + 60 WHERE playtime_min > 0'); await r.send('floppy'); assert.equal(s.entries.length, 2); assert.equal(s.entries.find((e) => e.item.title === 'Wrong').progress, 660);
  db.exec(`DELETE FROM entries WHERE game_id = ${c}; DELETE FROM games WHERE id = ${c}`); assert.equal(add('New', { status: 'backlog', minutes: 0 }), c); set(c, 'created_at = 2');
  await r.send('floppy'); assert.equal(s.entries.length, 3); assert.equal(s.game('New').length, 1);
});

test('a game you track there gets no second entry, and only gains', async () => {
  const s = net(); const { add, r } = start(s); add('Hades', { minutes: 600, rating: 9, status: 'dropped' }); add('Celeste', { minutes: 60, rating: 9 }); add('Braid', { minutes: 600 }); add('Doom', { igdb: 5 });
  s.add({ title: 'HADES' }, { progress: 100 }); s.add({ title: 'Celeste' }, { progress: 900, score: 5, status: 3 }); s.add({ title: 'Braid' }, { progress: 10 }); s.add({ title: 'Braid', media_id: 'm4' }, { progress: 20 }); s.entries[3].item = s.entries[2].item; s.add({ source: 'igdb', media_id: '6', title: 'Doom' });
  add('Tunic', { minutes: 60 }); s.add({ title: 'Tunic' }, { progress: 90, status: 1, source: 'vestigo' }); // (one Floppy read from Vestigo itself)
  await r.send('floppy');
  assert.deepEqual([s.game('HADES'), s.game('Celeste'), s.game('Braid').map((x) => x[2])], [[['Dropped', 9, 600, null, null, '']], [['Completed', 5, 900, null, null, '']], [10, 20]]);
  assert.equal(s.game('IGDB 5').length, 1); assert.equal(s.entries.length, 7); assert.deepEqual(s.game('Tunic'), [['In progress', null, 60, null, null, 'vestigo']]); // (two games called Doom, which IGDB tells apart)
});

test('a game without a status is in progress while you play it, and paused after two weeks', async () => {
  const s = net(); const { add, r } = start(s); add('New', { status: 'unset', last: Date.now() - 86400_000 }); add('Old', { status: 'unset' });
  await r.send('floppy'); assert.deepEqual([s.game('New')[0][0], s.game('Old')[0][0]], ['In progress', 'Paused']);
});

test('a game it can’t look up waits, and the others go', async () => {
  const s = net(); const { add, r } = start(s); add('A', { igdb: 666 }); add('B', { igdb: 2 }); add('C');
  assert.equal((await r.send('floppy')).sent, 2); assert.equal(r.status('floppy').pending, 1); assert.equal(s.entries.length, 2);
  await assert.rejects(r.send('floppy'), /could not look a game up on IGDB/);
});

test('what is wrong is said plainly', async () => {
  const s = net(); const { r } = start(s); assert.match((await r.test('floppy', CONFIG)).message, /It has 0 games/);
  await assert.rejects(r.test('floppy', { ...CONFIG, token: 'no' }), (e) => /turned down the token/.test(e.message) && e.field === 'token');
  r.fetch = async () => new Response('no', { status: 404 }); await assert.rejects(r.test('floppy', CONFIG), /not found at that address/);
});

test('a title longer than it keeps is still found there', async () => {
  const s = net(); const { db, add, r } = start(s); const a = add('Long '.repeat(100).trim()); await r.send('floppy');
  for (const { item } of s.entries) assert.ok(item.title.length <= 255);
  db.prepare("UPDATE games SET rating = 8 WHERE id = ?").run(a); db.prepare('DELETE FROM reports_sent').run(); await r.send('floppy'); assert.equal(s.entries.length, 1);
});

test('whatever it answers, every game is there once', async () => {
  await damaged(async (spoil, what) => {
    const s = net(); const { add, r, set } = start(s); const a = add('A', { minutes: 120, igdb: 1 }); add('B'); add('C');
    r.fetch = spoil(s.fetch); await r.send('floppy').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    set(a, "status = 'dropped'"); r.fetch = s.fetch; await r.send('floppy').catch(() => r.send('floppy'));
    assert.equal(s.entries.length, 3, what); assert.deepEqual(s.game('IGDB 1'), [['Dropped', null, 120, null, null, 'Vestigo']], what); assert.equal(r.status('floppy').pending, 0, what);
  });
});

test('its CSV export comes in: your status, not the one of the game, and nothing you only own', () => {
  const { db, settings } = library();
  const csv = ['"row_type","media_id","source","media_type","title","image","status","score","status","notes","start_date","end_date","entry_source","progress"',
    '"media","11","igdb","game","Hades","","Released","8.0","Paused","","2024-03-01 00:00:00+00:00","","","3h 05min"', '"media","11","igdb","game","Hades","","Released","8.0","Paused","","","","Vestigo","3h 05min"', '"collection","9","manual","game","On the shelf","","","","","","","","",""', '"list","","","","","","","","","","","","",""', '"media","3","tmdb","movie","Heat","","","","Completed","","","","",""'].join('\r\n');
  const res = importYamtrack(db, csv, { settings }); assert.deepEqual([res.yamtrack_app, res.yamtrack_games, res.other_media], ['Floppy', 1, 1]);
  assert.deepEqual({ ...db.prepare('SELECT g.title, g.status, g.rating, g.started_on, e.playtime_min m, x.igdb_id FROM games g JOIN entries e ON e.game_id = g.id JOIN game_meta x ON x.game_id = g.id').get() }, { title: 'Hades', status: 'paused', rating: 8, started_on: '2024-03-01', m: 185, igdb_id: 11 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM games').get().n, 1);
});
