// A slow server and a second tap on the same button: the change goes out once, and is said once.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, startApp, openPage, waitView, DESKTOP } from './helpers/ui-e2e-harness.js';

describe('two taps on a slow button', { skip: skipReason || false }, () => {
  let S; let browser;
  before(async () => {
    S = await startApp();
    seedDemo(S.app.db);
    browser = await chromium.launch();
  });
  after(async () => { await browser?.close(); S?.close(); });

  /** Every save sent while the server takes its time, as "PATCH /api/v1/games/2". */
  const slowSaves = async (page) => {
    const sent = [];
    await page.route('**/api/v1/**', async (route) => {
      const q = route.request();
      // (Home says by itself which suggestion it showed, a while after it opens: no tap's doing)
      if (q.method() !== 'GET' && !q.url().endsWith('/suggest/seen')) {
        sent.push(`${q.method()} ${new URL(q.url()).pathname}`);
        await new Promise((r) => setTimeout(r, 400));
      }
      await route.continue().catch(() => {});
    });
    return sent;
  };
  const twice = (loc) => loc.evaluate((b) => { b.click(); setTimeout(() => b.click(), 120); });

  test('Hide from library: sent once, one message with Undo', async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    try {
      const { page } = h;
      const id = S.app.db.prepare('SELECT id FROM games WHERE hidden = 0 ORDER BY id LIMIT 1').get().id;
      await page.goto(`${S.origin}/game/${id}`); await waitView(page); await h.settle();
      const sent = await slowSaves(page);
      await page.locator('#g-more').click();
      await twice(page.locator('#g-hidden'));
      await page.locator('.toast').first().waitFor();
      await page.waitForTimeout(700);
      assert.deepEqual(sent, [`PATCH /api/v1/games/${id}`]);
      assert.equal(S.app.db.prepare('SELECT hidden FROM games WHERE id = ?').get(id).hidden, 1);
    } finally { await h.close(); }
  });

  test('Customize Today: saved once', async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    try {
      const { page } = h;
      await page.goto(`${S.origin}/`); await waitView(page); await h.settle();
      const sent = await slowSaves(page);
      await page.locator('#dash-custom').click();
      await page.locator('.modal [data-down]').first().click();
      await twice(page.locator('#lay-save'));
      await page.waitForTimeout(1200);
      assert.deepEqual(sent, ['PUT /api/v1/settings']);
    } finally { await h.close(); }
  });

  test('the same change made again later is a change of its own', async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    try {
      const { page } = h;
      await page.goto(`${S.origin}/`); await waitView(page); await h.settle();
      const sent = await slowSaves(page);
      await page.evaluate(async () => {
        const { api } = await import('/app.js');
        const save = () => api('/settings', { method: 'PUT', body: { theme: 'auto' } });
        await Promise.all([save(), save()]);
        await save();
      });
      assert.equal(sent.length, 2);
    } finally { await h.close(); }
  });
});
