import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, openPage, PHONE, skipReason, startApp, waitView } from './helpers/ui-e2e-harness.js';

for (const runtime of ['server', 'ios']) {
  test(`${runtime} • a game's Undo pressed on another game's page changes the first game and leaves the other as it is`, { skip: skipReason || false }, async (t) => {
    const guard = installFetchGuard();
    t.after(() => guard.restore());
    const s = await startApp({ runtime });
    t.after(() => s.close());
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const { page: p, rec, close } = await openPage(browser, s.origin, { viewport: runtime === 'ios' ? PHONE : { width: 1250, height: 850 }, reducedMotion: 'reduce' });
    t.after(() => close());
    p.setDefaultTimeout(5500);
    const add = async (title, body) => { const g = await s.ok('/games', { method: 'POST', body: { title, merge: false } }); return s.ok(`/games/${g.id}`, { method: 'PATCH', body }); };
    const a = await add('First Quest', { rating: 4, status: 'completed', completed_on: '2020-05-05' });
    const b = await add('Second Quest', { rating: 8, status: 'completed', completed_on: '2021-06-06' });
    const go = async (path) => { // moved to inside the app, as a tap on a link does: toasts stay up
      await p.evaluate((href) => { const l = document.createElement('a'); l.href = href; l.setAttribute('data-link', ''); document.querySelector('#view').append(l); l.click(); }, path);
      await p.waitForFunction((x) => location.pathname === x, path);
      await waitView(p);
    };
    const undo = async () => { await p.locator('#toasts').getByRole('button', { name: 'Undo' }).last().click(); await p.locator('#toasts').getByText('Undone').first().waitFor(); await waitView(p); };
    const clean = async () => { assert.doesNotMatch(await p.locator('body').innerText(), /Cannot (read|set)|null is not/); assert.deepEqual(rec.pageErrors, []); };

    // the rating taken back on a page with no stars, then on another game's page
    for (const path of ['/library', `/game/${b.id}`]) {
      await p.goto(`${s.origin}/game/${a.id}`);
      await waitView(p);
      await p.locator('#g-stars [data-r="10"]').click();
      await p.locator('#toasts').getByText('Rated 5 of 5').waitFor();
      await go(path);
      await undo();
      assert.equal((await s.ok(`/games/${a.id}`)).rating, 4, path);
      await clean();
    }
    assert.equal(await p.locator('#g-stars [aria-checked="true"]').getAttribute('data-r'), '8', 'the other game keeps its own rating');

    // the status and its dates
    await p.goto(`${s.origin}/game/${a.id}`);
    await waitView(p);
    await p.locator('#g-status-sel').selectOption('playing');
    await p.locator('#toasts').getByText('Status: Playing').waitFor();
    await go(`/game/${b.id}`);
    await undo();
    const back = await s.ok(`/games/${a.id}`);
    assert.deepEqual([back.status, back.dates.completed.on], ['completed', '2020-05-05']);
    const card = await p.locator('#g-dates').innerText();
    assert.match(card, /2021/); assert.doesNotMatch(card, /2020/, 'the other game’s card does not take the first one’s dates');
    await clean();

    // a rating refused after the page was left: said, and nothing breaks
    let answer; const held = new Promise((ok) => { answer = ok; });
    await p.route(`**/api/v1/games/${b.id}`, async (r) => { if (r.request().method() !== 'PATCH') return r.continue(); await held; await r.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"Not saved today"}' }); });
    await p.locator('#g-stars [data-r="2"]').click();
    await go('/library');
    answer();
    await p.locator('#toasts').getByText('Not saved today').waitFor();
    await clean();
  });
}
