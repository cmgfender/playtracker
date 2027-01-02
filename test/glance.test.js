// The iPhone widgets' one answer (GET /glance): figures that agree with the pages they come from,
// widget-sized covers, and nothing a read-only token may not see.
//
// Sessions are logged through the API at local wall-clock times, so the file passes in any timezone.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';
import { glance, widgetCover, bestWeek } from '../src/services/glance.js';

// Wednesday 2026-03-18 15:00 local
const NOW = local(2026, 3, 18, 15);

describe('the glance', () => {
  let h; let g;
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    g = { a: await addGame(h, 'Astra'), b: await addGame(h, 'Borealis'), c: await addGame(h, 'Cinder') };
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('an empty library: zeros and nulls, never an error', async () => {
    const x = await h.get('/glance');
    assert.equal(x.week.minutes, 0);
    assert.equal(x.week.text, null);
    assert.equal(x.playing, null);
    assert.equal(x.streak.current, 0);
    assert.deepEqual(x.lookback.years, []);
    assert.equal(x.lookback.last_year, null);
    assert.deepEqual(x.games, []);
    assert.equal(x.year.year, 2026);
  });

  test('a week of play: the same figures as the brief, the game in hand, streak and the year', async () => {
    // last year, this week and this month: Cinder
    await logSession(h, g.c, local(2025, 3, 16, 20), 240);
    await logSession(h, g.a, local(2026, 3, 16, 20), 150);
    await logSession(h, g.b, local(2026, 3, 17, 20), 30);
    await logSession(h, g.a, local(2026, 3, 18, 10), 60);
    const x = await h.get('/glance');
    const b = await h.get('/summary/brief');
    assert.equal(x.week.minutes, b.minutes);
    assert.equal(x.week.minutes, 240);
    assert.equal(x.week.text, b.text);
    assert.equal(x.week.days.length, 7);
    assert.deepEqual(x.week.games.map((r) => r.title), ['Astra', 'Borealis']);
    assert.deepEqual(x.today, { minutes: 60, title: 'Astra' });
    assert.equal(x.streak.current, 3);
    // nothing is being played right now: the most played of the week
    assert.equal(x.playing.game_id, g.a);
    assert.equal(x.playing.live, false);
    assert.equal(x.playing.week_minutes, 210);
    // this week last year, and March in years before
    assert.equal(x.lookback.last_year.title, 'Cinder');
    assert.equal(x.lookback.last_year.minutes, 240);
    assert.equal(x.lookback.month, 'March');
    assert.deepEqual(x.lookback.years.map((y) => [y.year, y.years_ago, y.top.title]), [[2025, 1, 'Cinder']]);
    // the year so far is this year's tracked play only
    assert.equal(x.year.minutes, 240);
    assert.equal(x.year.days['2026-03-16'], 150);
    assert.equal(x.year.days['2025-03-16'], undefined);
    assert.equal(x.year.best_week.minutes, 240);
    assert.deepEqual(x.year.top.map((r) => r.title), ['Astra', 'Borealis']);
    // played lately, newest first; last year's game is past 90 days
    assert.deepEqual(x.games.map((r) => r.title), ['Astra', 'Borealis']);
    assert.equal(x.lifetime.minutes, 480);
    // each with its whole time, status and achievements, for the "Pick a game" widget
    assert.equal(x.games[0].total_minutes, 210);
    assert.equal(x.games[0].achievements, null);
    assert.ok('forecast' in x.games[0] && 'status' in x.games[0]);
    // small: a widget reads this every half hour
    assert.ok(JSON.stringify(x).length < 16_000);
  });

  test('Home Assistant says the same, though it asks for less', async () => {
    await h.call('PATCH', `/games/${g.c}`, { status: 'backlog' });
    const next = [];
    for (const change of [() => {}, () => h.call('PATCH', `/games/${g.b}`, { status: 'completed' }), () => h.call('PATCH', `/games/${g.c}`, { hidden: true }), () => h.call('PATCH', `/games/${g.c}`, { hidden: false })]) {
      await change();
      const ha = await h.get('/homeassistant/state'); // (asked first: it must not lean on the other)
      const x = await h.get('/glance');
      assert.deepEqual([ha.today_minutes, ha.week_minutes, ha.usual_week_minutes, ha.year_minutes, ha.finished_this_year],
        [x.today.minutes, x.week.minutes, x.week.usual_minutes, x.year.minutes, x.year.finished]);
      assert.deepEqual(ha.up_next, x.up_next);
      next.push(ha.up_next?.title ?? null);
    }
    assert.ok(next.includes('Cinder'), `a game to play next was said: ${next}`);
    await h.call('PATCH', `/games/${g.b}`, { status: 'unset' });
    await h.call('PATCH', `/games/${g.c}`, { status: 'unset' });
  });

  test('a suggestion only when it is not the game in hand', async () => {
    const x = await h.get('/glance');
    if (x.up_next) assert.notEqual(x.up_next.game_id, x.playing.game_id);
  });
});

