// Games played long ago, on the game page's engine side: the finish forecast and the story must
// say how long a game has really been quiet (not "four weeks" for a game last played in 2013),
// and say when the hours it rests on are assumed from achievements.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';

const NOW = local(2026, 12, 8, 15);
const meta = (h, id, main, extra = null, complete = null) => h.db.prepare("INSERT OR REPLACE INTO game_meta(game_id, igdb_id, matched_by, ttb_main, ttb_extra, ttb_complete, fetched_at) VALUES (?, ?, 'title', ?, ?, ?, 1)").run(id, 9000 + id, main, extra, complete);

describe('the finish forecast of a game played long ago', () => {
  let h; const id = {};
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    // played two months ago, not since
    id.months = await addGame(h, 'Months Ago'); meta(h, id.months, 1800);
    await logSession(h, id.months, local(2026, 9, 20, 20), 240);
    // played a month ago: still "the last four weeks" (a day or two either side reads the same)
    id.weeks = await addGame(h, 'Weeks Ago'); meta(h, id.weeks, 1800);
    await logSession(h, id.weeks, local(2026, 11, 6, 14), 60);
    // typed history from 2013, never since
    id.old = await addGame(h, 'Played In 2013'); meta(h, id.old, 1900);
    await h.post(`/games/${id.old}/playthroughs`, { platform: 'xbox360', first_played_at: '2013-10-01', last_played_at: '2013-10-28', minutes: 600, separate: true });
    // an Xbox 360 game: hours assumed from its unlocks in 2013, nothing since
    const { db } = h;
    const acc = Number(db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('xbox', 'Xbox', 0, 0)").run().lastInsertRowid);
    const g = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, ?, ?)').run('Diablo Like', 'diablo like', NOW, NOW).lastInsertRowid);
    const e = Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at) VALUES (?, ?, 'xbox', 'd3', 'Diablo Like', 0, ?, ?)").run(acc, g, NOW, local(2013, 10, 20, 22)).lastInsertRowid);
    const ach = db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)');
    for (let i = 0; i < 45; i++) ach.run(e, `a${i}`, `A${i}`, i < 7 ? 1 : 0, i < 7 ? local(2013, 10, 10 + i, 21) : null);
    meta(h, g, 1920, 3600, 5700);
    id.assumed = g;
    await h.put('/settings', { assumed_hours: true });
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('says when it was last played and how long ago, not "four weeks"', async () => {
    const w = await h.get(`/games/${id.weeks}/forecast`);
    assert.deepEqual([w.state, w.last_played_day, w.idle_days, w.quiet], ['idle', '2026-11-06', 32, 'Not played in the last four weeks.']);
    const m = await h.get(`/games/${id.months}/forecast`);
    assert.deepEqual([m.state, m.last_played_day, m.idle_days, m.quiet], ['idle', '2026-09-21', 78, 'Not played for about 3 months.']);
    assert.equal(m.text, 'About 26h left of 30h typical. Not played for about 3 months.');
    const o = await h.get(`/games/${id.old}/forecast`);
    assert.deepEqual([o.state, o.last_played_day.slice(0, 7), o.quiet], ['idle', '2013-10', 'Not played since 2013.']);
    assert.ok(o.idle_days > 4700, String(o.idle_days));
    assert.equal(o.text, 'About 21h 40m left of 31h 40m typical. Not played since 2013.');
  });

  test('hours assumed from achievements are said to be assumed', async () => {
    const a = await h.get(`/games/${id.assumed}/forecast`);
    assert.ok(a.available, JSON.stringify(a));
    assert.equal(a.assumed_minutes, a.played_minutes, 'every minute played is assumed');
    assert.ok(a.assumed_minutes > 0);
    assert.equal(a.quiet, 'Not played since 2013.');
    assert.match(a.text, /Not played since 2013\. The time played is assumed from its achievements\.$/);
    // a game you played yourself says nothing of the kind
    assert.equal((await h.get(`/games/${id.old}/forecast`)).assumed_minutes, 0);
  });

  test('a time you played it, with hours, replaces the hours assumed from achievements (and Undo brings them back)', async () => {
    const assumed = () => h.db.prepare("SELECT id, playtime_min FROM entries WHERE game_id = ? AND account_id IS NULL AND ext_id LIKE 'assumed:%'").all(id.assumed);
    const total = async () => (await h.get(`/games/${id.assumed}`)).summary.total_minutes;
    const before = await total();
    const guess = assumed()[0].playtime_min;
    assert.ok(guess > 0 && before >= guess);
    const body = { platform: 'xbox360', first_played_at: '2013-10-01', last_played_at: '2013-10-31', minutes: 1800 };
    // the preview says so: the total goes up by what was typed less the guess
    const dry = await h.post(`/games/${id.assumed}/playthroughs?dry_run=true`, body);
    assert.equal(dry.effect.total.after - dry.effect.total.before, 1800 - guess, JSON.stringify(dry.effect));
    const made = await h.post(`/games/${id.assumed}/playthroughs`, body);
    assert.deepEqual(assumed(), [], 'the guess is gone');
    assert.equal(await total(), before - guess + 1800);
    // and a later reconcile (a sync, the setting) does not bring it back
    await h.put('/settings', { assumed_hours: false }); await h.put('/settings', { assumed_hours: true });
    assert.deepEqual(assumed(), []);
    await h.post(`/changes/${made.change.id}/undo`, {});
    assert.equal(assumed().length, 1, 'Undo restores the guess');
    assert.equal(await total(), before);
  });

  test('keep_assumed: the hours you give count beside the guess, and a later reconcile keeps it', async () => {
    const assumed = () => h.db.prepare("SELECT id, playtime_min FROM entries WHERE game_id = ? AND account_id IS NULL AND ext_id LIKE 'assumed:%'").all(id.assumed);
    const total = async () => (await h.get(`/games/${id.assumed}`)).summary.total_minutes;
    const before = await total();
    assert.equal(assumed().length, 1);
    const body = { platform: 'pc', year: 2015, minutes: 600, separate: true, keep_assumed: true };
    const dry = await h.post(`/games/${id.assumed}/playthroughs?dry_run=true`, body);
    assert.equal(dry.effect.total.after - dry.effect.total.before, 600);
    const made = await h.post(`/games/${id.assumed}/playthroughs`, body);
    assert.equal(assumed().length, 1, 'the guess stays');
    assert.equal(await total(), before + 600);
    await h.put('/settings', { assumed_hours: false }); await h.put('/settings', { assumed_hours: true });
    assert.equal(assumed().length, 1, 'and stays after the setting is turned off and on');
    await h.post(`/changes/${made.change.id}/undo`, {});
    assert.equal(await total(), before);
  });

  test('the story agrees: quiet since 2013, in years', async () => {
    const g = await h.get(`/games/${id.assumed}`);
    const now = g.story.chapters.find((c) => c.id === 'now');
    assert.ok(now, JSON.stringify(g.story.chapters.map((c) => c.id)));
    assert.match(JSON.stringify(now.parts), /quiet since/);
    assert.match(JSON.stringify(now.parts), /13 years/);
  });
});
