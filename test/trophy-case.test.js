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
    // the shelves: Borealis stands as a platinum; the rarest unlocks, one per game, rarest first, locked ones never
    assert.deepEqual(u.shelf.map((x) => [x.title, x.kind, x.achievements]), [['Borealis', 'platinum', 5]]);
    assert.deepEqual(u.rarest_list.map((x) => [x.name, x.title]), [['Needle', 'Astra'], ['B0', 'Borealis']]);
  });

  test('a game with every achievement on one copy and a platinum on another stands once, as a platinum', async () => {
    const db = h.db;
    const c = await addGame(h, 'Cassini');
    await logSession(h, c, local(2026, 3, 17, 10), 30);
    const e1 = db.prepare('SELECT id FROM entries WHERE game_id = ?').get(c).id;
    const e2 = db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) SELECT account_id, game_id, 'psn', 'cassini-psn', title, 0, first_seen_at FROM entries WHERE id = ? RETURNING id").get(e1).id;
    const add = db.prepare(`INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, rarity, grade, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, 50, ?, ?, ?)`);
    for (let i = 0; i < 5; i++) add.run(e1, `c${i}`, `C${i}`, NOW - 100, null, NOW, NOW);
    for (let i = 0; i < 6; i++) add.run(e2, `p${i}`, `P${i}`, NOW - 2000, i === 5 ? 'platinum' : 'gold', NOW, NOW);
    await logSession(h, c, local(2026, 3, 17, 23), 1);
    const u = await h.get('/stats/trophy-case');
    const cas = u.shelf.filter((x) => x.title === 'Cassini');
    assert.equal(cas.length, 1);
    assert.equal(cas[0].kind, 'platinum');
    assert.equal(u.completed, 2, 'Borealis and Cassini: games, not copies');
  });

  test('a list read only in part is not a finished game', async () => {
    const db = h.db;
    const d = await addGame(h, 'Draco');
    await logSession(h, d, local(2026, 3, 17, 12), 30);
    const e = db.prepare('SELECT id FROM entries WHERE game_id = ?').get(d).id;
    const add = db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)');
    for (let i = 0; i < 6; i++) add.run(e, `d${i}`, `D${i}`, NOW - 100, NOW, NOW);
    const has = async () => {
      const u = await h.get('/stats/trophy-case');
      const next = (await h.get('/stats/milestones?all=true')).coming.find((x) => x.kind === 'completions');
      const story = (await h.get(`/games/${d}`)).story.chapters.find((x) => x.id === 'left').parts.map((x) => (typeof x === 'string' ? x : x.b)).join('');
      return [u.shelf.some((x) => x.title === 'Draco'), u.completed, next?.current, story];
    };
    db.prepare('UPDATE entries SET ach_total = 50 WHERE id = ?').run(e); // the platform says 50, six are read
    assert.deepEqual(await has(), [false, 2, 2, '6 of 50 achievements unlocked.']);
    db.prepare('UPDATE entries SET ach_total = 6 WHERE id = ?').run(e);
    assert.deepEqual(await has(), [true, 3, 3, 'Every one of its 6 achievements is yours.']);
  });
});
