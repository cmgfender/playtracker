// Library's sorts and filters beyond the game's own row: length, release years, your rating, achievements,
// what you started and what you have not touched in a year, and every sort turned round.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/library-harness.js';

let t; const id = {};
const DAY = 86_400_000;
const titles = async (q) => { const r = await t.get(`/games?${q}`); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data.items.map((g) => g.title); };
const set = (title, fields) => { for (const [k, v] of Object.entries(fields)) t.db.prepare(`UPDATE games SET ${k} = ? WHERE id = ?`).run(v, id[title]); };
const play = (title, minutes, last, meta = null) => t.db.prepare('UPDATE entries SET playtime_min = ?, last_played_at = ?, meta = COALESCE(?, meta) WHERE game_id = ?').run(minutes, last, meta, id[title]);
const igdb = (title, { ttb = null, year = null, rating = null }) => t.db.prepare(`INSERT INTO game_meta(game_id, igdb_id, matched_by, ttb_main, release_date, rating, fetched_at) VALUES (?, ?, 'title', ?, ?, ?, 0)`)
  .run(id[title], 1000 + id[title], ttb, year && Date.UTC(year, 5, 1), rating);
const achieve = (title, unlocked, total, entry = null) => {
  const e = entry ?? t.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(id[title]).id;
  for (let i = 0; i < total; i++) t.db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)').run(e, `a${i}`, `A${i}`, i < unlocked ? 1 : 0, i < unlocked ? Date.now() - DAY : null);
};
before(async () => {
  t = await startApp();
  for (const title of ['Ant', 'Bee', 'Cat', 'Dog', 'Elk']) id[title] = (await t.createGame(title)).id;
  const now = Date.now();
  play('Ant', 600, now - 2 * DAY); play('Bee', 60, now - 500 * DAY); play('Cat', 3000, now - 800 * DAY); play('Dog', 30, now - 30 * DAY);
  igdb('Ant', { ttb: 299, year: 1998, rating: 91 }); igdb('Bee', { ttb: 300, year: 2015, rating: 60 }); igdb('Cat', { ttb: 3000, year: 2019 }); igdb('Elk', { ttb: 900, year: 2020, rating: 75 });
  set('Ant', { rating: 9 }); set('Bee', { rating: 7 }); set('Cat', { rating: 2, status: 'beaten', beaten_on: '2023-05' }); set('Dog', { status: 'dropped', completed_on: null });
  achieve('Ant', 10, 10); achieve('Bee', 8, 10); achieve('Cat', 1, 10);
});
after(() => t.close());

test('length: each game in one of four, its limits in the longer one, unknown in none', async () => {
  assert.deepEqual(await titles('length=short&sort=title'), ['Ant']);
  assert.deepEqual(await titles('length=medium&sort=title'), ['Bee']);
  assert.deepEqual(await titles('length=long,huge&sort=title'), ['Cat', 'Elk']);
  assert.deepEqual(await titles('sort=length'), ['Ant', 'Bee', 'Elk', 'Cat', 'Dog']);
  assert.deepEqual(await titles('sort=length&reverse=true'), ['Cat', 'Elk', 'Bee', 'Ant', 'Dog'], 'the unknown stays last');
  const r = await t.get('/games?sort=length');
  assert.deepEqual(r.data.items.map((g) => g.fact ?? null), [{ length: 299 }, { length: 300 }, { length: 900 }, { length: 3000 }, null]);
});

test('years, ratings and achievements', async () => {
  assert.deepEqual(await titles('released=1990s&sort=title'), ['Ant']);
  assert.deepEqual(await titles('released=2010s&sort=title'), ['Bee', 'Cat']);
  assert.deepEqual(await titles('released=1998,2020&sort=title'), ['Ant', 'Elk']);
  assert.deepEqual(await titles('rated=good&sort=title'), ['Ant']);
  assert.deepEqual(await titles('rated=fair,poor&sort=title'), ['Bee', 'Cat']);
  assert.deepEqual(await titles('rated=none&sort=title'), ['Dog', 'Elk']);
  assert.deepEqual(await titles('achievements=all'), ['Ant']);
  assert.deepEqual(await titles('achievements=nearly'), ['Bee']);
  assert.deepEqual(await titles('achievements=all,nearly&length=medium'), ['Bee'], 'several menus narrow together');
  assert.deepEqual(await titles('sort=achievements'), ['Ant', 'Bee', 'Cat', 'Dog', 'Elk']);
  assert.deepEqual((await titles('sort=achievements&reverse=true')).slice(0, 3), ['Cat', 'Bee', 'Ant']);
});

test('started and not finished; not played in a year', async () => {
  assert.deepEqual(await titles('unfinished=true&sort=title'), ['Ant', 'Bee'], 'neither beaten, dropped nor untouched');
  assert.deepEqual(await titles('idle=true&sort=title'), ['Bee', 'Cat']);
  assert.deepEqual(await titles('unfinished=true&idle=true'), ['Bee']);
});

