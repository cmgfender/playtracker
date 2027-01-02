// Achievements: a line ends after a dot, never inside a date and never in front of the dot.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-achievement-lines.test.js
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

describe('Achievements: when and how many points', { skip: skipReason || false }, () => {
  for (const width of [375, 390, 820, 1440]) test(`dates stay whole at ${width} px`, async () => {
    const { page, close } = await visit('/achievements', { width });
    try {
      await page.evaluate(() => document.querySelectorAll('[data-ao-more]').forEach((b) => b.click())); // every row, not the first five
      const rows = await page.locator('.ach-sub > span:last-child').evaluateAll((l) => l.map((e) => {
        const node = e.firstChild; const text = node.data; const out = []; let y = null; let line = '';
        for (let i = 0; i < text.length; i++) {
          const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 1);
          const t = Math.round(r.getBoundingClientRect().top);
          if (y !== null && Math.abs(t - y) > 4 && text[i].trim()) { out.push(line); line = ''; }
          if (text[i].trim()) y = t;
          line += text[i];
        }
        return [...out, line].map((s) => s.trim());
      }));
      assert.ok(rows.length > 10);
      // each line after the first begins with a whole part: a date, points or a grade
      assert.deepEqual(rows.flatMap((r) => r.slice(1)).filter((s) => !/^([A-Z][a-z]{2}\s\d{1,2},\s\d{4}|\d+G|[A-Z][a-z]+)( |$|\u00a0)/.test(s)), []);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    } finally { await close(); }
  });
});
