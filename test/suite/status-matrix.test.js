// Status against every event that touches a game: merge, undo, replay, import, suggestions and the
// hours assumed from achievements. Each test is one cell of the table where the status (or the
// dates it leaves behind) used to be dropped or read the wrong way. Xbox fake, New York time.
import './helpers/sync-gaps-tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, clock, FakeXbl, setup } from './helpers/xbox-sync-harness.js';
import { statusDisagreements } from './helpers/status-checks.js';
import { libraryGames } from '../../src/services/franchises/library.js';
import { planAssumed } from '../../src/services/assumed.js';
import { importRows } from '../../src/services/importer.js';

const at = (d, h, m = 0) => new Date(2026, 10, d, h, m).getTime(); // November 2026, local time

async function lib() {
  const h = await setup({ now: at(2, 9) });
  const x = new FakeXbl();
  x.title('1001', { name: 'Halo Infinite', minutes: 1000, lastPlayed: at(1, 20) });
  x.title('1002', { name: 'Forza Horizon 5', minutes: 500, lastPlayed: at(1, 20) });
  const acc = await h.link(x); await h.sync(acc.id);
  const gid = (t) => h.db.prepare('SELECT id FROM games WHERE title = ?').get(t)?.id;
  const game = async (id) => { const g = await h.get(`/games/${id}`); return { status: g.status, minutes: g.minutes, ...Object.fromEntries(Object.entries(g.dates).map(([k, v]) => [k, v.on])) }; };
  const meta = (id, ttb) => h.db.prepare("INSERT OR REPLACE INTO game_meta(game_id, igdb_id, ttb_main, ttb_complete, fetched_at, matched_by) VALUES (?, ?, ?, ?, ?, 'manual')").run(id, id, ttb.main ?? null, ttb.complete ?? null, Date.now());
  return { h, x, acc, gid, game, meta, halo: gid('Halo Infinite'), forza: gid('Forza Horizon 5') };
}

test('merge: a wish merged into a played game never leaves it on the wish list', async () => {
  const { h, halo, game } = await lib();
  try {
    const wish = (await h.post('/games', { title: 'Halo Wish', status: 'wishlist' })).body.id;
    const r = await h.post(`/games/${halo}/merge`, { source_ids: [wish] });
    assert.equal(r.status, 200);
    assert.notEqual((await game(halo)).status, 'wishlist');
  } finally { await h.close(); }
});

test('merge: a Completed copy merged into a Backlog duplicate is Completed, and Undo puts both back', async () => {
  const { h, forza, game } = await lib();
  try {
    const bl = (await h.post('/games', { title: 'Forza backlog', status: 'backlog' })).body.id;
    await h.patch(`/games/${forza}`, { status: 'completed', completed_on: '2025-06' });
    const r = await h.post(`/games/${bl}/merge`, { source_ids: [forza] });
    const g = await game(bl);
    assert.equal(g.status, 'completed');
    assert.equal(g.completed, '2025-06');
    assert.equal(libraryGames(h.db, Date.now()).find((x) => x.id === bl).state, 'finished');
    assert.deepEqual(await statusDisagreements(h.db, h.get, { years: [2025, 2026] }), []);
    await h.post(`/changes/${r.body.change.id}/undo`, {});
    assert.equal((await game(bl)).status, 'backlog');
    assert.equal((await game(forza)).status, 'completed');
  } finally { await h.close(); }
});

test('merge: the target keeps a status that says as much or more (Playing over Backlog, Beaten over Completed)', async () => {
  const { h, halo, forza, game } = await lib();
  try {
    await h.patch(`/games/${halo}`, { status: 'playing' });
    const bl = (await h.post('/games', { title: 'Halo old', status: 'backlog' })).body.id;
    await h.post(`/games/${halo}/merge`, { source_ids: [bl] });
    assert.equal((await game(halo)).status, 'playing');
    await h.patch(`/games/${forza}`, { status: 'beaten', beaten_on: '2026-10' });
    const c = (await h.post('/games', { title: 'Forza dupe', status: 'completed' })).body.id;
    await h.post(`/games/${forza}/merge`, { source_ids: [c] });
    assert.equal((await game(forza)).status, 'beaten', 'a status you set is not overruled by a duplicate');
  } finally { await h.close(); }
});

