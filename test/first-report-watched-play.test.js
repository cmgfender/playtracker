// A tracker that says what is playing before it ever sent a total (a custom account: a script, a
// console add-on). Its first report holds the play live presence just watched. That play was filed as
// history, its sitting stayed open, and the next evening's minutes were credited to it instead.
process.env.TZ = 'America/New_York';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, guardNetwork, restoreNetwork, local, startApp, MIN, HOUR, DAY } from './suite/helpers/sessions-stats-harness.js';

import { applyItems, parseAccount } from '../src/services/sync.js';

const T = local(2026, 2, 19, 18, 0);
before(() => { guardNetwork(); clock.install(T); });
after(() => { clock.uninstall(); restoreNetwork(); });

async function tracker(base) {
  clock.set(T - HOUR);
  const h = await startApp({});
  const { account } = await h.post('/accounts', { platform: 'custom', name: 'Script', config: {} }).then((r) => ({ account: r.account ?? r }));
  let total = base;
  const says = (playing) => h.post(`/accounts/${account.id}/presence`, { playing: playing ? [{ id: 'g', title: 'Control' }] : [] });
  const watch = async (start, minutes) => {
    for (let t = start; t < start + minutes * MIN; t += 2 * MIN) { clock.set(t); await says(true); }
    clock.set(start + minutes * MIN); await says(false);
    total += minutes;
  };
  const report = (extra = {}) => h.post(`/accounts/${account.id}/report`, { items: [{ id: 'g', title: 'Control', playtime_minutes: total, ...extra }] });
  const rows = () => h.db.prepare('SELECT kind, started_at a, ended_at z, minutes m, confidence c FROM sessions ORDER BY COALESCE(started_at, 0), id').all().map((x) => ({ ...x }));
  // (presence closes a sitting half a poll after its last sighting: a minute short of the real end)
  const plays = () => rows().filter((x) => x.kind === 'play').map((x) => [x.a, x.z, x.m]);
  const holds = (want, msg) => {
    const got = plays();
    assert.equal(got.length, want.length, `${msg}: ${JSON.stringify(got)}`);
    want.forEach((w, i) => { for (const [k, slack] of [[0, 2 * MIN], [1, 2 * MIN], [2, 1]]) assert.ok(Math.abs(got[i][k] - w[k]) <= slack, `${msg}: ${JSON.stringify([got, want])}`); });
  };
  const before_ = () => rows().filter((x) => x.kind !== 'play').reduce((n, x) => n + x.m, 0);
  return { h, account, watch, report, holds, says, before: before_, total: () => h.db.prepare("SELECT playtime_min m FROM entries WHERE ext_id = 'g'").get().m };
}

const near = (got, want, msg) => assert.ok(Math.abs(got - want) <= 3, `${msg}: ${got}, not ${want}`);

for (const base of [0, 1431]) for (const known of [false, true]) {
  test(`the evening before a ${known ? 'game' : 'tracker'}'s first total is a session, and the next one its own (${base} minutes from before)`, async () => {
    const t = await tracker(base);
    try {
      // (the account reported another game long before this one)
      if (known) { clock.set(T - 5 * MIN); await t.h.post(`/accounts/${t.account.id}/report`, { items: [{ id: 'other', title: 'Braid', playtime_minutes: 30 }] }); }
      await t.watch(T, 90); await t.report();
      const first = [T, T + 90 * MIN, 90];
      t.holds([first], 'the first evening');
      near(t.before(), base + (known ? 30 : 0), 'only the older hours are history');
      const next = T + DAY;
      await t.watch(next, 24); await t.report();
      t.holds([first, [next, next + 24 * MIN, 24]], 'both evenings');
      assert.equal(t.total(), base + 114);
      assert.equal(t.h.db.prepare('SELECT COUNT(*) n FROM presence WHERE session_id IS NULL').get().n, 0, 'no sitting is left open');
    } finally { await t.h.close(); }
  });
}

