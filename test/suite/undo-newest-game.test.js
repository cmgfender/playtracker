// The newest game deleted (or merged away), another added, then Undo: the game comes back beside the new one.
// SQLite gives the highest id out again once its row is gone, so the new game stood in the old one's place:
// Undo said it was done and the game and its hours were lost, and the new game took over what you had
// answered about the old one.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers/sessions-stats-harness.js';

describe('Undo after another game took the newest one\'s place', () => {
  let h;
  before(async () => { h = await startApp(); });
  after(() => h.close());
  const shelf = () => h.db.prepare('SELECT g.title, COALESCE(SUM(e.playtime_min), 0) m FROM games g LEFT JOIN entries e ON e.game_id = g.id GROUP BY g.id ORDER BY g.title').all().map((r) => [r.title, r.m]);
  const add = (title, status = 'unset') => h.post('/games', { title, status, merge: false });
  const answers = (id) => h.db.prepare('SELECT key FROM dismissed_duplicates').all().map((r) => r.key).filter((k) => k.split(':').includes(String(id)));
  const undo = (c) => h.call('POST', `/changes/${c.id}/undo`, {});

  test('a deleted game comes back with its hours, and the new game stays', async () => {
    const old = await add('Alpha', 'playing');
    await h.post('/sessions', { game_id: old.id, minutes: 90 });
    for (const key of [`suggest:${old.id}:backlog`, `still:${old.id}`, `check:before-release:${old.id}`, `check:gone:${old.id}:v1`, `suggest:${old.id}1:backlog`]) h.db.prepare('INSERT OR REPLACE INTO dismissed_duplicates(key, created_at) VALUES (?, 1)').run(key);
    const d = await h.call('DELETE', `/games/${old.id}`);
    const next = await add('Beta');
    assert.equal(next.id, old.id, 'the case this is about');
    assert.deepEqual(answers(old.id), [], 'what you answered about the old game is not about the new one');
    const u = await undo(d.body.change);
    assert.equal(u.status, 200, JSON.stringify(u.body));
    assert.equal(u.body.kept, 0);
    assert.deepEqual(shelf(), [['Alpha', 90], ['Beta', 0]]);
    // and once more each way
    const again = await undo(u.body.change);
    assert.deepEqual(shelf(), [['Beta', 0]]);
    await undo(again.body.change);
    assert.deepEqual(shelf(), [['Alpha', 90], ['Beta', 0]]);
  });

  test('a game merged away comes back with its hours', async () => {
    const [into, away] = [await add('Gamma'), await add('Delta')];
    await h.post('/sessions', { game_id: into.id, minutes: 30 });
    await h.post('/sessions', { game_id: away.id, minutes: 45 });
    const m = await h.post(`/games/${into.id}/merge`, { source_ids: [away.id] });
    await add('Epsilon');
    const u = await undo(m.change);
    assert.equal(u.status, 200, JSON.stringify(u.body));
    assert.deepEqual(shelf().filter(([t]) => ['Gamma', 'Delta', 'Epsilon'].includes(t)), [['Delta', 45], ['Epsilon', 0], ['Gamma', 30]]);
  });

  test('an older game deleted, a play added to another, then Undo: its play comes back too', async () => {
    const [old, other] = [await add('Zeta'), await add('Eta')];
    const play = (g, year, minutes) => h.post(`/games/${g.id}/playthroughs`, { platform: 'snes', when: 'year', year, minutes });
    const copies = (g) => h.db.prepare('SELECT id, playtime_min m FROM entries WHERE game_id = ? AND playtime_min > 0').all(g.id).map((r) => ({ ...r }));
    await play(old, 1994, 600);
    const [was] = copies(old);
    const d = await h.call('DELETE', `/games/${old.id}`);
    await play(other, 1996, 300);
    assert.deepEqual(copies(other), [{ id: was.id, m: 300 }], 'the case this is about');
    const u = await undo(d.body.change);
    assert.equal(u.status, 200, JSON.stringify(u.body));
    assert.deepEqual([copies(old).map((r) => r.m), copies(other).map((r) => r.m)], [[600], [300]]);
  });
});
