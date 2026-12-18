// The TV's Time machine frame (GET /showcase time_machine): every game with real play and a known
// release date, the day it was first played, and how many waited two years or more.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';
import { violations } from './helpers/tv-contract.js';

const NOW = local(2026, 3, 18, 15);
const released = (h, id, y, m, d) => h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, ?, 'title', 'x', ?, 0)").run(id, id, Date.UTC(y, m - 1, d));

describe('time machine', () => {
  let h; const g = {};
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    // eleven played the year they came out
    for (let i = 0; i < 11; i++) {
      g[`New${i}`] = await addGame(h, `New ${i}`);
      released(h, g[`New${i}`], 2025, 2, 1);
      await logSession(h, g[`New${i}`], local(2025, 6, 1 + i, 19), 120 + i);
    }
  });
  after(async () => { await h.close(); clock.uninstall(); restoreNetwork(); });

  test('under twelve games there is no frame', async () => {
    assert.equal((await h.get('/showcase')).time_machine, null);
  });

  test('games with two hours and a release date, most played first, late ones counted', async () => {
    // came to it 22 years late, over two sittings: the first day counts
    g.Old = await addGame(h, 'Old Faithful'); released(h, g.Old, 2003, 10, 29);
    await logSession(h, g.Old, local(2025, 10, 2, 20), 200);
    await logSession(h, g.Old, local(2026, 1, 5, 20), 400);
    // exactly two years to the day is late; a day under is not
    g.Two = await addGame(h, 'Two Years'); released(h, g.Two, 2023, 5, 1);
    await logSession(h, g.Two, local(2025, 5, 1, 12), 150);
    g.Almost = await addGame(h, 'Almost'); released(h, g.Almost, 2023, 5, 3);
    await logSession(h, g.Almost, local(2025, 5, 1, 12), 150);
    // played before its (re-release) date: never drawn as arriving from the future
    g.Early = await addGame(h, 'Early Access'); released(h, g.Early, 2026, 2, 1);
    await logSession(h, g.Early, local(2025, 8, 1, 12), 180);
    // left out: under two hours, no release date, hidden
    g.Short = await addGame(h, 'Short'); released(h, g.Short, 2010, 1, 1);
    await logSession(h, g.Short, local(2025, 8, 2, 12), 119);
    g.Undated = await addGame(h, 'Undated');
    await logSession(h, g.Undated, local(2025, 8, 3, 12), 300);
    g.Hidden = await addGame(h, 'Hidden'); released(h, g.Hidden, 2010, 1, 1);
    await logSession(h, g.Hidden, local(2025, 8, 4, 12), 300);
    h.db.prepare('UPDATE games SET hidden = 1 WHERE id = ?').run(g.Hidden);

    const show = await h.get('/showcase');
    assert.deepEqual(violations(show), []);
    const tm = show.time_machine;
    assert.equal(tm.games.length, 15);
    assert.deepEqual(tm.games[0], { game_id: g.Old, title: 'Old Faithful', released: '2003-10-29', first_day: '2025-10-02', minutes: 600, platform: tm.games[0].platform });
    assert.ok(h.db.prepare('SELECT 1 FROM play_days WHERE game_id = ? AND platform = ?').get(g.Old, tm.games[0].platform));
    for (let i = 1; i < tm.games.length; i++) assert.ok(tm.games[i - 1].minutes >= tm.games[i].minutes);
    const by = new Map(tm.games.map((x) => [x.game_id, x]));
    for (const id of [g.Short, g.Undated, g.Hidden]) assert.ok(!by.has(id));
    assert.deepEqual([by.get(g.Early).released, by.get(g.Early).first_day], ['2025-08-01', '2025-08-01']);
    for (const x of tm.games) assert.ok(x.released <= x.first_day, x.title);
    assert.equal(tm.late, 2, 'Old Faithful and Two Years');
  });
});
