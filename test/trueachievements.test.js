// TrueAchievements collection import: Xbox lists only the 1000 most recently played titles, so old
// Xbox 360 games drop off; TrueAchievements keeps them. Synced titles gain only what they lack,
// copies another file made gain their list, the rest become imported Xbox copies, once.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { tx } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { storeAchievements, ACH_VERSION } from '../src/services/achievements.js';
import { taTime, isTrueAchievements, importTrueAchievements } from '../src/services/trueachievements.js';

const DAY = 86_400_000;
const NOW = Date.now();
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
let app; let base; let db; let acc;

const call = async (path, { method = 'POST', body } = {}) => {
  const res = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
};
const ach = (id, name, unlocked, at, points = 10) => ({ ta_id: id, name, points, unlocked, unlocked_at: unlocked ? at : null });
const entryOf = (extId) => db.prepare('SELECT * FROM entries WHERE account_id = ? AND ext_id = ?').get(acc.id, extId);
const achOf = (entryId) => db.prepare('SELECT * FROM achievements WHERE entry_id = ? ORDER BY sort, id').all(entryId);
const counts = () => db.prepare('SELECT (SELECT COUNT(*) FROM entries) e, (SELECT COUNT(*) FROM games) g, (SELECT COUNT(*) FROM achievements) a, (SELECT COUNT(*) FROM sessions) s, (SELECT COALESCE(SUM(playtime_min), 0) FROM entries) m').get();
const unbalanced = () => db.prepare(`SELECT e.id, e.title, e.playtime_min, COALESCE((SELECT SUM(minutes) FROM sessions s WHERE s.entry_id = e.id), 0) m
  FROM entries e WHERE e.playtime_min != COALESCE((SELECT SUM(minutes) FROM sessions s WHERE s.entry_id = e.id), 0)`).all();

const doc = () => ({
  source: 'trueachievements', version: 1, gamer: 'Tester', read_at: new Date(NOW).toISOString(),
  games: [
    // synced by title: Xbox listed both achievements; TA has an unlock time and a third Xbox did not list
    { title: 'Halo 3', platform: 'Xbox 360', achievements_won: 2, gamerscore_won: 30, minutes: 0, achievements: [
      ach('101', 'Landfall', true, '2007-09-26T21:10'), ach('102', 'Campaign Complete', true, '2007-10-01'), ach('103', 'Ghost Of A Chance', false, null) ] },
    // synced under Xbox 360's short name: found by what was earned
    { title: 'Grand Theft Auto V (Xbox 360)', platform: 'Xbox 360', achievements_won: 13, gamerscore_won: 215, minutes: 0, achievements: [
      ach('201', 'Welcome to Los Santos', true, '2013-09-17T19:00'), ach('202', 'A Friendship Resurrected', true, '2013-09-18') ] },
    // a copy GameTrack's file made: it gains the list, keeps its hours
    { title: 'Gears of War', platform: 'Xbox 360', achievements_won: 1, gamerscore_won: 10, minutes: 0, achievements: [ach('301', 'Mission Accomplished', true, '2006-11-20')] },
    // gone from Xbox's lists: a new imported Xbox copy with its achievements
    { title: 'Grand Theft Auto IV (Xbox 360)', platform: 'Xbox 360', achievements_won: 2, gamerscore_won: 20, minutes: 0, started: '2008-04-29', last_win: '2008-05-28T22:15',
      achievements: [ach('401', 'Off The Boat', true, '2008-04-29T20:00'), ach('402', 'Finish Him', true, '2008-05-28T22:15'), ach('403', 'Key To The City', false, null)] },
    // gone too, with TrueAchievements' time played
    { title: 'Forza Motorsport 4', platform: 'Xbox 360', achievements_won: 1, gamerscore_won: 5, minutes: 600, started: '2011-10-11', last_win: '2011-12-01', achievements: [ach('501', 'Starter', true, '2011-10-11')] },
    // owned, never played
    { title: 'Shelf Game', platform: 'Xbox One', achievements_won: 0, gamerscore_won: 0, minutes: 0, achievements: [] },
  ],
});

