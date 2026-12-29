// The trophies about how you play (services/milestones-more.js): each reached on its day, and none
// claimed from play that is only an estimate.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';
import { milestones, MARKS } from '../src/services/milestones.js';
import { flushRollups } from '../src/services/rollup.js';

const NOW = local(2026, 3, 18, 15); // a Wednesday

describe('trophies about how you play', () => {
  let h; const id = {};
  const all = () => { flushRollups(h.db); return milestones(h.db, { now: NOW, all: true, limit: 1000 }); };
  const of = (kind) => all().reached.filter((x) => x.kind === kind).map((x) => [x.day, x.text]).reverse();
  const next = (kind) => all().coming.find((x) => x.kind === kind);
  before(async () => {
    guardNetwork(); clock.install(NOW); h = await startApp();
    for (let i = 0; i < 12; i++) id[i] = await addGame(h, `Game ${String.fromCharCode(65 + i)}`);
    // Game A: 2018, 2019, then not until 2025; and once a month through 2025
    await logSession(h, id[0], local(2018, 5, 1, 12), 60);
    await logSession(h, id[0], local(2019, 5, 2, 12), 60);
    for (let m = 1; m <= 12; m++) await logSession(h, id[0], local(2025, m, 10, 12), 60);
    // Game B, away for three years less a day, then two years and a bit
    await logSession(h, id[1], local(2020, 6, 10, 12), 60);
    await logSession(h, id[1], local(2023, 6, 9, 12), 60);
    // ten games in 2026, five of them on one day with nine hours between them
    for (let i = 2; i < 7; i++) await logSession(h, id[i], local(2026, 1, 3, 6 + 2 * i), 110);
    for (let i = 7; i < 12; i++) await logSession(h, id[i], local(2026, 1, 5 + i, 12), 30);
    // a day in each of eight weeks up to this one, on a Sunday and the Monday after it to begin with
    await logSession(h, id[2], local(2026, 1, 25, 12), 20);
    for (const [m, d] of [[1, 26], [2, 2], [2, 10], [2, 18], [2, 26], [3, 6], [3, 14], [3, 17]]) await logSession(h, id[2], local(2026, m, d, 12), 20);
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('back to a game after years: the longest time away so far, and a game over many years', () => {
    assert.deepEqual(of('comeback'), [['2023-06-09', 'Back after 2 years: Game B'], ['2025-01-10', 'Back after 5 years: Game A']]);
    assert.deepEqual(of('game_years'), [['2025-01-10', 'Played in 3 different years: Game A']]);
  });

  test('games in one year and in one day, and a big day', () => {
    assert.deepEqual(of('year_games'), [['2026-01-16', '10 different games in 2026']]);
    assert.deepEqual([next('year_games').current, next('year_games').target], [10, 25]);
    assert.deepEqual(of('day_games'), [['2026-01-03', '3 different games in one day'], ['2026-01-03', '5 different games in one day']].sort((a, b) => (a[1] < b[1] ? -1 : 1)));
    assert.deepEqual(of('big_day'), [['2026-01-03', '8 hours in one day']], 'one day, one trophy: the highest it reaches');
  });

  test('weeks in a row go Monday to Sunday, and a year needs all twelve months', () => {
    // (Dec 29 to Jan 4, Jan 5 to 11 has none: Game H is on Jan 12)
    assert.deepEqual(of('weeks').map((x) => x[1]), ['4 weeks in a row']);
    assert.equal(next('weeks').target, 12);
    assert.equal(next('weeks').current, 10, 'every week from January 12 to this one');
    assert.deepEqual(of('full_years'), [['2025-12-10', 'Play in every month of 2025']]);
  });

  test('games beaten: by the date you gave, as exactly as you gave it', async () => {
    await h.patch(`/games/${id[3]}`, { beaten_on: '2015' });
    await h.patch(`/games/${id[4]}`, { status: 'beaten', beaten_on: '2026-01-04' });
    let first = all().reached.find((x) => x.kind === 'beaten');
    assert.deepEqual([first.text, first.day, first.precision, first.basis, first.game_id], ['Your first game beaten: Game D', '2015-01-01', 'year', 'marked', id[3]]);
    assert.deepEqual([next('beaten').current, next('beaten').target], [2, 10]);
    await h.patch(`/games/${id[3]}`, { beaten_on: null, status: 'playing' });
    first = all().reached.find((x) => x.kind === 'beaten');
    assert.deepEqual([first.title, first.day, first.precision], ['Game E', '2026-01-04', 'day'], 'a changed mark is seen at once');
  });

  test('achievements on days in a row, and games completed in one year', async () => {
    const add = h.db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, rarity, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, 0, 0)');
    for (const [n, i] of [7, 8, 9].entries()) {
      const entry = (await h.get(`/games/${id[i]}`)).entries[0].id;
      add.run(entry, 'one', `Won ${i}`, local(2026, 2, 27 + n, 20), 2);
    }
    await h.patch(`/games/${id[5]}`, { status: 'playing' }); // (a write through the API: kept answers are dropped)
    assert.deepEqual(of('ach_streak'), [['2026-03-01', '3 days in a row with an achievement']], 'across the end of February');
    assert.deepEqual(of('year_completions'), [['2026-03-01', '3 games completed in 2026']]);
    const rare = all().reached.find((x) => x.kind === 'rare');
    assert.deepEqual([rare.text, rare.detail, rare.game_id], ['Your first rare achievement', 'Won 7 in Game H (2%)', id[7]]);
  });

  test('play that is only an estimate says nothing about years, comebacks or days', async () => {
    const game = Number(h.db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Guess', 'guess', 0, 0)").run().lastInsertRowid);
    const entry = Number(h.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at) VALUES (NULL, ?, 'steam', 'g', 'Guess', 240, 240, ?)").run(game, NOW).lastInsertRowid);
    const sitting = h.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, created_at) VALUES (?, 'inferred', 'estimate', 4, 0)");
    const share = h.db.prepare("INSERT INTO play_days(session_id, entry_id, game_id, platform, day, minutes, estimated, basis, excluded, ends) VALUES (?, ?, ?, 'steam', ?, 60, 2, 4, 0, 1)");
    const s = sitting.run(entry).lastInsertRowid;
    for (const y of [2005, 2010, 2015, 2021]) share.run(s, entry, game, `${y}-07-01`);
    await h.patch(`/games/${id[6]}`, { status: 'playing' });
    const m = milestones(h.db, { now: NOW, all: true, limit: 1000 });
    assert.ok(m.first_day < '2018-05-01', 'the estimate is read');
    assert.ok(!m.reached.some((x) => x.game_id === game && ['comeback', 'game_years'].includes(x.kind)));
  });

  test('the busiest weeks and months, and the games you keep going back to', async () => {
    // (January 2026: five games of 110 minutes on the 3rd, then five of 30 and one of 20)
    assert.deepEqual(of('month_games'), [['2026-01-03', '5 different games in January 2026'], ['2026-01-16', '10 different games in January 2026']]);
    assert.deepEqual(of('regulars'), [], 'two games of the five the first step asks for');
    assert.equal(next('regulars').current, 2);
    assert.deepEqual([of('week_hours'), of('month_hours')], [[], []]);
    // a holiday: 26 hours in the week of March 9, then two more on the Monday after it
    for (let d = 9; d <= 13; d++) await logSession(h, id[7], local(2026, 3, d, 12), d === 13 ? 120 : 360);
    assert.deepEqual(of('week_hours'), [['2026-03-10', '10 hours in one week'], ['2026-03-12', '20 hours in one week']]);
    assert.deepEqual(of('month_hours'), [['2026-03-13', '25 hours in March 2026']]);
    assert.deepEqual([next('month_hours').target, next('month_hours').text], [50, '50 hours in March 2026']);
    assert.equal(next('week_hours'), undefined, 'this week is far behind the best one: nothing ahead');
  });

  test('fifty hours in a game, on its day, and with no day from history that has none', async () => {
    assert.equal(next('deep'), undefined);
    for (let d = 1; d <= 5; d++) await logSession(h, id[8], local(2024, 7, d, 12), 600);
    assert.deepEqual(of('deep'), [['2024-07-05', '50 hours in one game: Game I']]);
    const m = all().reached.find((x) => x.kind === 'deep');
    assert.equal(m.game_id, id[8]);
    const old = Number(h.db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Old', 'old', 0, 0)").run().lastInsertRowid);
    h.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at) VALUES (NULL, ?, 'steam', 'o', 'Old', 3000, 3000, ?)").run(old, NOW);
    await h.patch(`/games/${id[6]}`, { status: 'backlog' });
    assert.deepEqual([next('deep').current, next('deep').target], [2, 5]);
  });

  test('dates of the calendar count once whatever the year, and mornings need a start from 5 to 8', async () => {
    const days = h.db.prepare('SELECT COUNT(DISTINCT substr(day, 6)) n FROM play_days WHERE basis < 4 AND minutes > 0').get().n;
    flushRollups(h.db);
    assert.equal(next('dates').current, days);
    assert.deepEqual(of('mornings'), []);
    await logSession(h, id[2], local(2024, 9, 2, 4, 40), 200); // began at 4:40 am: a night that went on
    await logSession(h, id[2], local(2024, 9, 3, 8), 60); // began at 8 sharp
    assert.deepEqual(of('mornings'), []);
    await logSession(h, id[2], local(2024, 9, 4, 7), 60);
    await logSession(h, id[3], local(2024, 9, 4, 7, 55), 65); // the same morning
    assert.deepEqual(of('mornings'), [['2024-09-04', 'Up early: playing before 8 am']]);
    assert.equal(next('mornings').current, 1);
    // a start that turns out to be a guess takes its morning with it, and only that has changed
    const said = (c) => h.db.prepare('UPDATE sessions SET confidence = ? WHERE started_at >= ? AND started_at <= ?').run(c, local(2024, 9, 4, 7), local(2024, 9, 4, 8));
    said('low');
    assert.deepEqual(of('mornings'), []);
    said('exact');
    assert.equal(of('mornings').length, 1);
  });

  test('games beaten in one year and in one month, by the dates you gave', async () => {
    await h.patch(`/games/${id[4]}`, { beaten_on: null, status: 'playing' });
    for (const [i, on] of [[0, '2016'], [1, '2016-05'], [2, '2016-05-20'], [3, '2016-05-21'], [4, '2016-11-02']]) await h.patch(`/games/${id[i]}`, { beaten_on: on });
    assert.deepEqual(of('month_beaten'), [['2016-05-20', '2 games beaten in May 2016'], ['2016-05-21', '3 games beaten in May 2016']]);
    assert.deepEqual(of('year_beaten'), [['2016-11-02', '5 games beaten in 2016']]);
    assert.equal(next('year_beaten'), undefined, 'none this year');
  });

  test('days with an achievement', () => {
    assert.deepEqual([of('ach_days'), next('ach_days').current, next('ach_days').target], [[], 3, 10]);
  });

  test('every step of every kind comes with the whole list, and only there', async () => {
    const m = await h.get('/stats/milestones?all=true');
    assert.deepEqual(Object.keys(m.ladders), Object.keys(MARKS));
    assert.deepEqual(m.ladders.weeks[0], [4, 'bronze']);
    assert.equal((await h.get('/stats/milestones')).ladders, undefined);
  });
});

test('hours in a series known by one game are said by the game: not a highlight, nor coming up, twice', async () => {
  guardNetwork(); clock.install(NOW);
  const h = await startApp();
  try {
    const a = await addGame(h, 'Halo 3'); const b = await addGame(h, 'Halo Infinite');
    for (let d = 1; d <= 6; d++) await logSession(h, a, local(2026, 3, d, 8), 600);
    const hours = async () => { const m = await h.get('/stats/milestones?all=true'); return [m.reached.filter((x) => x.kind === 'series_hours' && x.notable).length, m.coming.filter((x) => x.kind === 'series_hours').length]; };
    assert.deepEqual(await hours(), [0, 0]);
    await logSession(h, b, local(2026, 3, 10, 8), 60);
    assert.deepEqual(await hours(), [1, 1], 'a second game makes it a series');
  } finally { await h.close(); clock.uninstall(); restoreNetwork(); }
});
