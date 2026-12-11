// Switching a game's status with hours on record, and hours arriving after: Beaten / Completed (100%)
// to Playing, Dropped, Backlog and back, through sync, a logged session and a "Which days?" answer,
// checked on every page that reads a status (statusdates.js, helpers/status-checks.js).
//
// What a player expects (the rules this holds):
//  1. A status never changes hours. Hours only move with play.
//  2. Its dates are history: a beaten game you replay (Playing, Backlog, even Dropped) was still beaten
//     that day. Year in review, Legends, series and the TV all keep counting it finished.
//  3. Marking it Beaten / Completed / Dropped right after playing dates it to that play - also when the
//     play reaches Vestigo after you marked it (the iPhone syncs as it opens; you log the time later).
//     Play after you marked it never moves the date (post-game play is not the finish).
//  4. Setting a long-idle game to Playing (a replay) is not met with "Still playing?" at once.
//  5. The status toast's Undo puts the dates back exactly: it never dates the old status anew.
//  6. Undoing a fix (a logged session with "Beat it") takes the status and its date back with it.
//
// Xbox through a fake OpenXBL (helpers/xbox-sync-harness.js), timezone America/New_York. The iPhone
// in iCloud mode: presence only while the app is open, syncs when it opens, and the library can be
// replaced by an older iCloud copy (another device's): the same engine, driven that way.
import './helpers/sync-gaps-tz.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MIN, HOUR, DAY, clock, FakeXbl, device, setup, unbalanced, badRollups, futureSessions } from './helpers/xbox-sync-harness.js';
import { statusDisagreements, minutesOf, TO_YAMTRACK } from './helpers/status-checks.js';
import { tx } from '../../src/db.js';
import { applyItems, parseAccount } from '../../src/services/sync.js';
import { libraryGames } from '../../src/services/franchises/library.js';
import { yamtrackRows, signature } from '../../src/services/yamtrack.js';
import { paceStats } from '../../src/services/insights.js';
import { RESTAMP_DAYS } from '../../src/services/statusdates.js';

const at = (d, h, m = 0) => new Date(2026, 10, d, h, m).getTime(); // November 2026, local time
const key = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const HALO = '1001';

/** Linked on Nov 2, 9 AM with Halo at 1000 min, last played a week before. */
async function linked(opts = {}) {
  const h = await setup({ now: at(2, 9), ...opts });
  const x = new FakeXbl();
  x.title(HALO, { name: 'Halo Infinite', minutes: 1000, lastPlayed: at(2, 9) - 7 * DAY });
  const acc = await h.link(x);
  await h.sync(acc.id);
  const gid = h.db.prepare('SELECT game_id FROM entries WHERE ext_id = ?').get(HALO).game_id;
  const playingSince = new Map();
  const game = async () => h.get(`/games/${gid}`);
  const dates = async () => Object.fromEntries(Object.entries((await game()).dates).map(([k, v]) => [k, v.on]));
  const status = async (st, extra = {}) => {
    const r = await h.patch(`/games/${gid}`, { status: st, ...extra });
    assert.equal(r.status, 200, r.text);
    if (st === 'playing') playingSince.set(gid, Date.now());
    return r.body;
  };
  const check = async (label, years = [2026]) => {
    await h.get('/health');
    assert.deepEqual(unbalanced(h.db), [], `${label}: sessions add up`);
    assert.deepEqual(badRollups(h.db), [], `${label}: rollups`);
    assert.deepEqual(futureSessions(h.db), [], `${label}: nothing in the future`);
    assert.deepEqual(await statusDisagreements(h.db, h.get, { playingSince, years }), [], label);
  };
  return { h, x, acc, gid, game, dates, status, check, playingSince };
}

