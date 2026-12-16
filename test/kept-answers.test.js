// Answers kept between launches (src/services/answers.js): a new app on the same library finds the
// slow answers ready and identical; any write they may read (here, through this app, another
// connection, or a different copy of the file) makes them be worked out again; bookkeeping writes
// do not; only plain JSON is kept; a build, a day or a time zone of its own never reads another's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import { keptMemo, memo } from '../src/services/stats.js';
import { Answers, plainJson, trackLibraryState, libraryState } from '../src/services/answers.js';

const MIN = 60_000;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

function library(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-kept-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbFile = path.join(dir, 'vestigo.db');
  const answersFile = path.join(dir, 'answers.db');
  const { app, close } = createApp({ dbFile, password: '', scheduler: false, log: quiet });
  const { db } = app;
  const acc = Number(db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('steam', 'Me', 0, 0)").run().lastInsertRowid);
  const games = [];
  for (const [i, title] of ['Hades', 'Celeste', 'Outer Wilds'].entries()) {
    const g = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)').run(title, title.toLowerCase()).lastInsertRowid);
    const e = Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, ?, 'steam', ?, ?, 0, 0)").run(acc, g, String(i), title).lastInsertRowid);
    games.push({ g, e });
    for (let d = 1; d <= 40; d += 3 + i) {
      const end = Date.now() - d * 86_400_000;
      db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, created_at) VALUES (?, 'manual', 'play', ?, ?, ?, ?)").run(e, 30 + d, end - (30 + d) * MIN, end, end);
      db.prepare('UPDATE entries SET playtime_min = playtime_min + ? WHERE id = ?').run(30 + d, e);
    }
  }
  app.rebuildRollups();
  close();
  return { dir, dbFile, answersFile, games };
}

const PATHS = ['/showcase', '/stats/milestones', '/legends', '/stats/trophy-case', '/stats/findings', '/stats/records', '/stats/timeline', '/stats/facts'];
async function answers(lib, { answersFile = lib.answersFile, before } = {}) {
  const { app, close, handler } = createApp({ dbFile: lib.dbFile, password: '', scheduler: false, log: quiet, answersFile });
  try {
    before?.(app);
    const out = {};
    for (const p of PATHS) {
      out[p] = await new Promise((resolve) => {
        const chunks = [];
        const res = { statusCode: 200, headersSent: false, writableEnded: false, setHeader() {}, getHeader() {}, removeHeader() {}, on() { return res; }, once() { return res; }, off() { return res; }, emit() { return true; },
          writeHead(s) { res.statusCode = s; return res; }, write(c) { chunks.push(Buffer.from(c)); return true; }, end(c) { if (c) chunks.push(Buffer.from(c)); resolve(`${res.statusCode} ${Buffer.concat(chunks)}`.replace(/"generated_at":\d+/g, '').replace(/"to":1[78]\d{11}/g, '"to":0')); return res; }, destroy() {} };
        handler({ method: 'GET', url: `/api/v1${p}`, headers: {}, socket: { remoteAddress: '127.0.0.1' }, async *[Symbol.asyncIterator]() {} }, res);
      });
    }
    return { out, kept: keptRows(answersFile) };
  } finally { close(); }
}
function keptRows(file) {
  if (!file || !fs.existsSync(file)) return 0;
  const d = new DatabaseSync(file);
  try { return d.prepare('SELECT COUNT(*) n FROM answers').get().n; } finally { d.close(); }
}
const state = (lib) => { const d = new DatabaseSync(lib.dbFile); try { return d.prepare('SELECT token FROM answer_state').get().token; } finally { d.close(); } };

test('a new app finds the slow answers kept, identical to working them out', async (t) => {
  const lib = library(t);
  const ref = await answers(lib, { answersFile: null });
  const first = await answers(lib);
  assert.ok(first.kept >= 5, `answers were kept (${first.kept})`);
  const second = await answers(lib);
  assert.deepEqual(first.out, ref.out);
  assert.deepEqual(second.out, ref.out);
});

test('a kept answer is used instead of working it out again, until the library changes', (t) => {
  const lib = library(t);
  let runs = 0;
  const ask = () => {
    const { app, close } = createApp({ dbFile: lib.dbFile, password: '', scheduler: false, log: quiet, answersFile: lib.answersFile });
    try { return keptMemo(app.db, 'probe', () => { runs++; return { n: app.db.prepare('SELECT COUNT(*) n FROM sessions').get().n }; }); } finally { close(); }
  };
  const a = ask();
  const b = ask();
  assert.equal(runs, 1, 'the second app used the kept answer');
  assert.deepEqual(a, b);
  // another program writes to the library (triggers live in the file)
  const other = new DatabaseSync(lib.dbFile);
  other.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, created_at) VALUES (?, 'manual', 'play', 5, 1, 2, 3)").run(lib.games[0].e);
  other.close();
  const c = ask();
  assert.equal(runs, 2, 'worked out again after another program wrote');
  assert.equal(c.n, a.n + 1);
  // a plain memo is never kept
  const { app, close } = createApp({ dbFile: lib.dbFile, password: '', scheduler: false, log: quiet, answersFile: lib.answersFile });
  memo(app.db, 'not-kept', () => ({ x: 1 }));
  close();
  const d = new DatabaseSync(lib.answersFile);
  assert.equal(d.prepare("SELECT COUNT(*) n FROM answers WHERE key LIKE '%|not-kept'").get().n, 0);
  d.close();
});

