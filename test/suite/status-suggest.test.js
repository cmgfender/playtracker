// Suggested statuses (services/statussuggest.js, GET /statuses/suggestions and its apply): a new
// library has no status on any game, so these say what the platforms already show. Nothing is
// stored until accepted; accepting is one undoable fix; a suggestion turned down is not made again;
// a game whose status was set meanwhile is never overwritten.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { storeAchievements, ACH_VERSION } from '../../src/services/achievements.js';
import { statusSuggestions, PLAYING_DAYS } from '../../src/services/statussuggest.js';
import { startApp, clock, guardNetwork, restoreNetwork, DAY } from './helpers/sessions-stats-harness.js';

const NOW = new Date(2026, 11, 10, 15).getTime();

describe('suggested statuses', () => {
  let h; let acc; const id = {};
  const status = (g) => ({ ...h.db.prepare('SELECT status, completed_on, beaten_on, started_on FROM games WHERE id = ?').get(g) });
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    acc = await h.post('/accounts', { platform: 'custom', name: 'Shelf', config: {} });
    await h.post(`/accounts/${acc.id}/report`, { games: [
      { id: 'never', title: 'Never Touched', playtime_minutes: 0 },
      { id: 'recent', title: 'Lately', playtime_minutes: 300, last_played_at: NOW - 2 * DAY },
      { id: 'old', title: 'Long Ago', playtime_minutes: 900, last_played_at: NOW - 200 * DAY },
      { id: 'edge', title: 'Edge Of Lately', playtime_minutes: 60, last_played_at: NOW - (PLAYING_DAYS + 1) * DAY },
      { id: 'plat', title: 'Every Trophy', playtime_minutes: 2400, last_played_at: NOW - 3 * DAY },
      { id: 'set', title: 'Already Marked', playtime_minutes: 100, last_played_at: NOW - DAY },
      { id: 'hid', title: 'Hidden Away', playtime_minutes: 0 },
      { id: 'part', title: 'Half Done', playtime_minutes: 500, last_played_at: NOW - 100 * DAY },
    ] });
    for (const r of h.db.prepare('SELECT game_id, ext_id FROM entries WHERE account_id = ?').all(acc.id)) id[r.ext_id] = r.game_id;
    const entry = (ext) => h.db.prepare('SELECT id FROM entries WHERE account_id = ? AND ext_id = ?').get(acc.id, ext).id;
    const ach = (ext, unlocked) => {
      const e = entry(ext);
      storeAchievements(h.db, e, [
        { id: 'a', name: 'A', unlocked: true, unlocked_at: NOW - 40 * DAY },
        { id: 'b', name: 'B', unlocked, unlocked_at: unlocked ? NOW - 35 * DAY : null },
      ], { complete: true });
      h.db.prepare('UPDATE entries SET ach_v = ?, ach_at = ? WHERE id = ?').run(ACH_VERSION, NOW, e);
    };
    ach('plat', true);
    ach('part', false);
    h.db.prepare("UPDATE games SET status = 'beaten' WHERE id = ?").run(id.set);
    h.db.prepare('UPDATE games SET hidden = 1 WHERE id = ?').run(id.hid);
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('every achievement -> Completed (even when played lately); played in 3 weeks -> Playing; owned, never played -> Backlog; nothing else', async () => {
    const r = await h.get('/statuses/suggestions');
    const by = Object.fromEntries(r.items.map((x) => [x.title, [x.status, x.why]]));
    assert.deepEqual(by, {
      'Every Trophy': ['completed', 'Every achievement unlocked (2)'],
      Lately: ['playing', 'Played 2 days ago'],
      'Never Touched': ['backlog', 'Owned, never played'],
    });
    assert.deepEqual(r.counts, { completed: 1, playing: 1, backlog: 1 });
    assert.equal(r.total, 3);
    // asking changes nothing
    for (const g of [id.plat, id.recent, id.never]) assert.equal(status(g).status, 'unset');
  });

  test('a dry run changes nothing and says what would', async () => {
    const r = await h.post('/statuses/suggestions/apply?dry_run=true', { items: [{ game_id: id.recent, status: 'playing' }] });
    assert.equal(r.dry_run, true);
    assert.match(r.label, /1 game/);
    assert.equal(status(id.recent).status, 'unset');
  });

  test('refused: a status it never suggests, a bad id, nothing at all', async () => {
    assert.equal((await h.call('POST', '/statuses/suggestions/apply', { items: [{ game_id: id.recent, status: 'beaten' }] })).status, 400);
    assert.equal((await h.call('POST', '/statuses/suggestions/apply', { items: [{ game_id: 'x', status: 'playing' }] })).status, 400);
    assert.equal((await h.call('POST', '/statuses/suggestions/apply', { items: [] })).status, 400);
    assert.equal((await h.call('POST', '/statuses/suggestions/apply', {})).status, 400);
  });

  test('accepting sets only what is still suggested, stamps no date, turns down the rest for good, and one Undo takes it all back', async () => {
    const r = await h.post('/statuses/suggestions/apply', {
      items: [
        { game_id: id.plat, status: 'completed' },
        { game_id: id.recent, status: 'playing' },
        { game_id: id.set, status: 'playing' }, // set to Beaten meanwhile: never overwritten
        { game_id: id.old, status: 'backlog' }, // never suggested: ignored
      ],
      skip: [{ game_id: id.never, status: 'backlog' }],
    });
    assert.equal(r.count, 2);
    assert.equal(r.skipped, 1);
    assert.ok(r.change?.can_undo, 'an undoable fix');
    assert.deepEqual(status(id.plat), { status: 'completed', completed_on: null, beaten_on: null, started_on: null }, 'no date: its last unlock is the day it counts');
    assert.equal(status(id.recent).status, 'playing');
    assert.equal(status(id.set).status, 'beaten');
    assert.equal(status(id.old).status, 'unset');
    assert.equal(status(id.never).status, 'unset');
    assert.equal((await h.get('/statuses/suggestions')).total, 0, 'the turned-down Backlog is not suggested again');
    // the finished game counts in its year by its last unlock
    const yr = new Date(NOW - 35 * DAY).getFullYear();
    const w = await h.get(`/stats/year/${yr}`);
    assert.ok(w.finished_list.some((x) => x.title === 'Every Trophy'), 'Year in review counts it, on its last unlock');
    await h.post(`/changes/${r.change.id}/undo`);
    assert.equal(status(id.plat).status, 'unset');
    assert.equal(status(id.recent).status, 'unset');
    assert.equal(status(id.set).status, 'beaten', 'undo leaves what it did not change');
    assert.equal((await h.get('/statuses/suggestions')).total, 3, 'after Undo the turned-down one is suggested again');
  });

  test('the service on its own: a hidden game, a game you set, and a time in the future are never suggested', () => {
    const r = statusSuggestions(h.db, { now: NOW });
    const titles = r.items.map((x) => x.title);
    assert.ok(!titles.includes('Hidden Away'));
    assert.ok(!titles.includes('Already Marked'));
    h.db.prepare('UPDATE entries SET last_played_at = ? WHERE game_id = ?').run(NOW + 30 * DAY, id.old);
    assert.ok(!statusSuggestions(h.db, { now: NOW }).items.some((x) => x.title === 'Long Ago'), 'a clock from the future is not "played lately"');
  });
});