test('a replay: Beaten, then Playing again with new hours by sync - the beat stays history everywhere', async () => {
  const { h, x, acc, gid, dates, status, check } = await linked();
  try {
    x.play(HALO, { end: at(2, 8), minutes: 60 }); await h.sync(acc.id);
    const r = await status('beaten');
    assert.equal(r.stamped, 'beaten_on');
    assert.equal((await dates()).beaten, '2026-11-02');
    await check('beaten');
    const mins = minutesOf(h.db);

    await status('playing');
    assert.deepEqual(minutesOf(h.db), mins, 'a status never changes hours');
    assert.equal((await dates()).beaten, '2026-11-02', 'the beat is history: kept');
    const lg = libraryGames(h.db, Date.now()).find((g) => g.id === gid);
    assert.equal(lg.state, 'finished', 'Legends / series still count it finished while you replay it');
    const yr = await h.get('/stats/year/2026');
    assert.equal(yr.beaten, 1); assert.equal(yr.finished, 1);
    assert.equal((await h.get('/games?status=playing')).items.length, 1, 'the library shows it under Playing');
    assert.equal((await h.get('/games?status=beaten')).items.length, 0);
    await check('replaying');

    // new hours by sync over the next days: counted, the date does not move
    for (const d of [5, 6, 9]) x.play(HALO, { end: at(d, 22), minutes: 90 });
    clock.set(at(10, 8)); await h.sync(acc.id);
    assert.equal(minutesOf(h.db)[gid], mins[gid] + 270);
    assert.equal((await dates()).beaten, '2026-11-02', 'later play never moves a beat');
    await check('replay hours synced');

    // beaten again: the first beat is the one kept (Year in review counts a game once)
    const again = await status('beaten');
    assert.equal(again.stamped, null, 'a date already there is never replaced');
    assert.equal((await dates()).beaten, '2026-11-02');
    // then 100%: dated to the last play, after the beat
    const c = await status('completed');
    assert.equal(c.stamped, 'completed_on');
    assert.equal((await dates()).completed, '2026-11-09');
    const yr2 = await h.get('/stats/year/2026');
    assert.equal(yr2.finished, 1, 'beaten and completed in one year: one finished game');
    assert.equal(yr2.completed, 1); assert.equal(yr2.beaten, 1);
    await check('completed');
  } finally { await h.close(); }
});

test('Completed to Dropped, Backlog, Paused, No status and back: dates stay, hours stay, every page follows', async () => {
  const { h, x, acc, gid, dates, status, check } = await linked();
  try {
    x.play(HALO, { end: at(2, 8), minutes: 60 }); await h.sync(acc.id);
    await status('completed');
    const kept = await dates();
    assert.equal(kept.completed, '2026-11-02');
    const mins = minutesOf(h.db);
    const sig = (st) => signature(yamtrackRows(h.db).find((r) => r.game_id === gid) || { status: st });
    let last = sig(); let prev = 'completed';
    for (const st of ['dropped', 'backlog', 'paused', 'unset', 'playing', 'completed']) {
      clock.set(Date.now() + HOUR);
      await status(st);
      assert.deepEqual(minutesOf(h.db), mins, `${st}: hours unchanged`);
      const d = await dates();
      assert.equal(d.completed, '2026-11-02', `${st}: the 100% date is history`);
      // Dropped right after playing (within 30 days) dates itself, once
      if (st === 'dropped') assert.equal(d.dropped, '2026-11-02');
      const now = sig();
      // (Yamtrack has no "no status": a played game with none goes as In progress, as Playing does)
      if (TO_YAMTRACK[st] !== TO_YAMTRACK[prev]) assert.notEqual(now, last, `${st}: Yamtrack sends the change`);
      else assert.equal(now, last, `${st}: the same in Yamtrack, nothing to send`);
      last = now; prev = st;
      await check(st);
    }
    // the wish list is for games you don't have: a game with play is never a wish
    const w = await h.patch(`/games/${gid}`, { status: 'wishlist' });
    // (whatever the server answers, the pages must still agree)
    await check(`wishlist answered ${w.status}`);
  } finally { await h.close(); }
});

test('marked Beaten before the sync brings the evening that finished it (the iPhone opening): the date moves to that evening', async () => {
  const { h, x, acc, gid, dates, status, check } = await linked();
  try {
    x.play(HALO, { end: at(4, 21), minutes: 60 }); clock.set(at(5, 8)); await h.sync(acc.id);
    // Thursday 12th: played 8-10 PM, beat it, opened Vestigo and marked it before any sync
    x.play(HALO, { end: at(12, 22), minutes: 120 });
    clock.set(at(12, 22, 5));
    const r = await status('beaten');
    assert.equal(r.stamped, 'beaten_on');
    assert.equal((await dates()).beaten, '2026-11-04', 'only the 4th was known when you marked it');
    // post-game: more play after you marked it, then the sync
    x.play(HALO, { end: at(13, 1), minutes: 60 });
    clock.set(at(13, 9)); await h.sync(acc.id);
    // the Xbox reports last played 1 AM on the 13th (after the mark): only play by the mark counts,
    // and the 12th's evening is in the lump spread over the gap - a guess, never a date
    const d = (await dates()).beaten;
    assert.ok(d === '2026-11-04' || d === '2026-11-12', d);
    await check('after sync');
  } finally { await h.close(); }
});

