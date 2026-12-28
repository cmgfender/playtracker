// The forms with dates and months, on the smallest phone and with iOS's big text: every box shows the whole
// of what it holds. ("12/28/2" and "Septembe" were read as mistakes.)
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil } from './helpers/ui-e2e-harness.js';

describe('Vestigo web UI, forms on small phones and with big text', { skip: skipReason || false }, () => {
  let browser; let guard; let S;
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    await S.ok('/games', { method: 'POST', body: { title: 'Hades' } });
  });
  after(async () => { S?.close(); await browser?.close(); guard?.restore(); });

  // the room a box has for its words, against what a copy of the box as wide as it likes takes
  const cut = (page, sel) => page.locator(sel).evaluateAll((boxes) => boxes.filter((el) => el.checkVisibility()).map((el) => {
    const free = el.cloneNode(true);
    if (el.matches('select')) { free.replaceChildren(el.selectedOptions[0].cloneNode(true)); }
    free.value = el.value;
    free.style.cssText = 'position:absolute;visibility:hidden;width:auto;min-width:0;max-width:none;flex:none';
    el.parentElement.append(free);
    const wants = free.getBoundingClientRect().width;
    free.remove();
    return { name: el.dataset.f || el.name, has: Math.round(el.getBoundingClientRect().width), wants: Math.floor(wants) };
  }).filter((x) => x.has < x.wants));

  for (const [name, size, big] of [['320 px wide', { width: 320, height: 640 }, false], ['with big text', { width: 390, height: 844 }, true]]) {
    test(`${name}: dates, months and choices in one piece`, async () => {
      const h = await openPage(browser, S.origin, { viewport: size, hasTouch: true, isMobile: true });
      const { page } = h;
      page.setDefaultTimeout(8000);
      try {
        const to = async (path) => {
          await page.goto(S.origin + path);
          await waitView(page);
          if (big) await page.evaluate(() => { document.documentElement.style.fontSize = '27px'; document.documentElement.classList.add('big-type'); });
        };
        await to('/game/1');
        await page.locator('#view').getByRole('button', { name: 'Add play', exact: true }).first().click();
        for (const [words, dates] of [['30 minutes', 1], ['100 hours in 1999 on N64', 2]]) {
          await page.locator('.modal textarea').fill(words);
          await waitUntil(async () => (await page.locator('.say-grid input[type="date"]:visible').count()) === dates, { message: `the dates of "${words}"` });
          assert.deepEqual(await cut(page, '.say-grid input[type="date"]'), [], words);
        }
        await page.keyboard.press('Escape');
        await to('/legends');
        await page.getByRole('button', { name: 'Add an era' }).first().click();
        assert.deepEqual(await cut(page, '#era-f select'), [], 'an era’s months');
        await to('/library');
        await page.locator('#lib-add').evaluate((b) => b.click()); // (a phone's browser has it behind Add play)
        await page.locator('.ag-hist .seg').first().waitFor();
        const seg = await page.locator('.ag-hist .seg').first().evaluate((el) => ({ has: el.clientWidth, wants: el.scrollWidth }));
        if (!big) assert.ok(seg.wants <= seg.has, `"Not sure" is in view: ${JSON.stringify(seg)}`);
      } finally { await h.close(); }
    });
  }
});
