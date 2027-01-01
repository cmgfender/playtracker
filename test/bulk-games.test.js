// Several games changed at once (POST /games/bulk): one fix with one Undo, games already so left
// alone, a played game never made a wish, a reused id never touched.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/library-harness.js';

const NOW = Date.now(); const DAY = 86_400_000;
let t;
before(async () => { t = await startApp(); });
after(() => t.close());
const rows = (ids) => ids.map((id) => ({ ...t.db.prepare('SELECT status, rating, favorite, hidden, beaten_on, updated_at FROM games WHERE id = ?').get(id) }));
const bulk = (games, set, q = '') => t.post(`/games/bulk${q}`, { games, set });
const make = async (n, prefix) => { const out = []; for (let i = 0; i < n; i++) out.push(await t.createGame(`${prefix} ${i}`)); return out; };

test('status, rating, favorite and hidden: changed together, undone together, and redone', async () => {
  const g = await make(3, 'Together'); const ids = g.map((x) => x.id);
  const total = (await t.lifetime()).total_minutes;
  for (const [set, key, value, was] of [[{ status: 'backlog' }, 'status', 'backlog', 'unset'], [{ rating: 8 }, 'rating', 8, null], [{ favorite: true }, 'favorite', 1, 0], [{ hidden: true }, 'hidden', 1, 0]]) {
    const p = await bulk(ids, set, '?dry_run=true');
    assert.equal(p.status, 200, JSON.stringify(p.data));
    assert.deepEqual(rows(ids).map((x) => x[key]), [was, was, was], 'a preview changes nothing');
    const r = await bulk(ids, set);
    assert.deepEqual([r.data.count, r.data.unchanged, r.data.played, r.data.gone], [3, 0, 0, 0]);
    assert.deepEqual(rows(ids).map((x) => x[key]), [value, value, value]);
    assert.equal((await t.post(`/changes/${r.data.change.id}/undo`)).status, 200);
    assert.deepEqual(rows(ids).map((x) => x[key]), [was, was, was]);
  }
  assert.equal((await t.lifetime()).total_minutes, total, 'no hours move');
});

test('games already so keep their time of change; nothing to do makes no fix', async () => {
  const [a, b] = await make(2, 'Already');
  await t.patch(`/games/${a.id}`, { favorite: true });
  const before = rows([a.id])[0].updated_at;
  const r = await bulk([a.id, b.id], { favorite: true });
  assert.deepEqual([r.data.count, r.data.unchanged], [1, 1]);
  assert.equal(rows([a.id])[0].updated_at, before);
  // the undo leaves the one that was a favorite before
  await t.post(`/changes/${r.data.change.id}/undo`);
  assert.deepEqual(rows([a.id, b.id]).map((x) => x.favorite), [1, 0]);
  const none = await bulk([a.id], { favorite: true });
  assert.deepEqual([none.status, none.data.count, none.data.change], [200, 0, null]);
});

test('a game with play is never a wish; Beaten takes the day of a recent play, and Undo takes it back', async () => {
  const [a, b] = await make(2, 'Wish');
  await t.logSession(a.id, 60, NOW - 2 * DAY);
  const w = await bulk([a.id, b.id], { status: 'wishlist' });
  assert.deepEqual([w.data.count, w.data.played], [1, 1]);
  assert.deepEqual(rows([a.id, b.id]).map((x) => x.status), ['unset', 'wishlist']);
  const r = await bulk([a.id], { status: 'beaten' });
  assert.match(rows([a.id])[0].beaten_on, /^\d{4}-\d\d-\d\d$/);
  await t.post(`/changes/${r.data.change.id}/undo`);
  assert.deepEqual([rows([a.id])[0].status, rows([a.id])[0].beaten_on], ['unset', null]);
});

test('a game removed or replaced since it was picked is left alone', async () => {
  const [a, b] = await make(2, 'Gone');
  const picked = [{ id: a.id, created_at: a.created_at }, { id: b.id, created_at: b.created_at - 5 }, { id: 999_999 }];
  const r = await bulk(picked, { hidden: true });
  assert.deepEqual([r.data.count, r.data.gone], [1, 2]);
  assert.deepEqual(rows([a.id, b.id]).map((x) => x.hidden), [1, 0]);
  assert.equal((await bulk([{ id: 999_999 }], { hidden: true })).status, 409);
});

