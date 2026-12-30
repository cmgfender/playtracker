import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { applyItems, parseAccount } from '../src/services/sync.js';

const MIN = 60_000;
const at = (d, h = 0, m = 0) => new Date(2026, 4, d, h, m).getTime(); // May 2026, local time

function library(platform) {
  const db = openDb(':memory:');
  const settings = new Settings(db);
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at) VALUES (?, 'test', ?)").run(platform, at(1)).lastInsertRowid);
  const read = (now, items) => {
    const account = parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
    const syncId = Number(db.prepare('INSERT INTO syncs(account_id, started_at) VALUES (?, ?)').run(id, now).lastInsertRowid);
    applyItems(db, account, items, { settings: settings.all(), now, syncId, initial: !account.last_sync_at });
    db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now, id);
  };
  const plays = () => db.prepare("SELECT * FROM sessions WHERE kind = 'play' ORDER BY COALESCE(started_at, window_start), id").all();
  const undated = () => db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE kind = 'baseline' AND window_start IS NULL AND source = 'sync'").get().m;
  const day = (d) => Math.round(db.prepare('SELECT COALESCE(SUM(minutes), 0) m FROM play_days WHERE day = ? AND estimated = 0').get(`2026-05-${String(d).padStart(2, '0')}`).m);
  return { db, id, read, plays, undated, day };
}
/** A title as the store app lists it: the total, when it was last played, the minutes of each recent day. */
const game = (min, last, days = {}, extId = '0100000000010000') => ({ extId, title: `Game ${extId}`, playtimeMin: min, lastPlayedAt: last,
  recentByDay: Object.entries(days).map(([d, minutes]) => ({ day: `2026-05-${d.padStart(2, '0')}`, minutes })) });

test('a Switch that uploads three days at once: each day has its own play, not the day of the upload', () => {
  const lib = library('nintendo');
  lib.read(at(10, 4), [game(300, at(8, 20))]);
  for (const d of [11, 12, 13]) lib.read(at(d, 4), [game(300, at(8, 20))]);
  lib.read(at(14, 4), [game(300 + 120 + 45 + 200, at(13, 23), { 10: 120, 12: 45, 13: 200 })]);
  assert.deepEqual([10, 11, 12, 13, 14].map(lib.day), [120, 0, 45, 200, 0]);
  assert.equal(lib.undated(), 0);
  lib.read(at(15, 4), [game(665, at(13, 23), { 10: 120, 12: 45, 13: 200 })]);
  assert.equal(lib.plays().reduce((a, s) => a + s.minutes, 0), 365, 'counted once');
});

test('the last evening before the last read keeps its end time', () => {
  const lib = library('nintendo');
  lib.read(at(10, 4), [game(300, at(8, 20))]);
  for (const d of [11, 12, 13]) lib.read(at(d, 4), [game(300, at(8, 20))]);
  lib.read(at(14, 4), [game(410, at(11, 21), { 10: 60, 11: 50 })]);
  assert.deepEqual([lib.day(10), lib.day(11)], [60, 50]);
  assert.equal(lib.plays().find((s) => s.minutes === 50).ended_at, at(11, 21));
});

test('a later upload adds to a day already listed: only the new minutes go there', () => {
  const lib = library('nintendo');
  lib.read(at(10, 4), [game(300, at(8, 20))]);
  lib.read(at(11, 4), [game(360, at(10, 20), { 10: 60 })]);
  lib.read(at(12, 4), [game(360, at(10, 20), { 10: 60 })]);
  lib.read(at(13, 4), [game(360 + 30 + 80, at(12, 21), { 10: 90, 12: 80 })]);
  assert.deepEqual([10, 11, 12].map(lib.day), [90, 0, 80]);
});

test('an evening you moved to another day does not pull later play back', () => {
  const lib = library('nintendo');
  lib.read(at(10, 4), [game(300, at(8, 20))]);
  lib.read(at(11, 4), [game(360, at(10, 20), { 10: 60 })]);
  lib.db.prepare("UPDATE sessions SET started_at = ?, ended_at = ?, window_start = ?, window_end = ?, basis = 'moved' WHERE kind = 'play'").run(at(7, 19), at(7, 20), at(7, 19), at(7, 20));
  lib.read(at(12, 4), [game(420, at(11, 20), { 10: 60, 11: 60 })]);
  assert.deepEqual([7, 10, 11].map(lib.day), [60, 0, 60]);
});

test('a player in another time zone than the server: play since the last read keeps its time', () => {
  const lib = library('nintendo');
  lib.read(at(10, 4), [game(300, at(8, 20))]);
  lib.read(at(11, 2), [game(300, at(8, 20))]);
  // the evening of the 10th where the player lives is the small hours of the 11th here
  lib.read(at(11, 4), [game(340, at(11, 2, 50), { 10: 40 })]);
  const [s] = lib.plays();
  assert.deepEqual([s.minutes, s.ended_at], [40, at(11, 2, 50)]);
});

test('days that do not account for the new minutes are left alone', () => {
  const lib = library('nintendo');
  lib.read(at(10, 4), [game(300, at(8, 20))]);
  for (const d of [11, 12, 13]) lib.read(at(d, 4), [game(300, at(8, 20))]);
  lib.read(at(14, 4), [game(330, at(13, 20), { 10: 500, 13: 30 })]);
  assert.deepEqual([lib.day(10), lib.day(13)], [0, 30]);
});
