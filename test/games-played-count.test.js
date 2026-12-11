// Finding 55 of the real-data scan: "games played" read five ways (Today 1,373, Legends 1,380, Trophies
// 1,176, a game page "of 1,168", Stats all time 1,152) and all-time unlocks left out those with no date.
// One rule now (stats.js playedGameIds): a game with play on a platform it isn't hidden from (minutes,
// or a last played date), or one you marked beaten, completed, playing or dropped.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession, DAY } from './suite/helpers/sessions-stats-harness.js';

const NOW = local(2026, 12, 7, 15);

describe('every page counts the same games played', () => {
  let h; const id = {};
  before(async () => {
    guardNetwork(); clock.install(NOW);
    h = await startApp();
    // dated play (a session)
    id.dated = await addGame(h, 'Dated');
    await logSession(h, id.dated, NOW - 3 * DAY, 90);
    // a platform's lifetime total from before tracking (undated history), and one with only a last played date
    const acc = await h.post('/accounts', { platform: 'custom', name: 'pc', config: {} });
    await h.post(`/accounts/${acc.id}/report`, { games: [
      { id: 'u', title: 'Undated', playtime_minutes: 600 },
      { id: 'l', title: 'Launched once', playtime_minutes: 0, last_played_at: new Date(NOW - 400 * DAY).toISOString() },
      { id: 'h', title: 'Hidden', playtime_minutes: 300 },
    ] });
    const game = (t) => h.db.prepare('SELECT id FROM games WHERE title = ?').get(t).id;
    id.undated = game('Undated'); id.launched = game('Launched once'); id.hidden = game('Hidden');
    // hidden: its only copy is excluded
    const hiddenEntry = h.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(id.hidden).id;
    await h.patch(`/entries/${hiddenEntry}`, { excluded: true });
    // marked completed, with no time anywhere
    id.marked = await addGame(h, 'Marked');
    await h.patch(`/games/${id.marked}`, { status: 'completed' });
    // only wished for
    id.wished = await addGame(h, 'Wished');
    await h.patch(`/games/${id.wished}`, { status: 'wishlist' });
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  const PLAYED = 4; // dated, undated, launched once, marked

  test('Today (lifetime), Trophies, Legends, Stats all time and a game page agree', async () => {
    assert.equal((await h.get('/stats/lifetime')).games_played, PLAYED, 'lifetime');
    assert.equal((await h.get('/stats/trophy-case')).games, PLAYED, 'trophies');
    assert.equal((await h.get('/legends')).career.played, PLAYED, 'legends');
    const all = await h.get('/stats?range=all');
    assert.equal(all.games_played, PLAYED, 'stats all time');
    assert.equal(all.games_dated, 1, 'only one has play on a day');
    const story = (await h.get(`/games/${id.dated}`)).story;
    assert.equal(story?.standing?.of, PLAYED, 'a game page ranks out of the same games');
  });

  test('a range, a platform or tracked-only play still counts what it shows', async () => {
    assert.equal((await h.get('/stats?range=30d')).games_played, 1);
    assert.equal((await h.get('/stats?range=all&estimates=exclude')).games_played, 1);
  });

  test('all-time unlocks include those a platform gave no date', async () => {
    const entry = h.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(id.undated).id;
    const add = h.db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, points, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, 10, ?, ?)');
    add.run(entry, 'a', 'Dated unlock', NOW - 2 * DAY, NOW, NOW);
    add.run(entry, 'b', 'No date', null, NOW, NOW);
    add.run(entry, 'c', 'No date either', null, NOW, NOW);
    const a = await h.get('/stats/achievements?range=all');
    assert.equal(a.unlocked, 3);
    assert.equal(a.undated, 2);
    assert.equal(a.points, 30);
    assert.equal(a.unlocked, a.totals.unlocked, 'all time agrees with the totals');
    assert.equal(a.series.reduce((s, x) => s + x.unlocked, 0), 1, 'the chart has the dated one');
    const m = await h.get('/stats/achievements?range=30d');
    assert.equal(m.unlocked, 1); assert.equal(m.undated, 0);
  });
});
