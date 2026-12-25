// Bars and heatmaps show what is empty too: in the iPhone app's look their track had the card's own color.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-chart-tracks.test.js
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

describe('what a bar and a chart are drawn on', UI, () => {
  for (const theme of ['dark', 'light']) for (const app of [true, false]) test(`${theme}, ${app ? 'iPhone app' : 'browser'}: the track is not the card's color`, async () => {
    const h = await open('/milestones', { app, theme });
    try {
      const seen = (sel) => h.page.locator(sel).first().evaluate((e) => {
        let c = e.parentElement; while (c && /rgba\(0, 0, 0, 0\)|transparent/.test(getComputedStyle(c).backgroundColor)) c = c.parentElement;
        const s = getComputedStyle(e);
        return [e.tagName === 'rect' ? s.fill : s.backgroundColor, getComputedStyle(c).backgroundColor];
      });
      const bar = await seen('.ms-bar');
      assert.notEqual(bar[0], bar[1], 'a milestone bar');
      await h.page.goto(`${S.origin}/game/${gameId}`); await waitView(h.page); await h.settle();
      const empty = '#g-activity rect[style*="--track"], #g-activity rect[fill*="--track"]';
      await h.page.locator('#g-activity').scrollIntoViewIfNeeded();
      await h.page.locator(empty).first().waitFor({ state: 'attached', timeout: 8000 });
      const day = await seen(empty);
      assert.notEqual(day[0], day[1], 'a day without play');
    } finally { await h.close(); }
  });
});
