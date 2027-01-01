// Accounts › Connect: the big stores first, then the rest by what they are for, and what you run
// yourself folded at the end.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-account-picker.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, PHONE } from './helpers/ui-e2e-harness.js';

describe('Vestigo web UI, choosing an account to connect', { skip: skipReason || false }, () => {
  let S; let browser; let guard;
  before(async () => { guard = installFetchGuard(); browser = await chromium.launch(); S = await startApp(); });
  after(async () => { S?.close(); await browser?.close(); guard?.restore(); });

  for (const [name, options] of [['a computer', {}], ['a phone', { viewport: PHONE }]]) test(`on ${name}: every service is there, in its group`, async () => {
    const h = await openPage(browser, S.origin, options);
    const { page } = h;
    try {
      await page.goto(`${S.origin}/accounts`);
      await waitView(page);
      await page.getByRole('button', { name: /Connect/ }).first().click();
      const list = page.locator('.plat-pick');
      await list.waitFor();
      const shown = await list.locator('[data-p]').evaluateAll((all) => all.map((b) => b.dataset.p));
      assert.deepEqual(shown.slice(0, 4), ['steam', 'xbox', 'psn', 'nintendo']);
      const { platforms } = await S.ok('/platforms').then((x) => (Array.isArray(x) ? { platforms: x } : x));
      assert.deepEqual([...shown].sort(), platforms.filter((p) => !p.push || p.helper).map((p) => p.id).sort());
      const own = list.locator('.plat-own [data-p="romm"]');
      assert.equal(await own.isVisible(), false);
      await list.locator('.plat-own summary').click();
      await own.click();
      await page.getByText('Connect RomM').first().waitFor();
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });
});
