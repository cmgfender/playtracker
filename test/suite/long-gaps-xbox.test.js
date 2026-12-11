// The iPhone app not opened for days, weeks or months (on-device mode syncs only when it is opened
// or background refresh runs). Real-world expectations:
//  - someone who plays every evening and opens the app every 2-3 days keeps their streak and every
//    day of play, and is not asked about each short gap
//  - a week or more is asked about ("Which days?"), as GameTrack does after 4 days
//  - several games of one gap don't pile onto the same days (at most 12 h a day between them)
//  - minutes always add up (nothing lost, nothing counted twice)
// Xbox through a fake OpenXBL, timezone America/New_York.
import './helpers/sync-gaps-tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN, DAY, clock, FakeXbl, setup, unbalanced, badRollups, futureSessions } from './helpers/xbox-sync-harness.js';

const at = (y, mo, d, h, m = 0) => new Date(y, mo - 1, d, h, m).getTime();

async function sane(h) {
  await h.get('/health');
  assert.deepEqual(unbalanced(h.db), [], 'sessions add up to the lifetime total');
  assert.deepEqual(badRollups(h.db), [], 'rollups equal their sessions');
  assert.deepEqual(futureSessions(h.db), [], 'nothing in the future');
}
async function days(h) {
  await h.get('/health');
  return h.db.prepare('SELECT day, ROUND(SUM(minutes)) m FROM play_days WHERE estimated = 0 GROUP BY day ORDER BY day').all();
}
async function linked(start, games = ['1001']) {
  const h = await setup({ now: start });
  const x = new FakeXbl();
  for (const g of games) x.title(g, { name: `Game ${g}`, minutes: 1000, lastPlayed: start - 7 * DAY });
  const acc = await h.link(x);
  await h.sync(acc.id);
  return { h, x, acc };
}

for (const every of [2, 3]) {
  test(`plays every evening, opens the app every ${every} days: streak and days played kept, not asked`, async () => {
    const { h, x, acc } = await linked(at(2026, 10, 1, 9));
    try {
      for (let d = 1; d <= 21; d++) {
        x.play('1001', { end: at(2026, 10, d, 21), minutes: 60 });
        if (d % every === 0 || d === 21) { clock.set(at(2026, 10, d, 22)); await h.sync(acc.id); }
      }
      await sane(h);
      const s = await h.get('/stats?range=30d&group=day');
      assert.equal(s.streaks.current, 21);
      assert.equal(s.days_played, 21);
      assert.equal((await h.get('/which-days')).items.length, 0, 'short gaps are not asked about on Home');
      assert.ok((await h.get('/which-days?all=1')).items.length > 0, 'but they can still be answered');
    } finally { await h.close(); }
  });
}

test('a week without opening the app is asked about', async () => {
  const { h, x, acc } = await linked(at(2026, 10, 1, 9));
  try {
    for (let d = 1; d <= 7; d++) x.play('1001', { end: at(2026, 10, d, 21), minutes: 60 });
    clock.set(at(2026, 10, 8, 9));
    await h.sync(acc.id);
    await sane(h);
    const q = await h.get('/which-days');
    assert.equal(q.items.length, 1);
    assert.equal(q.items[0].minutes, 420);
  } finally { await h.close(); }
});

test('three games played one after another in a 10-day gap: at most 12 h a day between them', async () => {
  const { h, x, acc } = await linked(at(2026, 10, 1, 9), ['1001', '1002', '1003']);
  try {
    for (const [g, first] of [['1001', 2], ['1002', 5], ['1003', 8]]) for (let d = first; d < first + 3; d++) x.play(g, { end: at(2026, 10, d, 22), minutes: 600 });
    clock.set(at(2026, 10, 12, 9));
    await h.sync(acc.id);
    await sane(h);
    const d = await days(h);
    assert.equal(d.reduce((a, r) => a + r.m, 0), 5400);
    assert.ok(Math.max(...d.map((r) => r.m)) <= 720, `no day over 12 h: ${JSON.stringify(d)}`);
  } finally { await h.close(); }
});

test('a month away: spread over about one day in three, asked once, totals kept', async () => {
  const { h, x, acc } = await linked(at(2026, 10, 1, 9));
  try {
    for (let d = 3; d <= 30; d += 3) x.play('1001', { end: at(2026, 10, 1 + d, 22), minutes: 120 });
    clock.set(at(2026, 11, 2, 9));
    await h.sync(acc.id);
    await sane(h);
    const d = await days(h);
    assert.ok(d.length >= 8 && d.length <= 16, `10 evenings, shown on ${d.length} days`);
    assert.equal((await h.get('/which-days')).items.length, 1);
  } finally { await h.close(); }
});
