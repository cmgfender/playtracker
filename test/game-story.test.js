// A game's story (services/gamestory.js): where one game stands in a career - its place by hours, its
// share, the years it led, its place in its series - and the chapters the game page leads with.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';
import { libraryGames } from '../src/services/franchises/library.js';
import { copyDays, gameMonthsTo } from '../src/services/play-months.js';
import { daysMemo } from '../src/services/stats.js';

const NOW = local(2026, 3, 18, 15);
const text = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.t ?? p.b ?? `<${p.d}:${p.p}>`)).join('');

describe('a game\'s story', () => {
  let h; const id = {};
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    const meta = h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, 0)");
    let n = 1;
    const add = async (title, [y, m, d]) => { const g = await addGame(h, title); meta.run(g, n++, title, Date.UTC(y, m - 1, d, 12)); return g; };
    id.h3 = await add('Halo 3', [2007, 9, 25]);
    id.reach = await add('Halo: Reach', [2010, 9, 14]);
    id.hades = await add('Hades', [2020, 9, 17]);
    id.celeste = await add('Celeste', [2018, 1, 25]);
    id.unplayed = await add('Outer Wilds', [2019, 5, 28]);
    // Halo 3 leads 2024 (20h in three sessions over two months); Reach a little in 2024; Hades leads 2025; Celeste once, last week
    await logSession(h, id.h3, local(2024, 2, 3, 20), 600);
    await logSession(h, id.h3, local(2024, 2, 10, 20), 360);
    await logSession(h, id.h3, local(2024, 3, 2, 20), 240);
    await logSession(h, id.reach, local(2024, 5, 1, 20), 120);
    await logSession(h, id.hades, local(2025, 6, 1, 20), 500);
    await logSession(h, id.hades, local(2025, 6, 8, 20), 100);
    await logSession(h, id.celeste, local(2026, 3, 12, 20), 90);
    await h.patch(`/games/${id.h3}`, { status: 'completed' });
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });
  const story = async (g) => (await h.get(`/games/${g}`)).story;
  const chapter = (s, cid) => { const c = s.chapters.find((x) => x.id === cid); return c ? text(c.parts) : null; };

  test('the most played game: its place, its share, the year it led, its series, its sessions, where it is now', async () => {
    const s = await story(id.h3);
    assert.deepEqual([s.standing.rank, s.standing.of, s.standing.share], [1, 4, 59.7], '1,200 of 2,010 minutes');
    assert.deepEqual(s.standing.years, [{ year: 2024, rank: 1, of: 2, minutes: 1200 }].filter((y) => y.of >= 3), 'a year of two games names no place');
    assert.deepEqual(s.standing.series, { id: 'halo', name: 'Halo', rank: 1, of: 2, share: 91 });
    assert.equal(s.standing.platform, null, 'one platform in the library: no place on it');
    assert.deepEqual([s.span.first_day, s.span.last_day, s.span.first_estimated, s.span.days, s.span.months, s.span.years], ['2024-02-03', '2024-03-02', false, 5, 2, 1], 'two of the sessions ran past midnight');
    assert.deepEqual(s.span.busiest, { key: '2024-02', minutes: 960 });
    assert.deepEqual(s.chapters.map((c) => c.id), ['began', 'stands', 'played', 'now']);
    assert.equal(chapter(s, 'began'), 'You first played it on <2024-02-03:day>, 16 years after it came out.');
    assert.equal(chapter(s, 'stands'), 'It is your most played game of 4: 59.7% of all your time on record. In the Halo series it is the one you played most, 91% of your time with it.');
    assert.equal(chapter(s, 'played'), '3 sessions on record, 6h 40m at a time. The longest: 10h on <2024-02-03:day>.');
    assert.equal(chapter(s, 'now'), 'You finished it. It has been quiet since <2024-03-02:month>: 2 years.');
  });

  test('two years less a day: one year, not "1 years"', async () => {
    const today = Date.now();
    try {
      clock.set(local(2024, 3, 2 + 730, 15));
      assert.equal(chapter(await story(id.h3), 'now'), 'You finished it. It has been quiet since <2024-03-02:month>: 1 year.');
    } finally { clock.set(today); }
  });

  test('a small game, the second of its series, a game played days ago and one not played at all', async () => {
    const reach = await story(id.reach);
    assert.deepEqual([reach.standing.rank, reach.standing.series.rank, reach.standing.series.share], [3, 2, 9]);
    assert.equal(chapter(reach, 'stands'), 'It is your 3rd most played game of 4: 6% of all your time on record.', 'the last of its series: its place there is not told');
    assert.equal(chapter(reach, 'played'), null, 'one session is no pattern');
    const hades = await story(id.hades);
    assert.equal(chapter(hades, 'began'), 'You first played it on <2025-06-01:day>, 4 years after it came out.');
    assert.equal(hades.standing.series, null);
    const celeste = await story(id.celeste);
    assert.equal(chapter(celeste, 'now'), 'It is still going: you last played it on <2026-03-12:day>.');
    const none = await story(id.unplayed);
    assert.deepEqual([none.standing.rank, none.standing.share, none.chapters], [null, null, []], 'in the library, with nothing to tell yet');
  });

  test('a year with enough games names the place; a game only on the wish list has no story; an unknown game is a 404', async () => {
    // a third game in 2024 makes it a year worth a place
    const extra = await addGame(h, 'Tunic');
    await logSession(h, extra, local(2024, 7, 1, 20), 30);
    const s = await story(id.h3);
    assert.deepEqual(s.standing.years, [{ year: 2024, rank: 1, of: 3, minutes: 1200 }]);
    assert.equal(chapter(s, 'years'), 'It was your most played game of 2024. Its busiest month: <2024-02-01:month>, 16 hours.'.replace(' Its busiest month: <2024-02-01:month>, 16 hours.', ''), 'two months of play: no busiest month yet');
    const wish = await addGame(h, 'Silksong');
    await h.patch(`/games/${wish}`, { status: 'wishlist' });
    assert.equal(await story(wish), null);
    assert.equal((await h.call('GET', '/games/99999')).status, 404);
  });

  test('a game from GOG has its place on GOG, in a library with more than one platform', async () => {
    h.db.prepare("UPDATE entries SET platform = 'gog' WHERE game_id = ?").run(id.hades);
    h.db.prepare("UPDATE entries SET platform = 'steam' WHERE game_id = ?").run(id.h3);
    await logSession(h, id.celeste, local(2026, 3, 13, 20), 10); // (a change, so that the places are worked out again)
    const s = await story(id.hades);
    assert.deepEqual(s.standing.platform, { id: 'gog', rank: 1, of: 1 });
    assert.match(chapter(s, 'stands'), /Nothing on GOG has more of your time\./);
  });
});

