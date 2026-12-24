// Settings: a section of Today has its name on a line of its own, and a card does not begin with a line.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-today-rows.test.js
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

describe('Settings rows', { skip: skipReason || false }, () => {
  test('what a section is stands under its name; "half width" only where it means something', async () => {
    for (const [width, half] of [[390, false], [1280, true]]) {
      const { page, close } = await visit('/settings#home', { width });
      try {
        const rows = await page.locator('#set-layout .layout-row .grow').evaluateAll((l) => l.filter((e) => e.querySelector('.d')?.innerText).map((e) => {
          const name = document.createRange(); name.selectNodeContents(e.firstChild);
          return { under: e.querySelector('.d').getBoundingClientRect().top >= name.getBoundingClientRect().bottom - 2, text: e.querySelector('.d').innerText };
        }));
        assert.ok(rows.length > 5);
        assert.ok(rows.every((r) => r.under && !/^\s*\u00b7/.test(r.text)), JSON.stringify(rows));
        assert.equal(rows.some((r) => /half width/.test(r.text)), half);
      } finally { await close(); }
    }
  });

  test('the first setting of a card has no line over it', async () => {
    const { page, close } = await visit('/settings#library');
    try {
      const w = await page.locator('#library .setting').evaluateAll((l) => l.map((e) => getComputedStyle(e).borderTopWidth));
      assert.equal(w[0], '0px');
      assert.ok(w.length > 1 && w.slice(1).every((x) => x === '1px'));
    } finally { await close(); }
  });
});