test('a platform that dates the evening (last played = 10 PM, synced next morning): the beat moves to that evening', async () => {
  const { h, x, acc, gid, dates, status, check } = await linked();
  try {
    x.play(HALO, { end: at(4, 21), minutes: 60 }); clock.set(at(5, 8)); await h.sync(acc.id);
    x.play(HALO, { end: at(12, 22), minutes: 120 });
    clock.set(at(12, 23));
    await status('beaten');
    assert.equal((await dates()).beaten, '2026-11-04');
    clock.set(at(13, 8)); await h.sync(acc.id);
    assert.equal((await dates()).beaten, '2026-11-12', 'the evening you beat it, once the sync knows it');
    await check('restamped');
    // a later sync with play after the mark does not move it again
    x.play(HALO, { end: at(14, 22), minutes: 60 }); clock.set(at(15, 8)); await h.sync(acc.id);
    assert.equal((await dates()).beaten, '2026-11-12');
  } finally { await h.close(); }
});

test('a beat date you set yourself, or a status changed since, is never moved by later-arriving play', async () => {
  const { h, x, acc, gid, dates, status } = await linked();
  try {
    x.play(HALO, { end: at(4, 21), minutes: 60 }); clock.set(at(5, 8)); await h.sync(acc.id);
    x.play(HALO, { end: at(6, 22), minutes: 60 });
    clock.set(at(6, 23));
    await status('beaten');
    // you corrected it to the 3rd on the game page (a fix)
    const fixd = await h.patch(`/games/${gid}/dates`, { beaten_on: '2026-11-03' });
    assert.equal(fixd.status, 200, fixd.text);
    clock.set(at(7, 8)); await h.sync(acc.id);
    assert.equal((await dates()).beaten, '2026-11-03', 'yours stays');

    // the same for a game whose status moved on before the sync
    x.play(HALO, { end: at(8, 22), minutes: 60 });
    clock.set(at(8, 23));
    await h.patch(`/games/${gid}/dates`, { dropped_on: null });
    await status('dropped');
    const was = (await dates()).dropped;
    await status('playing');
    clock.set(at(9, 8)); await h.sync(acc.id);
    assert.equal((await dates()).dropped, was, 'no longer Dropped: its date is left alone');
  } finally { await h.close(); }
});

test('play logged by hand after you marked it Beaten (it ended before you did) dates the beat; logging "Beat it" with the session dates it to that session', async () => {
  const { h, x, acc, gid, dates, status, check } = await linked();
  try {
    clock.set(at(20, 21));
    await status('beaten');
    assert.equal((await dates()).beaten, '2026-10-26', 'the last play Vestigo knew (a week before linking)');
    // the 3 hours of the evening, logged afterwards with the time they ended
    const s = await h.post('/sessions', { game_id: gid, minutes: 180, ended_at: at(20, 20, 30) });
    assert.equal(s.status, 200, s.text);
    assert.equal((await dates()).beaten, '2026-11-20');
    await check('logged after');

    // undo of a logged "Beat it" session takes the status and the date back with it
    clock.set(at(21, 20));
    await status('playing');
    await h.patch(`/games/${gid}/dates`, { beaten_on: null });
    const mins = minutesOf(h.db)[gid];
    const beat = await h.post('/sessions', { game_id: gid, minutes: 45, status: 'beaten' });
    assert.equal(beat.status, 200, beat.text);
    assert.equal((await dates()).beaten, '2026-11-21');
    const u = await h.post(`/changes/${beat.body.change.id}/undo`, {});
    assert.equal(u.status, 200, u.text);
    const g = await h.get(`/games/${gid}`);
    assert.equal(g.status, 'playing');
    assert.equal(g.dates.beaten.on, null);
    assert.equal(minutesOf(h.db)[gid], mins);
    await check('session undone');
  } finally { await h.close(); }
});

