// What holds the library together: every link between tables can be followed both ways without reading a
// whole table, a long sync history can be unlinked, and two servers may open an old library at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { openDb, tx, migrate, MIGRATIONS, SCHEMA_VERSION } from '../src/db.js';

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-structure-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
/** A library as an earlier version left it: its first `version` steps. */
function older(file, version) {
  const db = new DatabaseSync(file);
  for (const step of MIGRATIONS.slice(0, version)) if (typeof step === 'function') step(db); else db.exec(step);
  db.exec(`PRAGMA user_version = ${version}`);
  return db;
}

test('every row that points at another is found by an index when the other goes', () => {
  const db = openDb(':memory:');
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
  const scans = [];
  for (const table of tables) {
    for (const link of db.prepare(`PRAGMA foreign_key_list(${table})`).all()) {
      const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT 1 FROM ${table} WHERE "${link.from}" = ?`).all(1).map((r) => r.detail).join('; ');
      if (!/^SEARCH/.test(plan)) scans.push(`${table}.${link.from} -> ${link.table}: ${plan}`);
    }
  }
  assert.deepEqual(scans, [], 'add an index: deleting the row pointed at reads the whole table each time');
  db.close();
});

test('an account goes with its syncs, and the readings of other accounts keep theirs', () => {
  const db = openDb(':memory:');
  tx(db, () => {
    db.exec("INSERT INTO accounts(id, platform, name, created_at) VALUES (1, 'steam', 'a', 0), (2, 'xbox', 'b', 0)");
    for (const id of [1, 2]) {
      db.prepare("INSERT INTO games(id, title, norm_title, created_at, updated_at) VALUES (?, ?, ?, 0, 0)").run(id, `Game ${id}`, `game ${id}`);
      db.prepare("INSERT INTO entries(id, account_id, game_id, platform, ext_id, title, first_seen_at) VALUES (?, ?, ?, 'x', 'x', 'x', 0)").run(id, id, id);
      db.prepare('INSERT INTO syncs(id, account_id, started_at) VALUES (?, ?, 0)').run(id, id);
      db.prepare('INSERT INTO snapshots(entry_id, sync_id, taken_at, playtime_min) VALUES (?, ?, 0, 60)').run(id, id);
    }
    // a reading of the copy that stays, taken by a sync of the account that goes (two accounts folded into one)
    db.exec('INSERT INTO snapshots(entry_id, sync_id, taken_at, playtime_min) VALUES (2, 1, 1, 90)');
  });
  db.exec('DELETE FROM accounts WHERE id = 1');
  assert.deepEqual(db.prepare('SELECT entry_id e, sync_id s, playtime_min m FROM snapshots ORDER BY id').all().map((r) => [r.e, r.s, r.m]), [[2, 2, 60], [2, null, 90]]);
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
  db.close();
});

test('a library of this schema from before the index gets it, at the same version', (t) => {
  const file = path.join(folder(t), 'vestigo.db');
  older(file, SCHEMA_VERSION).close();
  const db = openDb(file);
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'snapshots_sync'").get());
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  db.close();
});

test('a step another server is making is waited for, and not made again', async (t) => {
  const file = path.join(folder(t), 'vestigo.db');
  older(file, SCHEMA_VERSION - 1).close();
  // the other server is in the middle of the last step (left undone here, to tell whose it was)
  const flag = new Int32Array(new SharedArrayBuffer(4));
  const other = new Worker(`
    const { workerData: { file, flag, version } } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(file);
    db.exec('BEGIN IMMEDIATE');
    Atomics.store(flag, 0, 1); Atomics.notify(flag, 0);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    db.exec('PRAGMA user_version = ' + version + '; COMMIT');
    db.close();`, { eval: true, workerData: { file, flag, version: SCHEMA_VERSION } });
  const done = new Promise((resolve, reject) => { other.once('exit', resolve); other.once('error', reject); });
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  db.exec('PRAGMA busy_timeout = 5000');
  Atomics.wait(flag, 0, 0, 5000);
  const before = db.prepare("SELECT group_concat(sql) s FROM sqlite_master").get().s;
  migrate(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.equal(db.prepare("SELECT group_concat(sql) s FROM sqlite_master").get().s, before, 'the step was made a second time');
  await done;
});
