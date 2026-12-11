// PlayStation and days without a sync: the launch counter says how many sittings, not when. Over a
// gap it says about how many days had play, and the lump is spread and asked about like any other
// (it used to become sittings with a month-long window, shown as a little play on every day).
import './helpers/psn-custom-tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { HOUR, DAY, local, clock, installFetch, restoreFetch, usePsn, FakePSN, psnTitle, NPSSO, startApp, invariantViolations, rollupViolations, futureSessions } from './helpers/psn-custom-harness.js';

before(() => { clock.install(); installFetch(); });
after(() => { restoreFetch(); clock.restore(); });
const T0 = local(2026, 10, 1, 9, 0);

async function monthAway(tc, launchesEach) {
  clock.set(T0);
  const t = await startApp(); tc.after(() => t.close());
  const psn = usePsn(new FakePSN());
  psn.add(psnTitle({ id: 'PPSA1_00', name: 'Astro Run', minutes: 600, first: T0 - 100 * DAY, last: T0 - 9 * DAY, count: 12 }));
  const acc = (await t.api('POST', '/accounts', { platform: 'psn', name: 'PS5', config: { npsso: NPSSO }, sync: false })).body;
  await t.syncNow(acc.id);
  const evenings = [];
  for (let d = 3; d <= 30; d += 3) evenings.push(local(2026, 10, 1 + d, 20, 0));
  evenings.forEach((e, i) => { clock.set(e + 2 * HOUR); psn.play('PPSA1_00', { minutes: 120, launches: launchesEach(i), end: e + 2 * HOUR }); });
  clock.set(local(2026, 11, 2, 9, 0));
  await t.syncNow(acc.id);
  await t.api('GET', '/health');
  assert.deepEqual(invariantViolations(t.db), []);
  assert.deepEqual(rollupViolations(t.db), []);
  assert.deepEqual(futureSessions(t.db), []);
  const days = t.db.prepare('SELECT day, SUM(minutes) m FROM play_days WHERE estimated = 0 GROUP BY day').all();
  const q = (await t.api('GET', '/which-days')).body.items;
  return { days, q };
}

test('a month away with 10 launches: about 10 days of play, asked about', async (tc) => {
  const { days, q } = await monthAway(tc, () => 1);
  assert.ok(days.length >= 9 && days.length <= 11, `10 evenings, shown on ${days.length} days`);
  assert.equal(Math.round(days.reduce((a, d) => a + d.m, 0)), 1200);
  assert.equal(q.length, 1);
  assert.equal(q[0].minutes, 1200);
});

test('a month away with one launch (a game left in rest mode): spread and asked, not one 20-hour sitting', async (tc) => {
  const { days, q } = await monthAway(tc, (i) => (i === 0 ? 1 : 0));
  assert.ok(days.length > 1);
  assert.ok(Math.max(...days.map((d) => d.m)) <= 600);
  assert.equal(q.length, 1);
});
