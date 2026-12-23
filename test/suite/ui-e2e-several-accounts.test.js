// Two people's accounts on one platform: whose play is told where it matters, a second account is
// explained before it is connected, and one account connected twice can be joined, and taken back.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, overflow, labelViolations, DAY, HOUR, DESKTOP, PHONE } from './helpers/ui-e2e-harness.js';
import { applyItems, parseAccount } from '../../src/services/sync.js';

describe('Vestigo web UI, several accounts on one platform', { skip: skipReason || false }, () => {
  let browser; let guard;
  before(async () => { guard = installFetchGuard(); browser = await chromium.launch(); });
  after(async () => { await browser?.close(); guard?.restore(); });

  const NOW = Date.now();
  /** @param {[string, string, string][]} who platform, name, player */
  async function library(who) {
    const S = await startApp();
    const { db, settings } = S.inst.app;
    who.forEach(([platform, name, player], i) => {
      const id = Number(db.prepare('INSERT INTO accounts(platform, name, config, state, enabled, created_at, last_status) VALUES (?, ?, ?, ?, 1, ?, ?)')
        .run(platform, name, JSON.stringify({ npsso: name }), JSON.stringify({ [platform === 'psn' ? 'account_id' : 'steamid64']: player }), NOW - 9 * DAY + i, 'ok').lastInsertRowid);
      [[3 * DAY, 600], [2 * DAY, 660 + i * 10], [3 * HOUR, 720 + i * 20]].forEach(([ago, min], k) => {
        const at = NOW - ago;
        applyItems(db, parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id)), [{ extId: 'g', title: 'Shared Game', playtimeMin: min, lastPlayedAt: at - HOUR }],
          { settings: settings.all(), now: at, syncId: null, initial: k === 0, complete: true, source: 'sync' });
        db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(at, id);
      });
    });
    return S;
  }

  for (const [size, viewport] of /** @type {const} */ ([['phone', PHONE], ['desktop', DESKTOP]])) {
    test(`session rows say whose play it is, only where a platform has two accounts (${size})`, async () => {
      const S = await library([['psn', 'Anna', '1'], ['psn', 'Ben with quite a long name', '2'], ['steam', 'My Steam', '3']]);
      const h = await openPage(browser, S.origin, { viewport });
      try {
        await h.page.goto(`${S.origin}/sessions`); await waitView(h.page);
        await h.page.locator('.sess .who').first().waitFor();
        const whose = new Set(await h.page.locator('.sess .who').allInnerTexts());
        assert.deepEqual([...whose].map((x) => x.trim()).sort(), ['Anna', 'Ben with quite a long name']);
        // (the dot says PlayStation: a name made of both keeps the part that tells, a number stays whole)
        for (const [name, shown] of [['PlayStation (ben_the_builder)', 'ben_the_builder'], ['PlayStation (2)', 'PlayStation (2)']]) {
          S.inst.app.db.prepare("UPDATE accounts SET name = ? WHERE id = 2").run(name);
          await h.page.reload(); await waitView(h.page);
          await h.page.locator('.sess .who', { hasText: shown }).first().waitFor();
          assert.deepEqual([...new Set(await h.page.locator('.sess .who').allInnerTexts())].map((x) => x.trim()).sort(), ['Anna', shown].sort());
        }
        assert.equal((await overflow(h.page, viewport.width)).culprit, null);
        assert.deepEqual(h.rec.pageErrors, []);
      } finally { await h.close(); S.close(); }
    });

    test(`one account connected twice is joined, and the hours count once until it is undone (${size})`, async () => {
      const S = await library([['psn', 'Anna', '1'], ['psn', 'Anna again', '1'], ['psn', 'Ben', '2']]);
      const h = await openPage(browser, S.origin, { viewport });
      const total = () => S.inst.app.db.prepare('SELECT SUM(playtime_min) n FROM entries').get().n;
      try {
        const before = total();
        await h.page.goto(`${S.origin}/accounts`); await waitView(h.page);
        const card = h.page.locator('.acc-twice');
        assert.equal(await card.count(), 1);
        assert.match(await card.innerText(), /“Anna” and “Anna again” are the same account/);
        assert.doesNotMatch(await card.innerText(), /Ben/);
        await card.locator('[data-join]').click();
        await h.page.locator('#fx-go').waitFor();
        assert.equal((await overflow(h.page, viewport.width)).culprit, null);
        assert.deepEqual(await labelViolations(h.page), []);
        assert.equal(total(), before, 'a look changes nothing');
        await h.page.locator('#fx-go').click();
        await waitUntil(() => total() === 720 + 760, { message: 'counted once, and Ben’s own' });
        await card.waitFor({ state: 'detached' });
        await h.page.locator('#toasts button', { hasText: 'Undo' }).click();
        await waitUntil(() => total() === before, { message: 'undone' });
        assert.deepEqual(h.rec.pageErrors, []);
      } finally { await h.close(); S.close(); }
    });
  }

  test('connecting a second account says which one is here, and to sign in as the other', async () => {
    const S = await library([['psn', 'Anna', '1']]);
    const h = await openPage(browser, S.origin, { viewport: PHONE });
    try {
      await h.page.goto(`${S.origin}/accounts`); await waitView(h.page);
      await h.page.locator('#acc-add').click();
      assert.match(await h.page.locator('.plat-pick [data-p=psn]').innerText(), /Connected/);
      assert.doesNotMatch(await h.page.locator('.plat-pick [data-p=xbox]').innerText(), /Connected/);
      await h.page.locator('.plat-pick [data-p=psn]').click();
      assert.match(await h.page.locator('.acc-second').innerText(), /“Anna” is already connected\. This adds another.*private window/s);
      assert.equal((await overflow(h.page, PHONE.width)).culprit, null);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); S.close(); }
  });
});
