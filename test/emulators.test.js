// The play time emulators keep, by the number on the disc, with the name from another of the emulator's files.
import { describe, test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import { appFile, appFiles } from '../src/services/launchers.js';
import { readSqlite } from '../src/services/sqlitefile.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const u8 = (n) => Buffer.from([n]);
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const text = (s) => Buffer.concat([u32(Buffer.byteLength(s)), Buffer.from(s)]);
const read = (files) => { const r = appFiles(Object.entries(files).map(([name, data]) => appFile(name, Buffer.from(data)))); return { ...r, rows: r.rows.map((x) => [x.title, x.platform, x.playtime_minutes, x.last_played?.slice(0, 10)]) }; };
const line = (serial, total, last) => `${serial.padEnd(32)} ${String(total).padEnd(20)} ${String(last).padEnd(20)}\n`;
const LAST = Date.parse('2024-05-01T12:00:00Z') / 1000;

const pcsx2 = (games) => Buffer.concat([u32(0x45434c47), u32(34), ...games.map(([serial, title, type = 0]) => Buffer.concat([text(`/roms/${serial}.iso`), text(serial), text(title), text(title.toLowerCase()), text(''), u8(type), u8(1), u64(4e9), u64(LAST), u32(7), u8(5)]))]);
const duck = (games) => Buffer.concat([u32(0x45434c48), u32(41), ...games.map(([serial, title]) => Buffer.concat([u8(0), u8(1), text(`/roms/${serial}.chd`), text(serial), text(title), u64(1), u64(4e8), u64(4e8), u64(LAST), u8(0), Buffer.alloc(16)]))]);
const names = (o) => Buffer.concat([u32(Object.keys(o).length), ...Object.entries(o).flatMap(([k, v]) => [u32(Number(k)), text(v)])]);
const dolphin = (games) => Buffer.concat([u32(27), u32(0), u64(0), u32(games.length), ...games.map(([file, id, long, internal, platform]) => Buffer.concat([
  u8(1), text(`/games/${file}`), text(file), u64(1e9), u64(4e9), u32(0), u8(0), u8(0), names({}), names(long), names({}), names({ 1: 'Nintendo' }), names({}),
  text(internal), text(id), text(id), u64(0), text('01'), u32(1), u32(2), u32(platform), u32(3), u64(131072), text('zstd'), u8(0), u8(0), u8(0), u8(0), text('2009/10/15'), text(''), text(''), text(''),
  u32(96 * 32), Buffer.alloc(96 * 32, 1), u32(96), u32(32), u32(0), u32(0), u32(0)]))]);
function sfo(values) {
  const entries = Object.entries(values); const keys = []; const data = []; const index = []; let k = 0; let d = 0;
  for (const [key, value] of entries) {
    const kb = Buffer.from(`${key}\0`); const vb = Buffer.from(`${value}\0`); const at = Buffer.alloc(16);
    at.writeUInt16LE(k, 0); at.writeUInt16LE(0x0204, 2); at.writeUInt32LE(vb.length, 4); at.writeUInt32LE(vb.length, 8); at.writeUInt32LE(d, 12);
    keys.push(kb); data.push(vb); index.push(at); k += kb.length; d += vb.length;
  }
  const from = 20 + 16 * entries.length;
  return Buffer.concat([Buffer.from('\0PSF'), u32(0x101), u32(from), u32(from + k), u32(entries.length), ...index, ...keys, ...data]);
}

describe('what each emulator keeps', () => {
  test('PCSX2: names from its game list, discs together, a PS1 disc on its own console, an unnamed game listed', () => {
    const r = read({
      'PCSX2/inis/playtime.dat': line('SLUS-20312', 36_000, LAST) + line('SLUS-20370', 7200, LAST) + line('SLUS-20371', 3600, LAST + 86_400) + line('SCUS-94163', 600, 0) + line('SLES-99999', 5400, LAST) + line('SLUS-00000', 0, LAST) + 'broken',
      'PCSX2/cache/gamelist.cache': pcsx2([['SLUS-20312', 'Final Fantasy X'], ['SLUS-20370', 'Xenosaga (Disc 1)'], ['SLUS-20371', 'Xenosaga (Disc 2)'], ['SCUS-94163', 'Final Fantasy VII (Disc 1)', 1]]),
    });
    assert.equal(r.source_app, 'PCSX2');
    assert.deepEqual(r.rows, [['Final Fantasy X', 'ps2', 600, '2024-05-01'], ['Xenosaga', 'ps2', 180, '2024-05-02'], ['Final Fantasy VII', 'ps1', 10, undefined]]);
    assert.equal(r.left_out, 2);
    assert.match(r.notes[0], /no name for 1 game .*SLES-99999 \(1\.5 h\)/);
  });
  test('DuckStation', () => {
    const r = read({ 'playtime.dat': line('SLUS-00594', 7200, LAST), 'cache/gamelist.cache': duck([['SLUS-00594', 'Metal Gear Solid (Disc 1)']]) });
    assert.deepEqual([r.source_app, r.rows], ['DuckStation', [['Metal Gear Solid', 'ps1', 120, '2024-05-01']]]);
  });
  test('hours with no names at all say what to choose', () => {
    assert.throws(() => read({ 'playtime.dat': line('SLUS-00594', 7200, LAST) }), /no names were found.*gamelist\.cache/);
    assert.throws(() => read({ 'TimePlayed.ini': '[TimePlayed]\nGZLE01 = 60000\n' }), /no names were found.*Cache/);
  });
  test('Dolphin: milliseconds, the English name, and GameCube or Wii', () => {
    const r = read({
      'Config/TimePlayed.ini': '[TimePlayed]\r\nGZLE01 = 7200000\r\nRMGE01 = 5400000\r\nHB6E = 600000\r\n',
      'Cache/gamelist.cache': dolphin([['Zelda.rvz', 'GZLE01', { 0: 'ゼルダ', 1: 'The Legend of Zelda\nThe Wind Waker' }, 'WIND WAKER', 0], ['Galaxy.rvz', 'RMGE01', {}, 'SUPER MARIO GALAXY', 1], ['x.wad', 'HB6E', { 1: 'Sin & Punishment' }, '', 2]]),
    });
    assert.deepEqual(r.rows, [['The Legend of Zelda The Wind Waker', 'gamecube', 120, undefined], ['SUPER MARIO GALAXY', 'wii', 90, undefined], ['Sin & Punishment', 'wii', 10, undefined]]);
  });
  test('PPSSPP: names from saves', () => {
    const r = read({
      'PSP/SYSTEM/ppsspp.ini': `[General]\nFirstRun = False\n[PlayTime]\nULUS10041 = 3600,${LAST}\nUCUS98632 = 1800,${LAST}\nbroken = x\n[Recent]\nFileName0 = a.iso\n`,
      'PSP/SAVEDATA/ULUS10041DATA00/PARAM.SFO': sfo({ CATEGORY: 'MS', SAVEDATA_TITLE: 'Slot 1', TITLE: 'Grand Theft Auto:\nLiberty City Stories' }),
      'PSP/GAME/UCUS98632/PARAM.SFO': sfo({ DISC_ID: 'UCUS98632', TITLE: 'God of War®' }),
    });
    assert.deepEqual(r.rows, [['Grand Theft Auto: Liberty City Stories', 'psp', 60, '2024-05-01'], ['God of War®', 'psp', 30, '2024-05-01']]);
  });
  test('RPCS3: names from installed games and from a disc’s folder', () => {
    const r = read({
      'GuiConfigs/persistent_settings.dat': '[LastPlayed]\nBLUS30443=2024-05-01T20:15:00\nBCES00001=May 1 2020\n\n[Playtime]\nBLUS30443=7200000\nNPUB30001=60000\nBCES00001=600000\n',
      'config/games.yml': 'BLUS30443: "/games/Demon\'s Souls [BLUS30443]/"\nBCES00001: /games/Resistance.iso\n',
      'dev_hdd0/game/NPUB30001/PARAM.SFO': sfo({ TITLE: 'flOw', TITLE_ID: 'NPUB30001' }),
    });
    assert.deepEqual(r.rows, [["Demon's Souls", 'ps3', 120, '2024-05-01'], ['flOw', 'ps3', 1, undefined], ['Resistance', 'ps3', 10, undefined]]);
  });
  test('cut and odd files never crash or hang', () => {
    const full = { 'playtime.dat': line('SLUS-20312', 36_000, LAST), 'gamelist.cache': pcsx2([['SLUS-20312', 'Final Fantasy X']]) };
    const gc = dolphin([['Zelda.rvz', 'GZLE01', { 1: 'Zelda' }, 'Z', 0]]); const param = sfo({ DISC_ID: 'ULUS10041', TITLE: 'A' });
    const plain = (f) => { try { read(f); } catch (e) { assert.equal(e.status, 400, e.stack); } };
    for (let n = 0; n < gc.length; n += 7) plain({ 'TimePlayed.ini': '[TimePlayed]\nGZLE01 = 1', 'gamelist.cache': gc.subarray(0, n) });
    for (let n = 0; n < param.length; n++) plain({ 'ppsspp.ini': '[PlayTime]\nULUS10041 = 60,1', 'a/PARAM.SFO': param.subarray(0, n) });
    for (let n = 0; n < full['gamelist.cache'].length; n++) plain({ ...full, 'gamelist.cache': full['gamelist.cache'].subarray(0, n) });
    const started = performance.now();
    plain({ 'TimePlayed.ini': '[TimePlayed]\nGZLE01 = 1', 'gamelist.cache': Buffer.alloc(20_000_000, 1) });
    plain({ 'TimePlayed.ini': '[TimePlayed]\nGZLE01 = 1', 'gamelist.cache': Buffer.alloc(20_000_000, Buffer.from([1, 0, 0, 0, 0])) });
    plain({ 'TimePlayed.ini': '[TimePlayed]\nGZLE01 = 1', 'gamelist.cache': Buffer.alloc(8_000_000, Buffer.from([1, 0, 8, 0, 0])) });
    assert.ok(performance.now() - started < 15_000, `${performance.now() - started} ms`);
  });
});

describe('OpenEmu, a database with a write-ahead log', () => {
  let dir;
  before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openemu-')); });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  test('what is only in the log is read too, and an unfinished change is not', () => {
    const at = path.join(dir, 'Library.storedata'); const db = new DatabaseSync(at);
    db.exec(`PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;
      CREATE TABLE ZGAME (Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, ZSYSTEM INTEGER, ZGAMETITLE VARCHAR, ZNAME VARCHAR); CREATE TABLE ZSYSTEM (Z_PK INTEGER PRIMARY KEY, ZSYSTEMIDENTIFIER VARCHAR, ZLASTLOCALIZEDNAME VARCHAR);
      CREATE TABLE ZROM (Z_PK INTEGER PRIMARY KEY, ZFAVORITE INTEGER, ZPLAYCOUNT INTEGER, ZGAME INTEGER, ZLASTPLAYED TIMESTAMP, ZPLAYTIME FLOAT, ZFILENAME VARCHAR);
      INSERT INTO ZSYSTEM VALUES (1, 'openemu.system.snes', 'Super Nintendo (SNES)'), (2, 'openemu.system.vectrex', 'Vectrex');
      INSERT INTO ZGAME VALUES (1, 1, 1, 'Super Metroid', 'x'), (2, 1, 2, NULL, 'Mine Storm'), (3, 1, 1, 'Never', NULL);
      INSERT INTO ZROM VALUES (1, 1, 4, 1, ${LAST - 978307200}.5, 3600.4, 'sm.sfc'), (2, 0, 1, 2, NULL, 600, 'ms.vec'), (3, 0, 0, 3, NULL, 0, 'n.sfc'); PRAGMA wal_checkpoint(TRUNCATE);
      UPDATE ZROM SET ZPLAYTIME = 7200.4 WHERE Z_PK = 1;`);
    const bytes = fs.readFileSync(at); const log = fs.readFileSync(`${at}-wal`); db.close();
    assert.ok(log.length > 0);
    const both = { 'Game Library/Library.storedata': bytes, 'Game Library/Library.storedata-wal': log };
    assert.deepEqual([read(both).source_app, read(both).rows], ['OpenEmu', [['Super Metroid', 'snes', 120, '2024-05-01'], ['Mine Storm', 'Vectrex', 10, undefined]]]);
    const cut = read({ ...both, 'Game Library/Library.storedata-wal': log.subarray(0, log.length - 10) });
    assert.equal(cut.rows[0][2], 60, 'the change that was cut off does not count');
    assert.equal([...readSqlite(bytes, Buffer.from('not a log')).rows('zrom')].length, 3);
  });
});

describe('importing', () => {
  let app; let base;
  beforeEach(async () => { app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false }); await new Promise((r) => app.server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${app.server.address().port}/api/v1`; });
  afterEach(() => app.close());
  test('a newer copy adds only the new time', async () => {
    const send = async (seconds) => (await fetch(`${base}/import/apps`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files: Object.entries({ 'playtime.dat': Buffer.from(line('SLUS-20312', seconds, LAST)), 'gamelist.cache': pcsx2([['SLUS-20312', 'Final Fantasy X']]) }).map(([name, b]) => ({ name, base64: b.toString('base64') })) }) })).json();
    const total = () => app.app.db.prepare('SELECT playtime_min m FROM entries').all().map((x) => x.m);
    assert.equal((await send(3600)).source_app, 'PCSX2'); assert.deepEqual(total(), [60]);
    await send(3600); assert.deepEqual(total(), [60]);
    await send(5400); assert.deepEqual(total(), [90]);
  });
});
