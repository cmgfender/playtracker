// Play from before Vestigo: the scenarios, faults and holes of the design doc ("Played before
// Vestigo: scenarios and design"), each as a test named after it. Written BEFORE the build: a test
// marked { todo } describes behaviour that does not exist yet (or a fault that is still there) and
// is reported, not failed; each build step removes the marks it makes pass. A test without the mark
// already holds today and must keep holding.
//
// The model under test:
//   copies of a game come from one source each: synced (an account), imported (a file), a
//   playthrough you typed, or the sessions you logged by hand (I1);
//   play is counted once: two counted copies never describe the same play; when they might, Vestigo
//   asks ("Same play?") and never decides for you (I2);
//   what you typed changes only through you or Undo (I3); playthroughs are independent (I4);
//   remasters are games of their own (I5); reported totals only rise (I6).
//
// Black box through the HTTP API (accounts of real platforms are made in the database: their
// credentials are never used, the reports are pushed).
process.env.TZ = 'America/New_York';

import { test, describe, before, after } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DAY, clock, guardNetwork, restoreNetwork, local, startApp, assertInvariants } from './helpers/sessions-stats-harness.js';

const NOW = local(2026, 12, 7, 15, 0);
const H = 60;
const iso = (t) => new Date(t).toISOString();
before(() => { guardNetwork(); clock.install(NOW); });
after(() => { clock.uninstall(); restoreNetwork(); });

// ---------- helpers ----------
const fresh = async () => { clock.set(NOW); return startApp(); };
/** An account of a real platform (never synced from here: reports are pushed). */
const account = (h, platform, name = platform) => Number(h.db.prepare('INSERT INTO accounts(platform, name, created_at, enabled) VALUES (?, ?, ?, 0)').run(platform, name, NOW - 400 * DAY).lastInsertRowid);
const report = (h, acc, games) => h.post(`/accounts/${acc}/report`, { games });
const gameOf = (h, title) => h.db.prepare('SELECT id FROM games WHERE title = ?').get(title)?.id;
const game = (h, id) => h.get(`/games/${id}`);
const counted = (g) => g.entries.filter((e) => !e.excluded).reduce((a, e) => a + e.playtime_min, 0);
const byYear = (h, gameId) => Object.fromEntries(h.db.prepare('SELECT substr(day, 1, 4) y, ROUND(SUM(minutes)) m FROM play_days WHERE game_id = ? AND excluded = 0 GROUP BY y').all(gameId).map((r) => [r.y, r.m]));
/** The proposed API: add a playthrough to a game. */
const playthrough = (h, gameId, body, { dry = false } = {}) => h.call('POST', `/games/${gameId}/playthroughs${dry ? '?dry_run=true' : ''}`, body);
const samePlay = (h) => h.get('/same-play');
const answer = (h, body) => h.call('POST', '/same-play', body);
/** Every typed fact of a copy, to prove nothing else changed it (I3, I4). */
const typedFacts = (h, entryId) => h.db.prepare('SELECT playtime_min, baseline_min, json_extract(hist, \'$.manual\') manual, meta FROM entries WHERE id = ?').get(entryId);

const PS2_2001 = { platform: 'ps2', first_played_at: iso(local(2001, 10, 22, 12)), last_played_at: iso(local(2002, 1, 22, 20)), minutes: 40 * H };

