// Libraries other launchers keep in files: RetroArch, Batocera / ES-DE, LaunchBox, Heroic, Playnite,
// GOG Galaxy, Lutris, Cemu, Prism, NX Activity Log, Grouvee, HowLongToBeat. What each file says comes in once, unplayed games stay out, an account that
// tracks the game keeps its hours, and a newer copy of the files adds only what is new.
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { appFile } from '../src/services/launchers.js';
import { createApp } from '../src/server.js';
import { startApp, guardNetwork, restoreNetwork, clock, local } from './suite/helpers/sessions-stats-harness.js';
import { tx } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { appFiles, appJson, dateReader, platformKey, romTitle, xmlItems } from '../src/services/launchers.js';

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
      ['Steam', 'steam'], ['Epic', 'epic'], ['Epic Games Store', 'epic'], ['EA app', 'ea'], ['Neo Geo', 'neogeo'], ['', '']]) assert.equal(platformKey(name), key, name);
  });
  test('a file saved in Windows’ own letters or in UTF-16 keeps its names', () => {
    const list = '<gameList><game><name>Pokémon – Assassin’s Creed™</name><gametime>7260</gametime></game></gameList>';
    const windows = Buffer.from([...list].map((c) => ({ '–': 0x96, '’': 0x92, '™': 0x99 })[c] ?? c.charCodeAt(0)));
    const wide = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(list, 'utf16le')]);
    for (const data of [Buffer.from(list), windows, wide]) assert.equal(appFiles([appFile('roms/gba/gamelist.xml', data)]).rows[0].title, 'Pokémon – Assassin’s Creed™');
    assert.equal(appFile('x', Buffer.from('a real \uFFFD sign')).text, 'a real \uFFFD sign');
  });
  test('slash dates: one day over 12 settles the file, and an unsettled file gives none', () => {
    assert.equal(dateReader(['3/4/2024', '25/12/2023'])('3/4/2024'), '2024-04-03');
    assert.equal(dateReader(['3/4/2024 8:15 PM', '12/25/2023'])('3/4/2024 8:15 PM'), '2024-03-04T20:15');
    assert.equal(dateReader([])('31.12.2023 0:05:09'), undefined);
    assert.equal(dateReader(['31.12.2023'])('31.12.2023 0:05:09'), '2023-12-31T00:05');
    assert.equal(dateReader(['31.12.2023'])('31.12.2023 12:05 AM'), '2023-12-31T00:05');
    assert.equal(dateReader(['31.12.2023'])('31.12.2023 99:05'), '2023-12-31');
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

  test('XML: a damaged file with thousands of unclosed tags is read as fast as a good one', () => {
    const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
    const started = performance.now();
    assert.deepEqual(xmlItems(`<gameList><game>${'<x>'.repeat(100_000)}<name>A</name></game></gameList>`, 'game'), [{ name: 'A' }]);
    assert.deepEqual(xmlItems(`<gameList><game>${many(50_000, (i) => `<x${i}>`)}<name>A</name></game></gameList>`, 'game'), [{ name: 'A' }]);
    assert.equal(xmlItems(`<gameList>${'<game><x><name>A</name></game>'.repeat(50_000)}</gameList>`, 'game').length, 50_000);
    // (each of these took from 20 seconds to a minute when every unclosed tag was searched for)
    assert.ok(performance.now() - started < 5000);
  });
});

