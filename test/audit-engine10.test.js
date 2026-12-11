// Release audit (Dec 11) ENGINE-10: re-dating all history a slice at a time keeps the server answering.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, startApp, guardNetwork, restoreNetwork } from './suite/helpers/sessions-stats-harness.js';

guardNetwork();
const apps = [];
after(async () => { for (const h of apps) await h.close(); clock.uninstall(); restoreNetwork(); });
const T = (iso) => Date.parse(iso);
async function fresh(at) {
  clock.install(T(at));
  const h = await startApp();
  apps.push(h);
  return h;
}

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
