// Vestigo web UI, end to end: fixing a game as a beginner would. Metal Gear Solid 4 was played on
// PS3 in 2008; the library has the 2026 Master Collection version from a store. The remaster's
// page offers "Played the 2008 original?" (one sheet, then saved, with Undo); "Something wrong?"
// lists every fix the way you'd say what is wrong; Add play, told "at release on PS3", offers the
// original; Fix my library lists the remasters whose original may be missing, and finds a game to
// fix. Desktop and phone, no page errors, nothing wider than the screen. The iPhone's own engine
// (runtime ios) answers the same.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-fix-games.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, overflow, toast, PHONE, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const MGS4 = 'METAL GEAR SOLID 4: Guns of the Patriots - Master Collection Version';

let browser; let guard;
before(async () => { if (skipReason) return; guard = installFetchGuard(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); guard?.restore(); });

/** A store account with a remaster, a remake and an original, as a library has them. */
async function library(S) {
  const acc = await S.ok('/accounts', { method: 'POST', body: { platform: 'custom', name: 'Store', config: {} } });
  const ago = Date.now() - 90 * 86_400_000;
  await S.ok(`/accounts/${acc.id}/report`, { method: 'POST', body: { games: [
    { id: 'mgs4', title: MGS4, playtime_minutes: 225, last_played_at: ago },
    { id: 're2', title: 'Resident Evil 2', playtime_minutes: 1260, last_played_at: ago },
    { id: 'mgs3', title: 'Metal Gear Solid 3: Snake Eater', playtime_minutes: 600, last_played_at: ago },
  ] } });
  const id = (t) => S.db.prepare('SELECT game_id FROM entries WHERE title = ?').get(t).game_id;
  return { mgs4: id(MGS4), re2: id('Resident Evil 2'), mgs3: id('Metal Gear Solid 3: Snake Eater') };
}

