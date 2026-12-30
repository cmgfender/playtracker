// Assumed hours (services/assumed.js): with the setting on, a game a platform reports achievements
// for and no playtime (Xbox 360, PS3) gets hours of its own - IGDB's typical time x the share of
// its achievements unlocked, dated by the unlocks - as an entry beside the platform's, told apart
// as 'assumed' everywhere. Off (the default) leaves nothing behind.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { assume, unlockPlay, ownScale, MAX_TYPICAL, XBOX_COUNTS_FROM, OTHER_BUILDS } from '../src/services/assumed.js';
import { paceStats } from '../src/services/insights.js';
import { dayKey } from '../src/services/stats.js';
import { launchOf, launchProof } from '../src/services/franchises/launch.js';
import { libraryGames } from '../src/services/franchises/library.js';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession, assertInvariants } from './suite/helpers/sessions-stats-harness.js';

const NOW = local(2026, 3, 18, 15);
const DA2 = 1010; // Dragon Age 2: 36 of 65 on a 60-hour game, unlocked on seven evenings
const ODD = 155; // three unlocks with no time, in a game IGDB has no time for

describe('the hours assumed for one game', () => {
  const H = 3_600_000;
  const t = (day, hour = 12, min = 0) => local(2012, 5, day, hour, min);
  // sittings of `each` unlocks 20 minutes apart, one evening after another
  const evenings = (n, each = 3) => Array.from({ length: n }, (_, d) => Array.from({ length: each }, (_, i) => t(1 + d, 20, i * 20))).flat();
  const from = (times, o = {}, last = null) => assume({ unlocked: times.length, total: 50, ...o, ...unlockPlay(times, last) });

  test('what unlock times say: sittings, how long they ran, the span to the last play, and stamps of a console coming online', () => {
    assert.deepEqual(unlockPlay([]), { dated: 0, days: 0, sittings: 0, sitting_minutes: 0, span_days: 0 });
    assert.deepEqual(unlockPlay([t(1), t(1, 13), t(1, 22), t(3)], t(5)), { dated: 4, days: 2, sittings: 3, sitting_minutes: 60, span_days: 4 });
    assert.equal(unlockPlay([t(1, 23, 30), t(2, 1)]).sittings, 1, 'one night across midnight is one sitting');
    assert.equal(unlockPlay([t(1), t(1, 15)]).sittings, 1, 'three hours apart still is');
    assert.equal(unlockPlay([t(1), t(1, 15, 1)]).sittings, 2);
    assert.equal(unlockPlay([t(1), t(3)], t(1, 20)).span_days, 2, 'a last played time before the last unlock is stale');
    assert.deepEqual(unlockPlay(Array.from({ length: 30 }, () => t(1))), { dated: 0, days: 0, sittings: 0, sitting_minutes: 0, span_days: 0 }, 'thirty unlocks in one minute were not earned then');
    assert.equal(unlockPlay([t(1), t(1), t(1)]).dated, 3, 'an ending gives a few at once');
    assert.equal(unlockPlay([t(3), t(1), t(2)]).span_days, 2, 'in any order');
  });

  test('more sittings, longer sittings, more days and rarer achievements are more hours', () => {
    const one = from([t(1, 20)]);
    assert.deepEqual([one.minutes, one.low, one.high, one.typical, one.typical_minutes, one.sittings], [45, 15, 125, null, null, 1], 'one unlock on its own is under an hour, give or take a lot');
    const mins = (n, o) => from(evenings(n), o).minutes;
    assert.deepEqual([1, 2, 5, 12].map((n) => mins(n)), [55, 135, 445, 1415]);
    assert.ok(from([t(1, 20), t(1, 22, 30)]).minutes > from([t(1, 20), t(1, 20, 10)]).minutes, 'a sitting that ran for hours');
    assert.ok(from(evenings(5), {}, t(200)).minutes > mins(5), 'a game you kept coming back to');
    assert.ok(mins(5, { rarest: 2 }) > mins(5, { rarest: 20 }) && mins(5, { rarest: 20 }) > mins(5, { rarest: 60 }), 'what few players earn takes longer');
    assert.equal(mins(5, { rarest: 0.01 }), mins(5, { rarest: 1 }), 'within reason');
    assert.equal(mins(5, { rarest: 90 }), mins(5, { rarest: 50 }));
  });

  test('IGDB\'s time x your share weighs in, more the larger the share; the guess stands without one', () => {
    const times = evenings(5);
    const alone = from(times).minutes;
    const small = from(times, { total: 300, ttb_complete: 6000 });
    const large = from(times, { total: 16, ttb_complete: 6000 });
    assert.deepEqual([small.typical, small.typical_minutes, small.share], ['complete', 6000, 0.05]);
    assert.ok(Math.abs(small.minutes - alone) < 0.1 * alone, 'a twentieth of the achievements says little');
    assert.ok(large.minutes > 2 * alone && large.minutes < 0.94 * 6000, `${large.minutes}: most of a 100-hour game in five evenings is somewhere between`);
    assert.equal(from(times, { ttb_main: 600, ttb_extra: 1200 }).typical, 'extra');
    assert.ok(from(times, { total: 16, ttb_main: 2400 }).minutes === large.minutes, 'all of a game is about 2.5 times its main story');
    assert.ok(Math.abs(from(times, { total: 16, ttb_extra: 3636 }).minutes - large.minutes) <= 5, 'and 1.65 times the main story with extras');
    assert.equal(assume({ unlocked: 0, total: 40, ttb_main: 600 }), null);
    assert.equal(assume({ unlocked: 3, total: 0 }), null);
  });

  test('unlocks with no time: they stand for play like the dated ones, and alone each is most of an hour', () => {
    const times = evenings(4);
    const all = from(times).minutes;
    const half = assume({ unlocked: 24, total: 50, ...unlockPlay(times) }).minutes;
    assert.ok(half > 1.9 * all && half < 2.1 * all, 'half of them earned offline: twice the play');
    assert.equal(assume({ unlocked: 480, total: 500, ...unlockPlay(times) }).minutes, assume({ unlocked: 48, total: 500, ...unlockPlay(times) }).minutes, 'up to four times over');
    const none = assume({ unlocked: 12, total: 50 });
    assert.deepEqual([none.minutes, none.low, none.high, none.sittings, none.unlock_days], [610, 215, 1655, 0, 0]);
    assert.ok(assume({ unlocked: 12, total: 50, rarest: 3 }).minutes > none.minutes);
    assert.equal(assume({ unlocked: 30, total: 50, ...unlockPlay(Array.from({ length: 30 }, () => t(1))) }).minutes, assume({ unlocked: 30, total: 50 }).minutes, 'a console coming online dates nothing');
  });

  test('never less than the unlocks show, never more than the days can hold, never over 200 hours', () => {
    // nine hours between the first and the last unlock of one sitting
    const marathon = Array.from({ length: 10 }, (_, i) => t(1, 10, 0) + i * H);
    const a = from(marathon);
    assert.ok(a.minutes >= 540 && a.low >= 540, JSON.stringify(a));
    // 30 unlocks in an afternoon of a 150-hour game, last played that night
    const rush = Array.from({ length: 30 }, (_, i) => t(1, 14, 0) + i * 5 * 60000);
    const held = from(rush, { total: 32, ttb_complete: 9000 }, t(1, 23));
    assert.deepEqual([held.minutes, held.capped, held.high], [570, true, 570], 'eight hours and four more a day');
    assert.equal(from(rush, { total: 32, ttb_complete: 9000 }, t(30)).capped, false);
    assert.equal(assume({ unlocked: 60, total: 64, ttb_complete: 9000, ...unlockPlay(rush.slice(0, 4), t(1, 23)) }).capped, false, 'a few dated unlocks do not say when play began');
    assert.equal(assume({ unlocked: 1000, total: 1000, ttb_complete: 751457 }).minutes, MAX_TYPICAL);
    assert.equal(assume({ unlocked: 1, total: 1, ttb_main: 1, ...unlockPlay([t(1)]) }).minutes, 15, 'never less than a quarter of an hour');
  });

  test('a game you finished took a good part of its main story, within what the play shows', () => {
    const times = evenings(5);
    const plain = from(times, { ttb_main: 1500 });
    const done = from(times, { ttb_main: 1500, finished: true });
    assert.deepEqual([plain.floor, done.floor, done.minutes], [false, true, 900], '60% of a 25-hour story');
    const far = from(times, { ttb_main: 6000, finished: true });
    assert.ok(far.floor && far.minutes < 2.05 * from(times, { ttb_main: 6000 }).minutes, 'never over twice the guess');
    assert.equal(from(evenings(12), { ttb_main: 600, finished: true }).floor, false, 'nothing to raise');
    // held to its days all the same
    const rush = Array.from({ length: 30 }, (_, i) => t(1, 14, 0) + i * 5 * 60000);
    const held = from(rush, { total: 32, ttb_main: 3000, finished: true }, t(1, 23));
    assert.deepEqual([held.capped, held.floor, held.minutes], [true, false, 570]);
  });

  test('the kind of game: a racing or arcade sitting is shorter, a role-playing or tactics one longer', () => {
    const times = evenings(6);
    const plain = from(times);
    assert.equal(plain.genre, undefined);
    const racing = from(times, { genres: ['Racing'] });
    assert.deepEqual([racing.genre, racing.minutes < 0.65 * plain.minutes], [0.6, true]);
    assert.ok(from(times, { genres: ['Role-playing (RPG)'] }).minutes > 1.1 * plain.minutes);
    // a game of several genres takes the mean; one IGDB lists and this does not counts as 1
    const mixed = from(times, { genres: ['Racing', 'Adventure'] });
    assert.ok(mixed.minutes > racing.minutes && mixed.minutes < plain.minutes, JSON.stringify(mixed));
    assert.equal(from(times, { genres: ['Adventure', 'Shooter', 'toString'] }).minutes, plain.minutes);
    // the unlocks' own evidence still stands: never less than they show
    const marathon = Array.from({ length: 10 }, (_, i) => t(1, 10, 0) + i * H);
    assert.ok(from(marathon, { genres: ['Racing'] }).minutes >= 540);
  });

  // Each number the guess is made of, held by a case that moves when it does: with a number changed
  // by a third, 23 of 52 went unnoticed by every test above (the kinds of game, the range, what
  // the whole of a game is to its main story, when a day is too full).
  test('the numbers themselves: each kind of game, the whole of a game, the range by sittings, and where a rule begins', () => {
    assert.equal(MAX_TYPICAL, 12000, '200 hours');
    const five = evenings(5);
    assert.equal(from(five).minutes, 445);
    const kinds = { Racing: 265, Arcade: 265, Platform: 355, Indie: 380, Sport: 380, 'Role-playing (RPG)': 510, 'Turn-based strategy (TBS)': 510, Tactical: 580, "Hack and slash/Beat 'em up": 490, Adventure: 445 };
    for (const [genre, minutes] of Object.entries(kinds)) assert.equal(from(five, { genres: [genre] }).minutes, minutes, genre);
    assert.equal(from(five, { genres: ['Racing', 'Adventure'] }).minutes, 345, 'the mean of its kinds');
    // 15 of 16 achievements over five evenings, last played two months on (so no day is too full):
    // all of a 50-hour game, however IGDB knows it, weighs in by a half and no more
    const whole = (o) => from(five, { total: 16, ...o }, t(60));
    assert.equal(whole({}).minutes, 630);
    assert.deepEqual([whole({ ttb_complete: 3000 }), whole({ ttb_extra: 1818 }), whole({ ttb_main: 1200 })].map((a) => [a.minutes, a.capped]), [[1330, false], [1330, false], [1330, false]]);
    assert.deepEqual([whole({ ttb_extra: 3000 }).minutes, whole({ ttb_main: 3000 }).minutes], [1710, 2105], '1.65 and 2.5 times as long');
    assert.equal(from(five, { ttb_complete: 3000 }, t(60)).minutes, 680, 'a third of the achievements weighs in by less');
    // the range: wide for one sitting, narrower for two to four, narrowest from five
    assert.deepEqual([1, 2, 4, 5, 9].map((n) => { const a = from(evenings(n, 1)); return [a.minutes, a.low, a.high]; }),
      [[45, 15, 125], [105, 45, 210], [230, 105, 460], [295, 190, 545], [580, 375, 1070]]);
    // five dated unlocks say when play began, so one evening holds eight hours of a long game; four do not
    const evening = (n) => from(Array.from({ length: n }, (_, i) => t(1, 20, i * 10)), { total: n, ttb_complete: 60000 });
    assert.deepEqual([4, 5, 6].map((n) => { const a = evening(n); return [a.minutes, a.capped]; }), [[810, false], [485, true], [490, true]]);
    // five unlocks in one minute are an ending; six are a console coming online
    assert.deepEqual([5, 6].map((n) => unlockPlay(Array.from({ length: n }, () => t(1))).dated), [5, 0]);
    // and three in four of the unlocks must be dated for them to say so: 9 of 12 and 8 of 10 do, 5 of 7 and 7 of 10 do not
    const partly = (d, n) => { const a = assume({ unlocked: n, total: n, ttb_complete: 60000, ...unlockPlay(Array.from({ length: d }, (_, i) => t(1, 20, i * 10))) }); return [a.minutes, a.capped]; };
    assert.deepEqual([partly(9, 12), partly(8, 10), partly(5, 7), partly(7, 10)], [[495, true], [490, true], [970, false], [1005, false]]);
    // the rarest achievement counts from 1% to 50% of players, and as 20% when no one says
    assert.deepEqual([0.5, 1, 2, 20, null, 50, 80].map((rarest) => from(five, { rarest }).minutes), [765, 765, 675, 445, 445, 375, 375]);
    // more unlocked than the list holds (a list that shrank) is all of the game, not more
    const over = (unlocked, total) => assume({ unlocked, total, ttb_complete: 3000, ...unlockPlay(five) });
    assert.deepEqual([over(60, 50).share, over(60, 50).minutes], [1, over(60, 60).minutes]);
  });

  test('any evidence: 15 minutes to 200 hours, the range around the guess, and never fewer hours for one more sitting', () => {
    let seed = 7; const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 3000; i++) {
      const n = 1 + Math.floor(rnd() * 60);
      const times = Array.from({ length: n }, () => t(1) + Math.floor(rnd() * rnd() * 400 * 24) * H / 4);
      const o = { unlocked: n + Math.floor(rnd() * 3) * Math.floor(rnd() * 40), ttb_main: rnd() < 0.3 ? 0 : Math.floor(rnd() * 6000), ttb_complete: rnd() < 0.5 ? 0 : Math.floor(rnd() * 30000),
        finished: rnd() < 0.3, rarest: rnd() < 0.2 ? null : rnd() * 90 };
      o.total = o.unlocked + Math.floor(rnd() * 80);
      const last = rnd() < 0.5 ? null : Math.max(...times) + rnd() * 100 * 24 * H;
      const a = assume({ ...o, ...unlockPlay(times, last) });
      assert.ok(a.minutes >= 15 && a.minutes <= MAX_TYPICAL && a.minutes % 5 === 0, JSON.stringify([o, a]));
      assert.ok(a.low >= 15 && a.low <= a.minutes && a.high >= a.minutes && a.high <= MAX_TYPICAL, JSON.stringify([o, a]));
      // one more unlock in a sitting of its own, a day after everything else
      const later = Math.max(...times, last || 0) + 24 * H;
      const b = assume({ ...o, unlocked: o.unlocked + 1, total: o.total + 1, ...unlockPlay([...times, later], last) });
      if (!a.floor && !a.capped && !b.capped) assert.ok(b.minutes >= a.minutes, JSON.stringify([o, a, b]));
    }
  });
});

