// GameTrack export import: a ZIP of CSV tables. Unlock times date synced games, hours that no
// account here tracks become history, nothing is counted twice, re-import changes nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { createApp } from '../src/server.js';
import { openDb, tx } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { readZip } from '../src/services/zip.js';
import { parseCsv } from '../src/services/importer.js';
import { importGameTrack, gameTrackTables } from '../src/services/gametrack.js';
import { storeAchievements, entrySummaries, ACH_VERSION } from '../src/services/achievements.js';
import { Settings } from '../src/services/settings.js';
import { historyContext } from '../src/services/histcontext.js';

const DAY = 86_400_000;
const NOW = Date.now();
const iso = (t) => new Date(t).toISOString();
let app; let base;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

/** Build a ZIP (deflate) from { name: text }. */
function zip(files) {
  const locals = []; const central = []; let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text); const data = zlib.deflateRawSync(raw); const n = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, data); central.push(ch, n); offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

before(async () => {
  app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
  // a synced Steam account with one game (history only, no dates)
  const db = app.app.db;
  db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('steam', 'Steam', '{}', 1, ?)").run(NOW);
  const acc = parseAccount(db.prepare('SELECT * FROM accounts WHERE id = 1').get());
  tx(db, () => applyItems(db, acc, [{ extId: '620', title: 'Portal 2', playtimeMin: 900, lastPlayedAt: NOW - 100 * DAY }], { settings: app.app.settings.all(), now: NOW, initial: true }));
});
after(() => app.close());

const csv = (rows) => rows.map((r) => r.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',')).join('\n');

test('GameTrack ZIP: dates synced games, imports untracked hours once, fills details', async () => {
  const files = {
    'GameTrack_Export/manifest.json': '{"version":"1.0"}',
    'GameTrack_Export/games.csv': csv([
      ['uuid', 'title', 'poster_url', 'status', 'user_rating', 'hours_played', 'owned_platform', 'start_date', 'finish_date', 'added_date', 'summary'],
      ['A', 'Portal 2', 'https://img/portal.png', 'Finished', '9', '15.0', 'PC', '', '', '', 'Puzzles; portals, "science"'],
      ['B', 'Zelda: Echoes', '', 'A Now Playing', '0', '20.5', 'Switch', iso(NOW - 60 * DAY), iso(NOW - 10 * DAY), '', 'multi\nline'],
      ['C', 'Hollow Dreams', '', 'Wanted', '0', '0', '', '', '', '', ''],
      ['D', 'Shelf Game', '', 'Collection', '0', '0', 'PC', '', '', '', ''],
    ]),
    'GameTrack_Export/steam_games.csv': csv([['game_uuid', 'appid', 'name', 'playtime_forever'], ['A', '620', '', '900']]),
    'GameTrack_Export/steam_achievements.csv': csv([['steam_game_appid', 'name', 'achieved', 'unlock_time'],
      ['620', 'a', 'true', iso(NOW - 300 * DAY)], ['620', 'b', 'true', iso(NOW - 290 * DAY)], ['620', 'c', 'false', '']]),
    'GameTrack_Export/playthroughs.csv': csv([['uuid', 'game_uuid', 'date_started', 'date_finished', 'duration'], ['P1', 'B', iso(NOW - 55 * DAY), '', '0']]),
    'GameTrack_Export/lists.csv': csv([['uuid', 'list_name', 'list_type'], ['L1', 'Wish List', 'Wish List']]),
    'GameTrack_Export/game_lists.csv': csv([['game_uuid', 'list_uuid'], ['C', 'L1']]),
  };
  const buf = zip(files);
  assert.equal(readZip(buf).size, 7);
  const send = () => fetch(`${base}/import/gametrack`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: buf });
  const lifetime = async () => (await (await fetch(`${base}/stats/lifetime`)).json()).total_minutes;
  const before_ = await lifetime();
  const r = await send();
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.equal(j.anchors, 2, 'two unlocked Steam achievements');
  assert.equal(j.anchored_entries, 1);
  assert.equal(j.imported_titles, 1, 'only the Switch game');
  assert.equal(j.wishlist_added, 1);
  assert.equal(j.unplayed_added, 1, 'the game on the shelf comes in too, without time');
  assert.equal(app.app.db.prepare("SELECT e.playtime_min FROM entries e JOIN games g ON g.id = e.game_id WHERE g.title = 'Shelf Game'").get().playtime_min, 0);
  assert.equal(await lifetime(), before_ + 1230, 'Portal 2 not counted twice; Zelda 20.5 h added');
  const db = app.app.db;
  const portal = db.prepare("SELECT g.status, g.rating, g.cover_url, e.hist FROM entries e JOIN games g ON g.id = e.game_id WHERE e.ext_id = '620'").get();
  assert.equal(portal.status, 'beaten');
  assert.equal(portal.rating, 9);
  assert.equal(JSON.parse(portal.hist).anchors.length, 2);
  // the achievements themselves: Portal 2's three, under GameTrack's names until Steam reads them
  assert.deepEqual([j.achievements_imported, j.achievements_matched, j.achievement_entries], [3, 0, 1]);
  assert.deepEqual(db.prepare("SELECT a.ach_id, a.unlocked, a.source FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.ext_id = '620' ORDER BY a.sort").all().map((x) => ({ ...x })),
    [{ ach_id: 'a', unlocked: 1, source: 'gametrack' }, { ach_id: 'b', unlocked: 1, source: 'gametrack' }, { ach_id: 'c', unlocked: 0, source: 'gametrack' }]);
  const zelda =db.prepare("SELECT e.platform, e.playtime_min, e.hist, g.status FROM entries e JOIN games g ON g.id = e.game_id WHERE g.title = 'Zelda: Echoes'").get();
  assert.equal(zelda.platform, 'switch');
  assert.equal(zelda.status, 'playing');
  const h = JSON.parse(zelda.hist);
  assert.ok(Math.abs(h.first_played_at - (NOW - 60 * DAY)) < 1000 && Math.abs(h.last_played_at - (NOW - 10 * DAY)) < 1000, 'dated from GameTrack');
  assert.equal(db.prepare("SELECT status FROM games WHERE title = 'Hollow Dreams'").get().status, 'wishlist');
  // again: nothing changes
  const r2 = await (await send()).json();
  assert.equal(r2.import?.entries_created ?? 0, 0);
  assert.deepEqual([r2.achievements_imported, r2.achievements_matched, r2.achievements_updated], [0, 3, 0]);
  assert.equal(await lifetime(), before_ + 1230);
  // not a zip
  assert.equal((await fetch(`${base}/import/gametrack`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: 'hello' })).status, 400);
});