for (const runtime of ['server', 'ios']) {
  describe(`Vestigo web UI, fixing games (${runtime})`, UI, () => {
    let S; let id;
    before(async () => { S = await startApp({ runtime }); id = await library(S); });
    after(() => { assert.deepEqual(guard.external, [], 'no server-side request left 127.0.0.1'); S?.close(); });

    async function visit(path, viewport) {
      const h = await openPage(browser, S.origin, viewport ? { viewport } : {});
      await h.page.goto(`${S.origin}${path}`);
      await waitView(h.page);
      await h.settle();
      return h;
    }
    const clean = (h) => { assert.deepEqual(h.rec.pageErrors, []); assert.deepEqual(h.unexpectedConsole(), []); };

    test('the remaster’s page: "Played the 2008 original?" in one sheet; saved, the page links to it; Undo', async () => {
      const h = await visit(`/game/${id.mgs4}`);
      const { page } = h;
      try {
        const btn = page.locator('#g-release [data-add-original]');
        assert.match(await btn.textContent(), /Played the 2008 original\?/);
        await btn.click();
        const sheet = page.locator('.modal', { hasText: 'back in 2008' });
        await sheet.waitFor();
        assert.match(await sheet.textContent(), /came out in 2008/);
        // "when" starts at release; the button waits for a console
        assert.equal(await sheet.locator('[data-og-when="release"]').getAttribute('aria-checked'), 'true');
        assert.ok(await page.locator('#fx-go').isDisabled());
        await sheet.locator('#og-on').fill('PS3');
        await sheet.locator('[data-og-status="beaten"]').click();
        await sheet.locator('#og-h').fill('40');
        await sheet.locator('.fx-pill.up', { hasText: 'new' }).waitFor();
        assert.match(await page.locator('#fx-go').textContent(), /Add the 2008 original/);
        await page.locator('#fx-go').click();
        await toast(page, 'is in your library');
        const made = S.db.prepare("SELECT g.id, g.status, e.platform, e.playtime_min FROM games g JOIN entries e ON e.game_id = g.id WHERE g.title = 'Metal Gear Solid 4: Guns of the Patriots'").get();
        assert.deepEqual({ ...made, id: undefined }, { id: undefined, status: 'beaten', platform: 'ps3', playtime_min: 2400 });
        // the page again: the original is yours now, a link, no button
        await page.locator('#g-release a[href^="/game/"]').waitFor();
        assert.equal(await page.locator('#g-release [data-add-original]').count(), 0);
        const ch = S.db.prepare("SELECT id FROM changes WHERE kind = 'original' ORDER BY id DESC").get();
        await S.ok(`/changes/${ch.id}/undo`, { method: 'POST' });
        clean(h);
      } finally { await h.close(); }
    });

    test('"Something wrong?": the fixes said as problems; one copy goes straight to its sheet', async () => {
      for (const viewport of [undefined, PHONE]) {
        const h = await visit(`/game/${id.mgs4}`, viewport);
        const { page } = h;
        try {
          await page.locator('#g-wrong').click();
          const sheet = page.locator('.modal', { hasText: 'What’s wrong?' });
          await sheet.waitFor();
          const rows = await sheet.locator('.fix-item .t').allTextContents();
          for (const want of [/I played the original \(2008\)/, /before Vestigo/, /hours are wrong/, /library twice/, /status is wrong/, /shouldn’t be in my library/]) assert.ok(rows.some((t) => want.test(t)), `${want} in ${JSON.stringify(rows)}`);
          await sheet.locator('.fix-item', { hasText: 'The hours are wrong' }).click();
          // one copy and a way to add hours: which one?
          await page.locator('.modal', { hasText: 'Which hours are wrong?' }).waitFor();
          await page.locator('.modal .fix-item').first().click();
          await page.locator('.modal', { hasText: 'What is this copy?' }).waitFor();
          if (viewport) { const o = await overflow(page, PHONE.width); assert.ok(o.doc <= o.client + 1, JSON.stringify(o)); }
          clean(h);
        } finally { await h.close(); }
      }
    });

    test('Add play on the remaster, "at release on PS3": offered as the original’s, and the sheet is filled in', async () => {
      const h = await visit(`/game/${id.mgs4}`);
      const { page } = h;
      try {
        await page.locator('#g-log').click();
        await page.locator('textarea.say-input').fill('played it at release on PS3, about 40 hours');
        const offer = page.locator('.say-orig');
        await offer.waitFor();
        assert.match(await offer.textContent(), /2008 original/);
        await offer.locator('[data-say-orig]').click();
        const sheet = page.locator('.modal', { hasText: 'back in 2008' });
        await sheet.waitFor();
        assert.equal(await sheet.locator('#og-on').inputValue(), 'PlayStation 3');
        assert.equal(await sheet.locator('#og-h').inputValue(), '40');
        await sheet.locator('.fx-pill.up', { hasText: 'new' }).waitFor();
        // on a play of this version (on PC, last month), nothing is offered
        await page.keyboard.press('Escape');
        await page.locator('#g-log').click();
        await page.locator('textarea.say-input').fill('on PC last week, 3 hours');
        await page.waitForTimeout(600);
        assert.equal(await page.locator('.say-orig').count(), 0);
        clean(h);
      } finally { await h.close(); }
    });

    test('Fix my library: one menu entry; remasters asked once (No hides it); "Fix one game" opens what’s wrong', async () => {
      for (const viewport of [undefined, PHONE]) {
        const h = await visit('/fix', viewport);
        const { page } = h;
        try {
          assert.equal(await page.locator('h1').textContent(), 'Fix my library');
          const rows = page.locator('[data-og-row]');
          const titles = await rows.locator('.ttl').allTextContents();
          assert.ok(titles.some((t) => /Metal Gear Solid 4: Guns of the Patriots/.test(t)), JSON.stringify(titles));
          assert.ok(titles.some((t) => /Resident Evil 2 \(1998\)/.test(t)), JSON.stringify(titles));
          assert.ok(!titles.some((t) => /Snake Eater/.test(t)), 'an original is not asked about');
          if (viewport) { const o = await overflow(page, PHONE.width); assert.ok(o.doc <= o.client + 1, JSON.stringify(o)); }
          clean(h);
        } finally { await h.close(); }
      }
      const h = await visit('/fix');
      const { page } = h;
      try {
        assert.ok(await page.locator('nav a[href="/fix"], .side a[href="/fix"], a[href="/fix"]').count() >= 1, 'in the menu');
        await page.locator(`[data-og-no="${id.re2}"]`).click();
        await toast(page, 'Won’t ask again');
        await page.locator(`[data-og-row="${id.re2}"]`).waitFor({ state: 'detached' });
        await page.locator('#fl-q').fill('Snake Eater');
        await page.locator('#gp-list [role="option"]').first().click();
        await page.locator('.modal', { hasText: 'What’s wrong?' }).waitFor();
        assert.match(page.url(), new RegExp(`/game/${id.mgs3}$`));
        clean(h);
      } finally { await h.close(); }
    });
  });
}
