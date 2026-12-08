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
