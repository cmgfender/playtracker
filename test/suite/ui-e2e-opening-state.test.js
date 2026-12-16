import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, openPage, skipReason, startApp, waitView } from './helpers/ui-e2e-harness.js';

let browser;
let guard;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  guard?.restore();
});

for (const scenario of [
  { name: 'on this iPhone', runtime: 'ios', hold: 'auth/status', motion: 'reduce', theme: 'light' },
  { name: 'server preferences', hold: 'settings', motion: 'no-preference', theme: 'dark' },
  { name: 'locked server', password: 'local-test-only', hold: 'auth/status', motion: 'reduce', theme: 'dark' },
  { name: 'unreachable server and retry', offline: true, hold: 'auth/status', motion: 'no-preference', theme: 'light' },
]) {
  test('Opening screen while waiting for ' + scenario.name, { skip: skipReason || false, timeout: 30000 }, async () => {
    const app = await startApp({ runtime: scenario.runtime, password: scenario.password });
    let h;
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    try {
      h = await openPage(browser, app.origin, {
        viewport: { width: 390, height: 678 }, colorScheme: scenario.theme, reducedMotion: scenario.motion,
      });
      const { page } = h;
      if (scenario.runtime === 'ios') {
        await page.addInitScript(() => { window.vestigoApp = { mode: 'device', haptic() {}, nav() {}, openSettings() {} }; });
      }
      // Hold a real request until the first frame is inspected, regardless of machine speed.
      const url = app.origin + '/api/v1/' + scenario.hold;
      await page.route(url, async (route) => {
        await pending;
        if (scenario.offline) return route.fulfill({ status: 503, json: { error: 'offline' } });
        return route.continue();
      }, { times: 1 });
      await Promise.all([page.waitForRequest(url), page.goto(app.origin + '/', { waitUntil: 'domcontentloaded' })]);
      const opening = page.getByRole('status', { name: 'Opening Vestigo…', exact: true });
      await opening.waitFor({ state: 'visible', timeout: 5000 });
      const frame = await opening.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return {
          onScreen: rect.top >= 0 && rect.bottom <= innerHeight + 1 && rect.width <= innerWidth + 1,
          feedback: getComputedStyle(el, '::after').content,
          animation: getComputedStyle(el, '::before').animationName,
          bodyText: document.body.innerText.trim(),
        };
      });
      assert.ok(frame.onScreen);
      assert.match(frame.feedback, /Opening Vestigo/);
      assert.equal(frame.animation, scenario.motion === 'reduce' ? 'none' : 'spin');
      assert.equal(frame.bodyText, '', 'a stuck shell must still trigger the native blank-page check');
      assert.equal(await page.locator('#app button, #view, #login-form').count(), 0);
      release();
      if (scenario.offline) {
        const retry = page.locator('#retry-sign-in');
        await retry.waitFor({ state: 'visible' });
        assert.equal(await opening.count(), 0);
        assert.equal(await page.locator('#view').count(), 0);
        await retry.click();
      }
      if (scenario.password) {
        await page.locator('#login-form').waitFor({ state: 'visible' });
        assert.equal(await page.locator('#view').count(), 0);
      } else {
        await waitView(page);
      }
      assert.equal(await page.locator('.app-opening').count(), 0);
      assert.deepEqual(h.rec.pageErrors, []);
      assert.deepEqual(guard.external, []);
    } finally {
      release();
      await h?.close();
      app.close();
    }
  });
}
