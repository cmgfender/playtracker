// Facts for today (GET /stats/facts), the finish forecast of a game (GET /games/:id/forecast), how
// long the backlog would take (GET /stats/backlog), and the weekly summary carrying facts.
//
// Sessions are logged through the API at local wall-clock times, so the file passes in any timezone.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';
import { spanText } from '../src/services/forecast.js';

// Wednesday 2026-03-18 15:00 local
const NOW = local(2026, 3, 18, 15);
const meta = (h, id, main, extra = null) => h.db.prepare("INSERT INTO game_meta(game_id, matched_by, ttb_main, ttb_extra, fetched_at) VALUES (?, 'title', ?, ?, ?)").run(id, main, extra, NOW);

describe('facts for today', () => {
  let h; let g;
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    g = {};
    for (const t of ['Anniversary', 'Played', 'Peak', 'Century', 'Returner', 'Today', 'Daily']) g[t] = await addGame(h, t);
    // started two years ago today, played for two weeks, not since
    await logSession(h, g.Anniversary, local(2024, 3, 18, 20), 90);
    await logSession(h, g.Anniversary, local(2024, 4, 2, 20), 60);
    // last played a year ago today
    await logSession(h, g.Played, local(2025, 1, 5, 19), 240);
    await logSession(h, g.Played, local(2025, 3, 18, 19), 120);
    // its biggest day was a year ago today (neither its first nor its last)
    await logSession(h, g.Peak, local(2025, 3, 1, 19), 60);
    await logSession(h, g.Peak, local(2025, 3, 18, 12), 300);
    await logSession(h, g.Peak, local(2025, 4, 1, 19), 60);
    // an ordinary day of a game still played: a year ago today, and last week
    await logSession(h, g.Daily, local(2025, 3, 10, 19), 60);
    await logSession(h, g.Daily, local(2025, 3, 18, 8), 90);
    await logSession(h, g.Daily, local(2026, 3, 9, 19), 60);
    // 99 hours in January, 2 more this week: past 100
    for (let d = 20; d <= 28; d++) await logSession(h, g.Century, local(2026, 1, d, 9), 660);
    await logSession(h, g.Century, local(2026, 3, 16, 19), 120);
    // back after more than six months
    await logSession(h, g.Returner, local(2025, 9, 1, 19), 60);
    await logSession(h, g.Returner, local(2026, 3, 17, 19), 60);
    await logSession(h, g.Today, local(2026, 3, 18, 10), 30);
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('the most notable first: a game\'s first, last and biggest day on this date, a round number passed, a return; then one standing fact', async () => {
    const r = await h.get('/stats/facts');
    assert.equal(r.day, '2026-03-18');
    assert.deepEqual(r.facts.slice(0, 5).map((f) => [f.kind, f.text]), [
      ['on_this_day', '2 years ago today you started Anniversary: you played it for 2 weeks, 2h 30m in all.'],
      ['on_this_day', 'A year ago today was the last time you played Played (6h in all).'],
      ['on_this_day', 'A year ago today was your biggest day in Peak: 5h.'],
      ['milestone', 'You passed 100 hours in Century this week: the first game you have taken that far.'],
      ['comeback', 'You came back to Returner after 6 months away.'],
    ]);
    const [started, last, peak, milestone, comeback, standing] = r.facts;
    assert.deepEqual([started.game_id, started.event, started.years_ago, started.day, started.minutes, started.bold], [g.Anniversary, 'started', 2, '2024-03-18', 150, '2 years ago today']);
    assert.deepEqual([last.game_id, last.event, last.years_ago, last.day, last.minutes], [g.Played, 'last_played', 1, '2025-03-18', 360]);
    assert.deepEqual([peak.game_id, peak.event, peak.day, peak.minutes], [g.Peak, 'biggest_day', '2025-03-18', 300]);
    assert.deepEqual([milestone.game_id, milestone.hours, milestone.minutes, milestone.games_reached, milestone.day, milestone.bold], [g.Century, 100, 6060, 1, '2026-03-16', '100 hours']);
    assert.deepEqual([comeback.game_id, comeback.gap_days, comeback.day], [g.Returner, 197, '2026-03-17']);
    // one of the standing facts, picked by the day: it fills in, below everything that happened
    assert.equal(standing.kind, 'standing');
    assert.ok(standing.text.length > 20 && standing.score < comeback.score);
    for (const f of r.facts) assert.ok(f.text.includes(f.bold), `${f.kind}: the bold part is part of the text`);
    assert.deepEqual(r.on_this_day.map((f) => f.game_id), [g.Anniversary, g.Played, g.Peak]);
    // the TV's On this day frame prints the game's art: the showcase sends art for every one of them
    const show = await h.get('/showcase');
    assert.deepEqual(show.facts.on_this_day.map((f) => f.game_id), [g.Anniversary, g.Played, g.Peak]);
    for (const f of show.facts.on_this_day) assert.ok(String(f.game_id) in show.art, `art for ${f.title}`);
    // any ordinary day on this date in an earlier year, for the TV on a day with no anniversary:
    // each year's most played game that day, newest first, never one of Home's facts
    assert.deepEqual(show.played_on_this_day.map((f) => [f.year, f.game_id, f.minutes, f.event, f.years_ago]), [[2025, g.Peak, 300, 'played', 1], [2024, g.Anniversary, 90, 'played', 2]]);
    assert.equal(show.played_on_this_day[0].text, 'A year ago today you played Peak for 5h.');
    assert.equal(show.played_on_this_day[0].text.slice(show.played_on_this_day[0].title_at), 'Peak for 5h.');
    for (const f of show.played_on_this_day) assert.ok(String(f.game_id) in show.art, `art for ${f.title}`);
    assert.ok(!r.facts.some((f) => f.event === 'played'), 'Home keeps to anniversaries');
    // the TV's lava lamp: a drop for each day of this week with play, its size and platform
    assert.deepEqual(show.week_days.map((d) => [d.day, d.minutes]), [['2026-03-16', 120], ['2026-03-17', 60], ['2026-03-18', 30]]);
    const platforms = new Set(h.db.prepare('SELECT DISTINCT platform FROM play_days').all().map((x) => x.platform));
    for (const d of show.week_days) assert.ok(platforms.has(d.platform), d.platform);
    assert.ok(r.facts.every((f, i) => !i || r.facts[i - 1].score >= f.score), 'by score');
  });

  test('what is not news is not said: an ordinary day a year ago, a three-day streak, a week like any other', async () => {
    const r = await h.get('/stats/facts?limit=20');
    assert.ok(!r.facts.some((f) => f.game_id === g.Daily), 'Daily was played a year ago today, as on many days');
    assert.deepEqual(r.facts.filter((f) => ['streak', 'big_week', 'rank', 'record_session', 'record_day'].includes(f.kind)), []);
    assert.equal(r.facts.filter((f) => f.kind === 'standing').length, 1, 'one standing fact a day');
  });

  test('one fact per game; limit cuts the list but on_this_day keeps every anniversary', async () => {
    const r = await h.get('/stats/facts?limit=20');
    const ids = r.facts.map((f) => f.game_id).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length);
    const one = await h.get('/stats/facts?limit=1');
    assert.equal(one.facts.length, 1);
    assert.equal(one.on_this_day.length, 3);
    assert.equal((await h.call('GET', '/stats/facts?limit=0')).status, 200, 'a limit out of range is clamped');
  });

  test('the weekly summary carries today\'s anniversary and one more fact, in the numbers and in the text', async () => {
    const s = await h.get('/summary/week');
    assert.deepEqual(s.facts.map((f) => f.kind), ['on_this_day', 'milestone']);
    const lines = s.text.split('\n');
    assert.deepEqual(lines.slice(-2), ['On this day: 2 years ago today you started Anniversary: you played it for 2 weeks, 2h 30m in all.', 'Did you know: You passed 100 hours in Century this week: the first game you have taken that far.']);
    const thisWeek = await h.get('/summary/week?weeks_ago=0');
    assert.equal(thisWeek.facts, undefined, 'only last week\'s summary, the one that is sent');
    assert.doesNotMatch(thisWeek.text, /On this day/);
  });

  test('the next day: nothing happened on March 19, and what happened this week has faded a little', async () => {
    const today = (await h.get('/stats/facts?limit=20')).facts.find((f) => f.kind === 'milestone').score;
    clock.install(local(2026, 3, 19, 9));
    try {
      const r = await h.get('/stats/facts?limit=20');
      assert.equal(r.day, '2026-03-19');
      assert.deepEqual(r.on_this_day, []);
      const m = r.facts.find((f) => f.kind === 'milestone');
      assert.ok(m, 'still this week');
      assert.equal(Math.round((today - m.score) * 10) / 10, 3, 'three points a day');
    } finally { clock.install(NOW); }
  });
});