describe('how long ago a game was last played', () => {
  let h;
  before(async () => { guardNetwork(); clock.install(NOW); h = await startApp(); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('weeks until a month has passed, then full months, as at the top of its page', async () => {
    const said = {};
    for (const days of [15, 22, 29, 31, 50, 62, 200]) {
      const g = await addGame(h, `Played ${days} days ago`);
      await logSession(h, g, local(2026, 3, 18 - days, 12), 60);
      const now = (await h.get(`/games/${g}`)).story.chapters.find((c) => c.id === 'now');
      said[days] = text(now.parts).replace(/^.*, /, '');
    }
    assert.deepEqual(said, { 15: '2 weeks ago.', 22: '3 weeks ago.', 29: '4 weeks ago.', 31: '1 month ago.', 50: '1 month ago.', 62: '2 months ago.', 200: '6 months ago.' });
  });
});

test('a cold game page shares the yearly history, even across a split year, hidden copies and moves', async () => {
  guardNetwork();
  clock.install(local(2026, 6, 15, 12));
  let h;
  try {
    h = await startApp();
    const db = h.db;
    // These two valid SQLite ids have the same low 32 bits. Their years must stay separate.
    db.exec(`
      INSERT INTO games(id, title, norm_title, created_at, updated_at) VALUES (1, 'Hades', 'hades', 0, 0), (4294967297, 'Celeste', 'celeste', 0, 0);
      INSERT INTO entries(id, game_id, platform, ext_id, title, playtime_min, first_seen_at, excluded) VALUES
        (1, 1, 'steam', '1', 'Hades', 90, 0, 0), (2, 4294967297, 'xbox', '2', 'Celeste', 30, 0, 0), (3, 1, 'psn', '3', 'Hades', 30, 0, 1);`);
    const play = db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at) VALUES (?, 'sync', 'play', 30, ?, ?, ?, ?, ?)");
    for (const [id, year, month] of [[1, 2024, 11], [1, 2026, 1], [1, 2026, 5], [2, 2023, 2], [3, 2001, 8]]) {
      const start = local(year, month, 3, 12); const end = start + 30 * 60_000;
      play.run(id, start, end, start, end, end);
    }
    h.inst.app.rebuildRollups();
    const dates = async () => {
      const game = await h.get('/games/1');
      const summary = libraryGames(db, Date.now()).find((g) => g.id === 1);
      assert.deepEqual([summary.first_day, summary.last_day], [game.story.span.first_day, game.story.span.last_day]);
      assert.equal(daysMemo.has(db, 'copy-days'), false, 'no second pass over the whole library for individual dates');
      return [summary.first_day, summary.last_day, game.story.span.days, game.minutes];
    };
    assert.deepEqual(await dates(), ['2024-11-03', '2026-05-03', 3, 90]);
    const months = [...gameMonthsTo(db, '2026-06-15')].map((r) => [r.game_id, r.k]);
    assert.deepEqual(months, [[1, '2024-11'], [1, '2026-01'], [1, '2026-05'], [4294967297, '2023-02']]);
    db.exec('UPDATE entries SET game_id = 1 WHERE id = 2');
    assert.deepEqual(await dates(), ['2023-02-03', '2026-05-03', 4, 120]);
    const copies = libraryGames(db, Date.now())[0].entries;
    assert.deepEqual(copies.map((e) => [e.id, e.first_day, e.last_day]), [[1, '2024-11-03', '2026-05-03'], [2, '2023-02-03', '2023-02-03']]);
    db.exec('UPDATE entries SET game_id = 4294967297 WHERE id = 2; UPDATE entries SET excluded = 0 WHERE id = 3');
    assert.deepEqual(await dates(), ['2001-08-03', '2026-05-03', 4, 120]);
    assert.equal(copyDays(db).size, 3, 'the full lookup still includes the other game');
    db.exec('UPDATE entries SET excluded = 1 WHERE id = 3');
    assert.equal(libraryGames(db, Date.now())[0].first_day, '2024-11-03');
    assert.equal(copyDays(db).get(3).f, '2001-08-03', 'a hidden copy keeps its own day');
  } finally { await h?.close(); clock.uninstall(); restoreNetwork(); }
});
