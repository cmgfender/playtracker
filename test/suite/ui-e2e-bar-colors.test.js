// Bars: what is estimated is hatched in the color of the bar it belongs to, and progress bars share one color.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-bar-colors.test.js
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

describe('Bars: one color', { skip: skipReason || false }, () => {
  test('a series\' years: the hatched part is in the series\' color', async () => {
    const { page, close } = await visit('/legend/series/elden-ring');
    try {
      const c = await page.locator('.card', { has: page.locator('h2', { hasText: 'Year by year' }) }).evaluate((card) => {
        const of = (v) => { const e = document.createElement('i'); e.style.color = v; card.append(e); const c = getComputedStyle(e).color; e.remove(); return c; };
        return { hatch: of('var(--accent-mark)'), bar: of('var(--sp-mark)'), page: getComputedStyle(document.documentElement).getPropertyValue('--accent') };
      });
      assert.equal(c.hatch, c.bar);
    } finally { await close(); }
  });

  test('Coming up on You has the accent, like every other progress bar', async () => {
    const { page, close } = await visit('/you');
    try {
      const [bar, accent] = await page.locator('.near .ms-bar i').first().evaluate((e) => {
        const p = document.createElement('i'); p.style.background = 'var(--accent-mark)'; e.parentElement.append(p);
        return [getComputedStyle(e).backgroundColor, getComputedStyle(p).backgroundColor];
      });
      assert.equal(bar, accent);
    } finally { await close(); }
  });
});
