// Words and figures that belong together stay on one line: API methods, the hours of a legend, its years.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-whole-lines.test.js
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

describe('Lines that stay whole', { skip: skipReason || false }, () => {
  const lines = (e) => { const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size; };

  for (const width of [390, 1440]) test(`API: every method is one word at ${width} px`, async () => {
    const { page, close } = await visit('/api', { width });
    try {
      const n = await page.locator('.method').evaluateAll((l, f) => l.map((e) => [e.textContent, (0, eval)(f)(e)]), String(lines));
      assert.ok(n.some(([t]) => t === 'DELETE'));
      assert.deepEqual(n.filter(([, k]) => k > 1), []);
    } finally { await close(); }
  });

  for (const width of [390, 820, 1440]) test(`Legends: the hours stand beside the name, the years stay together at ${width} px`, async () => {
    const { page, close } = await visit('/legends', { width });
    try {
      const cards = await page.locator('.lg-card').evaluateAll((l, f) => l.map((c) => {
        const t = c.querySelector('.ttl').getBoundingClientRect(); const b = c.querySelector('.row b').getBoundingClientRect(); const y = c.querySelector('.sub .nowrap');
        return { name: c.querySelector('.ttl').textContent, beside: b.top < t.bottom && b.left >= t.right - 1, years: y ? (0, eval)(f)(y) : 1 };
      }), String(lines));
      assert.ok(cards.length > 5);
      assert.deepEqual(cards.filter((c) => !c.beside || c.years > 1), []);
    } finally { await close(); }
  });
});
