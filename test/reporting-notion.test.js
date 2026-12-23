// Reporting to Notion, against a stand-in that keeps to its documented shapes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { notion, pageId } from '../src/reporting/notion.js';

const PAGE = '0123456789abcdef0123456789abcdef';
notion.gap = 0;

function workspace() {
  const w = { shared: true, dbs: [], rows: new Map(), columns: null, asked: [], slow: 0, refuse: null, down: false, n: 0 };
  w.fetch = async (url, o) => {
    const u = new URL(url); assert.equal(u.origin, 'https://api.notion.com'); assert.equal(o.redirect, 'manual');
    assert.equal(o.headers['Notion-Version'], '2025-09-03');
    const path = u.pathname.replace('/v1', ''); w.asked.push(`${o.method} ${path}`);
    const say = (b, status = 200, headers = {}) => Response.json(b, { status, headers });
    if (w.slow) { w.slow--; return say({}, 429, { 'retry-after': '0.01' }); }
    if (o.headers.Authorization !== 'Bearer SECRET') return say({}, 401);
    if (!w.shared) return say({ code: 'object_not_found' }, 404);
    const body = o.body && JSON.parse(o.body);
    if (path === `/blocks/${PAGE}/children`) {
      // the database is on the second page of blocks
      if (!u.searchParams.get('start_cursor')) return say({ results: [{ id: 'b', type: 'paragraph' }], has_more: true, next_cursor: 'c 2' });
      return say({ results: w.dbs.map((d) => ({ id: d.id, type: 'child_database', child_database: { title: d.title } })), has_more: false, next_cursor: null });
    }
    if (path === '/databases') { w.dbs.push({ id: 'db1', title: body.title[0].text.content }); w.columns = Object.fromEntries(Object.entries(body.initial_data_source.properties).map(([k, v]) => [k, { type: Object.keys(v)[0] }])); return say({ id: 'db1', data_sources: [{ id: 'ds1', name: 'x' }] }); }
    if (path === '/databases/db1') return say({ id: 'db1', data_sources: [{ id: 'ds1', name: 'x' }] });
    if (path === '/data_sources/ds1') return say({ properties: w.columns });
    if (path === '/data_sources/ds1/query') {
      const said = (l) => l?.[0]?.text.content;
      const hit = (r) => body.filter.or.some((f) => (f.title ? said(r.properties[f.property]?.title) === f.title.equals : said(r.properties[f.property]?.rich_text) === f.rich_text.equals));
      return say({ results: [...w.rows].filter(([, r]) => hit(r)).map(([id, r]) => ({ id, properties: r.properties })) });
    }
    if (w.down && w.rows.size) return say({}, 503);
    for (const k of Object.keys(body.properties)) assert.ok(w.columns[k], `no column ${k}`);
    if (w.refuse && JSON.stringify(body).includes(w.refuse)) return say({ code: 'validation_error' }, 400);
    if (path === '/pages') { assert.equal(body.parent.data_source_id, 'ds1'); const id = `p${++w.n}`; w.rows.set(id, body); return say({ id }); }
    const row = w.rows.get(path.split('/')[2]); Object.assign(row.properties, body.properties); return say({});
  };
  w.titles = () => [...w.rows.values()].map((r) => Object.values(r.properties).find((p) => p.title).title[0].text.content).sort();
  return w;
}
const connect = (r) => r.configure('notion', { config: { page: `https://www.notion.so/me/Games-${PAGE}?pvs=4`, token: 'SECRET' }, on: true });
function start(w) { const l = library(); return { ...l, r: new Reporting({ db: l.db, settings: l.settings, fetch: w.fetch, targets: [notion] }) }; }

