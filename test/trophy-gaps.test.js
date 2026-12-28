import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { exportChunks, importRows } from '../src/services/importer.js';
import { flushRollups } from '../src/services/rollup.js';
import { milestones } from '../src/services/milestones.js';
import { secretTrophies } from '../src/services/secret-trophies.js';

const at = (day, hour = 0) => new Date(2026, 2, day, hour).getTime();
const now = at(19);
function setup(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  for (let id = 1; id <= 6; id++) {
    const title = 'Game ' + id;
    db.prepare('INSERT INTO games(id,title,norm_title,created_at,updated_at) VALUES(?,?,?,1,1)').run(id, title, title);
    db.prepare("INSERT INTO entries(id,game_id,title,platform,ext_id,first_seen_at) VALUES(?,?,?,'steam',?,1)").run(id, id, title, String(id));
  }
  const exact = (id, day, minutes, hour = 10) => {
    const start = at(day, hour);
    db.prepare("INSERT INTO sessions(entry_id,kind,source,minutes,started_at,ended_at,confidence,created_at) VALUES(?,'play','manual',?,?,?,'exact',?)")
      .run(id, minutes, start, start + minutes * 60000, now);
  };
  const share = (id, from, to, minutes, basis = 'gap') => {
    db.prepare("INSERT INTO sessions(entry_id,kind,source,minutes,window_start,window_end,confidence,basis,created_at) VALUES(?,'play',?,?,?,?,'window',?,?)")
      .run(id, basis === 'gap' ? 'sync' : 'import', minutes, at(from), at(to), basis, now);
  };
  const reached = (kind) => {
    flushRollups(db);
    return milestones(db, { now, all: true, limit: 1000 }).reached.filter((x) => x.kind === kind).map((x) => [x.day, x.value]).reverse();
  };
  return { db, exact, share, reached };
}

for (const basis of ['gap', 'spread']) {
  test(`a ${basis} leaves the recorded five-hour days, ten-hour week and 25-hour month intact`, (t) => {
    const { exact, share, reached } = setup(t);
    for (let day = 9; day <= 13; day++) exact(1, day, 300);
    share(2, 9, 14, 1200, basis);
    assert.deepEqual(reached('week_hours'), [['2026-03-10', 10], ['2026-03-12', 20]]);
    assert.deepEqual(reached('month_hours'), [['2026-03-13', 25]]);
    assert.deepEqual(reached('big_day'), [['2026-03-09', 5]]);
  });
}

test('an excluded copy cannot take a recorded day out of the trophy case', (t) => {
  const { db, exact, share, reached } = setup(t);
  exact(1, 10, 480);
  share(2, 9, 11, 60);
  db.exec('UPDATE entries SET excluded = 1 WHERE id = 2');
  assert.deepEqual(reached('big_day'), [['2026-03-10', 8]]);
});

test('a shared window cannot supply a missing minute, even in the same game', (t) => {
  const { exact, share, reached } = setup(t);
  exact(1, 9, 299);
  exact(1, 10, 299);
  share(1, 9, 11, 120);
  assert.deepEqual(reached('big_day'), []);
  assert.deepEqual(reached('week_hours'), []);
  exact(1, 10, 2, 18);
  assert.deepEqual(reached('big_day'), [['2026-03-10', 5]]);
  assert.deepEqual(reached('week_hours'), [['2026-03-10', 10]]);
});

test('count confirmed games once on a mixed day, including one with both kinds of play', (t) => {
  const { exact, share, reached } = setup(t);
  for (const id of [1, 2, 3]) exact(id, 10, 20, id + 10);
  for (const id of [1, 4, 5]) share(id, 9, 11, 60);
  assert.deepEqual(reached('day_games'), [['2026-03-10', 3]]);
  assert.deepEqual(reached('month_games'), []);
  for (const id of [4, 5]) exact(id, 12, 20, id + 10);
  assert.deepEqual(reached('month_games'), [['2026-03-12', 5]]);
});

test('a game with ten recorded days stays a regular alongside multi-day imports', (t) => {
  const { exact, share, reached } = setup(t);
  for (let day = 4; day <= 13; day++) {
    for (let id = 1; id <= 5; id++) exact(id, day, 10, 8 + id);
  }
  share(6, 4, 14, 600, 'spread');
  assert.deepEqual(reached('regulars'), [['2026-03-13', 5]]);
});

