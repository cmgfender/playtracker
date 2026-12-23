// Settings follows the window's width. The browser keeps such a listener, and everything it can reach, until
// it is taken off: each visit used to leave its whole page in memory for as long as the app stayed open.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-settings-memory.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, PHONE } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

const visit = async (page, path) => {
  await page.evaluate((to) => {
    const a = document.createElement('a'); a.href = to; a.setAttribute('data-link', '');
    document.querySelector('#view').append(a); a.click();
  }, path);
  await page.waitForFunction((to) => location.pathname === to, path);
  await waitView(page);
};

describe('Settings, opened again and again', UI, () => {
  test('leaves nothing of the old page behind', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE });
    try {
      const cdp = await h.page.context().newCDPSession(h.page);
      await cdp.send('Performance.enable');
      const held = async () => {
        await h.page.waitForTimeout(400);
        for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
        const { metrics } = await cdp.send('Performance.getMetrics');
        return metrics.find((m) => m.name === 'Nodes').value;
      };
      const tour = async () => { await visit(h.page, '/settings'); await visit(h.page, '/you'); };
      await h.page.goto(`${S.origin}/you`); await waitView(h.page);
      await tour();
      const first = await held();
      for (let i = 0; i < 4; i++) await tour();
      const grown = await held() - first;
      assert.ok(grown < 500, `four more visits left ${grown} nodes in memory`);
    } finally { await h.close(); }
  });

  test('still follows the width on the visit that is open', async () => {
    const h = await openPage(browser, S.origin, { viewport: { width: 1280, height: 900 } });
    try {
      await h.page.goto(`${S.origin}/settings`); await waitView(h.page);
      await visit(h.page, '/you');
      await visit(h.page, '/settings');
      assert.equal(await h.page.locator('.set-pane.on').count(), 1, 'a wide window shows a section beside the list');
      await h.page.setViewportSize({ width: 390, height: 844 });
      await h.page.waitForFunction(() => !document.querySelector('.set-pane.on'), null, { timeout: 5000 });
      await h.page.setViewportSize({ width: 1280, height: 900 });
      await h.page.waitForFunction(() => document.querySelectorAll('.set-pane.on').length === 1, null, { timeout: 5000 });
    } finally { await h.close(); }
  });
});
