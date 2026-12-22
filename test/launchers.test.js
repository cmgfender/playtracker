// Libraries other launchers keep in files: RetroArch, Batocera / ES-DE, LaunchBox, Heroic, Playnite,
// GOG Galaxy, Grouvee. What each file says comes in once, unplayed games stay out, an account that
// tracks the game keeps its hours, and a newer copy of the files adds only what is new.
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { createApp } from '../src/server.js';
import { tx } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { appFiles, dateReader, platformKey, romTitle, xmlItems } from '../src/services/launchers.js';

const DAY = 86_400_000;
const NOW = Date.now();
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const lrtl = (runtime, last = '2024-05-01 20:15:00', extra = {}) => JSON.stringify({ version: '1.0', runtime, last_played: last, ...extra });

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

describe('reading names, dates and XML', () => {
  test('a ROM name becomes the game’s name', () => {
    assert.equal(romTitle('Legend of Zelda, The - A Link to the Past (USA) (Rev 1) [!]'), 'The Legend of Zelda - A Link to the Past');
    assert.equal(romTitle('Chrono Trigger (USA)'), 'Chrono Trigger');
    assert.equal(romTitle('Final Fantasy VII (Disc 2)'), 'Final Fantasy VII');
    assert.equal(romTitle('(USA)'), '(USA)', 'a name that is only tags is kept');
  });
  test('platforms: consoles, stores and names Vestigo does not know', () => {
    for (const [name, key] of [['Super Nintendo Entertainment System', 'snes'], ['Sony Playstation 2', 'ps2'], ['Nintendo 64', 'n64'], ['Sega Genesis', 'genesis'], ['PC (Windows)', 'pc'], ['Windows', 'pc'],
      ['Steam', 'steam'], ['Epic', 'epic'], ['Epic Games Store', 'epic'], ['EA app', 'ea'], ['Neo Geo', 'Neo Geo'], ['', '']]) assert.equal(platformKey(name), key, name);
  });
  test('slash dates: one day over 12 settles the file, and an unsettled file gives none', () => {
    assert.equal(dateReader(['3/4/2024', '25/12/2023'])('3/4/2024'), '2024-04-03');
    assert.equal(dateReader(['3/4/2024 8:15 PM', '12/25/2023'])('3/4/2024 8:15 PM'), '2024-03-04');
    assert.equal(dateReader(['3/4/2024'])('3/4/2024'), undefined);
    assert.equal(dateReader(['3.4.2024'])('3.4.2024'), '2024-04-03');
    assert.equal(dateReader([])('2024-04-03 10:00'), '2024-04-03 10:00');
  });
  test('XML: entities, CDATA, empty elements and look-alike tags; a cut file is refused', () => {
    const x = '<gameList><game id="1"><name>Ratchet &amp; Clank &#233;</name><desc/><desc2><![CDATA[a < b]]></desc2></game><game><name>B</name></game></gameList>';
    assert.deepEqual(xmlItems(x, 'game'), [{ name: 'Ratchet & Clank é', desc2: 'a < b' }, { name: 'B' }]);
    assert.throws(() => xmlItems('<gameList><game><name>A', 'game'), /cut short/);
    assert.deepEqual(xmlItems('<!DOCTYPE x [<!ENTITY a "boom">]><gameList><game><name>&a;</name></game></gameList>', 'game'), [{ name: '&a;' }], 'no entity is expanded');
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
  const post = async (path, body, type) => { const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': type }, body }); return { status: r.status, body: await r.json() }; };
  const apps = (files, q = '') => post(`/import/apps${q}`, JSON.stringify({ files: Object.entries(files).map(([name, text]) => ({ name, text })) }), 'application/json');
  const csv = (text, q = '') => post(`/import${q}`, text, 'text/csv');
  const list = () => db.prepare('SELECT g.title, e.platform, e.playtime_min m, g.status, g.rating, g.favorite, e.last_played_at last FROM entries e JOIN games g ON g.id = e.game_id ORDER BY g.title, e.platform').all().map((x) => ({ ...x }));
  const brief = () => list().map((x) => [x.title, x.platform, x.m]);
  const steam = (items) => {
    db.prepare("INSERT INTO accounts(platform, name, config, enabled, created_at) VALUES ('steam', 'Steam', '{}', 1, ?)").run(NOW);
    const acc = parseAccount(db.prepare('SELECT * FROM accounts').get());
    tx(db, () => applyItems(db, acc, items, { settings: app.app.settings.all(), now: NOW, initial: true }));
  };

  test('RetroArch: each core’s hours, discs and cores together, games only opened left out', async () => {
    const files = {
      'logs/Snes9x/Chrono Trigger (USA).lrtl': lrtl('41:30:00'), 'logs/bsnes/Chrono Trigger (USA).lrtl': lrtl('0:30:00', '2024-06-01 10:00:00'),
      'logs/SwanStation/Final Fantasy VII (Disc 1).lrtl': lrtl('20:00:00'), 'logs/SwanStation/Final Fantasy VII (Disc 2).lrtl': lrtl('10:00:10'),
      'logs/mGBA/Tetris.lrtl': lrtl('0:00:20'), 'logs/mGBA/Broken.lrtl': '{"runtime":',
    };
    const p = await apps(files, '?dry_run=true');
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(p.body.source_app, 'RetroArch');
    assert.deepEqual([p.body.games, p.body.left_out, p.body.skipped], [2, 1, 1]);
    assert.deepEqual(list(), [], 'a preview changes nothing');
    await apps(files);
    assert.deepEqual(brief(), [['Chrono Trigger', 'snes', 2520], ['Final Fantasy VII', 'ps1', 1800]]);
    assert.equal(list()[0].last, new Date('2024-06-01T10:00:00').getTime());
    // again: nothing new; later: only what was played since
    await apps(files);
    assert.deepEqual(brief().map((x) => x[2]), [2520, 1800]);
    await apps({ ...files, 'logs/Snes9x/Chrono Trigger (USA).lrtl': lrtl('43:30:00') });
    assert.deepEqual(brief()[0], ['Chrono Trigger', 'snes', 2640]);
  });

  test('RetroArch: the log that adds the cores up is never counted on top of them', () => {
    const r = appFiles([{ name: 'logs/Game.lrtl', text: lrtl('3:00:00') }, { name: 'logs/Snes9x/Game.lrtl', text: lrtl('2:00:00') }, { name: 'logs/bsnes/Game.lrtl', text: lrtl('1:00:00') }]);
    assert.deepEqual(r.rows.map((x) => [x.platform, x.playtime_minutes]), [['snes', 180]]);
  });

  test('Batocera and ES-DE: the console is the folder, thousands of unplayed ROMs stay out', async () => {
    const unplayed = Array.from({ length: 3000 }, (_, i) => `<game><path>./r${i}.zip</path><name>Rom ${i}</name><rating>0.9</rating></game>`).join('');
    const { body } = await apps({
      'roms/megadrive/gamelist.xml': `<gameList>${unplayed}<game><path>./s.zip</path><name>Sonic &amp; Knuckles</name><playcount>4</playcount><lastplayed>20240115T203000</lastplayed><gametime>7260</gametime></game></gameList>`,
      'roms/snes/gamelist.xml': '<gameList><game><path>./e.sfc</path><name>EarthBound</name><favorite>true</favorite></game><game><path>./p.sfc</path><name>Pilotwings</name><playtime>1800</playtime><completed>true</completed></game></gameList>',
    });
    assert.deepEqual([body.source_app, body.left_out], ['Batocera or EmulationStation', 3000]);
    assert.deepEqual(brief(), [['EarthBound', 'snes', 0], ['Pilotwings', 'snes', 30], ['Sonic & Knuckles', 'genesis', 121]]);
    const [e, p, s] = list();
    assert.deepEqual([e.favorite, p.status, s.rating], [1, 'beaten', null], 'a scraper’s rating is not yours');
    assert.equal(s.last, new Date('2024-01-15T20:30:00').getTime());
  });

  test('LaunchBox: seconds, stores and stars; a game its Steam account tracks is counted once', async () => {
    steam([{ extId: '620', title: 'Portal 2', playtimeMin: 900, lastPlayedAt: NOW - 100 * DAY }]);
    const g = (o) => `<Game>${Object.entries(o).map(([k, v]) => `<${k}>${v}</${k}>`).join('')}</Game>`;
    const { body } = await apps({ 'Data/Platforms/Windows.xml': `<?xml version="1.0"?>\n<LaunchBox>${g({ Title: 'Portal 2', Platform: 'Windows', Source: 'Steam', PlayTime: 36000, PlayCount: 3 })}${g({ Title: 'Unplayed', Platform: 'Windows', PlayTime: 0, PlayCount: 0 })}
      ${g({ Title: 'Contra', Platform: 'Nintendo Entertainment System', PlayTime: 5400, StarRatingFloat: 4.5, Completed: 'true', LastPlayedDate: '2023-02-03T10:00:00.0000000-05:00' })}</LaunchBox>` });
    assert.deepEqual([body.source_app, body.merged_synced, body.left_out], ['LaunchBox', 1, 1]);
    assert.deepEqual(brief(), [['Contra', 'nes', 90], ['Portal 2', 'steam', 900]]);
    assert.deepEqual([list()[0].rating, list()[0].status], [9, 'beaten']);
  });

  test('Heroic: names from its library files, minutes as they are, in a ZIP too', async () => {
    const files = {
      'heroic/store/timestamp.json': JSON.stringify({ abc: { firstPlayed: '2024-01-02T10:00:00.000Z', lastPlayed: '2024-02-02T10:00:00.000Z', totalPlayed: 125 }, 1207: { firstPlayed: '2024-01-02T10:00:00.000Z', lastPlayed: '2024-02-03T10:00:00.000Z', totalPlayed: 61 }, gone: { totalPlayed: 9, lastPlayed: '2024-02-02T10:00:00.000Z' } }),
      'heroic/store_cache/legendary_library.json': JSON.stringify({ library: [{ app_name: 'abc', title: 'Control', runner: 'legendary' }, { app_name: 'new', title: 'Never played', runner: 'legendary' }] }),
      'heroic/store_cache/gog_library.json': JSON.stringify({ games: [{ app_name: '1207', title: 'The Witcher' }] }),
    };
    const { status, body } = await post('/import/apps', zip(files), 'application/zip');
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.source_app, 'Heroic');
    assert.match(body.notes[0], /1 played game is no longer/);
    assert.deepEqual(brief(), [['Control', 'epic', 125], ['The Witcher', 'gog', 61]]);
    const only = await apps({ 'timestamp.json': files['heroic/store/timestamp.json'] });
    assert.equal(only.status, 400);
    assert.match(only.body.error, /store_cache/);
  });

  test('Playnite CSV: seconds, never hours; its store is the platform; unplayed games stay out', async () => {
    steam([{ extId: '620', title: 'Portal 2', playtimeMin: 900, lastPlayedAt: NOW - 100 * DAY }]);
    const { body } = await csv('Name,Sources,Platforms,Time Played,Last Played,Completion Status\nPortal 2,Steam,PC (Windows),54000,12/25/2023,Beaten\nAlan Wake 2,Epic,PC (Windows),72000,3/4/2024 8:15 PM,Completed\nMetroid Fusion,,Nintendo Game Boy Advance,3600,1/2/2024,Abandoned\nLater,GOG,PC (Windows),0,,Plan to Play\nIdle,GOG,PC (Windows),0,,Not Played\n');
    assert.deepEqual([body.source_app, body.left_out, body.merged_synced], ['Playnite', 1, 1]);
    assert.deepEqual(brief(), [['Alan Wake 2', 'epic', 1200], ['Later', 'gog', 0], ['Metroid Fusion', 'gba', 60], ['Portal 2', 'steam', 900]]);
    assert.deepEqual(list().map((x) => x.status), ['completed', 'backlog', 'dropped', 'beaten']);
    assert.equal(new Date(list()[0].last).getMonth(), 2, 'March 4, not April 3');
  });

  test('GOG Galaxy: minutes, one store named, several stores the whole game', async () => {
    steam([{ extId: '620', title: 'Portal 2', playtimeMin: 900, lastPlayedAt: NOW - 100 * DAY }]);
    const { body } = await csv('title\tgameMins\tlastPlayed\tplatformList\nPortal 2\t905\t2024-01-01 10:00:00\t"GOG\tSteam"\nCyberpunk 2077\t4000\t2024-01-01 10:00:00\tGOG\nOwned\t\t\tGOG\n');
    assert.deepEqual([body.source_app, body.left_out], ['GOG Galaxy', 1]);
    assert.deepEqual(brief(), [['Cyberpunk 2077', 'gog', 4000], ['Portal 2', 'steam', 900]]);
  });

  test('Grouvee: shelves, stars, dates and a wish', async () => {
    const q = (o) => `"${JSON.stringify(o).replace(/"/g, '""')}"`;
    const { body } = await csv(`id,name,shelves,platforms,rating,review,dates,statuses,giantbomb_id\n1,Journey,${q({ Played: {} })},${q({ 'PlayStation 3': {} })},5,Lovely,${q([{ date_started: '2013-01-01', date_finished: '2013-01-03', seconds_played: 7200, level_of_completion: 'Main Story' }])},[],1\n2,Okami,${q({ 'Wish List': {} })},{},None,,[],[],2\n`);
    assert.equal(body.source_app, 'Grouvee', JSON.stringify(body));
    const [j, o] = list();
    assert.deepEqual([j.title, j.platform, j.m, j.status, j.rating], ['Journey', 'ps3', 120, 'beaten', 10]);
    assert.deepEqual([o.title, o.status, o.rating], ['Okami', 'wishlist', null]);
    assert.equal(db.prepare("SELECT beaten_on FROM games WHERE title = 'Journey'").get().beaten_on, '2013-01-03');
  });

  test('an ordinary spreadsheet is still an ordinary spreadsheet; anything else is refused in words', async () => {
    const plain = await csv('name,playtime\nHades,12\n');
    assert.equal(plain.body.source_app, undefined);
    assert.deepEqual(brief(), [['Hades', 'import', 720]]);
    for (const [files, re] of [[{ 'a/readme.txt': 'title\nx' }, /No play time/], [{ 'x.xml': '<svg/>' }, /No play time/],
      [{ 'logs/a.lrtl': lrtl('1:00:00'), 'snes/gamelist.xml': '<gameList/>' }, /one app at a time/i]]) {
      const r = await apps(files);
      assert.equal(r.status, 400);
      assert.match(r.body.error, re);
    }
    assert.equal((await post('/import/apps', 'junk', 'application/json')).status, 400);
    assert.equal(brief().length, 1);
  });
});
