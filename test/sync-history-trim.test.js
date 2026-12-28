// Old syncs that found nothing new are dropped after half a year; everything a sync brought, and
// everything read from the history, stays as it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { tx } from '../src/db.js';
import { trimSyncs, QUIET_SYNC_DAYS } from '../src/services/sync/trim.js';
import { failureStreak } from '../src/services/sync.js';
import { correction, undoChange } from '../src/services/changes.js';
import { memo } from '../src/services/stats.js';

const HOUR = 3600_000; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

function library(t) {
  const { app, close } = createApp({ dbFile: ':memory:', password: '', scheduler: false, log: quiet });
  t.after(close);
  const { db } = app; const now = Date.now();
  db.prepare("INSERT INTO accounts(id, platform, name, created_at) VALUES (1, 'steam', 'a', 0), (2, 'xbox', 'b', 0)").run();
  const add = db.prepare(`INSERT INTO syncs(id, account_id, started_at, finished_at, status, games_seen, games_changed, games_new, sessions_created, minutes_added, baseline_minutes, initial)
    VALUES (?, ?, ?, ?, ?, 9, ?, ?, ?, ?, ?, ?)`);
  const sync = (id, account, days, { status = 'ok', changed = 0, fresh = 0, sessions = 0, minutes = 0, baseline = 0, initial = 0, finished = true } = {}) =>
    add.run(id, account, now - days * DAY, finished ? now - days * DAY + 1000 : null, status, changed, fresh, sessions, minutes, baseline, initial);
  const ids = (account = 1) => db.prepare('SELECT id FROM syncs WHERE account_id = ? ORDER BY id').all(account).map((r) => r.id);
  const recent = (from, account = 1) => { for (let i = 0; i < 50; i++) sync(from + i, account, 1); };
  const all = () => { let rounds = 1; while (trimSyncs(db, now)) rounds++; return rounds; };
  return { app, db, now, sync, ids, recent, all };
}