describe('the TV\'s On this day in a library whose earlier years are estimated history', () => {
  let h; let g;
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    g = {};
    for (const t of ['Halo', 'Forza', 'Bloodborne', 'Tracked', 'Hidden']) g[t] = await addGame(h, t);
    const entry = async (id) => (await h.get(`/games/${id}`)).entries[0].id;
    const ach = h.db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, rarity, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, 0, 0)');
    // no tracked play in earlier years at all, only what the platforms dated
    await logSession(h, g.Halo, local(2026, 3, 2, 19), 60);
    await logSession(h, g.Forza, local(2026, 3, 2, 21), 60);
    await logSession(h, g.Bloodborne, local(2026, 3, 3, 19), 60);
    await logSession(h, g.Hidden, local(2026, 3, 3, 21), 60);
    const [halo, forza, blood, hidden] = [await entry(g.Halo), await entry(g.Forza), await entry(g.Bloodborne), await entry(g.Hidden)];
    h.db.prepare("UPDATE entries SET platform = 'psn' WHERE id = ?").run(blood);
    // 2019: one in Halo, three in Forza (the day's game), first and last minute of the day
    ach.run(halo, 'h1', 'Finish the Fight', local(2019, 3, 18, 0) + 60_000, 4);
    for (const [i, hr] of [[1, 9], [2, 12], [3, 23]]) ach.run(forza, `f${i}`, `Lap ${i}`, local(2019, 3, 18, hr) + 59 * 60_000, 30);
    // 2016: a single trophy, named; the day before and after say nothing
    ach.run(blood, 'b1', 'Hunter', local(2016, 3, 18, 22), 12);
    ach.run(blood, 'b2', 'Dawn', local(2016, 3, 19, 0, 1), 9);
    ach.run(blood, 'b3', 'Dusk', local(2016, 3, 17, 23, 59), 9);
    // 2014: two trophies
    ach.run(blood, 'b4', 'One', local(2014, 3, 18, 10), 50);
    ach.run(blood, 'b5', 'Two', local(2014, 3, 18, 11), 50);
    // 2012: only a hidden game
    h.db.prepare('UPDATE games SET hidden = 1 WHERE id = ?').run(g.Hidden);
    ach.run(hidden, 'x1', 'Secret', local(2012, 3, 18, 10), 1);
    // 2021: tracked play that day wins over the unlocks
    await logSession(h, g.Tracked, local(2021, 3, 18, 19), 45);
    ach.run(halo, 'h2', 'Legendary', local(2021, 3, 18, 20), 2);
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('a year with no tracked play that day recalls the game whose achievements or trophies were unlocked on it', async () => {
    const show = await h.get('/showcase');
    const p = show.played_on_this_day;
    assert.deepEqual(p.map((f) => [f.year, f.game_id, f.event, f.years_ago]), [
      [2021, g.Tracked, 'played', 5], [2019, g.Forza, 'unlocked', 7], [2016, g.Bloodborne, 'unlocked', 10], [2014, g.Bloodborne, 'unlocked', 12],
    ]);
    assert.deepEqual(p.map((f) => f.text), [
      '5 years ago today you played Tracked for 45m.',
      '7 years ago today you unlocked 3 achievements in Forza.',
      '10 years ago today you unlocked \u201cHunter\u201d in Bloodborne.',
      '12 years ago today you unlocked 2 trophies in Bloodborne.',
    ]);
    for (const f of p) {
      assert.ok(f.text.startsWith(f.bold), 'the TV lifts "N years ago today" off the sentence');
      assert.equal(f.text.slice(f.title_at), `${f.title}.`.replace(/^Tracked\.$/, 'Tracked for 45m.'));
      assert.ok(String(f.game_id) in show.art, `art for ${f.title}`);
    }
    assert.equal(p[1].minutes, undefined, 'nothing recorded how long');
    assert.equal(p[1].unlocks, 3);
    const r = await h.get('/stats/facts?limit=20');
    assert.ok(!r.facts.some((f) => f.event === 'unlocked'), 'Home keeps to anniversaries');
  });
});

