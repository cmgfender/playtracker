// "Days in a row" and "days with tracked play": minutes spread over days without a sync count on
// the days they were spread over (step G uses what the platform says), and a sync window across
// midnight normally counts once. When every day with play is in the streak, the coming milestone is
// said once. Imported Xbox history (TrueAchievements) never lands in this year's hours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { tx } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { importTrueAchievements } from '../src/services/trueachievements.js';
import { milestones } from '../src/services/milestones.js';
import { flushRollups } from '../src/services/rollup.js';
import { computeStats } from '../src/services/stats.js';

const DAY = 86_400_000;
const H = 3_600_000;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const evening = () => { const d = new Date(); d.setHours(20, 0, 0, 0); return d.getTime(); };

function world() {
  const a = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  const d = a.app.db;
  d.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('xbox', 'Xbox', '{}', 1, 0)").run();
  d.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Game', 'game', 0, 0)").run();
  d.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, excluded, first_seen_at) VALUES (1, 1, 'xbox', '1', 'Game', 0, 0, 0)").run();
  const ins = d.prepare(`INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, confidence, basis, created_at)
    VALUES (1, 'sync', 'play', ?, ?, ?, ?, ?, ?, ?, ?)`);
  return {
    a, d,
    exact: (t, min = 60) => ins.run(min, null, null, t, t + min * 60_000, 'exact', null, t),
    window: (from, to, min = 30, basis = null) => ins.run(min, from, to, null, null, 'window', basis, to),
    done: () => { flushRollups(d); },
  };
}
const habits = (d, now) => milestones(d, { now, all: true }).coming.filter((c) => c.kind === 'days' || c.kind === 'streak');

test('days a gap without a sync was spread over count as days with play and keep the streak', () => {
  // (they go by what the platform says about those days and long gaps are asked about; leaving them
  // out broke the streak of everyone who opens the iPhone app every other day)
  const w = world();
  try {
    const t0 = evening();
    for (let k = 9; k >= 6; k--) w.exact(t0 - k * DAY);
    // five days without a sync: the lump spread one part a day (sessions.basis 'gap')
    for (let k = 5; k >= 1; k--) w.window(t0 - k * DAY - 8 * H, t0 - k * DAY + 2 * H, 30, 'gap');
    w.exact(t0);
    w.done();
    const now = t0 + 2 * H;
    assert.equal(habits(w.d, now).find((c) => c.kind === 'days').current, 10);
    assert.equal(computeStats(w.d, { range: 'all', now }).streaks.current, 10);
    assert.equal(computeStats(w.d, { range: 'all', now }).streaks.longest, 10);
  } finally { w.a.close(); }
});

test('a sync window across midnight is one day of play, the one most of it lies on', () => {
  const w = world();
  try {
    const t0 = evening();
    // 21:00 yesterday to 04:00 today, seen only as a window: it lies mostly on yesterday
    w.window(t0 - DAY + H, t0 - DAY + 8 * H, 90);
    // an exact sitting from 23:30 to 00:30 was played on both days
    w.exact(t0 - 3 * DAY + 3.5 * H, 60);
    w.done();
    const s = computeStats(w.d, { range: 'all', now: t0 }).streaks;
    assert.equal(s.longest, 2, 'the exact sitting covers two days');
    assert.equal(s.current, 1, 'the window counts once, yesterday; today has no play yet');
  } finally { w.a.close(); }
});

// A 125-minute visit from 23:08 to 01:23 needs time on both
// dates. 83 minutes could all fit after midnight. Allow for seconds.
for (const [minutes, drift, expected] of [[125,0,2],[83,0,1],[84,0,2],[84,1000,1],[136,0,1]]) {
  test('streak • '+minutes+' minutes in an overnight window, '+drift+' ms drift', () => {
    const w = world();
    try {
      const midnight = new Date(2026,2,13).getTime();
      w.window(midnight-52*60000,midnight+83*60000+drift,minutes);
      w.done();
      for (const scope of [{},{platform:'xbox'},{gameId:1}]) {
        const result = computeStats(w.d, {...scope,range:'all',now:midnight+3*H});
        assert.equal(result.streaks.longest,expected);
        assert.equal(result.streaks.current,expected);
        assert.equal(result.tracked_minutes,minutes);
      }
    } finally { w.a.close(); }
  });
}

test('when every day with play is in the streak, "days in a row" is listed and "days with tracked play" is not', () => {
  const w = world();
  try {
    const t0 = evening();
    for (let k = 47; k >= 0; k--) w.exact(t0 - k * DAY);
    w.done();
    const c = habits(w.d, t0 + 2 * H);
    assert.deepEqual(c.map((x) => [x.kind, x.target, x.current]), [['streak', 50, 48]]);
    // a day missed: two different things, both listed
    w.d.prepare('DELETE FROM sessions WHERE id = 2').run();
    w.done();
    const c2 = habits(w.d, t0 + 2 * H);
    assert.deepEqual(c2.map((x) => [x.kind, x.target, x.current]).sort(), [['days', 50, 47], ['streak', 50, 46]]);
  } finally { w.a.close(); }
});

test('Xbox time TrueAchievements brings back is history in its own years, never hours of this year', () => {
  const a = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  try {
    const d = a.app.db;
    const settings = a.app.settings.all();
    const NOW = Date.now();
    d.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at, last_sync_at) VALUES ('xbox', 'Xbox', '{}', 1, ?, ?)").run(NOW - 400 * DAY, NOW - DAY);
    const ac = parseAccount(d.prepare('SELECT * FROM accounts WHERE id = 1').get());
    tx(d, () => applyItems(d, ac, [
      { extId: '1', title: 'The Witcher 3', playtimeMin: 0, lastPlayedAt: Date.UTC(2017, 2, 1), meta: { devices: ['XboxOne'] } },
      { extId: '2', title: 'Halo 3', playtimeMin: 0, lastPlayedAt: null, meta: { devices: ['Xbox360'] } },
    ], { settings, now: NOW - DAY, initial: true }));
    const res = importTrueAchievements(d, { source: 'trueachievements', games: [
      { title: 'The Witcher 3', platform: 'Xbox One', achievements_won: 35, gamerscore_won: 600, minutes: 10357, started: '2016-01-02', last_win: '2017-03-01', achievements: [] },
      { title: 'Halo 3', platform: 'Xbox 360', achievements_won: 3, gamerscore_won: 60, minutes: 6000, achievements: [] },
    ] }, { settings, now: NOW });
    assert.equal(res.hours_raised, 2);
    flushRollups(d);
    const m = milestones(d, { now: NOW, all: true });
    const year = m.coming.find((c) => c.kind === 'year_hours');
    // (in the last days of December 100 hours no longer fit in the year, so it is not ahead)
    if (year) assert.equal(year.subject, String(new Date(NOW).getFullYear()));
    assert.equal(year?.current ?? 0, 0, 'none of the 273 hours is this year');
    assert.ok(m.coming.find((c) => c.kind === 'hours').current >= 272, 'all of it counts toward hours in all');
    assert.equal(habits(d, NOW).find((c) => c.kind === 'days').current, 0, 'and none of it is a day with play');
  } finally { a.close(); }
});
