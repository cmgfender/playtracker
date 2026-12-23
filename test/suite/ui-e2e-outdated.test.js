// A new search or filter with a slow server: what is still on screen from before fades until the answer is drawn.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-outdated.test.js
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

/** `path` open, then every answer held until `release()`. */
async function open(path) {
  const h = await openPage(browser, S.origin, { viewport: PHONE });
  await h.page.goto(`${S.origin}${path}`); await waitView(h.page); await h.settle();
  let release; const held = new Promise((r) => { release = r; });
  await h.page.route('**/api/v1/**', async (r) => { await held; await r.continue().catch(() => {}); });
  return { ...h, release };
}
const opacity = (page, sel) => page.locator(sel).evaluate((e) => Number(getComputedStyle(e).opacity));

describe('results from before the last question', UI, () => {
  for (const [path, name, ask, parts] of [
    ['/library', 'a search in Library', (p) => p.locator('#lib-q').fill('zel'), ['#lib-items', '#lib-count']],
    ['/sessions', 'a search in Sessions', (p) => p.locator('#s-q').fill('zel'), ['#s-list', '#s-count']],
    ['/stats', 'another range on Activity', (p) => p.locator('#st-range [data-r="90d"]').click(), ['#st-body']],
  ]) test(`${name} fades them, and draws the answer in full`, async () => {
    const h = await open(path);
    try {
      await ask(h.page);
      for (const s of parts) {
        await h.page.locator(`${s}.outdated[aria-busy="true"]`).waitFor({ timeout: 3000 });
        await h.page.waitForFunction((q) => Number(getComputedStyle(document.querySelector(q)).opacity) < .4, s, { timeout: 3000 });
      }
      h.release();
      for (const s of parts) {
        await h.page.locator(`${s}:not(.outdated):not([aria-busy])`).waitFor({ timeout: 5000 });
        assert.equal(await opacity(h.page, s), 1);
      }
    } finally { h.release(); await h.close(); }
  });

  test('the main search says it is looking, and never leaves a blank page', async () => {
    const h = await open('/');
    try {
      await h.page.keyboard.press('Control+K');
      await h.page.locator('#pal-list .pal-wait').waitFor();
      await h.page.locator('#pal-q').fill('zel');
      await h.page.waitForFunction(() => Number(getComputedStyle(document.querySelector('#pal-list .pal-wait')).opacity) === 1, null, { timeout: 3000 });
      h.release();
      await h.page.locator('#pal-list [role=option]').first().waitFor();
      assert.equal(await h.page.locator('#pal-list .pal-wait').count(), 0);
    } finally { h.release(); await h.close(); }
  });
});
