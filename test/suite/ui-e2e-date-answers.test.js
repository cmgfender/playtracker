// Date old games on a phone: the three answers to a guess share a line and stay easy to press.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-date-answers.test.js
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

describe('Date old games on a phone', { skip: skipReason || false }, () => {
  for (const width of [375, 390, 430]) test(`the answers are on one line inside the card at ${width} px`, async () => {
    const { page, close } = await visit('/librarian/dates', { width });
    try {
      const row = page.locator('.hist-row', { has: page.locator('[data-confirm]') }).first();
      const r = await row.evaluate((e) => {
        const box = e.closest('.card').getBoundingClientRect();
        return { left: box.left, right: box.right, b: [...e.querySelectorAll('.hist-q > .btn')].map((x) => { const q = x.getBoundingClientRect(); return { l: q.left, r: q.right, t: Math.round(q.top), h: q.height }; }) };
      });
      assert.equal(r.b.length, 3);
      assert.equal(new Set(r.b.map((x) => x.t)).size, 1, 'one line');
      r.b.forEach((x, i) => { assert.ok(x.h >= 44 && x.r - x.l >= 44, 'a finger wide and high'); assert.ok(!i || x.l >= r.b[i - 1].r, 'none over another'); });
      assert.ok(r.b[0].l >= r.left && r.b[2].r <= r.right, 'inside the card');
    } finally { await close(); }
  });

  test('More choices still opens under them', async () => {
    const { page, close } = await visit('/librarian/dates');
    try {
      const row = page.locator('.hist-row').first();
      assert.equal(await row.locator('[name=y]').count(),0, 'closed rows do not create decades of options');
      await row.locator('[data-more]').click();
      assert.ok(await row.locator('.hist-more').isVisible());
      assert.equal(await row.locator('[data-more]').getAttribute('aria-expanded'), 'true');
      const year = row.locator('[name=y]');
      const period = row.locator('[name=p]');
      const early = await year.locator('option').last().getAttribute('value');
      await year.selectOption(early);
      await period.selectOption('gift-1');
      assert.match(await row.locator('[data-preview]').innerText(),/total stays the same|after that Christmas|before tracking began/);
      await row.locator('[data-more]').click();
      await row.locator('[data-more]').click();
      assert.equal(await period.inputValue(),'gift-1');
      assert.equal(await year.inputValue(),early);
      assert.equal(await row.locator('[name=span]').isVisible(),false);
    } finally { await close(); }
  });
});
