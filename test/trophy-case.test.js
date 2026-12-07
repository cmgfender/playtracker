// The trophy case's plaque (GET /stats/trophy-case): lifetime numbers across every platform.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';

const NOW = local(2026, 3, 18, 15);

describe('the trophy case', () => {
  let h; let g;
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('an empty library: zeros and no records', async () => {
    const t = await h.get('/stats/trophy-case');
    assert.equal(t.minutes, 0);
    assert.equal(t.games, 0);
    assert.deepEqual(t.platforms, []);
    assert.equal(t.achievements, 0);
    assert.equal(t.rarest, null);
    assert.equal(t.top_game, null);
  });

  test('hours, games and the most played game; the rarest unlock, platinums and completed games', async () => {
    g = { a: await addGame(h, 'Astra'), b: await addGame(h, 'Borealis') };
    await logSession(h, g.a, local(2026, 3, 16, 20), 150);
    await logSession(h, g.b, local(2026, 3, 17, 20), 50);
    const t = await h.get('/stats/trophy-case');
    assert.equal(t.minutes, 200);
    assert.equal(t.games, 2);
    assert.equal(t.top_game.title, 'Astra');
    assert.equal(t.top_game.minutes, 150);
    assert.equal(t.top_game.share, 0.75);

    // five trophies on Borealis, all unlocked, one a platinum; one rare one on Astra
    const db = h.db;
    const entry = (game) => db.prepare('SELECT id FROM entries WHERE game_id = ?').get(game).id;
    const add = db.prepare(`INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, rarity, grade, first_seen_at, updated_at)
      VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)`);
    for (let i = 0; i < 5; i++) add.run(entry(g.b), `b${i}`, `B${i}`, NOW - 1000, 40, i === 4 ? 'platinum' : 'bronze', NOW, NOW);
    add.run(entry(g.a), 'a0', 'Needle', NOW - 500, 0.7, null, NOW, NOW);
    db.prepare("INSERT INTO achievements(entry_id, ach_id, name, unlocked, rarity, first_seen_at, updated_at) VALUES (?, 'a1', 'Locked', 0, 0.1, ?, ?)").run(entry(g.a), NOW, NOW);
    await logSession(h, g.a, local(2026, 3, 17, 22), 1); // a write, so the cached answer is worked out again
    const u = await h.get('/stats/trophy-case');
    assert.equal(u.achievements, 6);
    assert.equal(u.platinums, 1);
    assert.equal(u.completed, 1, 'Borealis: every one unlocked');
    assert.equal(u.rarest.name, 'Needle', 'locked ones never count');
    assert.equal(u.rarest.title, 'Astra');
  });
});
