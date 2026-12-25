// A tap whose save the server hasn't answered yet: the button says it is waiting, and stops when it's over.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-tap-waits.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, PHONE } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser; let guard; let S; let id;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
  id = S.app.db.prepare('SELECT id FROM games WHERE hidden = 0 ORDER BY id LIMIT 1').get().id;
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

/** The game's page with its menu open, every save held until `release(answer)`, and each mark a button got. */
async function open({ menu = true, viewport = PHONE } = {}) {
  const h = await openPage(browser, S.origin, { viewport });
  await h.page.goto(`${S.origin}/game/${id}`); await waitView(h.page); await h.settle();
  let release; const held = new Promise((r) => { release = r; });
  await h.page.route('**/api/v1/games/*', async (r) => {
    if (r.request().method() === 'GET') return r.continue().catch(() => {});
    return (await held) === 'lost' ? r.abort() : r.continue();
  });
  await h.page.evaluate(() => {
    window.marks = [];
    new MutationObserver((l) => { for (const e of l) if (e.target.dataset.waits) window.marks.push(e.target.id); }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-waits'] });
  });
  if (menu) { await h.page.locator('#g-more').click(); await h.page.locator('#g-hidden').waitFor(); }
  return { ...h, release };
}

describe('a tap the server has not answered', UI, () => {
  test('a menu choice says it is waiting, then what it became', async () => {
    const h = await open();
    try {
      const item = h.page.locator('#g-hidden');
      await item.click();
      await h.page.locator('#g-hidden[data-waits="row"][aria-busy="true"]').waitFor({ timeout: 3000 });
      assert.equal(await item.getAttribute('aria-checked'), 'false', 'nothing is claimed before the server says so');
      h.release();
      await h.page.locator('#g-hidden[aria-checked="true"]').waitFor();
      await h.page.locator('#g-hidden:not([data-waits]):not([aria-busy])').waitFor({ timeout: 2000 });
    } finally { S.app.db.prepare('UPDATE games SET hidden = 0 WHERE id = ?').run(id); await h.close(); }
  });

  test('a lost save stops it, and is said', async () => {
    const h = await open();
    try {
      await h.page.locator('#g-hidden').click();
      await h.page.locator('#g-hidden[data-waits]').waitFor({ timeout: 3000 });
      h.release('lost');
      await h.page.locator('.toast', { hasText: 'reach the server' }).first().waitFor();
      await h.page.locator('#g-hidden:not([data-waits])').waitFor({ timeout: 2000 });
      assert.equal(await h.page.locator('#g-hidden').getAttribute('aria-checked'), 'false');
    } finally { h.errors && (h.errors.length = 0); await h.close(); }
  });

  test('so does a button whose sheet opens only once its contents are here, until the sheet is over it', async () => {
    const h = await open({ menu: false });
    try {
      let answer; const held = new Promise((r) => { answer = r; });
      await h.page.route('**/api/v1/games/*/play-options*', async (r) => { await held; await r.continue(); });
      const add = h.page.locator('#view button', { hasText: 'Add past play' }).first();
      await add.click();
      await h.page.locator('#view button[data-waits]', { hasText: 'Add past play' }).waitFor({ timeout: 3000 });
      answer();
      await h.page.locator('.modal').waitFor();
      await h.page.locator('#view button:not([data-waits])', { hasText: 'Add past play' }).first().waitFor({ state: 'attached', timeout: 2000 });
      assert.equal(await h.page.locator('[data-waits]').count(), 0);
    } finally { h.release(); await h.close(); }
  });

  test('no mark for a quick answer, or on a button that changed at once', async () => {
    const h = await open({ menu: false });
    try {
      await h.page.locator('#g-fav').click(); // shows its heart before the save is confirmed
      await h.page.waitForTimeout(500);
      h.release();
      await h.page.locator('#g-more').click();
      await h.page.locator('#g-lock').click();
      await h.page.locator('#g-lock[aria-checked="true"]').waitFor();
      await h.page.waitForTimeout(400);
      assert.deepEqual(await h.page.evaluate(() => window.marks), []);
    } finally { await h.close(); }
  });
});