test('a shared window alone cannot fill 50 different dates on the calendar', (t) => {
  const { share, reached } = setup(t);
  share(1, -40, 14, 600);
  assert.deepEqual(reached('dates'), []);
});

test('exporting and reimporting a gap cannot unlock a secret calendar trophy', (t) => {
  const { db, share } = setup(t);
  share(1, 13, 14, 60); // Friday the 13th
  db.exec('UPDATE entries SET playtime_min = 60 WHERE id = 1');
  flushRollups(db);
  assert.deepEqual(secretTrophies(db, now).found, []);
  const copy = openDb(':memory:');
  t.after(() => copy.close());
  const { games } = JSON.parse([...exportChunks(db)].join(''));
  importRows(copy, games, { ownExport: true, now });
  flushRollups(copy);
  assert.equal(copy.prepare("SELECT SUM(minutes) m FROM sessions WHERE basis = 'spread'").get().m, 60);
  assert.deepEqual(secretTrophies(copy, now).found.map((x) => x.id), []);
});

for (const age of ['recent', 'older']) {
  test(`refresh the morning trophy both ways when only start precision changes (${age} play)`, (t) => {
    const { db } = setup(t);
    const cutoff = db.prepare('SELECT since FROM temp.play_state').get().since;
    const day = new Date(cutoff + 'T07:00:00');
    day.setDate(day.getDate() + (age === 'recent' ? 10 : -10));
    const start = day.getTime();
    db.prepare("INSERT INTO sessions(entry_id,kind,source,minutes,started_at,ended_at,confidence,created_at) VALUES(1,'play','manual',30,?,?,'exact',?)")
      .run(start, start + 30 * 60000, start);
    flushRollups(db);
    const morning = () => milestones(db, { now: start + 3600000, all: true }).reached.some((x) => x.kind === 'mornings');
    assert.equal(morning(), true);
    db.exec("UPDATE sessions SET confidence = 'pinned'");
    assert.equal(morning(), false);
    db.exec("UPDATE sessions SET confidence = 'exact'");
    assert.equal(morning(), true);
  });
}

for (const [from, to, expected] of [
  ['2024-03-15', '2026-03-14', 0],
  ['2024-03-15', '2026-03-15', 2],
  ['2024-03-15', '2026-03-16', 2],
  ['2023-03-15', '2026-03-14', 2],
  ['2023-03-15', '2026-03-15', 3],
  ['2021-03-15', '2026-03-15', 5],
  ['2016-03-15', '2026-03-15', 10],
  ['2020-02-29', '2022-02-28', 0],
  ['2020-02-29', '2022-03-01', 2],
]) {
  test(`returning from ${from} to ${to} counts ${expected} years toward the comeback trophy`, (t) => {
    const { db, reached } = setup(t);
    for (const day of [from, to]) {
      const start = new Date(day + 'T12:00:00').getTime();
      db.prepare("INSERT INTO sessions(entry_id,kind,source,minutes,started_at,ended_at,confidence,created_at) VALUES(1,'play','manual',30,?,?,'exact',?)")
        .run(start, start + 1800000, start);
    }
    assert.deepEqual(reached('comeback'), expected ? [[to, expected]] : []);
  });
}

for (const platform of ['psn', 'xbox']) {
  test(`a return on Steam still counts when an uncertain ${platform} copy sorts on the same day`, (t) => {
    const { db, exact, share, reached } = setup(t);
    db.prepare('UPDATE entries SET game_id = 1, platform = ? WHERE id = 2').run(platform);
    exact(1, -2000, 30);
    share(2, 10, 11, 20);
    assert.deepEqual(reached('comeback'), [], 'a share alone is not proof of a return on that day');
    exact(1, 10, 30);
    assert.deepEqual(reached('comeback'), [['2026-03-10', 5]]);
    db.exec('UPDATE entries SET excluded = 1 WHERE id = 2');
    assert.deepEqual(reached('comeback'), [['2026-03-10', 5]]);
  });
}

test('evidence of more recent play rules out a long absence even if the date is uncertain', (t) => {
  const { exact, share, reached } = setup(t);
  exact(1, -2000, 30);
  share(1, -60, -50, 100);
  exact(1, 10, 30);
  assert.deepEqual(reached('comeback'), []);
});
