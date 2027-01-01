// Connecting GOG and Epic by a helper on the PC: the line to paste, the wait, and the account afterwards.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, startApp, openPage, waitView, waitUntil, toast, modalReady, labelViolations, overflow, PHONE, DESKTOP } from './helpers/ui-e2e-harness.js';

describe('GOG and Epic from a PC', { skip: skipReason || false }, () => {
  let browser; let t; let page; let line;
  before(async () => { browser = await chromium.launch(); t = await startApp(); });
  after(async () => { await browser?.close(); await t?.close(); });
  const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
  /** What the helper on the PC sends. */
  const send = (key, games) => fetch(`${t.origin}/api/v1/galaxy/report`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ pc: 'DESKTOP-7', times: games.map(([k, , minutes]) => ({ user: '1', key: k, minutes })), names: games.map(([k, title]) => ({ user: '1', key: k, type: 'title', value: JSON.stringify({ title }) })) }) });
  const keyOf = (text) => /'(vt_[\w-]+|[\w-]{20,})'$/.exec(text)[1];
  const GAMES = [['gog_1', 'Fez', 600], ['gog_2', 'Inside', 90], ['epic_a', 'Control', 300]];

  for (const [name, viewport] of [['desktop', DESKTOP], ['phone', PHONE]]) {
    test(`GOG: paste one line, and the sheet closes when the PC answers (${name})`, async () => {
      for (const a of t.db.prepare('SELECT id FROM accounts').all()) await fetch(`${t.origin}/api/v1/accounts/${a.id}`, { method: 'DELETE' });
      ({ page } = await openPage(browser, t.origin, { viewport }));
      await page.goto(`${t.origin}/accounts`); await waitView(page);
      await page.click('#acc-add2'); await modalReady(page);
      for (const id of ['gog', 'epic']) {
        assert.match(await page.textContent(`.plat-pick [data-p="${id}"]`), /Needs: GOG Galaxy/);
      }
      await page.click('.plat-pick [data-p="gog"]'); await modalReady(page);
      await shot(`gog-connect-${name}`);
      assert.deepEqual(await labelViolations(page), []);
      await page.click('#pc-go');
      await page.waitForFunction(() => /helper/.test(document.querySelector('#pc-line')?.textContent || ''));
      await page.click('[data-system="windows"]');
      line = await page.textContent('#pc-line');
      assert.ok(line.startsWith(`& ([scriptblock]::Create((irm '${t.origin}/helper/galaxy.ps1'))) '${t.origin}' '`), line);
      await shot(`gog-line-${name}`);
      assert.deepEqual(await labelViolations(page), []);
      if (viewport === PHONE) assert.ok(!(await overflow(page, viewport.width))?.length, 'nothing runs off the side');
      await page.click('[data-system="linux"]');
      assert.match(await page.textContent('#pc-steps'), /Konsole/);
      assert.ok((await page.textContent('#pc-line')).startsWith(`curl -fsSL '${t.origin}/helper/launchers.py' | python3 - '${t.origin}' '`));
      await shot(`gog-linux-${name}`);
      assert.deepEqual(await labelViolations(page), []);
      if (viewport === PHONE) assert.ok(!(await overflow(page, viewport.width))?.length, 'nothing runs off the side');
      await page.click('[data-system="windows"]'); assert.equal(await page.textContent('#pc-line'), line);
      await page.click('#pc-copy'); await toast(page, /Copied|Ctrl\+C/);
      assert.equal((await send(keyOf(line), GAMES)).status, 200);
      await toast(page, 'Your PC is connected', 8000);
      await page.waitForFunction(() => /From your PC/.test(document.querySelector('.acct')?.textContent || ''));
      assert.match(await page.textContent('.acct'), /2games.*11h 30m|2\s*games/);
      await shot(`gog-connected-${name}`);
    });
  }
  test('Epic needs no second line once a PC sends, and GOG’s sheet says it is there', async () => {
    await page.click('.acct [data-edit]'); await modalReady(page);
    await page.waitForSelector('#acc-pcs [data-pc-off]');
    assert.match(await page.textContent('#acc-pcs'), /GOG Galaxy on DESKTOP-7[\s\S]*also has 1 Epic Games game/);
    await shot('gog-edit');
    await page.keyboard.press('Escape'); await page.waitForSelector('.modal', { state: 'detached' });
    await page.click('#acc-add'); await modalReady(page);
    await page.click('.plat-pick [data-p="epic"]'); await modalReady(page);
    await page.click('#pc-go'); await toast(page, /sends its games within ten minutes/);
    await send(keyOf(line), GAMES);
    await waitUntil(() => t.db.prepare("SELECT 1 FROM entries WHERE platform = 'epic'").get(), { message: 'Epic’s game' });
  });
  test('disconnecting the PC ends its key', async () => {
    await page.goto(`${t.origin}/accounts`); await waitView(page);
    await page.click('.acct [data-edit]'); await modalReady(page);
    await page.click('#acc-pcs [data-pc-off]'); await toast(page, /removes itself/);
    await page.waitForFunction(() => document.querySelector('#pc-add')?.textContent === 'Set up your PC');
    assert.equal((await send(keyOf(line), GAMES)).status, 401);
  });
});