test('several evenings before a first total are a session each', async () => {
  const t = await tracker(600);
  try {
    await t.watch(T, 40); await t.watch(T + DAY, 60); await t.watch(T + 2 * DAY, 20); await t.report();
    t.holds([[T, T + 40 * MIN, 40], [T + DAY, T + DAY + 60 * MIN, 60], [T + 2 * DAY, T + 2 * DAY + 20 * MIN, 20]], 'three evenings');
    near(t.before(), 600, 'the older hours');
  } finally { await t.h.close(); }
});

test('a first total below what was watched is never raised', async () => {
  const t = await tracker(-30);
  try {
    await t.watch(T, 90); await t.report();
    t.holds([[T, T + 90 * MIN, 60]], 'the sitting');
    assert.equal(t.before(), 0);
    assert.equal(t.total(), 60);
  } finally { await t.h.close(); }
});

test('a first total of a game nothing watched is history, as before', async () => {
  const t = await tracker(500);
  try {
    await t.report();
    t.holds([], 'no session');
    assert.equal(t.before(), 500);
  } finally { await t.h.close(); }
});

for (const base of [0, 600]) for (const first of [30, 60]) {
  test(`first total after ${first} minutes while a game is still running, with ${base} minutes from before`, async () => {
    const t = await tracker(base);
    try {
      for (let i = 0; i <= 90; i += 2) {
        clock.set(T + i * MIN); await t.says(i < 90);
        if (i === first) {
          await t.report({ playtime_minutes: base + i });
          t.holds([[T, T + i * MIN, i]], 'already played');
          assert.equal(t.before(), base);
          await t.report({ playtime_minutes: base + i });
        }
      }
      await t.report({ playtime_minutes: base + 90 });
      assert.equal(t.total(), base + 90);
      assert.equal(t.before(), base);
      t.holds([[T, T + 90 * MIN, 90]], 'one sitting across reports');
    } finally { await t.h.close(); }
  });
}

for (const [why, extra] of [['backfill', { backfill: true }], ['an older last play', { last_played_at: T - DAY }]]) {
  test('a first report marked as ' + why + ' cannot claim a running game', async () => {
    const t = await tracker(600);
    try {
      for (let i = 0; i <= 30; i += 2) { clock.set(T + i * MIN); await t.says(true); }
      await t.report(extra);
      assert.equal(t.before(), 600);
      t.holds([], 'old play only');
    } finally { await t.h.close(); }
  });
}

for (const [platform, counted] of [['steam', 0], ['psn', 0], ['xbox', 50]]) {
  test(`an open session at first sync respects ${platform} reporting time`, async () => {
    clock.set(T);
    const h = await startApp({});
    try {
      const id = Number(h.db.prepare('INSERT INTO accounts(platform, name, created_at) VALUES (?, ?, ?)').run(platform, 'One', T - HOUR).lastInsertRowid);
      const account = parseAccount(h.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
      for (let i = 0; i <= 60; i += 5) {
        clock.set(T + i * MIN);
        h.inst.app.sync.applyPresence(account, [{ extId: '7', title: 'Control' }], { now: clock.now, intervalSec: 300 });
      }
      applyItems(h.db, account, [{ extId: '7', title: 'Control', playtimeMin: 600 + counted, lastPlayedAt: clock.now }],
        { settings: h.inst.app.settings.all(), now: clock.now, initial: true });
      const plays = h.db.prepare("SELECT started_at a, ended_at z, minutes m FROM sessions WHERE kind = 'play'").all();
      assert.deepEqual(plays.map(r => [r.a, r.z, r.m]), counted ? [[T, T + counted * MIN, counted]] : []);
      assert.equal(h.db.prepare("SELECT SUM(minutes) m FROM sessions WHERE kind != 'play'").get().m, 600);
      const presence = h.db.prepare('SELECT ended_at, session_id FROM presence').get();
      assert.equal(presence.ended_at, null);
      assert.equal(!!presence.session_id, counted > 0);
    } finally { await h.close(); }
  });
}