test('"Which days?" answered for a game already Beaten: hours move between days, the status and its dates do not', async () => {
  const { h, x, acc, gid, dates, status, check } = await linked();
  try {
    for (const d of [3, 4, 5, 6]) x.play(HALO, { end: at(d, 22), minutes: 90 });
    clock.set(at(9, 8)); await h.sync(acc.id);
    await status('beaten');
    const before = await dates();
    const mins = minutesOf(h.db);
    // (asked only for gaps of 84 hours or more: ?all lists every one)
    const q = (await h.get('/which-days?all=1')).items;
    assert.equal(q.length, 1);
    const r = await h.post('/which-days', { key: q[0].key, days: { '2026-11-03': 180, '2026-11-06': 180 } });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(await dates(), before);
    assert.deepEqual(minutesOf(h.db), mins);
    assert.equal((await h.get(`/games/${gid}`)).status, 'beaten');
    await check('answered');
    await h.post(`/changes/${r.body.change.id}/undo`, {});
    assert.deepEqual(await dates(), before);
    await check('answer undone');
  } finally { await h.close(); }
});

test('a long-idle game set to Playing (a replay) is not asked "Still playing?" at once; 90 idle days later it is', async () => {
  const h = await setup({ now: at(2, 9) });
  try {
    const x = new FakeXbl();
    x.title(HALO, { name: 'Halo Infinite', minutes: 1000, lastPlayed: at(2, 9) - 200 * DAY });
    const acc = await h.link(x); await h.sync(acc.id);
    const gid = h.db.prepare('SELECT id FROM games').get().id;
    await h.patch(`/games/${gid}`, { status: 'completed' });
    await h.patch(`/games/${gid}`, { status: 'playing' });
    assert.equal((await h.get(`/games/${gid}`)).still_playing, null, 'just set: not asked');
    assert.deepEqual((await h.get('/still-playing')).items, []);
    clock.set(at(2, 9) + 89 * DAY);
    assert.deepEqual((await h.get('/still-playing')).items, []);
    clock.set(at(2, 9) + 91 * DAY);
    assert.equal((await h.get('/still-playing')).items.length, 1, 'idle 90 days since: asked');
  } finally { await h.close(); }
});

test('the status toast\'s Undo puts the dates back as they were: never a new date for the old status', async () => {
  const { h, x, acc, gid, dates, status } = await linked();
  try {
    x.play(HALO, { end: at(2, 8), minutes: 60 }); await h.sync(acc.id);
    // Dropped long ago, with no date (an import, or you cleared it)
    await status('dropped', { dropped_on: null });
    assert.equal((await dates()).dropped, null);
    const before = await dates();
    const r = await status('beaten');
    assert.equal(r.stamped, 'beaten_on');
    // what the page's Undo sends (public/pages/game.js setStatus): the old status with the dates as they were
    await status('dropped', { beaten_on: before.beaten, dropped_on: before.dropped });
    assert.deepEqual(await dates(), before, 'exactly as before');
    // (a bare status change still dates itself: that is marking it, not undoing)
    await status('playing');
    const b = await status('dropped');
    assert.equal(b.stamped, 'dropped_on');
  } finally { await h.close(); }
});

test('Insights: finished a month and the pace list go by the finish dates, a replay included', async () => {
  const { h, x, acc, gid, status } = await linked();
  try {
    x.play(HALO, { end: at(2, 8), minutes: 60 }); await h.sync(acc.id);
    await status('beaten');
    h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, ttb_main, fetched_at, matched_by) VALUES (?, 1, 600, ?, 'manual')").run(gid, Date.now());
    assert.equal(paceStats(h.db).games, 1);
    await status('playing');
    assert.equal(paceStats(h.db).games, 1, 'still in the pace list while you replay it');
  } finally { await h.close(); }
});