describe('facts: a streak at a mark, the biggest week, a round number few games reached', () => {
  let h; let z;
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    z = await addGame(h, 'Zeal');
    // half an hour a week for nine weeks, then two hours a day for the last seven days
    for (let w = 10; w >= 2; w--) await logSession(h, z, NOW - w * 7 * 86_400_000, 30);
    for (let d = 6; d >= 0; d--) await logSession(h, z, local(2026, 3, 18 - d, 9), 120);
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('seven days in a row that beat every streak before; a week bigger than any before', async () => {
    const r = await h.get('/stats/facts?limit=20');
    const by = (k) => r.facts.find((f) => f.kind === k);
    assert.equal(by('streak').text, '7 days in a row: your longest streak yet.');
    assert.deepEqual([by('streak').days, by('streak').record], [7, true]);
    assert.equal(by('big_week').text, '14h in the last seven days: your biggest week yet.');
    assert.deepEqual([by('big_week').minutes, by('big_week').record], [840, true]);
    assert.equal(by('milestone').text, 'You passed 10 hours in Zeal this week: the first game you have taken that far.');
  });

  test('with more than ten games already past ten hours, another one is not news', async () => {
    for (let i = 0; i < 10; i++) { const id = await addGame(h, `Old ${i}`); await logSession(h, id, local(2025, 6, 1 + i, 9), 660); }
    const r = await h.get('/stats/facts?limit=20');
    assert.equal(r.facts.find((f) => f.kind === 'milestone'), undefined, 'the eleventh game past ten hours');
    // (the days in June were bigger than any of this week: the week is no longer the biggest yet)
    assert.match(r.facts.find((f) => f.kind === 'big_week').text, /your biggest week in 9 months\.$/);
  });
});

