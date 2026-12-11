// Steam and days without a sync: playtime_2weeks says how much of a lump is from the last 14 days,
// and the iPhone app opened again after a trip (offline opens) syncs straight away.
import './helpers/steam-sync-tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, local, dayKey, clock, installFetch, restoreFetch, useExternal, FakeSteam, startApp, totalsMismatch } from './helpers/steam-sync-harness.js';

before(() => { clock.install(); installFetch(); });
after(() => { restoreFetch(); clock.restore(); });

test('a month away: the 2-week minutes stay in the last 2 weeks, the rest before', async () => {
  clock.set(local(2026, 10, 1, 9));
  const s = new FakeSteam(); useExternal(s);
  s.game(620, { name: 'Portal 2', playtime_forever: 1000, rtime_last_played: Math.floor((Date.now() - 9 * DAY) / 1000) });
  const h = await startApp();
  try {
    const acc = await h.link();
    for (let d = 2; d <= 6; d++) s.play(620, { start: local(2026, 10, d, 20), minutes: 120 });
    for (let d = 25; d <= 26; d++) s.play(620, { start: local(2026, 10, d, 20), minutes: 60 });
    s.game(620, { playtime_2weeks: 120 });
    clock.set(local(2026, 11, 1, 9));
    await h.syncNow(acc.id);
    await h.api.get('/health');
    assert.deepEqual(totalsMismatch(h.db), []);
    const d = h.db.prepare('SELECT day, SUM(minutes) m FROM play_days WHERE estimated = 0 GROUP BY day').all();
    const cut = dayKey(Date.now() - 14 * DAY);
    const recent = d.filter((r) => r.day > cut).reduce((a, r) => a + r.m, 0);
    assert.equal(Math.round(recent), 120, `Steam says 120 minutes in the last 14 days: ${JSON.stringify(d)}`);
    assert.equal(Math.round(d.reduce((a, r) => a + r.m, 0)), 720);
  } finally { await h.close(); }
});

test('opened with no network on a trip, then online: the next open syncs at once', async () => {
  clock.set(local(2026, 10, 1, 9));
  const s = new FakeSteam(); useExternal(s);
  s.game(620, { name: 'Portal 2', playtime_forever: 1000, rtime_last_played: Math.floor((Date.now() - 9 * DAY) / 1000) });
  const h = await startApp({ scheduler: true, backgroundEnrichment: true });
  try {
    const acc = await h.link();
    for (let d = 2; d <= 6; d++) {
      clock.set(local(2026, 10, d, 12));
      for (let i = 0; i < 6; i++) s.failNext('owned', { network: 'ENOTFOUND' });
      await h.sync.syncDue(); await h.settle();
    }
    s.queued = {}; // back online
    clock.set(local(2026, 10, 6, 14));
    const before = h.db.prepare('SELECT COUNT(*) n FROM syncs WHERE account_id = ?').get(acc.id).n;
    await h.sync.syncDue(); await h.settle();
    const last = h.db.prepare('SELECT status FROM syncs WHERE account_id = ? ORDER BY id DESC LIMIT 1').get(acc.id);
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM syncs WHERE account_id = ?').get(acc.id).n, before + 1);
    assert.equal(last.status, 'ok');
  } finally { await h.close(); }
});

test('an account the platform refuses still backs off when the app is opened', async () => {
  clock.set(local(2026, 10, 1, 9));
  const s = new FakeSteam(); useExternal(s);
  s.game(620, { name: 'Portal 2', playtime_forever: 1000 });
  const h = await startApp({ scheduler: true, backgroundEnrichment: true });
  try {
    const acc = await h.link();
    for (let d = 2; d <= 4; d++) {
      clock.set(local(2026, 10, d, 12));
      for (let i = 0; i < 6; i++) s.failNext('owned', { status: 500, body: { error: 'down' } });
      await h.sync.syncDue(); await h.settle();
    }
    clock.set(local(2026, 10, 4, 12, 20));
    const before = h.db.prepare('SELECT COUNT(*) n FROM syncs WHERE account_id = ?').get(acc.id).n;
    await h.sync.syncDue(); await h.settle();
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM syncs WHERE account_id = ?').get(acc.id).n, before, 'waits out its back-off');
  } finally { await h.close(); }
});
