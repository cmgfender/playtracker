// All time has no end: after the clock steps back an hour (daylight saving ends, a clock is corrected),
// play logged in the hour lived twice can end after "now". It is still counted in all time: its
// minutes, its session and the longest session, not left out until the clock catches up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { flushRollups } from '../src/services/rollup.js';
import { computeStats } from '../src/services/stats.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };

test('all-time stats keep play that ends after now (the clock stepped back)', () => {
  const a = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  const d = a.app.db;
  try {
    d.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('xbox', 'Xbox', '{}', 1, 0)").run();
    d.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Game', 'game', 0, 0)").run();
    d.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, excluded, first_seen_at) VALUES (1, 1, 'xbox', '1', 'Game', 0, 0, 0)").run();
    const ins = d.prepare(`INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, confidence, basis, created_at)
      VALUES (1, 'sync', 'play', ?, NULL, NULL, ?, ?, 'exact', NULL, ?)`);
    // a week ago, an hour; and a long sitting that ended at 00:40 tonight, logged before the clock went back
    const midnight = new Date(); midnight.setHours(24, 0, 0, 0);
    const end = midnight.getTime() + 40 * 60_000;
    ins.run(60, end - 7 * 86_400_000 - 3_600_000, end - 7 * 86_400_000, end);
    ins.run(200, end - 200 * 60_000, end, end);
    d.prepare('UPDATE entries SET playtime_min = 260').run();
    flushRollups(d);
    const now = midnight.getTime() - 20 * 60_000; // 23:40: the clock is back where it was an hour ago
    const all = computeStats(d, { range: 'all' });
    assert.equal(Math.round(all.total_minutes), 260, 'both sittings are all time');
    assert.equal(all.sessions, 2);
    assert.equal(all.longest_session?.minutes, 200, 'the long one is the longest');
    // (an explicit `now` names a moment in the past: all time up to it, as before)
    const past = computeStats(d, { range: 'all', now });
    assert.equal(Math.round(past.total_minutes), 220, 'the days up to it: tonight\'s part after midnight is left out');
  } finally { a.close(); }
});