describe('the scale a library\'s own games give its guesses', () => {
  const of = (n, ratio) => Array.from({ length: n }, () => ratio);

  test('forty games with real hours, part of what they say, between a half and twice, and nothing within 15%', () => {
    assert.equal(ownScale([]), 1);
    assert.equal(ownScale(of(39, 0.5)), 1, 'too few games to say');
    assert.equal(ownScale(of(40, 0.5)), 0.65, 'forty count for 40 / 70 of what they say');
    assert.equal(ownScale(of(300, 0.5)), 0.55);
    assert.equal(ownScale(of(300, 0.1)), 0.5);
    assert.equal(ownScale(of(300, 9)), 2);
    assert.equal(ownScale(of(300, 2.05), NaN), 1.9, 'a damaged scale in use is none, not the most');
    assert.equal(ownScale([...of(19, 0.2), ...of(21, 1.6)]), 1.3, 'the middle of an even count is its two middle games');
    assert.equal(ownScale(of(300, 1.5)), 1.45);
    assert.deepEqual([0.88, 0.95, 1, 1.05, 1.15].map((r) => ownScale(of(300, r))), [1, 1, 1, 1, 1], 'a library\'s own halves disagree this much');
    assert.equal(ownScale(of(300, 0.8)), 0.8);
    assert.equal(ownScale(of(300, 1.3)), 1.25);
    assert.deepEqual([ownScale(of(300, 1.2)), ownScale(of(300, 0.74), 0.65)], [1.2, 0.75], 'a sixth off, from none or from the scale in use, is past the 15%');
  });

  test('the usual game decides, not the few played for a thousand hours, and nonsense is no game', () => {
    assert.equal(ownScale([...of(70, 1), ...of(30, 80)]), 1);
    assert.equal(ownScale([...of(70, 0.5), ...of(30, 80)]), ownScale([...of(70, 0.5), ...of(30, 3)]));
    assert.equal(ownScale([...of(39, 0.5), NaN, 0, -3, Infinity, null, undefined]), 1);
    assert.equal(ownScale([...of(60, 0.5), NaN, 0, -3, Infinity]), ownScale(of(60, 0.5)));
    assert.equal(ownScale([0.25, 4, ...of(60, 1)].sort(() => 0)), 1, 'in any order');
    assert.equal(ownScale(of(60, 0.5).concat(of(60, 2))), 1, 'half one way, half the other: the middle');
  });

  test('a scale in use stays until the games say 15% other than it', () => {
    assert.equal(ownScale(of(300, 0.72), 0.65), 0.65);
    assert.equal(ownScale(of(300, 0.6), 0.65), 0.65);
    assert.equal(ownScale(of(300, 0.8), 0.65), 0.8, 'moved to what they say now');
    assert.equal(ownScale(of(300, 1), 0.65), 1, 'and back to none');
    assert.equal(ownScale(of(300, 1.1), 1.25), 1.25);
    assert.equal(ownScale(of(300, 0.9), 0.75), 1, 'never to a scale within 15% of none');
    assert.equal(ownScale(of(20, 0.5), 0.65), 1, 'too few games left: none');
    assert.deepEqual([0, -1, NaN, null, undefined, Infinity].map((x) => ownScale(of(300, 0.5), x)), [0.55, 0.55, 0.55, 0.55, 0.55, 0.55], 'a damaged scale in use counts as none');
    // worked out again and again on the same games, it stays where it is
    let s = 1; const seen = new Set();
    for (let i = 0; i < 5; i++) { s = ownScale(of(100, 0.6), s); seen.add(s); }
    assert.deepEqual([...seen], [0.7]);
  });

  test('the guess is scaled, with its range, inside what the unlocks show and the days can hold', () => {
    const t = (day, hour = 12, min = 0) => local(2012, 5, day, hour, min);
    const evenings = Array.from({ length: 5 }, (_, d) => [0, 20, 40].map((m) => t(1 + d, 20, m))).flat();
    const from = (times, o = {}) => assume({ unlocked: times.length, total: 50, ...o, ...unlockPlay(times) });
    const plain = from(evenings);
    assert.deepEqual([plain.minutes, plain.own], [445, undefined]);
    const less = from(evenings, { scale: 0.65 });
    assert.deepEqual([less.minutes, less.low, less.high, less.own], [290, 200, 535, 0.65]);
    assert.ok(Math.abs(less.high / less.minutes - plain.high / plain.minutes) < 0.03, 'the same range above it');
    assert.equal(less.low, unlockPlay(evenings).sitting_minutes, 'and below it, down to what the unlocks show');
    assert.equal(from(evenings, { scale: 2 }).minutes, 890);
    for (const bad of [0, -2, NaN, Infinity, null, undefined, '']) assert.deepEqual(from(evenings, { scale: bad }), plain, `scale ${bad} is none`);
    // one sitting that ran four hours is never under four hours of play
    const long = [t(1, 18), t(1, 20), t(1, 22)];
    assert.ok(from(long, { scale: 0.5 }).minutes >= 240);
    // twelve dated unlocks in one evening still hold at most that day's hours
    const packed = Array.from({ length: 12 }, (_, i) => t(1, 20, i * 10));
    assert.ok(from(packed, { scale: 2, total: 12, ttb_complete: 60000 }).minutes <= 480 + 240 * unlockPlay(packed).span_days + 5);
    assert.ok(from(evenings, { scale: 2, total: 15, ttb_complete: 1e7 }).minutes <= MAX_TYPICAL);
    // a game you finished still took a good part of its main story
    assert.ok(from(evenings, { scale: 0.5, finished: true, ttb_main: 600 }).minutes >= 360);
  });
});

