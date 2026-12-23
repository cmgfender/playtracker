// A table of games in Airtable, against a stand-in that keeps to its documented API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { airtable } from '../src/reporting/airtable.js';

airtable.gap = 0;
const BASE = 'appAbCdEfGhIjKlMn';
const CONFIG = { base: `https://airtable.com/${BASE}/tblX/viwY?blocks=hide`, token: 'patT' };

function net() {
  const s = { tables: [], rows: new Map(), asked: 0, no: null };
  s.fetch = async (url, o) => {
    s.asked++; const u = new URL(url); const b = o.body && JSON.parse(o.body);
    assert.equal(u.host, 'api.airtable.com');
    if (o.headers.Authorization !== 'Bearer patT') return Response.json({ error: { type: 'AUTHENTICATION_REQUIRED' } }, { status: 401 });
    if (u.pathname === `/v0/meta/bases/${BASE}/tables`) {
      if (o.method === 'GET') return Response.json({ tables: s.tables });
      assert.ok(!s.tables.some((t) => t.name === b.name), 'made twice');
      s.tables.push({ id: 'tbl1', name: b.name, fields: b.fields.map((f, i) => ({ id: `fld${i}`, ...f })) });
      return Response.json(s.tables.at(-1));
    }
    if (!u.pathname.startsWith(`/v0/${BASE}/tbl1`)) return Response.json({ error: { type: 'INVALID_PERMISSIONS_OR_MODEL_NOT_FOUND' } }, { status: 403 });
    if (u.pathname.endsWith('/listRecords')) {
      const want = [...b.filterByFormula.matchAll(/\{([^}]+)\}=("(?:[^"\\]|\\.)*")/g)].map((m) => [m[1], JSON.parse(m[2])]);
      const all = [...s.rows].filter(([, f]) => want.some(([k, v]) => f[k] === v)).map(([id, fields]) => ({ id, fields: { Name: fields.Name, 'Vestigo ID': fields['Vestigo ID'] } }));
      const from = Number(b.offset || 0);
      return Response.json({ records: all.slice(from, from + 100), ...(all.length > from + 100 ? { offset: String(from + 100) } : {}) });
    }
    assert.ok(b.records.length <= 10);
    const known = new Set(s.tables[0].fields.map((f) => f.name));
    if (b.records.some((r) => Object.keys(r.fields).some((k) => !known.has(k)))) return Response.json({ error: { type: 'UNKNOWN_FIELD_NAME' } }, { status: 422 });
    if (b.records.some((r) => r.fields.Name === s.no)) return Response.json({ error: { type: 'INVALID', message: 'No room.' } }, { status: 422 });
    return Response.json({ records: b.records.map((r) => {
      assert.equal(!!r.id, o.method === 'PATCH');
      const id = r.id || `rec${s.rows.size + 1}`; s.rows.set(id, { ...s.rows.get(id), ...r.fields }); return { id, fields: r.fields };
    }) });
  };
  s.names = () => [...s.rows.values()].map((f) => f.Name).sort();
  return s;
}
const start = (s) => { const l = library(); return { ...l, r: new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [airtable] }) }; };

test('the table is made once, a game has one row, and only what changed goes', async () => {
  const s = net(); const { db, add, r } = start(s);
  const hades = add('Hades "II", the \\ one', { minutes: 90, status: 'playing', rating: 9 });
  for (let i = 0; i < 118; i++) add(`Game ${i}`, { minutes: 60 });
  r.configure('airtable', { config: CONFIG, on: true }); await r.send('airtable');
  assert.equal(s.rows.size, 119); assert.equal(s.tables.length, 1); assert.ok(s.asked <= 17, `${s.asked} requests`);
  const row = [...s.rows.values()].find((f) => /Hades/.test(f.Name));
  assert.deepEqual([row.Status, row.Hours, row.Rating, row.Finished], ['Playing', 1.5, 9, null]);
  s.tables[0].fields = s.tables[0].fields.filter((f) => f.name !== 'Rating'); s.asked = 0;
  db.prepare("UPDATE games SET status = 'beaten', beaten_on = '2026-05-21' WHERE id = ?").run(hades); await r.send('airtable');
  assert.equal(s.rows.size, 119); assert.equal(s.asked, 3);
  const [now] = [...s.rows.values()].filter((f) => /Hades/.test(f.Name)); assert.deepEqual([now.Status, now.Finished], ['Beaten', '2026-05-21']);
});

