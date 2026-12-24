// Series on a phone: a card with no cover is only as tall as its words.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-series-cards.test.js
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

describe('Series cards on a phone', { skip: skipReason || false }, () => {
  test('no empty top without a cover, the same height with one', async () => {
    const { page, close } = await visit('/franchises');
    try {
      const c = await page.locator('.sl-card').evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(); return { plain: e.classList.contains('plain'), h: r.height, top: e.querySelector('.ttl').getBoundingClientRect().top - r.top }; }));
      assert.ok(c.some((x) => x.plain) && c.some((x) => !x.plain));
      assert.ok(c.filter((x) => x.plain).every((x) => x.top <= 16), 'the name is at the top');
      assert.ok(c.filter((x) => !x.plain).every((x) => x.h >= 176));
    } finally { await close(); }
  });
});