describe('assumed hours in a library', () => {
  let h; const id = {}; const entry = {};
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    const { db } = h;
    const acc = Number(db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('xbox', 'Xbox', 0, 0)").run().lastInsertRowid);
    const game = db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, ?, ?)');
    const ins = db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at) VALUES (?, ?, 'xbox', ?, ?, ?, ?, ?)");
    const ach = db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)');
    const meta = db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, ttb_main, ttb_extra, ttb_complete, fetched_at) VALUES (?, ?, 'title', ?, ?, ?, ?, ?, 1)");
    const seen = local(2026, 1, 1);
    const xbox = (key, title, { minutes = 0, last = null, unlocked = 0, total = 0, days = [], ttb = null } = {}) => {
      const g = Number(game.run(title, title.toLowerCase(), seen, seen).lastInsertRowid);
      const e = Number(ins.run(acc, g, key, title, minutes, seen, last).lastInsertRowid);
      for (let i = 0; i < total; i++) ach.run(e, `a${i}`, `A${i}`, i < unlocked ? 1 : 0, i < unlocked && days.length ? days[i % days.length] + i * 60000 : null);
      if (ttb) meta.run(g, g, title, Date.UTC(2011, 2, 8), ...ttb);
      id[key] = g; entry[key] = e;
    };
    const week = [8, 9, 10, 11, 12, 13, 14].map((d) => local(2011, 3, d, 21));
    // an Xbox 360 game: unlocks over a week, last played at its end, no time
    xbox('da2', 'Dragon Age 2', { last: local(2011, 3, 14, 23), unlocked: 36, total: 65, days: week, ttb: [1500, 2400, 3600] });
    // unlocks, and no typical time on IGDB; real time from the platform; never launched
    xbox('odd', 'Obscure Arcade Game', { last: local(2012, 1, 1), unlocked: 3, total: 12 });
    xbox('real', 'Timed Game', { minutes: 0, last: local(2020, 1, 1), unlocked: 0, total: 10, ttb: [600, 900, 1200] });
    xbox('hand', 'Game With My Own Hours', { last: local(2013, 5, 1), unlocked: 5, total: 10, days: [local(2013, 4, 20, 20)], ttb: [600, 900, 1200] });
    await h.post('/games', { title: 'Game With My Own Hours', history: { minutes: 300 } });
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  const assumedEntries = () => h.db.prepare("SELECT * FROM entries WHERE account_id IS NULL AND ext_id LIKE 'assumed:%' ORDER BY id").all();

  test('off by default: nothing is assumed, and the summary says what on would add', async () => {
    assert.equal((await h.get('/settings')).assumed_hours, false);
    assert.deepEqual(assumedEntries(), []);
    const a = await h.get('/history/assumed');
    assert.deepEqual([a.enabled, a.games, a.minutes, a.no_typical, a.counted_games, a.counted_minutes], [false, 2, DA2 + ODD, 1, 0, 0]);
    assert.deepEqual(a.by_platform, [{ platform: 'xbox', games: 2, minutes: DA2 + ODD }]);
    assert.equal((await h.get('/stats/lifetime')).assumed_minutes, 0);
  });

  test('on: an entry of its own beside the platform\'s, dated by the unlocks, and told apart everywhere', async () => {
    await h.put('/settings', { assumed_hours: true });
    const es = assumedEntries();
    assert.deepEqual(es.map((e) => [e.game_id, e.platform, e.ext_id, e.playtime_min, e.baseline_min]), [[id.da2, 'xbox', `assumed:${entry.da2}`, DA2, DA2], [id.odd, 'xbox', `assumed:${entry.odd}`, ODD, ODD]]);
    assert.deepEqual(JSON.parse(es[0].meta).assumed, { source_entry: entry.da2, unlocked: 36, total: 65, minutes: DA2, low: 655, high: 1865, typical_minutes: 3600, typical: 'complete', share: 0.554, floor: false, unlock_days: 7, sittings: 7, capped: false });
    // IGDB has no time for the other: its guess rests on the unlocks alone, and says so
    assert.deepEqual(JSON.parse(es[1].meta).assumed, { source_entry: entry.odd, unlocked: 3, total: 12, minutes: ODD, low: 55, high: 415, typical_minutes: null, typical: null, share: 0.25, floor: false, unlock_days: 0, sittings: 0, capped: false });
    // what the platform reported is untouched
    assert.equal(h.db.prepare('SELECT playtime_min FROM entries WHERE id = ?').get(entry.da2).playtime_min, 0);
    // (nor is the guess a second copy of the game: not in a list, on its page, or among the games with several copies)
    assert.equal((await h.get('/games?q=Dragon Age 2')).items[0].entry_count, 1);
    assert.equal((await h.get(`/games/${id.da2}`)).entry_count, 1);
    for (const only of ['', '&scope=source&platform=xbox']) assert.deepEqual((await h.get(`/games?multi=true${only}`)).items.map((g) => g.title), ['Game With My Own Hours']);
    // every minute is history of basis 'assumed', inside the week of the unlocks
    const rows = h.db.prepare('SELECT kind, basis, minutes, window_start, window_end FROM sessions WHERE entry_id = ?').all(es[0].id);
    assert.ok(rows.length && rows.every((s) => s.kind === 'estimate' && s.basis === 'assumed'), JSON.stringify(rows));
    assert.equal(rows.reduce((a, s) => a + s.minutes, 0), DA2);
    assert.ok(rows.every((s) => s.window_start >= local(2011, 3, 8) && s.window_end <= local(2011, 3, 15, 23, 59)), 'dated to the week of the unlocks');
    assert.deepEqual(h.db.prepare('SELECT DISTINCT basis, estimated FROM play_days WHERE entry_id = ?').all(es[0].id).map((r) => ({ ...r })), [{ basis: 5, estimated: 1 }]);
    assertInvariants(h);
    const g = await h.get(`/games/${id.da2}`);
    assert.equal(g.minutes, DA2);
    assert.ok(g.entries.some((e) => e.meta.assumed?.source_entry === entry.da2), 'the game says how its hours were worked out');
    const stats = await h.get('/stats?range=all');
    assert.equal(stats.minutes_by_basis.assumed, DA2 + ODD);
    assert.equal(stats.minutes_by_basis.estimated + stats.minutes_by_basis.anchored, 300 - (await h.get('/stats/lifetime')).baseline_minutes, 'history that is not assumed keeps its own kinds');
    assert.equal(stats.sessions, 0, 'no session, no streak: history');
    const life = await h.get('/stats/lifetime');
    assert.deepEqual([life.assumed_minutes, life.assumed_games, life.total_minutes], [DA2 + ODD, 2, DA2 + ODD + 300]);
    const a = await h.get('/history/assumed');
    assert.deepEqual([a.enabled, a.counted_games, a.counted_minutes], [true, 2, DA2 + ODD]);
  });

  test('not a double count, not exported, kept in step: real time from the platform or the setting off takes it away', async () => {
    assert.equal((await h.get('/duplicates')).counts.double_counted, 0);
    const exp = await h.get('/export');
    assert.ok(!JSON.stringify(exp.games).includes('assumed'), 'an export holds what was reported and entered');
    assert.deepEqual(exp.settings, { assumed_hours: true }, 'and says that hours are assumed, so that they are worked out again');
    // "Looks right" keeps the hours assumed
    const e = assumedEntries()[0];
    await h.patch(`/entries/${e.id}/history`, { confirm: true });
    assert.deepEqual(h.db.prepare('SELECT DISTINCT basis FROM sessions WHERE entry_id = ?').all(e.id).map((r) => r.basis), ['assumed']);
    // the dates you set stay when it is worked out again
    h.db.prepare('UPDATE game_meta SET ttb_complete = 3000 WHERE game_id = ?').run(id.da2);
    h.inst.app.sync.assume();
    assert.equal(assumedEntries()[0].playtime_min, 940);
    assertInvariants(h);
    // the platform reports time after all
    h.db.prepare('UPDATE entries SET playtime_min = 90 WHERE id = ?').run(entry.da2);
    h.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, created_at) VALUES (?, 'sync', 'play', 90, ?, ?, ?)").run(entry.da2, NOW - 90 * 60000, NOW, NOW);
    h.inst.app.sync.assume();
    assert.deepEqual(assumedEntries().map((x) => x.game_id), [id.odd]);
    h.db.prepare('DELETE FROM sessions WHERE entry_id = ?').run(entry.da2);
    h.db.prepare('UPDATE entries SET playtime_min = 0 WHERE id = ?').run(entry.da2);
    h.inst.app.sync.assume();
    assert.equal(assumedEntries().length, 2);
    await h.put('/settings', { assumed_hours: false });
    assert.deepEqual(assumedEntries(), []);
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM sessions WHERE basis = 'assumed'").get().n, 0);
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM play_days WHERE basis = 5').get().n, 0);
    assertInvariants(h);
    assert.equal((await h.get('/stats/lifetime')).total_minutes, 300);
  });
});

