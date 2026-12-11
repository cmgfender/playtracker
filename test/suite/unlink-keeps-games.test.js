// Unlinking an account deletes its hours, sessions and achievements, but never your own record of a
// game: a game only that account held stays when you gave it a status, a date, a rating, notes or a
// heart (Charles, 2026-12-11). Games with none of that go with the account, as before.
import './helpers/sync-gaps-tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeXbl, setup } from './helpers/xbox-sync-harness.js';
import { statusDisagreements } from './helpers/status-checks.js';

const at = (d, h) => new Date(2026, 10, d, h).getTime();

test('unlink: games you marked stay with status, dates, rating and notes; the rest go', async () => {
  const h = await setup({ now: at(2, 9) });
  try {
    const x = new FakeXbl();
    x.title('1001', { name: 'Halo Infinite', minutes: 1000, lastPlayed: at(1, 20) });
    x.title('1002', { name: 'Forza Horizon 5', minutes: 500, lastPlayed: at(1, 20) });
    x.title('1003', { name: 'Starfield', minutes: 300, lastPlayed: at(1, 20) });
    x.title('1004', { name: 'Untouched', minutes: 60, lastPlayed: at(1, 20) });
    const acc = await h.link(x); await h.sync(acc.id);
    const gid = (t) => h.db.prepare('SELECT id FROM games WHERE title = ?').get(t)?.id;
    const [halo, forza, star, none] = ['Halo Infinite', 'Forza Horizon 5', 'Starfield', 'Untouched'].map(gid);
    await h.patch(`/games/${halo}`, { status: 'completed', completed_on: '2025-06', rating: 9, notes: 'great' });
    await h.patch(`/games/${forza}`, { favorite: true });
    await h.call('PATCH', `/games/${star}/dates`, { started_on: '2024' });
    const r = await h.call('DELETE', `/accounts/${acc.id}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.kept_games, 3);
    const g = await h.get(`/games/${halo}`);
    assert.equal(g.status, 'completed');
    assert.equal(g.dates.completed.on, '2025-06');
    assert.equal(g.rating, 9);
    assert.equal(g.notes, 'great');
    assert.equal(g.minutes, 0, 'the account’s hours go with it');
    assert.ok(gid('Forza Horizon 5') && gid('Starfield'));
    assert.equal(gid('Untouched'), undefined, 'a game with nothing of yours goes with the account');
    assert.equal(none > 0, true);
    // listed in the library under its status, counted as finished, every page agreeing
    assert.ok((await h.get('/games?status=completed&limit=100')).items.some((i) => i.id === halo));
    assert.deepEqual(await statusDisagreements(h.db, h.get, { years: [2025, 2026] }), []);
    // linked again: the platform's copy joins the kept game, not a second one
    const acc2 = await h.link(x); await h.sync(acc2.id);
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM games WHERE title = 'Halo Infinite'").get().n, 1);
    const g2 = await h.get(`/games/${halo}`);
    assert.equal(g2.status, 'completed');
    assert.equal(g2.minutes, 1000);
  } finally { await h.close(); }
});
