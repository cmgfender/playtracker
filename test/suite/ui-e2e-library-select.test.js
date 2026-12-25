// Vestigo web UI, end to end: Library › Select. Games are picked instead of opened, by click, range
// or keyboard, across searches; a change to all of them is one toast with one Undo.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-library-select.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, seed, openPage, waitView, waitUntil, skipReason } from './helpers/ui-e2e-harness.js';

describe('Vestigo web UI, selecting games in Library', { skip: skipReason || false }, () => {
  let S; let D; let browser; let guard;
  before(async () => { guard = installFetchGuard(); browser = await chromium.launch(); S = await startApp(); D = await seed(S.ok, Date.now()); });
  after(async () => { S?.close(); await browser?.close(); guard?.restore(); });
  const visit = async (path, opts = {}) => {
    const h = await openPage(browser, S.origin, opts);
    await h.page.goto(`${S.origin}${path}`); await waitView(h.page); await h.settle();
    return h;
  };
  const count = (page) => page.locator('#lib-bulk-n').innerText();
  const game = async (id) => S.ok(`/games/${id}`);
  const fine = (h) => { assert.deepEqual(h.rec.pageErrors, []); assert.deepEqual(h.unexpectedConsole([]), []); };

  test('covers: click, Shift-click and Space pick; a status for all of them, and Undo', async () => {
    const h = await visit('/library?sort=title'); const { page } = h;
    try {
      await page.locator('#lib-select').click();
      const tiles = page.locator('#lib-items [data-game]');
      await tiles.nth(0).click();
      assert.equal(new URL(page.url()).pathname, '/library', 'the game is picked, not opened');
      assert.equal(await tiles.nth(0).getAttribute('aria-checked'), 'true');
      await tiles.nth(2).click({ modifiers: ['Shift'] });
      assert.equal(await count(page), '3 selected');
      await tiles.nth(1).focus(); await page.keyboard.press('Space');
      assert.equal(await count(page), '2 selected');
      const ids = await tiles.evaluateAll((els) => els.filter((x) => x.ariaChecked === 'true').map((x) => Number(x.dataset.game)));
      const was = (await Promise.all(ids.map(game))).map((g) => g.status);
      await page.locator('[data-bulk="status"]').click();
      await page.locator('.modal [data-v="paused"]').click();
      await page.getByText('2 games set to Paused').waitFor();
      assert.deepEqual((await Promise.all(ids.map(game))).map((g) => g.status), ['paused', 'paused']);
      assert.equal(await page.locator('#lib-bulk').isVisible(), false, 'done: back to the library');
      assert.equal(await page.locator('#lib-items [role="checkbox"]').count(), 0);
      await page.getByRole('button', { name: 'Undo' }).click();
      await waitUntil(async () => (await Promise.all(ids.map(game))).every((g, i) => g.status === was[i]), { message: 'undone' });
      fine(h);
    } finally { await h.close(); }
  });

  test('a pick lasts across a search; Select all, favorites on and off, hide, and Escape', async () => {
    const h = await visit('/library'); const { page } = h;
    try {
      await page.locator('#lib-select').click();
      await page.locator(`#lib-items [data-game="${D.ids.celeste}"]`).click();
      await page.locator('#lib-q').fill('Hades');
      await waitUntil(async () => (await page.locator('#lib-items [data-game]').count()) === 1, { message: 'the search' });
      await page.locator(`#lib-items [data-game="${D.ids.hades}"]`).click();
      assert.equal(await count(page), '2 selected');
      await page.locator('[data-bulk="favorite"]').click();
      await page.getByText('2 games added to favorites').waitFor();
      assert.deepEqual([(await game(D.ids.celeste)).favorite, (await game(D.ids.hades)).favorite], [true, true]);
      await page.locator('#lib-q').fill('');
      const all = (await S.ok('/games')).total;
      await waitUntil(async () => (await page.locator('#lib-items [data-game]').count()) === all, { message: 'all games again' });
      await page.locator('#lib-select').click();
      await page.getByRole('button', { name: `Select all ${all}` }).click();
      await waitUntil(async () => (await count(page)) === `${all} selected`, { message: 'all of them' });
      await page.getByRole('button', { name: 'Clear', exact: true }).click();
      assert.equal(await count(page), '0 selected');
      assert.equal(await page.locator('[data-bulk="hidden"]').isDisabled(), true);
      await page.locator(`#lib-items [data-game="${D.ids.ori}"]`).click();
      await page.locator('[data-bulk="hidden"]').click();
      await page.getByText('1 game hidden').waitFor();
      await waitUntil(async () => (await page.locator(`#lib-items [data-game="${D.ids.ori}"]`).count()) === 0, { message: 'it leaves the page' });
      await page.locator('#lib-select').click();
      await page.locator('#lib-items [data-game]').first().focus();
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#lib-bulk').isVisible(), false);
      // and a game opens again
      await page.locator(`#lib-items [data-game="${D.ids.celeste}"]`).click();
      await page.waitForURL(`**/game/${D.ids.celeste}`);
      fine(h);
    } finally { await h.close(); }
  });

  for (const width of [390, 320]) {
    test(`on a phone (${width} px): the list, a rating, and nothing off the side`, async () => {
      await S.ok('/settings', { method: 'PUT', body: { library_view: 'list' } }).catch(() => S.ok('/settings', { method: 'PATCH', body: { library_view: 'list' } }));
      const h = await visit('/library', { viewport: { width, height: 844 }, hasTouch: true }); const { page } = h;
      try {
        await page.locator('#lib-select').click();
        await page.locator(`#lib-items [data-game="${D.ids.hollow}"]`).click();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        const box = await page.locator('#lib-bulk').boundingBox();
        assert.ok(box.height < 844 / 4, `the bar takes ${box.height} px`);
        await page.locator('[data-bulk="rating"]').click();
        await page.getByRole('button', { name: '4 of 5' }).click();
        await page.getByText('1 game rated 4 of 5').waitFor();
        assert.equal((await game(D.ids.hollow)).rating, 8);
        await S.ok(`/games/${D.ids.hollow}`, { method: 'PATCH', body: { rating: null } });
        fine(h);
      } finally { await h.close(); }
    });
  }

  test('an empty library has no Select button', async () => {
    const empty = await startApp();
    const h = await openPage(browser, empty.origin, {});
    try {
      await h.page.goto(`${empty.origin}/library`); await waitView(h.page);
      await h.page.getByText('Your library is empty').waitFor();
      assert.equal(await h.page.getByRole('button', { name: 'Select', exact: true }).count(), 0);
      fine(h);
    } finally { await h.close(); empty.close(); }
  });

  test('Sessions: a row is picked wherever it is pressed, never opened while selecting', async () => {
    for (const phone of [false, true]) {
      const h = await visit('/sessions', phone ? { phone: true, viewport: { width: 390, height: 844 } } : {}); const { page } = h;
      try {
        const picked = () => page.locator('#s-bulk-n').innerText();
        await page.locator('#s-select').click();
        const rows = page.locator('#s-list .sess');
        assert.ok(await rows.count() >= 4);
        const press = (loc, opts) => (phone ? loc.tap() : loc.click(opts));
        await press(rows.nth(0).locator('.ttl'));
        assert.equal(await picked(), '1 selected');
        assert.ok(await rows.nth(0).locator('[data-sel]').isChecked());
        assert.match(await rows.nth(0).getAttribute('class'), /\bsel\b/);
        if (phone) for (const i of [1, 2, 3]) await press(rows.nth(i).locator(i === 1 ? '.cover, a[aria-hidden]' : '.amt').first());
        else await press(rows.nth(3).locator('.amt'), { modifiers: ['Shift'] });
        assert.equal(await picked(), '4 selected');
        await press(rows.nth(1).locator('.ttl'));
        await press(rows.nth(2).locator('[data-sel]'));
        assert.equal(await picked(), '2 selected', 'pressed again, or its box: not picked any more');
        assert.equal(new URL(page.url()).pathname, '/sessions', 'no game was opened');
        // done selecting: a row opens its game again
        await page.locator('#s-bulk-x').click();
        await press(page.locator('#s-list .sess .ttl').first());
        await waitUntil(() => new URL(page.url()).pathname.startsWith('/game/'), { message: 'the game opens' });
        fine(h);
      } finally { await h.close(); }
    }
  });
});
