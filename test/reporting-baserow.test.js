// A table of games in Baserow, against a stand-in written from its server's source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { baserow, filler } from '../src/reporting/baserow.js';

const CONFIG = { link: 'http://rows.local/database/7/table/42/99?x=1', token: 'KEY' };
const text = (name) => ({ name, type: 'text', read_only: false });
function net() {
  const s = { fields: [text('Name'), text('Vestigo ID'), text('Genres'), { name: 'Hours', type: 'number', number_decimal_places: 0 }, { name: 'Finished', type: 'date' }, { name: 'Status', type: 'single_select', select_options: [{ id: 5, value: 'Playing' }, { id: 6, value: 'beaten' }] }, { name: 'Rating', type: 'formula', read_only: true }], rows: new Map(), next: 1, no: null };
  s.fetch = async (url, o) => {
    const u = new URL(url); const b = o.body && JSON.parse(o.body); const say = (d, status = 200) => Response.json(d, { status });
    assert.equal(u.origin, 'http://rows.local'); if (o.headers.Authorization !== 'Token KEY') return say({ error: 'ERROR_TOKEN_DOES_NOT_EXIST', detail: 'The provided token does not exist.' }, 401);
    if (u.pathname === '/api/database/fields/table/42/') return say(s.fields);
    if (!u.pathname.startsWith('/api/database/rows/table/42/')) return say({ error: 'ERROR_TABLE_DOES_NOT_EXIST', detail: 'The requested table does not exist.' }, 404);
    assert.equal(u.searchParams.get('user_field_names'), 'true');
    if (o.method === 'GET') {
      const size = Number(u.searchParams.get('size')); assert.ok(size <= 200); const at = (Number(u.searchParams.get('page')) - 1) * size; const all = [...s.rows].map(([id, f]) => ({ id, order: '1', ...Object.fromEntries(u.searchParams.get('include').split(',').map((n) => [n, f[n]])) }));
      return say({ count: all.length, next: at + size < all.length ? 'more' : null, previous: null, results: all.slice(at, at + size) });
    }
    assert.ok(u.pathname.endsWith('/batch/') && b.items.length && b.items.length <= 200);
    for (const it of b.items) {
      assert.equal(it.id != null, o.method === 'PATCH');
      for (const [k, v] of Object.entries(it)) if (k !== 'id') { const f = s.fields.find((x) => x.name === k); assert.ok(f && !f.read_only, k); if (f.type === 'number' && v != null) assert.match(v, /^\d+$/); if (f.type === 'single_select') assert.ok(v === null || [5, 6].includes(v)); }
      if (it.Name === s.no) return say({ error: 'ERROR_REQUEST_BODY_VALIDATION', detail: { items: { 0: { Name: [{ error: 'Too odd.', code: 'invalid' }] } } } }, 400);
    }
    return say({ items: b.items.map(({ id = s.next++, ...f }) => { s.rows.set(id, { ...s.rows.get(id), ...f }); return { id }; }) });
  };
  return s;
}
const start = (s) => { const l = library(); const r = new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [baserow] }); r.configure('baserow', { config: CONFIG, on: true }); return { ...l, r }; };
const named = (s, name) => [...s.rows.values()].filter((f) => f.Name === name);

test('one row per game, changed where it is, in the columns the table has', async () => {
  const s = net(); const { db, add, r } = start(s); const a = add('Hades', { minutes: 100, rating: 9, tags: [['genre', 'Action']] }); for (let i = 0; i < 430; i++) add(`G${i}`);
  await r.send('baserow'); assert.equal(s.rows.size, 431); const [h] = named(s, 'Hades'); assert.deepEqual([h.Status, h.Hours, h.Genres, h.Finished, h.Rating], [5, '2', 'Action', null, undefined]);
  db.prepare("UPDATE games SET status = 'beaten', beaten_on = '2026-05-21' WHERE id = ?").run(a); await r.send('baserow');
  assert.equal(s.rows.size, 431); assert.deepEqual([named(s, 'Hades')[0].Status, named(s, 'Hades')[0].Finished], [6, '2026-05-21']);
  assert.match((await r.test('baserow', CONFIG)).message, /fills in Genres, Hours, Finished, Status\./);
});

test('another library’s rows and your own are left alone', async () => {
  const s = net(); const one = start(s); one.add('Hades', { minutes: 60 }); await one.r.send('baserow'); s.rows.set(99, { Name: 'Celeste', 'Vestigo ID': '', Hours: '5' });
  const two = start(s); two.add('Hades', { minutes: 600 }); two.add('Celeste', { minutes: 60 }); await two.r.send('baserow');
  assert.equal(named(s, 'Hades').length, 1); assert.equal(named(s, 'Hades')[0].Hours, '1'); assert.equal(s.rows.get(99).Hours, '5'); assert.equal(two.r.status('baserow').pending, 0);
});

test('links, columns and mistakes', async () => {
  const at = (link) => { const c = baserow.check({ link, token: 'Token k' }); return `${c.api} ${c.table} ${c.token}`; };
  assert.equal(at('https://baserow.io/database/1/table/2/3'), 'https://api.baserow.io 2 k'); assert.equal(at(CONFIG.link), 'http://rows.local 42 k');
  for (const link of ['https://baserow.io/dashboard', '', 'https://baserow.io/database/1']) assert.throws(() => at(link), (e) => e.status === 400, link);
  assert.equal(filler('Hours', { type: 'date' }), null); assert.equal(filler('Hours', { type: 'number', number_decimal_places: 2 })(1.5), '1.5'); assert.equal(filler('Hours', text('Hours'))(null), '');
  const s = net(); const { add, r } = start(s);
  await assert.rejects(r.test('baserow', { ...CONFIG, token: 'no' }), /turned down the database token/); await assert.rejects(r.test('baserow', { ...CONFIG, link: 'http://rows.local/database/7/table/43' }), /no table at that link/);
  s.no = 'Bad'; add('Bad'); await assert.rejects(r.send('baserow'), /did not accept these games: Too odd$/);
  s.fields = s.fields.filter((f) => f.name !== 'Vestigo ID'); await assert.rejects(r.send('baserow'), /needs a text column called “Vestigo ID”/);
});

test('whatever it answers, every game has one row in the end', async () => {
  await damaged(async (spoil, what) => {
    const s = net(); const { db, add, r } = start(s); const a = add('A'); for (let i = 0; i < 5; i++) add(`G${i}`);
    r.fetch = spoil(s.fetch); await r.send('baserow').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    db.prepare("UPDATE games SET status = 'beaten' WHERE id = ?").run(a); r.fetch = s.fetch; await r.send('baserow').catch(() => r.send('baserow')); assert.equal(s.rows.size, 6, what); assert.equal(named(s, 'A')[0].Status, 6, what); assert.equal(r.status('baserow').pending, 0, what);
  });
});
