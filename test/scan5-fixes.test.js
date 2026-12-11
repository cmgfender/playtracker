// Engine bug hunt 5 (findings 60-67, Dec 11): status dates through Undo, previews that change nothing,
// a game added as Beaten with when you played, no fix for dates already set, copies that don't count,
// hidden finished games.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession, DAY } from './suite/helpers/sessions-stats-harness.js';
import { finishedIn, undatedFinished, datesInOrder } from '../src/services/statusdates.js';

const T0 = local(2026, 12, 10, 15);
const dates = (db, id) => db.prepare('SELECT status, started_on, beaten_on, completed_on, dropped_on FROM games WHERE id = ?').get(id);

describe('engine bug hunt 5', () => {
  let h;
  before(async () => { guardNetwork(); clock.install(T0); h = await startApp(); });
  after(() => { h?.close(); clock.uninstall(); restoreNetwork(); });

  test('60: an undo never puts a game\'s dates out of order (the date it would break is kept)', async () => {
    const id = await addGame(h, 'Order');
    await h.patch(`/games/${id}/dates`, { started_on: '2024-06' });
    const a = await h.patch(`/games/${id}/dates`, { started_on: '2024-01' });
    await h.patch(`/games/${id}/dates`, { beaten_on: '2024-03' });
    const u = await h.post(`/changes/${a.change.id}/undo`);
    assert.ok(u.kept >= 1, 'the undo says it kept something');
    const d = dates(h.db, id);
    assert.equal(d.started_on, '2024-01', 'the started date stays: going back would put it after beaten');
    assert.equal(d.beaten_on, '2024-03');
    assert.ok(datesInOrder(d));
  });

  test('60: undo, mark Beaten (dated), redo: the 100% date never lands before the beaten one', async () => {
    const id = await addGame(h, 'Redo');
    const set = await h.patch(`/games/${id}/dates`, { started_on: '2018', completed_on: '2020-01-15' });
    const undo = await h.post(`/changes/${set.change.id}/undo`);
    await logSession(h, id, T0 - 2 * DAY, 60);
    const b = await h.patch(`/games/${id}`, { status: 'beaten' });
    assert.equal(b.stamped, 'beaten_on');
    await h.post(`/changes/${undo.change.id}/undo`);
    const d = dates(h.db, id);
    assert.ok(datesInOrder(d), JSON.stringify(d));
    assert.equal(d.started_on, '2018', 'a date that keeps the order still comes back');
    assert.equal(d.completed_on, null);
  });

  test('61: a preview of a status change changes nothing', async () => {
    const id = await addGame(h, 'Preview');
    await logSession(h, id, T0 - 2 * DAY, 60);
    const before = dates(h.db, id);
    const r = await h.patch(`/games/${id}?dry_run=true`, { status: 'beaten', rating: 8, notes: 'x' });
    assert.equal(r.dry_run, true);
    assert.deepEqual(dates(h.db, id), before);
    const g = h.db.prepare('SELECT rating, notes FROM games WHERE id = ?').get(id);
    assert.deepEqual({ ...g }, { rating: null, notes: null });
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM changes WHERE kind = 'edit_game'").get().n, 0, 'no fix filed');
    // and without dry_run it still saves, as before
    const real = await h.patch(`/games/${id}`, { status: 'beaten' });
    assert.equal(real.stamped, 'beaten_on');
  });

  test('62: a game added as Beaten with when you played is dated by the end of that play', async () => {
    const day = await h.post('/games', { title: 'Ocarina', status: 'beaten', played_on: 'Nintendo 64', history: { minutes: 1800, first_played_at: local(1999, 1, 1, 12), last_played_at: local(1999, 6, 30, 12) } });
    assert.equal(dates(h.db, day.id).beaten_on, '1999-06-30');
    const year = await h.post('/games', { title: 'Majora', status: 'completed', history: { minutes: 1800, first_played_at: new Date(local(2000, 1, 1, 12)).toISOString(), last_played_at: new Date(local(2000, 12, 31, 12)).toISOString(), coarse: true } });
    assert.equal(dates(h.db, year.id).completed_on, '2000', 'a whole year is only a year');
    assert.equal(dates(h.db, year.id).status, 'completed');
    const playing = await h.post('/games', { title: 'Still going', status: 'playing', history: { minutes: 60, last_played_at: local(2026, 12, 1, 12) } });
    assert.deepEqual({ ...dates(h.db, playing.id) }, { status: 'playing', started_on: null, beaten_on: null, completed_on: null, dropped_on: null });
    assert.ok(finishedIn(h.db, '1999-01-01', '1999-12-31').some((x) => x.title === 'Ocarina'), 'Year in review 1999 counts it');
  });

  test('64: saving the dates a game already has files no fix', async () => {
    const id = await addGame(h, 'Same');
    await h.patch(`/games/${id}/dates`, { beaten_on: '2022-3' });
    const n = h.db.prepare('SELECT COUNT(*) n FROM changes').get().n;
    const r = await h.patch(`/games/${id}/dates`, { beaten_on: '2022-03' });
    assert.equal(r.unchanged, true);
    assert.equal(r.change, undefined);
    assert.equal(r.dates.beaten.on, '2022-03');
    assert.equal(h.db.prepare('SELECT COUNT(*) n FROM changes').get().n, n);
  });

  test('65: a copy you set to not count never dates a status', async () => {
    const acc = await h.post('/accounts', { platform: 'custom', name: 'x', config: {} });
    await h.post(`/accounts/${acc.id}/report`, { games: [{ id: 'ex', title: 'Excluded copy', playtime_minutes: 100, last_played_at: new Date(T0 - 2 * DAY).toISOString() }] });
    const gid = h.db.prepare("SELECT id FROM games WHERE title = 'Excluded copy'").get().id;
    const eid = h.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(gid).id;
    await h.patch(`/entries/${eid}`, { excluded: true });
    const r = await h.patch(`/games/${gid}`, { status: 'dropped' });
    assert.equal(r.stamped, null);
    assert.equal(dates(h.db, gid).dropped_on, null);
  });

  test('66: a hidden finished game counts the same way in the Finished list and in the undated count', async () => {
    const before = undatedFinished(h.db);
    const a = await addGame(h, 'Hidden dated');
    await h.patch(`/games/${a}/dates`, { beaten_on: '2025-04' });
    await h.patch(`/games/${a}`, { status: 'beaten', hidden: true });
    const b = await addGame(h, 'Hidden undated');
    await h.patch(`/games/${b}`, { status: 'beaten', hidden: true });
    assert.ok(finishedIn(h.db, '2025-01-01', '2025-12-31').some((x) => x.game_id === a));
    assert.equal(undatedFinished(h.db), before + 1);
  });
});
