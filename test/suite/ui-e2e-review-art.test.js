// Year and month in review: the top game's card takes its light from that game's art, and stays readable.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-review-art.test.js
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
  // A new year's leader can be a game without cover art. Give each case its
  // own year and serve real artwork locally, independent of the current date.
  for (const [year, title, art] of [[2024, 'Lantern Lake', true], [2025, 'January Ridge', false]]) {
    const { id } = await S.ok('/games', { method: 'POST', body: { title, ...(art ? { cover_url: S.origin + '/icon-192.png' } : {}) } });
    await S.ok('/sessions', { method: 'POST', body: { game_id: id, minutes: 90, ended_at: new Date(year, 0, 2, 14).getTime() } });
  }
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
    const h = await open('/wrapped/2024', { theme });
    try {
      const card = h.page.locator('.wcard.g2');
      await card.waitFor();
      assert.equal(await card.locator('.art-glow').getAttribute('aria-hidden'), 'true');
      assert.equal(await card.locator('.wr-gotm').innerText(), 'Lantern Lake');
      assert.match(await card.locator('.art-glow').evaluate(g => getComputedStyle(g).backgroundImage), /icon-192\.png/);
      const glow = await card.evaluate((c) => { const g = c.querySelector('.art-glow').getBoundingClientRect(); const b = c.getBoundingClientRect(); return { overflow: getComputedStyle(c).overflow, covers: g.width >= b.width - 2 }; });
      assert.ok(glow.covers && /hidden|clip/.test(glow.overflow), JSON.stringify(glow));
    } finally { await h.close(); }
  });

  for (const theme of ['dark', 'light']) test(`${theme}: a leader without a cover still has a readable card`, async () => {
    const h = await open('/wrapped/2025', { theme });
    try {
      const card = h.page.locator('.wcard.g2');
      await card.waitFor();
      assert.equal(await card.locator('.wr-gotm').innerText(), 'January Ridge');
      assert.equal(await card.locator('.art-glow, .cover img').count(), 0);
      assert.ok(await card.locator('.cover .ph').isVisible());
      assert.match(await card.evaluate(c => getComputedStyle(c).backgroundImage), /gradient/);
    } finally { await h.close(); }
  });
});
