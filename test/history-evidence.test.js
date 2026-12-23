// History dating against evidence seen in a real library: placeholder dates, unlocks that
// contradict a release or last played date, periods answered by year, and games older than 1995.
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { inferHistory, looksCoarse, realTime, reinferMany, INFER_VERSION } from '../src/services/inference.js';
import { flushRollups } from '../src/services/rollup.js';

const DAY = 86_400_000;
// noon, local time: whole days on both sides in any timezone
const T = new Date(2026, 9, 22, 12).getTime();
const dated = (res) => res.chunks.reduce((a, c) => a + c.minutes, 0);
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
// minutes per month, each stretch spread evenly over its days (as the charts spread it)
const byMonth = (res) => {
  const out = {};
  for (const c of res.chunks) {
    const days = [];
    for (let d = new Date(c.start).setHours(0, 0, 0, 0); d <= c.end; d = new Date(new Date(d).setDate(new Date(d).getDate() + 1)).getTime()) days.push(d);
    for (const d of days) {
      const k = `${new Date(d).getFullYear()}-${String(new Date(d).getMonth() + 1).padStart(2, '0')}`;
      out[k] = (out[k] || 0) + c.minutes / days.length;
    }
  }
  return out;
};
const perDay = (m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v / new Date(Number(k.slice(0, 4)), Number(k.slice(5)), 0).getDate()]));

test('placeholder times (Steam\'s 1 Jan 1970 + a day) are no dates: nothing is dated in 1970', () => {
  assert.equal(realTime(86_400_000), null);
  assert.equal(realTime(0), null);
  assert.equal(realTime(NaN), null);
  assert.equal(realTime(at(2014, 3, 1)), at(2014, 3, 1));
  // World of Goo: 14 minutes, last played "2 Jan 1970", released 2008
  const res = inferHistory({ minutes: 14, trackingStart: T, lastPlayedAt: 86_400_000, releaseAt: at(2008, 10, 13) });
  assert.ok(res.chunks.every((c) => c.start >= at(2008, 10, 13) - DAY), 'nothing before the release');
  assert.ok(!res.reasons.some((r) => /last played date is known/.test(r)), 'the placeholder is not "the last played date"');
  // the same with nothing else known: undated, not 1970
  const bare = inferHistory({ minutes: 14, trackingStart: T, lastPlayedAt: 86_400_000 });
  assert.equal(bare.undated, 14);
  assert.equal(bare.chunks.length, 0);
});

test('an unlock before the release or account date is play: the bound moves to it (early access, a deluxe head start)', () => {
  // Mortal Shell II: unlocks from 17 Aug, store release 20 Aug, last played 24 Aug
  const unlocks = [at(2026, 8, 17, 20), at(2026, 8, 18, 21), at(2026, 8, 21, 20), at(2026, 8, 24, 19)];
  const res = inferHistory({ minutes: 780, trackingStart: T, lastPlayedAt: at(2026, 8, 24, 20), releaseAt: at(2026, 8, 20, 0), anchors: unlocks });
  assert.equal(dated(res), 780);
  assert.ok(res.window[0] <= unlocks[0], `starts by the first unlock, not at the release (${new Date(res.window[0]).toDateString()})`);
  assert.ok(res.reasons.some((r) => /before the release date - not bounded/.test(r)));
  // without an unlock before it, the release still bounds the start
  const later = inferHistory({ minutes: 780, trackingStart: T, lastPlayedAt: at(2026, 8, 24, 20), releaseAt: at(2026, 8, 20, 0), anchors: unlocks.slice(2) });
  assert.ok(later.window[0] >= new Date(2026, 7, 20).getTime());
});

