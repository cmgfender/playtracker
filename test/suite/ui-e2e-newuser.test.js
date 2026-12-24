// Vestigo web UI, end to end: what a new user looks for and must be able to find (the Dec 2026
// new-user scan): search that offers to add a game it does not know and opens the library on a
// status word, Add a game from every Add play, the suggested statuses, the Achievements page beside
// the Trophy case, and Share making a picture on a desktop.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-newuser.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, overflow, PHONE, DESKTOP, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const ago = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n - 1); return d.getTime(); };

let browser;
let guard;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  guard?.restore();
});

describe('Vestigo web UI: what a new user finds', UI, () => {
  let S; const id = {};
  before(async () => {
    S = await startApp();
    // a platform account: two games played lately, one never played, one with every achievement
    const acc = await S.ok('/accounts', { method: 'POST', body: { platform: 'custom', name: 'Shelf', config: {} } });
    await S.ok(`/accounts/${acc.id}/report`, { method: 'POST', body: { games: [
      { id: 'n', title: 'Never Played', playtime_minutes: 0 },
      { id: 'r', title: 'Lately Played', playtime_minutes: 300, last_played_at: ago(1) },
      { id: 'r2', title: 'Also Lately', playtime_minutes: 120, last_played_at: ago(2) },
      { id: 'o', title: 'Long Ago', playtime_minutes: 900, last_played_at: ago(300) },
    ] } });
    for (const g of (await S.ok('/games?limit=50&hidden=all')).items) id[g.title] = g.id;
    await S.ok('/sessions', { method: 'POST', body: { game_id: id['Lately Played'], minutes: 45, ended_at: ago(0) } });
  });
  after(() => {
    assert.deepEqual(guard.external, [], 'no server-side request left 127.0.0.1');
    S?.close();
  });
  const clean = (h) => {
    assert.deepEqual(h.rec.pageErrors, [], 'no uncaught page errors');
    assert.deepEqual(h.unexpectedConsole([]), [], 'no unexpected console errors');
  };

  test('search: a game you do not have offers "Add it"; status words open the library on them; settings words find their section', async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/`);
      await waitView(page);
      const ask = async (q) => {
        await page.keyboard.press('Control+k');
        await page.locator('#pal-q').fill(q);
        await page.waitForFunction((v) => document.querySelector('#pal-q')?.value === v && document.querySelector('#pal-list [role=option], #pal-list .pal-none:not(.pal-wait)'), q);
        await page.waitForTimeout(300);
        return page.locator('#pal-list [role=option]').allInnerTexts();
      };
      const zelda = await ask('Ocarina of Time');
      assert.match(zelda[0], /Add “Ocarina of Time” as a game/);
      await page.keyboard.press('Enter');
      await page.locator('#ag-title').waitFor();
      assert.equal(await page.locator('#ag-title').inputValue(), 'Ocarina of Time', 'the title comes with it');
      await page.keyboard.press('Escape');
      await page.locator('.overlay:not(.closing)').waitFor({ state: 'detached' }).catch(() => {});
      assert.match((await ask('backlog'))[0], /Library: Backlog/);
      await page.keyboard.press('Enter');
      await page.waitForURL(/\/library\?status=backlog/);
      await waitView(page);
      assert.match((await ask('dark'))[0], /Settings: Appearance/);
      await page.keyboard.press('Escape');
      assert.match((await ask('wishlist'))[0], /Library: Wishlist/);
      await page.keyboard.press('Escape');
      clean(h);
    } finally { await h.close(); }
  });

  test('Add play, anywhere: "Add a game without play" is one tap away and keeps what you typed', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/`);
      await waitView(page);
      await page.locator('#fab-log').click();
      const link = page.getByRole('button', { name: /Add a game without play/ });
      await link.waitFor();
      await page.locator('#add-gp').fill('Chrono Trigger');
      await link.click();
      await page.locator('#ag-title').waitFor();
      assert.equal(await page.locator('#ag-title').inputValue(), 'Chrono Trigger');
      assert.ok(await page.locator('#ag-st option[value="wishlist"]').count(), 'Wishlist is a status it can have');
      clean(h);
    } finally { await h.close(); }
  });

  test('suggested statuses: a quick fix on Today while most games have none, a sheet you can untick', async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/`);
      await waitView(page);
      const fix = page.locator('[data-attn="status-suggest"]');
      await fix.waitFor();
      assert.match(await fix.innerText(), /3 games could use a status/);
      await fix.click();
      const sheet = page.locator('.overlay:not(.closing) .modal');
      await sheet.locator('input[data-game]').first().waitFor();
      const titles = await sheet.locator('.ss-list b').allInnerTexts();
      assert.deepEqual(titles.sort(), ['Also Lately', 'Lately Played', 'Never Played'], 'played lately and never played; not the one from long ago');
      // the backlog one starts unticked (bundles and free games are "owned, never played" too);
      // ticking and unticking it again turns it down: only Playing is set, Backlog is not asked again
      const backlog = sheet.locator(`input[data-game="${id['Never Played']}"]`);
      assert.equal(await backlog.isChecked(), false, 'Backlog suggestions start unticked');
      assert.equal(await sheet.locator(`input[data-game="${id['Lately Played']}"]`).isChecked(), true, 'Playing ones start ticked');
      await backlog.check();
      await backlog.uncheck();
      await page.waitForTimeout(500);
      await sheet.getByRole('button', { name: 'Set statuses' }).click();
      await page.locator('.toast', { hasText: /Set the status of 2 games/ }).waitFor();
      const g = await S.ok(`/games/${id['Lately Played']}`);
      assert.equal(g.status, 'playing');
      assert.equal((await S.ok(`/games/${id['Never Played']}`)).status, 'unset');
      assert.equal((await S.ok('/statuses/suggestions')).total, 0);
      await waitView(page);
      assert.equal(await page.locator('[data-attn="status-suggest"]').count(), 0, 'the quick fix is gone');
      clean(h);
    } finally { await h.close(); }
  });

  test('Achievements sits beside the Trophy case, under the Trophies tab, on a phone and a desktop with nothing cut', async () => {
    for (const viewport of [PHONE, DESKTOP]) {
      const h = await openPage(browser, S.origin, { viewport });
      const { page } = h;
      try {
        await page.goto(`${S.origin}/milestones`);
        await waitView(page);
        assert.match(await page.locator('.tc-about').innerText(), /not PlayStation trophies/);
        await page.locator('.subnav a[href="/achievements"]').click();
        await page.waitForURL(/\/achievements$/);
        await waitView(page);
        assert.equal(await page.locator('#view h1').innerText(), 'Achievements');
        assert.match(await page.locator(viewport === PHONE ? '.tabbar a.active' : '.side-nav a.active').innerText(), /Trophies/);
        const o = await overflow(page, viewport.width);
        assert.ok(o.doc <= o.client + 1 && !o.culprit, `nothing runs off the side: ${JSON.stringify(o)}`);
        clean(h);
      } finally { await h.close(); }
    }
  });

  test('Today: in December and January the year in review is a link under the brief, until it has been opened; the lifetime hours are on You', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/`);
      await waitView(page);
      const mo = await page.evaluate(() => new Date().getMonth());
      const link = page.locator('#view .dash-h .dash-year');
      if (mo === 11 || mo === 0) {
        await link.click();
        await page.waitForURL(/\/wrapped\/\d{4}$/);
        await waitView(page);
        await page.goto(`${S.origin}/`);
        await waitView(page);
        assert.equal(await link.count(), 0, 'gone once opened');
      } else assert.equal(await link.count(), 0, 'not offered the rest of the year');
      await page.goto(`${S.origin}/you`);
      await waitView(page);
      const {total_minutes:m, games_played:n} = await S.ok('/stats/lifetime');
      const time = [m >= 60 && Math.floor(m / 60).toLocaleString()+'h', m % 60 && (m % 60)+'m'].filter(Boolean).join(' ') || '0m';
      assert.ok((await page.locator('.you-life').innerText()).startsWith(`${time} across ${n} game`));
      clean(h);
    } finally { await h.close(); }
  });

  test('without IGDB a game page says time to beat and genres can be had, links to the setting, and "Not now" puts it off', async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/game/${id['Lately Played']}`);
      await waitView(page);
      const card = page.locator('#g-igdb-setup');
      await card.waitFor();
      assert.equal(await card.locator('a[href="/settings#metadata"]').count(), 1);
      await card.getByRole('button', { name: 'Not now' }).click();
      await page.locator('.toast', { hasText: /Game details/ }).waitFor();
      assert.equal(await card.count(), 0);
      await page.reload();
      await waitView(page);
      assert.equal(await page.locator('#g-igdb-setup').count(), 0, 'put off on this device');
      clean(h);
    } finally { await h.close(); }
  });

  test('Share on a desktop browser saves a 1080x1350 picture of the year, not a link to a private server', async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/wrapped/${new Date(ago(0)).getFullYear()}`);
      await waitView(page);
      const [d] = await Promise.all([page.waitForEvent('download'), page.locator('[data-share]').click()]);
      assert.match(d.suggestedFilename(), /^my-\d{4}-in-games\.png$/);
      const size = await page.evaluate(async (u) => {
        const img = new Image();
        img.src = u;
        await img.decode();
        return [img.naturalWidth, img.naturalHeight];
      }, `data:image/png;base64,${(await (await import('node:fs/promises')).readFile(await d.path())).toString('base64')}`);
      assert.deepEqual(size, [1080, 1350]);
      clean(h);
    } finally { await h.close(); }
  });
});
