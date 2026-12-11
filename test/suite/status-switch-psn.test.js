// PlayStation and a status switched on the iPhone (iCloud mode). Sony stamps "last played" at the
// end of a session and counts launches; presence (basicPresences) only while the app is open.
// The rules: test/suite/status-switch.test.js.
import './helpers/psn-custom-tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, HOUR, local, clock, installFetch, restoreFetch, usePsn, FakePSN, psnTitle, NPSSO, startApp, invariantViolations, rollupViolations, futureSessions } from './helpers/psn-custom-harness.js';
import { statusDisagreements, minutesOf } from './helpers/status-checks.js';

before(() => { clock.install(); installFetch(); });
after(() => { restoreFetch(); clock.restore(); });
const ASTRO = 'PPSA1_00';

async function psn(tc) {
  clock.set(local(2026, 11, 2, 9));
  const t = await startApp(); tc.after(() => t.close());
  const p = usePsn(new FakePSN());
  p.add(psnTitle({ id: ASTRO, name: 'Astro Run', minutes: 600, first: Date.now() - 100 * DAY, last: Date.now() - 9 * DAY, count: 12 }));
  const acc = (await t.api('POST', '/accounts', { platform: 'psn', name: 'PS5', config: { npsso: NPSSO }, sync: false })).body;
  await t.syncNow(acc.id);
  const gid = t.db.prepare('SELECT game_id FROM entries WHERE ext_id = ?').get(ASTRO).game_id;
  const get = async (path) => { const r = await t.api('GET', path); assert.equal(r.status, 200, `${path}: ${r.text}`); return r.body; };
  const status = async (st) => { const r = await t.api('PATCH', `/games/${gid}`, { status: st }); assert.equal(r.status, 200, r.text); return r.body; };
  const dates = async () => (await get(`/games/${gid}`)).dates;
  const check = async (label) => {
    await get('/health');
    assert.deepEqual(invariantViolations(t.db), [], `${label}: totals`);
    assert.deepEqual(rollupViolations(t.db), [], `${label}: rollups`);
    assert.deepEqual(futureSessions(t.db), [], `${label}: future`);
    assert.deepEqual(await statusDisagreements(t.db, get, { years: [2026] }), [], label);
  };
  const poll = () => t.sync.pollPresence(t.sync.account(acc.id));
  return { t, p, acc, gid, get, status, dates, check, poll };
}

test('PlayStation: beaten at 10 PM, marked from the phone, synced next morning - dated that evening', async (tc) => {
  const { t, p, acc, status, dates, check } = await psn(tc);
  p.play(ASTRO, { minutes: 120, end: local(2026, 11, 12, 22) });
  clock.set(local(2026, 11, 12, 22, 10));
  await status('beaten');
  assert.equal((await dates()).beaten.on, '2026-10-24', 'only the old last play was known');
  clock.set(local(2026, 11, 13, 8)); await t.syncNow(acc.id);
  assert.equal((await dates()).beaten.on, '2026-11-12');
  await check('restamped');
});

test('PlayStation: app open while playing (presence), Dropped mid-session, left, a week of play, then back: Playing again', async (tc) => {
  const { t, p, acc, gid, status, dates, check, poll } = await psn(tc);
  p.playing = [{ id: ASTRO, title: 'Astro Run' }];
  for (let x = local(2026, 11, 3, 20); x <= local(2026, 11, 3, 21); x += 5 * 60_000) { clock.set(x); await poll(); }
  await status('dropped');
  assert.equal((await dates()).dropped.on, '2026-11-03');
  // app gone; the session ends at 10 PM; then three evenings over the week
  p.play(ASTRO, { minutes: 120, end: local(2026, 11, 3, 22) });
  p.playing = [];
  for (const d of [5, 7, 9]) p.play(ASTRO, { minutes: 60, end: local(2026, 11, d, 21) });
  clock.set(local(2026, 11, 10, 9));
  const mins = minutesOf(t.db)[gid];
  await t.syncNow(acc.id); await poll();
  assert.equal(minutesOf(t.db)[gid], mins + 300);
  assert.equal((await dates()).dropped.on, '2026-11-03', 'later play never moves a drop');
  await check('back after a week');
  // you're back into it: Playing; the drop stays history (the game page shows it), Dropped only now on no page
  await status('playing');
  assert.equal((await t.api('GET', '/still-playing')).body.items.length, 0);
  await check('playing again');
});
