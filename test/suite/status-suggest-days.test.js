// Suggested statuses, "Playing" (new-user scan 2, N10 and N11): only real play makes a game
// Playing, so estimated history and assumed hours (an Xbox 360 game turned on days ago) never do;
// and "Played today" / "yesterday" are calendar days where the person is, not 24-hour spans.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { statusSuggestions } from '../../src/services/statussuggest.js';
import { startApp, clock, guardNetwork, restoreNetwork, DAY } from './helpers/sessions-stats-harness.js';

const NOW = new Date(2026, 11, 10, 15).getTime(); // 3 PM
const at = (dayOffset, h, m = 0) => { const d = new Date(NOW); d.setDate(d.getDate() + dayOffset); d.setHours(h, m, 0, 0); return d.getTime(); };

describe('suggested statuses: what counts as playing lately', () => {
  let h; let acc; const gid = {}; const eid = {};
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    acc = await h.post('/accounts', { platform: 'custom', name: 'Shelf', config: {} });
    await h.post(`/accounts/${acc.id}/report`, { games: [
      { id: 'old', title: 'Old With Estimate', playtime_minutes: 600, last_played_at: NOW - 400 * DAY },
      { id: 'night', title: 'Last Night', playtime_minutes: 120, last_played_at: at(-1, 21, 32) },
      { id: 'morning', title: 'This Morning', playtime_minutes: 90, last_played_at: at(0, 9) },
      { id: 'logged', title: 'Logged By Hand', playtime_minutes: 200, last_played_at: NOW - 300 * DAY },
    ] });
    for (const r of h.db.prepare('SELECT id, game_id, ext_id FROM entries WHERE account_id = ?').all(acc.id)) { gid[r.ext_id] = r.game_id; eid[r.ext_id] = r.id; }
    // history that ends two days ago, but is estimated or assumed: not play anyone saw
    const ins = h.db.prepare('INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    ins.run(eid.old, 'inferred', 'estimate', 300, NOW - 30 * DAY, NOW - 2 * DAY, NOW - 2 * DAY);
    ins.run(eid.old, 'inferred', 'baseline', 300, null, NOW - 2 * DAY, NOW - 2 * DAY);
    // a session you logged yourself four days ago is play
    ins.run(eid.logged, 'manual', 'play', 60, null, null, NOW - 4 * DAY);
    h.db.prepare('UPDATE sessions SET started_at = ?, ended_at = ? WHERE entry_id = ? AND kind = ?').run(NOW - 4 * DAY - 3_600_000, NOW - 4 * DAY, eid.logged, 'play');
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('estimated and baseline history that ends lately does not make a game Playing', () => {
    const r = statusSuggestions(h.db, { now: NOW });
    assert.ok(!r.items.some((x) => x.title === 'Old With Estimate' && x.status === 'playing'), JSON.stringify(r.items));
  });

  test('a session you logged does', () => {
    const x = statusSuggestions(h.db, { now: NOW }).items.find((i) => i.title === 'Logged By Hand');
    assert.deepEqual([x?.status, x?.why], ['playing', 'Played 4 days ago']);
  });

  test('9:32 PM yesterday is "yesterday" and 9 AM today is "today", whatever the hours between', () => {
    const by = Object.fromEntries(statusSuggestions(h.db, { now: NOW }).items.map((i) => [i.title, i.why]));
    assert.equal(by['Last Night'], 'Played yesterday');
    assert.equal(by['This Morning'], 'Played today');
    // and just after midnight, last night's 11 PM is yesterday too
    const r = statusSuggestions(h.db, { now: at(1, 0, 20) });
    assert.equal(Object.fromEntries(r.items.map((i) => [i.title, i.why]))['This Morning'], 'Played yesterday');
  });
});
