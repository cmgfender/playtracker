// The same question answered in two places gives one answer: what a widget and Year in review count as
// finished, adding a play on a console and moving one there, and a play dated by its start or its end.
process.env.TZ = 'America/New_York';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, guardNetwork, restoreNetwork, local, startApp, report, addGame } from './helpers/sessions-stats-harness.js';

const NOW = local(2026, 12, 11, 20, 0);
const DAY = 86_400_000;
before(() => { guardNetwork(); clock.install(NOW); });
after(() => { clock.uninstall(); restoreNetwork(); });
const app = async (t) => { clock.set(NOW); const h = await startApp(); t.after(() => h.close()); return h; };

test('the widgets count the finished games Year in review counts', async (t) => {
  const h = await app(t);
  const [a, b, c] = [await addGame(h, 'Alpha'), await addGame(h, 'Beta'), await addGame(h, 'Gamma')];
  for (const [g, day] of [[a, '2026-03-01'], [b, '2026'], [c, '2025-12-31']]) { await h.patch(`/games/${g}`, { status: 'beaten' }); await h.patch(`/games/${g}/dates`, { beaten_on: day }); }
  await h.patch(`/games/${b}`, { hidden: true });
  const year = await h.get('/stats/year/2026');
  assert.equal(year.finished, 2);
  assert.equal((await h.get('/glance')).year.finished, year.finished);
});

/** A game an Xbox account has tracked for 20 days, and a play of it on PS4. */
async function trackedGame(h, play) {
  clock.set(NOW - 20 * DAY);
  const acc = await h.post('/accounts', { platform: 'custom', name: 'Tracked', config: {} });
  await report(h, acc.id, [{ id: 'z', title: 'Hades', playtime_minutes: 600, last_played_at: NOW - 30 * DAY }]);
  h.db.prepare("UPDATE entries SET platform = 'xbox' WHERE account_id = ?").run(acc.id);
  clock.set(NOW);
  const g = h.db.prepare('SELECT game_id FROM entries WHERE account_id = ?').get(acc.id).game_id;
  const p = await h.post(`/games/${g}/playthroughs`, { platform: 'PS4', minutes: 300, separate: true, ...play });
  return { g, id: p.playthrough_id, row: () => ({ ...h.db.prepare('SELECT platform, playtime_min FROM entries WHERE id = ?').get(p.playthrough_id) }) };
}

test('a play cannot be moved to a console an account was already tracking then', async (t) => {
  const h = await app(t);
  const when = { first_played_at: NOW - 10 * DAY, last_played_at: NOW - 9 * DAY };
  const { g, id, row } = await trackedGame(h, when);
  const there = await h.call('POST', `/games/${g}/playthroughs`, { platform: 'Xbox Series X', minutes: 300, separate: true, ...when });
  const moved = await h.call('PATCH', `/entries/${id}`, { played_on: 'Xbox Series X' });
  assert.equal(there.status, 400);
  assert.equal(moved.status, 400);
  assert.equal(moved.body.error, there.body.error);
  assert.deepEqual(row(), { platform: 'ps4', playtime_min: 300 });
  // (the console it already was, one of the same family and one nobody tracks stay open to it)
  for (const on of ['PS5', 'Nintendo Switch']) assert.equal((await h.call('PATCH', `/entries/${id}`, { played_on: on })).status, 200, on);
});

test('play from before the account tracked it can still be moved there', async (t) => {
  const h = await app(t);
  const { id, row } = await trackedGame(h, { first_played_at: local(2021, 5, 1), last_played_at: local(2021, 6, 1) });
  assert.equal((await h.call('PATCH', `/entries/${id}`, { played_on: 'Xbox One' })).status, 200);
  assert.equal(row().playtime_min, 300);
});

test('a play known only by its end, before the remaster came out, is a play of the original', async (t) => {
  const h = await app(t);
  const title = 'METAL GEAR SOLID 4: Guns of the Patriots - Master Collection Version';
  const acc = await h.post('/accounts', { platform: 'custom', name: 'Store', config: {} });
  await report(h, acc.id, [{ id: 'm', title, playtime_minutes: 225, last_played_at: NOW - 90 * DAY }]);
  const g = h.db.prepare('SELECT game_id FROM entries WHERE account_id = ?').get(acc.id).game_id;
  for (const when of [{ last_played_at: local(2008, 8, 1) }, { first_played_at: local(2008, 7, 1), last_played_at: local(2008, 8, 1) }]) {
    const r = await h.post(`/games/${g}/playthroughs`, { platform: 'PS3', minutes: 600, ...when });
    assert.equal(h.db.prepare("SELECT json_extract(meta, '$.release.year') y FROM entries WHERE id = ?").get(r.playthrough_id).y, 2008);
  }
});
