// Loading screens: the page's own name and tabs at once, then shapes where its parts will be.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-loading.test.js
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

describe('while a page loads', UI, () => {
  for (const [path, name] of [['/library', 'Library'], ['/stats', 'Activity'], ['/milestones', 'Trophy case'], ['/insights', 'Insights'], ['/settings', 'Settings']]) test(`${path} says ${name}, hides its shapes from a screen reader and moves nothing for someone who asked for that`, async () => {
    const h = await open('/');
    try {
      await h.page.emulateMedia({ reducedMotion: 'reduce' });
      let release; const held = new Promise((r) => { release = r; });
      await h.page.route('**/api/v1/**', async (r) => { if (/settings|auth|accounts|status/.test(r.request().url())) return r.continue().catch(() => {}); await held; return r.continue().catch(() => {}); });
      await h.page.goto(`${S.origin}${path}`, { waitUntil: 'domcontentloaded' });
      const sk = h.page.locator('#view .sk');
      if (await sk.waitFor({ timeout: 4000 }).then(() => true, () => false)) {
        assert.equal(await sk.locator('.sk-title').innerText(), name);
        assert.equal(await sk.getAttribute('aria-hidden'), 'true');
        assert.equal(await sk.locator('.skel').first().evaluate((e) => getComputedStyle(e).animationName), 'none');
        assert.ok(await h.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
      } else assert.equal(path, '/settings', 'only Settings can be ready before its shapes are');
      release(); await waitView(h.page);
      assert.equal(await h.page.locator('#view .sk').count(), 0);
    } finally { await h.close(); }
  });
});
