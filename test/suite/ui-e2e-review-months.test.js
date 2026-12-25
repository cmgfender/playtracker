// Year in review on a phone: the months stand in columns, and the title is as large as other pages'.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-review-months.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView } from './helpers/ui-e2e-harness.js';

let browser; let guard; let S;
const YEAR = new Date(Date.now() - 60 * 864e5).getFullYear(); // (a year with play in it, also in January)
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

describe('Year in review on a phone', { skip: skipReason || false }, () => {
  test('the months line up, six to a line, each easy to press', async () => {
    const { page, close } = await visit(`/wrapped/${YEAR}`, { app: true });
    try {
      const at = await page.locator('.wr-mlinks .btn').evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), h: r.height }; }));
      assert.ok(at.length > 0);
      const lines = Map.groupBy(at, (a) => a.y);
      const first = [...lines.values()][0].map((a) => a.x);
      for (const l of lines.values()) { assert.ok(l.length <= 6); assert.deepEqual(l.map((a) => a.x), first.slice(0, l.length)); }
      assert.ok(at.every((a) => a.h >= 44), 'a finger high');
    } finally { await close(); }
  });

  test('its title has the size of the other pages\' in the app', async () => {
    const size = async (path) => {
      const { page, close } = await visit(path, { app: true });
      try { return await page.locator('#view h1').evaluate((e) => getComputedStyle(e).fontSize); } finally { await close(); }
    };
    assert.equal(await size(`/wrapped/${YEAR}`), await size('/you'));
  });
});