test('unlocks after the platform\'s last played date mean that date is stale: history runs to the last unlock', () => {
  // Ori: Xbox says last played May 2015; all 13 unlocks are from January 2019
  const unlocks = Array.from({ length: 13 }, (_, i) => at(2019, 1, 20 + (i % 4), 19 + (i % 3)));
  const res = inferHistory({ minutes: 150, trackingStart: T, lastPlayedAt: at(2015, 5, 5), anchors: unlocks });
  assert.equal(dated(res), 150);
  assert.ok(res.window[1] >= at(2019, 1, 22), 'runs to the unlocks');
  // never before the stale date, a day it was still played; and nearly all of it on the days of the unlocks
  assert.ok(res.window[0] >= new Date(2015, 4, 5).getTime());
  const in2019 = res.chunks.filter((c) => c.start >= new Date(2019, 0, 1).getTime()).reduce((a, c) => a + c.minutes, 0);
  assert.ok(in2019 >= 135, `nearly all of it when the unlocks are (${in2019} of 150 min)`);
  assert.ok(res.reasons.some((r) => /after the platform's last played date/.test(r)));
  // Gears of War 4: last played June 2017 but unlocks went on until March 2018
  const gears = inferHistory({ minutes: 2700, trackingStart: T, lastPlayedAt: at(2017, 6, 12), anchors: [at(2016, 10, 7), at(2016, 10, 9), at(2017, 1, 3), at(2018, 3, 25)] });
  assert.equal(dated(gears), 2700);
  assert.ok(gears.window[1] >= at(2018, 3, 25) - DAY && gears.window[1] <= at(2018, 3, 25) + DAY, 'ends at the last unlock');
  // an unlock a few hours after a last played time stamped at launch (Steam) just ends the window there
  const steam = inferHistory({ minutes: 300, trackingStart: T, lastPlayedAt: at(2020, 3, 1, 20), anchors: [at(2020, 2, 20), at(2020, 3, 1, 22)] });
  assert.ok(steam.window[1] >= at(2020, 3, 1, 22) - 60_000);
  assert.ok(!steam.reasons.some((r) => /after the platform's last played date/.test(r)), 'the same evening is not a stale date');
  // dates you set still win
  const yours = inferHistory({ minutes: 150, trackingStart: T, lastPlayedAt: at(2015, 5, 5), anchors: unlocks, manual: { start: at(2015, 3, 1), end: at(2015, 6, 1) } });
  assert.ok(yours.window[1] <= at(2015, 6, 1));
});

test('a period answered by year or quarter is spread evenly, not front-loaded on its first days', () => {
  const year = { start: new Date(2018, 0, 1, 12).getTime(), end: new Date(2018, 11, 31, 20).getTime() };
  assert.ok(looksCoarse(year));
  assert.ok(!looksCoarse({ ...year, confirmed: true }), 'a confirmed estimate keeps its exact days');
  assert.ok(!looksCoarse({ start: at(2018, 1, 3), end: at(2018, 5, 17, 20) }), 'days you picked are not a period');
  // Fortnite-sized: 485 h answered as "2018 until 2019"
  const span = { start: new Date(2018, 0, 1, 12).getTime(), end: new Date(2019, 11, 31, 20).getTime() };
  const res = inferHistory({ minutes: 29113, trackingStart: T, manual: span });
  assert.equal(dated(res), 29113);
  const months = Object.values(perDay(byMonth(res)));
  assert.equal(months.length, 24, 'every month of the two years has play');
  assert.ok(Math.max(...months) < 1.1 * Math.min(...months), `even: ${Math.min(...months)}..${Math.max(...months)} min a day by month`);
  assert.ok(res.reasons.includes('Spread evenly over the period you set'));
  // the flag says so explicitly for answers saved with it (an end cut at today is still a period)
  const flagged = inferHistory({ minutes: 600, trackingStart: T, manual: { start: at(2024, 4, 1), end: at(2024, 6, 9, 15), coarse: true } });
  const fm = perDay(byMonth(flagged));
  assert.equal(dated(flagged), 600);
  assert.ok(fm['2024-04'] < 1.5 * fm['2024-05'] && fm['2024-05'] < 1.5 * fm['2024-04'], JSON.stringify(fm));
  // exact days you set keep the usual shape: more after the start than in the middle
  const exact = inferHistory({ minutes: 6000, trackingStart: T, manual: { start: at(2018, 1, 3), end: at(2018, 12, 17, 20) } });
  const em = byMonth(exact);
  assert.ok(em['2018-01'] > em['2018-07'], JSON.stringify(em));
});

test('dates you set before 1995 date history there (a game played on its own console in 1991)', () => {
  const res = inferHistory({ minutes: 2400, trackingStart: T, manual: { start: new Date(1991, 0, 1, 12).getTime(), end: new Date(1992, 11, 31, 20).getTime() } });
  assert.equal(res.undated, 0, 'not "does not fit after the first played date"');
  assert.equal(dated(res), 2400);
  assert.ok(res.window[0] >= new Date(1991, 0, 1).getTime() && res.window[1] <= new Date(1993, 0, 1).getTime());
  // automatic dating still never reaches back before 1995 (the day of 1 Jan 1995 UTC)
  const auto = inferHistory({ minutes: 60000, trackingStart: T, lastPlayedAt: at(1996, 2, 1) });
  assert.ok(auto.chunks.every((c) => c.start >= new Date(Date.UTC(1995, 0, 1)).setHours(0, 0, 0, 0)));
});

test('migration 11 removes placeholder last played times; re-dating then dates nothing in 1970', () => {
  assert.equal(INFER_VERSION, 10);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-1970-'));
  const file = path.join(dir, 'lib.db');
  let db = openDb(file);
  const game = Number(db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('World of Goo', 'world of goo', 0, 0)").run().lastInsertRowid);
  const id = Number(db.prepare(`INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at, last_played_at, hist)
    VALUES (NULL, ?, 'import', 'import:world of goo', 'World of Goo', 14, 14, ?, ?, ?)`).run(game, T, 86_400_000, JSON.stringify({ tracking_start: T, last_played_at: 86_400_000, release_at: at(2008, 10, 13) })).lastInsertRowid);
  db.exec('PRAGMA user_version = 10');
  db.close();
  db = openDb(file);
  const e = db.prepare('SELECT last_played_at, hist FROM entries WHERE id = ?').get(id);
  assert.equal(e.last_played_at, null);
  assert.equal(JSON.parse(e.hist).last_played_at, undefined);
  assert.equal(JSON.parse(e.hist).release_at, at(2008, 10, 13), 'other evidence stays');
  reinferMany(db, [id]);
  flushRollups(db);
  const rows = db.prepare("SELECT window_start FROM sessions WHERE entry_id = ? AND source = 'inferred' AND kind = 'estimate'").all(id);
  assert.ok(rows.every((r) => r.window_start >= at(2008, 1, 1)), 'not in 1970');
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a first unlock too close to the end to hold the hours is no start: the hours are not packed between it and last played', () => {
  // 17.6 hours, one unlock the evening before the game was last played
  const e = { minutes: 1056, trackingStart: T, lastPlayedAt: at(2021, 6, 12, 22), anchors: [at(2021, 6, 11, 20)], releaseAt: at(2019, 1, 25) };
  const res = inferHistory(e);
  assert.equal(dated(res), 1056);
  const days = new Map();
  for (const c of res.chunks) { const n = Math.round((c.end - c.start) / DAY) + 1; for (let i = 0; i < n; i++) days.set(new Date(c.start + i * DAY).toDateString(), c.minutes / n); }
  assert.ok(Math.max(...days.values()) <= 240, `${Math.max(...days.values())} minutes on one day (it was 600)`);
  assert.ok(res.chunks.some((c) => c.start < at(2021, 6, 1)), 'play began before that unlock');
  assert.ok(res.chunks.every((c) => c.end <= at(2021, 6, 12, 22)), 'and ended when it was last played');
  assert.ok(res.chunks.some((c) => c.start <= at(2021, 6, 11, 20) && c.end >= at(2021, 6, 11)), 'the unlock day has play');
  // the same hours with unlocks over three weeks: the first unlock is where it began
  const spread = inferHistory({ ...e, anchors: [at(2021, 5, 22, 20), at(2021, 5, 30, 20), at(2021, 6, 11, 20)] });
  assert.ok(spread.chunks.every((c) => c.start >= at(2021, 5, 22, 0)), JSON.stringify(spread.chunks.map((c) => new Date(c.start).toDateString())));
  // a weekend binge its days can hold stays where its unlocks are
  const binge = inferHistory({ minutes: 600, trackingStart: T, lastPlayedAt: at(2021, 6, 12, 22), anchors: [at(2021, 6, 11, 20)], releaseAt: at(2019, 1, 25) });
  assert.ok(binge.chunks.every((c) => c.start >= at(2021, 6, 11, 0)));
  // a first played date is still a hard start, however little room it leaves
  const hard = inferHistory({ ...e, firstPlayedAt: at(2021, 6, 11, 20) });
  assert.ok(hard.chunks.every((c) => c.start >= at(2021, 6, 11, 20)));
});

test('play is on the days of the unlocks: they draw most of a game they can explain, and little of one they cannot', () => {
  const days = [3, 4, 10, 11, 12, 25, 40].map((d) => at(2020, 3, 1, 20) + d * DAY);
  const onDays = (res, reach = 0) => {
    let m = 0;
    for (const c of res.chunks) {
      const n = Math.round((c.end - c.start) / DAY) + 1;
      for (let i = 0; i < n; i++) if (days.some((d) => Math.abs(new Date(d).setHours(12, 0, 0, 0) - new Date(c.start + i * DAY).setHours(12, 0, 0, 0)) <= reach * DAY + 3_600_000)) m += c.minutes / n;
    }
    return m;
  };
  // 14 hours over seven unlock days: two hours a day
  const e = { minutes: 840, trackingStart: T, lastPlayedAt: days.at(-1) + 3_600_000, anchors: days };
  const res = inferHistory(e);
  assert.equal(dated(res), 840);
  assert.ok(onDays(res) >= 0.6 * 840, `${Math.round(onDays(res))} of 840 min on the unlock days`);
  assert.ok(onDays(res, 1) >= 0.85 * 840, `${Math.round(onDays(res, 1))} of 840 min within a day of one`);
  // 300 hours, played for a year after the same seven unlock days: they hold four hours each, the rest is spread as before
  const big = inferHistory({ ...e, minutes: 18000, lastPlayedAt: days.at(-1) + 400 * DAY });
  assert.equal(dated(big), 18000);
  assert.ok(onDays(big, 1) <= 0.3 * 18000, `${Math.round(onDays(big, 1))} of 18000`);
  // no unlock: nothing changes
  assert.equal(dated(inferHistory({ ...e, anchors: [] })), 840);
  // how much they draw: nine tenths at most (the rest keeps the curve), and four hours for each
  // unlock day - 56 hours over the same seven days leaves half of it to the curve
  assert.ok(onDays(res) >= 490 && onDays(res) <= 530 && onDays(res, 1) >= 760 && onDays(res, 1) <= 815, `${Math.round(onDays(res))} and ${Math.round(onDays(res, 1))} of 840 (it is 511 and 789)`);
  const half = inferHistory({ ...e, minutes: 3360 });
  assert.equal(dated(half), 3360);
  // (the unlock day itself keeps about four fifths of what it draws, each neighbour a tenth:
  // a narrower or a wider spill moves the first figure by 2% and more)
  assert.ok(onDays(half) >= 1335 && onDays(half) <= 1390 && onDays(half, 1) >= 2150 && onDays(half, 1) <= 2480, `${Math.round(onDays(half))} and ${Math.round(onDays(half, 1))} of 3360 (it is 1361 and 2318)`);
});

test('where a first unlock stops being the start: over 8 hours and 4 more for each day to the end, with fewer than five unlocks', () => {
  const e = { trackingStart: T, lastPlayedAt: at(2021, 6, 12, 22), releaseAt: at(2019, 1, 25) };
  const first = (res) => Math.min(...res.chunks.map((c) => c.start));
  // one unlock five days before the end: those days hold 28 hours, so 25 began there and 33 did not
  const five = [at(2021, 6, 7, 20)];
  assert.ok(first(inferHistory({ ...e, minutes: 1500, anchors: five })) >= at(2021, 6, 7, 0));
  assert.ok(first(inferHistory({ ...e, minutes: 2000, anchors: five })) < at(2021, 6, 1));
  // 17.6 hours and the unlocks of one evening, the day before the end: five of them are a long day, four are not
  const evening = (n) => Array.from({ length: n }, (_, i) => at(2021, 6, 11, 20) + i * 600_000);
  assert.ok(first(inferHistory({ ...e, minutes: 1056, anchors: evening(5) })) >= at(2021, 6, 11, 0));
  assert.ok(first(inferHistory({ ...e, minutes: 1056, anchors: evening(4) })) < at(2021, 6, 1));
});