test('every sort turned round, what it has nothing for last', async () => {
  assert.deepEqual(await titles('sort=recent&reverse=true'), ['Cat', 'Bee', 'Dog', 'Ant', 'Elk']);
  assert.deepEqual(await titles('sort=playtime&reverse=true'), ['Dog', 'Bee', 'Ant', 'Cat', 'Elk']);
  assert.deepEqual(await titles('sort=title&reverse=true'), ['Elk', 'Dog', 'Cat', 'Bee', 'Ant']);
  assert.deepEqual((await titles('sort=rating&reverse=true')).slice(0, 3), ['Cat', 'Bee', 'Ant']);
  assert.deepEqual(await titles('sort=released&reverse=true'), ['Ant', 'Bee', 'Cat', 'Elk', 'Dog']);
  assert.deepEqual(await titles('sort=igdb'), ['Ant', 'Elk', 'Bee', 'Cat', 'Dog']);
  assert.deepEqual((await titles('sort=igdb&reverse=true')).slice(0, 3), ['Bee', 'Elk', 'Ant']);
});

test('finished: the latest first, a month or a year alone in its place, and pages that go on where the last ended', async () => {
  set('Ant', { beaten_on: '2023-05-20', completed_on: '2024-01-01' }); set('Bee', { completed_on: '2022' });
  assert.deepEqual((await titles('sort=finished')).slice(0, 3), ['Ant', 'Cat', 'Bee'], 'beaten counts before 100%');
  assert.deepEqual((await titles('sort=finished&reverse=true')).slice(0, 3), ['Bee', 'Cat', 'Ant']);
  const r = await t.get('/games?sort=finished&limit=1&offset=1');
  assert.deepEqual([r.data.total, r.data.items[0].title, r.data.items[0].fact], [5, 'Cat', { finished_on: '2023-05' }]);
  const l = await t.get('/games?sort=length&limit=2&offset=2');
  assert.deepEqual([l.data.total, l.data.items.map((g) => g.title)], [5, ['Elk', 'Cat']]);
  set('Ant', { beaten_on: null, completed_on: null }); set('Bee', { completed_on: null });
});

test('the best copy speaks for a game, and a platform filter asks only its own copies', async () => {
  const other = t.db.prepare(`INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (NULL, ?, 'psn', 'cat-psn', 'Cat', 10, 0)`).run(id.Cat).lastInsertRowid;
  achieve('Cat', 5, 5, other);
  assert.deepEqual(await titles('achievements=all&sort=title'), ['Ant', 'Cat']);
  assert.deepEqual(await titles('achievements=all&scope=source&platform=psn'), ['Cat']);
  assert.deepEqual(await titles('achievements=all&scope=source&platform=manual'), ['Ant']);
  t.db.prepare('UPDATE entries SET excluded = 1 WHERE id = ?').run(other);
  assert.deepEqual(await titles('achievements=all'), ['Ant'], 'a copy left out of the totals says nothing');
});

test('what there is to choose from, hidden games left out', async () => {
  let r = await t.get('/games/filters');
  assert.deepEqual(r.data, { consoles: [], length: { short: 1, medium: 1, long: 1, huge: 1 }, released: [{ decade: '2020s', games: 1 }, { decade: '2010s', games: 2 }, { decade: '1990s', games: 1 }], achievements: true, igdb_rating: true });
  set('Ant', { hidden: 1 });
  r = await t.get('/games/filters');
  assert.deepEqual([r.data.length.short, r.data.released.length], [0, 2]);
  set('Ant', { hidden: 0 });
});

test('a remake’s length says nothing of the original you played', async () => {
  t.db.prepare(`UPDATE entries SET meta = json_set(meta, '$.release', json('{"title":"Elk","year":1987}')) WHERE game_id = ?`).run(id.Elk);
  assert.deepEqual(await titles('length=long'), []);
  assert.deepEqual((await titles('sort=length')).slice(0, 3), ['Ant', 'Bee', 'Cat']);
});

test('a console: the one typed or named, each one Xbox lists, never a guess', async () => {
  const add = (title, platform, meta, excluded = 0) => t.db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, excluded, meta) VALUES (NULL, ?, ?, ?, ?, 5, 0, ?, ?)').run(id[title], platform, `c-${title}-${platform}`, title, excluded, JSON.stringify(meta));
  add('Ant', 'xbox', { devices: ['Xbox360', 'XboxOne'] }); add('Bee', 'psn', { category: 'ps4_game' }); add('Cat', 'psn2', {}, 1); add('Dog', 'psn', {}); add('Elk', 'n64', {});
  assert.deepEqual(await titles('console=x360'), ['Ant']);
  assert.deepEqual(await titles('console=xone,ps4&sort=title'), ['Ant', 'Bee']);
  assert.deepEqual(await titles('console=ps5'), [], 'PlayStation said no format: no console is guessed');
  assert.deepEqual(await titles('console=n64'), ['Elk']);
  add('Cat', 'xbox', {});
  assert.deepEqual(await titles('console=xsx'), [], 'nor for an Xbox title without its devices');
  const r = await t.get('/games/filters');
  assert.deepEqual(r.data.consoles.map((c) => [c.console, c.name, c.games]).sort(), [['n64', 'Nintendo 64', 1], ['ps4', 'PlayStation 4', 1], ['x360', 'Xbox 360', 1], ['xone', 'Xbox One', 1]]);
});

test('what is refused', async () => {
  for (const q of ['length=tiny', 'rated=5', 'achievements=some', 'released=1995s', 'released=old', 'length=constructor', 'console=toaster', 'console=steam']) assert.equal((await t.get(`/games?${q}`)).status, 400, q);
});
