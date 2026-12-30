// Settings left before a change is saved, and the clock on the time-of-day chart.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-settings-left.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil } from './helpers/ui-e2e-harness.js';

let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

describe('a page left early, and its clock', { skip: skipReason || false }, () => {
  test('a switch changed just before leaving Settings is saved, and nothing goes red', async () => {
    const h = await openPage(browser, S.origin, { reducedMotion: 'reduce' });
    const { page } = h;
    try {
      let let_ = null; let held = 0;
      await page.route('**/api/v1/settings', async (route) => {
        if (route.request().method() !== 'PUT') return route.continue();
        held += 1;
        await new Promise((go) => { let_ = go; });
        return route.continue();
      });
      for (const [hash, what] of [['appearance', '[data-seg] [data-v]:not(.on)'], ['appearance', '[data-accent][aria-pressed="false"]'], ['show', '[data-show]']]) {
        await page.goto(`${S.origin}/settings#${hash}`);
        await waitView(page);
        const was = held;
        await page.locator(`.set-pane.on ${what}, #${hash} ${what}`).first().evaluate((el) => el.click());
        await waitUntil(() => held > was, { message: `${what} is being saved` });
        await page.locator('.side-nav a[data-nav="/library"]').click();
        await page.waitForSelector('#lib-items');
        const saved = page.waitForResponse((r) => r.url().endsWith('/api/v1/settings') && r.request().method() === 'PUT');
        let_();
        assert.equal((await saved).status(), 200);
        await page.waitForTimeout(200);
        assert.deepEqual(await page.locator('#toasts .toast').allInnerTexts(), [], what);
      }
      assert.deepEqual(h.pageErrors ?? h.errors ?? [], []);
    } finally { await h.close(); }
  });

  test('a library that follows the phone opens in the phone\'s theme of now, also when nothing answers', async () => {
    await S.ok('/settings', { method: 'PUT', body: { theme: 'auto' } });
    for (const [colorScheme, before] of [['dark', 'light'], ['light', 'dark']]) {
      const h = await openPage(browser, S.origin, { colorScheme, reducedMotion: 'reduce' });
      const { page } = h;
      try {
        const themed = () => page.evaluate(() => document.documentElement.dataset.theme);
        await page.goto(`${S.origin}/`);
        await waitView(page);
        assert.equal(await themed(), colorScheme);
        await page.evaluate((t) => localStorage.setItem('pt-theme', t), before); // (as the last visit left it, before the phone changed)
        await page.route('**/api/v1/auth/status', (route) => route.abort());
        await page.reload();
        await page.waitForSelector('#retry-sign-in');
        assert.equal(await themed(), colorScheme);
      } finally { await h.close(); }
    }
  });

  test('the time-of-day chart reads on the clock its axis is on', async () => {
    const h = await openPage(browser, S.origin, { reducedMotion: 'reduce' });
    try {
      await h.page.goto(`${S.origin}/stats`);
      await waitView(h.page);
      const { axis, says } = await h.page.evaluate(() => {
        const at = [...document.querySelectorAll('#view h3')].find((x) => x.textContent === 'Time of day').closest('.card');
        return { axis: [...at.querySelectorAll('svg text')].map((t) => t.textContent).filter((t) => /^\d+[ap]$/.test(t)), says: at.innerHTML.match(/\d+:00[^<"]*?:00[^<":]*/g) };
      });
      assert.deepEqual(axis, ['12a', '6a', '12p', '6p']);
      assert.ok(says?.length, 'the bars say their hours');
      assert.deepEqual(says.filter((t) => !/^\d{1,2}:00\s[AP]M – \d{1,2}:00\s[AP]M$/.test(t.trim())), []);
    } finally { await h.close(); }
  });
});
