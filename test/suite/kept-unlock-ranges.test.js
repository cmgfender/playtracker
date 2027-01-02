// What a range's unlocks come to is kept until an unlock or a copy changes (services/achievements.js unlocksIn,
// rarestIn): play leaves it, and everything that could change it is still seen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../src/server.js';
import { achievementStats } from '../../src/services/achievements.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const DAY = 86_400_000;
const NOW = new Date(2026, 5, 15, 12).getTime();

function library(t) {
  const { app, close } = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  t.after(close);
  const { db } = app;
  db.exec(`INSERT INTO accounts(id, platform, name, enabled, created_at) VALUES (1, 'steam', 'One', 0, 1);
    INSERT INTO games(id, title, norm_title, created_at, updated_at) VALUES (1, 'A', 'a', 1, 1), (2, 'B', 'b', 1, 1);
    INSERT INTO entries(id, account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (1, 1, 1, 'steam', '10', 'A', 600, 1), (2, 1, 2, 'steam', '20', 'B', 600, 1);
    INSERT INTO achievements(id, entry_id, ach_id, name, unlocked, unlocked_at, rarity, first_seen_at, updated_at) VALUES
      (1, 1, 'x', 'X', 1, ${NOW - 5 * DAY}, 3, 1, 1), (2, 1, 'y', 'Y', 0, NULL, 50, 1, 1), (3, 2, 'x', 'Z', 1, ${NOW - 3 * DAY}, 7, 1, 1), (4, 2, 'u', 'U', 1, NULL, 9, 1, 1);`);
  const ask = (o = {}) => { const a = achievementStats(db, { range: 'all', now: NOW, ...o }); return { unlocked: a.unlocked, undated: a.undated, chart: a.series.reduce((n, x) => n + x.unlocked, 0), rarest: a.rarest.map((x) => x.name) }; };
  return { db, ask };
}

test('play leaves what the unlocks come to, and an unlock, a name and a copy change it', (t) => {
  const { db, ask } = library(t);
  assert.deepEqual(ask(), { unlocked: 3, undated: 1, chart: 2, rarest: ['X', 'Z'] });
  const reads = []; const prepare = db.prepare;
  db.prepare = function (sql) { if (/FROM achievements a (?:NOT INDEXED )?JOIN entries e/.test(sql)) reads.push(sql); return prepare.call(this, sql); };
  db.exec(`INSERT INTO sessions(entry_id, minutes, started_at, ended_at, kind, source, created_at) VALUES (1, 60, ${NOW - 7_200_000}, ${NOW - 3_600_000}, 'play', 'sync', 1)`);
  ask();
  assert.deepEqual(reads, [], 'a session reads no unlock again');
  db.prepare = prepare;
  db.exec("UPDATE achievements SET name = 'Xx' WHERE id = 1");
  assert.deepEqual(ask().rarest, ['Xx', 'Z']);
  db.exec(`UPDATE achievements SET unlocked = 1, unlocked_at = ${NOW - DAY} WHERE id = 2`);
  assert.deepEqual(ask(), { unlocked: 4, undated: 1, chart: 3, rarest: ['Xx', 'Z', 'Y'] });
  db.exec('UPDATE achievements SET rarity = 1 WHERE id = 3');
  assert.deepEqual(ask().rarest, ['Z', 'Xx', 'Y']);
  db.exec('UPDATE entries SET excluded = 1 WHERE id = 1');
  assert.deepEqual(ask(), { unlocked: 2, undated: 1, chart: 1, rarest: ['Z'] });
});

test('hiding one game and showing another: the rarest leave out the one hidden now', (t) => {
  const { db, ask } = library(t);
  db.exec('UPDATE games SET hidden = 1 WHERE id = 1');
  assert.deepEqual(ask({ named: true }).rarest, ['Z']);
  db.exec('UPDATE games SET hidden = 1 - hidden');
  assert.deepEqual(ask({ named: true }).rarest, ['X']);
  assert.deepEqual(ask().rarest, ['X', 'Z']);
});

test('an unlock dated ahead of the clock counts once its time has come', (t) => {
  const { db, ask } = library(t);
  db.exec(`UPDATE achievements SET unlocked = 1, unlocked_at = ${NOW + 3_600_000} WHERE id = 2`);
  for (const range of ['all', '30d', 'year:2026']) {
    const before = ask({ range });
    db.exec("UPDATE games SET created_at = created_at + 1 WHERE id = 1"); // (the whole answer is made again, as after any sync)
    const after = ask({ range, now: NOW + 7_200_000 });
    assert.equal(after.unlocked, before.unlocked + 1, range);
    assert.ok(after.rarest.includes('Y') && !before.rarest.includes('Y'), range);
  }
});