test('refused in words: nothing picked, too many, no or several changes, bad values', async () => {
  const [a] = await make(1, 'Refused');
  for (const [games, set] of [[[], { favorite: true }], [Array.from({ length: 1001 }, (_, i) => i + 1), { favorite: true }], [[a.id], {}], [[a.id], { title: 'x' }], [[a.id], { status: 'backlog', rating: 3 }],
    [[a.id], { status: 'nope' }], [[a.id], { rating: 11 }], [[a.id], { rating: 'x' }], [[a.id], { rating: true }], [[a.id], { rating: [] }], [['x'], { favorite: true }], ['x', { favorite: true }]]) {
    const r = await bulk(games, set);
    assert.equal(r.status, 400, JSON.stringify([set, r.data]));
  }
  assert.deepEqual(rows([a.id]).map((x) => [x.status, x.rating, x.favorite]), [['unset', null, 0]]);
});

test('a thousand games with play change in one go, quickly', async () => {
  const at = new Date(NOW - 30 * DAY).toISOString();
  await t.importGames(Array.from({ length: 1000 }, (_, i) => ({ title: `Many ${i}x`, platform: 'gog', sessions: Array.from({ length: 10 }, (__, k) => ({ started_at: new Date(Date.parse(at) - k * DAY).toISOString(), minutes: 30 })) })));
  const ids = t.db.prepare("SELECT id FROM games WHERE title LIKE 'Many %'").all().map((x) => x.id);
  assert.equal(ids.length, 1000);
  const s = Date.now();
  const r = await bulk(ids, { status: 'paused' });
  const took = Date.now() - s;
  assert.equal(r.data.count, 1000);
  const u = Date.now();
  await t.post(`/changes/${r.data.change.id}/undo`);
  console.log(`# 1,000 games: ${took} ms, undo ${Date.now() - u} ms`);
  assert.ok(took < 5000, `${took} ms`);
  assert.equal(new Set(rows(ids).map((x) => x.status)).size, 1);
});

test('a blank rating clears it, never makes it 0', async () => {
  const [a] = await make(1, 'Blank');
  for (const rating of ['', '  ', null]) {
    await t.patch(`/games/${a.id}`, { rating: 7 });
    assert.equal((await bulk([a.id], { rating })).status, 200);
    assert.equal(rows([a.id])[0].rating, null);
  }
});

test('a rating given to several at once is dated as one given on its own, and Undo puts the day back with it', async () => {
  const [a, b] = await make(2, 'Dated');
  const day = (g) => t.db.prepare('SELECT rated_at FROM rating_dates WHERE game_id = ?').get(g.id)?.rated_at ?? null;
  await t.patch(`/games/${a.id}`, { rating: 6 });
  t.db.prepare('UPDATE rating_dates SET rated_at = ? WHERE game_id = ?').run(NOW - 9 * DAY, a.id);
  const from = Date.now();
  const rated = await bulk([a.id, b.id], { rating: 8 });
  assert.ok(day(a) >= from && day(b) >= from, 'both are dated now');
  assert.equal((await t.post(`/changes/${rated.data.change.id}/undo`)).status, 200);
  assert.deepEqual([day(a), day(b)], [NOW - 9 * DAY, null]);
  // cleared together: no day is left behind, and it comes back with the rating
  const cleared = await bulk([a.id], { rating: null });
  assert.equal(day(a), null);
  await t.post(`/changes/${cleared.data.change.id}/undo`);
  assert.deepEqual([rows([a.id])[0].rating, day(a)], [6, NOW - 9 * DAY]);
  // rated again since: the newer rating keeps its day, and is told once
  const again = await bulk([b.id], { rating: 5 });
  t.db.prepare('UPDATE rating_dates SET rated_at = rated_at - 5 WHERE game_id = ?').run(b.id);
  await t.patch(`/games/${b.id}`, { rating: 9 });
  const later = day(b);
  const undone = await t.post(`/changes/${again.data.change.id}/undo`);
  assert.deepEqual([rows([b.id])[0].rating, day(b), undone.data.kept], [9, later, 2], 'the rating and its time of change: its day is not counted beside them');
});

