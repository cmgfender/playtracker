// Settings › What to show: a switch hides its kind of information on every page at once, stays off
// after a reload, and "Show everything" brings it all back.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, overflow, labelViolations, sampleContrasts, PHONE } from './helpers/ui-e2e-harness.js';

const ALL = 'achievements,rarity,streaks,comparisons,devices,ratings,notes,lengths,genres,captures,tidy,addons,have,cost';

describe('Vestigo web UI, what to show', { skip: skipReason || false }, () => {
  let S; let browser; let guard; let id;
  const DAY = 86_400_000;
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    id = (await S.ok('/games', { method: 'POST', body: { title: 'Alpha Quest' } })).id;
    const noon = new Date().setHours(1, 0, 0, 0) - DAY;
    for (let i = 0; i < 4; i++) await S.ok('/sessions', { method: 'POST', body: { game_id: id, started_at: noon - i * DAY, minutes: 60, note: 'Beat the first boss' } });
    for (let i = 0; i < 8; i++) await S.ok('/sessions', { method: 'POST', body: { game_id: id, started_at: noon - (10 + i * 5) * DAY, minutes: 45 } });
    await S.ok(`/games/${id}`, { method: 'PATCH', body: { rating: 8, notes: 'Worth it.' } });
  });
  after(async () => { S?.close(); await browser?.close(); guard?.restore(); });
  const clean = (h) => { assert.deepEqual(h.rec.pageErrors, []); assert.deepEqual(h.unexpectedConsole([]), []); };
  const hidden = async () => (await S.ok('/settings')).hide_info;
  const flip = (page, kind) => page.locator(`#show label:has([data-show="${kind}"])`).click();

  test('a switch saves, the row counts it, the menu follows at once, and everything comes back', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      await page.goto(`${S.origin}/settings#show`);
      await waitView(page);
      const row = page.locator('.set-row[data-open="show"] .set-val');
      const captures = page.locator('.side-nav [data-nav="/captures"]');
      assert.equal(await row.innerText(), 'Everything');
      assert.equal(await page.locator('#show-all').isVisible(), false);
      assert.equal(await captures.isVisible(), true);
      await flip(page, 'captures');
      await waitUntil(async () => (await hidden()) === 'captures', { message: 'saved' });
      await waitUntil(async () => !(await captures.isVisible()), { message: 'Captures leaves the menu' });
      await waitUntil(async () => (await row.innerText()) === '1 hidden', { message: 'the row counts it' });
      // rarity goes with achievements: its switch waits for them
      await flip(page, 'achievements');
      await waitUntil(async () => (await hidden()) === 'achievements,captures', { message: 'both' });
      await waitUntil(() => page.locator('[data-show="rarity"]').isDisabled(), { message: 'rarity waits' });
      await page.locator('#show-all').click();
      await waitUntil(async () => (await hidden()) === '', { message: 'everything' });
      await waitUntil(() => captures.isVisible(), { message: 'Captures is back' });
      assert.equal(await page.locator('#show [data-show]:checked').count(), 14);
      assert.equal(await page.locator('[data-show="rarity"]').isDisabled(), false);
      clean(h);
    } finally { await h.close(); }
  });

  test('the iPhone’s own library can turn off the captures its Photos album puts on games', async () => {
    const D = await startApp({ runtime: 'ios' });
    const h = await openPage(browser, D.origin, { viewport: PHONE });
    const { page } = h;
    try {
      // (a browser on that library has no album, so no switch)
      await page.goto(`${D.origin}/settings#show`); await waitView(page);
      assert.equal(await page.locator('[data-show="captures"]').count(), 0);
      await page.addInitScript(() => { window.vestigoApp = { mode: 'device', captureAlbum: true, openSettings() {} }; });
      await page.reload(); await waitView(page);
      await flip(page, 'captures');
      await waitUntil(async () => (await D.ok('/settings')).hide_info === 'captures', { message: 'saved' });
      await waitUntil(() => page.evaluate(() => document.documentElement.dataset.hide === 'captures'), { message: 'the app can see it' });
      clean(h);
    } finally { await h.close(); D.close(); }
  });

  test('a save that fails puts the switch back', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      await page.goto(`${S.origin}/settings#show`);
      await waitView(page);
      await page.route('**/api/v1/settings', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No room"}' }) : r.continue()));
      await flip(page, 'notes');
      await waitUntil(() => page.locator('[data-show="notes"]').isChecked(), { message: 'back on' });
      assert.equal(await hidden(), '');
    } finally { await h.close(); }
  });

  test('a game’s stars and notes, streaks and comparisons are gone from their pages, before and after a reload', async () => {
    const h = await openPage(browser, S.origin, { ...PHONE });
    const { page } = h;
    const see = async (path) => { await page.goto(`${S.origin}${path}`); await waitView(page); return page.locator('#view').innerText(); };
    try {
      await see(`/game/${id}`);
      for (const sel of ['#g-stars', '#g-note-go', '#g-notes', '#g-sessions .note']) assert.ok(await page.locator(sel).first().count(), sel);
      assert.equal(await page.locator('#g-stars').isVisible(), true);
      assert.match(await see('/'), /streak/i);
      assert.match(await see('/'), /usual/);
      assert.match(await see('/stats'), /streak/i);
      await S.ok('/settings', { method: 'PUT', body: { hide_info: ALL } });
      for (let i = 0; i < 2; i++) {
        await see(`/game/${id}`);
        for (const sel of ['#g-stars', '#g-note-go', '#g-notes', '#g-ach', '#g-forecast', 'a[href^="/captures"]']) assert.equal(await page.locator(`#view ${sel}`).first().isVisible(), false, sel);
        assert.ok(await page.locator('#g-kpis .kpi').count() >= 2);
      }
      for (const path of ['/', '/stats', '/insights', '/you', '/milestones', `/wrapped/${new Date().getFullYear()}`, '/wrapped/month']) {
        const text = await see(path);
        assert.doesNotMatch(text, /streak|your usual|vs last|achievements? unlocked|undefined|NaN/i, path);
        const o = await overflow(page);
        assert.ok(o.doc <= o.client, `${path}: ${JSON.stringify(o.culprit)}`);
      }
      // (Vestigo's own trophies have a page still; Achievements beside them has left)
      await see('/milestones');
      assert.equal(await page.locator('.subnav').count(), 0, 'no bar for a single page');
      assert.equal(await page.locator('#view h1').innerText(), 'Trophy case');
      clean(h);
    } finally { await S.ok('/settings', { method: 'PUT', body: { hide_info: '' } }); await h.close(); }
  });

  test('add-ons, how you have a game and what an hour cost each go on their own', async () => {
    await S.ok(`/games/${id}`, { method: 'PATCH', body: { have: 'bought', paid: 30 } });
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    // (is there: the badge on the cover, the menu's line, Library's filter and Insights' section)
    const seen = async () => {
      await page.goto(`${S.origin}/game/${id}`); await waitView(page);
      const badge = await page.locator('[data-st="cost"]').count();
      await page.locator('#g-more').click();
      const line = page.locator('#g-have');
      const menu = await line.count() ? await line.innerText() : '';
      await page.goto(`${S.origin}/insights`); await waitView(page);
      return { badge, menu, cost: /What an hour cost/i.test(await page.locator('#view').innerText()) };
    };
    try {
      let x = await seen();
      assert.equal(x.badge, 1); assert.match(x.menu, /Bought · \$30/); assert.equal(x.cost, true);
      await S.ok('/settings', { method: 'PUT', body: { hide_info: 'cost' } });
      x = await seen();
      assert.equal(x.badge, 0); assert.match(x.menu, /Bought$/); assert.equal(x.cost, false);
      await S.ok('/settings', { method: 'PUT', body: { hide_info: 'have,cost' } });
      assert.deepEqual(await seen(), { badge: 0, menu: '', cost: false });
      await page.goto(`${S.origin}/library`); await waitView(page);
      assert.equal(await page.locator('[data-info="have"]:visible').count(), 0);
      clean(h);
    } finally { await S.ok('/settings', { method: 'PUT', body: { hide_info: '' } }); await h.close(); }
  });

  test('why a game is suggested says nothing of your stars once they are hidden', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    const why = async () => {
      await page.goto(`${S.origin}/`); await waitView(page);
      await page.keyboard.press('p');
      await page.locator('.sg-in-dialog .sg-title').waitFor();
      return page.locator('.sg-in-dialog .sg-main').innerText();
    };
    try {
      // (the game played last is not suggested)
      const other = (await S.ok('/games', { method: 'POST', body: { title: 'Copper Quest' } })).id;
      await S.ok('/sessions', { method: 'POST', body: { game_id: other, started_at: Date.now() - 20 * DAY, minutes: 60 } });
      await S.ok(`/games/${other}`, { method: 'PATCH', body: { rating: 8 } });
      assert.match(await why(), /Rated 4 of 5/);
      await S.ok('/settings', { method: 'PUT', body: { hide_info: 'ratings' } });
      const text = await why();
      assert.match(text, /Copper Quest/);
      assert.doesNotMatch(text, /of 5/);
      clean(h);
    } finally { await S.ok('/settings', { method: 'PUT', body: { hide_info: '' } }); await h.close(); }
  });

  test('Your taste leaves out the stars, genres and lengths that are hidden', async () => {
    S.db.prepare("INSERT INTO game_tags(game_id, kind, name) VALUES (?, 'genre', 'Puzzle')").run(id);
    const read = async (hide) => {
      await S.ok('/settings', { method: 'PUT', body: { hide_info: hide } });
      const h = await openPage(browser, S.origin, {});
      try {
        await h.page.goto(`${S.origin}/`);
        await waitView(h.page);
        await h.page.locator('#dash-suggest').getByRole('button', { name: 'Your taste' }).click();
        const box = h.page.getByRole('dialog');
        await box.getByRole('radio', { name: 'Newer' }).waitFor();
        const text = await box.innerText();
        clean(h);
        return { stars: /of 5/.test(text), genres: /Puzzle|Genres|Never/.test(text), lengths: /Shorter/.test(text) };
      } finally { await h.close?.(); }
    };
    try {
      assert.deepEqual(await read(''), { stars: true, genres: true, lengths: true });
      assert.deepEqual(await read('ratings'), { stars: false, genres: true, lengths: true });
      assert.deepEqual(await read('genres,lengths'), { stars: true, genres: false, lengths: false });
    } finally {
      await S.ok('/settings', { method: 'PUT', body: { hide_info: '' } });
      S.db.prepare("DELETE FROM game_tags WHERE game_id = ? AND name = 'Puzzle'").run(id);
    }
  });

  test('at the largest text sizes every choice in Your taste is in view', async () => {
    const h = await openPage(browser, S.origin, { viewport: { width: 390, height: 844 } });
    try {
      await h.page.goto(`${S.origin}/`);
      await waitView(h.page);
      await h.page.evaluate(() => { document.documentElement.style.fontSize = '150%'; window.dispatchEvent(new Event('resize')); });
      await h.page.locator('html.big-type').waitFor();
      await h.page.locator('#dash-suggest').getByRole('button', { name: 'Your taste' }).click();
      await h.page.getByRole('radio', { name: 'Well known' }).waitFor();
      const cut = await h.page.locator('.sg-taste-row .seg').evaluateAll((all) => all.filter((s) => s.scrollWidth > s.clientWidth + 1).map((s) => s.getAttribute('aria-label')));
      assert.deepEqual(cut, []);
      clean(h);
    } finally { await h.close?.(); }
  });

  test('on a phone the switches fit, are named and readable', async () => {
    const h = await openPage(browser, S.origin, { ...PHONE });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/settings#show`);
      await waitView(page);
      assert.deepEqual(await labelViolations(page), []);
      const o = await overflow(page);
      assert.ok(o.doc <= o.client, JSON.stringify(o.culprit));
      for (const x of await sampleContrasts(page, [{ sel: '#show .setting .t' }, { sel: '#show .setting .d' }, { sel: '#show .ach-h' }])) assert.ok(x.ratio >= 4.5, JSON.stringify(x));
      clean(h);
    } finally { await h.close(); }
  });
});
