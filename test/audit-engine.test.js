// Release audit (Dec 11) engine fixes that need a fake clock: this file replaces Date for its own process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

const RealDate = globalThis.Date;
let now = RealDate.parse('2026-02-03T14:30:00Z');
class ClockDate extends RealDate {
  constructor(...a) { if (a.length === 0) super(now); else super(...a); }
  static now() { return now; }
}
globalThis.Date = ClockDate;
after(() => { globalThis.Date = RealDate; });
const T = (iso) => RealDate.parse(iso);
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

async function start() {
  const inst = createApp({ dbFile: ':memory:', log: quiet, scheduler: false, password: '' });
  await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
  const api = `http://127.0.0.1:${inst.server.address().port}/api/v1`;
  const post = async (p, body) => { const r = await fetch(api + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  return { inst, db: inst.app.db, post, stop: () => { inst.server.closeAllConnections?.(); inst.close(); } };
}

test('ENGINE-2: sessions never add up to more than the platform total (fuzz seeds 302/311/315)', async () => {
  const h = await start();
  try {
    const acc = (await h.post('/accounts', { platform: 'custom', name: 'Xbox', config: {} })).body.id;
    const at = (iso, p, body) => { now = T(iso); return h.post(`/accounts/${acc}/${p}`, body); };
    const G = (m, lp) => ({ games: [{ id: 'x0', title: 'Halo 3', playtime_minutes: m, ...(lp ? { last_played_at: T(lp) } : {}) }] });
    const P = (on) => ({ playing: on ? [{ id: 'x0', title: 'Halo 3' }] : [], interval_sec: 300 });
    await at('2026-02-03T14:30:00Z', 'report', G(1560));
    await at('2026-02-25T14:30:00Z', 'presence', P(true));
    await at('2026-02-25T14:35:00Z', 'presence', P(false));
    await at('2026-02-25T14:35:00Z', 'report', G(1560, '2026-02-25T14:35:00Z'));
    await at('2026-02-25T14:45:00Z', 'report', G(1560));
    for (const t of ['12:45', '12:50', '12:55']) await at(`2026-02-26T${t}:00Z`, 'presence', P(true));
    await at('2026-02-26T13:00:00Z', 'presence', P(false));
    await at('2026-02-26T13:00:00Z', 'report', G(1778, '2026-02-26T12:00:00Z'));
    const e = h.db.prepare('SELECT e.playtime_min t, (SELECT SUM(minutes) FROM sessions s WHERE s.entry_id = e.id) s FROM entries e').get();
    assert.equal(e.s, e.t);
  } finally { h.stop(); }
});

test('ENGINE-1: a restore from the JSON export keeps undated history undated, out of tracked weeks', async () => {
  now = T('2025-02-01T17:00:00Z');
  const a = await start();
  let exp;
  try {
    const acc = (await a.post('/accounts', { platform: 'custom', name: 'Xbox', config: {} })).body.id;
    await a.post(`/accounts/${acc}/report`, { games: [{ id: 's', title: 'Sea of Thieves', playtime_minutes: 2400 }] });
    now = T('2025-03-21T02:00:00Z');
    await a.post(`/accounts/${acc}/report`, { games: [{ id: 's', title: 'Sea of Thieves', playtime_minutes: 2490, last_played_at: T('2025-03-21T01:00:00Z') }] });
    exp = await (await fetch(`http://127.0.0.1:${a.inst.server.address().port}/api/v1/export`)).text();
  } finally { a.stop(); }
  now = T('2025-03-21T13:00:00Z');
  const b = await start();
  try {
    const r = await fetch(`http://127.0.0.1:${b.inst.server.address().port}/api/v1/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: exp });
    assert.equal(r.status, 200);
    const dated = b.db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE source = 'inferred' AND kind != 'baseline'").get().m;
    const undated = b.db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE kind = 'baseline'").get().m;
    assert.equal(dated, 0, 'no history dated into tracked weeks');
    assert.equal(undated, 2400);
  } finally { b.stop(); }
});

test('ENGINE-10: re-dating all history lets the server answer meanwhile, and dates it exactly as before', async () => {
  const { seedDemo } = await import('../src/demo.js');
  const { reinferPending, reinferPendingAsync } = await import('../src/services/inference.js');
  const { flushRollups } = await import('../src/services/rollup.js');
  const inferred = (x) => JSON.stringify(x.db.prepare("SELECT entry_id, kind, minutes, window_start, window_end, confidence, basis FROM sessions WHERE source = 'inferred' ORDER BY entry_id, id").all());
  const a = await fresh('2026-12-11T17:00:00Z'); seedDemo(a.db);
  const b = await fresh('2026-12-11T17:00:00Z'); seedDemo(b.db);
  for (const x of [a, b]) { x.db.prepare('UPDATE entries SET inferred_v = 0 WHERE baseline_min > 0').run(); flushRollups(x.db); }
  const n = reinferPending(a.db, {}); flushRollups(a.db);
  let turns = 0; let done = false;
  const tick = () => { if (!done) { turns++; setImmediate(tick); } };
  setImmediate(tick);
  const m = await reinferPendingAsync(b.db, { sliceMs: 0 });
  done = true;
  assert.equal(m, n);
  assert.ok(turns >= n - 1, `other work ran between entries (${turns} turns for ${n} entries)`);
  assert.equal(inferred(b), inferred(a), 'the same history, row for row');
  // the route: answers, and a request made meanwhile is answered too
  const p = b.post('/history/reinfer', {});
  const life = await b.get('/stats/lifetime');
  assert.ok(life.total_minutes > 0);
  assert.equal((await p).entries, n);
  assert.equal(inferred(b), inferred(a));
});
