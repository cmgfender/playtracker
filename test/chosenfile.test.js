// What the Import page does with a file before it is sent: which importer a ZIP or a folder belongs to
// (by the names of its files alone), a file taken out of a ZIP, and text in the encodings Excel writes.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { appFile, gameTrackFiles, readText, unzip, zipEntries, zipImporter } from '../public/chosenfile.js';

const buffer = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
/** A ZIP of { name: text }, stored or deflated, as an ArrayBuffer. */
function zip(files, { stored = false, comment = '', flags = 0 } = {}) {
  const locals = []; const central = []; let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text); const data = stored ? raw : zlib.deflateRawSync(raw); const n = Buffer.from(name); const extra = Buffer.from([1, 0, 0, 0]);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(stored ? 0 : 8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26); lh.writeUInt16LE(4, 28);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(flags, 8); ch.writeUInt16LE(stored ? 0 : 8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt16LE(4, 30); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, extra, data); central.push(ch, n, extra); offset += 34 + n.length + data.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 3, 8); end.writeUInt16LE(central.length / 3, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(comment.length, 20);
  return buffer(Buffer.concat([...locals, cd, end, Buffer.from(comment)]));
}
const goes = (files, o) => { const to = zipImporter(zipEntries(zip(files, o))); return typeof to === 'string' ? to : to.file.name; };
const TABLES = { 'GameTrack_Export/games.csv': 'uuid,title', 'GameTrack_Export/playthroughs.csv': 'uuid,game_uuid' };

describe('which importer a ZIP belongs to', () => {
  test('a GameTrack export, whatever its text holds, stored or not', () => {
    // (Xbox's picture links end in random letters: ".xMl" turns up sooner or later)
    const chance = { ...TABLES, 'GameTrack_Export/xbox_achievements.csv': 'x,https://images.example/image?url=abc.xMlabc .lrtl timestamp.json instance.cfg gamelist.xml' };
    assert.equal(goes(chance, { stored: true }), 'gametrack');
    assert.equal(goes(chance), 'gametrack');
    assert.equal(goes({ ...chance, '__MACOSX/GameTrack_Export/._games.csv': 'x', 'GameTrack_Export/.DS_Store': 'x' }), 'gametrack', 'zipped again on a Mac');
    assert.equal(goes(chance, { comment: 'made by hand' }), 'gametrack');
  });
  test('an app’s folder, whatever its text holds', () => {
    for (const name of ['logs/Snes9x/A.lrtl', 'roms/snes/gamelist.xml', 'Data/Platforms/NES.xml', 'heroic/store/timestamp.json', 'cemu/settings.xml', 'instances/A/instance.cfg', 'NES.xml']) {
      assert.equal(goes({ [name]: 'games.csv playthroughs.csv', 'readme.txt': 'x' }, { stored: true }), 'apps', name);
    }
  });
  test('one list of games in a ZIP is that list, by any name', () => {
    assert.equal(goes({ 'games.csv': 'Name,Sources' }), 'games.csv');
    assert.equal(goes({ 'export/lutris.json': '[]', 'export/readme.txt': 'x' }), 'export/lutris.json');
    assert.equal(goes({ 'list.txt': 'Hades' }), 'list.txt');
    assert.equal(goes({ 'a.csv': 'x', 'b.csv': 'x' }), 'apps', 'two are no one’s to choose from');
    assert.equal(goes({ 'a.csv': 'x' }, { flags: 1 }), 'apps', 'a password: the server says so');
    assert.equal(goes({ 'photo.png': 'x' }), 'apps');
  });
  test('what is no ZIP, or one cut short, has no files to read', () => {
    const whole = zip(TABLES);
    for (const b of [new ArrayBuffer(0), new ArrayBuffer(10), buffer(Buffer.alloc(70_000)), whole.slice(0, whole.byteLength - 30)]) assert.equal(zipEntries(b), null);
    const lost = Buffer.from(whole); lost.writeUInt32LE(0xfffffff0, lost.length - 6);
    assert.equal(zipEntries(buffer(lost)), null, 'a list that is not where it says');
  });
  test('a folder: GameTrack’s tables are found beside each other, and nothing else is taken', () => {
    const names = ['Downloads/photo.png', 'Downloads/taxes.csv', 'Downloads/GT/games.csv', 'Downloads/GT/diary.csv', 'Downloads/GT/manifest.json', 'Downloads/GT/notes.txt'];
    assert.deepEqual(gameTrackFiles(names), names.slice(2, 5));
    assert.deepEqual(gameTrackFiles(['games.csv', 'steam_games.csv']), ['games.csv', 'steam_games.csv'], 'the files picked one by one');
    assert.deepEqual(gameTrackFiles(['a/games.csv', 'b/diary.csv']), []);
    assert.equal(appFile('photos/instance.cfg.png'), false);
  });
});

describe('a file’s text', () => {
  test('a file comes out of a ZIP as it went in; a damaged one is refused', async () => {
    const text = 'title\nPokémon Red\n'.repeat(5000);
    for (const stored of [false, true]) {
      const z = zip({ 'a.txt': 'x', 'list.csv': text }, { stored }); const file = zipEntries(z)[1];
      assert.equal(readText(await unzip(z, file)), text);
      if (stored) continue;
      await assert.rejects(unzip(z, { ...file, size: file.size - 5 }), 'more than it says');
      await assert.rejects(unzip(z, { ...file, size: file.size + 5 }), 'less than it says');
      await assert.rejects(unzip(z, { ...file, at: file.at + 3 }));
      const bad = Buffer.from(z.slice(0)); bad.fill(0xff, file.at + 45, file.at + 60);
      await assert.rejects(unzip(buffer(bad), file));
    }
  });
  test('the encodings a spreadsheet saves in', () => {
    const text = 'title,platform\nPokémon Red,Game Boy\nÅngström – “x”,PC\n';
    assert.equal(readText(Buffer.from(text)), text);
    assert.equal(readText(Buffer.from(`\uFEFF${text}`)), text);
    assert.equal(readText(Buffer.from(`\uFEFF${text}`, 'utf16le')), text);
    assert.equal(readText(Buffer.from(`\uFEFF${text}`, 'utf16le').swap16()), text);
    assert.equal(readText(Buffer.from('title\nPok\xe9mon \x96 Red', 'latin1')), 'title\nPokémon – Red', 'Windows');
    assert.match(readText(Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2])), /^\ufffd+$/, 'one there is no telling is not guessed at');
    assert.equal(readText(new ArrayBuffer(0)), '');
  });
});