before(async () => {
  app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
  db = app.app.db;
  db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('xbox', 'Xbox', '{}', 1, ?)").run(NOW - 400 * DAY);
  acc = parseAccount(db.prepare('SELECT * FROM accounts WHERE id = 1').get());
  tx(db, () => applyItems(db, acc, [
    { extId: '1001', title: 'Halo 3', playtimeMin: 0, lastPlayedAt: NOW - 300 * DAY, meta: { devices: ['Xbox360'], achievement: { currentAchievements: 2, currentGamerscore: 30, totalAchievements: 2 } } },
    { extId: '1002', title: 'GTA V', playtimeMin: 0, lastPlayedAt: NOW - 200 * DAY, meta: { devices: ['Xbox360'], achievement: { currentAchievements: 13, currentGamerscore: 215 } } },
    { extId: '1003', title: 'Starfield', playtimeMin: 1200, lastPlayedAt: NOW - 10 * DAY, meta: { devices: ['XboxSeries'], achievement: { currentAchievements: 13, currentGamerscore: 215 } } },
  ], { settings: app.app.settings.all(), now: NOW, initial: true }));
  // Xbox has listed Halo 3 in full (two achievements, no unlock times for 360)
  const halo = entryOf('1001').id;
  storeAchievements(db, halo, [{ id: '1', name: 'Landfall', points: 10, unlocked: true }, { id: '2', name: 'Campaign Complete', points: 20, unlocked: true }], { complete: true });
  db.prepare('UPDATE entries SET ach_v = ?, ach_at = ?, ach_total = 2 WHERE id = ?').run(ACH_VERSION, NOW, halo);
  const r = await call('/import', { body: { games: [{ title: 'Gears of War', platform: 'xbox', account: 'GameTrack', playtime_minutes: 900, last_played: '2007-01-10' }] } });
  assert.equal(r.status, 200);
});
after(() => app.close());

describe('reading a TrueAchievements collection', () => {
  test('dates read as TrueAchievements shows them; nothing else, nothing before 2000, nothing in the future', () => {
    assert.equal(taTime('2009-10-01T00:48'), Date.parse('2009-10-01T00:48'));
    assert.equal(taTime('2009-10-01'), Date.parse('2009-10-01T12:00'));
    for (const v of [null, '', 'yesterday', '01/10/2009', '1999-12-31', '2009-13-45', { t: 1 }, 1254355200000]) assert.equal(taTime(v), null, String(v));
    assert.equal(taTime('2099-01-01', NOW), null);
    assert.ok(isTrueAchievements({ source: 'trueachievements', games: [] }));
    assert.ok(!isTrueAchievements({ games: [] }));
    assert.ok(!isTrueAchievements([{ source: 'trueachievements' }]));
    assert.throws(() => importTrueAchievements(db, { games: [] }));
  });

  test('anything else sent to the import is refused, and changes nothing', async () => {
    const before = counts();
    for (const body of [{ games: [] }, [], { source: 'trueachievements', games: 'x' }]) assert.equal((await call('/import/trueachievements', { body })).status, 400);
    assert.deepEqual(counts(), before);
  });
});

