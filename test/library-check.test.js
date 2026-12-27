// Settings › Export & backups › Check for damage: the library file is read through each time it is opened,
// or, on Weekly, once a week and whenever it is not exactly as Vestigo left it (src/services/filecheck.js).
import { test, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import * as V from '../src/embedded.js';
import { openDb } from '../src/db.js';

const DAY = 86_400_000;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-check-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

let checks = 0;
const { prepare } = DatabaseSync.prototype;
const realNow = Date.now;
beforeEach(() => { DatabaseSync.prototype.prepare = function counted(sql) { if (sql === 'PRAGMA quick_check(1)') checks++; return prepare.call(this, sql); }; });
afterEach(() => { DatabaseSync.prototype.prepare = prepare; Date.now = realNow; });

let n = 0;
const fresh = () => path.join(tmp, `${++n}.db`);
/** Opens the library, runs `fn`, closes it: how many times it was checked. */
function open(file, fn = () => {}) {
  checks = 0;
  const app = createApp({ dbFile: file, password: '', log: quiet, scheduler: false });
  try { fn(app.app); } finally { app.close(); }
  return checks;
}
const weekly = (app) => app.settings.set({ library_check: 'weekly' });
const note = (file) => `${file}.checked`;

test('every opening checks the file, unless Weekly was chosen', () => {
  const file = fresh();
  assert.equal(open(file, (a) => assert.equal(a.settings.get('library_check'), 'always')), 1);
  assert.equal(open(file), 1);
  assert.equal(fs.existsSync(note(file)), false);
});

test('Weekly: checked again after a week, and counted from the check, not from the last opening', () => {
  const file = fresh();
  open(file, weekly);
  assert.equal(open(file), 0);
  for (const d of [3, 6]) { Date.now = () => realNow() + d * DAY; assert.equal(open(file), 0, `day ${d}`); }
  Date.now = () => realNow() + 7.1 * DAY;
  assert.equal(open(file), 1);
  assert.equal(open(file), 0);
  // a clock set back does not put the next check off
  Date.now = realNow;
  assert.equal(open(file), 1);
});

test('Weekly: checked after a crash, a change from outside, an update, and with a note that can\'t be read', () => {
  const file = fresh();
  open(file, weekly);
  // stopped in the middle: what was written since is not what the note says
  const crashed = openDb(file);
  crashed.exec("INSERT INTO settings(key, value) VALUES ('x', '1')");
  fs.copyFileSync(file, `${file}.kept`); fs.copyFileSync(`${file}-wal`, `${file}.kept-wal`);
  crashed.close();
  fs.renameSync(`${file}.kept`, file); fs.renameSync(`${file}.kept-wal`, `${file}-wal`);
  assert.equal(open(file), 1, 'after a crash');
  assert.equal(open(file), 0);
  // the same size, written by something else
  fs.utimesSync(file, new Date(), new Date(realNow() - 5000));
  assert.equal(open(file), 1, 'another file in its place');
  assert.equal(open(file), 0);
  const was = JSON.parse(fs.readFileSync(note(file), 'utf8'));
  fs.writeFileSync(note(file), JSON.stringify({ ...was, version: 'older' }));
  assert.equal(open(file), 1, 'after an update');
  fs.writeFileSync(note(file), '{"at":');
  assert.equal(open(file), 1, 'a broken note');
  fs.rmSync(note(file));
  assert.equal(open(file), 1, 'no note');
});

test('back to every time: the next opening checks', () => {
  const file = fresh();
  open(file, weekly);
  assert.equal(open(file, (a) => a.settings.set({ library_check: 'always' })), 0);
  assert.equal(fs.existsSync(note(file)), false);
  assert.equal(open(file), 1);
});

test('a damaged library is still refused, and nothing says it was checked', () => {
  const file = fresh();
  open(file, (a) => { weekly(a); for (let i = 0; i < 400; i++) a.db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 1, 1)').run(`Game ${i} ${'x'.repeat(80)}`, `game ${i}`); });
  const bytes = fs.readFileSync(file);
  bytes.fill(0xa5, 4096 * 6, bytes.length - 4096);
  fs.writeFileSync(file, bytes);
  assert.throws(() => open(file));
  assert.throws(() => open(file));
});

test('the iPhone app put away and ended by iOS: opened again without a check', async () => {
  const file = fresh(); const alive = path.join(tmp, 'alive.db');
  const settings = JSON.stringify({ library_check: 'weekly' });
  V.start({ dbFile: file, scheduler: false, platforms: [] });
  V.setForeground(true);
  const r = await V.handle({ method: 'PUT', url: '/api/v1/settings', headers: { 'content-type': 'application/json' }, body: Buffer.from(settings).toString('base64') });
  assert.equal(r.status, 200);
  assert.equal(fs.existsSync(note(file)), false, 'on the screen nothing is noted');
  V.setForeground(false);
  assert.ok(fs.existsSync(note(file)));
  // (iOS ends it here: the files stay as they are, log and all)
  const left = JSON.parse(fs.readFileSync(note(file), 'utf8'));
  for (const end of ['', '-wal']) { const s = fs.statSync(file + end); fs.copyFileSync(file + end, alive + end); fs.utimesSync(alive + end, s.atimeMs / 1000, s.mtimeMs / 1000); }
  V.stop();
  const looks = ['', '-wal'].map((end) => { const s = fs.statSync(alive + end); return `${s.size}:${s.mtimeMs}`; }).join('|');
  fs.writeFileSync(note(alive), JSON.stringify({ ...left, left: looks }));
  checks = 0;
  V.start({ dbFile: alive, scheduler: false, platforms: [] });
  try { assert.equal(checks, 0); } finally { V.stop(); }
});

test('only the two choices are taken', async () => {
  const { validateSettings } = await import('../src/services/settings.js');
  assert.deepEqual(validateSettings({ library_check: 'weekly' }).errors, []);
  assert.equal(validateSettings({ library_check: 'never' }).errors.length, 1);
});
