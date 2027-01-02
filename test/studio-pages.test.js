// Studio pages (services/studios.js, data/studios.js): a studio told the way a series is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, addGame, local, logSession } from './suite/helpers/sessions-stats-harness.js';
import { studioProblems } from '../scripts/check-studios.js';

async function app(t) { const h = await startApp(); t.after(() => h.close()); return h; }
const credit = (h, id, name) => h.db.prepare("INSERT INTO game_tags(game_id,kind,name) VALUES(?,'developer',?)").run(id, name);
const studio = async (h, id) => (await h.get(`/legends/developer/${encodeURIComponent(id)}`)).studio_detail;
const made = (f, title) => f.items.find((it) => it.curated && it.title === title);

test('the list of well-known studios is sound', () => assert.deepEqual(studioProblems(), []));

test('the check notices what would put a game on the wrong page', () => {
  const ok = { name: 'A', home: null, since: 2000, look: ['#101010', '#202020'], about: 'Makes games.', lines: [['All', 'Its games', [[2001, 'One'], [2003, 'Two']]]] };
  const series = [{ entries: [[2002, 'Two']] }];
  assert.deepEqual(studioProblems([ok], []), []);
  assert.match(studioProblems([ok], series).join(), /Two \(2003\) is Two \(2002\) in the series files/);
  assert.match(studioProblems([ok, { ...ok, name: 'B', credits: ['a'] }], []).join(), /"a" is A too/);
  assert.match(studioProblems([{ ...ok, lines: [['All', 'n', [[2003, 'Two'], [2001, 'One']]]] }], []).join(), /listed after/);
});

test('a well-known studio is found with no credit, under any of its names, and keeps what you miss', async (t) => {
  const h = await app(t);
  const sekiro = await addGame(h, 'Sekiro: Shadows Die Twice');
  await logSession(h, sekiro, local(2024, 3, 1, 10), 600);
  const { items, others } = await h.get('/legends/developers');
  const from = items.find((s) => s.name === 'FromSoftware');
  assert.equal(from.minutes, 600);
  assert.ok(from.aliases.includes('From Software'), 'with its other names, as the ones you have nothing of');
  assert.equal(from.mainline.played, 1);
  assert.equal(from.steps.length, from.mainline.total);
  assert.equal([...from.steps].filter((c) => c !== '-').length, 1);
  assert.ok(!others.some((s) => s.name === 'FromSoftware'));
  const page = await h.get(`/legends/developer/${encodeURIComponent('d-from software')}`);
  assert.equal(page.id, 'd-fromsoftware');
  const f = page.studio_detail;
  assert.equal(made(f, 'Sekiro: Shadows Die Twice').game.id, sekiro);
  assert.equal(made(f, 'Dark Souls').state, 'missing');
  assert.equal(f.map.rows.reduce((n, r) => n + r.cells.length, 0), f.mainline.total);
  assert.ok(f.map.rows.every((r) => r.cells.every((c) => f.items.some((it) => it.key === c.key))));
});

test('a game of the same name by someone else is not the studio\'s', async (t) => {
  const h = await app(t);
  const other = await addGame(h, 'Returnal');
  credit(h, other, 'Someone else');
  assert.equal(made(await studio(h, 'd-housemarque'), 'Returnal').state, 'missing');
  const real = await addGame(h, 'Resogun');
  credit(h, real, 'Housemarque');
  const f = await studio(h, 'd-housemarque');
  assert.equal(made(f, 'Resogun').state, 'owned');
  assert.equal(made(f, 'Returnal').state, 'missing');
});

test('two games of one name by one studio: the year says which is yours', async (t) => {
  const h = await app(t);
  const id = await addGame(h, 'Marathon');
  credit(h, id, 'Bungie');
  const came = (year) => h.db.prepare("INSERT OR REPLACE INTO game_meta(game_id,igdb_id,name,release_date,matched_by,fetched_at) VALUES(?,1,'Marathon',?,'title',1)").run(id, Date.UTC(year, 5, 1));
  const state = async () => { const f = await studio(h, 'd-bungie'); return [made(f, 'Marathon (1994)').state, made(f, 'Marathon (2026)').state]; };
  assert.deepEqual(await state(), ['missing', 'owned'], 'no year: the newest');
  came(1994); await logSession(h, id, local(2024, 3, 1, 10), 30);
  assert.deepEqual(await state(), ['played', 'missing']);
  came(2026); await logSession(h, id, local(2024, 3, 2, 10), 30);
  assert.deepEqual(await state(), ['missing', 'played']);
});

test('a remaster counts as the game the studio made', async (t) => {
  const h = await app(t);
  const id = await addGame(h, 'The Last of Us Remastered');
  await logSession(h, id, local(2024, 3, 1, 10), 120);
  const f = await studio(h, 'd-naughty dog');
  const it = made(f, 'The Last of Us');
  assert.equal(it.state, 'played');
  assert.equal(it.via.title, 'The Last of Us Remastered');
  assert.equal(f.mainline.played, 1);
});

test('a well-known studio you have nothing of has a page, an unknown one does not', async (t) => {
  const h = await app(t);
  const page = await h.get('/legends/developer/d-playdead');
  assert.equal(page.totals.games, 0);
  assert.equal(page.studio_detail.mainline.owned, 0);
  assert.equal(page.studio_detail.items.length, 2);
  await assert.rejects(async () => { const r = await h.get('/legends/developer/d-nobody'); if (r.error) throw new Error(r.error); });
});

test('a studio with no list is told by the series of yours behind it, and who it worked with', async (t) => {
  const h = await app(t);
  const ids = [];
  for (const title of ['Resident Evil 4', 'Resident Evil 5', 'Zack & Wiki: Quest for Barbaros\' Treasure']) { const id = await addGame(h, title); ids.push(id); credit(h, id, 'Small Studio'); await logSession(h, id, local(2023, 1, ids.length, 10), 60); }
  credit(h, ids[0], 'Helper');
  const f = await studio(h, 'd-small studio');
  assert.equal(f.mainline, null);
  assert.equal(f.map.title, 'The series behind it');
  assert.deepEqual(f.map.rows.map((r) => [r.name, r.total]), [['Resident Evil', 2], ['On their own', 1]]);
  assert.equal(f.map.rows[0].series, 'resident-evil');
  assert.deepEqual(f.alongside, [{ id: 'd-helper', name: 'Helper', games: 1 }]);
  assert.equal(new Set(f.items.map((it) => it.game.id)).size, 3);
});

test('what to play next does not offer a game and its new edition both', async (t) => {
  const h = await app(t);
  await logSession(h, await addGame(h, 'Elden Ring'), local(2026, 12, 1, 10), 60);
  await addGame(h, 'Dark Souls II');
  await addGame(h, 'Dark Souls II: Scholar of the First Sin');
  const titles = (await studio(h, 'd-fromsoftware')).picks.map((p) => p.title);
  assert.equal(titles.filter((x) => x.startsWith('Dark Souls II')).length, 1, titles.join(', '));
});
