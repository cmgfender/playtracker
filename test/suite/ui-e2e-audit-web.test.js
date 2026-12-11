// Vestigo web UI: the release audit's web findings (WEB-1 … WEB-20), each pinned as the audit
// reproduced it, on the demo library. Real mouse clicks and real typing, not .check() or .fill(),
// where the finding was about what a person's mouse or keyboard does.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-audit-web.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  chromium, installFetchGuard, startApp, openPage, waitView, waitUntil, toast, invariantViolations, DESKTOP, PHONE, skipReason,
} from './helpers/ui-e2e-harness.js';
import { seedDemo } from '../../src/demo.js';

const UI = { skip: skipReason || false };
const NOW = Date.now();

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

const clean = (h, allow = []) => {
  assert.deepEqual(h.rec.pageErrors, [], 'no uncaught page errors');
  assert.deepEqual(h.unexpectedConsole(allow), [], 'no unexpected console errors');
  assert.deepEqual(h.rec.dialogs, [], 'no unexpected browser dialogs');
};
async function visit(S, path, opts = {}) {
  const h = await openPage(browser, S.origin, opts);
  if (opts.init) await h.ctx.addInitScript(opts.init);
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
const gameId = async (S, title) => (await S.ok(`/games?q=${encodeURIComponent(title)}&limit=5&hidden=all`)).items.find((g) => g.title === title).id;
const minutesOf = async (S, title) => (await S.ok(`/games/${await gameId(S, title)}`)).minutes;
/** Add play from Today's button, the sheet's sentence box focused. */
async function openAddPlay(page) {
  await page.locator('#dash-log').click();
  await page.locator('#add-say').waitFor();
  await waitUntil(() => page.evaluate(() => document.activeElement?.id === 'add-say'), { message: 'the sentence box has focus' });
}

describe('release audit, web: the demo library', UI, () => {
  let S;
  before(async () => {
    S = await startApp();
    seedDemo(S.db, { now: NOW });
  });
  after(() => {
    assert.deepEqual(guard.external, [], 'no server-side request left 127.0.0.1');
    assert.deepEqual(invariantViolations(S.db), [], 'sessions add up to every lifetime total');
    S?.close();
  });

  test('WEB-1: a real mouse click on a filter\'s label text (Platform › Xbox) applies it and keeps the menu open', async () => {
    const h = await visit(S, '/library', { viewport: DESKTOP });
    const { page } = h;
    try {
      const all = (await S.ok('/games?limit=500')).items.length;
      await page.locator('[data-menu="platform"]').click();
      // the words of the label (a span), as a person clicks them: not .check() on the input
      await page.locator('#lib-menu-platform label', { hasText: 'Xbox' }).locator('span').first().click();
      await waitUntil(() => new URL(page.url()).search === '?platform=xbox', { message: `URL has the filter (${page.url()})` });
      assert.ok(await page.locator('#lib-menu-platform').isVisible(), 'the menu stays open for another pick');
      const xbox = (await S.ok('/games?platform=xbox&limit=500')).items.length;
      assert.ok(xbox > 0 && xbox < all);
      await waitUntil(async () => (await page.locator('#lib-items .tile').count()) === xbox, { message: 'the Xbox games only' });
      // a click outside still closes it
      await page.locator('#view h1').click();
      await page.locator('#lib-menu-platform').waitFor({ state: 'detached' });
      clean(h);
    } finally { await h.close(); }
  });
});
