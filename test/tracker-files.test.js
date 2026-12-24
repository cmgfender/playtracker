// Play trackers' own files: Gaming Gaiden, Onion and the Steam Deck's PlayTime plugin (databases),
// Vaultime and GameDiary (JSON). Each session comes in with its date, and a newer copy adds only what is new.
import { describe, test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import { tx } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { isSqlite, readSqlite } from '../src/services/sqlitefile.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const at = (s) => Date.parse(s) / 1000;
let dir; let made = 0;
before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trackers-')); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));
/** The bytes of a database made by `fill(db)`. */
function database(fill, { pageSize = 4096, encoding = 'UTF-8' } = {}) {
  const file = path.join(dir, `${made++}.db`);
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA page_size = ${pageSize}; PRAGMA encoding = '${encoding}'`);
  fill(db); db.close();
  return fs.readFileSync(file);
}

describe('reading a SQLite file', () => {
  const fill = (db) => {
    db.exec('CREATE TABLE "Odd ""name" (x); CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT NOT NULL DEFAULT (\'x,)\'), "b c" REAL, d BLOB, e INTEGER, CHECK (e > -9e18)); CREATE VIEW v AS SELECT * FROM t; CREATE TABLE w (k TEXT PRIMARY KEY) WITHOUT ROWID');
    const add = db.prepare('INSERT INTO t VALUES (?, ?, ?, ?, ?)');
    for (let i = 1; i <= 3000; i++) add.run(i * 3, `Pokémon ${i} ${'é'.repeat(i % 90)}`, i / 7, i % 500 ? null : Buffer.alloc(9000, i % 251), [0, 1, -1, 127, -32769, 8388607, 2 ** 31, -(2 ** 45), 2 ** 50][i % 9]);
    db.exec('ALTER TABLE t ADD COLUMN late TEXT'); // (rows from before have no value for it)
    db.exec("DELETE FROM t WHERE id % 7 = 0; INSERT INTO t (id, a, late) VALUES (100000, 'last', 'yes')");
  };
  for (const [pageSize, encoding] of [[512, 'UTF-8'], [4096, 'UTF-8'], [65536, 'UTF-8'], [1024, 'UTF-16le'], [1024, 'UTF-16be']]) {
    test(`says what SQLite itself says (${pageSize} byte pages, ${encoding})`, () => {
      const buf = database(fill, { pageSize, encoding });
      const db = readSqlite(buf);
      const real = new DatabaseSync(path.join(dir, `${made - 1}.db`));
      const want = real.prepare('SELECT * FROM t ORDER BY id').all(); real.close();
      const got = [...db.rows('t')];
      assert.equal(got.length, want.length);
      got.forEach((r, i) => assert.deepEqual({ ...r, d: r.d && Buffer.from(r.d) }, { ...want[i], d: want[i].d && Buffer.from(want[i].d) }));
      assert.ok(db.has('t', 'id', 'b c', 'late') && !db.has('t', 'nope') && !db.has('v') && !db.has('w'));
    });
  }
  test('a cut, damaged or looping file is refused, and never hangs', () => {
    const buf = database(fill, { pageSize: 512 });
    const read = (b) => { const db = readSqlite(b); for (const t of db.tables) for (const r of db.rows(t)) void r; };
    assert.throws(() => read(buf.subarray(0, 40_000)), /damaged or cut short/);
    assert.equal(isSqlite(Buffer.from('SQLite format 3\0')), false, 'only the first words of one');
    let seed = 7; const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
    const started = performance.now();
    for (let round = 0; round < 300; round++) {
      const b = Buffer.from(buf);
      for (let i = 0; i < 12; i++) b[16 + random(round % 2 ? 4000 : b.length - 16)] = random(256);
      try { read(b); } catch (e) { assert.equal(e.status, 400, `round ${round}: ${e.stack}`); }
    }
    assert.ok(performance.now() - started < 30_000);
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
  const files = (all) => post('/import/apps', JSON.stringify({ files: Object.entries(all).map(([name, data]) => ({ name, base64: data.toString('base64') })) }));
  const games = () => db.prepare('SELECT g.title, e.platform, e.playtime_min m, g.status FROM entries e JOIN games g ON g.id = e.game_id ORDER BY g.title').all().map((x) => Object.values(x));
  const sessions = () => db.prepare("SELECT g.title, s.started_at at, s.minutes m FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id WHERE s.kind = 'play' AND s.started_at IS NOT NULL ORDER BY s.started_at").all().map((s) => [s.title, new Date(s.at).toISOString().slice(0, 16), s.m]);

  const gaiden = (more = '') => database((d) => d.exec(`
    CREATE TABLE games (id INTEGER PRIMARY KEY NOT NULL, name TEXT, exe_name TEXT, icon BLOB, play_time INTEGER, idle_time INTEGER, last_play_date INTEGER, completed TEXT, platform TEXT, session_count INTEGER, status TEXT);
    CREATE TABLE session_history (id INTEGER PRIMARY KEY AUTOINCREMENT, game_name TEXT, start_time INTEGER, duration INTEGER);
    INSERT INTO games VALUES (1, 'Hades', 'hades', zeroblob(20000), 600, 5, ${at('2024-05-02T21:00:00Z')}, 'TRUE', 'PC', 9, ''),
      (2, 'Tetris', 'mgba', NULL, 45, 0, ${at('2024-05-03T21:00:00Z')}, 'FALSE', 'Game Boy', 1, ''), (3, 'Never Run', 'x', NULL, 0, 0, 0, 'FALSE', 'PC', 0, ''),
      (4, 'Anthem', 'a', NULL, 30, 0, ${at('2024-04-01T21:00:00Z')}, 'TRUE', 'PC', 1, 'dropped');
    INSERT INTO session_history (game_name, start_time, duration) VALUES ('Hades', ${at('2024-05-01T20:00:00Z')}, 90), ('Hades', ${at('2024-05-02T20:00:00Z')}, 60), ('Tetris', ${at('2024-05-03T20:15:00Z')}, 45);${more}`));
  test('Gaming Gaiden: the sessions it kept, and the rest of the total as history', async () => {
    const r = await files({ 'GamingGaiden.db': gaiden() });
    assert.deepEqual([r.status, r.body.source_app, r.body.left_out], [200, 'Gaming Gaiden', 1], JSON.stringify(r.body));
    assert.deepEqual(games().map((g) => g.slice(0, 3)), [['Anthem', 'pc', 30], ['Hades', 'pc', 600], ['Tetris', 'gb', 45]]);
    assert.deepEqual(games().map((g) => g[3]).slice(0, 2), ['dropped', 'beaten']);
    const kept = [['Hades', '2024-05-01T20:00', 90], ['Hades', '2024-05-02T20:00', 60], ['Tetris', '2024-05-03T20:15', 45]];
    assert.deepEqual(sessions(), kept);
    await files({ 'GamingGaiden.db': gaiden() });
    assert.deepEqual(sessions(), kept, 'the same file again changes nothing');
    await files({ 'GamingGaiden.db': gaiden(`INSERT INTO session_history (game_name, start_time, duration) VALUES ('Hades', ${at('2024-05-09T20:00:00Z')}, 30); UPDATE games SET play_time = 630 WHERE id = 1;`) });
    assert.equal(games()[1][2], 630);
    assert.equal(sessions().length, 4);
  });

  test('Onion: consoles from the folder, two copies of a game together, a carried-over total without a date', async () => {
    const r = await files({ 'play_activity_db.sqlite': database((d) => d.exec(`
      CREATE TABLE rom(id INTEGER PRIMARY KEY, type TEXT, name TEXT, file_path TEXT, image_path TEXT, created_at INTEGER DEFAULT (strftime('%s', 'now')), updated_at INTEGER);
      CREATE TABLE play_activity(rom_id INTEGER, play_time INTEGER, created_at INTEGER DEFAULT (strftime('%s', 'now')), updated_at INTEGER);
      INSERT INTO rom (id, type, name, file_path) VALUES (1, 'GBA', 'Metroid Fusion (USA)', '/mnt/SDCARD/Roms/GBA/Metroid Fusion (USA).zip'), (2, 'PS', 'Final Fantasy VII (Disc 1)', '/mnt/SDCARD/Roms/PS/a.chd'),
        (3, 'PS', 'Final Fantasy VII (Disc 2)', '/mnt/SDCARD/Roms/PS/b.chd'), (4, 'MD', 'Sonic', '/mnt/SDCARD/Roms/MD/Sonic.md');
      INSERT INTO play_activity (rom_id, play_time, created_at) VALUES (1, 3600, ${at('2024-06-01T10:00:00Z')}), (1, NULL, ${at('2024-06-02T10:00:00Z')}), (1, 7200, 0), (2, 1800, ${at('2024-06-03T10:00:00Z')}), (3, 2400, ${at('2024-06-04T10:00:00Z')});`)) });
    assert.deepEqual([r.status, r.body.source_app, r.body.left_out], [200, 'Onion', 1], JSON.stringify(r.body));
    assert.deepEqual(games().map((g) => g.slice(0, 3)), [['Final Fantasy VII', 'ps1', 70], ['Metroid Fusion', 'gba', 180]]);
    assert.deepEqual(sessions(), [['Metroid Fusion', '2024-06-01T10:00', 60], ['Final Fantasy VII', '2024-06-03T10:00', 30], ['Final Fantasy VII', '2024-06-04T10:00', 40]]);
  });

  test('PlayTime on a Steam Deck: Steam’s own games stay out, typed-in time has no date', async () => {
    const deck = (rows) => database((d) => d.exec(`CREATE TABLE play_time(date_time TIMESTAMP, duration INT, game_id TEXT, migrated TEXT); CREATE TABLE game_dict(game_id TEXT PRIMARY KEY, name TEXT); INSERT INTO game_dict VALUES ('1145360', 'Hades'), ('3000000001', 'Sable'), ('3000000002', 'Not Played'); ${rows}`));
    const r = await files({
      'data/storage.db': deck("INSERT INTO play_time VALUES ('2024-07-01T18:00:00.123456', 3000.7, '3000000001', NULL), ('2024-07-09T09:00:00', 6000, '3000000001', 'manual'), ('2024-07-02T18:00:00', 9000, '1145360', NULL)"),
      'data/users/1/storage.db': deck("INSERT INTO play_time VALUES ('2024-07-01T18:00:00', 3000, '3000000001', NULL)"),
    });
    assert.deepEqual([r.status, r.body.source_app], [200, 'PlayTime for Steam Deck'], JSON.stringify(r.body));
    assert.deepEqual(games().map((g) => g.slice(0, 3)), [['Sable', 'pc', 150]]);
    assert.deepEqual(sessions(), [['Sable', new Date('2024-07-01T18:00:00').toISOString().slice(0, 16), 50]]);
    assert.match(r.body.notes.join(' '), /1 Steam game was left out\..*more than one person/);
  });

  const vault = {
    format: 'vaultime-sessions', version: 3,
    games: [{ id: 'a', title: 'Tunic', launcher: 'epic', counts_as: null, hidden: false, status: 'finished', earlier_seconds: 3600 }, { id: 'b', title: 'Tunic (old copy)', launcher: 'manual', counts_as: 'a', earlier_seconds: 0 }],
    sessions: [
      { id: '1', game_id: 'a', game: 'Tunic', launcher: 'epic', started_at: '2024-08-01T20:00:00+02:00', counted_active_seconds: 1800, counts_as_play: true, note: 'First fox' },
      { id: '2', game_id: 'a', game: 'Tunic', launcher: 'epic', started_at: '2024-08-02T20:00:00+02:00', counted_active_seconds: 900, counts_as_play: false },
    ],
  };
  test('Vaultime: what it counts, with its status and earlier time; the CSV gives the same sessions', async () => {
    const r = await post('/import', JSON.stringify(vault));
    assert.deepEqual([r.status, r.body.source_app], [200, 'Vaultime'], JSON.stringify(r.body));
    assert.deepEqual(games(), [['Tunic', 'epic', 90, 'beaten']]);
    assert.deepEqual(sessions(), [['Tunic', '2024-08-01T18:00', 30]]);
    const again = await post('/import', '\uFEFFid,game_id,game,launcher,started_at,ended_at,counted_runtime_seconds,counted_active_seconds,counted_idle_seconds,counts_as_play,note\n1,a,Tunic,epic,2024-08-01T20:00:00+02:00,,1900,1800,100,true,\n3,a,Tunic,epic,2024-08-05T20:00:00+02:00,,1900,1200,100,true,\n', 'text/csv');
    assert.deepEqual([again.status, again.body.source_app], [200, 'Vaultime'], JSON.stringify(again.body));
    assert.deepEqual(sessions(), [['Tunic', '2024-08-01T18:00', 30], ['Tunic', '2024-08-05T18:00', 20]]);
  });

  test('GameDiary: PSP sessions; one from a clock that was never set counts without a date', async () => {
    const r = await post('/import', JSON.stringify({ games: [{ game_id: 'ULUS10041', name: 'Patapon', apitype: 'UMD', category: 1 }, { game_id: 'X', name: 'Lumines', apitype: 'ISO', category: 1 }], sessions: [{ game_id: 'ULUS10041', duration: 1500, timestamp: at('2024-09-01T12:00:00Z') }, { game_id: 'ULUS10041', duration: 600, timestamp: 86400 }] }));
    assert.deepEqual([r.status, r.body.source_app, r.body.left_out], [200, 'GameDiary', 1], JSON.stringify(r.body));
    assert.deepEqual(games().map((g) => g.slice(0, 3)), [['Patapon', 'psp', 35]]);
    assert.deepEqual(sessions(), [['Patapon', '2024-09-01T12:00', 25]]);
  });

  const splits = (attempts, { game = 'Celeste &amp; Friends', platform = '' } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<Run version="1.7.0"><GameIcon /><GameName>${game}</GameName><CategoryName>Any%</CategoryName><Metadata><Run id="" /><Platform usesEmulator="False">${platform}</Platform></Metadata><AttemptCount>9</AttemptCount>
<AttemptHistory>${attempts}</AttemptHistory><Segments><Segment><Name>One</Name></Segment></Segments></Run>`;
  const run = (a, b, more = '') => `<Attempt id="1" started="${a}" isStartedSynced="True" ended="${b}" isEndedSynced="True"${more ? `>${more}</Attempt>` : ' />'}`;
  const lss = (all) => post('/import/apps', JSON.stringify({ files: Object.entries(all).map(([name, text]) => ({ name, text })) }));
  test('LiveSplit: resets close together are one session, pauses do not count, and the same file again adds nothing', async () => {
    const first = run('05/01/2024 20:00:00', '05/01/2024 20:00:20') + run('05/01/2024 20:01:00', '05/01/2024 20:31:00', '<RealTime>00:30:00.0000000</RealTime><PauseTime>00:05:00</PauseTime>') + run('05/02/2024 09:00:00', '05/02/2024 10:00:00')
      + '<Attempt id="0"><RealTime>01:00:00.5000000</RealTime></Attempt>' + run('05/03/2024 09:00:00', '05/09/2024 10:00:00') + '<Attempt id="7" />';
    const r = await lss({ 'any.lss': splits(first) });
    assert.deepEqual([r.status, r.body.source_app], [200, 'LiveSplit'], JSON.stringify(r.body));
    assert.match(r.body.notes.join(' '), /1 attempt longer than a day was left out/);
    assert.deepEqual(games().map((g) => g.slice(0, 3)), [['Celeste & Friends', 'pc', 145]]);
    const kept = [['Celeste & Friends', '2024-05-01T20:00', 25], ['Celeste & Friends', '2024-05-02T09:00', 60]];
    assert.deepEqual(sessions(), kept);
    await lss({ 'any.lss': splits(first) });
    assert.deepEqual([sessions(), games()[0][2]], [kept, 145]);
    await lss({ 'any.lss': splits(first + run('06/01/2024 20:00:00', '06/01/2024 20:30:00')) });
    assert.deepEqual([sessions().length, games()[0][2]], [3, 175]);
  });
  test('LiveSplit: two categories of a game add up; a run still going waits; an account’s game stays out', async () => {
    const at = (ms) => { const d = new Date(ms).toISOString(); return `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)} ${d.slice(11, 19)}`; };
    const now = Date.now();
    const a = await lss({ 'a.lss': splits(run('05/01/2024 20:00:00', '05/01/2024 21:00:00') + run(at(now - 600_000), at(now - 60_000)), { game: 'Super Metroid', platform: 'Super Nintendo' }), 'b.lss': splits(run('05/02/2024 20:00:00', '05/02/2024 21:00:00'), { game: 'Super Metroid', platform: 'Super Nintendo' }) });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.deepEqual(games().map((g) => g.slice(0, 3)), [['Super Metroid', 'snes', 120]]);
    db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('steam', 'Steam', '{}', 1, ?)").run(now);
    const acc = parseAccount(db.prepare('SELECT * FROM accounts').get());
    tx(db, () => applyItems(db, acc, [{ extId: '504230', title: 'Celeste™', playtimeMin: 500 }], { settings: app.app.settings.all(), now, initial: true }));
    const b = await lss({ 'c.lss': splits(run('05/01/2024 20:00:00', '05/01/2024 21:00:00'), { game: 'Celeste' }) });
    assert.match(b.body.notes.join(' '), /1 game was left out, because an account in Vestigo already counts its hours/);
    assert.deepEqual(games().map((g) => g[2]).sort(), [120, 500]);
  });

  test('a database of something else, and odd values, are answered plainly', async () => {
    const other = await files({ 'storage.db': database((d) => d.exec('CREATE TABLE x (a)')) });
    assert.equal(other.status, 400);
    const cut = await files({ 'GamingGaiden.db': gaiden().subarray(0, 9000) });
    assert.match(JSON.stringify([cut.status, cut.body]), /400.*damaged or cut short/);
    const odd = await post('/import', JSON.stringify({ ...vault, games: [null, 5, { id: 'a', title: 7 }], sessions: [null, 3, { game_id: 'a', game: {}, counts_as_play: true, counted_active_seconds: 'x', started_at: {} }] }));
    assert.equal(odd.status, 200, JSON.stringify(odd.body));
    assert.deepEqual(games(), []);
  });
});
