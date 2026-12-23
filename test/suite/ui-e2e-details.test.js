// Small things a phone shows wrong: a cover missing from a sheet, a keyboard's letter in search, a line along a card's far edge, the same record twice.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-details.test.js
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
  gameId = S.app.db.prepare("SELECT id FROM games WHERE title = 'ELDEN RING'").get().id;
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
let gameId;

describe('details', UI, () => {
  test('Add play with exact times shows the game\'s cover', async () => {
    const h = await open(`/game/${gameId}`);
    try {
      await h.page.evaluate(async (id) => { const m = await import('/pages/shared.js'); m.logSessionModal({ id, title: 'ELDEN RING' }); }, gameId);
      const w = await h.page.locator('.modal #log-form .cover').evaluate((e) => e.getBoundingClientRect().width);
      assert.ok(w >= 30, `${w} px wide`);
    } finally { await h.close(); }
  });
  test('search on a phone has no keyboard letters', async () => {
    const h = await open('/');
    try {
      await h.page.locator('[data-action="palette"]:visible').first().click();
      await h.page.locator('[role="combobox"]').fill('add');
      await h.page.locator('.pal-opt').first().waitFor();
      assert.equal(await h.page.locator('.pal-opt kbd:visible').count(), 0);
    } finally { await h.close(); }
  });
  test('a card\'s gradient does not come round again at its far edge', async () => {
    const h = await open('/');
    try {
      const bad = await h.page.evaluate(() => [...document.querySelectorAll('#view .card, #view .hero, #view .kpi')].filter((e) => { const s = getComputedStyle(e); return s.backgroundImage.includes('gradient') && parseFloat(s.borderTopWidth) > 0 && s.backgroundOrigin !== 'border-box'; }).map((e) => e.className));
      assert.deepEqual(bad, []);
    } finally { await h.close(); }
  });
  test('Highlights in Insights leaves out what the record cards above it say', async () => {
    const h = await open('/insights');
    try {
      await h.page.locator('#ins-h-records').scrollIntoViewIfNeeded();
      const card = h.page.locator('.card', { has: h.page.locator('h3', { hasText: /^Highlights$/ }) });
      await card.waitFor();
      const text = await card.innerText();
      assert.doesNotMatch(text, /your longest session|your biggest day|your best week|your longest streak|trail starts/);
      assert.match(await h.page.locator('.recs').innerText(), /longest session/i);
    } finally { await h.close(); }
  });
});
