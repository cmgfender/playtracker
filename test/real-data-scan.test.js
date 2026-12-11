// What a scan of a real library on a live server turned up (Dec 2026, findings 51-59): a finish
// forecast built on an impossible IGDB time, Xbox sittings longer than the times shown for them,
// one sitting recorded twice, minutes of a game started after tracking kept undated, one-minute
// rounding crumbs, duplicate suggestions that ignore the series pages, and a lone late unlock
// that smeared a small total over eight years.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { applyItems, parseAccount, sameTitleFamily } from '../src/services/sync.js';
import { saneTimes } from '../src/services/igdb.js';
import { inferHistory } from '../src/services/inference.js';
import { finishForecast } from '../src/services/forecast.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;

function world(platform) {
  const db = openDb(':memory:');
  const settings = new Settings(db);
  const acc = Number(db.prepare("INSERT INTO accounts(platform, name, created_at) VALUES (?, 'me', 0)").run(platform).lastInsertRowid);
  const account = () => parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(acc));
  // a sync as the scheduler runs it: a syncs row, then the items
  const sync = (items, now) => {
    const a = account();
    const syncId = Number(db.prepare("INSERT INTO syncs(account_id, trigger, started_at, initial) VALUES (?, 'schedule', ?, ?)").run(acc, now, a.last_sync_at ? 0 : 1).lastInsertRowid);
    const stats = applyItems(db, a, items, { settings: settings.all(), now, syncId, initial: !a.last_sync_at });
    db.prepare('UPDATE syncs SET finished_at = ? WHERE id = ?').run(now, syncId);
    db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now, acc);
    return stats;
  };
  const span = (start, end, device = 'Scarlett', ext = '7') => db.prepare('INSERT INTO presence(account_id, ext_id, title, started_at, last_seen_at, ended_at, device) VALUES (?, ?, ?, ?, ?, ?, ?)').run(acc, ext, 'Game', start, end, end, device);
  const rows = (kind) => db.prepare('SELECT * FROM sessions WHERE kind = ? ORDER BY COALESCE(started_at, window_start), id').all(kind);
  return { db, sync, span, rows };
}
const adds = (db) => db.prepare('SELECT playtime_min p, (SELECT COALESCE(SUM(minutes), 0) FROM sessions s WHERE s.entry_id = entries.id) s FROM entries').all().every((r) => r.p === r.s);
const item = (total, lastPlayedAt, extra = {}) => [{ extId: '7', title: 'Game', playtimeMin: total, lastPlayedAt, ...extra }];

test('51: an IGDB "with extras" time no game takes is left out, and the forecast with it', () => {
  // Grand Theft Auto VI was given 8,165 hours: "About About 7.6 years to finish"
  assert.equal(saneTimes({ main: null, extra: 489_915 }).extra, null);
  assert.equal(saneTimes({ main: 600, extra: 9000 }).extra, null, 'over ten times the main story');
  assert.equal(saneTimes({ main: 600, extra: 1500 }).extra, 1500);
  assert.equal(saneTimes({ main: null, extra: 300 * 60 }).extra, 300 * 60, 'a long game stays');
  const db = openDb(':memory:');
  const g = Number(db.prepare("INSERT INTO games(title, norm_title, status, created_at, updated_at) VALUES ('GTA', 'gta', 'playing', 0, 0)").run().lastInsertRowid);
  db.prepare("INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, 'xbox', '1', 'GTA', 5338, 0)").run(g);
  db.prepare(`INSERT INTO game_meta(game_id, ttb_extra, fetched_at, matched_by) VALUES (?, ?, 0, 'title')`).run(g, saneTimes({ extra: 489_915 }).extra);
  assert.equal(finishForecast(db, g).available, false);
});