test('every kind of change the answers read gives the library a new state; bookkeeping does not', (t) => {
  const lib = library(t);
  const { app, close } = createApp({ dbFile: lib.dbFile, password: '', scheduler: false, log: quiet, answersFile: lib.answersFile });
  const { db } = app;
  const s = () => libraryState(db);
  try {
    const changes = [
      () => db.prepare("UPDATE games SET status = 'beaten' WHERE id = ?").run(lib.games[0].g),
      () => db.prepare('UPDATE entries SET playtime_min = playtime_min + 1 WHERE id = ?').run(lib.games[1].e),
      () => db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('week_starts_on', '0')").run(),
      () => db.prepare('DELETE FROM sessions WHERE id = (SELECT MIN(id) FROM sessions)').run(),
      () => db.prepare('UPDATE entries SET excluded = 1, last_synced_at = 5 WHERE id = ?').run(lib.games[2].e), // a real change, with bookkeeping
      () => app.rebuildRollups(),
    ];
    for (const [i, change] of changes.entries()) {
      const before = s();
      change();
      assert.notEqual(s(), before, `change ${i} gave a new state`);
    }
    const before = s();
    db.prepare('UPDATE entries SET last_synced_at = ?').run(Date.now());
    db.prepare('UPDATE accounts SET last_sync_at = ?, next_sync_at = ?, last_status = ?, last_error = NULL').run(Date.now(), Date.now() + 1, 'ok');
    db.prepare("INSERT INTO syncs(account_id, trigger, started_at, initial) VALUES (1, 'manual', 1, 0)").run();
    db.prepare("INSERT INTO logs(time, level, source, message) VALUES (1, 'info', 'x', 'y')").run();
    assert.equal(s(), before, 'bookkeeping keeps the state');
    const p = Number(db.prepare("INSERT INTO presence(account_id, ext_id, started_at, last_seen_at) VALUES (1, 'x', 1, 1)").run().lastInsertRowid);
    const afterPresence = s();
    assert.notEqual(afterPresence, before, 'a new presence row is a change');
    db.prepare('UPDATE presence SET last_seen_at = 9 WHERE id = ?').run(p);
    assert.equal(s(), afterPresence, 'a presence heartbeat is bookkeeping');

  } finally { close(); }
});

test('two copies of one library that each changed never share kept answers', async (t) => {
  const lib = library(t);
  await answers(lib);
  const copy = path.join(lib.dir, 'copy.db');
  fs.copyFileSync(lib.dbFile, copy);
  // the same change count on both, different changes
  const a = new DatabaseSync(lib.dbFile); a.prepare('UPDATE entries SET playtime_min = 1 WHERE id = ?').run(lib.games[0].e); a.close();
  const b = new DatabaseSync(copy); b.prepare('UPDATE entries SET playtime_min = 2 WHERE id = ?').run(lib.games[0].e); b.close();
  assert.notEqual(state(lib), state({ dbFile: copy }));
});

test('triggers follow the schema: a new table or column is tracked, and changing them is a new state', (t) => {
  const lib = library(t);
  const d = new DatabaseSync(lib.dbFile);
  trackLibraryState(d);
  const t0 = d.prepare('SELECT token FROM answer_state').get().token;
  assert.equal(trackLibraryState(d), true);
  assert.equal(d.prepare('SELECT token FROM answer_state').get().token, t0, 'nothing to change: same state');
  d.exec('CREATE TABLE later_feature(id INTEGER PRIMARY KEY, v TEXT)');
  trackLibraryState(d);
  const t1 = d.prepare('SELECT token FROM answer_state').get().token;
  assert.notEqual(t1, t0, 'new triggers: a new state');
  d.prepare("INSERT INTO later_feature(v) VALUES ('x')").run();
  assert.notEqual(d.prepare('SELECT token FROM answer_state').get().token, t1, 'the new table is tracked');
  d.exec('ALTER TABLE entries ADD COLUMN later_col INTEGER');
  trackLibraryState(d);
  const t2 = d.prepare('SELECT token FROM answer_state').get().token;
  d.prepare('UPDATE entries SET later_col = 1').run();
  assert.notEqual(d.prepare('SELECT token FROM answer_state').get().token, t2, 'a new column of entries is tracked');
  d.close();
});

test('only plain JSON is kept; another build, day or time zone does not read it', (t) => {
  assert.equal(plainJson({ a: [1, 'x', null, true, { b: 2.5 }] }), true);
  for (const v of [new Map(), new Set(), { a: undefined }, { a: NaN }, [1, , 2], { d: new Date() }, -0, Infinity, () => 1]) assert.equal(plainJson(v), false); // eslint-disable-line no-sparse-arrays
  const lib = library(t);
  const d = new DatabaseSync(lib.dbFile);
  trackLibraryState(d);
  const st = libraryState(d);
  const mk = (code) => new Answers({ db: d, file: lib.answersFile, code, DatabaseSync });
  const one = mk('build-1');
  assert.equal(one.put('k', { v: 1 }, st), true);
  assert.equal(one.put('m', new Map(), st), false);
  assert.deepEqual(one.get('k', st), { v: 1 });
  assert.equal(one.get('k', 'another-state'), undefined);
  const two = mk('build-2');
  assert.equal(two.get('k', st), undefined, 'another build');
  assert.notEqual(one.fullKey('k', Date.now()), one.fullKey('k', Date.now() + 86_400_000), 'another day');
  assert.equal(new Answers({ db: d, file: lib.answersFile, code: null, DatabaseSync }).ok, false, 'no build name: nothing kept');
  one.close(); two.close(); d.close();
});

test('without an answers file nothing changes in the library', (t) => {
  const lib = library(t);
  const { close } = createApp({ dbFile: lib.dbFile, password: '', scheduler: false, log: quiet });
  close();
  const d = new DatabaseSync(lib.dbFile);
  assert.equal(d.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'answer_state%'").get().n, 0);
  d.close();
});