// Xbox keeps one title per build, and its count of time can sit on another build of the same
// console generation than its achievements: MGS V on a real server had 27 unlocks on the Xbox
// One title (no time) and 71 h on the PC ("Win32") title - the 71 h TrueAchievements shows for the
// Xbox One game. An estimate beside it counted that play twice (59 h more). A 360 build beside a
// modern one with time is another play (a 360 game played again on a One), and keeps its estimate.
describe('assumed hours beside another build of the same game', () => {
  let h; let play; let g; let build; const entry = {};
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    const { db } = h;
    const acc = Number(db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('xbox', 'Xbox', 0, 0)").run().lastInsertRowid);
    const game = db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, ?, ?)');
    const ins = db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at, meta) VALUES (?, ?, 'xbox', ?, ?, ?, ?, ?, ?)");
    const ach = db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)');
    const meta = db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, ttb_main, ttb_extra, ttb_complete, fetched_at) VALUES (?, ?, 'title', ?, ?, ?, ?, ?, 1)");
    const seen = local(2026, 1, 1);
    play = (e, minutes) => db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, created_at) VALUES (?, 'sync', 'play', ?, ?, ?, ?)").run(e, minutes, NOW - minutes * 60000, NOW, NOW);
    g = (title) => { const id = Number(game.run(title, title.toLowerCase(), seen, seen).lastInsertRowid); meta.run(id, id, title, Date.UTC(2015, 8, 1), 2800, 5000, 9000); return id; };
    build = (key, gid, devices, minutes, unlocked, total, last) => {
      const e = Number(ins.run(acc, gid, key, key, minutes, seen, last, JSON.stringify({ devices })).lastInsertRowid);
      for (let i = 0; i < total; i++) ach.run(e, `a${i}`, `A${i}`, i < unlocked ? 1 : 0, i < unlocked ? local(2015, 9, 1 + (i % 28), 21) : null);
      if (minutes) play(e, minutes);
      entry[key] = e;
    };
    const mgs = g('Metal Gear Solid V: The Phantom Pain');
    build('mgs-one', mgs, ['XboxOne', 'XboxSeries'], 0, 27, 46, local(2018, 5, 18));
    build('mgs-pc', mgs, ['Win32'], 4264, 0, 0, local(2025, 10, 30));
    const re = g('Resident Evil 5');
    build('re-360', re, ['Xbox360', 'XboxOne', 'XboxSeries'], 0, 12, 50, local(2012, 3, 1));
    build('re-one', re, ['XboxOne', 'XboxSeries'], 1200, 31, 50, local(2016, 7, 1));
    await h.put('/settings', { assumed_hours: true });
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });
  const sources = () => h.db.prepare("SELECT ext_id FROM entries WHERE account_id IS NULL AND ext_id LIKE 'assumed:%' ORDER BY ext_id").all().map((r) => r.ext_id);

  test('no estimate where another build of the same generation already counts time; a 360 build beside a One build keeps its own', () => {
    assert.deepEqual(sources(), [`assumed:${entry['re-360']}`]);
    assertInvariants(h);
  });

  test('looking for the other builds reads the game\'s copies, not the whole library once per game', () => {
    // (3,000 Xbox games took a second to plan and 20,000 took 40: every one of them read every synced entry)
    const plan = h.db.prepare(`EXPLAIN QUERY PLAN ${OTHER_BUILDS}`).all(1, 'xbox', 2).map((r) => r.detail).join(' ');
    assert.match(plan, /USING INDEX entries_(platform_)?game /, plan);
  });

  test('an estimate made before goes once the other build reports time (the repair on the next sync)', () => {
    h.db.prepare('DELETE FROM sessions WHERE entry_id = ?').run(entry['mgs-pc']);
    h.db.prepare('UPDATE entries SET playtime_min = 0 WHERE id = ?').run(entry['mgs-pc']);
    h.inst.app.sync.assume();
    assert.deepEqual(sources(), [`assumed:${entry['mgs-one']}`, `assumed:${entry['re-360']}`]);
    h.db.prepare('UPDATE entries SET playtime_min = 4264 WHERE id = ?').run(entry['mgs-pc']);
    play(entry['mgs-pc'], 4264);
    h.inst.app.sync.assume();
    assert.deepEqual(sources(), [`assumed:${entry['re-360']}`]);
    assertInvariants(h);
  });

  test('another build you left out of the totals counts no time: the estimate stands until it is counted again', () => {
    const halo = g('Halo 5: Guardians');
    build('halo-one', halo, ['XboxOne', 'XboxSeries'], 0, 20, 60, local(2016, 2, 1));
    build('halo-other', halo, ['XboxOne'], 1, 0, 0, local(2016, 3, 1));
    h.inst.app.sync.assume();
    assert.deepEqual(sources(), [`assumed:${entry['re-360']}`], 'its time counts, a minute of it too: no estimate');
    h.db.prepare('UPDATE entries SET excluded = 1 WHERE id = ?').run(entry['halo-other']);
    h.inst.app.sync.assume();
    assert.deepEqual(sources(), [`assumed:${entry['halo-one']}`, `assumed:${entry['re-360']}`].sort());
    h.db.prepare('UPDATE entries SET excluded = 0 WHERE id = ?').run(entry['halo-other']);
    h.inst.app.sync.assume();
    assert.deepEqual(sources(), [`assumed:${entry['re-360']}`]);
  });
});