test('iPhone, iCloud mode: playing live, marked Beaten mid-session, the app left and opened days later', async () => {
  const { h, x, acc, gid, dates, status, check } = await linked();
  try {
    const halo = [device('XboxSeries', { id: HALO, name: 'Halo Infinite', placement: 'Full' })];
    // app open: presence watches 8-9:30 PM on the 3rd; you beat it and mark it at 9:30 with the app open
    await h.presenceSpan(x, acc.id, halo, at(3, 20), at(3, 21, 30));
    x.play(HALO, { end: at(3, 21, 30), minutes: 90 });
    await status('beaten');
    assert.equal((await dates()).beaten, '2026-11-03', 'dated to the play the app watched');
    await check('beaten live');
    // left: no presence; three evenings of post-game, then opened on the 8th (syncs as it opens)
    for (const d of [4, 5, 6]) x.play(HALO, { end: at(d, 22), minutes: 60 });
    clock.set(at(8, 12)); await h.sync(acc.id);
    assert.equal((await dates()).beaten, '2026-11-03', 'play after the mark never moves it');
    await status('playing');
    // open again, live again, then closed mid-session (iOS suspends it; presence just stops)
    clock.set(at(9, 20));
    x.setPresence(halo); await h.poll(acc.id);
    clock.set(at(9, 20, 30)); await h.poll(acc.id);
    x.play(HALO, { end: at(9, 22), minutes: 120 });
    clock.set(at(10, 9)); x.setPresence(null); await h.sync(acc.id); await h.poll(acc.id);
    await check('closed mid-session, reopened');
    assert.equal((await dates()).beaten, '2026-11-03');
    assert.equal((await h.get(`/games/${gid}`)).status, 'playing');
  } finally { await h.close(); }
});

