// Days between syncs. The iPhone's on-device mode syncs when the app is opened and when iOS lets
// background refresh run, and live presence only runs while the app is open; a server that was
// off for a few days is the same. A platform then reports one lump of minutes for the whole gap.
//
// Real-world expectations (not the engine's design):
//  - a lump over several days is never piled onto one day: it is spread over the days of the gap
//  - it is asked about ("Which days did you play?", like GameTrack's split): the answer puts
//    exactly those minutes on those days; it can be previewed and undone; asked once
//  - a normal daily sync, or play that live presence saw, is never asked about
//
// Xbox through a fake OpenXBL (helpers/xbox-sync-harness.js), timezone America/New_York.
import './helpers/sync-gaps-tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN, HOUR, DAY, clock, FakeXbl, device, setup, unbalanced, badRollups, futureSessions } from './helpers/xbox-sync-harness.js';

const at = (d, h, m = 0) => new Date(2026, 10, d, h, m).getTime(); // November 2026, local time
const key = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const MON = 2; const TUE = 3; const WED = 4; const THU = 5; const FRI = 6; const SAT = 7;

async function invariants(h, label = '') {
  await h.get('/health'); // a request flushes pending rollups
  assert.deepEqual(unbalanced(h.db), [], `${label} sessions add up to the lifetime total`);
  assert.deepEqual(badRollups(h.db), [], `${label} per-day rollups equal their sessions`);
  assert.deepEqual(futureSessions(h.db), [], `${label} nothing in the future`);
}

/** Tracked minutes per local day (what charts and "today" show). */
async function days(h) {
  await h.get('/health');
  const out = {};
  for (const r of h.db.prepare('SELECT day, SUM(minutes) m FROM play_days WHERE estimated = 0 GROUP BY day ORDER BY day').all()) out[r.day] = Math.round(r.m);
  return out;
}

/** Linked Monday 9 AM with Halo at 1000 min (last played a week before). */
async function linked() {
  const h = await setup({ now: at(MON, 9) });
  const x = new FakeXbl();
  x.title('1001', { name: 'Halo Infinite', minutes: 1000, lastPlayed: at(MON, 9) - 7 * DAY });
  const acc = await h.link(x);
  await h.sync(acc.id);
  return { h, x, acc };
}

/** Played with the app closed (no presence): each [day, startHour, minutes]. */
function playClosed(x, plays) {
  for (const [d, hr, m] of plays) x.play('1001', { end: at(d, hr) + m * MIN, minutes: m });
}

const EVENINGS = [[MON, 20, 90], [TUE, 20, 90], [WED, 20, 90], [THU, 20, 90]];

test('4 evenings of 90 min, app opened Friday: spread over the days, never piled onto Thursday', async () => {
  const { h, x, acc } = await linked();
  try {
    playClosed(x, EVENINGS);
    clock.set(at(FRI, 8));
    await h.sync(acc.id);
    await invariants(h);
    const d = await days(h);
    const total = Object.values(d).reduce((a, b) => a + b, 0);
    assert.equal(total, 360);
    assert.ok(Object.keys(d).length >= 3, `played on 4 days, shown on ${JSON.stringify(d)}`);
    assert.ok(Math.max(...Object.values(d)) <= 180, `no day holds more than half the lump: ${JSON.stringify(d)}`);
    assert.ok(!d[key(at(FRI, 12))], 'nothing on Friday (the sync day)');
    assert.ok(Object.keys(d).every((k) => k >= key(at(MON, 12)) && k <= key(at(THU, 12))), 'only inside the gap, up to the last-played day');
  } finally { await h.close(); }
});