// The time Xbox reports for an Xbox 360 game is its play on a newer console only (a 360 never
// reported any). On a real server Max Payne 3 had 15 achievements earned over six evenings in 2012
// and "31 minutes played"; Ninja Gaiden II 41 achievements and 1.4 hours.
describe('assumed hours for the Xbox 360 years of a game Xbox reports time for', () => {
  let h; let add; const entry = {}; const game = {};
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    const { db } = h;
    const acc = Number(db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('xbox', 'Xbox', 0, 0)").run().lastInsertRowid);
    const seen = local(2026, 1, 1);
    const ach = db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, rarity, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0)');
    add = (key, devices, minutes, times, total = 50) => {
      const g = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(key, key, seen, seen).lastInsertRowid);
      const e = Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at, last_played_at, meta) VALUES (?, ?, 'xbox', ?, ?, ?, ?, ?, ?, ?)")
        .run(acc, g, key, key, minutes, 0, seen, local(2021, 2, 3, 22), JSON.stringify({ devices })).lastInsertRowid);
      db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, created_at) VALUES (?, 'sync', 'play', ?, ?, ?, ?)").run(e, minutes, NOW - minutes * 60000, NOW, NOW);
      for (let i = 0; i < total; i++) ach.run(e, `a${i}`, `A${i}`, i < times.length ? 1 : 0, times[i] ?? null, i < times.length ? 40 - i : 5);
      entry[key] = e; game[key] = g;
    };
    const y2012 = Array.from({ length: 15 }, (_, i) => local(2012, 6, 1 + Math.floor(i / 3) * 2, 20, (i % 3) * 25));
    // six evenings in 2012, one more unlock on a Series X in 2021, and 31 minutes by Xbox's count
    add('max payne 3', ['Xbox360', 'XboxOne', 'XboxSeries'], 31, [...y2012, local(2021, 2, 3, 21)]);
    // a 360 game first played on a One: every unlock is from the years Xbox counts
    add('late to it', ['Xbox360', 'XboxOne'], 400, [local(2017, 3, 1, 20), local(2017, 3, 2, 20)]);
    // an Xbox One game with time and old unlocks (a clock set back, a remaster's shared list): not a 360 game
    add('one game', ['XboxOne'], 400, y2012);
    // unknown console (an older sync): nothing is assumed
    add('no devices', undefined, 400, y2012);
    await h.put('/settings', { assumed_hours: true });
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });
  const assumed = () => h.db.prepare("SELECT * FROM entries WHERE account_id IS NULL AND ext_id LIKE 'assumed:%' ORDER BY id").all();

  test('the years before a newer console could run it are assumed from their unlocks alone, and only for a 360 game', () => {
    const es = assumed();
    assert.deepEqual(es.map((e) => e.ext_id), [`assumed:${entry['max payne 3']}`]);
    const calc = JSON.parse(es[0].meta).assumed;
    assert.deepEqual([calc.unlocked, calc.total, calc.sittings, calc.before], [15, 50, 5, XBOX_COUNTS_FROM]);
    assert.ok(es[0].playtime_min >= 300 && es[0].playtime_min <= 900, `${es[0].playtime_min} min for five evenings`);
    assert.equal(es[0].last_played_at, local(2012, 6, 9, 20, 50), 'they end at the last unlock of those years');
    const rows = h.db.prepare('SELECT kind, basis, minutes, window_start, window_end FROM sessions WHERE entry_id = ?').all(es[0].id);
    assert.equal(rows.reduce((a, r) => a + r.minutes, 0), es[0].playtime_min);
    assert.ok(rows.every((r) => r.basis === 'assumed' && r.window_end <= local(2012, 6, 9, 23, 59)), 'all of it in 2012');
    // what Xbox reported is untouched, and both count
    assert.equal(h.db.prepare('SELECT playtime_min FROM entries WHERE id = ?').get(entry['max payne 3']).playtime_min, 31);
    assertInvariants(h);
  });

  test('not a double count, kept in step, and gone with your own hours or the setting off', async () => {
    assert.equal((await h.get('/duplicates')).counts.double_counted, 0);
    assert.equal((await h.get(`/games/${game['max payne 3']}`)).minutes, 31 + assumed()[0].playtime_min);
    h.inst.app.sync.assume();
    assert.equal(assumed().length, 1);
    // hours you give the game yourself say how long it took
    await h.post('/games', { title: 'max payne 3', history: { minutes: 600 } });
    h.inst.app.sync.assume();
    assert.deepEqual(assumed(), []);
    h.db.prepare("DELETE FROM entries WHERE game_id = ? AND ext_id LIKE 'playthrough:%'").run(game['max payne 3']);
    h.inst.app.sync.assume();
    assert.equal(assumed().length, 1);
    await h.put('/settings', { assumed_hours: false });
    assert.deepEqual(assumed(), []);
  });

  test('the day Xbox counts from is June 15, 2015: an unlock the evening before is from the 360 years, one that day is not', async () => {
    assert.equal(XBOX_COUNTS_FROM, Date.UTC(2015, 5, 15));
    const eve = [Date.UTC(2015, 5, 14, 18), Date.UTC(2015, 5, 14, 19), Date.UTC(2015, 5, 14, 23, 59)];
    add('the evening before', ['Xbox360', 'XboxOne'], 200, [...eve, Date.UTC(2015, 5, 15), Date.UTC(2015, 5, 16, 20)]);
    // (its rarest achievement of those years is the third, at 38% of players; the two since are rarer)
    h.db.prepare("UPDATE achievements SET rarity = 1 WHERE entry_id = ? AND ach_id IN ('a3', 'a4')").run(entry['the evening before']);
    add('that day on', ['Xbox360', 'XboxOne'], 200, [Date.UTC(2015, 5, 15), Date.UTC(2015, 5, 16, 20), Date.UTC(2015, 5, 20, 20), Date.UTC(2015, 7, 1, 20)]);
    await h.put('/settings', { assumed_hours: true });
    const made = new Map(assumed().map((e) => [e.ext_id, JSON.parse(e.meta).assumed]));
    assert.deepEqual([...made.keys()].sort(), [`assumed:${entry['max payne 3']}`, `assumed:${entry['the evening before']}`].sort());
    assert.equal(made.get(`assumed:${entry['the evening before']}`).unlocked, 3);
    const want = (rarest) => assume({ unlocked: 3, total: 50, rarest, ...unlockPlay(eve, eve.at(-1)) }).minutes;
    assert.equal(made.get(`assumed:${entry['the evening before']}`).minutes, want(38));
    assert.ok(want(38) < want(20) && want(20) < want(1), `${want(38)}, ${want(20)}, ${want(1)}`);
    await h.put('/settings', { assumed_hours: false });
  });
});

