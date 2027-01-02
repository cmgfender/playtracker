// GOG Galaxy's own database: hours and last play per game, for GOG and the stores connected to it.
// The tables are declared as Galaxy 2.1 declares them.
import { describe, test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import { appFiles } from '../src/services/launchers.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { readSqlite } from '../src/services/sqlitefile.js';
import { appFile } from '../public/chosenfile.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const ME = 11111111111111111n; const OTHER = 22222222222222222n;
let dir; let made = 0;
before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-')); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const SCHEMA = `
  CREATE TABLE 'ReleaseProperties' ('releaseKey' TEXT NOT NULL, 'isDlc' INTEGER NULL DEFAULT NULL, 'isVisibleInLibrary' INTEGER NULL DEFAULT NULL, 'gameId' TEXT NULL DEFAULT NULL, CONSTRAINT 'UK_ReleaseProperties_gameReleaseKey' UNIQUE ('releaseKey'));
  CREATE TABLE 'UserReleaseProperties' ('userId' INT64 NOT NULL, 'releaseKey' TEXT NOT NULL, 'isHidden' BOOLEAN NULL, 'hasTagsFetched' BOOLEAN NOT NULL DEFAULT 0, CONSTRAINT 'UK_UserReleaseProperties_userId_releaseKey' UNIQUE ('userId', 'releaseKey'));
  CREATE TABLE 'GamePieceTypes'('id' INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, 'type' TEXT NOT NULL, CONSTRAINT 'UK_GamePieceTypes_type' UNIQUE ('type'), CONSTRAINT 'CK_GamePieceTypes_type' CHECK(trim(type) <> ''));
  CREATE TABLE 'GamePieces'('releaseKey' TEXT NOT NULL, 'gamePieceTypeId' INTEGER NOT NULL, 'userId' INT64, 'value' TEXT NOT NULL, 'languageId' INTEGER NULL,
    CONSTRAINT 'UK_GamePieces' UNIQUE ('releaseKey', 'gamePieceTypeId', 'userId', 'languageId'), CONSTRAINT 'CK_GamePieces_value' CHECK(trim([value]) <> ''), CONSTRAINT \`CK_GamePieces_userId\` CHECK([userId] > 0 OR [userId] IS NULL));
  CREATE TABLE 'GameTimes'('userId' INT64 NOT NULL, 'releaseKey' TEXT NOT NULL, 'minutesInGame' INTEGER NOT NULL, CONSTRAINT 'CK_GameTimes_minutesInGame' CHECK(minutesInGame >= 0), CONSTRAINT 'UK_GameTimes_userId_gameReleaseKey' UNIQUE ('userId', 'releaseKey'));
  CREATE TABLE 'LastPlayedDates'('userId' INT64 NOT NULL, 'gameReleaseKey' TEXT NOT NULL, 'lastPlayedDate' TEXT NOT NULL, CONSTRAINT 'UK_LastPlayedDates_userId_gameReleaseKey' UNIQUE ('userId', 'gameReleaseKey'));
  CREATE TABLE 'ProductAuthorizations'('productId' INTEGER NOT NULL, 'clientId' TEXT NOT NULL, 'clientSecret' TEXT NOT NULL);
  INSERT INTO ProductAuthorizations VALUES (1, 'client', 'never-read-this');
  INSERT INTO GamePieceTypes VALUES (48, 'dlcs'), (53, 'originalTitle'), (60, 'myRating'), (91, 'meta'), (99, 'title');`;
/** games: [release, title, minutes, last, { user, dlc, hidden, stars, original }] */
const fill = (db, games) => {
  const run = (sql, ...v) => db.prepare(sql).run(...v);
  for (const [key, title, minutes, last, { user = ME, dlc = null, hidden = 0, stars, original } = {}] of games) {
    if (title) run('INSERT INTO GamePieces VALUES (?, 99, ?, ?, NULL)', key, user, JSON.stringify({ title }));
    if (original) run('INSERT INTO GamePieces VALUES (?, 53, NULL, ?, NULL)', key, JSON.stringify({ title: original }));
    if (stars !== undefined) run('INSERT INTO GamePieces VALUES (?, 60, ?, ?, NULL)', key, user, JSON.stringify({ myRating: stars }));
    run('INSERT INTO GamePieces VALUES (?, 91, NULL, ?, 12)', key, JSON.stringify({ criticsScore: 90, title: 'not this', summary: 'x'.repeat(9000) }));
    run('INSERT INTO GameTimes VALUES (?, ?, ?)', user, key, minutes);
    if (last) run('INSERT INTO LastPlayedDates VALUES (?, ?, ?)', user, key, last);
    run('INSERT OR IGNORE INTO ReleaseProperties VALUES (?, ?, 1, ?)', key, dlc, '51152');
    run('INSERT INTO UserReleaseProperties VALUES (?, ?, ?, 1)', user, key, hidden);
  }
};
const LIBRARY = [
  ['gog_1207664643', 'The Witcher 3: Wild Hunt', 6000, '2024-11-20 14:18:42', { stars: 5 }],
  ['gog_1971477531', 'GWENT: The Witcher Card Game', 54, '2017-07-01 03:32:16', { hidden: 1, stars: null }],
  ['gog_1', 'Owned, never played', 0, null],
  ['gog_2', 'dlc_11_a', 30, null, { dlc: 1 }],
  ['steam_620', 'Portal 2', 905, '2024-01-01 10:00:00'],
  ['epic_Bluebird', 'Fez', 120, '2023-01-01 10:00:00'],
  ['uplay_82', 'Rayman Legends', 60, null],
  ['generic_51152944', 'My Own Game', 45, null],
];
function database(games = LIBRARY) {
  const file = path.join(dir, `${made++}.db`);
  const db = new DatabaseSync(file); db.exec(SCHEMA); fill(db, games); db.close();
  return fs.readFileSync(file);
}
const read = (data, more = []) => appFiles([{ name: 'storage/galaxy-2.0.db', data }, ...more]);
const brief = (r) => r.rows.map((x) => [x.title, x.platform, x.playtime_minutes, x.last_played]);

describe('reading galaxy-2.0.db', () => {
  test('played games of every store, by their own name and in UTC; extras and unplayed ones stay out', () => {
    const r = read(database());
    assert.deepEqual([r.source_app, r.left_out, r.notes], ['GOG Galaxy', 0, []]);
    assert.deepEqual(brief(r), [
      ['The Witcher 3: Wild Hunt', 'gog', 6000, '2024-11-20T14:18:42Z'], ['GWENT: The Witcher Card Game', 'gog', 54, '2017-07-01T03:32:16Z'],
      ['Portal 2', 'steam', 905, '2024-01-01T10:00:00Z'], ['Fez', 'epic', 120, '2023-01-01T10:00:00Z'], ['Rayman Legends', 'ubisoft', 60, undefined], ['My Own Game', 'pc', 45, undefined],
    ]);
    assert.deepEqual(r.rows.slice(0, 2).map((x) => [x.rating, x.hidden]), [[10, undefined], [undefined, true]]);
    assert.ok(!JSON.stringify(r).includes('never-read-this'));
  });
  test('a game without a name of its own takes the original one, or is counted as left out', () => {
    const r = read(database([['gog_5', null, 60, null, { original: 'Beneath a Steel Sky' }], ['gog_6', null, 60, null]]));
    assert.deepEqual([brief(r)[0][0], r.rows.length, r.left_out], ['Beneath a Steel Sky', 1, 1]);
    assert.match(r.notes[0], /1 played game has no name in Galaxy/);
  });
  test('with two people on the computer, only the one who played most', () => {
    const r = read(database([['gog_1', 'Mine', 600, '2024-01-01 10:00:00'], ['gog_2', 'Theirs', 60, '2025-01-01 10:00:00', { user: OTHER }], ['gog_3', 'Both', 10, null], ['gog_3', 'Both', 500, null, { user: OTHER }]]));
    assert.deepEqual(r.rows.map((x) => [x.title, x.playtime_minutes]), [['Mine', 600], ['Both', 10]]);
    assert.match(r.notes[0], /More than one person/);
  });
  test('what Galaxy wrote last is still in the file beside it', () => {
    const file = path.join(dir, 'live.db');
    const db = new DatabaseSync(file);
    db.exec(`PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; ${SCHEMA}`); fill(db, [['gog_1', 'Hades', 60, '2024-01-01 10:00:00']]);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.exec("UPDATE GameTimes SET minutesInGame = 95; UPDATE LastPlayedDates SET lastPlayedDate = '2024-02-02 10:00:00'");
    const [main, wal] = [fs.readFileSync(file), fs.readFileSync(`${file}-wal`)];
    db.close();
    assert.deepEqual(brief(read(main)), [['Hades', 'gog', 60, '2024-01-01T10:00:00Z']]);
    assert.deepEqual(brief(read(main, [{ name: 'storage/galaxy-2.0.db-wal', data: wal }])), [['Hades', 'gog', 95, '2024-02-02T10:00:00Z']]);
  });
  test('only the database is sent from Galaxy’s folder', () => {
    assert.deepEqual(['storage/galaxy-2.0.db', 'Galaxy/storage/galaxy-2.0.db-wal', 'galaxy-2.0.db', 'storage/galaxy-2.0.db-shm', 'Galaxy/config.json', 'storage/plugins/token.db'].map(appFile), [true, true, true, false, false, false]);
  });
  test('a page that lists one long row thousands of times is refused, not read until the server stands still', () => {
    const file = path.join(dir, 'repeats.db');
    const db = new DatabaseSync(file);
    db.exec(`PRAGMA page_size = 65536; ${SCHEMA}`); fill(db, [['gog_1', 'x'.repeat(40_000), 60, null]]);
    db.close();
    const b = fs.readFileSync(file); let made = 0;
    for (let at = 65536; at < b.length; at += 65536) {
      const cell = b.readUInt16BE(at + 8);
      if (b[at] !== 13 || b.readUInt16BE(at + 3) < 1 || cell > 30_000) continue;
      const times = Math.floor((cell - 8) / 2); made = times;
      b.writeUInt16BE(times, at + 3);
      for (let i = 0; i < times; i++) b.writeUInt16BE(cell, at + 8 + i * 2);
    }
    assert.ok(made > 5000);
    assert.throws(() => read(b), { status: 400 });
  });
  test('damaged in thousands of ways: refused or read, never a crash or a time that can’t be', () => {
    const good = database(); let seed = 5; const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 1500; round++) {
      const b = Buffer.from(round % 5 ? good : good.subarray(0, 100 + random(good.length - 100)));
      for (let i = 0; i < 1 + (round % 8); i++) b[(round % 2 ? 100 : 16) + random(b.length - 100)] = random(256);
      try {
        for (const r of read(b).rows) assert.ok(Number.isSafeInteger(r.playtime_minutes) && r.playtime_minutes >= 0 && typeof r.title === 'string', JSON.stringify(r));
      } catch (e) { assert.equal(e.status, 400, `round ${round}: ${e.stack}`); }
    }
  });
});

describe('importing', () => {
  let app; let base; let db;
  beforeEach(async () => {
    app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
    db = app.app.db;
  });
  afterEach(() => app.close());
  const post = async (url, body, type = 'application/json') => { const r = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': type }, body }); return { status: r.status, body: await r.json() }; };
  const send = (data) => post('/import/apps', JSON.stringify({ files: [{ name: 'galaxy-2.0.db', base64: data.toString('base64') }] }));
  const games = () => db.prepare('SELECT g.title, e.platform, e.playtime_min FROM entries e JOIN games g ON g.id = e.game_id ORDER BY g.title, e.platform').all().map((x) => Object.values(x));
  const ONE = [['gog_1', 'Cyberpunk 2077', 4000, '2024-01-01 10:00:00']];

  test('the same file adds nothing, a newer one only what is new', async () => {
    const first = await send(database(ONE));
    assert.deepEqual([first.status, first.body.source_app], [200, 'GOG Galaxy'], JSON.stringify(first.body));
    await send(database(ONE));
    assert.deepEqual(games(), [['Cyberpunk 2077', 'gog', 4000]]);
    await send(database([['gog_1', 'Cyberpunk 2077', 4100, '2024-02-01 10:00:00']]));
    assert.deepEqual(games(), [['Cyberpunk 2077', 'gog', 4100]]);
  });
  test('a game a linked account has keeps the account’s hours', async () => {
    db.prepare("INSERT INTO accounts(platform, name, config, state, created_at) VALUES ('steam', 'Me', '{}', '{}', ?)").run(Date.now());
    applyItems(db, parseAccount(db.prepare('SELECT * FROM accounts').get()), [{ extId: '620', title: 'Portal 2', playtimeMin: 900, lastPlayedAt: Date.parse('2024-01-02') }], { settings: {}, now: Date.now() });
    await send(database());
    assert.deepEqual(games().filter((g) => g[0] === 'Portal 2'), [['Portal 2', 'steam', 900]]);
  });
  test('after the export script’s CSV, the same hours are not counted again', async () => {
    await post('/import', 'title\tgameMins\tlastPlayed\tplatformList\nCyberpunk 2077\t4000\t2024-01-01 10:00:00\tGOG\nFez\t120\t2023-01-01 10:00:00\t"GOG\tEpic"\n', 'text/csv');
    await send(database([...ONE, ['epic_Bluebird', 'Fez', 120, '2023-01-01 10:00:00']]));
    assert.equal(games().filter((g) => g[0] === 'Cyberpunk 2077').reduce((a, g) => a + g[2], 0), 4000);
    assert.equal(games().filter((g) => g[0] === 'Fez').reduce((a, g) => a + g[2], 0), 120, JSON.stringify(games()));
  });
  test('Epic hours from Heroic, Playnite and Galaxy: the most any of them saw, once', async () => {
    const heroic = [['heroic/store/timestamp.json', { Bluebird: { totalPlayed: 100, lastPlayed: '2023-01-01T10:00:00.000Z' } }], ['heroic/store_cache/legendary_library.json', { library: [{ app_name: 'Bluebird', title: 'Fez', runner: 'legendary' }] }]];
    const first = await post('/import/apps', JSON.stringify({ files: heroic.map(([name, j]) => ({ name, base64: Buffer.from(JSON.stringify(j)).toString('base64') })) }));
    assert.deepEqual([first.status, games()], [200, [['Fez', 'epic', 100]]], JSON.stringify(first.body));
    await send(database([['epic_Bluebird', 'Fez', 120, '2023-01-01 10:00:00']]));
    await post('/import', 'Name,Sources,Platforms,Time Played,Last Played,Completion Status\nFez,Epic,PC (Windows),6600,1/1/2023,Played\n', 'text/csv');
    assert.deepEqual(games(), [['Fez', 'epic', 120]]);
  });
  const script = (rows) => post('/import', `title\tgameMins\tlastPlayed\tplatformList\n${rows.map(([t, m, on]) => `${t}\t${m}\t2024-01-01 10:00:00\t${on}`).join('\n')}\n`, 'text/csv');
  const playnite = (rows) => post('/import', `Name,Sources,Platforms,Time Played,Last Played,Completion Status\n${rows.map(([t, m, on]) => `${t},${on},PC (Windows),${m * 60},1/1/2024,Played`).join('\n')}\n`, 'text/csv');
  const sum = () => games().reduce((a, g) => a + g[2], 0);
  const wipe = () => { db.exec('DELETE FROM entries; DELETE FROM games'); };

  test('a game played in two stores: the export script’s one row and the database’s two are the same hours', async () => {
    for (const [gog, epic] of [[200, 100], [2000, 1000], [150, 150], [250, 50], [1900, 100], [5, 300]]) {
      const two = (more = 0) => database([['gog_1', 'Fez', gog + more, '2024-01-01 10:00:00'], ['epic_b', 'Fez', epic, '2024-01-02 10:00:00'], ['gog_2', 'Inside', 90, null]]);
      wipe(); await script([['Fez', gog + epic, '"GOG\tEpic Games Store"']]); await send(two()); assert.equal(sum(), gog + epic + 90, `${gog}/${epic}`);
      await send(two()); assert.equal(sum(), gog + epic + 90); await send(two(60)); assert.equal(sum(), gog + epic + 150);
      wipe(); await send(two()); await script([['Fez', gog + epic, '"GOG\tEpic Games Store"']]); assert.equal(sum(), gog + epic + 90, 'the other way round');
      assert.equal(games().filter((g) => g[0] === 'Fez').length, 2);
    }
    // one store gone from Galaxy since; and Heroic's own Epic copy beside it
    const one = [['gog_1', 'Fez', 200, '2024-01-01 10:00:00']]; const both = [...one, ['epic_b', 'Fez', 100, '2024-01-02 10:00:00']];
    wipe(); await script([['Fez', 300, '"GOG\tEpic Games Store"']]); await send(database(both)); await send(database(one)); assert.equal(sum(), 300);
    wipe(); await script([['Fez', 300, '"GOG\tEpic Games Store"']]); await post('/import', JSON.stringify({ games: [{ title: 'Fez', platform: 'epic', playtime_minutes: 100 }] })); const was = sum(); await send(database(both)); assert.equal(sum(), was);
    // a linked account's own hours stay its own
    db.prepare("INSERT INTO accounts(platform, name, config, state, created_at) VALUES ('steam', 'Me', '{}', '{}', ?)").run(Date.now());
    const steam = (m) => applyItems(db, parseAccount(db.prepare('SELECT * FROM accounts').get()), [{ extId: '1', title: 'Fez', playtimeMin: m, lastPlayedAt: Date.parse('2024-01-02') }], { settings: {}, now: Date.now() });
    const csv = () => script([['Fez', 1200, '"Steam\tEpic Games Store"']]); const now = () => send(database([['steam_1', 'Fez', 2000, null], ['epic_b', 'Fez', 300, null]]));
    wipe(); await csv(); steam(2000); await now(); assert.equal(sum(), 2300, 'the account took the script’s copy over');
    wipe(); steam(900); await csv(); steam(2000); const linked = sum(); await now(); assert.equal(sum(), linked);
  });
  test('another app’s rows are never made into one', async () => {
    await post('/import', JSON.stringify({ games: [{ title: 'Fez', playtime_minutes: 60 }] }));
    await post('/import', 'Name,Sources,Platforms,Time Played,Last Played,Completion Status\nFez,GOG,PC (Windows),600,1/1/2024,Completed\nFez,Nintendo,Nintendo Switch,6000,1/1/2024,Played\n', 'text/csv');
    assert.deepEqual(games().map((g) => g[1]).includes('switch'), true, JSON.stringify(games()));
  });
  test('LaunchBox’s games of small stores, by today’s name or as the PC games they once were', async () => {
    const box = () => post('/import/apps', JSON.stringify({ files: [{ name: 'Data/Platforms/Windows.xml', text: '<?xml version="1.0"?><LaunchBox><Game><Title>Bully</Title><Platform>Windows</Platform><Source>Rockstar Games</Source><PlayTime>30000</PlayTime></Game></LaunchBox>' }] }));
    const galaxy = () => send(database([['rockstar_1', 'Bully', 500, null]]));
    await box(); assert.equal(sum(), 500); await galaxy(); assert.equal(sum(), 500, JSON.stringify(games()));
    wipe(); await post('/import', JSON.stringify({ games: [{ title: 'Bully', platform: 'PC', playtime_minutes: 500 }] })); await galaxy(); await box(); assert.deepEqual(games(), [['Bully', 'pc', 500]]);
  });
  test('GOG only counts GOG play when choosing a person, even on a shared Galaxy PC', () => {
    const data = database([LIBRARY[0], ['steam_2','Other',20000,null,{user:OTHER}]]);
    const r = appFiles([{name:'galaxy-2.0.db',data}], {store:'gog'});
    assert.deepEqual(brief(r), [[LIBRARY[0][1], 'gog', 6000, '2024-11-20T14:18:42Z']]);
  });
  test('Galaxy user IDs one apart cannot blend names, ratings, hidden flags or totals', () => {
    const data = database([['gog_1','Mine',100,null,{user:2n**54n,stars:5}],
      ['gog_1','Theirs',10,null,{user:2n**54n+1n,stars:1,hidden:1}]]);
    const r = read(data);
    assert.deepEqual(brief(r), [['Mine','gog',100,undefined]]);
    assert.equal(r.rows[0].rating,10);
    assert.equal(r.rows[0].hidden,undefined);
  });
  test('shared GOG files require a choice, which is bound to the preview and never reveals account IDs', async () => {
    const data = database([['gog_1','Mine',100,null,{user:2n**54n}],
      ['gog_1','Theirs',10,null,{user:2n**54n+1n}]]);
    const body = (profile) => JSON.stringify({store:'gog',profile,files:[{name:'galaxy-2.0.db',base64:data.toString('base64')}]});
    const dry = '/import/apps?dry_run=true';
    const choice = (await post(dry,body())).body;
    assert.deepEqual(choice.profiles.map(x=>x.minutes),[100,10]);
    assert.doesNotMatch(JSON.stringify(choice),/1801439850948198|never-read-this/);
    assert.equal(choice.preview_id,undefined);
    const [a,b] = choice.profiles;
    assert.notEqual(a.key,b.key);
    assert.equal((await post('/import/apps',body())).status,400);
    assert.equal((await post(dry,body('unknown'))).status,400);
    const preview = (await post(dry,body(b.key))).body;
    assert.equal(preview.library.after.minutes,10);
    const confirm = '/import/apps?if_preview='+preview.preview_id;
    assert.equal((await post(confirm,body(a.key))).status,412);
    assert.deepEqual(games(),[]);
    assert.equal((await post(confirm,body(b.key))).status,200);
    assert.deepEqual(games(),[['Theirs','gog',10]]);
    const newer = (await post(dry,body())).body;
    assert.equal(newer.profiles[1].previous,true);
    const single = appFiles([{name:'galaxy-2.0.db',data:database([['gog_1','Theirs',10,null,{user:2n**54n+1n}]])}], {store:'gog',person:a.key});
    assert.equal(single.profiles.length,1);
    assert.equal(single.profiles[0].previous,false);
  });
  test('looking at a file first does not choose its person', async () => {
    const data = (g) => JSON.stringify({ files: [{ name: 'galaxy-2.0.db', base64: database(g).toString('base64') }] });
    await post('/import/apps?dry_run=1', data([['gog_2', 'Theirs', 90, null, { user: OTHER }]]));
    const all = [['gog_1', 'Mine', 900, null], ['gog_2', 'Theirs', 90, null, { user: OTHER }]];
    const seen = await post('/import/apps?dry_run=1', data(all)); assert.match(seen.body.notes.join(' '), /who played most/);
    const r = await post('/import/apps', data(all)); assert.match(r.body.notes.join(' '), /who played most/); assert.deepEqual(games(), [['Mine', 'gog', 900]]);
  });
  test('small stores have one name whichever file says it', async () => {
    const names = { rockstar: ['Rockstar Games Launcher', 'Rockstar Games'], humble: ['Humble Bundle', 'Humble'], bethesda: ['Bethesda.net', 'Bethesda'], riot: ['Riot', 'Riot Games'], paradox: ['Paradox Plaza'], discord: ['Discord'], oculus: ['Oculus'], twitch: ['Twitch', 'Amazon Games'], winstore: ['Windows Store'], xboxone: ['Xbox Live'], origin: ['EA Desktop', 'Origin'].slice(1), uplay: ['Ubisoft Connect'] };
    for (const [id, all] of Object.entries(names)) for (const name of all) for (const first of [script, playnite]) {
      wipe(); await first([['Bully', 500, name]]); await send(database([[`${id}_1`, 'Bully', 500, '2024-01-01 10:00:00']]));
      assert.equal(sum(), 500, `${first.name} ${name}: ${JSON.stringify(games())}`);
    }
    // a copy an earlier version of Vestigo filed under the store's whole name
    wipe(); await post('/import', JSON.stringify({ games: [{ title: 'Bully', platform: 'Rockstar Games Launcher', playtime_minutes: 500 }] }));
    await send(database([['rockstar_1', 'Bully', 520, '2024-01-01 10:00:00']])); assert.deepEqual(games(), [['Bully', 'rockstar-games-launcher', 520]]);
  });
  test('the person imported once is the one imported next time', async () => {
    const both = (mine, theirs) => database([['gog_1', 'Fez', mine, null], ['gog_1', 'Fez', theirs, null, { user: OTHER }], ['gog_2', 'Theirs', theirs, null, { user: OTHER }]].map((g) => (g[4] ? [g[0] === 'gog_1' ? 'gog_3' : g[0], ...g.slice(1)] : g)));
    await send(both(600, 100)); const r = await send(both(650, 900));
    assert.deepEqual(games(), [['Fez', 'gog', 650]]); assert.match(r.body.notes.join(' '), /Only the one you imported before is included/);
    const other = await send(database([['gog_2', 'Theirs', 900, null, { user: OTHER }]])); assert.match(other.body.notes.join(' '), /another person’s games/);
  });
  test('blank dates, extras and Xbox’s two numbers', async () => {
    const r = await send(database([['gog_1', 'Blank', 0, '1970-01-02 00:00:00'], ['gog_2', 'Blanker', 0, '0001-01-01 00:00:00'], ['gog_3', '3 out of 10, EP2', 60, null, { dlc: 1 }], ['gog_4', 'dlc_5_a', 60, null, { dlc: 1 }],
      ['xboxone_1', 'Halo', 500, '2024-01-01 10:00:00'], ['winstore_2', 'Halo', 480, '2024-02-01 10:00:00']]));
    assert.equal(r.status, 200); assert.deepEqual(games(), [['3 out of 10, EP2', 'gog', 60], ['Halo', 'xbox', 500]]);
  });
  test('a database too large to read names the way round it', () => {
    assert.throws(() => appFiles([{ name: 'galaxy-2.0.db', data: Buffer.alloc(65 * 1024 * 1024) }]), (e) => e.status === 413 && /gameDB\.csv/.test(e.message));
  });
  test('rows made to share one huge value are refused, not read thousands of times', () => {
    const file = path.join(dir, 'loop.db'); const db = new DatabaseSync(file); db.exec('CREATE TABLE t (v)');
    db.exec("INSERT INTO t VALUES (zeroblob(3000000)); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 300) INSERT INTO t SELECT i FROM n"); db.close();
    const b = fs.readFileSync(file); const size = b.readUInt16BE(16);
    assert.equal([...readSqlite(b).rows('t')].length, 301);
    const leaf = [...Array(b.length / size).keys()].map((i) => b.subarray(i * size, (i + 1) * size)).find((x) => x[0] === 13 && x.readUInt16BE(3) > 100);
    for (let i = 1; i < leaf.readUInt16BE(3); i++) leaf.writeUInt16BE(leaf.readUInt16BE(8), 8 + i * 2);
    assert.throws(() => [...readSqlite(b).rows('t')], (e) => e.status === 400);
  });
});