test('the database is made once, a row per game, and changes go to the same row', async () => {
  const w = workspace(); const { db, add, r } = start(w);
  const a = add('Hades', { rating: 9, started_on: '2025-04-01', igdb: 5, tags: [['genre', 'Hack, slash'], ['developer', 'Supergiant Games']] });
  add('Wished', { status: 'wishlist', minutes: 0 });
  connect(r); w.slow = 2;
  assert.equal((await r.send('notion')).sent, 2);
  const row = [...w.rows.values()].find((x) => x.properties['Vestigo ID'].rich_text[0].text.content.split('-')[1] === String(a)).properties;
  assert.deepEqual([row.Status.select.name, row.Hours.number, row.Rating.number, row.Started.date.start, row.Finished.date, row.Genres.multi_select, row.Released.number],
    ['Playing', 1.5, 9, '2025-04-01', null, [{ name: 'Hack slash' }], 2020]);
  // your own column, a renamed title, and one of ours thrown away
  w.columns.Mood = { type: 'rich_text' }; delete w.columns.Rating; w.columns.Game = w.columns.Name; delete w.columns.Name;
  for (const x of w.rows.values()) { x.properties.Game = x.properties.Name; delete x.properties.Name; }
  db.prepare("UPDATE games SET status = 'beaten', beaten_on = '2025-05-21' WHERE id = ?").run(a);
  assert.equal((await r.send('notion')).sent, 1);
  assert.equal(w.rows.size, 2); assert.equal(w.dbs.length, 1);
  assert.equal(row.Status.select.name, 'Beaten'); assert.equal(row.Finished.date.start, '2025-05-21');
  assert.equal(w.asked.filter((x) => x === 'POST /databases').length, 1);
});

test('a send cut off keeps what arrived and never doubles a row; one refused game holds up no other', async () => {
  const w = workspace(); const { add, r } = start(w);
  add('A'); add('B'); add('C'); connect(r);
  w.down = true;
  assert.equal((await r.send('notion')).sent, 1);
  assert.equal(r.status('notion').pending, 2);
  w.down = false; w.refuse = '"B"';
  assert.equal((await r.send('notion')).sent, 1);
  assert.deepEqual(w.titles(), ['A', 'C']);
  await assert.rejects(r.send('notion'), /did not accept/);
  w.refuse = null; await r.send('notion', { all: true });
  assert.deepEqual(w.titles(), ['A', 'B', 'C']);
});

test('what is wrong is said plainly', async () => {
  const w = workspace(); const { add, r } = start(w); add('A');
  assert.throws(() => r.configure('notion', { config: { page: 'https://www.notion.so/Games', token: 'x' } }), /not a link to a Notion page/);
  connect(r);
  assert.match((await r.test('notion')).message, /shared/);
  w.shared = false; await assert.rejects(r.test('notion'), /can’t see that page/); await assert.rejects(r.send('notion'), /can’t see that page/);
  w.shared = true; await r.send('notion'); delete w.columns['Vestigo ID'];
  await assert.rejects(r.send('notion', { all: true }), /lost its “Vestigo ID” column/);
  assert.equal(pageId('https://www.notion.so/01234567-89ab-cdef-0123-456789abcdef'), PAGE);
  assert.equal(pageId(`https://www.notion.so/${PAGE}#abc`), PAGE);
});

test('whatever Notion answers, no game is added twice and the next send puts it right', async () => {
  await damaged(async (spoil, what) => {
    const w = workspace(); const { add, r } = start(w); add('Hades', { igdb: 5 }); add('Celeste', { ext: '2' }); connect(r);
    const good = w.fetch; r.fetch = spoil(good);
    await r.send('notion').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    r.fetch = good; await r.send('notion');
    assert.equal(w.dbs.length, 1, what); assert.deepEqual(w.titles(), ['Celeste', 'Hades'], what);
  });
});

test('a number used again and a second library never touch another game’s row, or change one back and forth', async () => {
  const w = workspace(); const one = start(w); const two = start(w); connect(one.r); connect(two.r);
  const send = (l) => l.r.send('notion', { all: true });
  const hours = () => [...w.rows.values()].map((x) => `${x.properties.Name.title[0].text.content} ${x.properties.Hours.number}`).sort();
  one.add('Hades', { minutes: 600 }); const c = one.add('Celeste', { minutes: 60 }); await send(one);
  one.db.prepare('DELETE FROM entries WHERE game_id = ?').run(c); one.db.prepare('DELETE FROM games WHERE id = ?').run(c);
  one.db.prepare('UPDATE games SET created_at = 99 WHERE id = ?').run(one.add('Doom', { minutes: 1200 })); await send(one);
  two.add('Tetris', { minutes: 30 }); two.add('Hades', { minutes: 120 });
  for (const l of [two, one, two]) await send(l);
  assert.deepEqual(hours(), ['Celeste 1', 'Doom 20', 'Hades 10', 'Tetris 0.5']);
  one.add('Celeste', { minutes: 90 }); await send(one); await send(one);
  assert.deepEqual(hours(), ['Celeste 1.5', 'Doom 20', 'Hades 10', 'Tetris 0.5']);
});
