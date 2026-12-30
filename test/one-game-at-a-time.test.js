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

test('a session credited its last minutes while the next game runs ends where that game began', () => {
  const lib = library('xbox');
  const a = (min, last) => ({ extId: 'A', title: 'Halo Infinite', playtimeMin: min, lastPlayedAt: last });
  const b = (min, last) => ({ extId: 'B', title: 'Forza Horizon 5', playtimeMin: min, lastPlayedAt: last });
  const see = (ext, from, to, over = true) => lib.db.prepare('INSERT INTO presence(account_id, ext_id, title, started_at, last_seen_at, ended_at) VALUES (?, ?, ?, ?, ?, ?)').run(lib.id, ext, ext, from, to, over ? to : null);
  lib.read(at(4, 10), [a(1000, at(1, 20)), b(500, at(1, 18))]);
  see('A', at(4, 13, 57), at(4, 14)); // (polls had been failing: it joined the sitting at its end)
  see('B', at(4, 14, 3), at(4, 14, 8), false);
  lib.read(at(4, 14, 8), [a(1110, at(4, 14, 5)), b(500, at(1, 18))]);
  // the last ten minutes arrive, stamped three minutes into the next game
  lib.db.prepare("UPDATE presence SET last_seen_at = ?, ended_at = ? WHERE ext_id = 'B'").run(at(4, 16), at(4, 16));
  lib.read(at(4, 16, 15), [a(1120, at(4, 14, 5)), b(615, at(4, 16))]);
  const [first, second] = lib.plays();
  assert.deepEqual([first.minutes, second.minutes], [120, 115]);
  assert.ok(first.ended_at <= second.started_at, `${new Date(first.ended_at)} runs past ${new Date(second.started_at)}`);
});

test('"Which days?": more minutes on the last day than there is room before another game keep the day, not the clock', async () => {
  const { whichDays, answerWhichDays } = await import('../src/services/gaps.js');
  const lib = library('xbox');
  const a = (min, last) => ({ extId: 'A', title: 'Halo Infinite', playtimeMin: min, lastPlayedAt: last });
  const b = (min, last) => ({ extId: 'B', title: 'Forza Horizon 5', playtimeMin: min, lastPlayedAt: last });
  lib.read(at(4, 9), [a(1000, at(1, 20)), b(500, at(1, 18))]);
  lib.read(at(9, 9), [a(1360, at(8, 22)), b(530, at(8, 20))]);
  const [q] = whichDays(lib.db, { all: true }).filter((x) => x.title === 'Halo Infinite');
  assert.equal(q.minutes, 360);
  answerWhichDays(lib.db, q.key, { days: { '2026-05-08': 360 } }, { now: at(9, 10) });
  const halo = lib.plays().filter((s) => s.minutes === 360);
  assert.equal(halo.length, 1);
  assert.equal(halo[0].started_at, null, 'Forza ran in the middle of those hours');
  assert.ok(halo[0].window_start >= at(8) && halo[0].window_end < at(9), 'on the day given');
  const timed = lib.plays().filter((s) => s.started_at != null);
  assert.equal(timed.length, 1);
});