// What an assumption rests on is a platform's unlocks, never a first played date: as one it said
// "Platform reports first and last played dates", was sure of it, and left hours undated that had to
// fit between the first unlock and the last play (4 of 146 games on a real server, 17 hours).
describe('assumed hours: dates, your own answers, and what they must not teach', () => {
  let h; const id = {}; const entry = {}; let db;
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    db = h.db;
    const acc = Number(db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('xbox', 'Xbox', 0, 0)").run().lastInsertRowid);
    const seen = local(2026, 1, 1);
    const xbox = (key, { last = null, unlocked = 0, total = 50, times = [], ttb = [600, 900, 1500], status = 'unset' } = {}) => {
      const g = Number(db.prepare('INSERT INTO games(title, norm_title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(key, key, status, seen, seen).lastInsertRowid);
      const e = Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at) VALUES (?, ?, 'xbox', ?, ?, 0, ?, ?)").run(acc, g, key, key, seen, last).lastInsertRowid);
      for (let i = 0; i < total; i++) db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)').run(e, `a${i}`, `A${i}`, i < unlocked ? 1 : 0, i < unlocked ? times[i % times.length] + i * 60000 : null);
      db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, ttb_main, ttb_extra, ttb_complete, fetched_at) VALUES (?, ?, 'title', ?, ?, ?, ?, ?, 1)").run(g, g, key, Date.UTC(2009, 2, 8), ...ttb);
      id[key] = g; entry[key] = e;
    };
    // one evening: the first unlock half an hour before the last play
    xbox('evening', { last: local(2011, 5, 2, 21) + 30 * 60000, unlocked: 4, times: [local(2011, 5, 2, 21)], ttb: [2000, 4000, 9000] });
    // Xbox's last played time a few hours before the unlocks
    xbox('early last', { last: local(2011, 6, 2, 15), unlocked: 11, times: [local(2011, 6, 2, 21), local(2011, 6, 2, 22)] });
    xbox('stretched', { last: local(2012, 6, 1), unlocked: 20, times: [1, 5, 9, 20].map((d) => local(2012, 5, d, 20)) });
    xbox('excluded hand', { last: local(2013, 5, 1), unlocked: 5, times: [local(2013, 4, 20, 20)] });
    for (let i = 0; i < 6; i++) xbox(`beaten ${i}`, { last: local(2014, 1 + i, 9), unlocked: 1, times: [local(2014, 1 + i, 8)], status: 'beaten' });
    // never launched by Xbox's count; one unlock stamped 1970 and one next week (a console's clock)
    xbox('clock', { unlocked: 4, times: [local(2014, 1, 1, 20), local(2014, 1, 3, 20), 86_400_000, NOW + 7 * 86_400_000] });
    await h.post('/games', { title: 'excluded hand', history: { minutes: 300 } });
    await h.put('/settings', { assumed_hours: true });
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });
  const of = (key) => db.prepare('SELECT * FROM entries WHERE ext_id = ?').get(`assumed:${entry[key]}`);

  test('every hour with a dated unlock gets a date, and no first played date is claimed', () => {
    for (const key of ['evening', 'early last', 'stretched']) {
      const e = of(key); const hist = JSON.parse(e.hist);
      assert.equal(hist.inference.undated, 0, `${key}: ${JSON.stringify(hist.inference)}`);
      assert.equal(hist.first_played_at, undefined);
      assert.ok(!hist.inference.reasons.some((x) => /first and last played/.test(x)), hist.inference.reasons.join());
      assert.notEqual(hist.inference.confidence, 'high', 'guessed hours are never dated with full confidence');
    }
    assertInvariants(h);
  });

  test('stretches you set keep their dates and shares when the hours are worked out again', async () => {
    const e = of('stretched'); const part = Math.round(e.playtime_min / 4);
    await h.patch(`/entries/${e.id}/history`, { stretches: [
      { first_played_at: local(2012, 5, 1, 12), last_played_at: local(2012, 5, 10, 12), minutes: part },
      { first_played_at: local(2012, 5, 20, 12), last_played_at: local(2012, 6, 1, 12), minutes: e.playtime_min - part }] });
    db.prepare('UPDATE game_meta SET ttb_complete = 5000 WHERE game_id = ?').run(id.stretched);
    h.inst.app.sync.assume();
    const now = of('stretched');
    assert.notEqual(now.playtime_min, e.playtime_min);
    const rows = db.prepare('SELECT minutes, window_start, window_end FROM sessions WHERE entry_id = ? ORDER BY window_start').all(now.id);
    assert.equal(rows.length, 2, JSON.stringify(rows));
    assert.equal(rows[0].minutes + rows[1].minutes, now.playtime_min);
    assert.ok(Math.abs(rows[0].minutes / now.playtime_min - 0.25) < 0.01);
    assert.equal(rows[1].window_start, local(2012, 5, 20, 12));
    assertInvariants(h);
  });

  test('a day of the guess you delete stays deleted when the hours are worked out again', async () => {
    const e = of('stretched');
    const [day, other] = db.prepare("SELECT id, minutes, window_start, window_end FROM sessions WHERE entry_id = ? AND kind = 'estimate' ORDER BY window_start").all(e.id);
    await h.del(`/sessions/${day.id}`);
    h.inst.app.sync.assume();
    const now = of('stretched');
    assert.equal(now.playtime_min, e.playtime_min - day.minutes);
    assert.deepEqual(db.prepare('SELECT minutes, window_start FROM sessions WHERE entry_id = ?').all(e.id).map((r) => [r.minutes, r.window_start]), [[other.minutes, other.window_start]]);
    // the guess itself changes: the day still takes its own hours off it, and none of the rest
    db.prepare('UPDATE game_meta SET ttb_complete = 6000 WHERE game_id = ?').run(id.stretched);
    h.inst.app.sync.assume();
    assert.ok(of('stretched').playtime_min > now.playtime_min);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions WHERE entry_id = ? AND window_start <= ? AND window_end >= ?').get(e.id, day.window_end, day.window_start).n, 0);
    assertInvariants(h);
  });

  test('hours by hand that are left out of the totals do not stand in the way of an estimate', () => {
    assert.equal(of('excluded hand'), undefined, 'your own hours count');
    db.prepare('UPDATE entries SET excluded = 1 WHERE game_id = ? AND account_id IS NULL').run(id['excluded hand']);
    h.inst.app.sync.assume();
    assert.ok(of('excluded hand'), 'with them left out, the game is not left at 0 hours');
  });

  test('what the library hands the estimate: a finish where the status says so, the rarest of the unlocked, and only real unlock times', () => {
    const calc = (key) => JSON.parse(of(key).meta).assumed;
    assert.deepEqual([calc('beaten 0').floor, calc('evening').floor], [true, false], 'a game not finished is not raised to its story');
    // a finish that hours counted on another copy may explain raises nothing
    const steam = Number(db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('steam', 'Steam', 0, 0)").run().lastInsertRowid);
    const pc = Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, ?, 'steam', 'pc', 'beaten 1', 500, ?)").run(steam, id['beaten 1'], NOW).lastInsertRowid);
    db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, created_at) VALUES (?, 'sync', 'play', 500, ?, ?, ?)").run(pc, NOW - 500 * 60000, NOW, NOW);
    assert.deepEqual(h.inst.app.sync.assume(), { created: 0, updated: 1, removed: 0 });
    assert.deepEqual([calc('beaten 1').floor, calc('beaten 2').floor], [false, true]);
    // locked achievements are not yours, and a rarity of 0 is no rarity
    const e = entry.evening;
    db.prepare('UPDATE achievements SET rarity = 0.5 WHERE entry_id = ? AND unlocked = 0').run(e);
    [[5, 'a0'], [30, 'a1'], [0, 'a2'], [40, 'a3']].forEach(([r, a]) => db.prepare('UPDATE achievements SET rarity = ? WHERE entry_id = ? AND ach_id = ?').run(r, e, a));
    assert.deepEqual(h.inst.app.sync.assume(), { created: 0, updated: 1, removed: 0 });
    const evening = [0, 1, 2, 3].map((i) => local(2011, 5, 2, 21) + i * 60000);
    const want = (rarest) => assume({ unlocked: 4, total: 50, ttb_main: 2000, ttb_extra: 4000, ttb_complete: 9000, rarest, ...unlockPlay(evening, local(2011, 5, 2, 21) + 30 * 60000) }).minutes;
    assert.equal(of('evening').playtime_min, want(5));
    assert.ok(want(5) < want(1) && want(5) > want(20), `${want(1)}, ${want(5)}, ${want(20)}`);
    // a stamp of 1970 or of next week dates nothing; with no last played date, play ended at the last real unlock
    const c = of('clock'); const hist = JSON.parse(c.hist);
    const real = [local(2014, 1, 1, 20), local(2014, 1, 3, 20) + 60000];
    assert.deepEqual([hist.anchors, c.last_played_at, calc('clock').unlocked, calc('clock').sittings], [real, real[1], 4, 2]);
    assert.equal(c.playtime_min, assume({ unlocked: 4, total: 50, ttb_main: 600, ttb_extra: 900, ttb_complete: 1500, ...unlockPlay(real, real[1]) }).minutes);
  });

  test('an estimate is put right when any part of it is off, and left alone when none is', async () => {
    const still = () => assert.deepEqual(h.inst.app.sync.assume(), { created: 0, updated: 0, removed: 0 });
    still();
    const was = of('early last');
    for (const [column, value] of [['baseline_min', was.baseline_min + 5], ['last_played_at', was.last_played_at - 86_400_000], ['meta', JSON.stringify({ assumed: { minutes: was.playtime_min } })]]) {
      db.prepare(`UPDATE entries SET ${column} = ? WHERE id = ?`).run(value, was.id);
      assert.deepEqual(h.inst.app.sync.assume(), { created: 0, updated: 1, removed: 0 }, column);
      assert.equal(of('early last')[column], was[column], column);
      still();
    }
    // an estimate you confirmed keeps its rows while its hours stand, whatever else is rewritten
    await h.patch(`/entries/${was.id}/history`, { confirm: true });
    const rows = () => db.prepare('SELECT minutes, window_start, window_end, basis FROM sessions WHERE entry_id = ? ORDER BY window_start').all(was.id);
    const kept = rows();
    for (let i = 0; i < 2; i++) {
      db.prepare('UPDATE entries SET meta = ? WHERE id = ?').run(JSON.stringify({ assumed: { minutes: was.playtime_min } }), was.id);
      assert.deepEqual(h.inst.app.sync.assume(), { created: 0, updated: 1, removed: 0 });
      assert.deepEqual(rows(), kept);
      assert.equal(JSON.parse(of('early last').hist).manual.chunks.length, kept.length);
    }
    assertInvariants(h);
  });

  test('the summary names the five largest estimates, largest first', async () => {
    const { top, games } = await h.get('/history/assumed');
    assert.ok(games > 5, `${games} estimates`);
    assert.equal(top.length, 5);
    assert.deepEqual(top.map((x) => x.minutes), top.map((x) => x.minutes).sort((a, b) => b - a));
  });

  test('an estimate made from the typical time does not teach your pace against the typical time', () => {
    assert.ok(JSON.parse(of('beaten 0').meta).assumed.typical, 'IGDB\'s time weighed in');
    assert.equal(paceStats(db).games, 0);
  });
});