test('51: migration 22 drops a stored "with extras" time that cannot be right', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-ttb-'));
  const file = path.join(dir, 'lib.db');
  openDb(file).close();
  const raw = new DatabaseSync(file);
  raw.exec("INSERT INTO games(id, title, norm_title, created_at, updated_at) VALUES (1, 'A', 'a', 0, 0), (2, 'B', 'b', 0, 0), (3, 'C', 'c', 0, 0)");
  raw.exec(`INSERT INTO game_meta(game_id, ttb_main, ttb_extra, fetched_at, matched_by) VALUES (1, NULL, 489915, 0, 't'), (2, 600, 9000, 0, 't'), (3, 600, 1500, 0, 't')`);
  raw.exec('PRAGMA user_version = 21'); // (back to before migration 22; the ones after it run again too)
  raw.close();
  const db = openDb(file);
  assert.deepEqual(db.prepare('SELECT ttb_extra FROM game_meta ORDER BY game_id').all().map((r) => r.ttb_extra), [null, null, 1500]);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('52: a sitting credited more than presence saw begins earlier, never inside the one before it', () => {
  const w = world('xbox');
  const t = new Date(2026, 11, 7, 9, 47).getTime();
  w.sync(item(500, t - 30 * DAY), t - DAY);
  w.span(t, t + 25 * MIN);
  w.sync(item(534, t + 25 * MIN), t + 30 * MIN);
  const [s] = w.rows('play');
  assert.equal(s.minutes, 34);
  assert.equal(s.ended_at, t + 25 * MIN, 'the end presence saw stands');
  assert.equal(s.started_at, t - 9 * MIN, '"9:47 - 10:12 AM, 34m" read wrong: it began at 9:38');
  // the next sitting starts 5 minutes after: it may not reach back into this one
  const t2 = t + 30 * MIN;
  w.span(t2, t2 + 20 * MIN);
  w.sync(item(534 + 30, t2 + 20 * MIN), t2 + 25 * MIN);
  const second = w.rows('play').at(-1);
  assert.equal(second.minutes, 30);
  assert.equal(second.started_at, t + 25 * MIN, 'starts where the one before ended, not before');
  assert.ok(adds(w.db));
});

test('53: one sitting seen as two spans (one without a device) is one session', () => {
  // GTA VI on Nov 22: 2:23-3:28 PM with 86m, and 2:23-2:44 PM with 21m more, from one sync
  const w = world('xbox');
  const t = new Date(2026, 10, 22, 14, 23).getTime();
  w.sync(item(500, t - 30 * DAY), t - DAY);
  w.span(t, t + 65 * MIN, 'Scarlett');
  w.span(t + 26_000, t + 21 * MIN, null);
  w.sync(item(586, t + 65 * MIN), t + 70 * MIN);
  const play = w.rows('play');
  assert.equal(play.length, 1);
  assert.equal(play[0].minutes, 86);
  assert.ok(adds(w.db));
  // the twin span is used up: a later sync gives it nothing
  w.sync(item(586, t + 65 * MIN), t + 3 * HOUR);
  assert.equal(w.rows('play').length, 1);
});

test('53: Xbox on a PC playing "Tetris Effect" while Steam plays "Tetris Effect: Connected" is one sitting', () => {
  assert.ok(sameTitleFamily('tetris effect', 'tetris effect connected'));
  assert.ok(!sameTitleFamily('halo', 'halo infinite'), 'a one-word title says too little');
  assert.ok(!sameTitleFamily('forza horizon 4', 'forza horizon 5'));
});

test('57: minutes of a game first seen after tracking began are never "undated, from before"', () => {
  const w = world('xbox');
  const t = new Date(2026, 10, 18, 7, 0).getTime();
  w.sync([{ extId: '1', title: 'Other', playtimeMin: 100, lastPlayedAt: t - 90 * DAY }], t - 30 * DAY); // tracking begins
  w.sync([{ extId: '1', title: 'Other', playtimeMin: 100, lastPlayedAt: t - 90 * DAY }, ...item(0, null)], t - DAY); // the new game is bought
  w.span(t, t + 140 * MIN);
  w.sync([{ extId: '1', title: 'Other', playtimeMin: 100, lastPlayedAt: t - 90 * DAY }, ...item(140, t + 140 * MIN)], t + 145 * MIN);
  // the platform credits 29 more minutes a few minutes later, with no new sitting
  w.sync([{ extId: '1', title: 'Other', playtimeMin: 100, lastPlayedAt: t - 90 * DAY }, ...item(169, t + 140 * MIN)], t + 150 * MIN);
  const gameEntry = w.db.prepare("SELECT id FROM entries WHERE ext_id = '7'").get().id;
  assert.equal(w.db.prepare("SELECT COUNT(*) n FROM sessions WHERE entry_id = ? AND kind = 'baseline'").get(gameEntry).n, 0, 'nothing undated');
  assert.equal(w.db.prepare("SELECT SUM(minutes) m FROM sessions WHERE entry_id = ? AND kind = 'play'").get(gameEntry).m, 169);
  assert.ok(adds(w.db));
});

test('58: a minute left over after a recorded sitting is that sitting\'s, not an undated crumb', () => {
  const w = world('steam');
  const t = new Date(2026, 11, 10, 16, 3).getTime();
  w.sync(item(834, t - 3 * DAY, { recentMin: 824 }), t - HOUR);
  w.span(t, t + 10 * MIN);
  // Steam's two-week counter moved 9; the total moved 10
  w.sync(item(844, t + 10 * MIN, { recentMin: 833 }), t + 12 * MIN);
  assert.equal(w.rows('baseline').length, 0);
  assert.equal(w.rows('play').reduce((a, s) => a + s.minutes, 0), 10);
  assert.ok(adds(w.db));
});

test('59: one unlock years after the last played date is one sitting then, not a stretch of eight years', () => {
  const T = new Date(2026, 9, 22).getTime();
  const last = new Date(2018, 2, 3).getTime();
  const unlock = new Date(2026, 0, 26, 20, 0).getTime();
  const r = inferHistory({ minutes: 649, trackingStart: T, lastPlayedAt: last, anchors: [unlock], releaseAt: new Date(2017, 11, 20).getTime() });
  const late = r.chunks.filter((c) => c.end > last + DAY);
  assert.equal(late.length, 1, 'one sitting after the last played date');
  assert.ok(late[0].end <= unlock && late[0].minutes <= 60);
  const before = r.chunks.filter((c) => c.end <= last + DAY).reduce((a, c) => a + c.minutes, 0);
  assert.ok(before >= 649 - 60 - r.undated, 'the rest by the last played date');
  // a few unlocks close after it still mean the date is stale
  const r2 = inferHistory({ minutes: 649, trackingStart: T, lastPlayedAt: last, anchors: [last + 40 * DAY, last + 60 * DAY] });
  assert.ok(r2.reasons.some((x) => /dated up to the last unlock/.test(x)));
});