test('only an old sync that changed nothing goes', (t) => {
  const { db, sync, ids, recent, all } = library(t);
  const old = QUIET_SYNC_DAYS + 20;
  sync(1, 1, old + 100); // the first: since when this account is tracked
  sync(2, 1, old);
  sync(3, 1, old, { status: 'error' });
  sync(4, 1, old, { changed: 1 });
  sync(5, 1, old, { fresh: 1 });
  sync(6, 1, old, { sessions: 1 });
  sync(7, 1, old, { minutes: 5 });
  sync(8, 1, old, { baseline: 5 });
  sync(9, 1, old, { initial: 1 });
  sync(10, 1, old, { finished: false });
  sync(11, 1, old); // a reading came from it
  sync(12, 1, old); // a session did
  sync(13, 1, QUIET_SYNC_DAYS - 1);
  recent(100);
  db.exec(`INSERT INTO games(id, title, norm_title, created_at, updated_at) VALUES (1, 'Hades', 'hades', 0, 0);
    INSERT INTO entries(id, account_id, game_id, platform, ext_id, title, first_seen_at) VALUES (1, 1, 1, 'steam', 'x', 'Hades', 0);
    INSERT INTO snapshots(entry_id, sync_id, taken_at, playtime_min) VALUES (1, 11, 0, 60);
    INSERT INTO sessions(entry_id, sync_id, source, kind, minutes, window_start, window_end, created_at) VALUES (1, 12, 'sync', 'play', 60, 0, 3600000, 0)`);
  all();
  assert.deepEqual(ids().filter((id) => id < 100), [1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  assert.equal(db.prepare('SELECT sync_id s FROM snapshots').get().s, 11);
  assert.equal(db.prepare('SELECT sync_id s FROM sessions').get().s, 12);
});

test('an account not synced for a year keeps its newest syncs, and what they say about it', (t) => {
  const { db, now, sync, ids, all } = library(t);
  for (let i = 1; i <= 80; i++) sync(i, 1, 400 - i, { status: i > 75 ? 'error' : 'ok' });
  sync(200, 2, 300);
  const before = failureStreak(db, 1, now);
  all();
  assert.deepEqual(ids(), [1, ...Array.from({ length: 50 }, (_, i) => i + 31)]);
  assert.deepEqual(failureStreak(db, 1, now), before);
  assert.equal(before.failures, 5);
  assert.deepEqual(ids(2), [200]);
});

test('two years of hourly syncs go in short rounds, without making the pages count again', (t) => {
  const { db, now, ids, all } = library(t);
  const hours = 2 * 365 * 24;
  tx(db, () => {
    const add = db.prepare("INSERT INTO syncs(account_id, started_at, finished_at, status, sessions_created) VALUES (1, ?, ?, 'ok', ?)");
    const used = db.prepare('INSERT INTO api_usage(account_id, hour, calls) VALUES (1, ?, 3)');
    for (let h = hours; h > 0; h--) { add.run(now - h * HOUR, now - h * HOUR + 1000, h % 100 ? 0 : 1); used.run(Math.floor(now / HOUR) - h); }
  });
  let computed = 0;
  const page = () => memo(db, 'trim-test', () => ++computed);
  page();
  const rounds = all();
  page();
  assert.equal(computed, 1, 'no kept answer reads the syncs');
  assert.ok(rounds > 20 && rounds < 60, String(rounds));
  const half = QUIET_SYNC_DAYS * 24;
  assert.ok(Math.abs(ids().length - (half + (hours - half) / 100)) < 5, String(ids().length));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM syncs WHERE sessions_created > 0').get().n, hours / 100 | 0);
  assert.ok(Math.abs(db.prepare('SELECT COUNT(*) n FROM api_usage').get().n - 30 * 24) < 3);
});

test('a deleted game still comes back whole when the sync its reading came from has gone', (t) => {
  const { db, sync, ids, recent, all } = library(t);
  sync(1, 1, 400);
  sync(2, 1, 300);
  recent(100);
  db.exec(`INSERT INTO games(id, title, norm_title, created_at, updated_at) VALUES (1, 'Hades', 'hades', 0, 0);
    INSERT INTO entries(id, account_id, game_id, platform, ext_id, title, first_seen_at, playtime_min) VALUES (1, 1, 1, 'steam', 'x', 'Hades', 0, 60);
    INSERT INTO snapshots(entry_id, sync_id, taken_at, playtime_min) VALUES (1, 2, 5, 60)`);
  const { change } = correction(db, { kind: 'delete_game', label: 'Deleted Hades', scope: { games: [1], deep: true } }, () => { db.exec('DELETE FROM entries WHERE id = 1; DELETE FROM games WHERE id = 1'); });
  all();
  assert.ok(!ids().includes(2));
  const undone = undoChange(db, change.id);
  assert.ok(!undone.kept, JSON.stringify(undone).slice(0, 300));
  assert.deepEqual({ ...db.prepare('SELECT taken_at t, playtime_min m, sync_id s FROM snapshots').get() }, { t: 5, m: 60, s: null });
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
});

test('the scheduler does it once a day, and never while a sync runs', (t) => {
  const { app, now, sync, ids, recent } = library(t);
  sync(1, 1, 400); sync(2, 1, 300); recent(100);
  app.sync.running.set(1, Promise.resolve());
  app.sync.trim(now);
  assert.ok(ids().includes(2));
  app.sync.running.clear();
  app.sync.trim(now);
  assert.ok(!ids().includes(2));
  sync(3, 1, 300);
  app.sync.trim(now + 23 * HOUR);
  assert.ok(ids().includes(3));
  app.sync.trim(now + 25 * HOUR);
  assert.ok(!ids().includes(3));
});

test('a run of interrupted starts cannot clear the last real sign-in warning', t => {
  const { db, app, sync, recent, all } = library(t);
  sync(1, 1, 400);
  sync(2, 1, 300, { status: 'error' });
  recent(100);
  db.exec(`UPDATE syncs SET details = '{"auth":true}', error = 'Sign in' WHERE id = 2;
    UPDATE syncs SET status = 'error', error = 'Interrupted by a restart' WHERE id >= 100`);
  assert.equal(app.sync.signInProblem(1), true);
  all();
  assert.equal(app.sync.signInProblem(1), true);
});

test('several accounts share one limit for old hourly counters', t => {
  const { db, now } = library(t);
  const hour = Math.floor(now / HOUR);
  tx(db, () => {
    const put = db.prepare("INSERT INTO api_usage(account_id, hour, calls) VALUES (?, ?, 1)");
    for (let id = 1; id <= 12; id++) {
      db.prepare("INSERT OR IGNORE INTO accounts(id, platform, name, created_at) VALUES (?, 'steam', 'player', 0)").run(id);
      for (let i = 0; i < 600; i++) put.run(id, hour - 2000 - i);
      put.run(id, hour);
    }
  });
  const size = () => db.prepare('SELECT COUNT(*) n FROM api_usage').get().n;
  let before = size();
  for (let round = 0; round < 20; round++) {
    const more = trimSyncs(db, now);
    const after = size();
    assert.ok(before - after <= 500, 'deleted ' + (before - after) + ' in one turn');
    before = after;
    if (!more) break;
  }
  assert.equal(size(), 12);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM api_usage WHERE hour = ?').get(hour).n, 12);
});
