// Vestigo web UI, end to end: how far along locked Xbox achievements are, on a game's page.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-achievement-progress.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tx } from '../../src/db.js';
import { applyItems, parseAccount } from '../../src/services/sync.js';
import { storeAchievements, ACH_VERSION } from '../../src/services/achievements.js';
import { chromium, installFetchGuard, startApp, openPage, waitView, overflow, PHONE_SMALL, skipReason } from './helpers/ui-e2e-harness.js';

const item = (id, name, more = {}) => ({ id, name, description: `What ${name} asks of you`, unlocked: false, points: 10, rarity: 12.5, hidden: false, ...more });

describe('Vestigo web UI, progress towards locked achievements', { skip: skipReason || false }, () => {
  let S; let browser; let guard; let gameId;
  before(async () => {
    guard = installFetchGuard(); browser = await chromium.launch(); S = await startApp();
    const { db, settings } = S.app; const now = Date.now();
    db.exec("INSERT INTO accounts(platform, name, config, state, enabled, created_at) VALUES ('xbox', 'Me', '{}', '{}', 1, 0)");
    tx(db, () => {
      applyItems(db, parseAccount(db.prepare('SELECT * FROM accounts').get()), [{ extId: '1', title: 'Halo Infinite', playtimeMin: 600, lastPlayedAt: now - 86_400_000 }], { settings: settings.all(), now, initial: true });
      const e = db.prepare('SELECT id, game_id FROM entries').get(); gameId = e.game_id;
      storeAchievements(db, e.id, [
        item('1', 'First steps', { unlocked: true, unlocked_at: now - 86_400_000 }), item('2', 'Not begun'),
        item('3', 'A long road with a name that goes on and on', { progress: { current: 125000, target: 1000000 } }),
        item('4', 'Sharpshooter', { progress: { current: 37, target: 50 } }), item('5', 'Collector', { progress: { current: 9, target: 10 } }),
        item('6', 'Barely', { progress: { current: 1, target: 100 } }), item('7', 'Big secret', { hidden: true, progress: { current: 98, target: 99 } }),
      ], { complete: true });
      db.prepare('UPDATE entries SET ach_v = ?, ach_at = ? WHERE id = ?').run(ACH_VERSION, now, e.id);
    });
  });
  after(async () => { S?.close(); await browser?.close(); guard?.restore(); });

  for (const [name, options] of [['desktop', {}], ['a small phone', { viewport: PHONE_SMALL }]]) {
    test(`the closest three, and the rest among the locked ones, on ${name}`, async () => {
      const h = await openPage(browser, S.origin, options); const { page } = h;
      try {
        await page.goto(`${S.origin}/game/${gameId}`); await waitView(page);
        const next = page.locator('#g-ach-next'); await next.waitFor(); await next.scrollIntoViewIfNeeded(); await next.getByText('37 of 50').waitFor();
        assert.deepEqual(await next.locator('.ttl').allTextContents(), ['Collector', 'Sharpshooter', 'A long road with a name that goes on and on']);
        assert.deepEqual(await next.locator('.ach-now span').allTextContents(), ['9 of 10', '37 of 50', '125,000 of 1,000,000']);
        await page.locator('.ach-locked summary').click();
        const locked = page.locator('[data-locked]'); await locked.locator('.ach-now').first().waitFor(); // (filled once it has opened)
        assert.deepEqual(await locked.locator('.ach-now span').allTextContents(), ['98 of 99', '9 of 10', '37 of 50', '125,000 of 1,000,000', '1 of 100']);
        const secret = locked.locator('.ach-row.secret');
        assert.equal(await secret.locator('.ach-now.blur[aria-hidden]').count(), 1);
        await secret.locator('[data-reveal]').click();
        assert.equal(await secret.locator('.ach-now[aria-hidden]').count(), 0);
        const o = await overflow(page); assert.ok(o.doc <= o.client, JSON.stringify(o));
        assert.deepEqual(h.rec.pageErrors, []);
        if (process.env.SHOTS) await page.locator('#g-ach').screenshot({ path: `${process.env.SHOTS}/progress-${name.split(' ').at(-1)}.png` });
      } finally { await h.close(); }
    });
  }
});