test('replay: the finish forecast counts only play after the finish date', async () => {
  const { h, x, acc, halo, meta } = await lib();
  try {
    await h.patch(`/games/${halo}`, { status: 'beaten', beaten_on: '2026-11-01' });
    meta(halo, { main: 600 });
    await h.patch(`/games/${halo}`, { status: 'playing' });
    x.play('1001', { end: at(3, 21), minutes: 90 });
    clock.set(at(4, 9)); await h.sync(acc.id);
    const f = await h.get(`/games/${halo}/forecast`);
    assert.equal(f.available, true);
    assert.equal(f.replay, true);
    assert.equal(f.played_minutes, 90, 'the first run’s 1000 minutes are not this run’s progress');
    assert.notEqual(f.state, 'past');
    assert.doesNotMatch(f.text, /^Past the/);
  } finally { await h.close(); }
});

test('replay: a game never finished still counts all its play in the forecast', async () => {
  const { h, halo, meta } = await lib();
  try {
    meta(halo, { main: 3000 });
    await h.patch(`/games/${halo}`, { status: 'playing' });
    const f = await h.get(`/games/${halo}/forecast`);
    assert.equal(f.replay, false);
    assert.equal(f.played_minutes, 1000);
  } finally { await h.close(); }
});

test('assumed hours: a beaten game put back in the backlog keeps what finishing it took', async () => {
  const h = await setup({ now: at(2, 9) });
  try {
    const x = new FakeXbl();
    x.title('2001', { name: 'Ori', minutes: 0, lastPlayed: at(1, 20) - 400 * DAY, achievements: [at(1, 20) - 400 * DAY, ...Array(9).fill(null)] });
    const acc = await h.link(x); await h.sync(acc.id);
    const gid = h.db.prepare("SELECT game_id FROM entries WHERE ext_id = '2001'").get().game_id;
    h.db.prepare("INSERT OR REPLACE INTO game_meta(game_id, igdb_id, ttb_main, ttb_complete, fetched_at, matched_by) VALUES (?, 1, 600, 1200, ?, 'manual')").run(gid, Date.now());
    const assumed = () => { const c = planAssumed(h.db).items.find((i) => i.game_id === gid)?.calc; return [c.minutes, c.floor]; };
    const unfinished = assumed();
    assert.equal(unfinished[1], false);
    await h.patch(`/games/${gid}`, { status: 'beaten', beaten_on: '2025' });
    const beaten = assumed();
    assert.ok(beaten[1] && beaten[0] > unfinished[0], `beaten: a good part of its main story (${unfinished} -> ${beaten})`);
    await h.patch(`/games/${gid}`, { status: 'backlog' });
    assert.deepEqual(assumed(), beaten, 'back in the backlog to replay: the hours it took do not shrink');
  } finally { await h.close(); }
});

test('import: a status in the file replaces a wish (a wish is no status of play)', async () => {
  const { h, game } = await lib();
  try {
    const w = (await h.post('/games', { title: 'Celeste', status: 'wishlist' })).body.id;
    importRows(h.db, [{ title: 'Celeste', platform: 'pc', playtime_minutes: 600, status: 'completed', completed_on: '2024-03' }], { now: Date.now() });
    const g = await game(w);
    assert.equal(g.status, 'completed');
    assert.equal(g.completed, '2024-03');
  } finally { await h.close(); }
});

test('suggestions: an owned game with a finish date is never suggested as Backlog ("never played")', async () => {
  const h = await setup({ now: at(2, 9) });
  try {
    const x = new FakeXbl();
    x.title('3001', { name: 'Unplayed', minutes: 0 });
    x.title('3002', { name: 'Beaten elsewhere', minutes: 0 });
    const acc = await h.link(x); await h.sync(acc.id);
    const id = (ext) => h.db.prepare('SELECT game_id FROM entries WHERE ext_id = ?').get(ext).game_id;
    await h.call('PATCH', `/games/${id('3002')}/dates`, { beaten_on: '2019' });
    const s = await h.get('/statuses/suggestions');
    const by = Object.fromEntries(s.items.map((i) => [i.game_id, i.status]));
    assert.equal(by[id('3001')], 'backlog');
    assert.equal(by[id('3002')], undefined);
  } finally { await h.close(); }
});

