import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, PHONE, skipReason } from './helpers/ui-e2e-harness.js';

for (const runtime of ['server', 'ios']) {
  test(`correction preview must match the active choice before saving (${runtime})`, { skip: skipReason || false }, async t => {
    const guard = installFetchGuard();
    t.after(() => guard.restore());
    const server = await startApp({ runtime });
    t.after(() => server.close());
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const h = await openPage(browser, server.origin, runtime === 'ios' ? { viewport: PHONE } : {});
    const { page } = h;
    await page.goto(server.origin + '/fixes');
    await waitView(page);
    await page.evaluate(async () => {
      const { fixSheet } = await import('/pages/fix.js');
      const waiting = [];
      window.testFix = { waiting, writes: 0 };
      const choice = id => ({
        id, label: id, cta: 'Apply', input: '<input aria-label="Minutes">',
        preview: p => p.text,
        request: dry => {
          if (!dry) window.testFix.writes++;
          return new Promise((resolve, reject) => waiting.push({ resolve, reject }));
        },
      });
      fixSheet({ title: 'Test', choices: [choice('one'), choice('two')], pick: 'one' });
    });
    const go = page.locator('#fx-go');
    assert.equal(await go.isDisabled(), true);
    await page.locator('[data-choice="two"]').click();
    await page.evaluate(() => window.testFix.waiting[0].resolve({ text: 'old' }));
    assert.equal(await go.isDisabled(), true);
    await page.evaluate(() => window.testFix.waiting[1].reject(new Error('Preview unavailable')));
    await page.locator('[data-retry]').waitFor();
    assert.equal(await go.isDisabled(), true);
    await page.locator('[data-retry]').click();
    await page.evaluate(() => window.testFix.waiting[2].resolve({ text: 'current' }));
    assert.equal(await go.isEnabled(), true);
    await page.locator('[data-input="two"] input').fill('35');
    assert.equal(await go.isDisabled(), true);
    await page.waitForFunction(() => window.testFix.waiting.length === 4);
    await page.evaluate(() => window.testFix.waiting[3].resolve({ text: '35 minutes' }));
    await go.click();
    await page.evaluate(() => document.querySelector('#fx-go').click());
    assert.equal(await page.evaluate(() => window.testFix.writes), 1);
    await page.evaluate(() => window.testFix.waiting[4].resolve({}));
    await page.locator('#fx-go').waitFor({ state: 'detached' });
    assert.deepEqual(h.rec.pageErrors, []);
    assert.deepEqual(guard.external, []);
  });
}
