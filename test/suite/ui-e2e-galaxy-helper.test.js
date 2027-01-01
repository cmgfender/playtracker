// Connecting GOG, Epic and other PC games by a helper on the PC: the line to paste, the wait, and the account afterwards.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, startApp, openPage, waitView, waitUntil, toast, modalReady, labelViolations, overflow, PHONE, DESKTOP } from './helpers/ui-e2e-harness.js';
import { sendPc } from '../helpers/pc.js';

describe('GOG and Epic from a PC', { skip: skipReason || false }, () => {
  let browser; let t; let page; let line; let key;
  before(async () => { browser = await chromium.launch(); t = await startApp(); });
  after(async () => { await browser?.close(); await t?.close(); });
  const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
  /** What the helper on the PC sends. */
  const send = (token, games, watch) => sendPc(t.origin, token, { share: watch ? 'pcgames,live' : 'galaxy', pc: 'DESKTOP-7', times: games.map(([k, , minutes]) => ({ user: '1', key: k, minutes })), names: games.map(([k, title]) => ({ user: '1', key: k, type: 'title', value: JSON.stringify({ title }) })), watch: watch && { sessions: [], playing: [], ...watch } });
  const prepare = async () => {
    await page.waitForSelector('#pc-prepare');
    assert.equal(await page.textContent('#pc-line'), '');
    const made = page.waitForResponse(r => r.url().endsWith('/galaxy/keys') && r.request().method() === 'POST');
    await page.click('#pc-prepare');
    key = (await (await made).json()).token;
    await page.waitForSelector('#pc-copy');
    assert.ok(key && !(await page.textContent('#pc-line')).includes(key));
    assert.equal(await page.textContent('#pc-key'), '');
  };
  const GAMES = [['gog_1', 'Fez', 600], ['gog_2', 'Inside', 90], ['epic_a', 'Control', 300]];

  for (const [name, viewport] of [['desktop', DESKTOP], ['phone', PHONE]]) {
    test(`GOG: paste one line, and the sheet closes when the PC answers (${name})`, async () => {
      for (const a of t.db.prepare('SELECT id FROM accounts').all()) await fetch(`${t.origin}/api/v1/accounts/${a.id}`, { method: 'DELETE' });
      ({ page } = await openPage(browser, t.origin, { viewport }));
      await page.goto(`${t.origin}/accounts`); await waitView(page);
      await page.click('#acc-add2'); await modalReady(page);
      const needs = await page.$$eval('.plat-pick [data-p]', (all) => all.map((b) => b.textContent));
      assert.ok(needs.some((x) => x.includes('Needs: GOG Galaxy')) && needs.some((x) => x.includes('Needs: Windows')) && !needs.some((x) => /Needs: (?:A|An|Your) /.test(x)), 'a name keeps its capital');
      await page.click('.plat-pick [data-p="gog"]'); await modalReady(page);
      await shot(`gog-connect-${name}`);
      assert.deepEqual(await labelViolations(page), []);
      await page.click('#pc-go');
      await prepare();
      await page.click('[data-system="windows"]');
      line = await page.textContent('#pc-line');
      assert.ok(line.startsWith(`$v = irm '${t.origin}/helper/windows.ps1'; if (`) && line.includes(`{ & ([scriptblock]::Create($v)) '${t.origin}' '`), line);
      assert.match(line, /-eq '[0-9a-f]{64}'\)/);
      assert.match(line, /'prompt' -Share 'galaxy'/);
      assert.match(await page.textContent('#pc-data'), /Doesn’t check running games/);
      assert.equal(await page.isVisible('#pc-live'), false);
      await page.check('#pc-include'); await page.check('#pc-live');
      assert.match(await page.textContent('#pc-line'), /'galaxy,pcgames,live'/);
      await page.uncheck('#pc-include');
      assert.equal(await page.textContent('#pc-line'), line);
      await shot(`gog-line-${name}`);
      assert.deepEqual(await labelViolations(page), []);
      if (viewport === PHONE) assert.ok(!(await overflow(page, viewport.width))?.length, 'nothing runs off the side');
      await page.click('[data-system="linux"]');
      assert.match(await page.textContent('#pc-line'), /'--prompt' '--share=galaxy'/);
      assert.equal(await page.isVisible('#pc-live'), false);
      assert.match(await page.textContent('#pc-steps'), /Konsole/);
      assert.match(await page.textContent('#pc-line'), /^v=\$\(mktemp\) && curl -fsSL 'http[^']+\/helper\/launchers\.py' -o "\$v" && echo "[0-9a-f]{64} {2}\$v" \| sha256sum -c --quiet && python3 -I "\$v" 'http/);
      assert.ok(!(await page.isVisible('#pc-more')));
      await shot(`gog-linux-${name}`);
      assert.deepEqual(await labelViolations(page), []);
      if (viewport === PHONE) assert.ok(!(await overflow(page, viewport.width))?.length, 'nothing runs off the side');
      await page.click('[data-system="windows"]'); assert.equal(await page.textContent('#pc-line'), line);
      await page.click('#pc-copy'); await toast(page, /Copied|Ctrl\+C/);
      assert.equal((await send(key, GAMES)).status, 200);
      await toast(page, 'Your PC is connected', 8000);
      await page.waitForFunction(() => /From your PC/.test(document.querySelector('.acct')?.textContent || ''));
      assert.match(await page.textContent('.acct'), /2games.*11h 30m|2\s*games/);
      await shot(`gog-connected-${name}`);
    });
  }
  test('Epic needs no second line once a PC sends, and GOG’s sheet says it is there', async () => {
    await page.click('.acct [data-edit]'); await modalReady(page);
    await page.waitForSelector('#acc-pcs [data-pc-off]');
    assert.match(await page.textContent('#acc-pcs'), /DESKTOP-7[\s\S]*also has 1 Epic Games game/);
    await shot('gog-edit');
    await page.keyboard.press('Escape'); await page.waitForSelector('.modal', { state: 'detached' });
    await page.click('#acc-add'); await modalReady(page);
    await page.click('.plat-pick [data-p="epic"]'); await modalReady(page);
    await page.click('#pc-go'); await toast(page, /sends its games within ten minutes/);
    await send(key, GAMES);
    await waitUntil(() => t.db.prepare("SELECT 1 FROM entries WHERE platform = 'epic'").get(), { message: 'Epic’s game' });
  });
  test('disconnecting the PC ends its key', async () => {
    await page.goto(`${t.origin}/accounts`); await waitView(page);
    await page.click('.acct [data-edit]'); await modalReady(page);
    await page.click('#acc-pcs [data-pc-pause]'); await toast(page, /Reports paused/);
    assert.equal((await send(key, GAMES)).body.pc_paused, true);
    await page.click('#acc-pcs [data-pc-pause]'); await toast(page, /Ready to receive/);
    await page.click('#acc-pcs [data-pc-off]'); await page.click('[data-ok]'); await toast(page, /removes itself/);
    await page.waitForFunction(() => document.querySelector('#pc-add')?.textContent === 'Set up your PC');
    assert.equal((await send(key, GAMES)).status, 410);
  });
  test('PC games: a folder of your own goes into the line, and a game that runs shows as playing', async () => {
    await page.keyboard.press('Escape'); await page.waitForSelector('.modal', { state: 'detached' });
    await page.click('#acc-add'); await modalReady(page);
    await page.click('.plat-pick [data-p="pcgames"]'); await modalReady(page); await shot('pc-connect');
    assert.deepEqual(await labelViolations(page), []);
    await page.click('#pc-go'); await prepare();
    await page.click('[data-system="windows"]'); assert.match(await page.textContent('#pc-line'), /-Share 'pcgames'/);
    await page.check('#pc-live'); await page.click('#pc-title + #pc-data ~ details > summary'); await page.click('#pc-more summary'); await page.fill('#pc-folder', "D:\\Charlie's"); await shot('pc-folder');
    line = await page.textContent('#pc-line'); assert.ok(line.includes("' -Folder 'D:\\Charlie''s' } else"), line);
    assert.ok(!line.includes(key));
    await page.click('[data-system="linux"]');
    assert.match(await page.textContent('#pc-line'), /'--share=pcgames'/);
    assert.doesNotMatch(await page.textContent('#pc-line'), /Charlie|live/);
    await page.click('[data-system="windows"]');
    assert.equal(await page.textContent('#pc-line'), line);
    assert.deepEqual(await labelViolations(page), []);
    const start = Date.now() - 3_600_000;
    assert.equal((await send(key, [], { sessions: [{ store: 'battlenet', game: 'fen', title: 'Diablo IV', start, end: start + 1_800_000 }], playing: [{ store: 'riot', game: 'valorant', title: 'VALORANT', start: start + 1_900_000 }] })).status, 200);
    await toast(page, 'Your PC is connected', 8000);
    await page.goto(t.origin); await waitView(page);
    await page.waitForFunction(() => /VALORANT/.test(document.body.textContent) && /Diablo IV/.test(document.body.textContent)); await shot('pc-home');
  });
});
