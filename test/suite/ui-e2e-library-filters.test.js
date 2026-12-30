// Library's length, release years, rating and achievement filters, its newer sorts and turning one round,
// at a desktop's and a phone's width. A library without the facts is offered none of it.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, waitUntil, overflow, DESKTOP, PHONE, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
describe('Library filters and sorts', UI, () => {
  let browser; let guard; let S; let bare;
  before(async () => {
    if (skipReason) return;
    guard = installFetchGuard();
    browser = await chromium.launch();
    [S, bare] = await Promise.all([startApp(), startApp()]);
    for (const [title, ttb, year, rating, minutes, finished] of [['Short One', 120, 1996, 9, 50, null], ['Middle One', 600, 2015, null, 500, '2023-04-02'], ['Long One', 3000, 2016, 4, 90, null], ['Plain One', null, null, null, 0, null]]) {
      const g = await S.ok('/games', { method: 'POST', body: { title } });
      S.db.prepare('UPDATE games SET rating = ?, beaten_on = ? WHERE id = ?').run(rating, finished, g.id);
      S.db.prepare('UPDATE entries SET playtime_min = ? WHERE game_id = ?').run(minutes, g.id);
      if (ttb) S.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, ttb_main, release_date, rating, fetched_at) VALUES (?, ?, 'title', ?, ?, 80, 0)").run(g.id, 900 + g.id, ttb, Date.UTC(year, 3, 1));
    }
    const { items } = await S.ok('/games');
    const idOf = (title) => items.find((g) => g.title === title).id;
    await S.ok('/sessions', { method: 'POST', body: { game_id: idOf('Long One'), minutes: 30, started_at: new Date('2024-03-05T15:00').getTime() } });
    await S.ok(`/games/${idOf('Short One')}/playthroughs`, { method: 'POST', body: { platform: 'ps1', year: 1998, minutes: 600 } });
    await bare.ok('/games', { method: 'POST', body: { title: 'Only One' } });
  });
  after(async () => {
    await browser?.close();
    assert.deepEqual(guard?.external || [], [], 'nothing left 127.0.0.1');
    guard?.restore(); S?.close(); bare?.close();
  });
  const visit = async (url, viewport = DESKTOP, app = S) => {
    const h = await openPage(browser, app.origin, { viewport });
    await h.page.goto(`${app.origin}${url}`);
    await waitView(h.page);
    return h;
  };
  const shown = (page) => page.locator('#lib-items .tile .t').allInnerTexts();
  const until = (page, want) => waitUntil(async () => JSON.stringify(await shown(page)) === JSON.stringify(want), { message: `the games: ${want}` });
  const clean = (h) => { assert.deepEqual(h.rec.pageErrors, []); assert.deepEqual(h.unexpectedConsole([]), []); };

  for (const viewport of [DESKTOP, PHONE]) {
    test(`${viewport.width}px: a length and a rating narrow together, each a pill of its own; Back and a reload keep them`, async () => {
      const h = await visit('/library?sort=title', viewport);
      const { page } = h;
      try {
        await page.locator('[data-menu=length]').click();
        await page.locator('.fmenu input[value=short]').check();
        await page.locator('.fmenu input[value=huge]').check();
        await until(page, ['Long One', 'Short One']);
        await page.keyboard.press('Escape');
        await page.locator('[data-menu=more]').click();
        await page.locator('.fmenu input[name=rated][value=good]').check();
        await until(page, ['Short One']);
        await page.keyboard.press('Escape');
        assert.deepEqual((await page.locator('#lib-pills .pill').allInnerTexts()).map((x) => x.trim()), ['Under 5 hours', 'Over 40 hours', '4 stars and up']);
        await page.reload(); await waitView(page);
        await until(page, ['Short One']);
        assert.equal((await overflow(page))?.length ?? 0, 0);
        await page.locator('.pill-clear[data-clear]').click();
        await until(page, ['Long One', 'Middle One', 'Plain One', 'Short One']);
        clean(h);
      } finally { await h.close(); }
    });
  }

  test('a sort says what it goes by, turns round and back, and another sort starts the usual way', async () => {
    const h = await visit('/library');
    const { page } = h;
    const sort = page.locator('#lib-sort');
    try {
      await sort.selectOption('length');
      await until(page, ['Short One', 'Middle One', 'Long One', 'Plain One']);
      assert.deepEqual(await page.locator('#lib-items .tile .m > span:first-child').allInnerTexts(), ['About 2h long', 'About 10h long', 'About 50h long', 'No play recorded']);
      assert.equal(await sort.locator('option[value=reverse]').innerText(), 'Reverse: Longest');
      await sort.selectOption('reverse');
      await until(page, ['Long One', 'Middle One', 'Short One', 'Plain One']);
      assert.equal(await sort.locator('option:checked').innerText(), 'Longest');
      assert.equal(new URL(page.url()).searchParams.get('reverse'), 'true');
      await sort.selectOption('finished');
      await waitUntil(async () => (await shown(page))[0] === 'Middle One', { message: 'the finished game first' });
      assert.equal(await page.locator('#lib-items .tile .m > span').first().innerText(), 'Finished Apr 2023');
      assert.equal(new URL(page.url()).searchParams.get('reverse'), null);
      await sort.selectOption('started');
      await waitUntil(async () => (await shown(page))[0] === 'Long One', { message: 'the one started last first' });
      assert.deepEqual((await page.locator('#lib-items .tile .m > span:first-child').allInnerTexts()).slice(0, 2), ['Started Mar 2024', 'Started around 1998']);
      clean(h);
    } finally { await h.close(); }
  });

  for (const viewport of [DESKTOP, PHONE]) {
    test(`${viewport.width}px: filters saved as a view open again with one tap, are renamed and removed`, async () => {
      const h = await visit('/library?length=short,huge&sort=title&reverse=true', viewport);
      const { page } = h;
      const names = async () => JSON.parse((await S.ok('/settings')).library_views || '[]').map((v) => v.name);
      try {
        await until(page, ['Short One', 'Long One']);
        assert.equal(await page.locator('[data-menu=views]').count(), 0, 'no Views before there is one');
        await page.locator('[data-save-this]').click();
        assert.equal(await page.locator('#lv-name').inputValue(), 'Under 5 hours, Over 40 hours');
        await page.locator('#lv-name').fill('Short & <long>');
        await page.locator('[data-save-view]').click();
        await page.locator('[data-menu=views].on').waitFor();
        assert.equal((await page.locator('[data-menu=views]').innerText()).trim(), 'Short & <long>', 'the open view is named');
        assert.equal(await page.locator('[data-save-this]').count(), 0, 'nothing to save again');
        await page.locator('.overlay').waitFor({ state: 'detached' });
        await page.locator('#lib-pills [data-clear]').click();
        await page.locator('#lib-sort').selectOption('added');
        await waitUntil(async () => (await shown(page)).length === 4, { message: 'every game' });
        assert.equal((await page.locator('[data-menu=views]').innerText()).trim(), 'Views');
        await page.locator('[data-menu=views]').click();
        await page.locator('[data-open-view]').click();
        await until(page, ['Short One', 'Long One']);
        assert.equal(await page.locator('#lib-sort option:checked').innerText(), 'Z–A');
        await page.locator('[data-menu=views]').click();
        await page.locator('[data-edit-views]').click();
        await page.locator('.lv-row input').fill('Renamed');
        await page.locator('[data-save-views]').click();
        await waitUntil(async () => (await names())[0] === 'Renamed', { message: 'the new name' });
        await page.locator('.overlay').waitFor({ state: 'detached' });
        assert.equal((await overflow(page))?.length ?? 0, 0);
        await page.locator('[data-menu=views]').click();
        await page.locator('[data-edit-views]').click();
        await page.locator('.lv-row [data-drop]').click();
        await page.locator('[data-save-views]').click();
        await page.locator('[data-menu=views]').waitFor({ state: 'detached' });
        assert.deepEqual(await names(), []);
        clean(h);
      } finally { await h.close(); }
    });
  }

  test('without lengths, years or achievements there is no menu and no sort for them', async () => {
    const h = await visit('/library', DESKTOP, bare);
    try {
      assert.deepEqual(await h.page.locator('[data-menu]').evaluateAll((all) => all.map((b) => b.dataset.menu)), ['platform', 'status', 'more']);
      const sorts = await h.page.locator('#lib-sort option').evaluateAll((all) => all.map((o) => o.value));
      for (const k of ['length', 'released', 'achievements', 'igdb']) assert.ok(!sorts.includes(k), k);
      await h.page.locator('[data-menu=more]').click();
      assert.equal(await h.page.locator('.fmenu input[name=achievements]').count(), 0);
      clean(h);
    } finally { await h.close(); }
  });
});
