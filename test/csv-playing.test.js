// A game you left on Playing keeps it through Vestigo's own CSV, as through its JSON.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const DAY = 86_400_000;

async function start(t) {
  const app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
  const send = (path, body, type = 'application/json', method = 'POST') => fetch(base + path, { method, headers: { 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { send, text: async (path) => (await fetch(base + path)).text(), games: async () => (await (await fetch(`${base}/games`)).json()).items.map((g) => [g.title, g.status]) };
}

test('Playing survives an export and import, however long ago the game was last played', async (t) => {
  const from = await start(t);
  const made = await (await from.send('/games', { title: 'Alpha' })).json();
  const id = made.id ?? made.game.id;
  await from.send('/sessions', { game_id: id, started_at: Date.now() - 200 * DAY, minutes: 60 });
  await from.send(`/games/${id}`, { status: 'playing' }, 'application/json', 'PATCH');
  assert.deepEqual(await from.games(), [['Alpha', 'playing']]);
  for (const [format, type] of [['json', 'application/json'], ['csv', 'text/csv']]) {
    const to = await start(t);
    assert.equal((await to.send('/import', await from.text(`/export?format=${format}`), type)).status, 200);
    assert.deepEqual(await to.games(), [['Alpha', 'playing']], format);
  }
  // another app's file is still not believed about a game nobody has touched for so long
  const other = await start(t);
  await other.send('/import', `title,status,last_played,playtime_minutes\nBeta,playing,${new Date(Date.now() - 200 * DAY).toISOString()},60\n`, 'text/csv');
  assert.deepEqual(await other.games(), [['Beta', 'unset']]);
});