test('merge: a copy just added as Playing is not asked "Still playing?" because the other copy’s play is old', async () => {
  const { h, halo } = await lib();
  try {
    clock.set(Date.now() + 120 * DAY);
    const p = (await h.post('/games', { title: 'Halo new copy', status: 'playing' })).body.id;
    await h.post(`/games/${p}/merge`, { source_ids: [halo] });
    assert.deepEqual((await h.get('/still-playing')).items, []);
  } finally { await h.close(); }
});

test('exclude: a copy counted again (or its exclusion undone) ends a wish, as play arriving does', async () => {
  const { h, forza, game } = await lib();
  try {
    const e = h.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(forza).id;
    const r = await h.patch(`/entries/${e}`, { excluded: true });
    assert.equal((await h.patch(`/games/${forza}`, { status: 'wishlist' })).status, 200, 'no counted play: a wish is allowed');
    await h.post(`/changes/${r.body.change.id}/undo`, {});
    assert.notEqual((await game(forza)).status, 'wishlist');
  } finally { await h.close(); }
});

test('session edit: play moved to a later day before you marked it Beaten moves the date with it', async () => {
  const { h, game } = await lib();
  try {
    const gid = (await h.post('/games', { title: 'Tunic' })).body.id;
    const s = await h.post('/sessions', { game_id: gid, minutes: 60, ended_at: new Date(at(1, 22)).toISOString() });
    assert.equal(s.status, 200, s.text);
    assert.equal((await h.patch(`/games/${gid}`, { status: 'beaten' })).body.stamped, 'beaten_on');
    assert.equal((await game(gid)).beaten, '2026-11-01');
    // it was the evening after: the session's time corrected
    const r = await h.patch(`/sessions/${s.body.id}`, { started_at: new Date(at(2, 7)).toISOString(), ended_at: new Date(at(2, 8)).toISOString() });
    assert.equal(r.status, 200, r.text);
    assert.equal((await game(gid)).beaten, '2026-11-02');
    // and Undo of that edit puts both back
    await h.post(`/changes/${r.body.change.id}/undo`, {});
    assert.equal((await game(gid)).beaten, '2026-11-01');
  } finally { await h.close(); }
});

test('year boundary: beaten at 11:50 PM on New Year’s Eve, marked after midnight, counts in the old year', async () => {
  const h = await setup({ now: new Date(2026, 11, 31, 23, 55).getTime() });
  try {
    const gid = (await h.post('/games', { title: 'Hades II' })).body.id;
    await h.post('/sessions', { game_id: gid, minutes: 110, ended_at: new Date(2026, 11, 31, 23, 50).toISOString() });
    clock.set(new Date(2027, 0, 1, 0, 20).getTime());
    const r = await h.patch(`/games/${gid}`, { status: 'beaten' });
    assert.equal(r.body.stamped, 'beaten_on');
    assert.equal((await h.get(`/games/${gid}`)).dates.beaten.on, '2026-12-31');
    const y26 = await h.get('/stats/year/2026'); const y27 = await h.get('/stats/year/2027');
    assert.equal(y26.finished, 1);
    assert.equal(y27.finished ?? 0, 0);
    assert.deepEqual(await statusDisagreements(h.db, h.get, { years: [2026, 2027] }), []);
  } finally { await h.close(); }
});

test('games played: a game beaten once and put back in the backlog, with no hours, still counts as played', async () => {
  const { h } = await lib();
  try {
    const before = (await h.get('/stats/lifetime')).games_played;
    const gid = (await h.post('/games', { title: 'Okami', status: 'backlog' })).body.id;
    await h.call('PATCH', `/games/${gid}/dates`, { beaten_on: '2010' });
    assert.equal((await h.get('/stats/lifetime')).games_played, before + 1);
    assert.deepEqual(await statusDisagreements(h.db, h.get, { years: [2010] }), []);
  } finally { await h.close(); }
});
