// Xbox sometimes answers without a game's minutes (no MinutesPlayed, or one with no value) and
// gives them again later. Play seen meanwhile is recorded at a guessed length. Once the real
// total is back, the guesses are fitted to it: hours never stay above what Xbox counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, FakeXbl, HOUR, T0, clock, setup, unbalanced } from './helpers/xbox-sync-harness.js';

const guessed = (h, id) => h.sessions(id).filter((s) => /^Length estimated/.test(s.note || ''));

async function library(h, opts = {}) {
  const x = new FakeXbl(opts);
  x.title('1', { name: 'Forza Horizon 5', minutes: 600, lastPlayed: T0 - 5 * DAY });
  x.title('2', { name: 'Halo Infinite', minutes: 60, lastPlayed: T0 - 9 * DAY });
  const acc = await h.link(x);
  await h.sync(acc.id);
  return { x, acc, entry: () => h.entry(acc.id, '1') };
}
/** A day on: played for `minutes`, and Xbox answers with `reply` (its total, or 'absent' / 'novalue'). */
async function playDay(h, x, acc, reply) {
  clock.advance(DAY);
  x.title('1', { minutes: reply, lastPlayed: Date.now() - 2 * HOUR });
  await h.sync(acc.id);
}
/** Quiet days until the weekly recheck has asked for the title again. */
async function quietDays(h, acc, days = 8) {
  for (let i = 0; i < days; i++) { clock.advance(DAY); await h.sync(acc.id); }
}

