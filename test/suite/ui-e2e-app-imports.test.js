// Vestigo web UI, end to end: importing another app's folder, files or ZIP from Settings › Import.
// Only the files that hold play time are read and sent; the preview names the app and changes nothing.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-app-imports.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

const lrtl = (runtime) => JSON.stringify({ version: '1.0', runtime, last_played: '2024-05-01 20:15:00' });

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
});