test('of its own accord it goes every six hours at most', async () => {
  const s = net(); const { add, r } = start(s); add('A', { minutes: 60 }); r.configure('airtable', { config: CONFIG, on: true });
  const t = Date.now(); await r.tick(t); assert.equal(s.rows.size, 1);
  add('B', { minutes: 60 }); await r.tick(t + 3_600_000); assert.equal(s.rows.size, 1); await r.tick(t + 7 * 3_600_000); assert.equal(s.rows.size, 2);
  add('C', { minutes: 60 }); await r.send('airtable'); assert.equal(s.rows.size, 3);
});

test('a second library leaves the first one’s rows alone, and a row of your own is never touched', async () => {
  const s = net(); const one = start(s); one.add('Hades', { minutes: 60 }); one.r.configure('airtable', { config: CONFIG, on: true }); await one.r.send('airtable');
  s.rows.set('recMine', { Name: 'Celeste', Hours: 5 });
  const two = start(s); two.add('Hades', { minutes: 600 }); two.add('Celeste', { minutes: 60 }); two.r.configure('airtable', { config: CONFIG, on: true }); await two.r.send('airtable');
  assert.deepEqual(s.names(), ['Celeste', 'Celeste', 'Hades']); assert.equal(s.rows.get('rec1').Hours, 1); assert.equal(s.rows.get('recMine').Hours, 5);
  assert.equal(two.r.status('airtable').pending, 0);
});

test('games it won’t take hold up no others, and what is wrong is said plainly', async () => {
  const s = net(); s.no = 'Bad'; const { add, r } = start(s); r.configure('airtable', { config: CONFIG, on: true });
  add('Bad', { minutes: 60 }); await assert.rejects(r.send('airtable'), /did not accept these games: No room$/);
  for (let i = 0; i < 15; i++) add(`Fine ${i}`, { minutes: 60 }); await r.send('airtable'); assert.ok(s.rows.size >= 5); assert.ok(r.status('airtable').pending >= 1);
  assert.throws(() => r.configure('airtable', { config: { ...CONFIG, base: 'https://airtable.com/shrabc' } }), /not a link to an Airtable base/);
  await assert.rejects(r.test('airtable', { ...CONFIG, token: 'no' }), /turned down the sign-in/);
  await assert.rejects(r.test('airtable', { token: 'patT', base: 'appZZZZZZZZZZZZZZ' }), /can’t open that base/);
  s.tables[0].fields = s.tables[0].fields.filter((f) => f.name !== 'Vestigo ID'); await assert.rejects(r.send('airtable'), /lost its “Vestigo ID” column/);
});

test('whatever it answers, every game has one row in the end', async () => {
  await damaged(async (spoil, what) => {
    const s = net(); const { db, add, r } = start(s); const a = add('A', { minutes: 60 }); for (let i = 0; i < 12; i++) add(`G${i}`, { minutes: 60 });
    r.configure('airtable', { config: CONFIG, on: true }); r.fetch = spoil(s.fetch);
    await r.send('airtable').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    db.prepare("UPDATE games SET status = 'dropped' WHERE id = ?").run(a);
    r.fetch = s.fetch; await r.send('airtable'); assert.equal(s.rows.size, 13, what); assert.equal(r.status('airtable').pending, 0, what);
    assert.equal([...s.rows.values()].find((f) => f.Name === 'A').Status, 'Dropped', what);
  });
});
