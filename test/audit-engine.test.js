// Release audit, engine area (Dec 11 2026): each test turns one finding's repro into a regression test.
// ENGINE-n refers to /release-audit/results-engine.md; WEB-n to the web area's results.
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

test('ENGINE-2: sessions never add up to more than the platform total after presence saw part of the play', async () => {
  const h = await fresh('2026-02-03T14:30:00Z');
  const acc = (await h.post('/accounts', { platform: 'custom', name: 'Xbox', config: {} })).id;
  const at = async (iso, p, body) => { clock.set(T(iso)); return h.post(`/accounts/${acc}/${p}`, body); };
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
  assert.equal(e.s, e.t, 'sessions add up to the platform total');
});

test('ENGINE-5: a wall clock stepping back does not make the request spacer wait for the step', async () => {
  const { spacer } = await import('../src/providers/http.js');
  clock.install(T('2025-03-01T12:00:00Z'));
  const gap = spacer(50);
  await gap();
  clock.advance(-3_600_000); // NTP correction, a resumed VM, a phone's clock set by hand
  const t0 = performance.now();
  const r = await Promise.race([gap().then(() => 'ok'), new Promise((res) => setTimeout(() => res('stuck'), 2000))]);
  assert.equal(r, 'ok', 'the next call goes out after the usual gap');
  assert.ok(performance.now() - t0 < 1000);
  // and it still spaces calls
  const t1 = performance.now(); await gap(); await gap();
  assert.ok(performance.now() - t1 >= 40, 'still one call per gap');
});
