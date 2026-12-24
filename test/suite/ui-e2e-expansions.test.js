// Add-ons on a game's page: where two people have the game, each line says whose it is.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, overflow, labelViolations, DAY, DESKTOP, PHONE } from './helpers/ui-e2e-harness.js';

describe('Vestigo web UI, add-ons', { skip: skipReason || false }, () => {
  let browser; let guard;
  before(async () => { guard = installFetchGuard(); browser = await chromium.launch(); });
  after(async () => { await browser?.close(); guard?.restore(); });

  async function shown(names, viewport) {
    const S = await startApp();
    const { db } = S.inst.app; const now = Date.now();
    const game = Number(db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Example Quest', 'example quest', 1, 1)").run().lastInsertRowid);
    for (const name of names) {
      const account = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('psn', ?, 1, '{}', '{}')").run(name).lastInsertRowid);
      const entry = Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, meta) VALUES (?, ?, 'psn', 'PPSA1', 'Example Quest', 60, 1, ?)")
        .run(account, game, JSON.stringify({ trophy_groups: { 'A/001': 'The Frozen Coast' } })).lastInsertRowid);
      ['default', '001'].forEach((group, i) => db.prepare("INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, group_id, sort, first_seen_at, updated_at) VALUES (?, ?, 'T', 1, ?, ?, ?, 1, 1)").run(entry, `A:${i}`, now - 3 * DAY, group, i));
    }
    const h = await openPage(browser, S.origin, { viewport });
    try {
      await h.page.goto(`${S.origin}/game/${game}`); await waitView(h.page);
      await h.page.locator('.ach-exp-row').first().waitFor({ state: 'attached' });
      // (a row off the screen is not drawn until the frame after it comes into view, and the page can still grow above it)
      await h.page.waitForFunction(() => { const rows = [...document.querySelectorAll('.ach-exp-row')]; rows.at(-1).scrollIntoView({ block: 'center' }); return rows.every((r) => /** @type {HTMLElement} */ (r).innerText.trim()); });
      assert.equal((await overflow(h.page, viewport.width)).culprit, null);
      assert.deepEqual(await labelViolations(h.page), []);
      assert.deepEqual(h.rec.pageErrors, []);
      return { rows: await h.page.locator('.ach-exp-row').count(), who: await h.page.locator('[data-exp-who]').allTextContents() };
    } finally { await h.close(); S.close(); }
  }

  for (const [size, viewport] of /** @type {const} */ ([['phone', PHONE], ['desktop', DESKTOP]])) {
    test(`whose add-on it is, only where two copies have one (${size})`, async () => {
      assert.deepEqual(await shown(['Anna', 'Ben with quite a long name'], viewport), { rows: 2, who: ['Anna', 'Ben with quite a long name'] });
      assert.deepEqual(await shown(['Anna'], viewport), { rows: 1, who: [] });
    });
  }
});
