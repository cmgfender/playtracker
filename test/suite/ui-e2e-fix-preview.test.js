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

for (const runtime of ['server', 'ios']) {
  test('Same play shows the correction and asks again when a file changes (' + runtime + ')', { skip: skipReason || false }, async t => {
    const guard = installFetchGuard();
    t.after(() => guard.restore());
    const app = await startApp({ runtime });
    t.after(() => app.close());
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const account = app.db.prepare("INSERT INTO accounts(platform,name,created_at,enabled) VALUES ('nintendo','Test Switch',?,0)")
      .run(Date.now() - 365 * 86400000).lastInsertRowid;
    const post = (path, body) => app.ok(path, { method: 'POST', body });
    const load = playtime_minutes => post('/import', { games: [{ title: 'Tall Pines', platform: 'Nintendo Switch', playtime_minutes }] });
    await post('/accounts/' + account + '/report', { games: [{ id: 'A', title: 'Tall Pines', playtime_minutes: 1200 }] });
    const entry = app.db.prepare('SELECT id,game_id FROM entries WHERE account_id = ?').get(account);
    const actions = [{ type: 'hours', game: entry.game_id, entry: entry.id, expected: 1200, minutes: 600 }];
    const edit = await post('/librarian/apply?dry_run=true', { actions });
    await post('/librarian/apply', { actions, version: edit.version });
    await load(3000);
    const { page, rec } = await openPage(browser, app.origin, runtime === 'ios' ? { viewport: PHONE } : {});
    page.setDefaultTimeout(8000);
    await page.goto(app.origin + '/game/' + entry.game_id);
    await waitView(page);
    await page.locator('[data-fx="same:' + entry.id + '"]').click();
    const go = page.locator('#fx-go');
    const choose = async (choice, label) => {
      await page.locator('[data-choice="' + choice + '"]').click();
      await page.locator('#fx-go:enabled').waitFor();
      assert.equal(await go.innerText(), label);
    };
    await choose('account', 'Count 10h');
    await choose('most', 'Keep 40h');
    await choose('separate', 'Count 60h');
    await load(3900);
    await go.click();
    const refresh = page.locator('[data-refresh-play]');
    await refresh.waitFor();
    assert.equal(await go.isDisabled(), true);
    assert.equal((await app.ok('/same-play')).items.length, 1);
    await refresh.click();
    await page.locator('[data-refresh-play]').waitFor({ state: 'detached' });
    await choose('separate', 'Count 75h');
    await go.click();
    await go.waitFor({ state: 'detached' });
    assert.deepEqual((await app.ok('/same-play')).items, []);
    assert.equal(app.db.prepare('SELECT SUM(playtime_min) m FROM entries WHERE excluded=0').get().m, 4500);
    assert.deepEqual(rec.pageErrors, []);
    assert.deepEqual(guard.external, []);
  });
}
