// The first screen on a phone: Getting started is one list, each row big enough for a finger.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-first-list.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, PHONE } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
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

describe('Getting started', UI, () => {
  for (const app of [true, false]) test(`${app ? 'in the iPhone app' : 'in a phone browser'}: four rows, one list, the same left edge`, async () => {
    const h = await open('/', { app });
    try {
      const rows = await h.page.locator('.first-actions .btn').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height, words: e.querySelector('strong').getBoundingClientRect().left, bg: getComputedStyle(e).backgroundColor }; }));
      assert.equal(rows.length, 4);
      rows.forEach((r, i) => {
        assert.ok(r.h >= 44, 'tall enough');
        assert.equal(r.bg, 'rgba(0, 0, 0, 0)');
        assert.equal(Math.round(r.words), Math.round(rows[0].words));
        if (i) assert.ok(Math.abs(r.top - rows[i - 1].bottom) < 1, 'no gap between rows');
      });
    } finally { await h.close(); }
  });
  test('the password note in Settings keeps clear of the row under it', async () => {
    const h = await open('/settings');
    try {
      const gap = await h.page.evaluate(() => { const a = document.querySelector('.set-alert').getBoundingClientRect(); const b = document.querySelector('.set-row').getBoundingClientRect(); return b.top - a.bottom; });
      assert.ok(gap >= 10, `${gap} px`);
    } finally { await h.close(); }
  });
});