test('deleting or merging a game, undone: the day it was rated and its first forecast come back', async () => {
  const [a, b] = await make(2, 'Forecast');
  await t.patch(`/games/${a.id}`, { rating: 7 });
  t.db.prepare('INSERT INTO game_forecasts(game_id, value, usual, shown_at) VALUES (?, 8.1, 7, ?)').run(a.id, NOW - 3 * DAY);
  const kept = () => ['rating_dates', 'game_forecasts'].map((x) => t.db.prepare(`SELECT game_id FROM ${x} WHERE game_id IN (?, ?)`).all(a.id, b.id).map((r) => r.game_id));
  const gone = await t.del(`/games/${a.id}`);
  assert.deepEqual(kept(), [[], []]);
  await t.post(`/changes/${gone.data.change.id}/undo`);
  assert.deepEqual(kept(), [[a.id], [a.id]]);
  const merged = await t.post(`/games/${b.id}/merge`, { source_ids: [a.id] });
  assert.deepEqual(kept(), [[b.id], [b.id]]);
  await t.post(`/changes/${merged.data.change.id}/undo`);
  assert.deepEqual(kept(), [[a.id], [a.id]]);
});

test('Undo keeps a later rating and its date together, even on the same clock tick', async (ctx) => {
  const [a, b] = await make(2, 'Quick edits');
  const read = () => t.db.prepare('SELECT rating, rated_at, updated_at FROM games LEFT JOIN rating_dates ON games.id = rating_dates.game_id WHERE games.id = ?').get(a.id);
  const when = Date.now() + 100;
  ctx.mock.method(Date, 'now', () => when);
  const first = await bulk([a.id, b.id], { rating: 5 });
  await t.patch('/games/' + a.id, { rating: 9 });
  const latest = read();
  assert.equal(latest.rated_at, when);
  const undo = await t.post('/changes/' + first.data.change.id + '/undo');
  assert.equal(undo.status, 200);
  assert.deepEqual(read(), latest);
  assert.equal(rows([b.id])[0].rating, null);
  const redo = await t.post('/changes/' + undo.data.change.id + '/undo');
  assert.equal(redo.status, 200);
  assert.deepEqual(read(), latest);
  assert.equal(rows([b.id])[0].rating, 5);
});

test('returning to the same score on another day still counts as a newer rating', async (ctx) => {
  const [a] = await make(1, 'Rated again');
  let when = Date.now() - DAY;
  ctx.mock.method(Date, 'now', () => when);
  const first = await bulk([a.id], { rating: 5 });
  when += DAY;
  await t.patch('/games/' + a.id, { rating: null });
  await t.patch('/games/' + a.id, { rating: 5 });
  const undo = await t.post('/changes/' + first.data.change.id + '/undo');
  assert.equal(undo.status, 200);
  assert.equal(rows([a.id])[0].rating, 5);
  assert.equal(t.db.prepare('SELECT rated_at FROM rating_dates WHERE game_id = ?').get(a.id)?.rated_at, when);
});

for (const legacy of [false, true]) test('two ratings in one tick keep a later return to that score' + (legacy ? ' with an older journal' : ''), async (ctx) => {
  const [a, b] = await make(2, 'Quick rerating');
  let when = Date.now() - DAY;
  ctx.mock.method(Date, 'now', () => when);
  const ids = [a.id, b.id];
  const read = () => ids.map(id => Object.values(t.db.prepare('SELECT rating, rated_at FROM games LEFT JOIN rating_dates ON games.id = rating_dates.game_id WHERE games.id = ?').get(id)));
  await bulk(ids, { rating: 0 });
  const batch = await bulk(ids, { rating: 5 });
  const id = batch.data.change.id;
  // Previous versions left the date out when only the score changed.
  if (legacy) t.db.prepare("UPDATE changes SET data = json_remove(data, '$.rating_dates') WHERE id = ?").run(id);
  const original = when;
  when += DAY;
  await t.patch('/games/' + a.id, { rating: 9 });
  await t.patch('/games/' + a.id, { rating: 5 });
  const undo = await t.post('/changes/' + id + '/undo');
  assert.equal(undo.status, 200);
  assert.deepEqual(read(), [[5, when], [0, original]]);
  const redo = await t.post('/changes/' + undo.data.change.id + '/undo');
  assert.equal(redo.status, 200);
  assert.deepEqual(read(), [[5, when], [5, original]]);
});
