// The Achievements page (services/achoverview.js) reads the unlocks once for all platforms: each
// platform's years, rare count and rarest unlocks are its own, the whole adds up from them, and an
// unlock, a rarity or an excluded copy still changes them.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, clock, guardNetwork, restoreNetwork, DAY } from './helpers/sessions-stats-harness.js';

const NOW = new Date(2026, 11, 10, 15).getTime();

describe('achievements across games, one platform after another', () => {
  let h; let reads = 0;
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    const game = h.db.prepare('INSERT INTO games(id, title, norm_title, created_at, updated_at) VALUES (?, ?, ?, 0, 0)');
    const copy = h.db.prepare('INSERT INTO entries(id, game_id, platform, ext_id, title, first_seen_at) VALUES (?, ?, ?, ?, ?, 0)');
    const put = h.db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, rarity, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0)');
    for (const g of [1, 2, 3]) game.run(g, `Game ${g}`, `game ${g}`);
    // game 1 is on both platforms, so the whole takes its two rarest from both together
    for (const [id, g, platform] of [[1, 1, 'steam'], [2, 2, 'steam'], [3, 1, 'psn'], [4, 3, 'psn']]) copy.run(id, g, platform, `x${id}`, `Game ${g}`);
    for (const e of [1, 2, 3, 4]) {
      for (let i = 0; i < 6; i++) put.run(e, `${i}`, `e${e} ${i}`, i < 5 ? 1 : 0, i === 4 || i === 5 ? null : new Date(2020 + i, e, 3).getTime(), i === 3 ? null : 2 * i + e);
    }
    const prepare = h.db.prepare;
    h.db.prepare = function (sql) { if (/FROM achievements NOT INDEXED WHERE unlocked = 1/.test(sql)) reads++; return prepare.call(this, sql); };
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  /** The same three answers, worked out the plain way. */
  const plain = (platform) => {
    const all = h.db.prepare(`SELECT a.*, e.game_id, e.platform FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.excluded = 0 AND a.unlocked = 1 ${platform ? 'AND e.platform = ?' : ''}`).all(...(platform ? [platform] : []));
    const years = {};
    for (const a of all) if (a.unlocked_at != null) { const y = new Date(a.unlocked_at).getFullYear(); years[y] = (years[y] || 0) + 1; }
    const taken = {};
    const rarest = all.filter((a) => a.rarity != null).sort((a, b) => a.rarity - b.rarity || (b.unlocked_at ?? -Infinity) - (a.unlocked_at ?? -Infinity) || a.id - b.id)
      .filter((a) => (taken[a.game_id] = (taken[a.game_id] || 0) + 1) <= 2).map((a) => a.name);
    return { years: Object.entries(years).map(([y, unlocked]) => ({ year: Number(y), unlocked })), rare: all.filter((a) => a.rarity != null && a.rarity < 10).length, undated: all.filter((a) => a.unlocked_at == null).length, rarest };
  };
  const check = async (why) => {
    for (const p of ['', 'steam', 'psn', 'xbox']) {
      const o = await h.get(`/achievements/overview${p ? `?platform=${p}` : ''}`);
      assert.deepEqual({ years: o.years, rare: o.totals.rare, undated: o.totals.undated, rarest: o.rarest.map((a) => a.name) }, plain(p), `${why}: ${p || 'all'}`);
    }
  };

  test('each platform gives its own, from one read', async () => {
    await check('at first');
    assert.equal(reads, 1);
  });

  test('an unlock, a rarity and an excluded copy change them, one read each', async () => {
    for (const [why, sql] of [
      ['an unlock', 'UPDATE achievements SET unlocked = 1, unlocked_at = 1 WHERE entry_id = 3 AND ach_id = 5'],
      ['a rarity', 'UPDATE achievements SET rarity = 0.1 WHERE entry_id = 2 AND ach_id = 4'],
      ['an excluded copy', 'UPDATE entries SET excluded = 1 WHERE id = 1'],
      ['every copy on a platform excluded', "UPDATE entries SET excluded = 1 WHERE platform = 'psn'"],
    ]) {
      const was = reads;
      h.db.exec(sql);
      await check(why);
      assert.equal(reads, was + 1, why);
    }
  });
});