// The fit behind the guess is one library's. A library whose own games with real hours usually
// took far less (or more) than the guess says of them has its guesses on that platform scaled.
describe('assumed hours tuned to the library\'s own games', () => {
  let h; let acc; let psn; let target; let n = 0;
  const evenings = Array.from({ length: 5 }, (_, d) => [0, 20, 40].map((m) => local(2012, 5, 1 + d, 20, m))).flat();
  const add = (title, { minutes = 0, devices = ['XboxOne'], account = acc, platform = 'xbox', times = evenings, last = null } = {}) => {
    const { db } = h; const seen = local(2026, 1, 1);
    const g = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(title, title.toLowerCase(), seen, seen).lastInsertRowid);
    const e = Number(db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at, last_played_at, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(account, g, platform, `t${++n}`, title, minutes, 0, seen, last, JSON.stringify({ devices })).lastInsertRowid);
    const ach = db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)');
    for (let i = 0; i < 50; i++) ach.run(e, `a${i}`, `A${i}`, i < times.length ? 1 : 0, times[i] ?? null);
    if (minutes) db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, created_at) VALUES (?, 'sync', 'play', ?, ?, ?, ?)").run(e, minutes, NOW - minutes * 60000, NOW, NOW);
    return e;
  };
  const assumed = () => h.db.prepare("SELECT * FROM entries WHERE account_id IS NULL AND ext_id LIKE 'assumed:%' ORDER BY id").all();
  const calc = (e) => JSON.parse(e.meta).assumed;
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    acc = Number(h.db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('xbox', 'Xbox', 0, 0)").run().lastInsertRowid);
    psn = Number(h.db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('psn', 'PSN', 0, 0)").run().lastInsertRowid);
    // an Xbox 360 game with no time: five evenings of three unlocks, 445 minutes by the guess
    target = add('Old 360 Game', { devices: ['Xbox360'] });
    // 39 Xbox One games with the same unlocks that took half of that
    for (let i = 0; i < 39; i++) add(`Short Game ${i}`, { minutes: 222 });
    await h.put('/settings', { assumed_hours: true });
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('under forty games with real hours: the guess stands', async () => {
    const [e] = assumed();
    assert.deepEqual([e.ext_id, e.playtime_min, calc(e).own], [`assumed:${target}`, 445, undefined]);
    assert.deepEqual((await h.get('/history/assumed')).tuned, []);
  });

  test('games that say nothing of it: an Xbox 360 title\'s time, another platform, a copy left out, a game with no unlocks', () => {
    // (Xbox counts a 360 title's time on a newer console only, so its ratio is no ratio)
    for (let i = 0; i < 30; i++) add(`360 With Time ${i}`, { minutes: 20, devices: ['Xbox360', 'XboxOne'], times: evenings.map((t) => t + 5 * 365 * 86_400_000) });
    for (let i = 0; i < 30; i++) add(`PlayStation Game ${i}`, { minutes: 222, account: psn, platform: 'psn' });
    for (let i = 0; i < 5; i++) h.db.prepare('UPDATE entries SET excluded = 1 WHERE id = ?').run(add(`Left Out ${i}`, { minutes: 222 }));
    for (let i = 0; i < 5; i++) add(`No Unlocks ${i}`, { minutes: 222, times: [] });
    h.inst.app.sync.assume();
    assert.deepEqual(assumed().map((e) => [e.ext_id, e.playtime_min]), [[`assumed:${target}`, 445]]);
  });

  test('forty or more that usually took half the guess: the guesses come down, and say so', async () => {
    for (let i = 0; i < 6; i++) add(`Short Game ${39 + i}`, { minutes: 222 });
    // a few played for a thousand hours do not move the usual game
    for (let i = 0; i < 5; i++) add(`Forever Game ${i}`, { minutes: 60000 });
    h.inst.app.sync.assume();
    const [e] = assumed();
    const c = calc(e);
    assert.deepEqual([e.playtime_min, c.minutes, c.own], [290, 290, 0.65], '50 games count for 5 / 8 of what they say');
    assert.ok(c.low < 290 && c.high > 290);
    assert.deepEqual((await h.get('/history/assumed')).tuned, [{ platform: 'xbox', scale: 0.65, games: 50 }]);
    assert.equal(h.db.prepare('SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ?').get(e.id).m, 290, 'its dated history adds up to the new hours');
    assertInvariants(h);
    // PlayStation has under forty such games of its own, and Xbox's say nothing of it
    const ps3 = add('Old PS3 Game', { account: psn, platform: 'psn', devices: undefined });
    h.inst.app.sync.assume();
    assert.deepEqual(assumed().map((x) => [x.ext_id, x.playtime_min, calc(x).own]), [[`assumed:${target}`, 290, 0.65], [`assumed:${ps3}`, 445, undefined]]);
  });

  test('worked out again it stays put, and a few more games do not move it', () => {
    const before = assumed().map((e) => [e.id, e.playtime_min, e.meta]);
    assert.deepEqual(h.inst.app.sync.assume(), { created: 0, updated: 0, removed: 0 });
    for (let i = 0; i < 8; i++) add(`Longer Game ${i}`, { minutes: 445 });
    assert.deepEqual(h.inst.app.sync.assume(), { created: 0, updated: 0, removed: 0 });
    assert.deepEqual(assumed().map((e) => [e.id, e.playtime_min, e.meta]), before);
  });

  test('the games change their mind: the scale follows, and goes when they agree with the guess', async () => {
    for (let i = 0; i < 70; i++) add(`As Guessed ${i}`, { minutes: 445 });
    h.inst.app.sync.assume();
    const e = assumed().find((x) => x.ext_id === `assumed:${target}`);
    assert.deepEqual([e.playtime_min, calc(e).own], [445, undefined]);
    assert.deepEqual((await h.get('/history/assumed')).tuned, []);
    assertInvariants(h);
  });

  test('an Xbox 360 game\'s years on the 360 are scaled like any other guess', () => {
    for (let i = 0; i < 150; i++) add(`Long Game ${i}`, { minutes: 890 });
    const both = add('360 Then Series', { minutes: 31, devices: ['Xbox360', 'XboxSeries'], times: [...evenings, local(2021, 2, 3, 21)], last: local(2021, 2, 3, 22) });
    h.inst.app.sync.assume();
    const by = new Map(assumed().map((x) => [x.ext_id, calc(x)]));
    assert.ok(by.get(`assumed:${target}`).own > 1.3, `${by.get(`assumed:${target}`).own}`);
    assert.deepEqual([by.get(`assumed:${both}`).own, by.get(`assumed:${both}`).before], [by.get(`assumed:${target}`).own, XBOX_COUNTS_FROM]);
    assert.equal(by.get(`assumed:${both}`).minutes, by.get(`assumed:${target}`).minutes);
  });

  test('off: nothing is left', async () => {
    await h.put('/settings', { assumed_hours: false });
    assert.deepEqual(assumed(), []);
    assertInvariants(h);
  });
});

