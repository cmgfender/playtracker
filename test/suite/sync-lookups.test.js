import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db.js';
import { applyItems, parseAccount } from '../../src/services/sync.js';

const HOUR = 3_600_000;

test('a sync looks at the days it changed, not at every session of the library', () => {
  const db = openDb(':memory:');
  const now = Date.now();
  db.prepare("INSERT INTO accounts(platform, name, state, created_at, last_sync_at) VALUES ('steam', 'Me', '{}', ?, ?)").run(now - 90 * 24 * HOUR, now - 5 * HOUR);
  const account = () => parseAccount(db.prepare('SELECT * FROM accounts').get());
  const item = (min, at) => [{ extId: '10', title: 'Portal', playtimeMin: min, lastPlayedAt: at }];
  applyItems(db, account(), item(60, now - 6 * HOUR), { settings: {}, now: now - 5 * HOUR, initial: true });

  const asked = new Set();
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => { asked.add(sql); return prepare(sql); };
  applyItems(db, account(), item(100, now - HOUR), { settings: {}, now, initial: false });
  db.prepare = prepare;
  assert.equal(db.prepare("SELECT SUM(minutes) m FROM sessions WHERE kind = 'play'").get().m, 40);

  const byDay = [...asked].filter((q) => /^SELECT .* FROM play_days p /.test(q));
  assert.equal(byDay.length, 2, 'the days too full, and what is on one of them');
  for (const q of byDay) {
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${q}`).all(...q.match(/\?/g).map(() => '1')).map((r) => r.detail);
    assert.match(plan[0], /play_days_range \(excluded=\? AND estimated=\? AND day=\?\)/, plan.join('\n'));
  }
});
