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
import { importRows } from '../src/services/importer.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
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
    const gta4 = db.prepare("SELECT * FROM entries WHERE ext_id LIKE 'import:trueachievements%' AND title = 'Grand Theft Auto IV'").get();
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
    const forza = db.prepare("SELECT * FROM entries WHERE ext_id LIKE 'import:trueachievements%' AND title = 'Forza Motorsport 4'").get();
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
    const gta4 = db.prepare("SELECT id FROM entries WHERE ext_id LIKE 'import:trueachievements%' AND title = 'Grand Theft Auto IV'").get();
    assert.equal(achOf(gta4.id).filter((a) => a.unlocked).length, 3);
  });

  test('when the Xbox account lists the title later, it takes the copy over: one entry, its achievements, nothing counted twice', () => {
    const gta4 = db.prepare("SELECT * FROM entries WHERE ext_id LIKE 'import:trueachievements%' AND title = 'Grand Theft Auto IV'").get();
    tx(db, () => applyItems(db, acc, [{ extId: '1004', title: 'Grand Theft Auto IV', playtimeMin: 0, lastPlayedAt: NOW - 5 * DAY, meta: { devices: ['Xbox360'], beyond_cap: true } }],
      { settings: app.app.settings.all(), now: NOW + DAY }));
    const e = entryOf('1004');
    assert.ok(e);
    assert.equal(e.game_id, gta4.game_id);
    assert.ok(!db.prepare('SELECT 1 FROM entries WHERE id = ?').get(gta4.id), 'the copy became the Xbox title');
    assert.equal(achOf(e.id).length, 3);
    assert.deepEqual(unbalanced(), []);
  });

  test('apps are left out; a title is found by its time played; several builds of a title are never doubled; a modern title not found is listed, not added', () => {
    const settings = app.app.settings.all();
    tx(db, () => applyItems(db, acc, [
      { extId: '2001', title: 'Hitman 3', playtimeMin: 3307, lastPlayedAt: NOW - 50 * DAY, meta: { devices: ['XboxOne'], achievement: { currentAchievements: 30, currentGamerscore: 600 } } },
      { extId: '2002', title: 'METAL GEAR SOLID V: THE PHANTOM PAIN', playtimeMin: 0, lastPlayedAt: NOW - 60 * DAY, meta: { devices: ['PC'] } },
      { extId: '2003', title: 'METAL GEAR SOLID V: THE PHANTOM PAIN', playtimeMin: 5, lastPlayedAt: NOW - 60 * DAY, meta: { devices: ['XboxOne'], achievement: { currentAchievements: 23, currentGamerscore: 375 } } },
      { extId: '2004', title: 'Red Dead Redemption', playtimeMin: 300, lastPlayedAt: NOW - 70 * DAY, meta: { devices: ['XboxOne'], achievement: { currentAchievements: 9, currentGamerscore: 90 } } },
    ], { settings, now: NOW + 2 * DAY }));
    const before = counts();
    const res = importTrueAchievements(db, { source: 'trueachievements', games: [
      { title: 'Netflix', platform: 'Xbox One', achievements_won: 6, gamerscore_won: 0, gamerscore_total: 0, minutes: 116284, achievements: [ach('n1', 'Binge', true, '2016-01-01', 0)] },
      { title: 'HITMAN World of Assassination', platform: 'Xbox One', achievements_won: 28, gamerscore_won: 515, minutes: 3307, achievements: [] },
      { title: 'Metal Gear Solid V: The Phantom Pain', platform: 'Xbox One', achievements_won: 23, gamerscore_won: 375, minutes: 4264, achievements: [ach('m1', 'Phantom Limbs', true, '2015-09-02')] },
      { title: 'Red Dead Redemption (Xbox 360)', platform: 'Xbox 360', achievements_won: 12, gamerscore_won: 150, minutes: 0, achievements: [ach('r1', 'Riding Shotgun', true, '2010-05-20')] },
      { title: 'NHL 15', platform: 'Xbox One', achievements_won: 1, gamerscore_won: 15, minutes: 354, achievements: [] },
    ] }, { settings, now: NOW + 3 * DAY });
    assert.equal(res.skipped_apps, 1, 'Netflix');
    assert.equal(res.matched_by_time, 1, 'Hitman 3 by its 3307 minutes');
    assert.equal(res.matched_by_title, 1, 'MGS V: the One build, by its score');
    assert.equal(achOf(entryOf('2003').id).length, 1);
    assert.equal(achOf(entryOf('2002').id).length, 0);
    assert.equal(res.created, 1, 'Red Dead on 360 is not the One build of the same name');
    assert.deepEqual(res.created_titles, ['Red Dead Redemption']);
    assert.equal(res.left_out, 1);
    assert.deepEqual(res.left_out_titles, ['NHL 15']);
    // MGS V: Xbox's own 4264 minutes (TrueAchievements shows them, Xbox's list here had 5 across both
    // builds) - the game rises to them, once; Hitman (same minutes) and Netflix (an app) add nothing
    assert.equal(res.hours_raised, 1);
    assert.equal(res.history_minutes, 4264 - 5);
    const after = counts();
    assert.equal(after.e, before.e + 1);
    assert.equal(after.m, before.m + 4264 - 5, 'only the time Xbox no longer reports');
    assert.equal(entryOf('2003').playtime_min, 5 + 4264 - 5);
    assert.equal(db.prepare("SELECT SUM(playtime_min) m FROM entries WHERE game_id = ? AND platform = 'xbox'").get(entryOf('2003').game_id).m, 4264);
    assert.deepEqual(unbalanced(), []);
    // the same file again: nothing more
    const again = importTrueAchievements(db, { source: 'trueachievements', games: [
      { title: 'Metal Gear Solid V: The Phantom Pain', platform: 'Xbox One', achievements_won: 23, gamerscore_won: 375, minutes: 4264, achievements: [ach('m1', 'Phantom Limbs', true, '2015-09-02')] },
    ] }, { settings, now: NOW + 3 * DAY });
    assert.equal(again.hours_raised || 0, 0);
    assert.equal(counts().m, after.m);
  });

  test('two builds share a title and neither shows the score: the game is found, its list is not guessed onto either', () => {
    const settings = app.app.settings.all();
    tx(db, () => applyItems(db, acc, [
      { extId: '2101', title: 'Civilization VI', playtimeMin: 1750, lastPlayedAt: NOW - 50 * DAY, meta: { devices: ['PC'] } },
      { extId: '2102', title: 'Civilization VI', playtimeMin: 20, lastPlayedAt: NOW - 50 * DAY, meta: { devices: ['XboxOne'] } },
    ], { settings, now: NOW + 4 * DAY }));
    const before = counts();
    const res = importTrueAchievements(db, { source: 'trueachievements', games: [
      { title: 'Civilization VI', platform: 'Xbox One', achievements_won: 6, gamerscore_won: 90, minutes: 1750, achievements: [ach('c1', 'Wonder', true, '2020-01-01')] },
    ] }, { settings, now: NOW + 5 * DAY });
    assert.equal(res.created + (res.left_out || 0), 0);
    assert.equal(res.achievements_imported, 0);
    assert.deepEqual(counts(), before);
  });

  test('with no Xbox account here, every played game comes in', () => {
    const fresh = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
    try {
      const res = importTrueAchievements(fresh.app.db, { source: 'trueachievements', games: [
        { title: 'Halo 5: Guardians', platform: 'Xbox One', achievements_won: 10, gamerscore_won: 200, minutes: 900, achievements: [] },
        { title: 'Halo 3', platform: 'Xbox 360', achievements_won: 5, gamerscore_won: 50, minutes: 0, achievements: [] },
      ] }, { settings: fresh.app.settings.all(), now: NOW });
      assert.equal(res.created, 2);
      assert.equal(res.history_minutes, 900);
    } finally { fresh.close(); }
  });

  test('odd rows are skipped, not fatal', () => {
    const res = importTrueAchievements(db, { source: 'trueachievements', games: [null, 7, 'x', {}, { title: '   ' }, { title: 'Odd', achievements: 'none', achievements_won: 'lots', minutes: -5 }] },
      { settings: app.app.settings.all(), now: NOW });
    assert.equal(res.games, 1);
    assert.equal(res.skipped, 1);
    assert.equal(res.created, 0);
  });
});

