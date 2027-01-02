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

  test('by year, rare, the last 30 days and the average of the games started', async () => {
    const o = await h.get('/achievements/overview');
    assert.deepEqual(o.years, [{ year: 2026, unlocked: 27 }]);
    assert.equal(o.totals.undated, 0);
    assert.equal(o.totals.average, Math.round(((100 + 90 + 75) / 3) * 10) / 10);
    assert.equal(o.totals.last_30_days, 27);
    assert.equal(o.totals.rare, 0);
    h.db.prepare("UPDATE achievements SET unlocked_at = ?, rarity = 4 WHERE name = 'c 0'").run(new Date(2019, 0, 1).getTime());
    h.db.prepare("UPDATE achievements SET unlocked_at = ? WHERE name = 'c 1'").run(new Date(2019, 11, 31, 23, 59).getTime());
    h.db.prepare("UPDATE achievements SET unlocked_at = NULL WHERE name = 'c 2'").run();
    const p = await h.get('/achievements/overview?year=2019');
    assert.deepEqual(p.years, [{ year: 2019, unlocked: 2 }, { year: 2026, unlocked: 24 }]);
    assert.deepEqual([p.totals.undated, p.totals.rare, p.totals.last_30_days, p.totals.unlocked], [1, 1, 24, 27]);
    assert.deepEqual(p.recent.map((x) => x.name), ['c 1', 'c 0'], 'both ends of the year, and no other year');
    assert.equal((await h.call('GET', '/achievements/overview?year=abc')).status, 400);
  });

  test('one platform: its own totals and lists, every platform still named', async () => {
    const acc = await h.post('/accounts', { platform: 'custom', name: 'Other', config: {} });
    await h.post(`/accounts/${acc.id}/report`, { games: [{ id: 'z', title: 'Elsewhere', playtime_minutes: 60, last_played_at: NOW - DAY }] });
    const e = h.db.prepare("SELECT id FROM entries WHERE account_id = ? AND ext_id = 'z'").get(acc.id).id;
    storeAchievements(h.db, e, [0, 1].map((i) => ({ id: `z${i}`, name: `z ${i}`, unlocked: i === 0, unlocked_at: i ? null : NOW - DAY, rarity: 3 })), { complete: true });
    h.db.prepare("UPDATE entries SET platform = 'gog', ach_v = ?, ach_at = ? WHERE id = ?").run(ACH_VERSION, NOW, e);
    const all = await h.get('/achievements/overview');
    const one = await h.get('/achievements/overview?platform=gog');
    assert.equal(all.totals.unlocked, 28);
    assert.deepEqual(one.platforms, all.platforms);
    assert.deepEqual([one.totals.unlocked, one.totals.total, one.totals.games, one.totals.average, one.totals.rare, one.totals.last_30_days, one.totals.completed], [1, 2, 1, 50, 1, 1, 0]);
    assert.deepEqual([one.recent, one.rarest, one.closest, one.completed].map((l) => l.map((x) => x.title)), [['Elsewhere'], ['Elsewhere'], ['Elsewhere'], []]);
    assert.deepEqual(one.years, [{ year: 2026, unlocked: 1 }]);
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