describe('a newer copy of a file', () => {
  let h;
  beforeEach(async () => { guardNetwork(); clock.install(local(2026, 11, 2, 12)); h = await startApp(); });
  afterEach(async () => { await h.close(); clock.uninstall(); restoreNetwork(); });
  const playnite = (minutes, last) => h.post('/import', { csv: `Name,Platforms,Sources,Completion Status,Time Played,Last Played,Added\nTunic,PC (Windows),Playnite,Playing,${minutes * 60},${last},2026-01-05\n` });
  const total = () => h.db.prepare('SELECT COALESCE(SUM(playtime_min), 0) m FROM entries WHERE excluded = 0').get().m;
  const gameId = () => h.db.prepare('SELECT id FROM games').get().id;
  const months = () => Object.fromEntries(h.db.prepare('SELECT substr(day, 1, 7) k, SUM(minutes) m FROM play_days WHERE excluded = 0 GROUP BY k ORDER BY k').all().map((x) => [x.k, Math.round(x.m)]));
  const log = (day, minutes) => h.post('/sessions', { game_id: gameId(), started_at: `${day}T19:00:00`, minutes });
  const placed = () => h.db.prepare("SELECT window_start a, window_end b, started_at s FROM sessions WHERE source = 'import' AND basis = 'gap' ORDER BY window_start").all();

  test('what it adds was played since the last copy, up to the last play', async () => {
    await playnite(600, '2026-11-01 20:00:00');
    const before = months();
    assert.equal(before['2026-12'], undefined);
    clock.set(local(2026, 12, 20, 12));
    const r = await playnite(900, '2026-12-19 20:00:00');
    assert.equal(r.tracked_minutes, 300);
    assert.equal(total(), 900);
    const { '2026-11': nov, '2026-12': dec, ...earlier } = months();
    const { '2026-11': novBefore, ...earlierBefore } = before;
    assert.deepEqual(earlier, earlierBefore, 'the months before the first copy keep their hours');
    assert.equal(nov - novBefore + dec, 300);
    assert.ok(dec > 0, 'December has play');
    const days = placed();
    assert.ok(days.every((d) => d.s == null && d.a >= local(2026, 11, 2, 12) && d.b < local(2026, 12, 20)), 'after the first import, by the end of the last day');
    assert.ok(days.at(-1).a >= local(2026, 12, 19), 'the last-played day is one of them');
    // a file can hold hundreds of games: none of them is a question on Home, each game's page has its own
    assert.deepEqual((await h.get('/which-days')).items, []);
    assert.equal((await h.get(`/which-days?game_id=${gameId()}`)).items[0].minutes, 300);
  });

  test('play you logged in those days is part of the new time, not on top of it', async () => {
    await playnite(600, '2026-11-01 20:00:00');
    clock.set(local(2026, 12, 2, 12));
    await log('2026-12-01', 60);
    const r = await playnite(660, '2026-12-01 20:00:00');
    assert.equal(r.logged_minutes, 60);
    assert.equal(total(), 660);
    await playnite(660, '2026-12-01 20:00:00');
    assert.equal(total(), 660, 'the same file again changes nothing');
    clock.set(local(2026, 12, 20, 12));
    await playnite(720, '2026-12-19 20:00:00');
    assert.equal(total(), 720, 'the next hour is new');
    // the logged hour is deleted, and the app still says 720
    await h.del(`/sessions/${h.db.prepare("SELECT id FROM sessions WHERE source = 'manual'").get().id}`);
    assert.equal(total(), 660);
    await playnite(720, '2026-12-19 20:00:00');
    assert.equal(total(), 720, 'it comes back with the file');
  });

  test('play you logged before the first copy, and more than the app counted, still counts', async () => {
    await playnite(600, '2026-11-01 20:00:00');
    await log('2026-10-20', 45);
    clock.set(local(2026, 12, 2, 12));
    await log('2026-11-20', 90);
    await playnite(630, '2026-12-01 20:00:00');
    assert.equal(total(), 735, '600 + 45 + 90: the app’s 30 new minutes are among the 90');
  });

  test('new time that does not fit since the last copy, or without a later play, is earlier play', async () => {
    await playnite(600, '2026-11-01 20:00:00');
    clock.set(local(2026, 11, 4, 12));
    await playnite(660, '2026-11-01 20:00:00');
    assert.equal(total(), 660);
    assert.deepEqual(placed(), []);
    await playnite(6000, '2026-11-03 20:00:00');
    assert.equal(total(), 6000);
    assert.deepEqual(placed(), []);
  });

  test('a library moved with its export goes on from the last file it read', async () => {
    await playnite(600, '2026-11-01 20:00:00');
    clock.set(local(2026, 12, 2, 12));
    await log('2026-12-01', 60);
    await playnite(700, '2026-12-01 20:00:00');
    const file = await h.get('/export');
    await h.close();
    h = await startApp();
    await h.post('/import', file);
    assert.equal(total(), 700);
    await playnite(700, '2026-12-01 20:00:00');
    assert.equal(total(), 700, 'the file it had read already');
    clock.set(local(2026, 12, 20, 12));
    await playnite(760, '2026-12-19 20:00:00');
    assert.equal(total(), 760);
  });

  test('a spreadsheet is a list you keep: a larger total there is a correction', async () => {
    const sheet = (m) => h.post('/import', { csv: `title,playtime_minutes,last_played\nTunic,${m},2026-10-01\n` });
    await sheet(600);
    clock.set(local(2026, 12, 2, 12));
    await log('2026-12-01', 60);
    const r = await sheet(660);
    assert.equal(r.logged_minutes, undefined);
    assert.equal(total(), 720);
    assert.deepEqual(placed(), []);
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

  test('Playnite CSV: a time is read however it is written, and rows of one game add up', async () => {
    const { body } = await csv(`Name,Sources,Platforms,Time Played,Last Played,Completion Status
Grouped,GOG,PC (Windows),"72,000",,
Decimal,GOG,PC (Windows),7200.5,,
Written,GOG,PC (Windows),12h 30m,,
Written,GOG,PC (Windows),2h,,
Mixed,GOG,PC (Windows),12h 30m,,
Mixed,GOG,PC (Windows),3600,,
Pokémon Red,,Nintendo Game Boy,7200,,
Pokemon Red,,Nintendo Game Boy,3600,,
Unreadable,GOG,PC (Windows),a while,,
`);
    assert.deepEqual(Object.fromEntries(brief().map(([title, , m]) => [title, m])), { Grouped: 1200, Decimal: 120, Written: 870, Mixed: 810, 'Pokémon Red': 180, Unreadable: 0 });
    assert.deepEqual(body.invalid_playtime_titles, ['Unreadable']);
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

  test('Lutris: clock times with days, never-played games out, Steam ones to Steam', async () => {
    const g = (name, runner, platform, playtime, lastplayed, hidden = false) => ({ id: 1, slug: name.toLowerCase(), name, runner, platform, year: null, directory: null, hidden, playtime, lastplayed });
    const file = JSON.stringify([g('Valheim', 'steam', 'Linux', '2 days, 3:04:05', '2024-05-01 20:15:00'), g('Diablo', 'wine', 'Windows', '12:30:00.250000', '2024-05-02 20:15:00', true),
      g('Doom', 'linux', 'Linux', '1:00:00', null), g('Mario Kart 8', 'cemu', 'Nintendo Wii U', '2:00:00', '2024-05-02 20:15:00'), g('Owned', 'wine', 'Windows', null, null), g('Old', 'wine', 'Windows', '0:00:00', '1970-01-01 01:00:00')]);
    const { body } = await post('/import', file, 'application/json');
    assert.deepEqual([body.source_app, body.left_out], ['Lutris', 2], JSON.stringify(body));
    const want = [['Diablo', 'pc', 750], ['Doom', 'pc', 60], ['Mario Kart 8', 'wiiu', 120], ['Valheim', 'steam', 3064]];
    assert.deepEqual(brief(), want);
    assert.equal(new Date(list()[3].last).getDate(), 1);
    await post('/import', file, 'application/json');
    assert.deepEqual(brief(), want, 'again adds nothing');
  });

  test('Switch (NX Activity Log): seconds, and one person’s play only', async () => {
    const t = (name, playtime, launches = 3) => ({ id: '0100', name, events: [], summary: { firstPlayed: 1546352350, lastPlayed: 1577888350, launches, playtime } });
    const { body } = await post('/import', JSON.stringify({ exportString: 'x', exportTimestamp: 1664014083, exportVersion: '1.4.0', users: [
      { id: 'a', name: 'Kid', titles: [t('Cat Quest', 600)] }, { id: 'b', name: 'Me', titles: [t('Cat Quest', 1860), t('Hades', 36000), { name: 'Demo', summary: {} }] }, { id: 'c', name: 'Guest', titles: [] }] }), 'application/json');
    assert.equal(body.source_app, 'NX Activity Log', JSON.stringify(body));
    assert.deepEqual(body.notes, ['Only Me’s games are included, the most played on this Switch. Kid was left out.']);
    assert.deepEqual(brief(), [['Cat Quest', 'switch', 31], ['Hades', 'switch', 600]]);
    assert.equal(list()[0].last, 1577888350_000);
  });

  test('Switch (NX Activity Log): every sitting it logged, at its own times; a newer export adds only the new ones', async () => {
    const T = 1700000000; // clock and steady timer run apart by a fixed amount, as on the console
    const e = (type, s, steady = s) => ({ type, clockTimestamp: T + s, steadyTimestamp: 5000 + steady });
    const sit = (from, on, off = 0) => [e('Launched', from), e('Gained Focus', from), e('Lost Focus', from + on), ...(off ? [e('Gained Focus', from + on + off), e('Lost Focus', from + on + off + 600)] : []), e('Closed', from + on + off + (off ? 600 : 0))];
    const file = (events, playtime) => JSON.stringify({ exportString: 'x', exportTimestamp: T + 9e6, exportVersion: '1.4.0', users: [{ name: 'Me', titles: [
      { id: '0100', name: 'Hades', events, summary: { firstPlayed: T, lastPlayed: T + 200000, launches: 3, playtime } }] }] });
    // 60m 30s; 30 minutes, an hour asleep, 10 more;
    // a crash with no Closed; and noise that says nothing
    const events = [...sit(0, 3630), ...sit(86400, 1800, 3600), e('Launched', 180000), e('Gained Focus', 180000), e('Unknown', 180100), { type: 'Lost Focus', clockTimestamp: 'x' }, e('Lost Focus', 181830),
      ...sit(200000, 1200), null, e('Closed', 300000)];
    const plays = () => db.prepare("SELECT started_at s, ended_at e, minutes m FROM sessions WHERE kind = 'play' ORDER BY started_at").all().map((x) => [x.s / 1000 - T, x.e / 1000 - T, x.m]);
    const { body } = await post('/import', file(events, 3630 + 2400 + 1830 + 1200 + 36000), 'application/json');
    assert.equal(body.sessions, 4, JSON.stringify(body));
    const want = [[0, 3630, 60], [86400, 92400, 40], [180000, 181830, 31], [200000, 201200, 20]];
    assert.deepEqual(plays(), want);
    assert.deepEqual(brief(), [['Hades', 'switch', 751]], 'the total is the console’s: what the log no longer holds is history');
    await post('/import', file(events, 3630 + 2400 + 1830 + 1200 + 36000), 'application/json');
    assert.deepEqual(plays(), want, 'the same file again adds nothing');
    await post('/import', file([...events, ...sit(400000, 600)], 3630 + 2400 + 1830 + 1200 + 36000 + 600), 'application/json');
    assert.deepEqual(plays(), [...want, [400000, 400600, 10]]);
    assert.deepEqual(brief(), [['Hades', 'switch', 761]]);
  });

  test('Cemu: only the game list is read, by the name you gave a game', async () => {
    const e = (name, custom, s, last) => `<Entry><title_id>1</title_id><name>${name}</name><custom_name>${custom}</custom_name><time_played>${s}</time_played><last_played>${last}</last_played><favorite>false</favorite></Entry>`;
    const { body } = await apps({ 'cemu/settings.xml': `<?xml version="1.0"?><content><RecentLaunchFiles><Entry>C:\\a.rpx</Entry></RecentLaunchFiles><GameCache>${e('MARIO KART 8', '', 36000, 1605034148)}${e('The Legend of Zelda\nBreath of the Wild', '', 7200, 1605034148)}${e('BAYO2', 'Bayonetta 2', 60, 1605034148)}${e('Never', '', 0, 0)}</GameCache></content>` });
    assert.deepEqual([body.source_app, body.left_out], ['Cemu', 1], JSON.stringify(body));
    assert.deepEqual(brief(), [['Bayonetta 2', 'wiiu', 1], ['MARIO KART 8', 'wiiu', 600], ['The Legend of Zelda Breath of the Wild', 'wiiu', 120]]);
  });

  test('Prism / MultiMC: every instance is one Minecraft, and more play later adds only the new time', async () => {
    const cfg = (s) => `[General]\nInstanceType=OneSix\nlastLaunchTime=1688324474028\nlastTimePlayed=79\nname=Pack\ntotalTimePlayed=${s}\n`;
    const { body } = await apps({ 'instances/A/instance.cfg': cfg(278625), 'instances/B/instance.cfg': cfg(1515), 'instances/C/instance.cfg': 'name=New\n' });
    assert.deepEqual([body.source_app, body.notes], ['Prism Launcher or MultiMC', ['2 Minecraft instances were added up as one game.']]);
    assert.deepEqual(brief(), [['Minecraft: Java Edition', 'pc', 4669]]);
    assert.equal(list()[0].last, 1688324474028);
    await apps({ 'instances/A/instance.cfg': cfg(278625 + 3600), 'instances/B/instance.cfg': cfg(1515) });
    assert.deepEqual(brief(), [['Minecraft: Java Edition', 'pc', 4729]]);
  });

  test('HowLongToBeat: two Completed columns, ticks, clock times and scores', async () => {
    const head = 'Title,Platform,Playing,Backlog,Replay,Stalled,Blocked,,Completed,Retired,Completed,Progress,Main Story,Main Story Notes,Main + Extras,Main + Extras Notes,Completionist,Completionist Notes,Speed Any%,Speed Any% Notes,Speed 100%,Speed 100% Notes,Co-Op,Multi-Player,General Notes,Storefront,Review,Review Notes,Added,Updated';
    const row = (o) => head.split(',').map((h, i) => (i === 10 ? o.day : i === 8 ? o.done : o[h]) || (/Story$|Extras$|Completionist$|Progress/.test(h) ? '--' : '')).join(',');
    const text = [head, row({ Title: 'Metroid Dread', Platform: 'Nintendo Switch', done: '✓', day: '2023-10-05', Progress: '10:00:00', 'Main Story': '9:28:00', Storefront: 'Nintendo eShop', Review: '80', 'General Notes': 'Great' }),
      row({ Title: 'Celeste', Platform: 'PC', done: '✓', Completionist: '34:28:00', Storefront: 'Steam' }), row({ Title: 'Ico', Platform: 'PlayStation 2', Backlog: '✓' }),
      row({ Title: 'Anthem', Platform: 'PC', Retired: '✓', Progress: '3:00:00' }), row({ Title: 'Hades', Platform: 'PC', Playing: '✓', Progress: '5:00:00' })].join('\r\n');
    const { body } = await csv(text);
    assert.equal(body.source_app, 'HowLongToBeat', JSON.stringify(body));
    assert.deepEqual(list().map((x) => [x.title, x.platform, x.m, x.status, x.rating]), [['Anthem', 'pc', 180, 'dropped', null], ['Celeste', 'steam', 2068, 'completed', null],
      ['Hades', 'pc', 300, 'playing', null], ['Ico', 'ps2', 0, 'backlog', null], ['Metroid Dread', 'switch', 600, 'beaten', 8]]);
    assert.equal(db.prepare("SELECT beaten_on FROM games WHERE title = 'Metroid Dread'").get().beaten_on, '2023-10-05');
  });

  test('Gamery: progress becomes a status, stars a rating; a game not started has none', async () => {
    const { body } = await csv(`IGDB ID,Name,Summary,First Release Date,Library Platforms,Story Progress (1-100),Overall Progress (1-100),User Rating (1-5),User Review,Added Date,Completed Date,Custom Game (1=yes)
1,Hades,"A, b",2020-09-17,Nintendo Switch,100,60,4.5,Superb,2023-01-01,2023-02-03,0
2,Celeste,,,"PC, Nintendo Switch",100,100,5,,2023-01-01,,0
3,Ico,,,PlayStation 2,20,0,,,2023-01-01,,0
4,Okami,,,PlayStation 2,0,0,,,2023-01-01,,0
`);
    assert.equal(body.source_app, 'Gamery', JSON.stringify(body));
    assert.deepEqual(list().map((x) => [x.title, x.platform, x.m, x.status, x.rating]), [['Celeste', 'import', 0, 'completed', 10], ['Hades', 'switch', 0, 'beaten', 9], ['Ico', 'ps2', 0, 'playing', null], ['Okami', 'ps2', 0, 'unset', null]]);
    assert.equal(db.prepare("SELECT beaten_on FROM games WHERE title = 'Hades'").get().beaten_on, '2023-02-03');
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

test('a session too long for any calendar, or a player with no name, is no fault', () => {
  const vaultime = { format: 'vaultime-sessions', version: 3, games: [{ id: 'a', title: 'Tunic', launcher: 'epic', counts_as: null, earlier_seconds: 0 }],
    sessions: [{ id: '1', game_id: 'a', game: 'Tunic', launcher: 'epic', started_at: '2024-08-01T20:00:00+02:00', counted_active_seconds: 1e18, counts_as_play: true },
      { id: '2', game_id: 'a', game: 'Tunic', launcher: 'epic', started_at: '2024-08-02T20:00:00+02:00', counted_active_seconds: 1800, counts_as_play: true }] };
  const r = appJson(vaultime);
  assert.deepEqual(r.rows[0].sessions.map((s) => [s.started_at, s.minutes]), [['2024-08-02T18:00:00.000Z', 30]]);
  const ppsspp = { games: [{ game_id: 'ULUS10041', name: 'Patapon', apitype: 'UMD', category: 1 }], sessions: [{ game_id: 'ULUS10041', duration: Infinity, timestamp: 1725192000 }, { game_id: 'ULUS10041', duration: 600, timestamp: 1725192000 }] };
  assert.deepEqual(appJson(ppsspp).rows[0].sessions.map((s) => s.minutes), [10]);
  const nx = appJson({ exportString: 'x', exportTimestamp: 1664014083, exportVersion: '1.4.0', users: [{ id: 'b', name: 'Me', titles: [{ id: '0100', name: 'Hades', events: [], summary: { firstPlayed: 1546352350, lastPlayed: 1577888350, launches: 3, playtime: 36000 } }] },
    { id: 'a', name: { first: 'Kid' }, titles: [{ id: '0100', name: 'Cat Quest', events: [], summary: { firstPlayed: 1546352350, lastPlayed: 1577888350, launches: 3, playtime: 600 } }] }] });
  assert.ok(nx && !/object/.test(nx.notes.join(' ')), JSON.stringify(nx?.notes));
});