// Past 300 games with real hours the scale reads every 2nd, 4th, 8th... of them. Which ones matters:
// in the library the guess was fitted to, the games last played ran 6% to 18% under the rest, enough
// to move a scale; and a different draw on every sync would move it now and then by chance.
describe('assumed hours tuned to a large library: the whole of it speaks, not its newest games', () => {
  let h;
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    const { db } = h; const seen = local(2026, 1, 1);
    const acc = Number(db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('xbox', 'Xbox', 0, 0)").run().lastInsertRowid);
    const game = db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, ?, ?)');
    const entry = db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at, meta) VALUES (?, ?, 'xbox', ?, ?, ?, 0, ?, ?)");
    const ach = db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, 0, 0)');
    const played = db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, created_at) VALUES (?, 'sync', 'play', ?, ?, ?, ?)");
    const evenings = Array.from({ length: 5 }, (_, d) => [0, 20, 40].map((m) => local(2012, 5, 1 + d, 20, m))).flat();
    const add = (title, minutes, devices) => {
      const g = Number(game.run(title, title.toLowerCase(), seen, seen).lastInsertRowid);
      const e = Number(entry.run(acc, g, title, title, minutes, seen, JSON.stringify({ devices })).lastInsertRowid);
      evenings.forEach((t, i) => ach.run(e, `a${i}`, `A${i}`, t));
      if (minutes) played.run(e, minutes, NOW - minutes * 60000, NOW, NOW);
    };
    db.exec('BEGIN');
    add('Old 360 Game', 0, ['Xbox360']);
    // 500 games added first that took twice the guess, then 300 added lately that took half of it
    for (let i = 0; i < 500; i++) add(`Long Ago ${i}`, 890, ['XboxOne']);
    for (let i = 0; i < 300; i++) add(`Lately ${i}`, 222, ['XboxSeries']);
    db.exec('COMMIT');
    await h.put('/settings', { assumed_hours: true });
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('five in eight of the library took twice the guess: so do five in eight of the games read', async () => {
    const [e] = h.db.prepare("SELECT * FROM entries WHERE account_id IS NULL AND ext_id LIKE 'assumed:%'").all();
    assert.deepEqual([e.playtime_min, JSON.parse(e.meta).assumed.own], [825, 1.85]);
    assert.deepEqual((await h.get('/history/assumed')).tuned, [{ platform: 'xbox', scale: 1.85, games: 200 }], 'every fourth of 800');
    assert.deepEqual(h.inst.app.sync.assume(), { created: 0, updated: 0, removed: 0 });
    assertInvariants(h);
  });

  test('one more game leaves the games read as they were, but for itself', async () => {
    const { db } = h;
    const g = Number(db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('One More', 'one more', 0, 0)").run().lastInsertRowid);
    const e = Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at, meta) VALUES (1, ?, 'xbox', 'one more', 'One More', 9000, 9000, 0, '{\"devices\":[\"XboxSeries\"]}')").run(g).lastInsertRowid);
    db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, 0, 0)').run(e, 'a0', 'A0', local(2025, 5, 1, 20));
    assert.deepEqual(h.inst.app.sync.assume(), { created: 0, updated: 0, removed: 0 });
    assert.deepEqual((await h.get('/history/assumed')).tuned, [{ platform: 'xbox', scale: 1.85, games: 201 }]);
  });

  test('up to 300 games are all read; 350 are too many, so every second one is', async () => {
    h.db.prepare("UPDATE entries SET excluded = 1 WHERE account_id IS NOT NULL AND (title LIKE 'Lately %' OR title = 'One More' OR (title LIKE 'Long Ago %' AND CAST(substr(title, 10) AS INTEGER) >= 350))").run();
    h.inst.app.sync.assume();
    assert.deepEqual((await h.get('/history/assumed')).tuned, [{ platform: 'xbox', scale: 1.85, games: 175 }]);
    h.db.prepare("UPDATE entries SET excluded = 1 WHERE account_id IS NOT NULL AND title LIKE 'Long Ago %' AND CAST(substr(title, 10) AS INTEGER) >= 300").run();
    h.inst.app.sync.assume();
    assert.deepEqual((await h.get('/history/assumed')).tuned, [{ platform: 'xbox', scale: 1.85, games: 300 }]);
  });

  test('an estimate from before there was a scale counts as none in use; the games read are guessed by their own rarest achievement', async () => {
    const { db } = h;
    const old = db.prepare("SELECT id, meta FROM entries WHERE account_id IS NULL AND ext_id LIKE 'assumed:%'").get();
    const meta = JSON.parse(old.meta); delete meta.assumed.own;
    db.prepare('UPDATE entries SET meta = ? WHERE id = ?').run(JSON.stringify(meta), old.id);
    h.inst.app.sync.assume();
    assert.deepEqual((await h.get('/history/assumed')).tuned, [{ platform: 'xbox', scale: 1.9, games: 300 }], '300 games at twice the guess say 1.9; from 1.85 that was no move, from none it is');
    // rare achievements in the games read: each is guessed longer, so they ran less over the guess
    db.prepare("UPDATE achievements SET rarity = 5 WHERE entry_id IN (SELECT id FROM entries WHERE account_id IS NOT NULL AND excluded = 0 AND playtime_min > 0)").run();
    h.inst.app.sync.assume();
    assert.deepEqual((await h.get('/history/assumed')).tuned, [{ platform: 'xbox', scale: 1.5, games: 300 }]);
  });
});

// IGDB's release is a calendar day kept at midnight UTC: 8 pm the evening before in New York
test('the release date of a game with assumed hours is its own day in the Americas: on its series page, its launch star, its year and its history', async (t) => {
  const zone = process.env.TZ;
  process.env.TZ = 'America/New_York';
  guardNetwork(); clock.install(local(2026, 3, 18, 15));
  let h;
  t.after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  h = await startApp();
  const { db } = h;
  const seen = local(2026, 1, 1);
  const acc = Number(db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('xbox', 'Xbox', 0, 0)").run().lastInsertRowid);
  const add = (title, out, unlocked) => {
    const g = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(title, title.toLowerCase(), seen, seen).lastInsertRowid);
    const e = Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at) VALUES (?, ?, 'xbox', ?, ?, 0, ?, ?)").run(acc, g, `x${g}`, title, seen, unlocked + 6 * 86_400_000).lastInsertRowid);
    for (let i = 0; i < 20; i++) db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)').run(e, `a${i}`, `A${i}`, i < 8 ? 1 : 0, i < 8 ? unlocked + i * 86_400_000 / 2 : null);
    db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, ttb_main, ttb_extra, ttb_complete, fetched_at) VALUES (?, ?, 'title', ?, ?, 600, 900, 1200, 1)").run(g, g, title, out);
    return g;
  };
  // out Sep 25; the first achievement the evening after (a day from its release, two from Sep 24)
  const halo = add('Halo 3', Date.UTC(2007, 8, 25), local(2007, 9, 26, 20));
  const newYear = add('Out On New Year', Date.UTC(2010, 0, 1), local(2010, 1, 20, 20));
  await h.put('/settings', { assumed_hours: true });
  const made = db.prepare("SELECT id, game_id, hist FROM entries WHERE ext_id LIKE 'assumed:%' ORDER BY id").all();
  assert.deepEqual(made.map((e) => [e.game_id, JSON.parse(e.hist).release_at]), [[halo, Date.UTC(2007, 8, 25)], [newYear, Date.UTC(2010, 0, 1)]]);

  const proof = launchProof(db, [halo]);
  assert.deepEqual(launchOf(proof, { id: halo, uid: String(halo), year: 2007 }), { released: '2007-09-25', launch: true });
  const games = new Map(libraryGames(db, Date.now()).map((g) => [g.id, g]));
  assert.equal(dayKey(games.get(halo).release_at), '2007-09-25');
  assert.deepEqual([dayKey(games.get(newYear).release_at), games.get(newYear).release_year], ['2010-01-01', 2010]);

  const { marks } = await h.get(`/entries/${made[0].id}/history/context`);
  assert.deepEqual(marks.filter((m) => m.label === 'Released').map((m) => [dayKey(m.at), m.source]), [['2007-09-25', 'IGDB: Halo 3']], 'IGDB\'s date, not a store\'s');
});