describe('facts: a new or empty library says nothing rather than something trivial', () => {
  let h;
  before(async () => { guardNetwork(); clock.install(NOW); h = await startApp(); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('no games: no facts, and the summary is as it was', async () => {
    assert.deepEqual(await h.get('/stats/facts'), { day: '2026-03-18', facts: [], on_this_day: [] });
    const s = await h.get('/summary/week');
    assert.deepEqual(s.facts, []);
    assert.doesNotMatch(s.text, /On this day|Did you know/);
  });

  test('a first week of play sets no "records" and no trend', async () => {
    const a = await addGame(h, 'First');
    await logSession(h, a, local(2026, 3, 17, 19), 240);
    await logSession(h, a, local(2026, 3, 18, 10), 60);
    const r = await h.get('/stats/facts');
    assert.deepEqual(r.facts.map((f) => f.kind), [], JSON.stringify(r.facts)); // no standing fact either, before a month of history
  });
});

describe('finish forecast and backlog', () => {
  let h; let rpg; let idle; let over; let bare; let done;
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    rpg = await addGame(h, 'Long RPG'); meta(h, rpg, 1800);
    idle = await addGame(h, 'Shelved'); meta(h, idle, 600);
    over = await addGame(h, 'Overrun'); meta(h, over, 120);
    bare = await addGame(h, 'No Data');
    done = await addGame(h, 'Finished'); meta(h, done, 600);
    // Long RPG: started on February 25, two hours on four days since (22 days)
    for (const d of [18, 11, 4]) await logSession(h, rpg, local(2026, 3, d, 9), 120);
    await logSession(h, rpg, local(2026, 2, 25, 9), 120);
    await logSession(h, idle, local(2025, 11, 2, 19), 90);
    await logSession(h, over, local(2026, 3, 10, 19), 200);
    await logSession(h, done, local(2026, 3, 1, 19), 300);
    await h.patch(`/games/${done}`, { status: 'completed' });
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('a game being played: what is left of the typical length, in weeks at its own pace', async () => {
    const f = await h.get(`/games/${rpg}/forecast`);
    assert.deepEqual({ ...f, text: null }, {
      available: true, game_id: rpg, typical_minutes: 1800, basis: 'main', pace_ratio: 1, personal_pace: false,
      expected_minutes: 1800, played_minutes: 480, remaining_minutes: 1320, percent: 27,
      weekly_minutes: 153, weeks: 8.6, finish_day: '2026-05-17', state: 'playing', text: null,
      replay: false, replay_since: null,
      last_played_day: '2026-03-18', idle_days: 0, assumed_minutes: 0, quiet: null,
    }); // 480 minutes in 22 days are 153 a week; 1320 left are 8.6 weeks
    assert.equal(f.text, 'About 9 weeks to finish: 22h left of 30h typical, at 2h 33m a week.');
  });

  test('not played lately: what is left, without a date, and for how long it has been quiet; past the typical length: said so', async () => {
    const i = await h.get(`/games/${idle}/forecast`);
    assert.deepEqual([i.state, i.remaining_minutes, i.weekly_minutes, i.weeks, i.finish_day], ['idle', 510, 0, null, null]);
    // last played on November 2: four months, not "the last four weeks"
    assert.equal(i.text, 'About 8h 30m left of 10h typical. Not played for about 4 months.');
    const o = await h.get(`/games/${over}/forecast`);
    assert.deepEqual([o.state, o.remaining_minutes, o.percent, o.weeks], ['past', 0, 100, null]);
    assert.equal(o.text, 'Past the 2h typical: 3h 20m played.');
  });

  test('nothing to forecast: no typical time, finished, dropped, an unknown game', async () => {
    assert.deepEqual(await h.get(`/games/${bare}/forecast`), { available: false, reason: 'no_typical_time', game_id: bare });
    assert.deepEqual(await h.get(`/games/${done}/forecast`), { available: false, reason: 'finished', game_id: done });
    await h.patch(`/games/${idle}`, { status: 'dropped' });
    assert.deepEqual(await h.get(`/games/${idle}/forecast`), { available: false, reason: 'dropped', game_id: idle });
    await h.patch(`/games/${idle}`, { status: 'unset' });
    assert.equal((await h.call('GET', '/games/999999/forecast')).status, 404);
  });

  test('with three finished games the length is scaled by how long this player takes', async () => {
    // each finished in one and a half times the typical time
    for (const [title, typical] of [['Done A', 200], ['Done B', 400]]) {
      const id = await addGame(h, title); meta(h, id, typical);
      await logSession(h, id, local(2025, 6, 1, 9), typical * 1.5);
      await h.patch(`/games/${id}`, { status: 'beaten' });
    }
    // Finished: 300 of 600 is a ratio of 0.5; the median of 0.5, 1.5, 1.5 is 1.5
    const f = await h.get(`/games/${rpg}/forecast`);
    assert.deepEqual([f.pace_ratio, f.personal_pace, f.expected_minutes, f.remaining_minutes, f.weeks], [1.5, true, 2700, 2220, 14.5]);
    assert.equal(f.text, 'About 3 months to finish: 37h left of 45h at your pace, at 2h 33m a week.');
  });

  test('the backlog: what is left of every game marked Backlog, against tracked hours a week', async () => {
    const empty = await h.get('/stats/backlog');
    assert.deepEqual([empty.games, empty.remaining_minutes, empty.weeks, empty.text], [0, 0, null, null]);
    for (const [title, typical] of [['B1', 600], ['B2', 1200], ['B3', 1800], ['B4', null]]) {
      const id = await addGame(h, title);
      if (typical) meta(h, id, typical);
      await h.patch(`/games/${id}`, { status: 'backlog' });
    }
    await h.patch(`/games/${rpg}`, { status: 'backlog' }); // 2700 expected, 480 played
    const b = await h.get('/stats/backlog');
    // at 1.5 times typical: 900 + 1800 + 2700 + 2220 = 7620, and B4 at the median of those (2010)
    assert.deepEqual([b.games, b.with_typical_time, b.assumed, b.remaining_minutes, b.pace_ratio], [5, 4, 1, 9630, 1.5]);
    // tracked in the last 84 days (Dec 25 – Mar 18): 480 + 200 + 300 = 980 minutes over 12 weeks
    assert.equal(b.weekly_minutes, 82);
    assert.equal(b.weeks, 117.9);
    assert.equal(b.years, 2.3);
    assert.deepEqual([b.added_per_month, b.finished_per_month], [null, null], 'a library younger than four months has no rates yet');
    assert.equal(b.text, '5 games in the backlog hold about 160h 30m of play: about 2.3 years if all your play went to it (1h 22m a week).');
    const fact = (await h.get('/stats/facts?limit=20')).facts.find((f) => f.kind === 'backlog');
    assert.equal(fact.text, 'The backlog is about 2.3 years of play at your pace (5 games, 160h 30m).');
  });

  test('a game started this week is paced over a week, not over four: three days of play are not a quarter of the pace', async () => {
    const fresh = await addGame(h, 'Fresh'); meta(h, fresh, 1200);
    await logSession(h, fresh, local(2026, 3, 16, 19), 180);
    await logSession(h, fresh, local(2026, 3, 17, 19), 180);
    const f = await h.get(`/games/${fresh}/forecast`);
    // six hours in its first three days: six hours a week (over 28 days it would read as an hour and a half)
    // (the length by now at this player's one and a half times the typical 20 hours)
    assert.deepEqual([f.weekly_minutes, f.remaining_minutes, f.weeks], [360, 1440, 4]);
    assert.equal(f.text, 'About 4 weeks to finish: 24h left of 30h at your pace, at 6h a week.');
  });
});

describe('spans in words', () => {
  test('weeks, then months, then years', () => {
    assert.deepEqual([0.4, 1, 3.4, 8.9, 9, 30, 77, 78, 117.9, 520].map(spanText),
      ['under a week', 'about 1 week', 'about 3 weeks', 'about 9 weeks', 'about 2 months', 'about 7 months', 'about 18 months', 'about 1.5 years', 'about 2.3 years', 'about 10 years']);
  });
});