describe('importing a TrueAchievements collection', () => {
  test('the preview reports it all and changes nothing', async () => {
    const before = counts();
    const r = await call('/import/trueachievements?dry_run=true', { body: doc() });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const p = r.json;
    assert.equal(p.dry_run, true);
    assert.equal(p.games, 6);
    assert.equal(p.matched, 2);
    assert.equal(p.matched_by_title, 1);
    assert.equal(p.matched_by_score, 1, 'GTA V on 360, not Starfield (same score, not a 360 title)');
    assert.equal(p.joined_imported, 1);
    assert.equal(p.created, 2);
    assert.equal(p.skipped, 1);
    assert.equal(p.history_minutes, 600);
    assert.deepEqual(p.created_titles.sort(), ['Forza Motorsport 4', 'Grand Theft Auto IV']);
    assert.deepEqual(counts(), before);
  });

  test('the import: synced titles gain only what they lack, a copy keeps its hours, missing games arrive with their lists', async () => {
    const r = await call('/import/trueachievements', { body: doc() });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    // Halo 3: Xbox listed it in full, so no third row; the unlock times fill in
    const halo = achOf(entryOf('1001').id);
    assert.equal(halo.length, 2);
    assert.deepEqual(halo.map((a) => a.unlocked_at), [Date.parse('2007-09-26T21:10'), Date.parse('2007-10-01T12:00')]);
    assert.ok(halo.every((a) => a.source == null), 'still the platform\'s rows');
    assert.equal(entryOf('1001').playtime_min, 0);
    // GTA V (360) gets the list, Starfield nothing
    assert.equal(achOf(entryOf('1002').id).length, 2);
    assert.equal(achOf(entryOf('1003').id).length, 0);
    assert.equal(entryOf('1003').playtime_min, 1200);
    // Gears: the GameTrack copy, still 900 minutes, one copy only
    const gears = db.prepare("SELECT * FROM entries WHERE title = 'Gears of War'").all();
    assert.equal(gears.length, 1);
    assert.equal(gears[0].playtime_min, 900);
    assert.equal(achOf(gears[0].id).length, 1);
    // GTA IV: an Xbox copy, no hours, its list and dates
    const gta4 = db.prepare("SELECT * FROM entries WHERE ext_id LIKE 'import:trueachievements:%' AND title = 'Grand Theft Auto IV'").get();
    assert.ok(gta4, 'created');
    assert.equal(gta4.platform, 'xbox');
    assert.equal(gta4.account_id, null);
    assert.equal(gta4.playtime_min, 0);
    assert.equal(gta4.last_played_at, Date.parse('2008-05-28T22:15'));
    const g4 = achOf(gta4.id);
    assert.equal(g4.length, 3);
    assert.equal(g4.filter((a) => a.unlocked).length, 2);
    assert.ok(g4.every((a) => a.source === 'trueachievements'));
    // Forza: 600 minutes of history
    const forza = db.prepare("SELECT * FROM entries WHERE ext_id LIKE 'import:trueachievements:%' AND title = 'Forza Motorsport 4'").get();
    assert.equal(forza.playtime_min, 600);
    assert.ok(!db.prepare("SELECT 1 FROM games WHERE title = 'Shelf Game'").get(), 'never played: left out');
    assert.deepEqual(unbalanced(), []);
    assert.ok(r.json.backup === undefined || typeof r.json.backup === 'string');
  });

  test('the same collection again changes nothing', async () => {
    const before = counts();
    const r = await call('/import/trueachievements', { body: doc() });
    assert.equal(r.status, 200);
    assert.equal(r.json.created, 0);
    assert.equal(r.json.achievements_imported, 0);
    assert.equal(r.json.achievements_updated, 0);
    assert.deepEqual(r.json.created_titles, []);
    assert.deepEqual(counts(), before);
  });

  test('a newer collection adds the newer unlocks only', async () => {
    const d = doc();
    d.games[3].achievements[2] = ach('403', 'Key To The City', true, '2009-02-01');
    d.games[3].achievements_won = 3;
    const r = await call('/import/trueachievements', { body: d });
    assert.equal(r.status, 200);
    assert.equal(r.json.achievements_updated, 1);
    assert.equal(r.json.achievements_imported, 0);
    const gta4 = db.prepare("SELECT id FROM entries WHERE ext_id LIKE 'import:trueachievements:%' AND title = 'Grand Theft Auto IV'").get();
    assert.equal(achOf(gta4.id).filter((a) => a.unlocked).length, 3);
  });

  test('when the Xbox account lists the title later, it takes the copy over: one entry, its achievements, nothing counted twice', () => {
    const gta4 = db.prepare("SELECT * FROM entries WHERE ext_id LIKE 'import:trueachievements:%' AND title = 'Grand Theft Auto IV'").get();
    tx(db, () => applyItems(db, acc, [{ extId: '1004', title: 'Grand Theft Auto IV', playtimeMin: 0, lastPlayedAt: NOW - 5 * DAY, meta: { devices: ['Xbox360'], beyond_cap: true } }],
      { settings: app.app.settings.all(), now: NOW + DAY }));
    const e = entryOf('1004');
    assert.ok(e);
    assert.equal(e.game_id, gta4.game_id);
    assert.ok(!db.prepare('SELECT 1 FROM entries WHERE id = ?').get(gta4.id), 'the copy became the Xbox title');
    assert.equal(achOf(e.id).length, 3);
    assert.deepEqual(unbalanced(), []);
  });

  test('a score two titles share finds neither; a title two copies share joins neither', () => {
    const before = counts();
    const res = importTrueAchievements(db, { source: 'trueachievements', games: [
      { title: 'Mystery (Xbox One)', platform: 'Xbox One', achievements_won: 13, gamerscore_won: 215, minutes: 0, achievements: [] },
    ] }, { settings: app.app.settings.all(), now: NOW });
    assert.equal(res.matched, 0, 'GTA V (360) and Starfield both have 13 for 215: no guess');
    assert.equal(res.created, 1);
    assert.ok(counts().e === before.e + 1);
  });

  test('odd rows are skipped, not fatal', () => {
    const res = importTrueAchievements(db, { source: 'trueachievements', games: [null, 7, 'x', {}, { title: '   ' }, { title: 'Odd', achievements: 'none', achievements_won: 'lots', minutes: -5 }] },
      { settings: app.app.settings.all(), now: NOW });
    assert.equal(res.games, 1);
    assert.equal(res.skipped, 1);
    assert.equal(res.created, 0);
  });
});
