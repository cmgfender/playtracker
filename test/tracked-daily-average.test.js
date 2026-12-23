// The tracked daily average of all time is over the days since tracked play began. All time starts
// with the first day that has any play, estimated play included: a library tracked for a year, with
// hours estimated for games of sixteen years ago, showed "Tracked daily avg 1m" for 22 minutes a day.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';

const NOW = local(2026, 3, 18, 15);
const DAY = 86_400_000;

describe('the tracked daily average of all time', () => {
  let h; let tracked = 0; let xbox;
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    const { db } = h;
    // tracked: an evening every fifth day since 1 April 2025
    const ids = [await addGame(h, 'Tracked One'), await addGame(h, 'Tracked Two')];
    for (let i = 0; i < 60; i++) { const minutes = 90 + (i % 5) * 20; tracked += minutes; await logSession(h, ids[i % 2], local(2025, 4, 1, 20) + i * 5 * DAY, minutes); }
    // an Xbox 360 game of 2010: unlocks on ten evenings and no time from Xbox
    xbox = Number(db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('xbox', 'Xbox', 0, 0)").run().lastInsertRowid);
    const seen = local(2026, 1, 1);
    const g = Number(db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Old Game', 'old game', ?, ?)").run(seen, seen).lastInsertRowid);
    const e = Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at) VALUES (?, ?, 'xbox', 'old', 'Old Game', 0, ?, ?)").run(xbox, g, seen, local(2010, 1, 28, 23)).lastInsertRowid);
    db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, ttb_main, ttb_extra, ttb_complete, fetched_at) VALUES (?, ?, 'title', 'Old Game', ?, 600, 900, 1500, 1)").run(g, g, Date.UTC(2009, 5, 1));
    for (let i = 0; i < 40; i++) db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)').run(e, `a${i}`, `A${i}`, i < 30 ? 1 : 0, i < 30 ? local(2010, 1, 1 + Math.floor(i / 3) * 2, 20, (i % 3) * 30) : null);
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });
  const days = Math.round((local(2026, 3, 18) - local(2025, 4, 1)) / DAY) + 1;

  test('with tracked play alone it is the tracked minutes over the days since the first of them', async () => {
    const s = await h.get('/stats?range=all');
    assert.deepEqual([s.range.fromDay, s.tracked_minutes, s.estimated_minutes], ['2025-04-01', tracked, 0]);
    assert.equal(s.avg_per_day_minutes, Math.round(tracked / days));
  });

  test('hours estimated for years before tracking began leave it as it was', async () => {
    await h.put('/settings', { assumed_hours: true });
    const s = await h.get('/stats?range=all');
    assert.equal(s.range.fromDay, '2010-01-01', 'all time now reaches back to the estimated play');
    assert.ok(s.estimated_minutes > 300, `${s.estimated_minutes} estimated minutes`);
    assert.equal(s.tracked_minutes, tracked);
    assert.equal(s.avg_per_day_minutes, Math.round(tracked / days), 'not the tracked minutes over sixteen years');
    // one platform or one game: the same rule
    assert.equal((await h.get('/stats?range=all&platform=xbox')).avg_per_day_minutes, 0, 'nothing tracked on it');
    assert.equal((await h.get('/stats?range=all&platform=manual')).avg_per_day_minutes, Math.round(tracked / days));
    // a range you name is the days you named
    const year = await h.get('/stats?range=365d');
    assert.equal(year.avg_per_day_minutes, Math.round(year.tracked_minutes / 365));
    // estimates alone: nothing tracked to average
    assert.equal((await h.get('/stats?range=all&estimates=only')).avg_per_day_minutes, 0);
  });
});
