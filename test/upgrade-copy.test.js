// An update that changes the library saves a copy first. Without that copy it does not go ahead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import { MIGRATIONS, SCHEMA_VERSION } from '../src/db.js';
import { backupBeforeUpgrade } from '../src/services/backup.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const OLD = SCHEMA_VERSION - 1;

/** A library as the version before left it, with one game in it. */
function older(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-upgrade-copy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'vestigo.db');
  const db = new DatabaseSync(file);
  for (const step of MIGRATIONS.slice(0, OLD)) if (typeof step === 'function') step(db); else db.exec(step);
  db.exec(`INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Celeste', 'celeste', 0, 0); PRAGMA user_version = ${OLD}`);
  db.close();
  return { dir, file, backups: path.join(dir, 'backups') };
}
const read = (file) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return [db.prepare('PRAGMA user_version').get().user_version, db.prepare('SELECT title FROM games').get().title]; } finally { db.close(); }
};
const start = (dbFile, more = {}) => createApp({ dbFile, password: '', scheduler: false, log: quiet, ...more });

test('the server does not start, and the library is as it was, when the copy can\'t be made', (t) => {
  const { file, backups } = older(t);
  fs.writeFileSync(backups, 'in the way'); // a folder that can't be made
  const before = fs.readFileSync(file);
  assert.throws(() => start(file), (err) => /did not start/.test(err.message) && /library is unchanged/.test(err.message)
    && err.message.includes(backups) && /can be written to/.test(err.message) && /VESTIGO_UPGRADE_WITHOUT_BACKUP=1/.test(err.message));
  assert.deepEqual(fs.readFileSync(file), before);

  // put right, the same start saves the copy and upgrades
  fs.unlinkSync(backups);
  start(file).close();
  assert.deepEqual(read(file), [SCHEMA_VERSION, 'Celeste']);
  const [copy] = fs.readdirSync(backups);
  assert.deepEqual(read(path.join(backups, copy)), [OLD, 'Celeste']);
});

test('a full disk says how much room the copy needs, and leaves nothing half made', (t) => {
  const { file, backups } = older(t);
  const { exec } = DatabaseSync.prototype;
  t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
    if (!/^VACUUM INTO/.test(sql)) return exec.call(this, sql);
    exec.call(this, sql); // the file is there, unfinished, when the disk fills up
    throw Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR' });
  });
  assert.throws(() => start(file), /the disk is full \([\d.]+ MB free, a copy needs about [\d.]+ MB\).*Free some space there and start again/);
  assert.deepEqual(read(file), [OLD, 'Celeste']);
  assert.deepEqual(fs.readdirSync(backups), []);
});

test('VESTIGO_UPGRADE_WITHOUT_BACKUP=1 upgrades without the copy, and says so in the log', (t) => {
  const { file, backups } = older(t);
  fs.writeFileSync(backups, 'in the way');
  const said = [];
  process.env.VESTIGO_UPGRADE_WITHOUT_BACKUP = '1';
  try { assert.equal(backupBeforeUpgrade(file, SCHEMA_VERSION, { ...quiet, warn: (m) => said.push(m) }), null); start(file).close(); }
  finally { delete process.env.VESTIGO_UPGRADE_WITHOUT_BACKUP; }
  assert.match(said[0], /Could not copy the database/);
  assert.deepEqual(read(file), [SCHEMA_VERSION, 'Celeste']);
});

test('the iPhone and Apple TV open the library all the same', (t) => {
  const { file, backups } = older(t);
  fs.writeFileSync(backups, 'in the way');
  start(file, { runtime: 'ios' }).close();
  assert.deepEqual(read(file), [SCHEMA_VERSION, 'Celeste']);
});

test('a library already up to date starts without a copy, whatever the backups folder is like', (t) => {
  const { file, backups } = older(t);
  start(file).close();
  fs.rmSync(backups, { recursive: true });
  fs.writeFileSync(backups, 'in the way');
  start(file).close();
  assert.deepEqual(read(file), [SCHEMA_VERSION, 'Celeste']);
});

test('an update that only dates old hours again saves a copy first, once, and the iPhone does not', (t) => {
  const { dir, file, backups } = older(t);
  start(file).close();
  fs.rmSync(backups, { recursive: true });
  const undo = (f) => { const db = new DatabaseSync(f); db.exec("DELETE FROM settings WHERE key IN ('old_times_fixed', 'memories_spread')"); db.close(); };
  undo(file); // as 1.2.51 leaves it: the same schema, and neither change made
  const phone = path.join(dir, 'phone.db');
  fs.copyFileSync(file, phone);

  start(file).close();
  const copies = fs.readdirSync(backups);
  assert.equal(copies.length, 1);
  assert.deepEqual(read(path.join(backups, copies[0])), [SCHEMA_VERSION, 'Celeste']);
  const kept = new DatabaseSync(path.join(backups, copies[0]), { readOnly: true });
  try { assert.equal(kept.prepare("SELECT COUNT(*) n FROM settings WHERE key IN ('old_times_fixed', 'memories_spread')").get().n, 0, 'from before the change'); } finally { kept.close(); }
  start(file).close();
  assert.equal(fs.readdirSync(backups).length, 1, 'not again on the next start');

  start(phone, { runtime: 'ios' }).close();
  assert.equal(fs.readdirSync(backups).length, 1);

  // a new library has nothing to keep
  const fresh = path.join(dir, 'new', 'vestigo.db');
  fs.mkdirSync(path.dirname(fresh));
  start(fresh).close(); undo(fresh); start(fresh).close();
  assert.ok(!fs.existsSync(path.join(dir, 'new', 'backups')));
});
