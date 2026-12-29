// Settings › TV, calendar & API tokens: making an MCP key, copying it, using it and revoking it.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, toast, overflow, labelViolations, PHONE } from './helpers/ui-e2e-harness.js';

describe('Vestigo web UI, MCP key', { skip: skipReason || false }, () => {
  let S; let browser; let guard;
  before(async () => { guard = installFetchGuard(); browser = await chromium.launch(); S = await startApp(); });
  after(async () => { S?.close(); await browser?.close(); guard?.restore(); });

  test('make, copy, use and revoke a key, on a phone', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/settings#tokens`);
      await waitView(page);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/mcp-0.png` });
      await page.locator('#mcp-new').click();
      assert.match(await page.locator('.modal').innerText(), /goes to the company that runs it/);
      assert.equal(await page.locator('#mcp-write').isChecked(), false, 'reads only, unless chosen');
      assert.deepEqual(await labelViolations(page), []);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/mcp-1.png` });
      await page.locator('#mcp-name').fill('My editor');
      await page.locator('#mcp-go').click();
      const url = (await page.locator('#mcp-url').innerText()).trim();
      const header = (await page.locator('#mcp-header').innerText()).trim();
      assert.equal(url, `${S.origin}/mcp`);
      assert.match(header, /^Authorization: Bearer vg_[\w-]{32}$/);
      assert.equal((await overflow(page, PHONE.width)).culprit, null);
      assert.deepEqual(await labelViolations(page), []);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/mcp-2.png` });
      assert.match(await page.locator('#mcp-out a').getAttribute('href'), /^https:\/\/.*#connect-an-assistant-mcp$/);
      const list = () => page.request.post(url, { headers: { authorization: header.slice('Authorization: '.length) }, data: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
      assert.ok(!(await (await list()).json()).result.tools.some((t) => t.name === 'log_play'));
      await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); document.addEventListener('copy', () => { window.copied = String(getSelection()); }); });
      const copied = async (button, text) => {
        await page.locator(button).click();
        await waitUntil(async () => (await page.evaluate(() => window.copied || '')).trim() === text, { message: button });
      };
      await copied('#mcp-copy-code', `claude mcp add --transport http --scope user vestigo ${url} --header "${header}"`);
      await toast(page, 'Copied');
      await copied('#mcp-copy-url', url);
      await copied('#mcp-copy-header', header);
      await page.locator('.modal [data-close]').last().click();
      const row = page.locator('#tokens .item', { hasText: 'My editor' });
      await row.filter({ hasText: /MCP, read only/ }).waitFor();
      await row.locator('[data-revoke]').click();
      await page.locator('.modal .btn.danger').click();
      await waitUntil(async () => (await list()).status() === 401, { message: 'the key is gone' });
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });
});
