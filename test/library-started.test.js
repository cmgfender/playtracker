// Library sorted by when you started each game: the date you gave, else the first day of play. A day from
// before tracking is said as a guess, and no more exact than it is.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/library-harness.js';

let t; const id = {};
const list = async (q = '') => { const r = await t.get(`/games?sort=started${q}`); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data.items; };
const titles = async (q) => (await list(q)).map((g) => g.title);
const at = (day) => new Date(`${day}T15:00`).getTime();
before(async () => {
  t = await startApp();
  for (const title of ['Tracked', 'Older', 'Said', 'Remembered', 'Never']) id[title] = (await t.createGame(title)).id;
  await t.logSession(id.Tracked, 60, at('2025-02-10'));
  await t.logSession(id.Tracked, 60, at('2025-06-10'));
  await t.logSession(id.Older, 60, at('2024-11-05'));
  await t.logSession(id.Said, 60, at('2025-03-01'));
  t.db.prepare('UPDATE games SET started_on = ? WHERE id = ?').run('2019-07', id.Said);
  const r = await t.post(`/games/${id.Remembered}/playthroughs`, { platform: 'ps1', year: 1998, minutes: 3600 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
});
after(() => t.close());

test('the last one started first, and turned round; a game never played is last both ways', async () => {
  assert.deepEqual(await titles(), ['Tracked', 'Older', 'Said', 'Remembered', 'Never']);
  assert.deepEqual(await titles('&reverse=true'), ['Remembered', 'Said', 'Older', 'Tracked', 'Never']);
  assert.deepEqual(await titles('&limit=2&offset=1'), ['Older', 'Said'], 'pages go on where the last ended');
});

test('each says what it goes by: the first day, the date you gave, or a guess only as exact as it is', async () => {
  assert.deepEqual((await list()).map((g) => g.fact ?? null), [{ started_on: '2025-02-10' }, { started_on: '2024-11-05' }, { started_on: '2019-07' }, { started_on: '1998', guess: true }, null]);
});

test('it agrees with the start date on the game’s own page', async () => {
  for (const g of (await list()).filter((x) => x.fact)) {
    const { started } = (await t.game(g.id)).dates;
    assert.equal(started.on ?? started.clue.on, g.fact.started_on, g.title);
  }
});

test('a new first session moves it at once, and a copy left out of the totals says nothing', async () => {
  await t.logSession(id.Tracked, 30, at('2024-01-02'));
  assert.deepEqual((await titles()).slice(0, 3), ['Older', 'Tracked', 'Said']);
  t.db.prepare('UPDATE entries SET excluded = 1 WHERE game_id = ?').run(id.Older);
  assert.equal((await list()).find((g) => g.title === 'Older').fact, undefined);
  assert.deepEqual(await titles('&scope=source&platform=steam'), []);
});
