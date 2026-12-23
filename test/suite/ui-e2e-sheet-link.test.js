// Settings › API tokens, TV & calendar: making a spreadsheet link, copying it both ways, and revoking it.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, toast, overflow, labelViolations, PHONE } from './helpers/ui-e2e-harness.js';

describe('Vestigo web UI, spreadsheet link', { skip: skipReason || false }, () => {
  let S; let browser; let guard;
  before(async () => { guard = installFetchGuard(); browser = await chromium.launch(); S = await startApp(); });
  after(async () => { S?.close(); await browser?.close(); guard?.restore(); });

  test('make, copy, open and revoke a link, on a phone', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/settings#tokens`);
      await waitView(page);
      await page.locator('#sheet-new').click();
      assert.match(await page.locator('.modal').innerText(), /Anyone with the link can see this table/);
      await page.locator('#sheet-shows').selectOption('sheet-plays');
      await page.locator('#sheet-go').click();
      const url = (await page.locator('#sheet-url').innerText()).trim();
      assert.match(url, new RegExp(`^${S.origin}/sheet/[\\w-]{32}\\.csv$`));
      assert.match(await (await page.request.get(url)).text(), /^Day,Title,Platform,Minutes/);
      assert.equal((await overflow(page, PHONE.width)).culprit, null);
      assert.deepEqual(await labelViolations(page), []);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/sheet.png` });
      // no clipboard on a plain http address: both are still copied, and the plain link again after the formula
      await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); document.addEventListener('copy', () => { window.copied = String(getSelection()); }); });
      await page.locator('#sheet-formula').click();
      await toast(page, 'Copied');
      assert.equal((await page.evaluate(() => window.copied)).trim(), `=IMPORTDATA("${url}")`);
      await page.locator('#sheet-copy').click();
      await waitUntil(async () => (await page.evaluate(() => window.copied)).trim() === url, { message: 'the plain link is copied' });
      await page.locator('.modal [data-close]').last().click();
      const row = page.locator('#tokens .item', { hasText: 'Spreadsheet link' });
      await row.filter({ hasText: /your play by day, nothing else/ }).waitFor();
      await row.locator('[data-revoke]').click();
      await page.locator('.modal .btn.danger').click();
      await waitUntil(async () => (await page.request.get(url)).status() === 404, { message: 'the link is gone' });
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });
});