describe('TrueAchievements: what the adversarial review found', () => {
  const fresh = () => {
    const a = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
    const d = a.app.db;
    d.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('xbox', 'Xbox', '{}', 1, ?)").run(NOW - 400 * DAY);
    const ac = parseAccount(d.prepare('SELECT * FROM accounts WHERE id = 1').get());
    const sync = (items, at = NOW) => tx(d, () => applyItems(d, ac, items, { settings: a.app.settings.all(), now: at }));
    const imp = (games, at = NOW) => importTrueAchievements(d, { source: 'trueachievements', games }, { settings: a.app.settings.all(), now: at });
    const rows = () => d.prepare('SELECT e.id, e.account_id, e.ext_id, e.title, e.playtime_min m, e.game_id, (SELECT COUNT(*) FROM achievements x WHERE x.entry_id = e.id) ach FROM entries e ORDER BY e.id').all();
    return { a, d, ac, sync, imp, rows };
  };

  test('a weak score (1 for 10) never puts another game\'s list on a title; an exact title is never lost to an earlier loose match', () => {
    const w = fresh();
    try {
      w.sync([{ extId: '1', title: 'Zuma', playtimeMin: 0, lastPlayedAt: NOW - 900 * DAY, meta: { devices: ['Xbox360'], achievement: { currentAchievements: 1, currentGamerscore: 10 } } },
        { extId: '2', title: 'GTA V', playtimeMin: 0, lastPlayedAt: NOW - 900 * DAY, meta: { devices: ['Xbox360'], achievement: { currentAchievements: 13, currentGamerscore: 215 } } }], NOW - DAY);
      const res = w.imp([
        { title: 'Gears of War 2', platform: 'Xbox 360', achievements_won: 1, gamerscore_won: 10, achievements: [ach('g', 'Gears Ach', true, '2008-11-07')] },
        // a strong score, but GTA V is... no: "Grand Theft Auto V" names no synced title, GTA V is free
        { title: 'Grand Theft Auto V (Xbox 360)', platform: 'Xbox 360', achievements_won: 13, gamerscore_won: 215, achievements: [ach('v', 'Welcome', true, '2013-09-17')] },
        { title: 'Zuma', platform: 'Xbox 360', achievements_won: 1, gamerscore_won: 10, achievements: [ach('z', 'Zuma Ach', true, '2007-01-01')] },
      ]);
      assert.equal(res.matched_by_title, 1);
      assert.equal(res.matched_by_score, 1);
      assert.deepEqual(res.created_titles, ['Gears of War 2']);
      const r = w.rows();
      assert.equal(r.find((x) => x.title === 'Zuma').ach, 1);
      assert.equal(r.filter((x) => /zuma/i.test(x.title)).length, 1, 'no second Zuma');
      assert.equal(w.d.prepare("SELECT COUNT(*) n FROM achievements WHERE name = 'Gears Ach'").get().n, 1);
      assert.equal(w.d.prepare("SELECT entry_id FROM achievements WHERE name = 'Gears Ach'").get().entry_id, r.find((x) => x.title === 'Gears of War 2').id);
    } finally { w.a.close(); }
  });

  test('the 360 and One builds of a title are two copies; the One build Xbox lists later takes only its own', () => {
    const w = fresh();
    try {
      w.d.prepare('DELETE FROM accounts').run(); // no Xbox account yet: everything comes in
      const res = w.imp([
        { title: 'Grand Theft Auto V (Xbox 360)', platform: 'Xbox 360', achievements_won: 13, gamerscore_won: 215, minutes: 0, achievements: [ach('a', 'A 360', true, '2013-09-17')] },
        { title: 'Grand Theft Auto V (Xbox One)', platform: 'Xbox One', achievements_won: 2, gamerscore_won: 40, minutes: 6000, achievements: [ach('b', 'B One', true, '2014-11-23')] },
      ]);
      assert.equal(res.created, 2);
      const copies = w.rows();
      assert.equal(copies.length, 2);
      assert.deepEqual(copies.map((x) => [x.m, x.ach]).sort(), [[0, 1], [6000, 1]]);
      w.d.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('xbox', 'Xbox', '{}', 1, ?)").run(NOW);
      const ac = parseAccount(w.d.prepare("SELECT * FROM accounts WHERE platform = 'xbox'").get());
      tx(w.d, () => applyItems(w.d, ac, [{ extId: '10', title: 'Grand Theft Auto V', playtimeMin: 6000, lastPlayedAt: NOW - DAY, meta: { devices: ['XboxOne'] } }], { settings: w.a.app.settings.all(), now: NOW + DAY, initial: true }));
      const r = w.rows();
      const one = r.find((x) => x.ext_id === '10');
      assert.equal(one.ach, 1, 'the One list only');
      assert.equal(one.m, 6000);
      assert.ok(r.find((x) => x.ext_id.startsWith('import:trueachievements 360:')), 'the 360 copy waits for the 360 title');
      assert.equal(w.d.prepare("SELECT name FROM achievements WHERE entry_id = ?").get(one.id).name, 'B One');
      tx(w.d, () => applyItems(w.d, ac, [{ extId: '11', title: 'GTA V', playtimeMin: 0, lastPlayedAt: NOW - DAY, meta: { devices: ['Xbox360'], beyond_cap: true } }], { settings: w.a.app.settings.all(), now: NOW + 2 * DAY }));
      assert.equal(w.d.prepare('SELECT SUM(playtime_min) m FROM entries').get().m, 6000, 'nothing counted twice');
    } finally { w.a.close(); }
  });

  test('a copy TrueAchievements made is taken over even when another named copy is in the library', () => {
    const w = fresh();
    try {
      w.d.prepare('DELETE FROM accounts').run();
      const r0 = importRows(w.d, [{ title: 'Some Old Game', platform: 'xbox', account: "Bob's Xbox", playtime_minutes: 60 }], { settings: w.a.app.settings.all(), now: NOW });
      assert.equal(r0.entries_created, 1);
      w.imp([{ title: 'Forza Motorsport 4', platform: 'Xbox 360', achievements_won: 4, gamerscore_won: 60, minutes: 600, achievements: [ach('f', 'Starter', true, '2011-10-11')] }]);
      w.d.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('xbox', 'Xbox', '{}', 1, ?)").run(NOW);
      const ac = parseAccount(w.d.prepare("SELECT * FROM accounts WHERE platform = 'xbox'").get());
      tx(w.d, () => applyItems(w.d, ac, [{ extId: '20', title: 'Forza Motorsport 4', playtimeMin: 600, lastPlayedAt: NOW - DAY, meta: { devices: ['Xbox360'] } }], { settings: w.a.app.settings.all(), now: NOW + DAY, initial: true }));
      const r = w.rows().filter((x) => /forza/i.test(x.title));
      assert.equal(r.length, 1, 'one Forza');
      assert.equal(r[0].m, 600);
      assert.equal(r[0].ach, 1);
    } finally { w.a.close(); }
  });

  test('a copy with no time, made before Xbox listed the title under its short name, folds into it on the next import', () => {
    const w = fresh();
    try {
      const games = [{ title: 'Grand Theft Auto IV', platform: 'Xbox 360', achievements_won: 16, gamerscore_won: 150, minutes: 0, achievements: [ach('1', 'Off The Boat', true, '2008-04-29'), ach('2', 'Key To The City', false, null)] }];
      w.imp(games);
      w.sync([{ extId: '30', title: 'GTA IV', playtimeMin: 0, lastPlayedAt: NOW - DAY, meta: { devices: ['Xbox360'], beyond_cap: true, achievement: { currentAchievements: 16, currentGamerscore: 150 } } }], NOW + DAY);
      const res = w.imp(games, NOW + 2 * DAY);
      assert.equal(res.matched_by_score, 1);
      assert.equal(res.folded, 1);
      const r = w.rows();
      assert.equal(r.length, 1);
      assert.equal(r[0].ext_id, '30');
      assert.equal(r[0].ach, 2);
      assert.equal(w.d.prepare('SELECT COUNT(*) n FROM games').get().n, 1);
      assert.deepEqual(w.imp(games, NOW + 3 * DAY).achievements_imported, 0, 'and the same file again changes nothing');
    } finally { w.a.close(); }
  });

  test('time alone finds a game (2 hours or more) but never moves a list onto it; a 360 game played on a One is found by title and score', () => {
    const w = fresh();
    try {
      w.sync([{ extId: '40', title: 'Ori', playtimeMin: 45, lastPlayedAt: NOW - 9 * DAY, meta: { devices: ['XboxOne'] } },
        { extId: '41', title: 'Hitman 3', playtimeMin: 3307, lastPlayedAt: NOW - 9 * DAY, meta: { devices: ['XboxOne'] } },
        { extId: '42', title: 'Fable II', playtimeMin: 600, lastPlayedAt: NOW - 9 * DAY, meta: { devices: ['XboxOne'], achievement: { currentAchievements: 3, currentGamerscore: 40 } } }], NOW - DAY);
      const res = w.imp([
        { title: 'Some Demo', platform: 'Xbox One', achievements_won: 1, gamerscore_won: 5, minutes: 46, achievements: [ach('d', 'Demo Ach', true, '2019-01-01')] },
        { title: 'HITMAN World of Assassination', platform: 'Xbox One', achievements_won: 28, gamerscore_won: 515, minutes: 3307, achievements: [ach('h', 'Hit', true, '2021-01-20')] },
        { title: 'Fable II', platform: 'Xbox 360', achievements_won: 3, gamerscore_won: 40, minutes: 600, achievements: [ach('f', 'Fable Ach', true, '2008-10-21')] },
      ]);
      assert.equal(res.matched_by_time, 1);
      assert.equal(res.matched_by_title, 1);
      assert.equal(res.left_out, 1, 'Some Demo: listed, not added');
      assert.equal(res.created, 0);
      assert.equal(w.d.prepare("SELECT COUNT(*) n FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.ext_id = '40'").get().n, 0);
      assert.equal(w.d.prepare("SELECT COUNT(*) n FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.ext_id = '41'").get().n, 0, 'found by time: list not guessed');
      assert.equal(w.d.prepare("SELECT COUNT(*) n FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.ext_id = '42'").get().n, 1);
      assert.equal(w.d.prepare('SELECT SUM(playtime_min) m FROM entries').get().m, 45 + 3307 + 600);
    } finally { w.a.close(); }
  });
});

