// Assumed hours (services/assumed.js): with the setting on, a game a platform reports achievements
// for and no playtime (Xbox 360, PS3) gets hours of its own - IGDB's typical time x the share of
// its achievements unlocked, dated by the unlocks - as an entry beside the platform's, told apart
// as 'assumed' everywhere. Off (the default) leaves nothing behind.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { assume, unlockDays, MAX_TYPICAL } from '../src/services/assumed.js';
import { paceStats } from '../src/services/insights.js';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession, assertInvariants } from './suite/helpers/sessions-stats-harness.js';

const NOW = local(2026, 3, 18, 15);
const DA2 = 1550; // Dragon Age 2: 36 of 65 on a 60-hour game, unlocked on seven days

describe('the hours assumed for one game', () => {
  test('typical time x the share of achievements, from the longest time IGDB knows', () => {
    assert.deepEqual(assume({ unlocked: 36, total: 65, ttb_main: 1500, ttb_extra: 2400, ttb_complete: 3600 }), { minutes: 1995, typical_minutes: 3600, typical: 'complete', share: 0.554, floor: false, unlock_days: 0, capped: false });
    assert.equal(assume({ unlocked: 10, total: 40, ttb_main: 600, ttb_extra: 1200 }).typical, 'extra');
    assert.equal(assume({ unlocked: 10, total: 40, ttb_main: 600 }).minutes, 375, 'all of a game is about 2.5 times its main story');
    assert.equal(assume({ unlocked: 10, total: 40, ttb_main: 600, ttb_extra: 1200 }).minutes, 495, 'and 1.65 times the main story with extras');
  });
  test('nothing without unlocks or a typical time; a finished game is at least its main story; no endless game', () => {
    assert.equal(assume({ unlocked: 0, total: 40, ttb_main: 600 }), null);
    assert.equal(assume({ unlocked: 5, total: 40 }), null);
    assert.deepEqual(assume({ unlocked: 4, total: 40, ttb_main: 600, ttb_complete: 2000, finished: true }), { minutes: 600, typical_minutes: 2000, typical: 'complete', share: 0.1, floor: true, unlock_days: 0, capped: false });
    assert.equal(assume({ unlocked: 40, total: 40, ttb_complete: 751457 }).minutes, MAX_TYPICAL);
    assert.equal(assume({ unlocked: 1, total: 1000, ttb_main: 600 }).minutes, 15, 'never less than a quarter of an hour');
  });

  // real games whose hours the achievements alone got badly wrong
  test('the days with an unlock count for more than the share of the achievements', () => {
    const halo3 = { unlocked: 17, total: 79, ttb_main: 462, dated: 17, span_days: 35 };
    const at = (days) => assume({ ...halo3, days }).minutes;
    assert.ok(at(6) > 9 * 60 && at(6) < 14 * 60, `six evenings of Halo 3 are no 1.7 hours: ${at(6)}`);
    assert.ok(at(1) < at(2) && at(2) < at(6) && at(6) < at(12), 'more days, more hours');
    // a completionist time of 148 h x 16 of 47 said 50 hours for three days of play
    const conviction = assume({ unlocked: 16, total: 47, ttb_main: 720, ttb_extra: 1320, ttb_complete: 8880, dated: 16, days: 3, span_days: 4.1 });
    assert.ok(conviction.minutes < 15 * 60, `${conviction.minutes}`);
    // unlocks earned offline have no time: the days then say less, and nothing when none has one
    const base = { unlocked: 49, total: 72, ttb_complete: 5860 };
    const alone = assume(base).minutes;
    const some = assume({ ...base, dated: 12, days: 3, span_days: 400 }).minutes;
    const all = assume({ ...base, dated: 49, days: 3, span_days: 400 }).minutes;
    assert.ok(all < some && some < alone, `${all} < ${some} < ${alone}`);
  });
  test('never more than its days can hold, a finished game too; a few unlocks do not say when play began', () => {
    const gta = { unlocked: 13, total: 58, ttb_main: 6900, ttb_extra: 7600, ttb_complete: 12000, dated: 12, days: 7, finished: true };
    const at = (days) => { const a = assume({ ...gta, span_days: days }); return [a.minutes, a.capped, a.floor]; };
    assert.deepEqual(at(7), [480 + 7 * 240, true, false]);
    assert.deepEqual(at(60), [6900, false, true]);
    assert.equal(assume({ unlocked: 1, total: 50, ttb_main: 900, dated: 1, days: 1, span_days: 0, finished: true }).minutes, 900);
  });
  test('what unlock times say: local days, the span to the last play, and stamps of a console coming online', () => {
    const t = (d, h = 21) => local(2011, 3, d, h);
    assert.deepEqual(unlockDays([]), { dated: 0, days: 0, span_days: 0 });
    assert.deepEqual(unlockDays([t(1), t(1, 22), t(3)], t(5)), { dated: 3, days: 2, span_days: 4 });
    assert.equal(unlockDays([t(1), t(3)], t(1, 20)).span_days, 2, 'a last played time before the last unlock is stale');
    assert.equal(unlockDays(Array.from({ length: 30 }, () => t(1))).dated, 1, 'thirty unlocks in one minute were not earned then');
    assert.equal(unlockDays([t(1), t(1), t(1)]).dated, 3, 'an ending gives a few at once');
  });
  test('any evidence: within 15 minutes and 200 hours, and never fewer hours for more unlocks on more days', () => {
    let seed = 7; const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 3000; i++) {
      const total = 1 + Math.floor(rnd() * 100); const unlocked = 1 + Math.floor(rnd() * total); const days = 1 + Math.floor(rnd() * unlocked);
      const times = { ttb_main: rnd() < 0.7 ? Math.round(rnd() * 5000) : null, ttb_extra: rnd() < 0.7 ? Math.round(rnd() * 9000) : null, ttb_complete: rnd() < 0.7 ? Math.round(rnd() * 80000) : null };
      const o = { unlocked, total, ...times, dated: unlocked, days, span_days: days * (1 + rnd() * 5), finished: rnd() < 0.3 };
      const a = assume(o);
      if (!a) continue;
      assert.ok(a.minutes >= 15 && a.minutes <= MAX_TYPICAL && a.minutes % 5 === 0, JSON.stringify([o, a]));
      if (unlocked < total && unlocked >= 5) assert.ok(assume({ ...o, unlocked: unlocked + 1, dated: unlocked + 1, days: days + 1, span_days: o.span_days + 1 }).minutes >= a.minutes, JSON.stringify([o, a]));
    }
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
    assert.deepEqual([a.enabled, a.games, a.minutes, a.no_typical, a.counted_games, a.counted_minutes], [false, 1, DA2, 1, 0, 0]);
    assert.deepEqual(a.by_platform, [{ platform: 'xbox', games: 1, minutes: DA2 }]);
    assert.equal((await h.get('/stats/lifetime')).assumed_minutes, 0);
  });

  test('on: an entry of its own beside the platform\'s, dated by the unlocks, and told apart everywhere', async () => {
    await h.put('/settings', { assumed_hours: true });
    const es = assumedEntries();
    assert.deepEqual(es.map((e) => [e.game_id, e.platform, e.ext_id, e.playtime_min, e.baseline_min]), [[id.da2, 'xbox', `assumed:${entry.da2}`, DA2, DA2]]);
    assert.deepEqual(JSON.parse(es[0].meta).assumed, { source_entry: entry.da2, unlocked: 36, total: 65, minutes: DA2, typical_minutes: 3600, typical: 'complete', share: 0.554, floor: false, unlock_days: 7, capped: false });
    // what the platform reported is untouched
    assert.equal(h.db.prepare('SELECT playtime_min FROM entries WHERE id = ?').get(entry.da2).playtime_min, 0);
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
    assert.equal(stats.minutes_by_basis.assumed, DA2);
    assert.equal(stats.minutes_by_basis.estimated + stats.minutes_by_basis.anchored, 300 - (await h.get('/stats/lifetime')).baseline_minutes, 'history that is not assumed keeps its own kinds');
    assert.equal(stats.sessions, 0, 'no session, no streak: history');
    const life = await h.get('/stats/lifetime');
    assert.deepEqual([life.assumed_minutes, life.assumed_games, life.total_minutes], [DA2, 1, DA2 + 300]);
    const a = await h.get('/history/assumed');
    assert.deepEqual([a.enabled, a.counted_games, a.counted_minutes], [true, 1, DA2]);
  });

  test('not a double count, not exported, kept in step: real time from the platform or the setting off takes it away', async () => {
    assert.equal((await h.get('/duplicates')).counts.double_counted, 0);
    const exp = await h.get('/export');
    assert.ok(!JSON.stringify(exp).includes('assumed'), 'an export holds what was reported and entered');
    // "Looks right" keeps the hours assumed
    const e = assumedEntries()[0];
    await h.patch(`/entries/${e.id}/history`, { confirm: true });
    assert.deepEqual(h.db.prepare('SELECT DISTINCT basis FROM sessions WHERE entry_id = ?').all(e.id).map((r) => r.basis), ['assumed']);
    // the dates you set stay when it is worked out again
    h.db.prepare('UPDATE game_meta SET ttb_complete = 3000 WHERE game_id = ?').run(id.da2);
    h.inst.app.sync.assume();
    assert.equal(assumedEntries()[0].playtime_min, 1460);
    assertInvariants(h);
    // the platform reports time after all
    h.db.prepare('UPDATE entries SET playtime_min = 90 WHERE id = ?').run(entry.da2);
    h.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, created_at) VALUES (?, 'sync', 'play', 90, ?, ?, ?)").run(entry.da2, NOW - 90 * 60000, NOW, NOW);
    h.inst.app.sync.assume();
    assert.deepEqual(assumedEntries(), []);
    h.db.prepare('DELETE FROM sessions WHERE entry_id = ?').run(entry.da2);
    h.db.prepare('UPDATE entries SET playtime_min = 0 WHERE id = ?').run(entry.da2);
    h.inst.app.sync.assume();
    assert.equal(assumedEntries().length, 1);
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
  let h; let play; const entry = {};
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
    const g = (title) => { const id = Number(game.run(title, title.toLowerCase(), seen, seen).lastInsertRowid); meta.run(id, id, title, Date.UTC(2015, 8, 1), 2800, 5000, 9000); return id; };
    const build = (key, gid, devices, minutes, unlocked, total, last) => {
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

  test('hours by hand that are left out of the totals do not stand in the way of an estimate', () => {
    assert.equal(of('excluded hand'), undefined, 'your own hours count');
    db.prepare('UPDATE entries SET excluded = 1 WHERE game_id = ? AND account_id IS NULL').run(id['excluded hand']);
    h.inst.app.sync.assume();
    assert.ok(of('excluded hand'), 'with them left out, the game is not left at 0 hours');
  });

  test('an estimate made from the typical time does not teach your pace against the typical time', () => {
    assert.ok(of('beaten 0').playtime_min >= 600);
    assert.equal(paceStats(db).games, 0);
  });
});
