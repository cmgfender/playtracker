// Every achievement across games (services/achoverview.js, GET /achievements/overview): the lifetime
// totals agree with the platforms added up and with /stats/achievements for all time; an excluded
// copy is left out; the closest-to-100% list puts the fewest left first; a 100% game is listed as done.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { storeAchievements, ACH_VERSION } from '../../src/services/achievements.js';
import { startApp, clock, guardNetwork, restoreNetwork, DAY } from './helpers/sessions-stats-harness.js';

const NOW = new Date(2026, 11, 10, 15).getTime();

describe('achievements across games', () => {
  let h;
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    const acc = await h.post('/accounts', { platform: 'custom', name: 'Shelf', config: {} });
    await h.post(`/accounts/${acc.id}/report`, { games: [
      { id: 'a', title: 'All Done', playtime_minutes: 600, last_played_at: NOW - 5 * DAY },
      { id: 'b', title: 'One Left', playtime_minutes: 300, last_played_at: NOW - 3 * DAY },
      { id: 'c', title: 'Long Way', playtime_minutes: 100, last_played_at: NOW - 2 * DAY },
      { id: 'd', title: 'Left Out', playtime_minutes: 50, last_played_at: NOW - DAY },
    ] });
    const entry = (ext) => h.db.prepare('SELECT id FROM entries WHERE account_id = ? AND ext_id = ?').get(acc.id, ext).id;
    const put = (ext, n, unlocked) => {
      const e = entry(ext);
      storeAchievements(h.db, e, Array.from({ length: n }, (_, i) => ({ id: `x${i}`, name: `${ext} ${i}`, unlocked: i < unlocked, unlocked_at: i < unlocked ? NOW - (10 + i) * DAY : null, rarity: 50 - i })), { complete: true });
      h.db.prepare('UPDATE entries SET ach_v = ?, ach_at = ? WHERE id = ?').run(ACH_VERSION, NOW, e);
    };
    put('a', 3, 3);
    put('b', 10, 9);
    put('c', 20, 15);
    put('d', 5, 5);
    h.db.prepare('UPDATE entries SET excluded = 1 WHERE id = ?').run(entry('d'));
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('totals: every counted copy, the excluded one left out, and the same count as /stats/achievements for all time', async () => {
    const o = await h.get('/achievements/overview');
    assert.equal(o.totals.unlocked, 3 + 9 + 15);
    assert.equal(o.totals.total, 3 + 10 + 20);
    assert.equal(o.totals.games, 3);
    assert.equal(o.totals.completed, 1);
    assert.equal(o.platforms.reduce((a, p) => a + p.unlocked, 0), o.totals.unlocked);
    const all = await h.get('/stats/achievements?range=all');
    assert.equal(all.totals.unlocked, o.totals.unlocked, 'one count of what you unlocked, whichever page shows it');
    assert.ok(!o.recent.some((x) => x.title === 'Left Out') && !o.rarest.some((x) => x.title === 'Left Out'));
  });

  test('lists: closest has the fewest left first and no finished game; latest newest first; rarest rarest first', async () => {
    const o = await h.get('/achievements/overview?limit=5');
    assert.deepEqual(o.closest.map((g) => [g.title, g.left]), [['One Left', 1], ['Long Way', 5]]);
    assert.deepEqual(o.completed.map((g) => g.title), ['All Done']);
    assert.equal(o.recent.length, 5);
    for (let i = 1; i < o.recent.length; i++) assert.ok(o.recent[i - 1].unlocked_at >= o.recent[i].unlocked_at);
    for (let i = 1; i < o.rarest.length; i++) assert.ok(o.rarest[i - 1].rarity <= o.rarest[i].rarity);
    assert.ok(o.recent[0].game_id && o.recent[0].title, 'each unlock names its game');
  });

  test('an empty library: zeros and empty lists, not an error', async () => {
    const e = await startApp();
    try {
      const o = await e.get('/achievements/overview');
      assert.equal(o.totals.total, 0);
      assert.deepEqual([o.recent, o.rarest, o.closest, o.completed, o.platforms], [[], [], [], [], []]);
    } finally { await e.close(); }
  });
});
