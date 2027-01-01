import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers/library-harness.js';

async function library(t) {
  const h = await startApp();
  t.after(() => h.close());
  return h;
}

test('a hidden title cannot suppress a visible spelling correction or appear in it', async (t) => {
  const h = await library(t);
  const real = await h.createGame('Elden Ring');
  const other = await h.createGame('Elden Rign');
  await h.patch('/games/' + other.id, { hidden: true });
  const search = 'q=elden%20rign&close=true&sort=match';
  const visible = await h.list(search);
  assert.equal(visible.close, true);
  assert.deepEqual(visible.items.map(g => g.id), [real.id]);
  for (const scope of ['only', 'all']) {
    const hidden = await h.list(search + '&hidden=' + scope);
    assert.equal(hidden.close, undefined);
    assert.deepEqual(hidden.items.map(g => g.id), [other.id]);
  }
  assert.equal((await h.list('q=elden%20rign')).total, 0);
});

test('a correction comes from the chosen shelf even after 24 higher-ranked copies', async (t) => {
  const h = await library(t);
  for (let i = 0; i < 25; i++) await h.createGame('Elden Ring', { merge: false });
  const chosen = await h.createGame('Elden Ring', { merge: false });
  await h.patch('/games/' + chosen.id, { favorite: true });
  const query = 'favorite=true&q=elden%20rign&close=true&sort=match';
  const result = await h.list(query);
  assert.equal(result.total, 1);
  assert.equal(result.close, true);
  assert.equal(result.items[0].id, chosen.id);
  assert.equal((await h.list(query + '&offset=1')).items.length, 0);
  assert.equal((await h.list(query + '&played=true')).close, undefined);
});

test('the compact picker and Library use the same recent order, ignoring excluded activity', async (t) => {
  const h = await library(t);
  const old = await h.createGame('Old');
  const recent = await h.createGame('Recent');
  const time = Date.now() - 3600000;
  await h.logSession(old.id, 1, time);
  await h.logSession(recent.id, 2, time);
  h.db.prepare('UPDATE entries SET excluded = 1, last_played_at = ? WHERE game_id = ?').run(Date.now(), old.id);
  const expected = (await h.list('sort=recent')).items.map(({ id, title }) => ({ id, title }));
  assert.equal(expected[0].id, recent.id);
  assert.deepEqual((await h.get('/games/names')).data.items, expected);
  assert.deepEqual((await h.get('/games/names?limit=1')).data.items, expected.slice(0, 1));
});

test('a complete title typed without spaces beats more than one TV page of sequels', async (t) => {
  const h = await library(t);
  for (let i = 1; i <= 62; i++) await h.createGame('Golden Sun Stories ' + i);
  const original = await h.createGame('Golden Sun');
  const result = await h.list('sort=match&q=goldensun&limit=60');
  assert.equal(result.total, 63);
  assert.equal(result.items[0].id, original.id);
  assert.equal((await h.list('sort=playtime&q=goldensun&limit=60')).items.some(g => g.id === original.id), false);
});
