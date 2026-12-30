// How far into a game each achievement came: the hours on its copy by the end of the session it was unlocked in.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/library-harness.js';

let t; let game; let entry;
const HOUR = 3_600_000;
const T = new Date('2025-03-01T10:00').getTime();
const add = (kind, minutes, at, eid = entry) => Number(t.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, created_at) VALUES (?, 'sync', ?, ?, ?, ?, ?)")
  .run(eid, kind, minutes, kind === 'baseline' ? null : at - minutes * 60_000, at, at).lastInsertRowid);
const unlock = (name, at, eid = entry) => t.db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, 0, 0)').run(eid, name, name, at);
const into = async () => {
  const r = await t.get(`/games/${game}/achievements`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return Object.fromEntries(r.data.items.map((i) => [i.name, i.session && ('minutes_in' in i.session ? i.session.minutes_in : 'not said')]));
};
before(async () => {
  t = await startApp();
  game = (await t.createGame('Quest')).id;
  entry = t.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(game).id;
  add('baseline', 30, T - 100 * HOUR);
  add('estimate', 600, T - 50 * HOUR); unlock('Before', T - 51 * HOUR);
  add('play', 60, T); unlock('First', T - 0.5 * HOUR);
  add('play', 120, T + 30 * HOUR); unlock('Second', T + 29 * HOUR);
  unlock('Lone', T + 500 * HOUR);
});
after(() => t.close());

test('everything before it counts, dated or not; estimated history and an unlock outside any session say nothing', async () => {
  assert.deepEqual(await into(), { First: 690, Second: 810, Before: 'not said', Lone: null });
});

test('another copy of the game has hours of its own', async () => {
  const other = Number(t.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (NULL, ?, 'psn', 'q-psn', 'Quest', 45, 0)").run(game).lastInsertRowid);
  add('play', 45, T + 10 * HOUR, other); unlock('Again', T + 9.5 * HOUR, other);
  const said = await into();
  assert.deepEqual([said.Again, said.Second], [45, 810]);
});

test('play with no date added later may be older than a session: that one is not said, a later one is', async () => {
  add('play', 60, T + 60 * HOUR); unlock('Third', T + 59.5 * HOUR);
  add('baseline', 300, T + 60 * HOUR); // (came in with the third session, so it was before its end)
  assert.deepEqual([(await into()).First, (await into()).Second, (await into()).Third], [null, null, 1170]);
});
