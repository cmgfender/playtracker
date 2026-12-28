// What a game's story and forecast say of games that are not the usual tracked one: never started,
// played with no time on record, hours typed by hand, hours with no date, one achievement, a small year.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';

const NOW = local(2026, 3, 18, 15);
const text = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.t ?? p.b ?? `<${p.d}:${p.p}>`)).join('');

describe('a game page says only what is known of the game', () => {
  let h;
  before(async () => { guardNetwork(); clock.install(NOW); h = await startApp(); });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });
  const typical = (id, minutes) => h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, ttb_main, fetched_at) VALUES (?, ?, 'title', ?, 0)").run(id, 1000 + id, minutes);
  const story = async (id) => (await h.get(`/games/${id}`)).story;
  const chapter = (s, cid) => { const c = s.chapters.find((x) => x.id === cid); return c ? text(c.parts) : null; };
  let account;
  /** A copy on a synced account, with its hours, those with no date, and its unlocks. */
  const synced = async (title, { minutes = 0, undated = 0, unlocks = [], total = unlocks.length, last = null } = {}) => {
    const id = await addGame(h, title);
    account ??= Number(h.db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('xbox', 'Xbox', 0, 0)").run().lastInsertRowid);
    h.db.prepare('DELETE FROM entries WHERE game_id = ?').run(id);
    const e = Number(h.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at, last_played_at) VALUES (?, ?, 'xbox', ?, ?, ?, ?, ?, ?)").run(account, id, `x${id}`, title, minutes, undated, NOW, last).lastInsertRowid);
    const put = h.db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)');
    for (let i = 0; i < total; i++) put.run(e, `a${i}`, `A${i}`, i < unlocks.length ? 1 : 0, unlocks[i] ?? null);
    h.inst.app.rebuildRollups();
    return { id, e };
  };

  test('never started: the forecast says so, not "not played in the last four weeks"', async () => {
    const id = await addGame(h, 'Untouched'); typical(id, 480);
    const f = await h.get(`/games/${id}/forecast`);
    assert.deepEqual([f.state, f.played_minutes, f.quiet, f.text], ['idle', 0, 'Not started.', 'Not started: about 8h typical.']);
  });

  test('played for a time nobody knows: no forecast from 0 minutes', async () => {
    const { id } = await synced('Old 360 Game', { unlocks: [local(2009, 11, 20, 20), local(2010, 1, 30, 20)], total: 50, last: local(2010, 2, 1, 20) });
    typical(id, 1140);
    assert.deepEqual(await h.get(`/games/${id}/forecast`), { available: false, reason: 'no_time', game_id: id });
    const remembered = await addGame(h, 'GoldenEye'); typical(remembered, 540);
    assert.equal((await h.get(`/games/${remembered}/forecast`)).available, true);
    await h.post(`/games/${remembered}/playthroughs`, { platform: 'n64', year: 1998 });
    assert.equal((await h.get(`/games/${remembered}/forecast`)).reason, 'no_time');
  });

  test('hours typed by hand are not called the platform\'s', async () => {
    const id = await addGame(h, 'Final Fantasy VII');
    await h.post(`/games/${id}/playthroughs`, { platform: 'ps1', year: 1998, minutes: 3600 });
    const said = chapter(await story(id), 'played');
    assert.match(said, /When they fell is estimated\.$/);
    assert.doesNotMatch(said, /platform/);
  });

  test('its one achievement; last played "in" a month', async () => {
    const { id, e } = await synced('One Trophy', { minutes: 90, unlocks: [local(2025, 12, 1, 20)] });
    h.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at) VALUES (?, 'sync', 'play', 90, ?, ?, ?, ?, 0)")
      .run(e, local(2025, 12, 1, 19), local(2025, 12, 1, 21), local(2025, 12, 1, 19), local(2025, 12, 1, 20, 30));
    h.inst.app.rebuildRollups();
    const s = await story(id);
    assert.match(chapter(s, 'left'), /^Its one achievement is yours\./);
    assert.equal(chapter(s, 'now'), 'You finished it. You last played it in <2025-12-01:month>, 3 months ago.');
  });

  test('hours with no date came before the first day known: that day is not when it was first played', async () => {
    const { id, e } = await synced('Truck Simulator', { minutes: 30_090, undated: 30_000 });
    h.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at) VALUES (?, 'sync', 'play', 90, ?, ?, ?, ?, 0)")
      .run(e, local(2026, 3, 1, 19), local(2026, 3, 1, 21), local(2026, 3, 1, 19), local(2026, 3, 1, 20, 30));
    h.inst.app.rebuildRollups();
    assert.equal(chapter(await story(id), 'began'), 'The first play with a date is <2026-03-01:day>. 500 hours came at some time before it.');
  });

  test('the least played game of a small year is given no place in it', async () => {
    const ids = [];
    for (const [i, m] of [400, 300, 200, 100].entries()) { const g = await addGame(h, `Of 2019, ${i}`); await logSession(h, g, local(2019, 5, 2 + i, 12), m); ids.push(g); }
    const places = [];
    for (const g of ids) places.push((await story(g)).standing.years.map((y) => y.rank));
    assert.deepEqual(places, [[1], [2], [], []]);
  });
});