test('TrueAchievements: a list with more unlocks than the collection counts, or one the tool flagged, is not taken (another gamer\'s)', () => {
  const a = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  try {
    const res = importTrueAchievements(a.app.db, { source: 'trueachievements', games: [
      { title: 'Halo 3', platform: 'Xbox 360', achievements_won: 1, gamerscore_won: 50, achievements: [ach('1', 'One', true, '2007-09-26'), ach('2', 'Two', true, '2007-09-27')] },
      { title: 'Halo Wars', platform: 'Xbox 360', achievements_won: 1, gamerscore_won: 10, mismatch: { listed: 1, collection: 2 }, achievements: [ach('3', 'Three', true, '2009-03-01')] },
    ] }, { settings: a.app.settings.all(), now: NOW });
    assert.equal(res.created, 2);
    assert.equal(res.lists_refused, 2);
    assert.equal(a.app.db.prepare('SELECT COUNT(*) n FROM achievements').get().n, 0);
  } finally { a.close(); }
});

test('TrueAchievements: an Xbox 360 game it brings back gets assumed hours like a synced 360 game (setting on), and loses them when Xbox takes it over', async () => {
  const { reconcileAssumed } = await import('../src/services/assumed.js');
  const a = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  try {
    const d = a.app.db;
    const set = a.app.settings;
    set.set({ assumed_hours: true });
    d.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('xbox', 'Xbox', '{}', 1, ?)").run(NOW - 400 * DAY);
    const ac = parseAccount(d.prepare('SELECT * FROM accounts WHERE id = 1').get());
    tx(d, () => applyItems(d, ac, [{ extId: '1', title: 'Halo 2', playtimeMin: 6000, lastPlayedAt: NOW - 9 * DAY, meta: { devices: ['XboxOne'] } }], { settings: set.all(), now: NOW - DAY, initial: true }));
    const res = importTrueAchievements(d, { source: 'trueachievements', games: [
      { title: 'Halo 3', platform: 'Xbox 360', achievements_won: 2, gamerscore_won: 30, minutes: null, achievements: [ach('1', 'Landfall', true, '2007-09-26'), ach('2', 'Finish', true, '2007-10-01'), ach('3', 'Not Yet', false, null), ach('4', 'Nor This', false, null)] },
    ] }, { settings: set.all(), now: NOW });
    assert.equal(res.created, 1);
    const copy = d.prepare("SELECT * FROM entries WHERE ext_id LIKE 'import:trueachievements%'").get();
    d.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, ttb_main, ttb_extra, ttb_complete, fetched_at) VALUES (?, 7, 'title', 'Halo 3', 600, 900, 1200, 1)").run(copy.game_id);
    reconcileAssumed(d, set);
    const assumed = d.prepare("SELECT * FROM entries WHERE ext_id = ?").get(`assumed:${copy.id}`);
    assert.ok(assumed, 'the copy gets assumed hours');
    assert.equal(assumed.playtime_min, 210, 'half its achievements of a 20-hour completion, unlocked in two sittings');
    assert.equal(assumed.game_id, copy.game_id);
    // Xbox lists the title later: the copy becomes the Xbox title, and the estimate follows it (one, not two)
    tx(d, () => applyItems(d, ac, [{ extId: '2', title: 'Halo 3', playtimeMin: 0, lastPlayedAt: NOW - DAY, meta: { devices: ['Xbox360'], beyond_cap: true } }], { settings: set.all(), now: NOW + DAY }));
    reconcileAssumed(d, set);
    const all = d.prepare("SELECT ext_id, playtime_min FROM entries WHERE ext_id LIKE 'assumed:%'").all();
    assert.equal(all.length, 1);
    assert.equal(all[0].playtime_min, 405, 'played again yesterday, 19 years on: a game you kept coming back to');
    // the setting off: nothing assumed
    set.set({ assumed_hours: false });
    reconcileAssumed(d, set);
    assert.equal(d.prepare("SELECT COUNT(*) n FROM entries WHERE ext_id LIKE 'assumed:%'").get().n, 0);
  } finally { a.close(); }
});