test('the gap is asked about; the answer puts exactly those minutes on those days', async () => {
  const { h, x, acc } = await linked();
  try {
    playClosed(x, EVENINGS);
    clock.set(at(FRI, 8));
    await h.sync(acc.id);
    const q = await h.get('/which-days');
    assert.equal(q.items.length, 1, 'one lump to ask about');
    const it = q.items[0];
    assert.equal(it.title, 'Halo Infinite');
    assert.equal(it.minutes, 360);
    assert.equal(it.platform, 'xbox');
    assert.deepEqual(it.days.map((x) => x.day), [MON, TUE, WED, THU].map((n) => key(at(n, 12))), 'the days from the last sync to the last-played day');
    assert.equal(it.days.reduce((a, x) => a + x.minutes, 0), 360, 'the guess shown adds up to the lump');
    const g = await h.get(`/games/${it.game_id}`);
    assert.equal(g.which_days?.length, 1, 'the game page offers it too');

    const answer = Object.fromEntries([MON, TUE, WED, THU].map((n) => [key(at(n, 12)), 90]));
    const pre = await h.post('/which-days?dry_run=true', { key: it.key, days: answer });
    assert.equal(pre.status, 200, pre.text);
    assert.equal(pre.body.dry_run, true);
    assert.equal((await h.get('/which-days')).items.length, 1, 'a preview changes nothing');

    const r = await h.post('/which-days', { key: it.key, days: answer });
    assert.equal(r.status, 200, r.text);
    await invariants(h, 'answered');
    assert.deepEqual(await days(h), answer, 'exactly the days given');
    assert.deepEqual((await h.get('/which-days')).items, [], 'answered: not asked again');
    // the Thursday sitting ended at the last-played time
    const thu = h.db.prepare("SELECT * FROM sessions WHERE kind = 'play' AND ended_at = ?").get(at(THU, 21, 30));
    assert.ok(thu, 'the last day keeps its real end time');

    await h.post(`/changes/${r.body.change.id}/undo`, {});
    await invariants(h, 'undone');
    assert.equal((await h.get('/which-days')).items.length, 1, 'undo brings the question back');
    // a later, ordinary day: synced next morning, never asked
    x.play('1001', { end: at(FRI, 21), minutes: 60 });
    clock.set(at(SAT, 8));
    await h.sync(acc.id);
    assert.equal((await h.get('/which-days')).items.length, 1, 'only the old gap is asked about');
  } finally { await h.close(); }
});

test('1 h Monday and 1 h Thursday: asked (even though it fits one sitting), answered exactly', async () => {
  const { h, x, acc } = await linked();
  try {
    playClosed(x, [[MON, 20, 60], [THU, 20, 60]]);
    clock.set(at(FRI, 8));
    await h.sync(acc.id);
    const q = await h.get('/which-days');
    assert.equal(q.items.length, 1);
    const ans = { [key(at(MON, 12))]: 60, [key(at(THU, 12))]: 60 };
    const r = await h.post('/which-days', { key: q.items[0].key, days: ans });
    assert.equal(r.status, 200, r.text);
    await invariants(h);
    assert.deepEqual(await days(h), ans);
  } finally { await h.close(); }
});

test('"it\'s right": the guess is kept and not asked again', async () => {
  const { h, x, acc } = await linked();
  try {
    playClosed(x, EVENINGS);
    clock.set(at(FRI, 8));
    await h.sync(acc.id);
    const before = await days(h);
    const q = await h.get('/which-days');
    const r = await h.post('/which-days', { key: q.items[0].key, answer: 'keep' });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(await days(h), before);
    assert.deepEqual((await h.get('/which-days')).items, []);
    await invariants(h);
  } finally { await h.close(); }
});

test('answers that do not fit are refused', async () => {
  const { h, x, acc } = await linked();
  try {
    playClosed(x, EVENINGS);
    clock.set(at(FRI, 8));
    await h.sync(acc.id);
    const k = (await h.get('/which-days')).items[0].key;
    const bad = [
      { key: k, days: { [key(at(MON, 12))]: 100 } }, // not the whole lump
      { key: k, days: { [key(at(MON, 12))]: 300, [key(at(FRI, 12))]: 60 } }, // after the last play
      { key: k, days: { [key(at(MON, 12) - 2 * DAY)]: 360 } }, // before the last sync
      { key: k, days: { [key(at(MON, 12))]: -60, [key(at(TUE, 12))]: 420 } },
      { key: 'nope', days: { [key(at(MON, 12))]: 360 } },
    ];
    for (const b of bad) {
      const r = await h.post('/which-days', b);
      assert.ok(r.status === 400 || r.status === 404, `${JSON.stringify(b)} -> ${r.status}`);
    }
    // Monday's part of the gap starts at the 9 AM sync: 15 h fit there, not 16
    const r = await h.post('/which-days', { key: k, days: { [key(at(MON, 12))]: 15 * 60 + 1 } });
    assert.equal(r.status, 400);
    assert.equal((await h.get('/which-days')).items.length, 1, 'still asked');
    await invariants(h);
  } finally { await h.close(); }
});

test('5 h every day for 4 days: no day over 10 h, every day gets play', async () => {
  const { h, x, acc } = await linked();
  try {
    playClosed(x, [[MON, 17, 300], [TUE, 17, 300], [WED, 17, 300], [THU, 17, 300]]);
    clock.set(at(FRI, 8));
    await h.sync(acc.id);
    await invariants(h);
    const d = await days(h);
    assert.equal(Object.values(d).reduce((a, b) => a + b, 0), 1200);
    assert.ok(Math.max(...Object.values(d)) <= 600, JSON.stringify(d));
    assert.ok(Object.keys(d).length >= 4, JSON.stringify(d));
    assert.equal((await h.get('/which-days')).items.length, 1);
  } finally { await h.close(); }
});

