// A platform's report is data from outside: a stat that comes back as Infinity, a number in the
// wrong unit (a 13-digit value), a string. One bad reading must not become a game with no total
// (it broke every sum it was part of, and the Apple TV's showcase) or a lifetime of a million years.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { lifetime } from '../src/services/stats.js';

const H = 3600_000;
function run(db, settings, id, items, now) {
  const a = parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
  const syncId = Number(db.prepare('INSERT INTO syncs(account_id, started_at) VALUES (?, ?)').run(id, now).lastInsertRowid);
  const s = applyItems(db, a, items, { settings: settings.all(), now, syncId, initial: !a.last_sync_at });
  db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now, id);
  return s;
}

for (const platform of ['steam', 'xbox', 'psn', 'custom']) {
  test(`${platform}: an unreadable or impossible total is no reading - a new game gets 0, a known one keeps its total`, () => {
    const db = openDb(':memory:');
    const settings = new Settings(db);
    const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at) VALUES (?, 'me', 0)").run(platform).lastInsertRowid);
    const t0 = new Date(2026, 10, 1, 10).getTime();
    run(db, settings, id, [{ extId: 'known', title: 'Hades', playtimeMin: 600 }], t0);
    run(db, settings, id, [
      { extId: 'known', title: 'Hades', playtimeMin: Infinity },
      { extId: 'inf', title: 'A', playtimeMin: Infinity },
      { extId: 'huge', title: 'B', playtimeMin: 1e12 },
      { extId: 'nan', title: 'C', playtimeMin: 'abc' },
      { extId: 'ok', title: 'D', playtimeMin: '120' },
    ], t0 + H);
    const rows = Object.fromEntries(db.prepare('SELECT ext_id, playtime_min FROM entries').all().map((r) => [r.ext_id, r.playtime_min]));
    assert.deepEqual(rows, { known: 600, inf: 0, huge: 0, nan: 0, ok: 120 });
    assert.equal(lifetime(db).total_minutes, 720);
    // the next good reading is taken as usual
    run(db, settings, id, [{ extId: 'known', title: 'Hades', playtimeMin: 660, lastPlayedAt: t0 + 2 * H }], t0 + 2 * H);
    assert.equal(db.prepare("SELECT playtime_min FROM entries WHERE ext_id = 'known'").get().playtime_min, 660);
  });
}

for (const ahead of [0, 30_000, 118_158, 120_000]) {
  test(`Steam clock ahead by ${ahead}ms cannot move a session into tomorrow`, () => {
    const db = openDb(':memory:');
    try {
      const settings = new Settings(db);
      const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at) VALUES ('steam', 'me', 0)").run().lastInsertRowid);
      const now = new Date(2026, 2, 13).getTime();
      const item = { extId: 'one', title: 'One launch', playtimeMin: 0 };
      run(db, settings, id, [item], now - 6 * H);
      const report = { ...item, playtimeMin: 109, lastPlayedAt: now - 109 * 60_000 + ahead };
      run(db, settings, id, [report], now);
      for (let i = 0; i < 2; i++) {
        const rows = db.prepare("SELECT * FROM sessions WHERE kind = 'play'").all();
        assert.equal(rows.length, 1);
        assert.equal(rows[0].minutes, 109);
        assert.equal(rows[0].started_at, report.lastPlayedAt);
        assert.equal(rows[0].ended_at, now);
        assert.equal(rows[0].window_end, now);
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM play_days WHERE day >= '2026-03-13' AND minutes > 0").get().n, 0);
        run(db, settings, id, [report], now + H);
      }
    } finally { db.close(); }
  });
}

for (const platform of ['xbox', 'psn']) for (const reverse of [false, true]) {
  test(`${platform}: a daily total cannot be one sitting across another game (reverse=${reverse})`, () => {
    const db = openDb(':memory:');
    try {
      const settings = new Settings(db);
      const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at) VALUES (?, 'me', 0)").run(platform).lastInsertRowid);
      const day = new Date(2026, 0, 24).getTime();
      const items = [
        { extId: 'a', title: 'First', playtimeMin: 52, lastPlayedAt: day + 21 * H },
        { extId: 'b', title: 'Second', playtimeMin: 224, lastPlayedAt: day + 23.5 * H },
        { extId: 'c', title: 'Earlier', playtimeMin: 45, lastPlayedAt: day + 9 * H },
      ];
      if (reverse) items.reverse();
      run(db, settings, id, items.map(({ extId, title }) => ({ extId, title, playtimeMin: 0 })), day);
      const stats = run(db, settings, id, items, day + 25 * H);
      run(db, settings, id, items, day + 26 * H);
      const rows = db.prepare("SELECT * FROM sessions WHERE kind = 'play' ORDER BY minutes DESC").all();
      assert.equal(rows.length, 3);
      assert.deepEqual(rows.map(r => r.minutes), [224, 52, 45]);
      assert.deepEqual(rows.map(r => r.confidence), ['window', 'pinned', 'pinned']);
      assert.equal(rows[0].started_at, null);
      assert.equal(rows[0].window_end, day + 23.5 * H);
      assert.equal(stats.new_sessions.find(s => s.minutes === 224).confidence, 'window');
      assert.equal(lifetime(db).total_minutes, 321);
    } finally { db.close(); }
  });
}
