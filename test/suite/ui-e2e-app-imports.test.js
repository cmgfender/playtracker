// Vestigo web UI, end to end: importing another app's folder, files or ZIP from Settings › Import.
// Only the files that hold play time are read and sent; the preview names the app and changes nothing.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-app-imports.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { PHONE_SMALL, chromium, installFetchGuard, startApp, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

const lrtl = (runtime) => JSON.stringify({ version: '1.0', runtime, last_played: '2024-05-01 20:15:00' });

/** A ZIP holding one file. */
function zipOf(name, text) {
  const n = Buffer.from(name); const data = Buffer.from(text); const body = zlib.deflateRawSync(data); const crc = zlib.crc32(data);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
  const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(8, 10);
  for (const [b, at] of [[local, 14], [entry, 16]]) { b.writeUInt32LE(crc, at); b.writeUInt32LE(body.length, at + 4); b.writeUInt32LE(data.length, at + 8); b.writeUInt16LE(n.length, at + 12); }
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + n.length, 12); end.writeUInt32LE(30 + n.length + body.length, 16);
  return Buffer.concat([local, n, body, entry, n, end]);
}

describe('Vestigo web UI, importing from other apps', { skip: skipReason || false }, () => {
  let S; let browser; let guard; let dir;
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-apps-'));
    const put = (name, text) => { const p = path.join(dir, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
    put('logs/Snes9x/Chrono Trigger (USA).lrtl', lrtl('41:30:00'));
    put('logs/mGBA/Metroid Fusion (USA).lrtl', lrtl('6:00:00'));
    put('logs/notes.txt', 'private');
    put('photos/cat.txt', 'nothing here');
    put('Hades.lrtl', lrtl('2:00:00'));
    put('Celeste.lrtl', lrtl('3:00:00'));
    put('instances/Pack/instance.cfg', 'name=Pack\nlastLaunchTime=1688324474028\ntotalTimePlayed=7200\n');
    put('instances/Pack/.minecraft/options.txt', 'private');
    put('instances/Pack/.minecraft/launcher_accounts.json', '{"accessToken":"private"}');
    put('_classic_era_/WTF/Account/ME#1/SavedVariables/Broker_PlayedTime.lua', 'BrokerPlayedTimeDB = {\n\t["Azjol-Nerub"] = {\n\t\t["Horde"] = {\n\t\t\t["Thrall"] = {\n\t\t\t\t["timePlayed"] = 36000,\n\t\t\t\t["timeUpdated"] = 1766264400,\n\t\t\t},\n\t\t},\n\t},\n}\n');
    put('_classic_era_/WTF/Account/ME#1/SavedVariables/Details.lua', 'private = {\n}\n');
    put('_classic_era_/WTF/Config.wtf', 'SET accountName "private"');
    put('switch.json', JSON.stringify({ exportTimestamp: 1664014083, exportVersion: '1.4.0', users: [{ name: 'Me', titles: [{ name: 'Cat Quest', summary: { playtime: 1860, launches: 2, firstPlayed: 1546352350, lastPlayed: 1546362350 } }] }] }));
  });
  after(async () => { fs.rmSync(dir, { recursive: true, force: true }); S?.close(); await browser?.close(); guard?.restore(); });

  test('a RetroArch folder: previewed, imported, and only its logs leave the browser', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      const sent = [];
      page.on('request', (r) => { if (r.url().includes('/import/apps')) sent.push(JSON.parse(r.postData())); });
      await page.goto(`${S.origin}/settings#import`);
      await waitView(page);
      await page.locator('#imp-folder').setInputFiles(path.join(dir, 'logs'));
      await page.getByText('Read as a RetroArch library.').waitFor();
      assert.deepEqual(sent[0].files.map((f) => f.name).sort(), ['logs/Snes9x/Chrono Trigger (USA).lrtl', 'logs/mGBA/Metroid Fusion (USA).lrtl'], 'no other file is read');
      assert.match(await page.locator('#imp-r').innerText(), /Chrono Trigger, Metroid Fusion|Metroid Fusion, Chrono Trigger/);
      assert.equal((await S.ok('/games')).total, 0, 'a preview changes nothing');
      await page.locator('#imp-apply').click();
      await page.getByText('✓ Imported logs').waitFor();
      assert.deepEqual((await S.ok('/games?sort=title')).items.map((g) => [g.title, g.minutes]), [['Chrono Trigger', 2490], ['Metroid Fusion', 360]]);
      // a folder with nothing of the kind says so, and sends nothing
      await page.locator('#imp-folder').setInputFiles(path.join(dir, 'photos'));
      await page.getByText('No play time from an app Vestigo reads was found in this folder').waitFor();
      assert.equal(sent.length, 2);
      // two files picked one by one go together
      await page.locator('#imp-file').setInputFiles([path.join(dir, 'Hades.lrtl'), path.join(dir, 'Celeste.lrtl')]);
      await page.getByText('Preview: 2 files').waitFor();
      assert.match(await page.locator('#imp-r').innerText(), /Read as a RetroArch library/);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  test('a folder of Minecraft instances sends no sign-in, and one JSON file is known by what it holds', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      const sent = [];
      page.on('request', (r) => { if (r.url().includes('/import/apps')) sent.push(JSON.parse(r.postData())); });
      await page.goto(`${S.origin}/settings#import`);
      await waitView(page);
      await page.locator('#imp-folder').setInputFiles(path.join(dir, 'instances'));
      await page.getByText('Read as a Prism Launcher or MultiMC library.').waitFor();
      assert.deepEqual(sent[0].files.map((f) => f.name), ['instances/Pack/instance.cfg']);
      await page.locator('#imp-file').setInputFiles(path.join(dir, 'switch.json'));
      await page.getByText('Read as a NX Activity Log library.').waitFor();
      assert.match(await page.locator('#imp-r').innerText(), /Cat Quest/);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  test('Activision’s Call of Duty report: only the match times leave the browser, from the page or its ZIP', async () => {
    const cell = (tag, list) => `<tr>${list.map((x) => `<${tag}>${x}</${tag}>`).join('')}</tr>`;
    const html = `<html><body><h1>Activision SAR Report</h1><h2>General</h2><table>${cell('th', ['Key', 'Value'])}${cell('td', ['email', 'someone@example.com'])}</table><h1>Call of Duty: Black Ops 6</h1><h2>Multiplayer Match Data (reverse chronological)</h2><table>${cell('th', ['Account Type', 'Device Type', 'Match Start Timestamp', 'Match End Timestamp', 'IP Address'])}${cell('td', ['PlayStation Network', 'ps5', '2024-12-06 22:00:00', '2024-12-06 22:30:00', '203.0.113.7'])}</table></body></html>`;
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      const sent = [];
      page.on('request', (r) => { if (r.url().includes('/import/apps')) sent.push(r.postData()); });
      await page.goto(`${S.origin}/settings#import`);
      await waitView(page);
      await page.locator('#imp-file').setInputFiles({ name: '123-ACTIVISION_ACCOUNT.html', mimeType: 'text/html', buffer: Buffer.from(html) });
      await page.getByText('Read as a Call of Duty').waitFor();
      assert.match(await page.locator('#imp-r').innerText(), /Black Ops 6/);
      await page.locator('#imp-file').setInputFiles({ name: 'SAR.zip', mimeType: 'application/zip', buffer: zipOf('SAR/123-ACTIVISION_ACCOUNT.html', html) });
      for (let i = 0; i < 100 && sent.length < 2; i++) await page.waitForTimeout(50);
      assert.equal(sent.length, 2);
      for (const body of sent) assert.ok(body.includes('2024-12-06 22:00:00') && !/someone@example|203\.0\.113/.test(body));
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  for (const [name, options] of [['desktop', {}], ['a small phone', { viewport: PHONE_SMALL }]]) {
    test(`Blizzard’s page: Overwatch’s numbers alone leave the browser, and show on its page, on ${name}`, async () => {
      const row = (tag, list) => `<tr>${list.map((x) => `<${tag}>${x}</${tag}>`).join('')}</tr>`;
      const hero = (h, type, season, stat, n) => row('td', [h, type, season, stat, n]);
      const html = `<html><body><h2>Overwatch Chat</h2><table>${row('th', ['Text'])}${row('td', ['a private message'])}</table><h2>Player Map Stat</h2><table>${row('th', ['Stat Context Type', 'Stat Context Name', 'Map', 'Stat', 'Amount'])}${row('td', ['UNRANKED', '', 'Ilios', 'Map Rpl {0}:Enter:Enters;', '1361'])}${row('td', ['UNRANKED', '', 'Ilios', 'Map Rpl {0}:Win:Wins;', '702'])}</table>
        <h2>Hero Stat</h2><table>${row('th', ['Hero', 'Stat Context Type', 'Stat Context Name', 'Stat', 'Amount'])}${hero('Wrecking Ball', 'UNRANKED', '', 'Time Played', '936000')}${hero('Ana', 'RANKED', 'Season 30', 'Time Played', '436000')}${hero('Ana', 'RANKED', 'Season 30', 'Rpl {0}:Elimination:Eliminations;', '20391')}${hero('Ana', 'RANKED', 'Season 30', 'Healing Done', '9331000.5')}</table></body></html>`;
      const h = await openPage(browser, S.origin, options); const { page } = h;
      try {
        const sent = [];
        page.on('request', (r) => { if (r.url().includes('/import/apps')) sent.push(r.postData()); });
        await page.goto(`${S.origin}/settings#import`); await waitView(page);
        await page.locator('#imp-file').setInputFiles({ name: 'blizzard_data.html', mimeType: 'text/html', buffer: Buffer.from(html) });
        await page.getByText('Read as an Overwatch').waitFor();
        await page.locator('#imp-apply').click(); await page.getByText('Imported blizzard_data.html').waitFor();
        assert.equal(sent.length, 2); for (const body of sent) assert.ok(body.includes('Wrecking Ball') && !body.includes('private message'));
        const { id } = S.app.db.prepare("SELECT id FROM games WHERE title = 'Overwatch 2'").get();
        await page.goto(`${S.origin}/game/${id}`); await waitView(page);
        const card = page.locator('#g-counted'); await card.waitFor(); // (no scroll here: the page can redraw just after the import)
        assert.match(await card.textContent(), /Most played heroWrecking Ball[\s\S]*Matches won702[\s\S]*20,391[\s\S]*From Battle\.net/);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.deepEqual(h.rec.pageErrors, []);
        if (process.env.SHOTS) await card.screenshot({ path: `${process.env.SHOTS}/overwatch-${name.split(' ').at(-1)}.png` });
      } finally { await h.close(); }
    });
  }

  test('World of Warcraft: only the add-on’s play time leaves the folder, and the file alone works too', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      const sent = [];
      page.on('request', (r) => { if (r.url().includes('/import/apps')) sent.push(JSON.parse(r.postData())); });
      await page.goto(`${S.origin}/settings#import`);
      await waitView(page);
      await page.locator('#imp-folder').setInputFiles(path.join(dir, '_classic_era_'));
      await page.getByText('Read as a World of Warcraft library.').waitFor();
      assert.deepEqual(sent[0].files.map((f) => f.name), ['_classic_era_/WTF/Account/ME#1/SavedVariables/Broker_PlayedTime.lua']);
      assert.match(await page.locator('#imp-r').innerText(), /World of Warcraft Classic/);
      await page.locator('#imp-file').setInputFiles(path.join(dir, '_classic_era_/WTF/Account/ME#1/SavedVariables/Broker_PlayedTime.lua'));
      await page.getByText('Preview: Broker_PlayedTime.lua').waitFor();
      await page.getByText('If you play Classic, choose the').waitFor();
      await page.locator('#imp-apply').click();
      await page.getByText('✓ Imported Broker_PlayedTime.lua').waitFor();
      assert.deepEqual((await S.ok('/games?q=warcraft')).items.map((g) => [g.title, g.minutes, g.platforms]), [['World of Warcraft', 600, ['battlenet']]]);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  test('on a phone width the steps for each app fit, and the folder button stays out', async () => {
    const h = await openPage(browser, S.origin, { viewport: { width: 390, height: 844 } });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/settings#import`);
      await waitView(page);
      await page.getByText('Moving from a launcher or emulator').click();
      assert.equal(await page.locator('label:has(#imp-folder)').isVisible(), false);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing runs off the side');
    } finally { await h.close(); }
  });

  test('a ZIP goes to its own importer whatever its text holds, and one list in a ZIP is that list', async () => {
    // (GameTrack stores its ZIP without compression, and Xbox's picture links hold ".xMl" by chance)
    const zip = (files) => {
      const locals = []; const central = []; let at = 0;
      for (const [name, text] of Object.entries(files)) {
        const n = Buffer.from(name); const d = Buffer.from(text); const lh = Buffer.alloc(30); const ch = Buffer.alloc(46);
        lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt32LE(zlib.crc32?.(d) ?? 0, 14); lh.writeUInt32LE(d.length, 18); lh.writeUInt32LE(d.length, 22); lh.writeUInt16LE(n.length, 26);
        ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt32LE(d.length, 20); ch.writeUInt32LE(d.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(at, 42);
        locals.push(lh, n, d); central.push(ch, n); at += 30 + n.length + d.length;
      }
      const cd = Buffer.concat(central); const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
      return Buffer.concat([...locals, cd, end]);
    };
    const tables = {
      'GameTrack_Export/games.csv': 'uuid,igdb_id,title,owned_platform,hours_played\nA,1,Tunic,Nintendo Switch,2\n',
      'GameTrack_Export/playthroughs.csv': 'uuid,game_uuid,play_hours\nP,A,2\n',
      'GameTrack_Export/xbox_achievements.csv': 'xbox_game_title_id,id,name,icon_url\n9,1,Won,https://images.example/image?url=abc.xMlabc.lrtl\n',
    };
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      const sent = [];
      page.on('request', (r) => { if (r.url().includes('/import')) sent.push(new URL(r.url()).pathname.replace('/api/v1', '')); });
      await page.goto(`${S.origin}/settings#import`);
      await waitView(page);
      const file = page.locator('#imp-file');
      for (const name of ['GameTrack_Export.zip', 'GameTrack_Export']) { // (a phone can leave the ending out)
        await file.setInputFiles({ name, mimeType: 'application/zip', buffer: zip(tables) });
        await page.getByText('1 GameTrack games read').waitFor();
        await page.locator('#imp-cancel').click();
      }
      // unpacked: as a folder, and as its files picked together
      for (const [n, text] of Object.entries({ ...tables, 'GameTrack_Export/private.txt': 'private' })) { const p = path.join(dir, n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
      await page.locator('#imp-folder').setInputFiles(path.join(dir, 'GameTrack_Export'));
      await page.getByText('Preview: GameTrack_Export').waitFor();
      await page.locator('#imp-cancel').click();
      await file.setInputFiles(Object.keys(tables).map((n) => path.join(dir, n)));
      await page.getByText('Preview: 3 files').waitFor();
      await page.locator('#imp-cancel').click();
      assert.deepEqual([...new Set(sent)], ['/import/gametrack']);
      sent.length = 0;
      await file.setInputFiles({ name: 'playnite.zip', mimeType: 'application/zip', buffer: zip({ 'games.csv': 'Name,Sources,Platforms,Time Played,Completion Status\nAlan Wake 2,Epic,PC (Windows),72000,Completed\n' }) });
      await page.getByText('Read as a Playnite library.').waitFor();
      await file.setInputFiles({ name: 'mine.zip', mimeType: 'application/zip', buffer: zip({ 'list/mine.csv': Buffer.from('title,hours\nPok\xe9mon Red,3\n', 'latin1') }) });
      await page.getByText('Preview: mine.csv').waitFor();
      assert.match(await page.locator('#imp-r').innerText(), /Pokémon Red/);
      assert.deepEqual([...new Set(sent)], ['/import']);
      sent.length = 0;
      await file.setInputFiles({ name: 'broken.zip', mimeType: 'application/zip', buffer: zip(tables).subarray(0, 300) });
      await page.getByText('This ZIP is damaged or not complete.').waitFor();
      assert.deepEqual(sent, []);
      await file.setInputFiles(path.join(dir, 'GameTrack_Export/xbox_achievements.csv'));
      await page.getByText('This is one table of a GameTrack export.').waitFor();
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  test('a picture, a document or an Excel file is named for what it is, and sends nothing', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      const sent = [];
      page.on('request', (r) => { if (r.url().includes('/import')) sent.push(r.url()); });
      await page.goto(`${S.origin}/settings#import`);
      await waitView(page);
      for (const [name, words] of [['games.PNG', 'This is a picture or video, not a list of games.'], ['games.docx', 'This is a document, not a list of games.'], ['games.xlsx', 'save or export it as CSV']]) {
        await page.locator('#imp-file').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from('PK\u0003\u0004 x, y') });
        await page.locator('#imp-r').getByText(words).waitFor();
      }
      assert.deepEqual(sent, []);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  test('an emulator’s folder and a tracker’s database: read whole, and a sign-in beside the play times stays home', async () => {
    const put = (name, data) => { const p = path.join(dir, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); };
    put('PSP/SYSTEM/ppsspp.ini', '[Achievements]\nAchievementsToken = private\n[PlayTime]\nULUS10041 = 3600,1714564800\n[Recent]\nFileName0 = /home/me/private.iso\n');
    put('PSP/SAVEDATA/ULUS10041DATA/PARAM.SFO', Buffer.concat([Buffer.from('\0PSF'), Buffer.from(Uint32Array.of(0x101, 36, 42, 1).buffer), Buffer.from(Uint16Array.of(0, 0x204, 8, 0, 8, 0, 0, 0).buffer), Buffer.from('TITLE\0'), Buffer.from('Patapon\0')]));
    put('PSP/SAVEDATA/ULUS10041DATA/SAVE.BIN', 'private');
    const file = path.join(dir, 'GamingGaiden.db'); const db = new DatabaseSync(file);
    db.exec("CREATE TABLE games (name TEXT PRIMARY KEY, icon BLOB, play_time INTEGER, last_play_date INTEGER, completed TEXT, platform TEXT); CREATE TABLE session_history (id INTEGER PRIMARY KEY, game_name TEXT, start_time INTEGER, duration INTEGER); INSERT INTO games VALUES ('Tunic', zeroblob(300000), 90, 1714564800, 'FALSE', 'PC'); INSERT INTO session_history VALUES (1, 'Tunic', 1714561200, 90)");
    db.close();
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      const sent = [];
      page.on('request', (r) => { if (r.url().includes('/import/apps')) sent.push(r.postData()); });
      await page.goto(`${S.origin}/settings#import`);
      await waitView(page);
      await page.locator('#imp-folder').setInputFiles(path.join(dir, 'PSP'));
      await page.getByText('Read as a PPSSPP library.').waitFor();
      assert.doesNotMatch(sent[0], /private|AchievementsToken|SAVE\.BIN/);
      assert.match(await page.locator('#imp-r').innerText(), /Patapon/);
      await page.locator('#imp-file').setInputFiles(file);
      await page.getByText('Read as a Gaming Gaiden library.').waitFor();
      await page.locator('#imp-apply').click();
      await page.getByText('✓ Imported GamingGaiden.db').waitFor();
      assert.equal((await S.ok('/games?q=Tunic')).items[0].minutes, 90);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  test('a GOG import from Accounts fits a narrow phone, previews and saves only Heroic GOG games', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE_SMALL });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/accounts`);
      await waitView(page);
      await page.locator('a[href="/settings#import-gog"]').click();
      await page.locator('#import-gog[open]').waitFor();
      const json = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
      const files = [
        json('gog_library.json', { games: [{ app_name: '333', title: 'Arcanum', runner: 'gog' }] }),
        json('timestamp.json', { 333: { totalPlayed: 126 }, 444: { totalPlayed: 600 } }),
      ];
      await page.locator('#imp-gog-file').setInputFiles(files);
      await page.locator('#imp-apply').waitFor();
      assert.match(await page.locator('#imp-r').innerText(), /Arcanum/);
      assert.equal((await S.ok('/games?q=Arcanum')).total, 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.locator('#imp-apply').click();
      await page.getByText('✓ Imported GOG games').waitFor();
      assert.deepEqual((await S.ok('/games?q=Arcanum')).items.map(g => [g.title, g.minutes, g.platforms]), [['Arcanum',126,['gog']]]);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });
});
