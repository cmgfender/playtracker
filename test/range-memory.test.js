import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { playRange, SMALL } from '../src/services/stats.js';

function fixture(t, count) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TEMP TABLE play_state(play, past, since);
    INSERT INTO play_state VALUES(1,1,'2020-01-01');
    CREATE TABLE play_days(day, game_id, minutes, estimated DEFAULT 0, excluded DEFAULT 0);
    WITH RECURSIVE ids(id) AS (VALUES(1) UNION ALL SELECT id+1 FROM ids WHERE id < ${count})
    INSERT INTO play_days(day,game_id,minutes) SELECT '2019-12-31',id,2 FROM ids;
    INSERT INTO play_days(day,game_id,minutes) VALUES('2020-01-01',0,4)`);
  let calls = 0;
  db.function('countRead', x => { calls++; return x; });
  const read = (opts = {}) => playRange(db, 'p', opts, from => 'SELECT game_id, countRead(minutes) m ' + from);
  return { db, read, calls: () => calls };
}

test('large historical ranges return every row without retaining the entire query', t => {
  const { read, calls } = fixture(t, 5000);
  for (let i = 0; i < 2; i++) {
    let total = 0;
    for (const row of read()) total += row.m;
    assert.equal(total, 10004);
  }
  assert.ok(calls() >= 10000, 'the old part of large ranges must also obey the row limit');
});

test('abandoning a range closes its cursor and cannot cache a partial answer', t => {
  const { db, read, calls } = fixture(t, 4);
  for (const row of read()) { assert.equal(row.m, 2); break; }
  assert.equal(calls(), 1);
  const full = [...read()];
  assert.equal(full.length, 5);
  const n = calls();
  assert.deepEqual([...read()], full);
  assert.equal(calls(), n, 'small complete answers still hit the cache');
  db.exec("UPDATE play_days SET minutes=9 WHERE game_id=0; UPDATE play_state SET play=2");
  assert.equal([...read()].find(row => row.game_id === 0).m, 9);
  assert.equal(calls() - n, SMALL ? 5 : 1);
  db.exec('UPDATE play_days SET minutes=7 WHERE game_id>0; UPDATE play_state SET play=3, past=2');
  assert.equal([...read()].reduce((total, row) => total + row.m, 0), 37);
});

test('nearby range filters reuse the newest summary and evict older rows within a shared budget', t => {
  const size = SMALL ? 400 : 4000;
  const { read, calls } = fixture(t, size);
  const range = day => [...read({ fromDay: '2019-12-0' + day })];
  for (let day = 1; day <= 6; day++) assert.equal(range(day).length, size + 1);
  const n = calls();
  assert.equal(range(6).length, size + 1);
  assert.equal(calls(), n, 'a recent range should not need another scan');
  assert.equal(range(1).length, size + 1);
  assert.ok(calls() >= n + size, 'the oldest summary should be evicted');
});
