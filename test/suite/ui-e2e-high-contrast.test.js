import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, DESKTOP, openPage, skipReason, startApp, waitView } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false, timeout: 60000 };

describe('Windows high contrast, and paper', UI, () => {
  let S; let browser;
  before(async () => {
    S = await startApp();
    browser = await chromium.launch();
    const g = await S.ok('/games', { method: 'POST', body: { title: 'Amber Harbor' } });
    for (let n = 1; n < 40; n++) await S.ok('/sessions', { method: 'POST', body: { game_id: g.id, minutes: 40, ended_at: new Date(Date.now() - n * 3 * 86_400_000).toISOString() } });
  });
  after(async () => { await browser?.close(); S?.close(); });

  for (const colorScheme of ['light', 'dark']) {
    test(`the chosen button can be read, and bars keep their color (${colorScheme})`, UI, async () => {
      const h = await openPage(browser, S.origin, { viewport: DESKTOP, reducedMotion: 'reduce', serviceWorkers: 'block', colorScheme });
      await h.page.emulateMedia({ forcedColors: 'active' });
      try {
        await h.page.goto(`${S.origin}/insights`); await waitView(h.page);
        const on = await h.page.locator('.seg button.on').first().evaluate((b) => [getComputedStyle(b).color, getComputedStyle(b).backgroundColor, getComputedStyle(b.parentElement).backgroundColor]);
        assert.notEqual(on[0], on[1], 'its words'); assert.notEqual(on[1], on[2], 'its shape');
        await h.page.goto(`${S.origin}/wrapped/${new Date(Date.now() - 3 * 86_400_000).getFullYear()}`); await waitView(h.page);
        const bar = await h.page.locator('.wr-months i.best').evaluate((i) => [getComputedStyle(i).backgroundColor, getComputedStyle(i).backgroundImage, getComputedStyle(document.body).backgroundColor]);
        assert.ok(bar[1] !== 'none' || bar[0] !== bar[2], 'the best month has a bar');
        await h.page.goto(`${S.origin}/game/1`); await waitView(h.page);
        await S.ok('/games/1', { method: 'PATCH', body: { rating: 6 } }); await h.page.reload(); await waitView(h.page);
        const stars = await h.page.locator('.stars button').evaluateAll((all) => all.map((b) => getComputedStyle(b).color));
        assert.equal(new Set(stars).size, 2, 'three stars of five');
      } finally { await h.close(); }
    });
  }

  test('a chart is not wider than the paper', UI, async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP, reducedMotion: 'reduce', serviceWorkers: 'block' });
    try {
      await h.page.goto(`${S.origin}/insights`); await waitView(h.page);
      await h.page.locator('#view .chart > svg').first().waitFor();
      await h.page.emulateMedia({ media: 'print' });
      const over = await h.page.evaluate(() => [...document.querySelectorAll('#view .chart > svg')].filter((s) => { s.parentElement.style.width = '200px'; return s.getBoundingClientRect().width > 201; }).length);
      assert.equal(over, 0);
    } finally { await h.close(); }
  });
});
