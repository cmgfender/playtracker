// "Played" in Insights' library (GET /stats/library) is the count every other page gives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };

test('a game known to be played only by an unlock or a date of yours counts, as it does in the library', async (t) => {
  const app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const get = async (path) => (await fetch(`http://127.0.0.1:${app.server.address().port}/api/v1${path}`)).json();
  const { db } = app.app;
  const game = (title, { started = null, hidden = 0 } = {}) => Number(db.prepare('INSERT INTO games(title, norm_title, started_on, hidden, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)').run(title, title.toLowerCase(), started, hidden).lastInsertRowid);
  const entry = (id, minutes = 0, excluded = 0) => Number(db.prepare("INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, excluded, first_seen_at) VALUES (?, 'steam', ?, 'x', ?, ?, 1)").run(id, `x${id}`, minutes, excluded).lastInsertRowid);
  const unlock = (e) => db.prepare("INSERT INTO achievements(entry_id, ach_id, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, 'a', 1, 1700000000000, 1, 1)").run(e);
  entry(game('Hours'), 60);
  unlock(entry(game('Unlock only')));
  entry(game('Date only', { started: '2024-05-01' }));
  entry(game('Never played'));
  unlock(entry(game('Left out'), 90, 1)); // a copy left out says nothing
  entry(game('Hidden', { hidden: 1 }), 30);

  const l = await get('/stats/library');
  assert.deepEqual([l.games, l.played, l.never_played], [5, 3, 2]);
  assert.equal(l.by_status.find((s) => s.status === 'unset').played, 3);
  assert.equal(l.by_platform[0].played, 2, 'what the copies on a platform say of themselves');
  assert.equal(l.first_played_unknown, 3, 'played, on no known day');
  const all = await get('/stats/library?hidden=true');
  assert.equal(all.played, (await get('/stats/trophy-case')).games);
});