test('TrueAchievements: Xbox time Xbox no longer reports (Witcher 3: 173 h there, 0 here) becomes history, never play today; a later real reading adds only what is new', () => {
  const a = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  try {
    const d = a.app.db;
    const settings = a.app.settings.all();
    d.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at, last_sync_at) VALUES ('xbox', 'Xbox', '{}', 1, ?, ?)").run(NOW - 400 * DAY, NOW - DAY);
    const ac = () => parseAccount(d.prepare('SELECT * FROM accounts WHERE id = 1').get());
    tx(d, () => applyItems(d, ac(), [{ extId: '1', title: 'The Witcher 3: Wild Hunt', playtimeMin: 0, lastPlayedAt: Date.UTC(2017, 2, 1), meta: { devices: ['XboxOne'], achievement: { currentAchievements: 35, currentGamerscore: 600 } } }], { settings, now: NOW - DAY, initial: true }));
    const res = importTrueAchievements(d, { source: 'trueachievements', games: [
      { title: 'The Witcher 3: Wild Hunt', platform: 'Xbox One', achievements_won: 35, gamerscore_won: 600, minutes: 10357, started: '2016-01-02', last_win: '2017-03-01', achievements: [] },
    ] }, { settings, now: NOW });
    assert.equal(res.hours_raised, 1);
    const e = d.prepare("SELECT * FROM entries WHERE ext_id = '1'").get();
    assert.equal(e.playtime_min, 10357);
    const today = d.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ? AND kind = 'play' AND COALESCE(started_at, window_start) > ?").get(e.id, NOW - 7 * DAY).m;
    assert.equal(today, 0, 'none of it is play this week');
    assert.equal(d.prepare('SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ?').get(e.id).m, 10357);
    // Xbox still gives no time: the provider reports what is here, nothing changes
    tx(d, () => applyItems(d, ac(), [{ extId: '1', title: 'The Witcher 3: Wild Hunt', playtimeMin: 10357, lastPlayedAt: Date.UTC(2017, 2, 1), meta: { devices: ['XboxOne'] } }], { settings, now: NOW + HOUR }));
    assert.equal(d.prepare("SELECT playtime_min FROM entries WHERE ext_id = '1'").get().playtime_min, 10357);
    // you play 90 minutes and Xbox reports its real total: 90 new minutes, not 173 hours
    tx(d, () => applyItems(d, ac(), [{ extId: '1', title: 'The Witcher 3: Wild Hunt', playtimeMin: 10447, lastPlayedAt: NOW + 2 * HOUR, meta: { devices: ['XboxOne'] } }], { settings, now: NOW + 3 * HOUR }));
    const recent = d.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ? AND COALESCE(started_at, window_start) > ?").get(e.id, NOW - DAY).m;
    assert.equal(recent, 90);
  } finally { a.close(); }
});

test('A played TrueAchievements wish leaves the wish list only on confirmation', async () => {
  const title = 'Winter Orbits';
  const body = { source:'trueachievements', version:1, games:[{
    title, platform:'Xbox 360', achievements_won:1, gamerscore_won:10, minutes:48,
    achievements:[ach('91101', 'First snow', true, '2020-02-01')],
  }] };
  const addWish = async title => (await call('/games', { body:{title, status:'wishlist'} })).json.id;
  const played = await addWish(title), unplayed = await addWish('Summer Orbits');
  const game = async id => (await call('/games/' + id, { method:'GET' })).json;
  assert.equal((await call('/import/trueachievements?dry_run=true', {body})).status, 200);
  assert.equal((await game(played)).status, 'wishlist');
  assert.equal((await game(played)).minutes, 0);
  assert.equal((await call('/import/trueachievements', {body})).status, 200);
  assert.equal((await game(played)).minutes, 48);
  assert.notEqual((await game(played)).status, 'wishlist');
  assert.equal((await game(unplayed)).status, 'wishlist');
});
