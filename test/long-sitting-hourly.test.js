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
  return { db, id, read, plays, undated };
}

test('Steam: a game left running for 30 hours keeps its dates when the library is read every hour', () => {
  const lib = library('steam');
  const game = (min, last) => [{ extId: '1', title: 'Factorio', playtimeMin: min, recentMin: min, lastPlayedAt: last }];
  const launch = at(4, 10);
  lib.read(at(4, 9), game(100, at(1, 12)));
  for (let h = 11; h <= 39; h++) lib.read(at(4, h, 30), game(100, launch));
  lib.read(at(4, 40, 30), game(1900, launch));
  const [s, ...more] = lib.plays();
  assert.equal(more.length, 0);
  assert.equal(lib.undated(), 0, 'none of it is undated');
  assert.deepEqual([s.minutes, s.started_at, s.ended_at], [1800, launch, launch + 1800 * MIN]);
});

test('Steam: more minutes than have passed since that launch are still not play from today', () => {
  const lib = library('steam');
  const game = (min, last) => [{ extId: '1', title: 'Factorio', playtimeMin: min, recentMin: min, lastPlayedAt: last }];
  lib.read(at(4, 9), game(100, at(1, 12)));
  for (let h = 11; h <= 24; h++) lib.read(at(4, h, 30), game(100, at(4, 10)));
  lib.read(at(4, 25, 30), game(1900, at(4, 10)));
  assert.ok(lib.undated() > 900, `${lib.undated()} undated`);
});