test('a daily sync (the server, or the app opened every day) is never asked about', async () => {
  const { h, x, acc } = await linked();
  try {
    for (const [d, hr, m] of EVENINGS) {
      x.play('1001', { end: at(d, hr) + m * MIN, minutes: m });
      clock.set(at(d + 1, 8));
      await h.sync(acc.id);
    }
    await invariants(h);
    assert.deepEqual(await days(h), Object.fromEntries([MON, TUE, WED, THU].map((n) => [key(at(n, 12)), 90])));
    assert.deepEqual((await h.get('/which-days')).items, []);
  } finally { await h.close(); }
});

test('play that live presence saw (app open on Tuesday) stays exact; the rest is spread and asked', async () => {
  const { h, x, acc } = await linked();
  try {
    x.play('1001', { end: at(MON, 21, 30), minutes: 90 });
    // Tuesday the app was open: presence watched 20:00-21:30
    const halo = device('XboxSeries', { id: '1001', name: 'Halo Infinite', placement: 'Full', state: 'Active' });
    await h.presenceSpan(x, acc.id, [halo], at(TUE, 20), at(TUE, 21, 30) - 5 * MIN);
    x.play('1001', { end: at(TUE, 21, 30), minutes: 90 });
    x.play('1001', { end: at(WED, 21, 30), minutes: 90 });
    x.play('1001', { end: at(THU, 21, 30), minutes: 90 });
    clock.set(at(FRI, 8));
    await h.sync(acc.id);
    await invariants(h);
    const d = await days(h);
    const tue = d[key(at(TUE, 12))] || 0;
    assert.ok(tue >= 85 && tue <= 105, `Tuesday is what presence saw (90), got ${tue}: ${JSON.stringify(d)}`);
    assert.ok(Math.max(...Object.values(d)) <= 180, JSON.stringify(d));
    const q = await h.get('/which-days');
    assert.equal(q.items.length, 1);
    assert.equal(q.items[0].minutes + tue, 360, 'only what presence did not see is asked about');
  } finally { await h.close(); }
});

test('random gaps (2-14 days, any evenings): sound guesses, and the true days once answered', async () => {
  let seed = Number(process.env.GAP_SEED || 20261208);
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let life = 0; life < 12; life++) {
    const { h, x, acc } = await linked();
    try {
      const gapDays = 2 + Math.floor(rnd() * 13);
      const truth = {};
      let last = null;
      for (let d = 0; d < gapDays; d++) {
        if (rnd() < 0.45) continue;
        const m = 15 * (1 + Math.floor(rnd() * 16)); // 15 min to 4 h
        const start = at(MON + d, 18 + Math.floor(rnd() * 2));
        x.play('1001', { end: start + m * MIN, minutes: m });
        truth[key(start)] = (truth[key(start)] || 0) + m;
        last = start + m * MIN;
      }
      clock.set(at(MON + gapDays, 8));
      await h.sync(acc.id);
      await invariants(h, `life ${life}`);
      const total = Object.values(truth).reduce((a, b) => a + b, 0);
      const d = await days(h);
      const label = `life ${life}: truth ${JSON.stringify(truth)} guess ${JSON.stringify(d)}`;
      assert.equal(Object.values(d).reduce((a, b) => a + b, 0), total, label);
      if (!total) continue;
      assert.ok(Object.keys(d).every((k) => k >= key(at(MON, 12)) && k <= key(last - 1)), `inside the gap, never after the last play: ${label}`);
      assert.ok(d[key(last - 1)] > 0, `the last-played day has play: ${label}`);
      assert.ok(Object.values(d).every((m) => m <= 600), `no day over 10 h: ${label}`);
      // (all=1: a gap shorter than 3 and a half days is not asked about on Home, but can be answered)
      const q = (await h.get('/which-days?all=1')).items;
      if (total < 30) { assert.equal(q.length, 0, label); continue; }
      assert.equal(q.length, 1, label);
      const r = await h.post('/which-days', { key: q[0].key, days: truth });
      assert.equal(r.status, 200, `${label} ${r.text}`);
      await invariants(h, `life ${life} answered`);
      assert.deepEqual(await days(h), truth, `answered: exactly the true days. ${label}`);
    } finally { await h.close(); }
  }
});
