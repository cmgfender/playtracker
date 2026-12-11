// Vestigo web UI, end to end: switching a game's status on its page (test/suite/status-switch.test.js
// holds the engine side). The toast's Undo puts the dates back as they were; a played game is
// never offered the wish list.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-status-switch.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, toast, waitUntil, DESKTOP, PHONE, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const SHOTS = process.env.STATUS_SHOTS || null;
let browser; let guard;
before(async () => { if (skipReason) return; guard = installFetchGuard(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); guard?.restore(); });

describe('Vestigo web UI: a game\'s status switched and taken back', UI, () => {
  let S;
  before(async () => { S = await startApp(); });
  after(() => S?.close());

  for (const [name, viewport] of [['desktop', DESKTOP], ['phone', PHONE]]) {
    test(`${name}: Completed moved down (a correction) offers to clear the 100% date; a replay (Playing) does not`, async () => {
      const id = (await S.ok('/games', { method: 'POST', body: { title: `Celeste ${name}` } })).id;
      await S.ok('/sessions', { method: 'POST', body: { game_id: id, minutes: 60 } });
      await S.ok(`/games/${id}`, { method: 'PATCH', body: { status: 'completed', completed_on: '2025-03-07' } });
      const h = await openPage(browser, S.origin, { viewport });
      const { page } = h;
      try {
        await page.goto(`${S.origin}/game/${id}`);
        await waitView(page); await h.settle();
        // a replay: Playing keeps the 100% date and says nothing more
        await page.locator('#g-status-sel').selectOption('playing');
        await toast(page, 'Status: Playing');
        assert.equal(await page.locator('#toasts .toast', { hasText: 'Still counted as 100%' }).count(), 0);
        await page.locator('#g-status-sel').selectOption('completed');
        await toast(page, 'Status: Completed');
        // moved down: Beaten
        await page.locator('#g-status-sel').selectOption('beaten');
        await toast(page, 'Still counted as 100% on Mar 7, 2025');
        assert.ok(!/Completed\./.test(await page.locator('#g-verdict').innerText()), 'the line under the title no longer says Completed');
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-clear-100-offer.png` });
        await page.locator('#toasts .toast', { hasText: 'Still counted as 100%' }).last().locator('.toast-act', { hasText: 'Clear the 100% date' }).click();
        await toast(page, '100% date cleared');
        await waitUntil(async () => (await S.ok(`/games/${id}`)).dates.completed.on === null, { message: '100% date cleared' });
        assert.equal((await S.ok(`/games/${id}`)).status, 'beaten');
        assert.equal(await page.locator('#g-dates').count() ? await page.locator('#g-dates').innerText().then((t) => /Mar 7, 2025/.test(t)) : false, false, 'the dates card redrawn without it');
        // and its Undo brings it back (a fix)
        await page.locator('#toasts .toast', { hasText: '100% date cleared' }).last().locator('.toast-act', { hasText: 'Undo' }).click();
        await waitUntil(async () => (await S.ok(`/games/${id}`)).dates.completed.on === '2025-03-07', { message: 'date back' });
        assert.deepEqual(h.rec.pageErrors, []);
      } finally { await h.close?.(); await page.close().catch(() => {}); }
    });

    test(`${name}: Dropped (no date) to Beaten and Undo: Dropped again with no date made up; no Wishlist for a played game`, async () => {
      const id = (await S.ok('/games', { method: 'POST', body: { title: `Hollow Knight ${name}` } })).id;
      await S.ok('/sessions', { method: 'POST', body: { game_id: id, minutes: 90 } });
      await S.ok(`/games/${id}`, { method: 'PATCH', body: { status: 'dropped', dropped_on: null } });
      const wished = (await S.ok('/games', { method: 'POST', body: { title: `Silksong ${name}`, status: 'wishlist' } })).id;
      const h = await openPage(browser, S.origin, { viewport });
      const { page } = h;
      try {
        await page.goto(`${S.origin}/game/${id}`);
        await waitView(page); await h.settle();
        const opts = await page.locator('#g-status-sel option').evaluateAll((os) => os.map((o) => o.value));
        assert.ok(!opts.includes('wishlist'), `a played game: ${opts}`);
        assert.ok(opts.includes('backlog'));
        await page.locator('#g-status-sel').selectOption('beaten');
        await toast(page, 'Beaten, on');
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-beaten-toast.png` });
        await page.locator('#toasts .toast', { hasText: 'Beaten, on' }).last().locator('.toast-act', { hasText: 'Undo' }).click();
        await toast(page, 'Undone');
        await waitUntil(async () => (await S.ok(`/games/${id}`)).status === 'dropped', { message: 'status back' });
        const g = await S.ok(`/games/${id}`);
        assert.equal(g.dates.beaten.on, null);
        assert.equal(g.dates.dropped.on, null, 'Undo made up no Dropped date');
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-after-undo.png` });
        // a game not played yet can still be wished for
        await page.goto(`${S.origin}/game/${wished}`);
        await waitView(page); await h.settle();
        const wopts = await page.locator('#g-status-sel option').evaluateAll((os) => os.map((o) => o.value));
        assert.ok(wopts.includes('wishlist'));
        assert.deepEqual(h.rec.pageErrors, []);
      } finally { await h.close?.(); await page.close().catch(() => {}); }
    });
  }
});