test('an unpacked export is read like its ZIP, and one of its tables alone is no spreadsheet', async () => {
  const files = {
    'GameTrack_Export/games.csv': csv([['uuid', 'igdb_id', 'title', 'owned_platform', 'hours_played'], ['U1', '1', 'Unpacked Game', 'Nintendo Switch', '2']]),
    'GameTrack_Export/playthroughs.csv': csv([['uuid', 'game_uuid', 'play_hours'], ['P1', 'U1', '2']]),
  };
  const send = async (path, type, body) => { const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': type }, body }); return { status: r.status, body: await r.json() }; };
  const named = Object.entries(files).map(([name, text]) => ({ name, text }));
  const zipped = await send('/import/gametrack?dry_run=true', 'application/zip', zip(files));
  const loose = await send('/import/gametrack?dry_run=true', 'application/json', JSON.stringify({ files: named }));
  assert.equal(loose.status, 200, JSON.stringify(loose.body));
  assert.deepEqual({ ...loose.body, preview_id: 0 }, { ...zipped.body, preview_id: 0 });
  assert.deepEqual(loose.body.hours_added, [{ title: 'Unpacked Game', platform: 'switch', minutes: 120 }]);
  const windows = await send('/import/gametrack?dry_run=true', 'application/zip', zip({ 'GT\\games.csv': files['GameTrack_Export/games.csv'] }));
  assert.equal(windows.body.gametrack_games, 1);
  for (const body of ['{}', '{"files":[]}', '{"files":[{"name":"games.csv"}]}', '{"files":', '[]']) assert.equal((await send('/import/gametrack', 'application/json', body)).status, 400, body);
  // a table's "name" column would otherwise make a game of every achievement
  for (const text of [files['GameTrack_Export/games.csv'], 'steam_game_appid,name,achieved\n620,Won,true', 'xbox_game_title_id,id,name\n1,1,Won', 'game_uuid,title_id,name\nA,1,Game']) {
    for (const [type, body] of [['text/csv', text], ['application/json', JSON.stringify({ csv: text })]]) {
      const r = await send('/import', type, body);
      assert.equal(r.status, 400);
      assert.match(r.body.error, /one table of a GameTrack export/);
    }
  }
});

// =====================================================================================
// GameTrack's achievements / trophies: stored with what the platforms read, never twice
// =====================================================================================
const ago = (d) => NOW - d * DAY;
const xboxTime = (ms) => new Date(ms).toISOString().replace(/\.(\d{3})Z$/, '.$10000Z'); // Xbox writes 7 fraction digits
const table = (rows) => parseCsv(csv(rows), { commaOnly: true });

/** A library synced from Steam, Xbox and PlayStation; Steam and PlayStation achievements already read. */
function library() {
  const db = openDb(':memory:');
  const settings = new Settings(db).all();
  const entries = {};
  for (const [platform, ext, title, minutes, last] of [['steam', '620', 'Portal 2', 900, ago(100)], ['xbox', '2043073184', 'Halo Infinite', 720, ago(20)], ['psn', 'CUSA00207', 'Bloodborne', 3030, ago(700)]]) {
    const id = Number(db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES (?, ?, '{}', 1, 0)").run(platform, platform).lastInsertRowid);
    const acc = parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
    tx(db, () => applyItems(db, acc, [{ extId: ext, title, playtimeMin: minutes, lastPlayedAt: last }], { settings, now: NOW, initial: true }));
    entries[platform] = db.prepare('SELECT id FROM entries WHERE account_id = ? AND ext_id = ?').get(id, ext).id;
  }
  const read = (entryId, items, opts) => { storeAchievements(db, entryId, items, opts); db.prepare('UPDATE entries SET ach_v = ?, ach_at = ? WHERE id = ?').run(ACH_VERSION, NOW, entryId); };
  read(entries.steam, [
    { id: 'ACH_A', name: 'Alpha', icon_url: 'https://steam/a.png', rarity: 40, unlocked: false },
    { id: 'ACH_B', name: 'Beta', icon_url: 'https://steam/b.png', rarity: 10, unlocked: true, unlocked_at: ago(50) },
  ]);
  read(entries.psn, [
    { id: 'NPWR08661_00:0', name: 'Platinum', grade: 'platinum', rarity: 1, unlocked: false },
    { id: 'NPWR08661_00:1', name: 'Hunter', grade: 'bronze', rarity: 60, unlocked: true, unlocked_at: null }, // earned at a time Sony does not say
  ]);
  return { db, settings, entries, read };
}

function gameTrackAchievementTables() {
  return {
    games: table([
      ['uuid', 'title', 'hours_played', 'owned_platform'],
      ['A', 'Portal 2', '15', 'PC'], ['F', 'Halo Infinite', '12', 'Xbox Series X'], ['E', 'Bloodborne', '50.5', 'PS4'],
      ['K', 'Celeste', '10', 'PC'], ['G', 'Ghost Story', '10', 'PS5'], ['X', 'Forza Rally', '0', 'Xbox One'],
    ]),
    steam_games: table([['game_uuid', 'appid', 'name', 'playtime_forever'], ['A', '620', 'Portal 2', '900'], ['K', '504230', 'Celeste', '600']]),
    steam_achievements: table([
      ['steam_game_appid', 'name', 'achieved', 'unlock_time', 'description', 'some_new_column'],
      ['620', 'ACH_A', 'true', iso(ago(300)), 'Do the first thing', 'x'], // Steam's apiname
      ['620', 'Beta', 'true', iso(ago(290)), '', 'x'], // the display name
      ['620', 'Gamma', 'false', '', '', 'x'], // Steam does not list it
      ['504230', 'C1', 'true', iso(ago(30)), 'Climb', ''], ['504230', 'C2', 'false', '', '', ''],
    ]),
    xbox_games: table([['game_uuid', 'title_id', 'modern_title_id', 'name'], ['F', '2043073184', '', 'Halo Infinite'], ['X', '999', '', 'Forza Rally']]),
    xbox_achievements: table([
      ['xbox_game_title_id', 'name', 'progress_state', 'time_unlocked', 'gamerscore'],
      ['2043073184', 'Welcome', 'Achieved', xboxTime(ago(30)), '10'], ['2043073184', 'Finisher', 'NotStarted', '', '50'],
      ['2043073184', 'Renamed Since', 'Achieved', xboxTime(ago(40)), '5'],
      ['999', 'Speed', 'Achieved', xboxTime(ago(5)), '20'], // a title nothing here has
    ]),
    playstation_games: table([
      ['game_uuid', 'np_communication_id', 'title_id', 'name', 'play_duration', 'play_count'],
      ['E', 'NPWR08661_00', 'CUSA00207', 'Bloodborne', '50.5', '40'], ['G', 'NPWR99999_00', 'PPSA01234', 'Ghost Story', '10', '3'],
    ]),
    game_trophies: table([
      ['playstation_game_npid', 'trophy_id', 'name', 'earned', 'earn_date', 'trophy_type'],
      ['NPWR08661_00', '1', 'Hunter', 'true', iso(ago(880)), 'bronze'], ['NPWR08661_00', '0', 'Platinum', 'false', '', 'platinum'],
      ['NPWR99999_00', '0', 'Ghost Platinum', 'false', '', 'platinum'], ['NPWR99999_00', '3', 'Boo', 'true', iso(ago(3)), 'bronze'],
    ]),
  };
}

const rowsOf = (db, entryId) => db.prepare('SELECT ach_id, name, description, icon_url, unlocked, unlocked_at, rarity, points, grade, source FROM achievements WHERE entry_id = ? ORDER BY sort, id').all(entryId).map((r) => ({ ...r }));
const everything = (db) => ({
  achievements: db.prepare('SELECT * FROM achievements ORDER BY id').all().map((r) => ({ ...r })),
  entries: db.prepare("SELECT id, playtime_min, baseline_min, ach_v, ach_at, ach_total, json_extract(hist, '$.anchors') anchors FROM entries ORDER BY id").all().map((r) => ({ ...r })),
  // (re-dating history makes its estimates anew: their minutes per entry are what must not move)
  sessions: db.prepare('SELECT entry_id, kind, SUM(minutes) m FROM sessions GROUP BY entry_id, kind ORDER BY entry_id, kind').all().map((r) => ({ ...r })),
});

test('GameTrack achievements land on the right entries per platform, fill gaps in what the platform read, and import once', () => {
  const { db, settings, entries } = library();
  const tables = gameTrackAchievementTables();
  const r = importGameTrack(db, tables, { settings, now: NOW });
  const imported = (platform, title) => db.prepare("SELECT id FROM entries WHERE account_id IS NULL AND platform = ? AND title = ?").get(platform, title)?.id;
  const celeste = imported('steam', 'Celeste');
  const ghost = imported('psn', 'Ghost Story');
  assert.ok(celeste && ghost, 'titles no account tracks were imported as history');
  assert.deepEqual(
    [r.achievements_imported, r.achievements_matched, r.achievements_updated, r.achievements_unmatched, r.achievement_entries],
    [2 + 3 + 2 + 1, 2 + 2, 2, 1, 6],
    'new: Celeste 2, Halo 3, Ghost Story 2, Forza Rally 1; known: Portal 2 and Bloodborne 2 each, 2 of them added to; not stored: Gamma (Steam lists Portal 2 without it)',
  );

  // Steam: the apiname in GameTrack's name column, or the display name; Steam's rarity and icons stand
  assert.deepEqual(rowsOf(db, entries.steam), [
    { ach_id: 'ACH_A', name: 'Alpha', description: 'Do the first thing', icon_url: 'https://steam/a.png', unlocked: 1, unlocked_at: Date.parse(iso(ago(300))), rarity: 40, points: null, grade: null, source: null },
    { ach_id: 'ACH_B', name: 'Beta', description: null, icon_url: 'https://steam/b.png', unlocked: 1, unlocked_at: ago(50), rarity: 10, points: null, grade: null, source: null },
  ], "GameTrack's unlock fills a locked one; Steam's own unlock time wins; nothing Steam doesn't list is added");
  // PlayStation, by trophy set: the earned time Sony did not give comes from GameTrack
  assert.deepEqual(rowsOf(db, entries.psn).map((x) => [x.ach_id, x.unlocked, x.unlocked_at, x.rarity, x.source]), [
    ['NPWR08661_00:0', 0, null, 1, null], ['NPWR08661_00:1', 1, Date.parse(iso(ago(880))), 60, null]]);
  // a title no account reads yet: GameTrack's rows (Xbox: no ids in the table - ids of their own)
  assert.deepEqual(rowsOf(db, entries.xbox).map((x) => [x.ach_id, x.name, x.unlocked, x.points, x.source]), [
    ['gt:welcome', 'Welcome', 1, 10, 'gametrack'], ['gt:finisher', 'Finisher', 0, 50, 'gametrack'], ['gt:renamed since', 'Renamed Since', 1, 5, 'gametrack']]);
  // titles imported as history get theirs, under the platforms' ids
  assert.deepEqual(rowsOf(db, celeste).map((x) => [x.ach_id, x.unlocked, x.description]), [['C1', 1, 'Climb'], ['C2', 0, null]]);
  assert.deepEqual(rowsOf(db, ghost).map((x) => [x.ach_id, x.name, x.grade, x.unlocked]), [['NPWR99999_00:0', 'Ghost Platinum', 'platinum', 0], ['NPWR99999_00:3', 'Boo', 'bronze', 1]]);
  const sums = entrySummaries(db, db.prepare('SELECT * FROM entries WHERE id IN (?, ?)').all(ghost, entries.xbox));
  assert.deepEqual([sums.get(ghost).total, sums.get(ghost).unlocked, sums.get(ghost).completed], [2, 1, false]);
  assert.deepEqual([sums.get(entries.xbox).total, sums.get(entries.xbox).points, sums.get(entries.xbox).points_total], [3, 15, 65]);
  // only achievements: totals as without them
  assert.deepEqual(db.prepare('SELECT title, playtime_min FROM entries ORDER BY id').all().map((x) => [x.title, x.playtime_min]),
    [['Portal 2', 900], ['Halo Infinite', 720], ['Bloodborne', 3030], ['Celeste', 600], ['Ghost Story', 600], ['Forza Rally', 0]]);
  assert.deepEqual(db.prepare('SELECT e.id FROM entries e LEFT JOIN sessions s ON s.entry_id = e.id GROUP BY e.id HAVING COALESCE(SUM(s.minutes), 0) != e.playtime_min').all(), []);

  // the same export again changes nothing
  const snap = everything(db);
  const r2 = importGameTrack(db, gameTrackAchievementTables(), { settings, now: NOW + DAY });
  assert.deepEqual([r2.achievements_imported, r2.achievements_updated, r2.achievements_matched], [0, 0, 2 + 2 + 2 + 3 + 2 + 1]);
  assert.deepEqual(everything(db), snap);
});

test('GameTrack first, the platform read later: one row per achievement, the platform wins, unlocks are kept', () => {
  const { db, settings, entries, read } = library();
  importGameTrack(db, gameTrackAchievementTables(), { settings, now: NOW });
  // Xbox reads Halo: its own ids, rarity, and Welcome locked (a glitchy reply) - GameTrack's unlock stays
  read(entries.xbox, [
    { id: '1', name: 'Welcome', rarity: 30, points: 10, icon_url: 'https://xbox/1.png', unlocked: false },
    { id: '2', name: 'FINISHER', rarity: 2.5, points: 50, unlocked: true, unlocked_at: ago(1) },
    { id: '3', name: 'Secret Ending', rarity: 0.4, points: 100, unlocked: false },
  ], { complete: true });
  assert.deepEqual(rowsOf(db, entries.xbox).map((x) => [x.ach_id, x.name, x.unlocked, x.unlocked_at, x.rarity, x.icon_url, x.source]), [
    ['1', 'Welcome', 1, Date.parse(xboxTime(ago(30)).replace(/(\.\d{3})\d+/, '$1')), 30, 'https://xbox/1.png', null],
    ['2', 'FINISHER', 1, ago(1), 2.5, null, null],
    ['3', 'Secret Ending', 0, null, 0.4, null, null],
  ], 'renamed to the platform ids (same row), what only GameTrack listed is dropped by a complete list');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM achievements WHERE entry_id = ? AND ach_id LIKE 'gt:%'").get(entries.xbox).n, 0);
  // the same read again, and GameTrack again: nothing changes, nothing is duplicated
  const snap = everything(db);
  storeAchievements(db, entries.xbox, [{ id: '1', name: 'Welcome', rarity: 30, points: 10, icon_url: 'https://xbox/1.png', unlocked: false }], { complete: false });
  const r = importGameTrack(db, gameTrackAchievementTables(), { settings, now: NOW + DAY });
  assert.deepEqual(everything(db), snap);
  assert.equal(r.achievements_imported, 0);
  assert.equal(r.achievements_unmatched, 1 + 1, 'Gamma and Renamed Since: their titles are listed by the platform without them');
  // a PlayStation read of one trophy set leaves rows of another set alone
  const ghost = db.prepare("SELECT id FROM entries WHERE platform = 'psn' AND title = 'Ghost Story'").get().id;
  db.prepare("UPDATE achievements SET ach_id = 'NPWR99999_00:gt:boo', source = 'gametrack' WHERE entry_id = ? AND ach_id = 'NPWR99999_00:3'").run(ghost);
  storeAchievements(db, ghost, [{ id: 'NPWR11111_00:0', name: 'Other Set', unlocked: false }], { complete: true });
  assert.deepEqual(rowsOf(db, ghost).map((x) => x.ach_id).sort(), ['NPWR11111_00:0', 'NPWR99999_00:0', 'NPWR99999_00:gt:boo']);
  storeAchievements(db, ghost, [{ id: 'NPWR99999_00:0', name: 'Ghost Platinum', unlocked: false }, { id: 'NPWR99999_00:3', name: 'Boo', unlocked: false, rarity: 12 }], { complete: true });
  assert.deepEqual(rowsOf(db, ghost).filter((x) => x.ach_id.startsWith('NPWR99999_00')).map((x) => [x.ach_id, x.unlocked, x.rarity, x.source]),
    [['NPWR99999_00:0', 0, null, null], ['NPWR99999_00:3', 1, 12, null]]);
});

test('GameTrack achievement tables are read defensively: other column names, epoch times, missing tables, rows without ids or names', () => {
  const { db, settings, entries } = library();
  db.prepare('DELETE FROM achievements').run(); // nothing read by the platforms yet
  const r = importGameTrack(db, {
    games: table([['uuid', 'title', 'hours_played', 'owned_platform'], ['A', 'Portal 2', '15', 'PC'], ['F', 'Halo Infinite', '12', 'Xbox']]),
    steam_games: table([['game_uuid', 'appid'], ['A', '620']]),
    steam_achievements: table([
      ['steam_game_appid', 'apiName', 'displayName', 'achieved', 'unlockTime', 'percent'],
      ['620', 'ACH_C', 'Charlie', '1', String(Math.floor(ago(12) / 1000)), '3.5'], // epoch seconds
      ['620', '', '', '1', String(Math.floor(ago(12) / 1000)), ''], // nothing to know it by
    ]),
    xbox_games: table([['game_uuid', 'title_id'], ['F', '2043073184']]),
    xbox_achievements: table([['xbox_game_title_id', 'achievement_id', 'name', 'time_unlocked'], ['2043073184', '7', 'Seven', xboxTime(ago(2))], ['2043073184', '8', 'Eight', '']]),
  }, { settings, now: NOW });
  assert.equal(r.achievements_unmatched, 0);
  assert.deepEqual(rowsOf(db, entries.steam).map((x) => [x.ach_id, x.name, x.unlocked, x.unlocked_at, x.rarity]), [['ACH_C', 'Charlie', 1, Math.floor(ago(12) / 1000) * 1000, 3.5]], 'apiName / displayName columns, an epoch-seconds unlock time; a row with neither id nor name is skipped');
  assert.deepEqual(rowsOf(db, entries.xbox).map((x) => [x.ach_id, x.unlocked, x.unlocked_at != null]), [['7', 1, true], ['8', 0, false]], "Xbox's own ids when the table has them");
  // no achievement tables at all: nothing to do
  const none = importGameTrack(db, { games: table([['uuid', 'title'], ['Z', 'Nothing']]) }, { settings, now: NOW });
  assert.deepEqual([none.achievements_imported, none.achievements_matched, none.achievements_unmatched], [0, 0, 0]);
});

// GameTrack 7: a Switch game is found by Nintendo's title id (GameTrack names it as IGDB does,
// Nintendo as it sells it, and owned_platform can be wrong), the diary's sessions date history, and
// Xbox achievements carry Xbox's own ids.
function switchLibrary({ nintendo = true } = {}) {
  const db = openDb(':memory:');
  const settings = new Settings(db).all();
  if (nintendo) {
    db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('nintendo', 'Nintendo', '{}', 1, 0)").run();
    const acc = parseAccount(db.prepare('SELECT * FROM accounts WHERE id = 1').get());
    tx(db, () => applyItems(db, acc, [
      { extId: '010019A01E2F2000', title: 'Metroid Prime 4: Beyond – Nintendo Switch 2 Edition', playtimeMin: 400, lastPlayedAt: ago(3) },
      { extId: '010089C01E9CA000', title: 'SteamWorld Heist II', playtimeMin: 42, lastPlayedAt: ago(30) },
    ], { settings, now: NOW, initial: true }));
  }
  return { db, settings };
}
const switchTables = () => {
  const t = (rows) => parseCsv(csv(rows), { commaOnly: true });
  return {
    games: t([['uuid', 'title', 'status', 'user_rating', 'hours_played', 'owned_platform', 'start_date', 'finish_date', 'added_date'],
      ['M', 'Metroid Prime 4: Beyond', 'Finished', '9', '6.666666666666667', 'Switch 2', '', '', ''],
      ['S', 'SteamWorld Heist II', '', '0', '0.7', 'Series X', '', '', '']]), // GameTrack says Series X: Nintendo's history says otherwise
    nintendo_games: t([['game_uuid', 'title_id', 'product_id', 'name', 'platform', 'image_url', 'total_played_minutes', 'total_played_days', 'first_played_at', 'last_played'],
      ['M', '010019a01e2f2000', '', 'Metroid Prime 4: Beyond – Nintendo Switch 2 Edition', 'Switch 2', '', '400', '5', iso(ago(20)), iso(ago(3))],
      ['S', '010089c01e9ca000', '', 'SteamWorld Heist II', 'Switch', '', '42', '2', iso(ago(40)), iso(ago(30))]]),
    diary: t([['uuid', 'game_uuid', 'kind', 'date', 'hours_played', 'source'],
      ['d1', 'M', 'session', iso(ago(10) + 3_600_000), '2.5', 'nintendo'],
      ['d2', 'M', 'session', iso(ago(4) + 3_600_000), '1.0', 'nintendo'],
      ['d3', 'M', 'finished', iso(ago(3)), '6.6', 'status']]), // not a session: not evidence of a day played
  };
};

test('GameTrack Switch games: matched by Nintendo title id, never counted twice, dated by the diary; details filled', () => {
  const { db, settings } = switchLibrary();
  const r = importGameTrack(db, switchTables(), { settings, now: NOW });
  assert.equal(r.skipped_synced, 2, 'both are counted by the Nintendo account here');
  assert.deepEqual([r.imported_titles, r.hours_added], [0, []]);
  assert.deepEqual(db.prepare('SELECT title, playtime_min FROM entries ORDER BY id').all().map((x) => [x.title, x.playtime_min]),
    [['Metroid Prime 4: Beyond – Nintendo Switch 2 Edition', 400], ['SteamWorld Heist II', 42]], 'no hours added, no entry made');
  const metroid = db.prepare("SELECT e.hist, g.status, g.rating FROM entries e JOIN games g ON g.id = e.game_id WHERE e.ext_id = '010019A01E2F2000'").get();
  assert.deepEqual([metroid.status, metroid.rating], ['beaten', 9], 'found by its id, under another name');
  assert.deepEqual(JSON.parse(metroid.hist).anchors, [ago(10) + 3_600_000, ago(4) + 3_600_000], "the diary's two sessions, not its 'finished' note");
});

test('GameTrack Switch games with no Nintendo account here: Nintendo\'s minutes and dates as GameTrack read them; a second import adds nothing', () => {
  const { db, settings } = switchLibrary({ nintendo: false });
  const r = importGameTrack(db, switchTables(), { settings, now: NOW });
  assert.deepEqual(r.hours_added, [{ title: 'Metroid Prime 4: Beyond', platform: 'switch', minutes: 400 }, { title: 'SteamWorld Heist II', platform: 'switch', minutes: 42 }],
    "Nintendo's minutes (not GameTrack's rounded hours), on Switch (not the Series X GameTrack says)");
  const heist = db.prepare("SELECT platform, playtime_min, hist FROM entries WHERE title = 'SteamWorld Heist II'").get();
  assert.equal(heist.platform, 'switch');
  assert.equal(heist.playtime_min, 42);
  const again = importGameTrack(db, switchTables(), { settings, now: NOW + DAY });
  assert.deepEqual([again.imported_titles, again.hours_added, again.already_imported], [0, [], 2]);
  assert.equal(db.prepare('SELECT SUM(playtime_min) n FROM entries').get().n, 442);
});

test('GameTrack Xbox achievements under the "id" column keep Xbox\'s own ids, so a later Xbox read updates them', () => {
  const { db, settings, entries } = library();
  const t = (rows) => parseCsv(csv(rows), { commaOnly: true });
  importGameTrack(db, {
    games: t([['uuid', 'title', 'hours_played', 'owned_platform'], ['H', 'Halo Infinite', '12', 'XSX']]),
    xbox_games: t([['game_uuid', 'title_id', 'modern_title_id', 'name'], ['H', '2043073184', '2043073184', 'Halo Infinite']]),
    xbox_achievements: t([['xbox_game_title_id', 'id', 'name', 'description', 'score', 'progress_state', 'time_unlocked'],
      ['2043073184', '9', 'Welcome', 'Start', '10', 'Achieved', iso(ago(5))], ['2043073184', '26', 'Finisher', 'Finish', '50', 'NotStarted', '']]),
  }, { settings, now: NOW });
  assert.deepEqual(rowsOf(db, entries.xbox).map((x) => [x.ach_id, x.name, x.unlocked]), [['9', 'Welcome', 1], ['26', 'Finisher', 0]]);
});

test('a rarity of 0 is not known (GameTrack writes it for Xbox 360 achievements): it is no rare unlock', () => {
  const { db, settings, entries } = library();
  const t = (rows) => parseCsv(csv(rows), { commaOnly: true });
  importGameTrack(db, {
    games: t([['uuid', 'title', 'hours_played', 'owned_platform'], ['H', 'Halo Infinite', '12', 'XSX']]),
    xbox_games: t([['game_uuid', 'title_id', 'modern_title_id', 'name'], ['H', '2043073184', '2043073184', 'Halo Infinite']]),
    xbox_achievements: t([['xbox_game_title_id', 'id', 'name', 'score', 'progress_state', 'time_unlocked', 'rarity'],
      ['2043073184', '1', 'Unknown Rarity', '10', 'Achieved', iso(ago(5)), '0'], ['2043073184', '2', 'Truly Rare', '10', 'Achieved', iso(ago(4)), '0.4']]),
  }, { settings, now: NOW });
  assert.deepEqual(db.prepare('SELECT name, rarity FROM achievements WHERE entry_id = ? ORDER BY ach_id').all(entries.xbox).map((r) => [r.name, r.rarity]),
    [['Unknown Rarity', null], ['Truly Rare', 0.4]]);
});

test('GameTrack\'s "Wanted" on a game played since is no wish: the status is left as it was', () => {
  const { db, settings, entries } = library();
  const t = (rows) => parseCsv(csv(rows), { commaOnly: true });
  importGameTrack(db, {
    games: t([['uuid', 'title', 'status', 'hours_played', 'owned_platform'], ['P', 'Portal 2', 'Wanted', '15', 'PC'], ['W', 'Not Yet Bought', 'Wanted', '0', 'PC']]),
    steam_games: t([['game_uuid', 'appid', 'name', 'playtime_forever'], ['P', '620', 'Portal 2', '900']]),
  }, { settings, now: NOW });
  const status = (title) => db.prepare('SELECT status FROM games WHERE title = ?').get(title)?.status;
  assert.equal(status('Portal 2'), 'unset', '15 hours played: not on a wish list');
  assert.equal(status('Not Yet Bought'), 'wishlist');
  assert.ok(entries.steam);
});

test('GameTrack\'s "Wanted" on a game an account here already holds is no wish either (owned, never started)', () => {
  const { db, settings } = library();
  const t = (rows) => parseCsv(csv(rows), { commaOnly: true });
  db.prepare('UPDATE entries SET playtime_min = 0 WHERE ext_id = ?').run('620'); // in the Steam library, no time yet
  importGameTrack(db, {
    games: t([['uuid', 'title', 'status', 'hours_played', 'owned_platform'], ['P', 'Portal 2', 'Wanted', '0', 'PC']]),
    steam_games: t([['game_uuid', 'appid', 'name', 'playtime_forever'], ['P', '620', 'Portal 2', '0']]),
  }, { settings, now: NOW });
  assert.equal(db.prepare("SELECT status FROM games WHERE title = 'Portal 2'").get().status, 'unset');
});

test('GameTrack\'s IGDB ids: taken for games the import brings and where IGDB found nothing; never over a Steam-id or hand-made match', () => {
  const { db, settings } = library();
  const t = (rows) => parseCsv(csv(rows), { commaOnly: true });
  const gameId = (title) => db.prepare('SELECT id FROM games WHERE title = ?').get(title).id;
  const meta = (title) => db.prepare('SELECT igdb_id, matched_by, locked, fetched_at, name FROM game_meta WHERE game_id = ?').get(gameId(title)) || null;
  const setMeta = (title, igdbId, by, locked = 0) => db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, name, fetched_at, tries) VALUES (?, ?, ?, ?, 'Old', ?, 1)").run(gameId(title), igdbId, by, locked, NOW);
  setMeta('Portal 2', 72, 'steam');          // matched by its Steam id: stays
  setMeta('Halo Infinite', null, 'none');    // IGDB found nothing by the title: GameTrack's id fills in
  setMeta('Bloodborne', 7334, 'manual', 1);  // set by hand: stays
  const tables = {
    games: t([['uuid', 'igdb_id', 'title', 'status', 'hours_played', 'owned_platform'],
      ['P', '999', 'Portal 2', '', '15', 'PC'], ['H', '103281', 'Halo Infinite', '', '12', 'XSX'], ['B', '111', 'Bloodborne', '', '50', 'PS4'],
      ['F', '92550', 'Fable', 'Wanted', '0', 'Series X'], ['M', '314272', 'Masters of Albion', '', '0.5', 'PC'], ['N', '', 'No Id Game', 'Wanted', '0', 'PC'], ['Z', 'abc', 'Bad Id Game', 'Wanted', '0', 'PC']]),
    steam_games: t([['game_uuid', 'appid', 'name', 'playtime_forever'], ['P', '620', 'Portal 2', '900']]),
    xbox_games: t([['game_uuid', 'title_id', 'modern_title_id', 'name'], ['H', '2043073184', '2043073184', 'Halo Infinite']]),
    playstation_games: t([['game_uuid', 'title_id', 'np_communication_id', 'name', 'play_duration'], ['B', 'CUSA00207', 'NPWR08661_00', 'Bloodborne', '50']]),
  };
  const r = importGameTrack(db, tables, { settings, now: NOW });
  assert.equal(r.matches, 3, 'Halo Infinite, Fable, Masters of Albion');
  assert.deepEqual([meta('Portal 2').igdb_id, meta('Portal 2').matched_by], [72, 'steam']);
  assert.deepEqual([meta('Bloodborne').igdb_id, meta('Bloodborne').matched_by], [7334, 'manual']);
  // details wait for the next IGDB pass (fetched_at 0), and nothing stale is kept meanwhile
  assert.deepEqual({ ...meta('Halo Infinite') }, { igdb_id: 103281, matched_by: 'import', locked: 0, fetched_at: 0, name: null });
  assert.deepEqual([meta('Fable').igdb_id, meta('Fable').matched_by], [92550, 'import'], 'the game picked in GameTrack, not what its title alone finds');
  assert.deepEqual([meta('Masters of Albion').igdb_id, meta('Masters of Albion').matched_by], [314272, 'import']);
  assert.equal(meta('No Id Game'), null);
  assert.equal(meta('Bad Id Game'), null);
  // a title match on a game the import itself brought gives way to the id picked in GameTrack...
  db.prepare("UPDATE game_meta SET igdb_id = 521, matched_by = 'title', name = 'Fable', fetched_at = ? WHERE game_id = ?").run(NOW, gameId('Fable'));
  // ...but not on a game an account tracks (GameTrack matched those by title too)
  db.prepare("UPDATE game_meta SET igdb_id = 5, matched_by = 'title', name = 'Halo Infinite', fetched_at = ? WHERE game_id = ?").run(NOW, gameId('Halo Infinite'));
  const again = importGameTrack(db, tables, { settings, now: NOW });
  assert.equal(again.matches, 1);
  assert.equal(meta('Fable').igdb_id, 92550);
  assert.equal(meta('Halo Infinite').igdb_id, 5);
  // a third import has nothing left to change
  assert.equal(importGameTrack(db, tables, { settings, now: NOW }).matches, 0);
});

// =====================================================================================
// The whole export: every game, each platform's hours, the statuses GameTrack 7 shows
// =====================================================================================
const empty = () => { const db = openDb(':memory:'); return { db, settings: new Settings(db).all() }; };
const copies = (db, title) => db.prepare('SELECT platform, playtime_min FROM entries WHERE title = ? ORDER BY platform, playtime_min').all(title).map((e) => [e.platform, e.playtime_min]);
const total = (db) => db.prepare('SELECT COALESCE(SUM(playtime_min), 0) n FROM entries').get().n;
const GAMES = ['uuid', 'igdb_id', 'title', 'release_date', 'owned_platform', 'game_state', 'completion_state', 'status', 'hours_played', 'user_rating', 'start_date', 'finish_date'];

test('GameTrack: each platform\'s hours are a copy of their own, and hours only GameTrack has are kept', () => {
  const { db, settings } = empty();
  const tables = () => ({
    games: table([GAMES,
      ['A', '1', 'Two Homes', '2015-01-01', 'PC', '3', '0', '', '10', '0', '', ''], // Steam's 10 h, and 4 h on Switch
      ['B', '2', 'Quiet Xbox', '2016-01-01', 'PC', '3', '0', '', '7.5', '0', '', ''], // Steam says 2 h: the 7.5 are Xbox's
      ['C', '3', 'Old Console', '1998-01-01', 'N64', '3', '0', '', '30', '0', '', ''],
      ['D', '4', 'Typed Play', '2020-01-01', 'XONE', '3', '0', '', '0', '0', '', ''],
      ['E', '5', 'Only Unlocks', '2010-01-01', 'X360', '3', '0', '', '0', '0', '', ''],
      ['F', '6', 'No Platform', '2011-01-01', '', '3', '0', '', '0', '0', '', '']]),
    steam_games: table([['game_uuid', 'appid', 'playtime_forever'], ['A', '11', '600'], ['B', '12', '120']]),
    nintendo_games: table([['game_uuid', 'title_id', 'total_played_minutes'], ['A', '0100', '240']]),
    xbox_games: table([['game_uuid', 'title_id', 'last_time_played'], ['B', '77', iso(ago(90))], ['E', '78', iso(ago(4000))]]),
    playthroughs: table([['uuid', 'game_uuid', 'platform', 'play_hours'], ['p', 'D', 'XONE', '9'], ['q', 'A', 'PC', '10']]),
  });
  const r = importGameTrack(db, tables(), { settings, now: NOW });
  assert.deepEqual(copies(db, 'Two Homes'), [['steam', 600], ['switch', 240]]);
  assert.deepEqual(copies(db, 'Quiet Xbox'), [['steam', 120], ['xbox', 450]]);
  assert.deepEqual(copies(db, 'Old Console'), [['n64', 1800]]);
  assert.deepEqual(copies(db, 'Typed Play'), [['xbox', 540]], 'hours typed on the playthrough only');
  assert.deepEqual(copies(db, 'Only Unlocks'), [['xbox', 0]]);
  assert.equal(db.prepare("SELECT last_played_at FROM entries WHERE title = 'Only Unlocks'").get().last_played_at, ago(4000));
  assert.deepEqual(copies(db, 'No Platform'), [['import', 0]], 'no platform is made up');
  assert.equal(r.unplayed_added, 2);
  const before_ = total(db);
  const again = importGameTrack(db, tables(), { settings, now: NOW + DAY });
  assert.deepEqual([again.hours_added, again.unplayed_added, again.import.entries_created, total(db)], [[], 0, 0, before_]);
});

test('GameTrack: the status is the one the app shows, not the older text beside it', () => {
  const { db, settings } = empty();
  importGameTrack(db, { games: table([GAMES,
    ['1', '', 'Is Paused', '', 'PC', '1', '0', 'A Now Playing', '1', '0', '', ''],
    ['2', '', 'Is Playing', '', 'PC', '2', '0', 'Wanted', '1', '0', iso(ago(500)), ''],
    ['3', '', 'Is Owned', '', 'PC', '3', '0', 'A Now Playing', '1', '0', '', ''],
    ['4', '', 'Is Next', '', 'PC', '3', '0', 'B Play Next', '0', '0', '', ''],
    ['5', '', 'Is Beaten', '', 'PC', '4', '1', '', '1', '8', iso(ago(50)), iso(ago(40))],
    ['6', '', 'Is Complete', '', 'PC', '4', '3', 'Finished', '1', '0', '', iso(ago(30))],
    ['7', '', 'Is Dropped', '', 'PC', '5', '0', '', '1', '0', '', iso(ago(20))],
    ['8', '', 'Is Wanted', '', '', '6', '0', '', '0', '0', '', '']]) }, { settings, now: NOW });
  const g = Object.fromEntries(db.prepare('SELECT title, status FROM games').all().map((x) => [x.title.slice(3), x.status]));
  assert.deepEqual(g, { Paused: 'paused', Playing: 'playing', Owned: 'unset', Next: 'backlog', Beaten: 'beaten', Complete: 'completed', Dropped: 'dropped', Wanted: 'wishlist' });
  assert.deepEqual(db.prepare('SELECT COUNT(started_on) s, COUNT(beaten_on) b, COUNT(completed_on) c, COUNT(dropped_on) d, COUNT(rating) r FROM games').get(), Object.assign(Object.create(null), { s: 2, b: 1, c: 1, d: 1, r: 1 }));
});

test('GameTrack: a remake and its original are two games; a second row of one game is not', () => {
  const { db, settings } = empty();
  const games = (extra) => table([GAMES,
    ['O', '10', 'Same Name', '2005-03-01', 'PS2', '4', '1', '', '12', '7', '', ''],
    ['R', '20', 'Same Name', '2023-03-01', 'PC', '5', '0', '', String(20 + extra), '9', '', ''],
    ['K', '30', 'One Game', '2012-01-01', 'PC', '4', '1', '', '5', '0', '', ''],
    ['L', '31', 'One Game', '4001-01-01', '', '3', '0', '', '0', '0', '', '']]);
  const r = importGameTrack(db, { games: games(0) }, { settings, now: NOW });
  const list = () => db.prepare("SELECT g.id, g.status, g.rating, e.platform, e.playtime_min m, x.igdb_id FROM games g JOIN entries e ON e.game_id = g.id JOIN game_meta x ON x.game_id = g.id WHERE g.title = 'Same Name' ORDER BY x.igdb_id").all();
  assert.deepEqual(list().map((x) => [x.igdb_id, x.status, x.rating, x.platform, x.m]), [[10, 'beaten', 7, 'ps2', 720], [20, 'dropped', 9, 'pc', 1200]]);
  assert.deepEqual([r.separate_titles, r.joined_titles], [['Same Name'], ['One Game']]);
  assert.equal(db.prepare("SELECT igdb_id FROM game_meta m JOIN games g ON g.id = m.game_id WHERE g.title = 'One Game'").get().igdb_id, 30);
  // the original is now the one played most: each still finds its own copy
  importGameTrack(db, { games: table([GAMES, ['O', '10', 'Same Name', '2005-03-01', 'PS2', '4', '1', '', '40', '7', '', ''], ['R', '20', 'Same Name', '2023-03-01', 'PC', '5', '0', '', '21', '9', '', '']]) }, { settings, now: NOW });
  assert.deepEqual(list().map((x) => [x.igdb_id, x.m]), [[10, 2400], [20, 1260]]);
});

test('GameTrack: the diary\'s sessions become sessions, a day without an hour stays a day, and never more than the total', () => {
  const { db, settings } = empty();
  const day = (n) => iso(ago(n)).slice(0, 10);
  const tables = (minutes, more = []) => ({
    games: table([GAMES, ['S', '1', 'Diary Game', '2020-01-01', 'Switch', '3', '0', '', String(minutes / 60), '0', '', '']]),
    nintendo_games: table([['game_uuid', 'title_id', 'total_played_minutes'], ['S', '0100', String(minutes)]]),
    diary: table([['uuid', 'game_uuid', 'kind', 'date', 'hours_played', 'source'],
      ['a', 'S', 'session', `${day(9)}T00:00:00.000Z`, '1', 'nintendo'], ['b', 'S', 'session', `${day(6)}T00:00:00.000Z`, '0.5', 'nintendo'],
      ['c', 'S', 'session', `${day(6)}T00:00:00.000Z`, '0.5', 'nintendo'], ['d', 'S', 'finished', iso(ago(5)), '2', 'status'], ...more]),
  });
  importGameTrack(db, tables(117), { settings, now: NOW });
  const plays = () => db.prepare("SELECT minutes, started_at, window_start FROM sessions WHERE kind = 'play' ORDER BY window_start").all();
  const at = (n) => { const [y, m, d] = day(n).split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  assert.deepEqual(plays().map((s) => [s.minutes, s.started_at, s.window_start]), [[57, null, at(9)], [60, null, at(6)]], 'the oldest gives way: Nintendo says 117 minutes');
  assert.equal(total(db), 117);
  importGameTrack(db, tables(147, [['e', 'S', 'session', `${day(2)}T00:00:00.000Z`, '0.5', 'nintendo']]), { settings, now: NOW });
  assert.deepEqual([plays().map((s) => s.minutes), total(db)], [[57, 60, 30], 147]);
  importGameTrack(db, tables(147, [['e', 'S', 'session', `${day(2)}T00:00:00.000Z`, '0.5', 'nintendo']]), { settings, now: NOW });
  assert.deepEqual([plays().length, total(db)], [3, 147]);
});

test('GameTrack beside linked accounts: only what they lack is added, and more hours than an account has are asked about', () => {
  const { db, settings, entries } = library();
  const tables = () => ({
    games: table([GAMES,
      ['P', '1', 'Portal 2', '2011-01-01', 'PC', '4', '1', '', '15', '0', '', ''], ['H', '2', 'Halo Infinite', '2021-01-01', 'XSX', '3', '0', '', '40', '0', '', '']]),
    steam_games: table([['game_uuid', 'appid', 'playtime_forever'], ['P', '620', '900']]),
    nintendo_games: table([['game_uuid', 'title_id', 'total_played_minutes'], ['P', '0100', '300']]), // no Nintendo account here
    xbox_games: table([['game_uuid', 'title_id'], ['H', '2043073184']]),
  });
  const r = importGameTrack(db, tables(), { settings, now: NOW });
  assert.deepEqual(r.hours_added, [{ title: 'Portal 2', platform: 'switch', minutes: 300 }]);
  assert.deepEqual(r.hours_raised, [{ title: 'Halo Infinite', platform: 'xbox', minutes: 2400 - 720 }]);
  assert.deepEqual(copies(db, 'Portal 2'), [['steam', 900], ['switch', 300]]);
  const halo = db.prepare('SELECT playtime_min, hist FROM entries WHERE id = ?').get(entries.xbox);
  assert.equal(halo.playtime_min, 2400);
  assert.deepEqual([JSON.parse(halo.hist).same_play.imported_min, JSON.parse(halo.hist).same_play.platform_min], [2400, 720]);
  assert.deepEqual(db.prepare('SELECT e.id FROM entries e LEFT JOIN sessions s ON s.entry_id = e.id GROUP BY e.id HAVING COALESCE(SUM(s.minutes), 0) != e.playtime_min').all(), []);
  const before_ = total(db);
  const again = importGameTrack(db, tables(), { settings, now: NOW + DAY });
  assert.deepEqual([again.hours_added, again.hours_raised, total(db)], [[], [], before_]);
});

test('GameTrack: a line break inside an achievement\'s text splits no row, and rows it wrote but Vestigo could not read are told', () => {
  const files = new Map(Object.entries({
    'X/games.csv': 'uuid,title\nA,Portal 2\n',
    'X/steam_achievements.csv': 'steam_game_appid,name,description,achieved\n620,one,First line\nsecond line,true\n620,two,Plain,false\n',
    'X/xbox_achievements.csv': 'xbox_game_title_id,name\n1,a\n',
    'X/manifest.json': JSON.stringify({ counts: { games: 1, steamAchievements: 2, xboxAchievements: 3 } }),
  }).map(([k, v]) => [k, Buffer.from(v)]));
  const tables = gameTrackTables(files);
  assert.deepEqual(tables.steam_achievements.map((a) => ({ ...a })), [
    { steam_game_appid: '620', name: 'one', description: 'First line\nsecond line', achieved: 'true' },
    { steam_game_appid: '620', name: 'two', description: 'Plain', achieved: 'false' }]);
  assert.deepEqual(tables.unread, [{ table: 'xbox_achievements', wrote: 3, read: 1 }]);
});

test('GameTrack first, the account linked later: the account takes the copy, sessions and all, once', () => {
  const { db, settings } = empty();
  importGameTrack(db, {
    games: table([GAMES, ['S', '1', 'Later Linked', '2020-01-01', 'Switch', '3', '0', '', '2', '0', '', '']]),
    nintendo_games: table([['game_uuid', 'title_id', 'total_played_minutes'], ['S', '0100', '120']]),
    diary: table([['uuid', 'game_uuid', 'kind', 'date', 'hours_played', 'source'], ['a', 'S', 'session', `${iso(ago(9)).slice(0, 10)}T00:00:00.000Z`, '1', 'nintendo']]),
  }, { settings, now: NOW });
  db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('nintendo', 'Me', '{}', 1, 0)").run();
  const acc = parseAccount(db.prepare('SELECT * FROM accounts').get());
  tx(db, () => applyItems(db, acc, [{ extId: '0100', title: 'Later Linked', playtimeMin: 125, lastPlayedAt: ago(2) }], { settings, now: NOW, initial: true }));
  assert.deepEqual(copies(db, 'Later Linked'), [['nintendo', 125]]);
  assert.equal(db.prepare("SELECT SUM(minutes) n FROM sessions WHERE kind = 'play'").get().n, 60);
});

test('GameTrack: hours an earlier version filed under the wrong platform are moved, never added twice', () => {
  const { db, settings } = empty();
  const tables = (steam) => ({
    games: table([GAMES, ['A', '1', 'Moved Game', '2020-01-01', 'PC', '3', '0', '', '5', '0', '', '']]),
    ...(steam ? { steam_games: table([['game_uuid', 'appid', 'playtime_forever'], ['A', '9', '0']]), xbox_games: table([['game_uuid', 'title_id'], ['A', '99']]) } : {}),
  });
  importGameTrack(db, tables(false), { settings, now: NOW }); // the copy as it was filed before: PC, 5 h
  assert.deepEqual(copies(db, 'Moved Game'), [['pc', 300]]);
  const r = importGameTrack(db, tables(true), { settings, now: NOW });
  assert.deepEqual([copies(db, 'Moved Game'), r.hours_added], [[['steam', 0], ['xbox', 300]], []]);
  const again = importGameTrack(db, tables(true), { settings, now: NOW });
  assert.deepEqual([copies(db, 'Moved Game'), again.import.entries_created], [[['steam', 0], ['xbox', 300]], 0]);
});

test('GameTrack: an account that reports no time for a game takes GameTrack\'s hours with nothing to ask, and its next reads add nothing', () => {
  const { db, settings } = empty();
  db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('xbox', 'Me', '{}', 1, 0)").run();
  const acc = parseAccount(db.prepare('SELECT * FROM accounts').get());
  const read = (minutes, at, initial = false) => tx(db, () => applyItems(db, acc, [{ extId: '99', title: 'Silent Xbox', playtimeMin: minutes, lastPlayedAt: ago(5) }], { settings, now: at, initial }));
  read(0, NOW, true);
  importGameTrack(db, {
    games: table([GAMES, ['A', '1', 'Silent Xbox', '2020-01-01', 'XONE', '3', '0', '', '5', '0', '', '']]),
    xbox_games: table([['game_uuid', 'title_id'], ['A', '99']]),
  }, { settings, now: NOW });
  const e = () => db.prepare("SELECT playtime_min, hist FROM entries WHERE title = 'Silent Xbox'").get();
  assert.deepEqual([e().playtime_min, JSON.parse(e().hist).same_play.answered], [300, 'most']);
  // a few minutes count as well: there is no figure of Xbox's they could be a rounding of
  tx(db, () => applyItems(db, acc, [{ extId: '98', title: 'Short Xbox', playtimeMin: 0, lastPlayedAt: ago(5) }], { settings, now: NOW, initial: false }));
  importGameTrack(db, {
    games: table([GAMES, ['B', '2', 'Short Xbox', '2020-01-01', 'XONE', '3', '0', '', '0.2', '0', '', '']]),
    xbox_games: table([['game_uuid', 'title_id'], ['B', '98']]),
  }, { settings, now: NOW });
  assert.deepEqual(copies(db, 'Short Xbox'), [['xbox', 12]]);
  for (let i = 1; i <= 4; i++) read(0, NOW + i * DAY);
  read(280, NOW + 5 * DAY);
  assert.equal(e().playtime_min, 300, 'the same play, once Xbox reports it');
});

test('GameTrack: dates only the diary still has, and your notes and review, come along', () => {
  const { db, settings } = empty();
  const day = (n) => { const d = new Date(ago(n)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const events = [['A', 'started', 60], ['A', 'finished', 50], ['B', 'finished', 40], ['C', 'abandoned', 30], ['C', 'finished', 30], ['D', 'started', 5],
    ...['E', 'F', 'G', 'H', 'I', 'J'].map((g) => [g, 'started', 20])]; // six at one moment: GameTrack's own stamp
  importGameTrack(db, {
    games: table([[...GAMES, 'notes', 'review'],
      ['A', '', 'From The Diary', '', 'PC', '4', '1', '', '1', '0', '', '', 'Bring a map', 'Loved it'],
      ['B', '', 'Back On Shelf', '', 'PC', '3', '0', '', '1', '0', '', iso(ago(40)), '', ''],
      ['C', '', 'Gave Up Once', '', 'PC', '3', '0', '', '1', '0', '', iso(ago(30)), '', ''],
      ['D', '', 'Played For Years', '', 'X360', '2', '0', '', '1', '0', '', '', '', ''],
      ...['E', 'F', 'G', 'H', 'I', 'J'].map((g) => [g, '', `Stamped ${g}`, '', 'PC', '3', '0', '', '1', '0', '', '', '', ''])]),
    xbox_games: table([['game_uuid', 'title_id', 'last_time_played'], ['D', '5', iso(ago(3000))]]),
    diary: table([['uuid', 'game_uuid', 'kind', 'date', 'hours_played', 'source'], ...events.map(([g, kind, n], i) => [`d${i}`, g, kind, iso(ago(n)), '0', 'migration'])]),
  }, { settings, now: NOW });
  const g = Object.fromEntries(db.prepare('SELECT title, status, started_on s, beaten_on b, dropped_on d, notes FROM games').all().map((x) => [x.title, x]));
  assert.deepEqual([g['From The Diary'].s, g['From The Diary'].b, g['From The Diary'].notes], [day(60), day(50), 'Loved it\n\nBring a map']);
  assert.deepEqual([g['Back On Shelf'].status, g['Back On Shelf'].b, g['Back On Shelf'].d], ['unset', day(40), null]);
  assert.deepEqual([g['Gave Up Once'].b, g['Gave Up Once'].d], [null, day(30)]);
  assert.equal(g['Played For Years'].s, null, 'marked as playing long after it was first played');
  assert.equal(g['Stamped E'].s, null);
});

test('GameTrack: an account linked after the import finds each copy by the platform\'s own ids, and no hour is counted twice', () => {
  const { db, settings } = empty();
  const tables = {
    games: table([GAMES,
      ['A', '1', 'Same Name', '2005-01-01', 'PC', '3', '0', '', '5', '0', '', ''], // a remake and its original
      ['B', '2', 'Same Name', '2023-01-01', 'PC', '3', '0', '', '20', '0', '', ''],
      ['C', '3', 'Two Editions', '2010-01-01', 'PC', '3', '0', '', '30', '0', '', ''], // one game, two titles on Steam
      ['D', '3', 'Two Editions', '2010-01-01', 'PC', '3', '0', '', '10', '0', '', ''],
      ['E', '4', 'Plain Name', '2012-01-01', 'PC', '3', '0', '', '7', '0', '', ''], // Steam sells it under another name
      ['F', '5', 'Short Visit', '2014-01-01', 'XONE', '3', '0', '', '0.2', '0', '', '']]),
    steam_games: table([['game_uuid', 'appid', 'playtime_forever'], ['A', '50', '300'], ['B', '60', '1200'], ['C', '70', '1800'], ['D', '71', '600'], ['E', '80', '420']]),
    xbox_games: table([['game_uuid', 'title_id'], ['F', '99']]),
  };
  importGameTrack(db, tables, { settings, now: NOW });
  const total = () => db.prepare('SELECT SUM(playtime_min) n FROM entries').get().n;
  const before = [total(), db.prepare('SELECT COUNT(*) n FROM games').get().n];
  assert.equal(before[0], 300 + 1200 + 2400 + 420 + 12);
  const link = (platform, items) => {
    const id = Number(db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES (?, 'Me', '{}', 1, 0)").run(platform).lastInsertRowid);
    const acc = parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
    return (at, initial = false) => tx(db, () => applyItems(db, acc, items.map(([extId, title, playtimeMin]) => ({ extId, title, playtimeMin })), { settings, now: at, initial }));
  };
  // (the remake first, so the order they are read in would give it the original's copy)
  const steam = link('steam', [['60', 'Same Name', 1200], ['50', 'Same Name', 300], ['71', 'Two Editions', 600], ['70', 'Two Editions', 1800], ['80', 'Plain Name: Complete Collection', 420]]);
  const xbox = link('xbox', [['99', 'Short Visit', 0]]);
  steam(NOW, true); xbox(NOW, true);
  const linked = () => Object.fromEntries(db.prepare('SELECT ext_id, playtime_min FROM entries ORDER BY ext_id').all().map((e) => [e.ext_id, e.playtime_min]));
  const want = { 50: 300, 60: 1200, 70: 1800, 71: 600, 80: 420, 99: 12 };
  assert.deepEqual(linked(), want);
  assert.deepEqual([total(), db.prepare('SELECT COUNT(*) n FROM games').get().n], before);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM entries WHERE json_extract(hist, '$.same_play') IS NOT NULL AND json_extract(hist, '$.same_play.answered') IS NULL").get().n, 0, 'nothing to ask');
  steam(NOW + DAY); xbox(NOW + DAY);
  const again = importGameTrack(db, tables, { settings, now: NOW + DAY });
  assert.deepEqual([linked(), again.hours_added, again.hours_raised], [want, [], []]);
});

test('GameTrack: with titles kept apart, two games of one name and year are two copies', () => {
  const { db, settings } = empty();
  const tables = { games: table([GAMES, ['A', '', 'Twin', '2016-01-01', 'PC', '3', '0', '', '9', '0', '', ''], ['B', '', 'Twin', '2016-01-01', 'PC', '3', '0', '', '5', '0', '', ''], ['C', '', 'Twin', '2016-01-01', 'PC', '3', '0', '', '3', '0', '', '']]) };
  const opts = { settings: { ...settings, auto_merge_titles: false }, now: NOW };
  importGameTrack(db, tables, opts);
  assert.deepEqual(copies(db, 'Twin').map((c) => c[1]).sort((a, b) => a - b), [180, 300, 540]);
  assert.deepEqual(importGameTrack(db, tables, opts).hours_added, []);
});

const localDay = (at) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const datesIn = (db, title) => { const g = db.prepare('SELECT started_on s, beaten_on b, completed_on c, dropped_on d FROM games WHERE title = ?').get(title); return [g.s, g.b, g.c, g.d]; };

test('GameTrack: importing again fills the dates an import from before dates left out, and moves no hours', () => {
  const { db, settings } = empty();
  db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('xbox', 'Me', '{}', 1, 0)").run();
  const acc = parseAccount(db.prepare('SELECT * FROM accounts').get());
  const last = Date.UTC(2024, 5, 29, 17, 47);
  tx(db, () => applyItems(db, acc, [{ extId: '1892245301', title: 'ELDEN RING', playtimeMin: 6895, lastPlayedAt: last }], { settings, now: NOW, initial: true }));
  // what the older import kept: the status and the rating
  db.prepare("UPDATE games SET status = 'completed', rating = 10").run();
  const [start, finish] = ['2022-02-25T19:02:54.274Z', '2022-03-31T00:58:11.362Z'];
  const file = () => ({
    games: table([GAMES, ['A', '119133', 'Elden Ring', '2022-02-25', 'Series X', '4', '3', 'Completed', '114.91666666666667', '10', start, finish]]),
    playthroughs: table([['uuid', 'game_uuid', 'date_started', 'date_finished', 'state', 'completion_state', 'play_hours', 'rating'], ['P', 'A', start, finish, '4', '3', '70.0', '10']]),
    steam_games: table([['game_uuid', 'appid', 'playtime_forever'], ['A', '1245620', '0']]),
    xbox_games: table([['game_uuid', 'title_id', 'modern_title_id', 'last_time_played'], ['A', '1892245301', '1892245301', new Date(last).toISOString()]]),
    xbox_achievements: table([['xbox_game_title_id', 'id', 'name', 'progress_state', 'time_unlocked'], ['1892245301', '7', 'Age of the Stars', 'Achieved', '2022-03-31T00:59:32.7800000Z']]),
  });
  const r = importGameTrack(db, file(), { settings, now: NOW });
  assert.equal(r.dates, 2);
  assert.deepEqual(datesIn(db, 'ELDEN RING'), [localDay(Date.parse(start)), null, localDay(Date.parse(finish)), null]);
  assert.equal(total(db), 6895);
  assert.equal(importGameTrack(db, file(), { settings, now: NOW }).dates, 0);
  // a date of yours is never replaced
  db.prepare("UPDATE games SET completed_on = '2022-04'").run();
  importGameTrack(db, file(), { settings, now: NOW });
  assert.equal(datesIn(db, 'ELDEN RING')[2], '2022-04');
});

test('GameTrack: a finish before the start on the game keeps its date, with the start that came before it', () => {
  const { db, settings } = empty();
  importGameTrack(db, {
    games: table([GAMES,
      ['A', '', 'Played Again', '', 'PC', '5', '0', '', '1', '0', iso(ago(40)), iso(ago(400))],
      ['B', '', 'Older Start Unknown', '', 'PC', '4', '1', '', '1', '0', iso(ago(41)), iso(ago(401))],
      ['C', '', 'Start In A Playthrough', '', 'PC', '4', '1', '', '1', '0', iso(ago(42)), iso(ago(402))],
      ['D', '', 'Put Back', '', 'PC', '3', '0', '', '1', '0', iso(ago(90)), iso(ago(80))]]),
    playthroughs: table([['uuid', 'game_uuid', 'date_started', 'date_finished', 'state'],
      ['P1', 'C', iso(ago(410)), iso(ago(402)), '4'], ['P2', 'D', iso(ago(90)), iso(ago(80)), '5']]),
    diary: table([['uuid', 'game_uuid', 'kind', 'date'], ['1', 'A', 'started', iso(ago(500))], ['2', 'A', 'abandoned', iso(ago(400))], ['3', 'A', 'started', iso(ago(40))],
      ['4', 'D', 'finished', iso(ago(80))]]),
  }, { settings, now: NOW });
  const d = (n) => localDay(ago(n));
  assert.deepEqual(datesIn(db, 'Played Again'), [d(500), null, null, d(400)]);
  assert.deepEqual(datesIn(db, 'Older Start Unknown'), [null, d(401), null, null]);
  assert.deepEqual(datesIn(db, 'Start In A Playthrough'), [d(410), d(402), null, null]);
  assert.deepEqual(datesIn(db, 'Put Back'), [d(90), null, null, d(80)], 'its playthrough was abandoned: not beaten');
});

test('GameTrack: a diary date without a time is that day, in any time zone', () => {
  const { db, settings } = empty();
  importGameTrack(db, {
    games: table([GAMES, ['A', '', 'Day Only', '', 'Switch', '4', '1', '', '1', '0', '', '']]),
    diary: table([['uuid', 'game_uuid', 'kind', 'date'], ['1', 'A', 'started', '2020-04-17T00:00:00.000Z'], ['2', 'A', 'finished', '2020-04-20T00:00:00.000Z']]),
  }, { settings, now: NOW });
  assert.deepEqual(datesIn(db, 'Day Only').slice(0, 2), ['2020-04-17', '2020-04-20']);
});

test('GameTrack: a rating or a note only a playthrough or the diary holds comes along', () => {
  const { db, settings } = empty();
  importGameTrack(db, {
    games: table([[...GAMES, 'notes', 'review'],
      ['A', '', 'Rated In Diary', '', 'PC', '3', '0', '', '1', '0', '', '', '', ''],
      ['B', '', 'Rated Playthrough', '', 'PC', '3', '0', '', '1', '0', '', '', '', ''],
      ['C', '', 'Rated Game', '', 'PC', '3', '0', '', '1', '8', '', '', 'Same words', '']]),
    playthroughs: table([['uuid', 'game_uuid', 'rating'], ['P', 'B', '6'], ['P2', 'C', '3']]),
    diary: table([['uuid', 'game_uuid', 'kind', 'date', 'rating', 'note'], ['1', 'A', 'rating', iso(ago(9)), '4', ''], ['2', 'A', 'finished', iso(ago(5)), '5', 'Better the second time'],
      ['3', 'C', 'rating', iso(ago(5)), '2', 'Same words']]),
  }, { settings, now: NOW });
  const g = Object.fromEntries(db.prepare('SELECT title, rating, notes FROM games').all().map((x) => [x.title, [x.rating, x.notes || '']]));
  assert.deepEqual(g, { 'Rated In Diary': [5, 'Better the second time'], 'Rated Playthrough': [6, ''], 'Rated Game': [8, 'Same words'] });
});

test('GameTrack: a synced game with nothing else to date it starts on the day you started it there', () => {
  const { db, settings } = empty();
  db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('xbox', 'Me', '{}', 1, 0)").run();
  const acc = parseAccount(db.prepare('SELECT * FROM accounts').get());
  const games = [['1', 'Started', 1200, 500], ['2', 'Marked Late', 1200, 500], ['3', 'Has Unlocks', 1200, 500], ['4', 'Yours', 1200, 500], ['5', 'Same Moment', 1200, 500]];
  tx(db, () => applyItems(db, acc, games.map(([extId, title, playtimeMin, last]) => ({ extId, title, playtimeMin, lastPlayedAt: ago(last) })), { settings, now: NOW, initial: true }));
  const entry = (title) => db.prepare('SELECT id, hist FROM entries WHERE title = ?').get(title);
  const setHist = (title, more) => db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify({ ...JSON.parse(entry(title).hist), ...more }), entry(title).id);
  setHist('Yours', { manual: { start: ago(530), end: ago(500) } });
  setHist('Has Unlocks', { anchors: [ago(505)] });
  const first = (title) => localDay(db.prepare("SELECT MIN(COALESCE(started_at, window_start)) t FROM sessions WHERE entry_id = ?").get(entry(title).id).t);
  const file = () => ({
    games: table([GAMES,
      ['A', '', 'Started', '', 'XONE', '4', '1', '', '20', '0', iso(ago(560)), iso(ago(501))],
      ['B', '', 'Marked Late', '', 'XONE', '4', '1', '', '20', '0', iso(ago(100)), iso(ago(90))],
      ['C', '', 'Has Unlocks', '', 'XONE', '4', '1', '', '20', '0', iso(ago(561)), ''],
      ['D', '', 'Yours', '', 'XONE', '4', '1', '', '20', '0', iso(ago(562)), ''],
      ['E', '', 'Same Moment', '', 'XONE', '4', '1', '', '20', '0', iso(ago(503)), iso(ago(503))]]),
    xbox_games: table([['game_uuid', 'title_id'], ['A', '1'], ['B', '2'], ['C', '3'], ['D', '4'], ['E', '5']]),
  });
  const r = importGameTrack(db, file(), { settings, now: NOW });
  const anchors = (title) => (JSON.parse(entry(title).hist).anchors || []).map(localDay);
  assert.equal(first('Started'), localDay(ago(560)));
  assert.deepEqual(anchors('Started'), [localDay(ago(560)), localDay(ago(501))]);
  assert.deepEqual(anchors('Marked Late'), [], 'dates after the last play say when you told GameTrack');
  assert.deepEqual(anchors('Has Unlocks'), [localDay(ago(505))], 'unlocks are the better evidence');
  assert.deepEqual(anchors('Same Moment'), []);
  assert.equal(JSON.parse(entry('Yours').hist).manual.start, ago(530), 'dates you set stand');
  assert.equal(r.anchored_entries, 2);
  assert.equal(total(db), 6000);
  const plays = () => JSON.stringify(db.prepare('SELECT entry_id, minutes, window_start, window_end FROM sessions ORDER BY id').all());
  const before = plays();
  const again = importGameTrack(db, file(), { settings, now: NOW });
  assert.deepEqual([again.anchored_entries, again.dates, plays() === before], [0, 0, true], 'a second import changes nothing');
  // said as what it is, never as an achievement
  const c = historyContext(db, entry('Yours').id, { window: [ago(530), ago(500)] });
  assert.match(c.conflicts.find((x) => x.kind === 'unlocks_before').text, /^Your imported file has it played on /);
});

test('GameTrack: a game marked Playing here and finished there since takes the finish, the date and the rating; a replay stays as you set it', () => {
  const { db, settings } = empty();
  db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('xbox', 'Me', '{}', 1, 0)").run();
  const acc = parseAccount(db.prepare('SELECT * FROM accounts').get());
  const list = [['1', 'Finished Since', 19], ['2', 'Played After', 2], ['3', 'Finished Before Vestigo', 19], ['4', 'Second Go', 19], ['5', 'Dropped Since', 19], ['6', 'Still Going', 19]];
  tx(db, () => applyItems(db, acc, list.map(([extId, title, last]) => ({ extId, title, playtimeMin: 5000, lastPlayedAt: ago(last) })), { settings, now: NOW, initial: true }));
  db.prepare("UPDATE games SET status = 'playing', created_at = ?").run(ago(40));
  db.prepare("UPDATE games SET status = 'paused' WHERE title = 'Dropped Since'").run();
  db.prepare("UPDATE games SET beaten_on = '2020' WHERE title = 'Second Go'").run();
  const row = (id, title, state, finish, rating = '0') => [id, '', title, '', 'Series X', state, state === '4' ? '1' : '0', '', '83.3', rating, '', finish ? iso(ago(finish)) : ''];
  const file = () => ({
    games: table([GAMES, row('A', 'Finished Since', '4', 16, '9'), row('B', 'Played After', '4', 16), row('C', 'Finished Before Vestigo', '4', 300),
      row('D', 'Second Go', '4', 16), row('E', 'Dropped Since', '5', 16), row('F', 'Still Going', '2', 0)]),
    xbox_games: table([['game_uuid', 'title_id'], ['A', '1'], ['B', '2'], ['C', '3'], ['D', '4'], ['E', '5'], ['F', '6']]),
  });
  importGameTrack(db, file(), { settings, now: NOW });
  const status = () => Object.fromEntries(db.prepare('SELECT title, status FROM games').all().map((x) => [x.title, x.status]));
  assert.deepEqual(status(), { 'Finished Since': 'beaten', 'Played After': 'playing', 'Finished Before Vestigo': 'playing', 'Second Go': 'playing', 'Dropped Since': 'dropped', 'Still Going': 'playing' });
  assert.deepEqual({ ...db.prepare("SELECT rating, beaten_on FROM games WHERE title = 'Finished Since'").get() }, { rating: 9, beaten_on: localDay(ago(16)) });
  // played again since: marked Playing by hand, the same file leaves it
  db.prepare("UPDATE games SET status = 'playing' WHERE title = 'Finished Since'").run();
  assert.equal(importGameTrack(db, file(), { settings, now: NOW }).statuses, 0);
  assert.equal(status()['Finished Since'], 'playing');
});