for (const shape of ['absent', 'novalue']) for (const batch of [false, true]) {
  test(`minutes ${shape} after one play${batch ? ' (batch replies)' : ''}: the guess becomes the real length once Xbox has the total again`, async () => {
    const h = await setup();
    try {
      const { x, acc, entry } = await library(h, { batch });
      await playDay(h, x, acc, shape); // 30 minutes were played
      assert.equal(guessed(h, entry().id).length, 1, 'a play with no minutes is kept, at a guessed length');
      const ended = h.sessions(entry().id)[0].ended_at;
      x.title('1', { minutes: 630 });
      await quietDays(h, acc);
      assert.equal(entry().playtime_min, 630, 'the total is Xbox’s');
      const [s, ...more] = h.sessions(entry().id);
      assert.equal(more.length, 0);
      assert.equal(s.minutes, 30);
      assert.equal(s.ended_at, ended, 'it still ends when Xbox says the game was last played');
      assert.equal(s.started_at, ended - 30 * 60_000);
      assert.doesNotMatch(s.note || '', /reports no playtime/);
      assert.equal(h.db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM play_days WHERE game_id = ? AND day >= '2026-10-20'").get(entry().game_id).m, 30, 'charts too');
      assert.deepEqual(unbalanced(h.db), []);
      // and the next play is counted in full, not hidden under the extra time
      await playDay(h, x, acc, 675);
      assert.equal(entry().playtime_min, 675);
      assert.equal(h.sumKind(entry().id, 'play'), 75);
    } finally { await h.close(); }
  });
}

test('several plays without minutes share the time Xbox really counted, none lost', async () => {
  const h = await setup();
  try {
    const { x, acc, entry } = await library(h);
    for (let i = 0; i < 3; i++) await playDay(h, x, acc, 'novalue');
    assert.equal(guessed(h, entry().id).length, 3);
    x.title('1', { minutes: 690 });
    await quietDays(h, acc);
    assert.equal(entry().playtime_min, 690);
    const s = h.sessions(entry().id);
    assert.deepEqual(s.map((r) => r.minutes), [30, 30, 30]);
    assert.deepEqual(unbalanced(h.db), []);
  } finally { await h.close(); }
});

test('guesses shorter than the real play are kept, the rest is added as before', async () => {
  const h = await setup();
  try {
    const { x, acc, entry } = await library(h);
    await playDay(h, x, acc, 'absent');
    const guess = guessed(h, entry().id)[0].minutes;
    x.title('1', { minutes: 600 + guess + 200 });
    await quietDays(h, acc);
    assert.equal(entry().playtime_min, 800 + guess);
    assert.equal(h.sumKind(entry().id, 'play'), guess);
    assert.deepEqual(unbalanced(h.db), []);
  } finally { await h.close(); }
});

test('an empty zero, a real reset and a play you timed yourself never shorten a session', async () => {
  const h = await setup();
  try {
    const { x, acc, entry } = await library(h);
    await playDay(h, x, acc, 'absent');
    const total = entry().playtime_min;
    x.title('1', { minutes: 0 });
    await quietDays(h, acc);
    assert.equal(entry().playtime_min, total, 'zero is no total');
    x.title('1', { minutes: 40 });
    await quietDays(h, acc);
    assert.ok(entry().playtime_min >= total, 'a counter that started over is not a correction');
    assert.equal(guessed(h, entry().id).length, 1);
  } finally { await h.close(); }

  const h2 = await setup();
  try {
    const { x, acc, entry } = await library(h2);
    await playDay(h2, x, acc, 'absent');
    const s = guessed(h2, entry().id)[0];
    const r = await h2.patch(`/sessions/${s.id}`, { started_at: s.ended_at - 200 * 60_000, ended_at: s.ended_at });
    assert.equal(r.status, 200, r.text);
    x.title('1', { minutes: 630 });
    await quietDays(h2, acc);
    assert.equal(h2.sessions(entry().id)[0].minutes, s.minutes, 'your own times stand');
  } finally { await h2.close(); }
});

test('hours an earlier version left too high are put right by the next syncs, once', async () => {
  const h = await setup();
  try {
    const { x, acc, entry } = await library(h);
    await playDay(h, x, acc, 'absent');
    // as an earlier version left it: Xbox's lower total came back and was counted on from there
    x.title('1', { minutes: 630 });
    const { unmetered, zero_checked, ...state } = h.svc.account(acc.id).state;
    delete unmetered['1']; delete zero_checked['1']; delete state.guesses_checked;
    h.db.prepare('UPDATE accounts SET state = ? WHERE id = ?').run(JSON.stringify({ ...state, unmetered, zero_checked }), acc.id);
    const hist = { ...JSON.parse(entry().hist), platform_offset: entry().playtime_min - 630, platform_counter: { high: 720, last: 630 } };
    h.db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(hist), entry().id);
    clock.advance(HOUR * 5);
    await h.sync(acc.id);
    assert.equal(entry().playtime_min, 630);
    assert.equal(h.sessions(entry().id)[0].minutes, 30);
    assert.equal(JSON.parse(entry().hist).platform_offset, undefined);
    await playDay(h, x, acc, 660);
    assert.equal(entry().playtime_min, 660);
    assert.deepEqual(unbalanced(h.db), []);
  } finally { await h.close(); }
});

test('a total something else raised above Xbox’s (an import) leaves the guessed plays alone', async () => {
  const h = await setup();
  try {
    const { x, acc, entry } = await library(h);
    // an import that knew of 300 more minutes, kept as history
    h.db.prepare('UPDATE entries SET playtime_min = playtime_min + 300, baseline_min = baseline_min + 300, inferred_v = 0 WHERE id = ?').run(entry().id);
    h.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, created_at) VALUES (?, 'inferred', 'baseline', 300, ?)").run(entry().id, Date.now());
    await playDay(h, x, acc, 'novalue');
    const before = guessed(h, entry().id);
    assert.equal(before.length, 1);
    const total = entry().playtime_min;
    x.title('1', { minutes: 630 });
    await quietDays(h, acc);
    assert.deepEqual(guessed(h, entry().id).map((s) => s.minutes), before.map((s) => s.minutes));
    assert.equal(entry().playtime_min, total);
  } finally { await h.close(); }
});
