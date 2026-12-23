// The game page's top card on a phone: the hours and the split bar run the card's whole width, under the cover and the name.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-game-card.test.js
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

describe('the top card on a phone', UI, () => {
  test('the hours start at the cover and the bar is as wide as the card', async () => {
    const h = await open(`/game/${gameId}`);
    try {
      const b = await h.page.evaluate(() => {
        const r = (s) => { const x = document.querySelector(s).getBoundingClientRect(); return { l: x.left, r: x.right, t: x.top, b: x.bottom, w: x.width }; };
        return { cover: r('.hero .cover'), name: r('.hero h1'), big: r('.hero .big'), figs: r('.hero .hero-figs'), hero: r('.hero') };
      });
      assert.ok(Math.abs(b.big.l - b.cover.l) < 2, 'the hours line up with the cover');
      assert.ok(b.name.l > b.cover.r && b.name.t < b.cover.b, 'the name sits beside the cover');
      assert.ok(b.figs.w > b.hero.w * 0.8, `figures ${b.figs.w} of ${b.hero.w}`);
      assert.ok(b.big.t >= b.cover.b - 1, 'the hours are under the cover');
    } finally { await h.close(); }
  });
  for (const width of [320, 393]) test(`nothing sticks out at ${width} px`, async () => {
    const h = await open(`/game/${gameId}`, { viewport: { ...PHONE, width } });
    try { assert.deepEqual(await h.page.evaluate(() => [...document.querySelectorAll('.hero *')].filter((e) => !e.matches('.bg') && e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.className)), []); } finally { await h.close(); }
  });
  test('at the largest text size the words keep the card\'s margin', async () => {
    const h = await open(`/game/${gameId}`);
    try {
      await h.page.addStyleTag({ content: 'html.in-app { font-size: 53px !important; }' });
      await h.page.evaluate(() => dispatchEvent(new Event('resize')));
      await h.page.waitForFunction(() => document.documentElement.classList.contains('big-type'));
      await h.settle();
      const b = await h.page.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { cover: r('.hero .cover').left, name: r('.hero h1').left, right: r('.hero-id').right, card: r('.hero').right }; });
      assert.ok(Math.abs(b.name - b.cover) < 2 && b.right <= b.card, JSON.stringify(b));
    } finally { await h.close(); }
  });
});
