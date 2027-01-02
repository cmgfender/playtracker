// Year and month in review: the top game's card takes its light from that game's art, and stays readable.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-review-art.test.js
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

/** A page as the iPhone app shows it (app), or as a browser does. */
async function open(path, { app = true, theme = 'dark', viewport = PHONE } = {}) {
  const h = await openPage(browser, S.origin, { viewport, colorScheme: theme });
  if (app) await h.page.addInitScript(() => { window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.1', openSettings() {}, share() {}, haptic() {}, nav() {} }); });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}

describe('the top game in the reviews', UI, () => {
  for (const theme of ['dark', 'light']) test(`${theme}: the card is lit by its art and its words stand out`, async () => {
    const year = new Date(Date.now() - 60 * 864e5).getFullYear(); // (in early January the top game of the new year can be one without art)
    const h = await open(`/wrapped/${year}`, { theme });
    try {
      const card = h.page.locator('.wcard.g2');
      await card.waitFor();
      assert.equal(await card.locator('.art-glow').getAttribute('aria-hidden'), 'true');
      assert.ok((await card.locator('.wr-gotm').innerText()).length > 1, 'the game is named');
      const glow = await card.evaluate((c) => { const g = c.querySelector('.art-glow').getBoundingClientRect(); const b = c.getBoundingClientRect(); return { overflow: getComputedStyle(c).overflow, covers: g.width >= b.width - 2 }; });
      assert.ok(glow.covers && /hidden|clip/.test(glow.overflow), JSON.stringify(glow));
    } finally { await h.close(); }
  });
});