test('a live game outside the five leaders keeps its own last seven days', async () => {
  const h = await startApp();
  try {
    const now = Date.now();
    const day = (daysAgo) => { const d = new Date(now); d.setDate(d.getDate() - daysAgo); d.setHours(10, 0, 0, 0); return d.getTime(); };
    const game = await addGame(h, 'Back in rotation');
    const live = (game_id) => glance(h.db, { now, nowPlaying: [{ game_id, title: 'Back in rotation', minutes: 7 }] });
    assert.equal(live(game).playing.week_minutes, 0);
    for (let i = 0; i < 6; i++) {
      const id = await addGame(h, 'Leader ' + i);
      await logSession(h, id, day(1) + i * 3600000, 40 + i);
    }
    await logSession(h, game, day(7), 120);
    await logSession(h, game, day(6), 14);
    await logSession(h, game, day(2), 9);
    const result = live(game);
    assert.equal(result.week.games.length, 3);
    assert.ok(!result.week.games.some(g => g.game_id === game));
    assert.equal(result.playing.live, true);
    assert.equal(result.playing.minutes_now, 7);
    assert.equal(result.playing.week_minutes, 23);
    await logSession(h, game, day(3), 2);
    assert.equal(live(game).playing.week_minutes, 25);
    assert.equal(glance(h.db, { now }).playing.week_minutes, 45);
  } finally { await h.close(); }
});

test('covers come at a widget size, https only', () => {
  assert.equal(widgetCover('https://images.igdb.com/igdb/image/upload/t_1080p/co1abc.jpg'), 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1abc.jpg');
  assert.equal(widgetCover(null, 'co2xyz'), 'https://images.igdb.com/igdb/image/upload/t_cover_big/co2xyz.jpg');
  assert.equal(widgetCover('http://images-eds.xboxlive.com/image?url=x'), 'https://images-eds-ssl.xboxlive.com/image?url=x&w=300');
  assert.equal(widgetCover('https://image.api.playstation.com/a.png?w=440'), 'https://image.api.playstation.com/a.png?w=440');
  assert.equal(widgetCover('http://example.com/a.jpg'), null);
  assert.equal(widgetCover(null), null);
});

test('the best week: calendar weeks from the chosen first day', () => {
  // Mon 2026-03-16 .. Sun 2026-03-22 is one Monday week; Sunday weeks split it
  const days = { '2026-03-15': 80, '2026-03-16': 60, '2026-03-22': 50, '2026-03-09': 20 };
  assert.deepEqual(bestWeek(days, 1), { from: '2026-03-16', minutes: 110 });
  assert.deepEqual(bestWeek(days, 0), { from: '2026-03-15', minutes: 140 });
  assert.equal(bestWeek({}, 1), null);
});

describe('the year of the Your year widget in January', () => {
  let h; let cinder;
  const log = (y, m, d, hour, minutes, to = h) => logSession(to, cinder, local(y, m, d, hour), minutes);
  before(async () => {
    guardNetwork();
    clock.install(local(2026, 12, 20, 15));
    h = await startApp();
    cinder = await addGame(h, 'Cinder');
    await log(2026, 12, 14, 18, 90);
    await log(2026, 12, 20, 12, 60);
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('until the new year has play it is the year just over, whole', async () => {
    clock.install(local(2027, 1, 2, 9));
    const { year } = await h.get('/glance');
    assert.equal(year.year, 2026);
    assert.equal(year.minutes, 150);
    assert.equal(year.games, 1);
    assert.equal(year.days['2026-12-14'], 90);
    assert.equal(year.best_week.minutes, 150);
    assert.equal(year.top[0].title, 'Cinder');
    const ha = await h.get('/homeassistant/state');
    assert.equal(ha.year_minutes, 0, 'Home Assistant still says this year');
  });

  test('the first play of the new year starts it', async () => {
    await log(2027, 1, 2, 7, 45);
    const { year } = await h.get('/glance');
    assert.deepEqual([year.year, year.minutes, Object.keys(year.days)], [2027, 45, ['2027-01-02']]);
  });

  test('from February a year without play is an empty year', async () => {
    clock.install(local(2028, 2, 1, 9));
    const { year } = await h.get('/glance');
    assert.deepEqual([year.year, year.minutes], [2028, 0]);
  });
});