// =====================================================================
// Scenarios (S1-S15)
// =====================================================================
describe('scenarios', () => {
  test('S1 played on a platform nothing syncs (PS2 at release), beside 0h Steam copies: a playthrough of its own that adds its hours', async () => {
    const h = await fresh();
    try {
      const steam = account(h, 'steam');
      await report(h, steam, [{ id: '12100', title: 'Grand Theft Auto III', playtime_minutes: 0 }, { id: '12230', title: 'Grand Theft Auto III', playtime_minutes: 0 }]);
      const id = gameOf(h, 'Grand Theft Auto III');
      const before = (await h.get('/stats/summary').catch(() => null));
      const p = await playthrough(h, id, { ...PS2_2001, status: 'beaten' }, { dry: true });
      assert.equal(p.status, 200, JSON.stringify(p.body));
      assert.deepEqual([p.body.effect.games[0].before.minutes, p.body.effect.games[0].after.minutes], [0, 40 * H]);
      const r = await playthrough(h, id, { ...PS2_2001, status: 'beaten' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const g = await game(h, id);
      assert.equal(counted(g), 40 * H);
      const pt = g.entries.find((e) => e.kind === 'playthrough');
      assert.ok(pt, 'the play is a playthrough copy');
      assert.equal(pt.played_on ?? pt.meta?.played_on, 'PlayStation 2');
      const y = byYear(h, id);
      assert.equal((y['2001'] || 0) + (y['2002'] || 0), 40 * H, 'all 40h land between Oct 2001 and Jan 2002');
      assert.ok(y['2001'] > y['2002'], 'most of it in 2001 (Oct 22 - Dec 31 is longer than Jan 1 - 22)');
      assert.equal(g.status, 'beaten', 'the status fills an empty one');
      void before;
      assertInvariants(h, 'S1');
    } finally { h.close(); }
  });

  test('S2 played at release on a platform synced now: the hours are already there; adding them again is refused with an offer to date them', async () => {
    const h = await fresh();
    try {
      const steam = account(h, 'steam');
      await report(h, steam, [{ id: '400', title: 'Portal', playtime_minutes: 12 * H }]);
      const id = gameOf(h, 'Portal');
      const r = await playthrough(h, id, { platform: 'pc', first_played_at: iso(local(2008, 1, 1, 12)), last_played_at: iso(local(2008, 2, 1, 20)), minutes: 12 * H });
      assert.equal(r.status, 409, 'not added silently');
      assert.equal(r.body.code, 'same_play_possible');
      const steamEntry = (await game(h, id)).entries.find((e) => e.platform === 'steam');
      assert.equal(r.body.offer.entry_id, steamEntry.id);
      assert.equal(r.body.offer.minutes, 12 * H);
      assert.equal(counted(await game(h, id)), 12 * H, 'nothing added');
      // dating the hours instead keeps the total
      await h.patch(`/entries/${steamEntry.id}/history`, { first_played_at: iso(local(2008, 1, 1, 12)), last_played_at: iso(local(2008, 2, 1, 20)) });
      assert.equal(counted(await game(h, id)), 12 * H);
      assert.deepEqual(byYear(h, id), { 2008: 12 * H });
      // and a separate play can still be added, when you say so
      const sep = await playthrough(h, id, { platform: 'pc', first_played_at: iso(local(2012, 1, 1, 12)), last_played_at: iso(local(2012, 2, 1, 20)), minutes: 5 * H, separate: true });
      assert.equal(sep.status, 200);
      assert.equal(counted(await game(h, id)), 17 * H);
    } finally { h.close(); }
  });

  test('S3 played on 360 in 2008, replayed on PC and tracked now: two plays, both count', async () => {
    const h = await fresh();
    try {
      const steam = account(h, 'steam');
      await report(h, steam, [{ id: '12210', title: 'Grand Theft Auto IV', playtime_minutes: 0 }]);
      clock.advance(DAY);
      await report(h, steam, [{ id: '12210', title: 'Grand Theft Auto IV', playtime_minutes: 2 * H, last_played_at: clock.now - H }]);
      const id = gameOf(h, 'Grand Theft Auto IV');
      const r = await playthrough(h, id, { platform: 'x360', first_played_at: iso(local(2008, 4, 29, 12)), last_played_at: iso(local(2008, 8, 1, 20)), minutes: 35 * H });
      assert.equal(r.status, 200, '360 play can never be in Steam\'s total: no question');
      assert.equal(counted(await game(h, id)), 37 * H);
    } finally { h.close(); }
  });

  test('S4 a remaster is a game of its own when IGDB says so (GTA III and its Definitive Edition)', async () => {
    const h = await fresh();
    try {
      const steam = account(h, 'steam');
      await report(h, steam, [{ id: '12100', title: 'Grand Theft Auto III', playtime_minutes: 0 }, { id: '1546970', title: 'Grand Theft Auto III - The Definitive Edition', playtime_minutes: 3 * H }]);
      // IGDB: 730 is the 2001 game; 150000 its remaster (game_type 9, version_parent 730)
      const orig = gameOf(h, 'Grand Theft Auto III');
      h.db.prepare('INSERT OR REPLACE INTO game_meta(game_id, igdb_id, matched_by, locked, fetched_at, tries) VALUES (?, 730, \'title\', 0, 1, 0)').run(orig);
      await h.post('/igdb/versions', { game_id: orig, versions: [{ entry_title: 'Grand Theft Auto III - The Definitive Edition', igdb_id: 150000, game_type: 9, version_parent: 730 }] });
      const g = await game(h, orig);
      assert.equal(g.entries.length, 1, 'the remaster left the original');
      const de = gameOf(h, 'Grand Theft Auto III - The Definitive Edition');
      assert.ok(de && de !== orig);
      assert.equal(counted(await game(h, de)), 3 * H);
    } finally { h.close(); }
  });

  test('S5 two store listings of one edition stay one game (GTA III 12100 and 12230)', async () => {
    const h = await fresh();
    try {
      const steam = account(h, 'steam');
      await report(h, steam, [{ id: '12100', title: 'Grand Theft Auto III', playtime_minutes: 0 }, { id: '12230', title: 'Grand Theft Auto III', playtime_minutes: 0 }]);
      assert.equal(h.db.prepare('SELECT COUNT(*) n FROM games').get().n, 1);
    } finally { h.close(); }
  });

  test('S6 typed first, the platform connected later: both count and the game is flagged until you answer "Same play?"', async () => {
    const h = await fresh();
    try {
      const g0 = await h.post('/games', { title: 'Bloodborne', merge: false });
      const t = await playthrough(h, g0.id, { platform: 'ps4', first_played_at: iso(local(2016, 1, 1, 12)), last_played_at: iso(local(2016, 6, 30, 20)), minutes: 40 * H });
      assert.equal(t.status, 200);
      const psn = account(h, 'psn');
      await report(h, psn, [{ id: 'CUSA00900', title: 'Bloodborne', playtime_minutes: 52 * H }]);
      const id = gameOf(h, 'Bloodborne');
      assert.equal(counted(await game(h, id)), 92 * H, 'until you answer, both count (the most hours, never a guess)');
      const q = await samePlay(h);
      assert.equal(q.items.length, 1);
      const it = q.items[0];
      assert.deepEqual([it.game_id, it.typed_minutes, it.reported_minutes], [id, 40 * H, 52 * H]);
      // the answer previews, and "same" keeps the platform's total with your dates for 40h
      const p = await h.call('POST', '/same-play?dry_run=true', { playthrough_id: it.playthrough_id, entry_id: it.entry_id, same: true });
      assert.deepEqual([p.body.effect.games[0].before.minutes, p.body.effect.games[0].after.minutes], [92 * H, 52 * H]);
      const a = await answer(h, { playthrough_id: it.playthrough_id, entry_id: it.entry_id, same: true });
      assert.equal(a.status, 200);
      assert.equal(counted(await game(h, id)), 52 * H);
      const inside = h.db.prepare("SELECT ROUND(SUM(minutes)) m FROM play_days WHERE game_id = ? AND excluded = 0 AND day BETWEEN '2016-01-01' AND '2016-06-30'").get(id).m;
      assert.equal(inside, 40 * H, 'your dates (Jan - Jun 2016) hold your 40h of PSN\'s 52h; the other 12h come after, up to tracking');
      assert.equal((await samePlay(h)).items.length, 0);
      // undo puts both back, and the question again
      await h.post(`/changes/${a.body.change.id}/undo`);
      assert.equal(counted(await game(h, id)), 92 * H);
      assert.equal((await samePlay(h)).items.length, 1);
      // "not the same": both stay, never asked again
      await answer(h, { playthrough_id: it.playthrough_id, entry_id: it.entry_id, same: false });
      assert.equal(counted(await game(h, id)), 92 * H);
      assert.equal((await samePlay(h)).items.length, 0);
      assertInvariants(h, 'S6');
    } finally { h.close(); }
  });

  test('S7 an import for a platform nothing syncs, imported again: one copy, never doubled; then that platform syncs: taken over', async () => {
    const h = await fresh();
    try {
      const rows = [{ title: 'Persona 5', platform: 'psn', playtime_minutes: 80 * H, last_played: iso(local(2018, 3, 1)) }];
      await h.post('/import', { games: rows });
      await h.post('/import', { games: rows });
      const id = gameOf(h, 'Persona 5');
      assert.equal(counted(await game(h, id)), 80 * H, 'a re-import adds nothing');
      const psn = account(h, 'psn');
      await report(h, psn, [{ id: 'P5', title: 'Persona 5', playtime_minutes: 82 * H }]);
      const g = await game(h, gameOf(h, 'Persona 5'));
      assert.equal(counted(g), 82 * H, 'the account takes the imported copy over: its total stands');
    } finally { h.close(); }
  });

  test('S8 an imported "Playing" counts only with play in the last 60 days', async () => {
    const h = await fresh();
    try {
      const xbox = account(h, 'xbox');
      await report(h, xbox, [
        { id: 'mirage', title: 'Assassin\'s Creed Mirage', playtime_minutes: 188, last_played_at: local(2023, 10, 12) },
        { id: 'lop', title: 'Lies of P', playtime_minutes: 64, last_played_at: NOW - 10 * DAY },
      ]);
      await h.post('/import/yamtrack', { csv: 'media_id,source,media_type,title,image,season_number,episode_number,score,progress,status,start_date,end_date,notes,progressed_at\n,manual,game,Assassin\'s Creed Mirage,,,,,3h 08min,In progress,,,,\n,manual,game,Lies of P,,,,,1h 04min,In progress,,,,\n' });
      assert.equal((await game(h, gameOf(h, 'Assassin\'s Creed Mirage'))).status, 'unset', 'idle since 2023: not Playing');
      assert.equal((await game(h, gameOf(h, 'Lies of P'))).status, 'playing', 'played 10 days ago: Playing');
      const still = await h.get('/still-playing');
      assert.deepEqual(still.items.map((x) => x.game_id), []);
      // a Playing game idle 90 days is asked about (one an older import left Playing: set by hand
      // just now it is not - you just said so; test/suite/status-switch.test.js)
      h.db.prepare("UPDATE games SET status = 'playing' WHERE id = ?").run(gameOf(h, 'Assassin\'s Creed Mirage'));
      assert.deepEqual((await h.get('/still-playing')).items.map((x) => x.game_id), [gameOf(h, 'Assassin\'s Creed Mirage')]);
    } finally { h.close(); }
  });

  test('S8 repair: a stale "Playing" set by an older import is asked about; one answer for all, one Undo', async () => {
    const h = await fresh();
    try {
      const xbox = account(h, 'xbox');
      await report(h, xbox, [
        { id: 'mirage', title: 'Assassin\'s Creed Mirage', playtime_minutes: 188, last_played_at: local(2023, 10, 12) },
        { id: 'fm', title: 'Forza Motorsport', playtime_minutes: 106, last_played_at: local(2023, 11, 28) },
        { id: 'lop', title: 'Lies of P', playtime_minutes: 64, last_played_at: NOW - 10 * DAY },
      ]);
      // (as an import before this rule left them: Playing, idle for years)
      h.db.prepare("UPDATE games SET status = 'playing'").run();
      const mirage = gameOf(h, 'Assassin\'s Creed Mirage'); const fm = gameOf(h, 'Forza Motorsport'); const lop = gameOf(h, 'Lies of P');
      const still = await h.get('/still-playing');
      assert.deepEqual(still.items.map((x) => x.game_id), [mirage, fm], 'oldest play first; Lies of P was played 10 days ago');
      assert.ok(still.items[0].days_idle > 365);
      // the preview changes nothing
      const pre = await h.call('POST', '/still-playing?dry_run=true', { game_ids: [mirage, fm], answer: 'unset' });
      assert.equal(pre.status, 200);
      assert.equal((await game(h, mirage)).status, 'playing');
      const res = await h.post('/still-playing', { game_ids: [mirage, fm], answer: 'unset' });
      assert.equal((await game(h, mirage)).status, 'unset'); assert.equal((await game(h, fm)).status, 'unset');
      assert.equal((await game(h, lop)).status, 'playing');
      assert.deepEqual((await h.get('/still-playing')).items, []);
      await h.post(`/changes/${res.change.id}/undo`, {});
      assert.equal((await game(h, mirage)).status, 'playing', 'Undo puts both back');
      assert.equal((await game(h, fm)).status, 'playing');
      // "still playing": kept, and not asked again for 90 days
      await h.post('/still-playing', { game_id: mirage, answer: 'playing' });
      assert.deepEqual((await h.get('/still-playing')).items.map((x) => x.game_id), [fm]);
      clock.set(NOW + 91 * DAY);
      assert.deepEqual((await h.get('/still-playing')).items.map((x) => x.game_id), [mirage, fm, lop], 'asked again after another 90 days (and Lies of P, idle 100 days by then)');
      // bringing back dismissed duplicates leaves these answers alone
      clock.set(NOW);
      await h.call('DELETE', '/duplicates/dismissed');
      assert.deepEqual((await h.get('/still-playing')).items.map((x) => x.game_id), [fm]);
      assertInvariants(h, 'S8 repair');
    } finally { h.close(); }
  });

  test('S8 your own export restores "Playing" as you left it', async () => {
    const h = await fresh();
    try {
      const xbox = account(h, 'xbox');
      await report(h, xbox, [{ id: 'mirage', title: 'Assassin\'s Creed Mirage', playtime_minutes: 188, last_played_at: local(2023, 10, 12) }]);
      await h.patch(`/games/${gameOf(h, 'Assassin\'s Creed Mirage')}`, { status: 'playing' });
      const exported = await h.get('/export');
      const h2 = await fresh();
      try {
        await h2.post('/import', exported);
        assert.equal((await game(h2, gameOf(h2, 'Assassin\'s Creed Mirage'))).status, 'playing');
        // a file of another app with the same row is not taken as current
        const h3 = await fresh();
        try {
          await h3.post('/import', { games: exported.games.map(({ status, title, platform, playtime_minutes, last_played }) => ({ status, title, platform, playtime_minutes, last_played })) });
          assert.equal((await game(h3, gameOf(h3, 'Assassin\'s Creed Mirage'))).status, 'unset');
        } finally { h3.close(); }
      } finally { h2.close(); }
    } finally { h.close(); }
  });

  test('S9 a playthrough with no hours counts as played, adds no time', async () => {
    const h = await fresh();
    try {
      const g0 = await h.post('/games', { title: 'Super Mario Bros.', merge: false });
      const r = await playthrough(h, g0.id, { platform: 'nes', first_played_at: iso(local(1988, 1, 1, 12)), last_played_at: iso(local(1988, 12, 31, 20)), minutes: null, status: 'beaten' });
      assert.equal(r.status, 200);
      const g = await game(h, g0.id);
      assert.equal(counted(g), 0);
      assert.equal(g.status, 'beaten');
      assert.ok(g.entries.some((e) => e.kind === 'playthrough' && e.platform_label !== undefined));
    } finally { h.close(); }
  });

  test('S10 "at release": the first 3 months from the IGDB release date', async () => {
    const h = await fresh();
    try {
      const g0 = await h.post('/games', { title: 'Halo 2', merge: false });
      h.db.prepare('INSERT OR REPLACE INTO game_meta(game_id, igdb_id, matched_by, locked, fetched_at, tries, release_date) VALUES (?, 986, \'title\', 0, 1, 0, ?)').run(g0.id, Date.UTC(2004, 10, 9));
      const r = await playthrough(h, g0.id, { platform: 'xbox_og', at_release: true, minutes: 30 * H });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const y = byYear(h, g0.id);
      assert.equal((y['2004'] || 0) + (y['2005'] || 0), 30 * H, 'Nov 9 2004 - Feb 9 2005');
      assert.ok(!Object.keys(y).some((k) => k < '2004' || k > '2005'));
    } finally { h.close(); }
  });

  test('S11 achievement times that arrive later never move typed dates; those outside are pointed out', async () => {
    const h = await fresh();
    try {
      const g0 = await h.post('/games', { title: 'Mass Effect', merge: false });
      const r = await playthrough(h, g0.id, { platform: 'x360', first_played_at: iso(local(2008, 1, 1, 12)), last_played_at: iso(local(2008, 3, 1, 20)), minutes: 30 * H });
      const pt = r.body.playthrough_id;
      const facts = typedFacts(h, pt);
      h.db.prepare('UPDATE entries SET hist = json_set(COALESCE(NULLIF(hist, \'\'), \'{}\'), \'$.anchors\', json(?)) WHERE id = ?').run(JSON.stringify([local(2009, 6, 1)]), pt);
      await h.post('/history/reinfer', {});
      assert.deepEqual(typedFacts(h, pt), facts, 'I3: the evidence changed nothing typed');
      const ctx = await h.get(`/entries/${pt}/history/context`);
      assert.ok(ctx.conflicts.length >= 1, 'the unlock after your end is pointed out');
    } finally { h.close(); }
  });

  test('S12 a platform starts reporting older time (a backfill) after you typed it: asked, not doubled silently', async () => {
    const h = await fresh();
    try {
      const xbox = account(h, 'xbox');
      await report(h, xbox, [{ id: 'halo3', title: 'Halo 3', playtime_minutes: 0 }]);
      const id = gameOf(h, 'Halo 3');
      await playthrough(h, id, { platform: 'x360', first_played_at: iso(local(2007, 9, 25, 12)), last_played_at: iso(local(2008, 2, 1, 20)), minutes: 50 * H });
      clock.advance(DAY);
      await report(h, xbox, [{ id: 'halo3', title: 'Halo 3', playtime_minutes: 45 * H, backfill: true }]);
      assert.equal((await samePlay(h)).items.length, 1, 'Xbox can report 360 time: asked');
    } finally { h.close(); }
  });

  test('S13 bulk entry: many playthroughs in one fix, one Undo takes the batch back', async () => {
    const h = await fresh();
    try {
      const rows = [
        { title: 'Super Mario Bros. 3', platform: 'nes', year: 1990, minutes: 20 * H, status: 'beaten' },
        { title: 'The Legend of Zelda: A Link to the Past', platform: 'snes', year: 1992, minutes: null, status: 'completed' },
        { title: 'Sonic the Hedgehog', platform: 'genesis', year: 1991, minutes: 8 * H },
      ];
      const p = await h.call('POST', '/playthroughs/bulk?dry_run=true', { rows });
      assert.equal(p.status, 200);
      assert.equal(p.body.effect.total.after - p.body.effect.total.before, 28 * H);
      const r = await h.post('/playthroughs/bulk', { rows });
      assert.equal(h.db.prepare('SELECT COUNT(*) n FROM games').get().n, 3);
      await h.post(`/changes/${r.change.id}/undo`);
      assert.equal(h.db.prepare('SELECT COUNT(*) n FROM games').get().n, 0, 'one Undo takes back the batch');
    } finally { h.close(); }
  });

  test('S14 the same game on two old platforms: two playthroughs, each with its own dates', async () => {
    const h = await fresh();
    try {
      const g0 = await h.post('/games', { title: 'Metroid Fusion', merge: false });
      const a = await playthrough(h, g0.id, { platform: 'gba', first_played_at: iso(local(2002, 11, 18, 12)), last_played_at: iso(local(2002, 12, 31, 20)), minutes: 10 * H });
      const factsA = typedFacts(h, a.body.playthrough_id);
      const b = await playthrough(h, g0.id, { platform: 'wiiu', first_played_at: iso(local(2014, 4, 3, 12)), last_played_at: iso(local(2014, 5, 1, 20)), minutes: 8 * H });
      assert.notEqual(a.body.playthrough_id, b.body.playthrough_id);
      assert.deepEqual(typedFacts(h, a.body.playthrough_id), factsA, 'I4: the second never touches the first');
      assert.deepEqual(byYear(h, g0.id), { 2002: 10 * H, 2014: 8 * H });
    } finally { h.close(); }
  });

  test('S15 delete a game with a typed playthrough: Undo brings it back exactly', async () => {
    const h = await fresh();
    try {
      const g0 = await h.post('/games', { title: 'Okami', merge: false });
      const a = await playthrough(h, g0.id, { platform: 'ps2', first_played_at: iso(local(2006, 9, 19, 12)), last_played_at: iso(local(2006, 12, 1, 20)), minutes: 35 * H });
      const facts = typedFacts(h, a.body.playthrough_id);
      const d = await h.del(`/games/${g0.id}`);
      await h.post(`/changes/${d.change.id}/undo`);
      assert.deepEqual(typedFacts(h, a.body.playthrough_id), facts);
      assert.equal(counted(await game(h, g0.id)), 35 * H);
    } finally { h.close(); }
  });
});

// =====================================================================
// Faults in today's code (B1-B6): each test fails while the fault is there
// =====================================================================
describe('faults', () => {
  test('B1 hours "played before" added twice to one game must not re-date the first ones', async () => {
    const h = await fresh();
    try {
      await h.post('/games', { title: 'Metroid Fusion', played_on: 'GBA', history: { minutes: 10 * H, first_played_at: iso(local(2002, 11, 18, 12)), last_played_at: iso(local(2002, 12, 31, 20)) } });
      const id = gameOf(h, 'Metroid Fusion');
      assert.deepEqual(byYear(h, id), { 2002: 10 * H });
      await h.post('/games', { title: 'Metroid Fusion', played_on: 'Wii U', history: { minutes: 8 * H, first_played_at: iso(local(2014, 4, 3, 12)), last_played_at: iso(local(2014, 5, 1, 20)) } });
      assert.deepEqual(byYear(h, id), { 2002: 10 * H, 2014: 8 * H }, 'today: all 18h move to 2014');
    } finally { h.close(); }
  });

  test('B2 typed PS4 hours, then PSN connected: never counted twice without a question', async () => {
    const h = await fresh();
    try {
      await h.post('/games', { title: 'Bloodborne', played_on: 'PS4', history: { minutes: 40 * H, first_played_at: iso(local(2016, 1, 1, 12)), last_played_at: iso(local(2016, 6, 30, 20)) } });
      const psn = account(h, 'psn');
      await report(h, psn, [{ id: 'CUSA00900', title: 'Bloodborne', playtime_minutes: 52 * H }]);
      const d = await h.get('/duplicates');
      const flagged = (d.double_counted || []).length + (d.suggestions || []).length + ((await h.call('GET', '/same-play')).body?.items?.length || 0);
      assert.ok(flagged >= 1, 'today: 92h counted and only listed as "cross platform"');
    } finally { h.close(); }
  });

  test('B3 an "Enhanced Edition" is the same game (patched), while a "Definitive Edition" (a remaster) is a game of its own', async () => {
    const h = await fresh();
    try {
      const steam = account(h, 'steam');
      await report(h, steam, [{ id: '55', title: 'The Witcher 2: Assassins of Kings Enhanced Edition', playtime_minutes: 24 * H }]);
      const xbox = account(h, 'xbox');
      await report(h, xbox, [{ id: 'w2', title: 'The Witcher 2: Assassins of Kings', playtime_minutes: 0 }]);
      assert.equal(h.db.prepare('SELECT COUNT(*) n FROM games').get().n, 1, 'an Enhanced Edition of the same game is the same game');
      await report(h, steam, [{ id: '55', title: 'The Witcher 2: Assassins of Kings Enhanced Edition', playtime_minutes: 24 * H },
        { id: '12100', title: 'Grand Theft Auto III', playtime_minutes: 0 }, { id: '1546970', title: 'Grand Theft Auto III - The Definitive Edition', playtime_minutes: 3 * H }]);
      assert.notEqual(gameOf(h, 'Grand Theft Auto III'), gameOf(h, 'Grand Theft Auto III - The Definitive Edition'), 'the 2021 remaster is not the 2001 game');
    } finally { h.close(); }
  });

  test('B4 GameTrack-style import: a stale "Playing" is not applied', async () => {
    const h = await fresh();
    try {
      const xbox = account(h, 'xbox');
      await report(h, xbox, [{ id: 'fm', title: 'Forza Motorsport', playtime_minutes: 106, last_played_at: local(2023, 11, 28) }]);
      await h.post('/import', { games: [{ title: 'Forza Motorsport', platform: 'xbox', playtime_minutes: 0, status: 'playing', source: 'gametrack' }] });
      assert.equal((await game(h, gameOf(h, 'Forza Motorsport'))).status, 'unset');
    } finally { h.close(); }
  });

  test('B5 a session logged by hand never lands in a typed playthrough', async () => {
    const h = await fresh();
    try {
      const g0 = await h.post('/games', { title: 'Tetris', played_on: 'Game Boy', history: { minutes: 50 * H, first_played_at: iso(local(1990, 1, 1, 12)), last_played_at: iso(local(1991, 12, 31, 20)) } });
      const typed = g0.entries.find((e) => e.kind === 'playthrough');
      assert.equal(typed.platform, 'gb', 'where you played it: Game Boy');
      const facts = typedFacts(h, typed.id);
      await h.post('/sessions', { game_id: g0.id, minutes: 30, started_at: NOW - 2 * DAY });
      assert.deepEqual(typedFacts(h, typed.id), facts, 'today: the logged session joins the Game Boy copy');
    } finally { h.close(); }
  });

  test('B6 an import is taken over by the copy it really is (store id, IGDB), not a remaster with the same normalized title', async () => {
    const h = await fresh();
    try {
      await h.post('/import', { games: [{ title: 'Grand Theft Auto III', platform: 'steam', playtime_minutes: 30 * H, store_id: '12100' }] });
      const steam = account(h, 'steam');
      await report(h, steam, [{ id: '1546970', title: 'Grand Theft Auto III - The Definitive Edition', playtime_minutes: 2 * H }]);
      const imported = h.db.prepare("SELECT COUNT(*) n FROM entries WHERE account_id IS NULL AND platform = 'steam'").get().n;
      assert.equal(imported, 1, 'the remaster does not swallow the original\'s imported 30h');
    } finally { h.close(); }
  });
});

// =====================================================================
// Holes found when stress-testing the design (H1-H8)
// =====================================================================
describe('holes', () => {
  const typedThenPsn = async (h, typedMin, psnMin) => {
    const g0 = await h.post('/games', { title: 'Bloodborne', merge: false });
    await playthrough(h, g0.id, { platform: 'ps4', first_played_at: iso(local(2016, 1, 1, 12)), last_played_at: iso(local(2016, 6, 30, 20)), minutes: typedMin });
    const psn = account(h, 'psn');
    await report(h, psn, [{ id: 'CUSA00900', title: 'Bloodborne', playtime_minutes: psnMin }]);
    return { psn, id: gameOf(h, 'Bloodborne') };
  };

  test('a pending choice about a typed play cannot use the old hours after an edit', async () => {
    const h = await fresh();
    try {
      const { id } = await typedThenPsn(h, 40 * H, 52 * H);
      const [q] = (await samePlay(h)).items;
      const body = { playthrough_id: q.playthrough_id, entry_id: q.entry_id, same: true, expected: q.version };
      const preview = await h.post('/same-play?dry_run=true', body);
      assert.equal(preview.effect.games[0].after.minutes, 52 * H);
      const actions = [{ type: 'hours', game: id, entry: q.playthrough_id, expected: 40 * H, minutes: 32 * H }];
      const edit = await h.post('/librarian/apply?dry_run=true', { actions });
      await h.post('/librarian/apply', { actions, version: edit.version });
      const stale = await answer(h, body);
      assert.equal(stale.status, 409, 'must not apply the outdated preview');
      assert.equal(counted(await game(h, id)), 84 * H);
      const [current] = (await samePlay(h)).items;
      assert.notEqual(current.version, q.version);
      assert.equal((await answer(h, { ...body, expected: current.version })).status, 200);
      assert.equal(counted(await game(h, id)), 52 * H);
    } finally { h.close(); }
  });

  for (const same of [true, false]) {
    test('stale playthrough answer cannot override a saved choice of same=' + same, async () => {
      const h = await fresh();
      try {
        const { id } = await typedThenPsn(h, 40 * H, 52 * H);
        const [{ playthrough_id, entry_id }] = (await samePlay(h)).items;
        const take = value => answer(h, { playthrough_id, entry_id, same: value });
        const saved = await take(same);
        assert.equal(saved.status, 200);
        const before = h.db.prepare('SELECT * FROM entries ORDER BY id').all();
        const stale = await take(!same);
        assert.equal(counted(await game(h, id)), (same ? 52 : 92) * H);
        assert.equal(stale.status, 409);
        assert.equal((await take(same)).status, 409);
        assert.deepEqual(h.db.prepare('SELECT * FROM entries ORDER BY id').all(), before);
        await h.post('/changes/' + saved.body.change.id + '/undo');
        assert.equal((await take(!same)).status, 200);
        assert.equal(counted(await game(h, id)), (same ? 92 : 52) * H);
      } finally { h.close(); }
    });
  }

  test('a PS2 play cannot be folded into PSN hours on the same game', async () => {
    const h = await fresh();
    try {
      const g = await h.post('/games', { title: 'Okami', merge: false });
      await playthrough(h, g.id, { platform: 'ps2', first_played_at: iso(local(2006, 9, 19, 12)), last_played_at: iso(local(2006, 12, 1, 20)), minutes: 35 * H });
      const psn = account(h, 'psn');
      await report(h, psn, [{ id: 'okamihd', title: 'Okami', playtime_minutes: 20 * H }]);
      assert.deepEqual((await samePlay(h)).items, []);
      const playthrough_id = h.db.prepare("SELECT id FROM entries WHERE ext_id LIKE 'playthrough:%'").get().id;
      const entry_id = h.db.prepare('SELECT id FROM entries WHERE account_id = ?').get(psn).id;
      const result = await answer(h, { playthrough_id, entry_id, same: true });
      assert.equal(counted(await game(h, gameOf(h, 'Okami'))), 55 * H);
      assert.equal(result.status, 409);
    } finally { h.close(); }
  });

  test('H1 typed more than the platform reports (60h vs 52h): still asked; "same" keeps 52h and shows the 8h difference', async () => {
    const h = await fresh();
    try {
      const { id } = await typedThenPsn(h, 60 * H, 52 * H);
      const q = await samePlay(h);
      assert.equal(q.items.length, 1);
      const a = await answer(h, { playthrough_id: q.items[0].playthrough_id, entry_id: q.items[0].entry_id, same: true });
      assert.equal(counted(await game(h, id)), 52 * H);
      assert.equal(a.body.left_over_minutes, 8 * H);
    } finally { h.close(); }
  });

  test('H2 a PS2 playthrough never matches a PSN account (PSN cannot report PS2 time)', async () => {
    const h = await fresh();
    try {
      const g0 = await h.post('/games', { title: 'Okami', merge: false });
      await playthrough(h, g0.id, { platform: 'ps2', first_played_at: iso(local(2006, 9, 19, 12)), last_played_at: iso(local(2006, 12, 1, 20)), minutes: 35 * H });
      const psn = account(h, 'psn');
      await report(h, psn, [{ id: 'okamihd', title: 'Okami', playtime_minutes: 20 * H }]);
      assert.equal((await samePlay(h)).items.length, 0);
      assert.equal(counted(await game(h, gameOf(h, 'Okami'))), 55 * H, 'two plays: PS2 in 2006 and the PSN one');
    } finally { h.close(); }
  });

  test('H3 a playthrough dated after tracking began on a synced platform is refused with the reason', async () => {
    const h = await fresh();
    try {
      const steam = account(h, 'steam');
      await report(h, steam, [{ id: '1', title: 'Hades', playtime_minutes: 10 * H }]);
      const id = gameOf(h, 'Hades');
      const r = await playthrough(h, id, { platform: 'pc', first_played_at: iso(NOW - 5 * DAY), last_played_at: iso(NOW - DAY), minutes: 2 * H, separate: true });
      assert.equal(r.status, 400);
      assert.match(r.body.error, /tracked|Log a session/i);
    } finally { h.close(); }
  });
  test('H3 the refusal names the day tracking began where you are, not the next day in UTC', async () => {
    const h = await fresh();
    try {
      const steam = account(h, 'steam', 'My Steam');
      h.db.prepare('UPDATE accounts SET created_at = ? WHERE id = ?').run(local(2026, 11, 3, 21), steam);
      await report(h, steam, [{ id: '1', title: 'Hades', playtime_minutes: 10 * H }]);
      const r = await playthrough(h, gameOf(h, 'Hades'), { platform: 'pc', first_played_at: iso(NOW - 5 * DAY), last_played_at: iso(NOW - DAY), minutes: 2 * H, separate: true });
      assert.equal(r.status, 400);
      assert.match(r.body.error, /has tracked My Steam since November 3, 2026, so/);
    } finally { h.close(); }
  });

  test('H4 two Steam accounts: one question per account that could hold the play, never a pick', async () => {
    const h = await fresh();
    try {
      const g0 = await h.post('/games', { title: 'Half-Life 2', merge: false });
      await playthrough(h, g0.id, { platform: 'pc', first_played_at: iso(local(2005, 1, 1, 12)), last_played_at: iso(local(2005, 3, 1, 20)), minutes: 15 * H, separate: true });
      await report(h, account(h, 'steam', 'Main'), [{ id: '220', title: 'Half-Life 2', playtime_minutes: 15 * H }]);
      await report(h, account(h, 'steam', 'Old'), [{ id: '220', title: 'Half-Life 2', playtime_minutes: 14 * H }]);
      const q = await samePlay(h);
      assert.equal(q.items.length, 2);
      assert.deepEqual(new Set(q.items.map((x) => x.account_name)), new Set(['Main', 'Old']));
    } finally { h.close(); }
  });

  test('H5 a re-import after you corrected the imported hours asks, never overwrites', async () => {
    const h = await fresh();
    try {
      await h.post('/import', { games: [{ title: 'Celeste', platform: 'switch', playtime_minutes: 30 * H }] });
      const e = h.db.prepare("SELECT id FROM entries WHERE account_id IS NULL AND platform = 'switch'").get();
      await h.patch(`/entries/${e.id}`, { playtime_min: 25 * H });
      await h.post('/import', { games: [{ title: 'Celeste', platform: 'switch', playtime_minutes: 30 * H }] });
      assert.equal(h.db.prepare('SELECT playtime_min m FROM entries WHERE id = ?').get(e.id).m, 25 * H);
    } finally { h.close(); }
  });

  test('H6 more play syncs while "Same play?" waits: tracked as usual, the question updates, the flag stays', async () => {
    const h = await fresh();
    try {
      const { psn } = await typedThenPsn(h, 40 * H, 52 * H);
      clock.advance(DAY);
      await report(h, psn, [{ id: 'CUSA00900', title: 'Bloodborne', playtime_minutes: 54 * H, last_played_at: clock.now - H }]);
      const q = await samePlay(h);
      assert.equal(q.items.length, 1);
      assert.equal(q.items[0].reported_minutes, 52 * H, 'the question is about the history from before tracking, not the new play');
    } finally { h.close(); }
  });

  test('H7 undo of "same play" after more syncs keeps the play synced since', async () => {
    const h = await fresh();
    try {
      const { psn, id } = await typedThenPsn(h, 40 * H, 52 * H);
      const q = await samePlay(h);
      const a = await answer(h, { playthrough_id: q.items[0].playthrough_id, entry_id: q.items[0].entry_id, same: true });
      clock.advance(DAY);
      await report(h, psn, [{ id: 'CUSA00900', title: 'Bloodborne', playtime_minutes: 54 * H, last_played_at: clock.now - H }]);
      await h.post(`/changes/${a.body.change.id}/undo`);
      assert.equal(counted(await game(h, id)), 94 * H, '54h PSN (2h new) + your 40h');
      assertInvariants(h, 'H7');
    } finally { h.close(); }
  });

  test('H8 no IGDB match: a Definitive Edition (a remaster) is a game of its own, and "Same game as another" joins them with a preview and undo', async () => {
    const h = await fresh();
    try {
      const steam = account(h, 'steam');
      await report(h, steam, [{ id: '284', title: 'Sleeping Dogs: Definitive Edition', playtime_minutes: 3 * H }]);
      const xbox = account(h, 'xbox');
      await report(h, xbox, [{ id: 'sd', title: 'Sleeping Dogs', playtime_minutes: 5 * H }]);
      const de = gameOf(h, 'Sleeping Dogs: Definitive Edition');
      const orig = gameOf(h, 'Sleeping Dogs');
      assert.ok(de && orig && de !== orig, 'two games');
      const p = await h.call('POST', `/games/${orig}/merge?dry_run=true`, { source_ids: [de] });
      assert.equal(p.status, 200);
      assert.equal(h.db.prepare('SELECT COUNT(*) n FROM games').get().n, 2, 'a preview changes nothing');
      const m = await h.post(`/games/${orig}/merge`, { source_ids: [de] });
      assert.equal(h.db.prepare('SELECT COUNT(*) n FROM games').get().n, 1);
      await h.post(`/changes/${m.change.id}/undo`);
      assert.equal(h.db.prepare('SELECT COUNT(*) n FROM games').get().n, 2);
    } finally { h.close(); }
  });
});

// =====================================================================
// Real-library shapes (from a read-only check of a real library, 7 Dec 2026; made-up data)
// =====================================================================
describe('real-library shapes', () => {
  test('Ocarina of Time typed on N64 (100h, 1998-2000) beside a Nintendo account copy: two plays, no question', async () => {
    const h = await fresh();
    try {
      await h.post('/games', { title: 'The Legend of Zelda: Ocarina of Time', played_on: 'N64', status: 'completed', history: { minutes: 100 * H, first_played_at: iso(local(1998, 12, 25, 12)), last_played_at: iso(local(2000, 1, 1, 20)) } });
      const nin = account(h, 'nintendo');
      await report(h, nin, [{ id: 'oot', title: 'The Legend of Zelda: Ocarina of Time', playtime_minutes: 871 }]);
      const id = gameOf(h, 'The Legend of Zelda: Ocarina of Time');
      assert.equal(counted(await game(h, id)), 100 * H + 871);
      assert.equal((await samePlay(h)).items.length, 0);
    } finally { h.close(); }
  });

  test('PS4 and PS5 versions on one account with their own hours both count (The Last of Us Part II, 41h + 24.9h)', async () => {
    const h = await fresh();
    try {
      const psn = account(h, 'psn');
      await report(h, psn, [{ id: 'CUSA07820', title: 'The Last of Us Part II', playtime_minutes: 2460 }, { id: 'PPSA', title: 'The Last of Us Part II', playtime_minutes: 1494 }]);
      assert.equal(counted(await game(h, gameOf(h, 'The Last of Us Part II'))), 2460 + 1494);
    } finally { h.close(); }
  });

  test('every game\'s total is the sum of its counted copies (I1)', async () => {
    const h = await fresh();
    try {
      const xbox = account(h, 'xbox'); const steam = account(h, 'steam');
      await report(h, xbox, [{ id: 'a', title: 'Stardew Valley', playtime_minutes: 5016 }, { id: 'b', title: 'Stardew Valley', playtime_minutes: 6 }]);
      await report(h, steam, [{ id: '413150', title: 'Stardew Valley', playtime_minutes: 0 }]);
      for (const g of (await h.get('/games?limit=100')).items) {
        const full = await game(h, g.id);
        assert.equal(full.summary.total_minutes, counted(full), full.title);
      }
    } finally { h.close(); }
  });
});

// =====================================================================
// Titles that arrive later as history only (Xbox's 1,000-title cap; 360 games read from achievements:
// playtime 0, last played = the last unlock, meta.beyond_cap). From the "Fix mismatched achievement
// data" work: these copies prove you played, but carry no hours.
// =====================================================================
describe('history-only arrivals', () => {
  test('S16 a 0h history-only Xbox copy arriving after an imported 360 copy never wipes the imported hours (see A-S8)', async () => {
    const h = await fresh();
    try {
      await h.post('/import', { games: [{ title: 'Grand Theft Auto IV', platform: 'xbox', playtime_minutes: 40 * H, last_played: iso(local(2008, 8, 1)) }] });
      const xbox = account(h, 'xbox');
      await report(h, xbox, [{ id: 'gta4-360', title: 'Grand Theft Auto IV', playtime_minutes: 0, last_played_at: local(2008, 7, 30, 21) }]);
      assert.equal(counted(await game(h, gameOf(h, 'Grand Theft Auto IV'))), 40 * H);
    } finally { h.close(); }
  });

  test('S17 a typed 360 playthrough and a 0h history-only 360 copy are one play: the typed hours stand, its unlocks date-check them, nothing is asked', async () => {
    const h = await fresh();
    try {
      const g0 = await h.post('/games', { title: 'Grand Theft Auto IV', merge: false });
      const t = await playthrough(h, g0.id, { platform: 'x360', first_played_at: iso(local(2008, 4, 29, 12)), last_played_at: iso(local(2008, 8, 1, 20)), minutes: 40 * H });
      const facts = typedFacts(h, t.body.playthrough_id);
      const xbox = account(h, 'xbox');
      await report(h, xbox, [{ id: 'gta4-360', title: 'Grand Theft Auto IV', playtime_minutes: 0, last_played_at: local(2008, 7, 30, 21) }]);
      const id = gameOf(h, 'Grand Theft Auto IV');
      assert.equal(counted(await game(h, id)), 40 * H, 'a copy with no hours adds none');
      assert.equal((await samePlay(h)).items.length, 0, 'no hours on the platform side: nothing to ask');
      assert.deepEqual(typedFacts(h, t.body.playthrough_id), facts, 'I3');
    } finally { h.close(); }
  });

  test('S18 a history-only 360 copy with no typed play shows as played, dated by its last unlock, adding no hours', async () => {
    const h = await fresh();
    try {
      const xbox = account(h, 'xbox');
      await report(h, xbox, [{ id: 'gta4-360', title: 'Grand Theft Auto IV', playtime_minutes: 0, last_played_at: local(2008, 7, 30, 21) }]);
      h.db.prepare("UPDATE entries SET meta = json_set(COALESCE(NULLIF(meta, ''), '{}'), '$.beyond_cap', json('true'))").run();
      const g = await game(h, gameOf(h, 'Grand Theft Auto IV'));
      assert.equal(counted(g), 0);
      assert.ok(g.played === true || g.entries[0].played_on === 'Xbox 360' || g.entries[0].kind === 'synced', 'counts as played (games played, decades) without hours');
      const r = await playthrough(h, g.id, { platform: 'x360', first_played_at: iso(local(2008, 4, 29, 12)), last_played_at: iso(local(2008, 8, 1, 20)), minutes: 40 * H });
      assert.equal(r.status, 200, 'you can still add the hours the platform never reported: no 409, the copy has none');
    } finally { h.close(); }
  });

  test('S19 a short 360 title ("GTA V") joins "Grand Theft Auto V" by IGDB id, not by title', async () => {
    const h = await fresh();
    try {
      const xbox = account(h, 'xbox');
      await report(h, xbox, [{ id: 'gta5-one', title: 'Grand Theft Auto V (Xbox One)', playtime_minutes: 50 * H }]);
      await report(h, xbox, [{ id: 'gta5-360', title: 'GTA V', playtime_minutes: 0, last_played_at: local(2013, 10, 1) }]);
      const one = gameOf(h, 'Grand Theft Auto V (Xbox One)') ?? gameOf(h, 'Grand Theft Auto V');
      for (const e of h.db.prepare('SELECT game_id FROM entries').all()) h.db.prepare('INSERT OR REPLACE INTO game_meta(game_id, igdb_id, matched_by, locked, fetched_at, tries) VALUES (?, 1020, \'title\', 0, 1, 0)').run(e.game_id);
      await h.post('/igdb/regroup', {});
      assert.equal(h.db.prepare('SELECT COUNT(DISTINCT game_id) n FROM entries').get().n, 1, 'one game: same IGDB id');
      void one;
    } finally { h.close(); }
  });
});

// =====================================================================
// Found on a real library by the platform audit
// =====================================================================
describe('your dates cap every estimate', () => {
  test('A-L1 Nintendo "recent play" minutes never land after the end date you set (Ocarina, entry 1830)', async () => {
    clock.set(Date.parse('2026-11-25T15:00:00Z'));
    const h = await startApp();
    try {
      const nin = account(h, 'nintendo');
      // first sync: 871 min, last played Nov 13, and 119 of them "in the last 7 days"
      await report(h, nin, [{ id: 'oot', title: 'The Legend of Zelda: Ocarina of Time', playtime_minutes: 871, last_played_at: Date.parse('2026-11-13T02:25:00Z'), recent_minutes: 119, recent_days: 7 }]);
      const e = h.db.prepare('SELECT id FROM entries WHERE account_id = ?').get(nin);
      const r = await h.patch(`/entries/${e.id}/history`, { first_played_at: '2026-11-05T13:00:00Z', last_played_at: '2026-11-13T05:00:00Z' });
      assert.ok(r, 'dates set');
      const after = h.db.prepare("SELECT day, ROUND(minutes) m FROM play_days WHERE entry_id = ? AND day > '2026-11-13' AND minutes > 0").all(e.id);
      assert.deepEqual(after.map((x) => ({ ...x })), [], 'nothing placed after the end date you set');
      const inside = h.db.prepare("SELECT ROUND(SUM(minutes)) m FROM play_days WHERE entry_id = ? AND day BETWEEN '2026-11-05' AND '2026-11-13'").get(e.id).m;
      assert.equal(inside, 871, 'all 871 min inside Nov 5-13');
      assertInvariants(h, 'A-L1');
    } finally { h.close(); clock.set(NOW); }
  });
});

describe('repair: libraries dated by the old rules are dated again once', () => {
  test('A-L1 repair: Ocarina\'s recent play left after your end date by the old rules moves inside your dates when the server starts', async () => {
    clock.set(Date.parse('2026-11-25T15:00:00Z'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-repair-'));
    const dbFile = path.join(dir, 'vestigo.db');
    let h = await startApp({ dbFile });
    try {
      const nin = account(h, 'nintendo');
      await report(h, nin, [{ id: 'oot', title: 'The Legend of Zelda: Ocarina of Time', playtime_minutes: 871, last_played_at: Date.parse('2026-11-13T02:25:00Z'), recent_minutes: 119, recent_days: 7 }]);
      const e = h.db.prepare('SELECT id FROM entries WHERE account_id = ?').get(nin);
      await h.patch(`/entries/${e.id}/history`, { first_played_at: '2026-11-05T13:00:00Z', last_played_at: '2026-11-13T05:00:00Z' });
      // what the old rules left: 119 min of "recent play" on Nov 19-25, dated by version 7
      const s = h.db.prepare("SELECT id, minutes FROM sessions WHERE entry_id = ? AND source = 'inferred' AND kind = 'estimate' ORDER BY window_start DESC LIMIT 1").get(e.id);
      h.db.prepare('UPDATE sessions SET minutes = minutes - 119 WHERE id = ?').run(s.id);
      h.db.prepare("INSERT INTO sessions(entry_id, kind, minutes, window_start, window_end, confidence, note, source, created_at) VALUES (?, 'estimate', 119, ?, ?, 'medium', 'Recent play before tracking', 'inferred', ?)")
        .run(e.id, Date.parse('2026-11-19T05:00:00Z'), Date.parse('2026-11-25T04:59:00Z'), clock.now);
      h.db.prepare('UPDATE entries SET inferred_v = 7 WHERE id = ?').run(e.id);
      await h.close();
      h = await startApp({ dbFile });
      // (what the scheduler runs as it starts: history dated by an older version is dated again)
      await h.post('/history/reinfer');
      const after = h.db.prepare("SELECT day FROM play_days WHERE entry_id = ? AND day > '2026-11-13' AND minutes > 0").all(e.id);
      assert.deepEqual(after.map((x) => x.day), [], 'nothing after your end date once the server has started');
      assert.equal(h.db.prepare("SELECT ROUND(SUM(minutes)) m FROM play_days WHERE entry_id = ? AND day BETWEEN '2026-11-05' AND '2026-11-13'").get(e.id).m, 871);
      assertInvariants(h, 'A-L1 repair');
    } finally { await h.close(); fs.rmSync(dir, { recursive: true, force: true }); clock.set(NOW); }
  });
});

describe('repair: remasters the old title rules folded into their original', () => {
  test('B3 repair: GTA III and its Definitive Edition, grouped by the old rules, are listed as "Different games?"; splitting makes two games, "Same game" hides the question', async () => {
    const h = await fresh();
    try {
      const steam = account(h, 'steam');
      await report(h, steam, [{ id: '12100', title: 'Grand Theft Auto III', playtime_minutes: 0 }, { id: '1546970', title: 'Grand Theft Auto III - The Definitive Edition', playtime_minutes: 3 * H }]);
      // what the old rules did: one game
      const orig = gameOf(h, 'Grand Theft Auto III');
      h.db.prepare("UPDATE entries SET game_id = ? WHERE ext_id = '1546970'").run(orig);
      h.db.prepare('DELETE FROM games WHERE id NOT IN (SELECT game_id FROM entries)').run();
      const d = await h.get('/duplicates');
      assert.deepEqual(d.different_games.map((x) => [x.game.id, x.copies.map((e) => e.title)]), [[orig, ['Grand Theft Auto III - The Definitive Edition']]]);
      const de = d.different_games[0].copies[0].id;
      const s = await h.post(`/entries/${de}/split`);
      assert.equal(h.db.prepare('SELECT COUNT(*) n FROM games').get().n, 2);
      assert.deepEqual((await h.get('/duplicates')).different_games, []);
      await h.post(`/changes/${s.change.id}/undo`);
      const again = await h.get('/duplicates');
      assert.equal(again.different_games.length, 1);
      await h.post('/duplicates/dismiss', { key: again.different_games[0].key });
      assert.deepEqual((await h.get('/duplicates')).different_games, [], 'kept together: not asked again');
    } finally { h.close(); }
  });
});

describe('repair: hours typed as played before, kept with the sessions you log by the old rules', () => {
  test('B1/B5 repair: the typed hours move to a playthrough of their own when the server starts, dates and totals unchanged', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-repair-'));
    const dbFile = path.join(dir, 'vestigo.db');
    let h = await startApp({ dbFile });
    try {
      // the old shape: one by-hand copy holding the N64 hours (dated 1999) and a session logged since
      const g0 = await h.post('/games', { title: 'Super Mario 64', played_on: 'Nintendo 64', merge: false });
      const byHand = g0.entries[0].id;
      await h.patch(`/entries/${byHand}/history`, { minutes: 40 * H, first_played_at: iso(local(1999, 1, 1, 12)), last_played_at: iso(local(1999, 12, 31, 20)), coarse: true });
      await h.post('/sessions', { game_id: g0.id, minutes: 45, started_at: NOW - 2 * DAY });
      const years = byYear(h, g0.id);
      assert.equal(h.db.prepare('SELECT COUNT(*) n FROM entries WHERE game_id = ?').get(g0.id).n, 1, 'the old shape: one copy');
      h.db.exec('PRAGMA user_version = 20');
      await h.close();
      h = await startApp({ dbFile });
      const g = await game(h, g0.id);
      const pt = g.entries.find((e) => e.kind === 'playthrough');
      assert.ok(pt, 'the typed hours are a playthrough');
      assert.deepEqual([pt.platform, pt.meta.played_on, pt.playtime_min, pt.history.minutes], ['n64', 'Nintendo 64', 40 * H, 40 * H]);
      assert.equal(g.entries.find((e) => e.kind === 'by_hand').playtime_min, 45, 'what you logged stays where it was');
      assert.equal(counted(g), 40 * H + 45, 'the game\'s total is the same');
      assert.deepEqual(byYear(h, g0.id), years, 'and so are the years its hours land in');
      // a second time you played it never re-dates the first
      const b = await playthrough(h, g0.id, { platform: 'wiiu', first_played_at: iso(local(2015, 4, 1, 12)), last_played_at: iso(local(2015, 5, 1, 20)), minutes: 5 * H });
      assert.equal(b.status, 200);
      assert.deepEqual(byYear(h, g0.id), { ...years, 2015: 5 * H });
      assertInvariants(h, 'B1 repair');
    } finally { await h.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

test('play in 1950 is taken however the year is written, and anything before it is not', async () => {
  const h = await startApp();
  try {
    const { id } = await h.post('/games', { title: 'Bertie the Brain' });
    const add = (at) => h.call('POST', `/games/${id}/playthroughs?dry_run=true`, { platform: 'PC', first_played_at: at, last_played_at: at, minutes: 60 });
    for (const at of ['1950', '1950-01', '1950-01-01']) assert.equal((await add(at)).status, 200, at);
    for (const at of ['1949', '1949-12-30', '0026-01-01']) assert.equal((await add(at)).status, 400, at);
  } finally { h.close(); }
});