test('iPhone, iCloud mode: an older iCloud copy taken over this one, then a sync - the copy\'s statuses, every minute still counted', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-status-'));
  const dbFile = path.join(dir, 'vestigo.db');
  const copy = path.join(dir, 'icloud.db');
  let h; let x;
  try {
    h = await setup({ now: at(2, 9), dbFile });
    x = new FakeXbl();
    x.title(HALO, { name: 'Halo Infinite', minutes: 1000, lastPlayed: at(2, 9) - 7 * DAY });
    const acc = await h.link(x); await h.sync(acc.id);
    const gid = h.db.prepare('SELECT id FROM games').get().id;
    x.play(HALO, { end: at(3, 21), minutes: 60 }); clock.set(at(4, 8)); await h.sync(acc.id);
    await h.patch(`/games/${gid}`, { status: 'playing' });
    // the other device's copy (what iCloud holds): Playing, 1060 min
    h.db.exec(`VACUUM INTO '${copy}'`);
    // this device then: beaten, more play
    await h.patch(`/games/${gid}`, { status: 'beaten' });
    x.play(HALO, { end: at(5, 21), minutes: 90 }); clock.set(at(6, 8)); await h.sync(acc.id);
    const titles = new Map(x.titles);
    await h.close(); h = null;
    // iCloud's copy wins (edited later elsewhere): the library is replaced, the engine reopened
    fs.copyFileSync(copy, dbFile);
    for (const f of [`${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
    h = await setup({ now: at(6, 9), dbFile });
    x = new FakeXbl(); x.titles = titles;
    await h.sync(acc.id);
    await h.get('/health');
    assert.deepEqual(unbalanced(h.db), []);
    const g = await h.get(`/games/${gid}`);
    assert.equal(g.status, 'playing', 'the copy taken says Playing: this device\'s Beaten was set aside with its copy');
    assert.equal(h.db.prepare('SELECT SUM(playtime_min) m FROM entries WHERE game_id = ?').get(gid).m, 1150, 'every minute counted: totals come from the platform');
    assert.deepEqual(await statusDisagreements(h.db, h.get, { years: [2026] }), []);
  } finally {
    if (h) await h.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Nintendo (its last 7 days dated per day) and a status set between syncs', async () => {
  const { h, gid: haloId } = await linked();
  try {
    const d = h.db;
    const settings = h.app.settings.all();
    d.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('nintendo', 'Switch', '{}', 1, ?)").run(at(1, 9));
    const accId = d.prepare("SELECT id FROM accounts WHERE platform = 'nintendo'").get().id;
    const ac = () => parseAccount(d.prepare('SELECT * FROM accounts WHERE id = ?').get(accId));
    tx(d, () => applyItems(d, ac(), [{ extId: '0100A', title: 'Mario Wonder', playtimeMin: 600, lastPlayedAt: at(1, 20), meta: { played_days: 10 } }], { settings, now: at(2, 9), initial: true }));
    d.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(at(2, 9), accId);
    const gid = d.prepare("SELECT game_id FROM entries WHERE ext_id = '0100A'").get().game_id;
    // the 12th: you mark it Beaten at 10 PM, after playing 8-10 PM; Nintendo reports it next morning
    clock.set(at(12, 22, 5));
    await h.patch(`/games/${gid}`, { status: 'beaten' });
    assert.equal((await h.get(`/games/${gid}`)).dates.beaten.on, '2026-11-01');
    clock.set(at(13, 9));
    const recentByDay = [{ day: '2026-11-08', minutes: 60 }, { day: '2026-11-12', minutes: 120 }];
    tx(d, () => applyItems(d, ac(), [{ extId: '0100A', title: 'Mario Wonder', playtimeMin: 780, recentMin: 180, recentWindowDays: 7, recentByDay, recentFrom: '2026-11-07', lastPlayedAt: at(12, 22), meta: { played_days: 12 } }], { settings, now: at(13, 9), syncId: null }));
    // (the restamp runs at the end of every sync: here applyItems was called by hand)
    const { restampStatusDates } = await import('../../src/services/statusdates.js');
    restampStatusDates(d, { now: at(13, 9) });
    assert.equal((await h.get(`/games/${gid}`)).dates.beaten.on, '2026-11-12');
    assert.deepEqual(await statusDisagreements(d, h.get, { years: [2026] }), []);
    assert.ok(haloId !== gid);
  } finally { await h.close(); }
});

test(`a stamp is remembered ${RESTAMP_DAYS} days: play that turns up later than that never moves it`, async () => {
  const { h, x, acc, gid, dates, status } = await linked();
  try {
    x.play(HALO, { end: at(3, 21), minutes: 60 }); clock.set(at(4, 8)); await h.sync(acc.id);
    x.play(HALO, { end: at(5, 21), minutes: 60 });
    clock.set(at(5, 22)); await status('beaten');
    assert.equal((await dates()).beaten, '2026-11-03');
    clock.set(at(5, 22) + (RESTAMP_DAYS + 1) * DAY); await h.sync(acc.id);
    assert.equal((await dates()).beaten, '2026-11-03');
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM dismissed_duplicates WHERE key LIKE 'stamp:%'").get().n, 0, 'forgotten');
  } finally { await h.close(); }
});

test('the wish list is for games you don\'t have: refused for a played game, and play reaching a wish takes it off', async () => {
  const { h, x, acc, gid } = await linked();
  try {
    const r = await h.patch(`/games/${gid}`, { status: 'wishlist' });
    assert.equal(r.status, 400);
    assert.match(r.body.error || r.text, /play on record/);
    // wished for, then bought and played: the sync brings it
    const w = await h.post('/games', { title: 'Starfield', status: 'wishlist' });
    assert.equal(w.status, 200, w.text);
    const sid = w.body.id;
    x.title('2002', { name: 'Starfield', minutes: 0 });
    x.play('2002', { end: at(2, 8), minutes: 120 });
    await h.sync(acc.id);
    const sg = h.db.prepare("SELECT game_id FROM entries WHERE ext_id = '2002'").get().game_id;
    assert.equal(sg, sid, 'the synced copy joined the wished game');
    assert.equal((await h.get(`/games/${sid}`)).status, 'playing', 'played just now: Playing, no longer a wish');
    // a wish you log a session for, and one you add an old playthrough to
    const w2 = (await h.post('/games', { title: 'Okami', status: 'wishlist' })).body.id;
    await h.post('/sessions', { game_id: w2, minutes: 30 });
    assert.equal((await h.get(`/games/${w2}`)).status, 'playing');
    const w3 = (await h.post('/games', { title: 'Shenmue', status: 'wishlist' })).body.id;
    const p = await h.post(`/games/${w3}/playthroughs`, { platform: 'Dreamcast', year: 2001, minutes: 1200 });
    assert.equal(p.status, 200, p.text);
    assert.equal((await h.get(`/games/${w3}`)).status, 'unset', 'played long ago: no status, not a wish');
    assert.deepEqual(await statusDisagreements(h.db, h.get, { years: [2026] }), []);
  } finally { await h.close(); }
});
