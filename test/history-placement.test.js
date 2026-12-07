// Where a delta's minutes land when a sync and a session overlap in time: found by the adversarial
// simulation (stress-history.test.js), each pinned here with the smallest report sequence that shows it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { dayKey } from '../src/services/stats.js';

process.env.TZ = 'America/New_York';
const MIN = 60_000;
const at = (d, h, m = 0) => new Date(2026, 2, d, h, m).getTime(); // March 2026, local time

function account(platform) {
  const db = openDb(':memory:');
  const settings = new Settings(db);
  settings.set({ min_session_minutes: 1 });
  const id = Number(db.prepare('INSERT INTO accounts(platform, name, created_at) VALUES (?, ?, 0)').run(platform, platform).lastInsertRowid);
  const sync = (now, items) => {
    const a = parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
    applyItems(db, a, items, { settings: settings.all(), now, initial: !a.last_sync_at });
    db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now, id);
  };
  const plays = () => db.prepare("SELECT * FROM sessions WHERE kind = 'play' ORDER BY COALESCE(started_at, window_start)").all();
  const days = () => Object.fromEntries(db.prepare('SELECT day, ROUND(SUM(minutes)) m FROM play_days WHERE estimated = 0 GROUP BY day').all().map((r) => [r.day, r.m]));
  return { db, sync, plays, days };
}

test('a platform clock running fast never makes a session end in the future', () => {
  const { sync, plays } = account('xbox');
  sync(at(10, 12), [{ extId: '1', title: 'G', playtimeMin: 100, lastPlayedAt: at(9, 20) }]);
  sync(at(10, 13), [{ extId: '1', title: 'G', playtimeMin: 100, lastPlayedAt: at(9, 20) }]);
  // playing since 13:35: Xbox counts the minutes as they are played
  sync(at(10, 14), [{ extId: '1', title: 'G', playtimeMin: 125, lastPlayedAt: at(10, 14) }]);
  // still playing; Xbox's clock is 4 minutes ahead of ours
  sync(at(10, 15), [{ extId: '1', title: 'G', playtimeMin: 185, lastPlayedAt: at(10, 15, 4) }]);
  const s = plays();
  assert.equal(s.length, 1);
  assert.equal(s[0].minutes, 85);
  assert.ok(s[0].ended_at <= at(10, 15), `ends ${new Date(s[0].ended_at).toISOString()}, after the sync`);
});

test('Steam: a session still running at a sync starts at the launch that sync saw, not after it (no day lost at midnight)', () => {
  const { sync, plays, days } = account('steam');
  sync(at(30, 13), [{ extId: '1', title: 'G', playtimeMin: 1000, lastPlayedAt: at(20, 20) }]);
  sync(at(30, 19), [{ extId: '1', title: 'G', playtimeMin: 1000, lastPlayedAt: at(20, 20) }]);
  // 01:00: launched at 22:15 last night and still playing - Steam writes the total when it closes
  sync(at(31, 1), [{ extId: '1', title: 'G', playtimeMin: 1000, lastPlayedAt: at(30, 22, 15) }]);
  // 07:00: that session (172 min, to 01:07) and another from 02:45 (81 min)
  sync(at(31, 7), [{ extId: '1', title: 'G', playtimeMin: 1253, lastPlayedAt: at(31, 2, 45) }]);
  const s = plays();
  assert.equal(s.reduce((a, x) => a + x.minutes, 0), 253);
  assert.equal(s[0].started_at, at(30, 22, 15), 'the earlier part starts at the launch seen at 01:00');
  assert.equal(s[0].confidence, 'pinned');
  assert.ok(s[0].ended_at <= at(31, 2, 40), 'and ends before the next launch');
  assert.equal(s.at(-1).started_at, at(31, 2, 45));
  assert.ok(days()[dayKey(at(30, 23))] >= 100, `March 30 keeps its late-night play: ${JSON.stringify(days())}`);
});

test('Steam: a long delta with no time before its launch is one session from the launch, not split over an earlier one', () => {
  const { sync, plays } = account('steam');
  sync(at(9, 13), [{ extId: '1', title: 'G', playtimeMin: 1000, lastPlayedAt: at(1, 20) }]);
  sync(at(10, 1), [{ extId: '1', title: 'G', playtimeMin: 1185, lastPlayedAt: at(9, 21, 34) }]);
  // launched 01:36, a sync at 01:00 before it: 249 minutes can only be that one session
  sync(at(10, 7), [{ extId: '1', title: 'G', playtimeMin: 1434, lastPlayedAt: at(10, 1, 36) }]);
  const s = plays();
  assert.equal(s.length, 2);
  assert.deepEqual([s[1].minutes, s[1].started_at, s[1].confidence], [249, at(10, 1, 36), 'pinned']);
  assert.ok(s[1].window_start >= s[0].ended_at, 'it does not overlap the session before it');
});

test('PlayStation: a report later than the usual lag puts the sitting where it ended, not in the window after it', () => {
  const { sync, plays, days } = account('psn');
  const it = (min, lp, count) => [{ extId: 'PPSA01_00', title: 'G', playtimeMin: min, lastPlayedAt: lp, playCount: count }];
  sync(at(16, 12), it(700, at(14, 22), 10));
  sync(at(16, 18), it(700, at(14, 22), 10));
  // played 22:38 - 00:01; the 01:00 report still showed nothing (a lagging or cached answer)
  sync(at(17, 1), it(700, at(14, 22), 10));
  sync(at(17, 7), it(783, at(17, 0, 1), 11));
  const s = plays();
  assert.equal(s.length, 1);
  assert.deepEqual([s[0].minutes, s[0].ended_at, s[0].started_at], [83, at(17, 0, 1), at(16, 22, 38)]);
  assert.ok(days()['2026-03-16'] >= 80, JSON.stringify(days()));
});
