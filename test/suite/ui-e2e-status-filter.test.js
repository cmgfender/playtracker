// The Library's status filter: its two links still answer once a status is ticked (each tick draws the menu anew).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, startApp, openPage, waitView, DESKTOP, PHONE } from './helpers/ui-e2e-harness.js';

describe('the status filter', () => {
  let S; let browser;
  before(async () => {
    S = await startApp();
    seedDemo(S.app.db);
    browser = await chromium.launch();
  });
  after(async () => { await browser?.close(); S?.close(); });

  for (const [name, viewport] of [['on a computer', DESKTOP], ['on a phone', PHONE]]) {
    test(`its links after a status is ticked, ${name}`, async () => {
      const h = await openPage(browser, S.origin, { viewport });
      const { page } = h;
      const tick = async () => {
        await page.goto(`${S.origin}/library`); await waitView(page); await h.settle();
        await page.locator('[data-menu=status]').click();
        await page.locator('input[name=status][value=playing]').click();
        await page.waitForURL(/status=playing/);
      };
      try {
        await tick();
        await page.locator('[data-status-guide]').click();
        await page.getByRole('heading', { name: 'What the statuses mean' }).waitFor();
        await tick();
        await page.locator('[data-status-suggest]').click();
        await page.waitForFunction(() => location.pathname !== '/library' || /Suggested status|No status suggestions/i.test(document.body.innerText));
        assert.equal(await page.locator('input[name=status]').count(), 0, 'the filter has closed');
        assert.deepEqual(h.rec.pageErrors, []);
      } finally { await h.close(); }
    });
  }
});
