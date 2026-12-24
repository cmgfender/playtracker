// Activity: a platform's name beside the ring is never under its hours or its share.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-platform-names.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView } from './helpers/ui-e2e-harness.js';

let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

/** A page at `width`; `app`: as the iPhone app shows it. */
async function visit(path, { width = 390, app = false } = {}) {
  const phone = width <= 600;
  const h = await openPage(browser, S.origin, { viewport: { width, height: 844 }, hasTouch: phone, isMobile: phone });
  if (app) await h.page.addInitScript(() => { window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.1', openSettings() {}, share() {}, haptic() {}, nav() {} }); });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}

describe('Activity: platforms', { skip: skipReason || false }, () => {
  for (const width of [375, 390, 820, 1024, 1180, 1440]) test(`names and figures keep apart at ${width} px`, async () => {
    const { page, close } = await visit('/stats?range=365d', { width });
    try {
      await page.locator('.st-plat').first().waitFor();
      const bad = await page.locator('.st-plat').evaluateAll((rows) => rows.flatMap((row) => {
        const text = document.createRange(); text.selectNodeContents(row.querySelector('.grow'));
        const end = text.getBoundingClientRect().right;
        return [...row.querySelectorAll('.grow ~ *')].filter((x) => x.getClientRects().length && x.getBoundingClientRect().left < end).map((x) => `${row.innerText} (${x.textContent})`);
      }));
      assert.deepEqual(bad, []);
    } finally { await close(); }
  });
});
