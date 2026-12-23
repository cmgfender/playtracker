// A table of games in Grist, against a stand-in that keeps to its API as a real server answered it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { grist } from '../src/reporting/grist.js';

const CONFIG = { link: 'http://grist.local:8484/o/docs/f8k7sTwWQfMbLorttdpTWg/Games?p=1#a1', token: 'KEY' };
function net() {
  const s = { columns: null, rows: new Map(), no: null, next: 1 };
  s.fetch = async (url, o) => {
    const u = new URL(url); const b = o.body && JSON.parse(o.body); const say = (d, status = 200) => Response.json(d, { status });
    if (o.headers.Authorization !== 'Bearer KEY') return say({ error: 'invalid API key' }, 401);
    const path = u.pathname.replace('/o/docs/api/docs/f8k7sTwWQfMbLorttdpTWg/tables', ''); if (path === u.pathname) return say({ error: 'document not found' }, 404);
    if (!path && o.method === 'GET') return say({ tables: s.columns ? [{ id: 'Vestigo_games' }] : [] });
    if (!path) { assert.ok(!s.columns, 'made twice'); s.columns = b.tables[0].columns.map((c) => ({ id: c.id, fields: { ...c.fields } })); return say({ tables: [{ id: b.tables[0].id }] }); }
    if (path === '/Vestigo_games/columns') return say({ columns: s.columns });
    assert.equal(path, '/Vestigo_games/records');
    if (o.method === 'GET') return say({ records: [...s.rows].map(([id, fields]) => ({ id, fields })) });
    assert.ok(b.records.length <= 100); const known = new Set(s.columns.filter((c) => !c.fields.isFormula).map((c) => c.id));
    if (b.records.some((r) => Object.keys(r.fields).some((k) => !known.has(k)) || r.fields.Name === s.no)) return say({ error: 'Invalid column' }, 400);
    for (const r of b.records) { assert.equal(r.id != null, o.method === 'PATCH'); const id = r.id ?? s.next++; s.rows.set(id, { ...s.rows.get(id), ...r.fields }); }
    return say(o.method === 'POST' ? { records: b.records.map(() => ({ id: 1 })) } : null);
  };
  return s;
}
const start = (s) => { const l = library(); return { ...l, r: new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [grist] }) }; };
const named = (s, name) => [...s.rows.values()].filter((f) => f.Name === name);

test('one row per game, changed where it is, and only what can be filled in', async () => {
  const s = net(); const { db, add, r } = start(s); const a = add('Hades', { minutes: 90, rating: 9 }); for (let i = 0; i < 230; i++) add(`G${i}`, { minutes: 60 });
  r.configure('grist', { config: CONFIG, on: true }); await r.send('grist'); assert.equal(s.rows.size, 231);
  assert.deepEqual([named(s, 'Hades')[0].Status, named(s, 'Hades')[0].Hours, named(s, 'Hades')[0].Rating], ['Playing', 1.5, 9]);
  s.columns = s.columns.filter((c) => c.id !== 'Rating'); Object.assign(s.columns.find((c) => c.id === 'Hours').fields, { isFormula: true, formula: '1' });
  db.prepare("UPDATE games SET status = 'beaten', beaten_on = '2026-05-21' WHERE id = ?").run(a); await r.send('grist');
  assert.equal(s.rows.size, 231); assert.deepEqual([named(s, 'Hades')[0].Status, named(s, 'Hades')[0].Finished], ['Beaten', Date.UTC(2026, 4, 21) / 1000]);
  s.columns = s.columns.filter((c) => c.id !== 'Vestigo_ID'); add('New'); await assert.rejects(r.send('grist'), /lost its “Vestigo ID” column/);
});

test('another library’s rows and your own are left alone', async () => {
  const s = net(); const one = start(s); one.add('Hades', { minutes: 60 }); one.r.configure('grist', { config: CONFIG, on: true }); await one.r.send('grist'); s.rows.set(99, { Name: 'Celeste', Hours: 5 });
  const two = start(s); two.add('Hades', { minutes: 600 }); two.add('Celeste', { minutes: 60 }); two.r.configure('grist', { config: CONFIG, on: true }); await two.r.send('grist');
  assert.equal(named(s, 'Hades').length, 1); assert.equal(named(s, 'Hades')[0].Hours, 1); assert.equal(s.rows.get(99).Hours, 5); assert.equal(named(s, 'Celeste').length, 2); assert.equal(two.r.status('grist').pending, 0);
});

test('every kind of document link is read, and anything else is turned down', () => {
  const at = (link) => { const c = grist.check({ link, token: 'k' }); return `${c.api} ${c.doc}`; };
  assert.equal(at('https://docs.getgrist.com/abc123XYZ/Games/p/2'), 'https://docs.getgrist.com abc123XYZ'); assert.equal(at('https://team.getgrist.com/doc/abc123XYZ'), 'https://team.getgrist.com abc123XYZ');
  assert.equal(at(CONFIG.link), 'http://grist.local:8484/o/docs f8k7sTwWQfMbLorttdpTWg');
  for (const link of ['https://docs.getgrist.com', 'https://docs.getgrist.com/o/docs/', 'https://docs.getgrist.com/account', '']) assert.throws(() => at(link), (e) => e.status === 400, link);
});

test('what is wrong is said plainly, and games it won’t take hold up no others', async () => {
  const s = net(); const { add, r } = start(s); r.configure('grist', { config: CONFIG, on: true });
  await assert.rejects(r.test('grist', { ...CONFIG, token: 'no' }), /turned down the API key/); await assert.rejects(r.test('grist', { ...CONFIG, link: 'http://grist.local:8484/o/docs/otherDoc1/x' }), /no document at that link/);
  s.no = 'Bad'; add('Bad'); await assert.rejects(r.send('grist'), /did not accept these games: Invalid column$/); for (let i = 0; i < 150; i++) add(`Fine ${i}`); await r.send('grist'); assert.ok(s.rows.size >= 50);
});

test('whatever it answers, every game has one row in the end', async () => {
  await damaged(async (spoil, what) => {
    const s = net(); const { db, add, r } = start(s); const a = add('A'); for (let i = 0; i < 5; i++) add(`G${i}`);
    r.configure('grist', { config: CONFIG, on: true }); r.fetch = spoil(s.fetch); await r.send('grist').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    db.prepare("UPDATE games SET status = 'dropped' WHERE id = ?").run(a); r.fetch = s.fetch; await r.send('grist').catch(() => r.send('grist')); assert.equal(s.rows.size, 6, what); assert.equal(r.status('grist').pending, 0, what);
  });
});
