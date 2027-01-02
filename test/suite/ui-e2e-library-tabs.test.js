// Library's tabs (Games, Series, Developers) and Tidy up, the button beside them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, openPage, startApp, skipReason, waitView, PHONE } from './helpers/ui-e2e-harness.js';

test('Library has Games, Series and Developers as tabs, and Tidy up as a button apart from them', { skip: skipReason || false }, async (t) => {
  const guard = installFetchGuard();
  t.after(() => guard.restore());
  const s = await startApp();
  t.after(() => s.close());
  const put = s.db.prepare('INSERT INTO game_tags (game_id, kind, name) VALUES (?, ?, ?)');
  for (const title of ['Halo 3', 'Halo: Reach']) {
    const { id } = await s.ok('/games', { method: 'POST', body: { title } });
    await s.ok('/sessions', { method: 'POST', body: { game_id: id, date: '2024-05-01', minutes: 60 } });
    put.run(id, 'developer', 'Bungie');
  }
  const browser = await chromium.launch();
  t.after(() => browser.close());

  for (const viewport of [PHONE, { width: 320, height: 640 }, { width: 1280, height: 800 }]) {
    const h = await openPage(browser, s.origin, { viewport });
    const { page } = h;
    const bar = page.locator('#view .subnav');
    const on = () => bar.locator('[aria-current="page"]').innerText();
    await page.goto(s.origin + '/library');
    await waitView(page);
    assert.deepEqual(await bar.locator('.chips a').allInnerTexts(), ['Games', 'Series', 'Developers']);

    for (const [name, path] of [['Series', '/franchises'], ['Developers', '/legend/developers/all'], ['Tidy up', '/librarian'], ['Games', '/library']]) {
      await bar.locator('a', { hasText: name }).click();
      await page.waitForURL(s.origin + path);
      await waitView(page);
      assert.equal(await on(), name);
      assert.equal(await page.locator('#view h1').innerText(), name === 'Games' ? 'Library' : name);
      assert.equal(await page.locator('#view .page-back').count(), 0, 'a tab needs no way back');
      assert.equal(await page.locator('.nav-link.active:visible, .tabbar a.active:visible').first().innerText(), 'Library');
      const look = await bar.evaluate((nav) => {
        const css = (el) => { const c = getComputedStyle(el); return [c.borderRadius, c.backgroundColor]; };
        const tool = nav.querySelector('.subnav-tool'); const b = tool.getBoundingClientRect();
        const last = nav.querySelector('.chips').getBoundingClientRect();
        return { tool: css(tool), tabs: [...nav.querySelectorAll('.chip')].map(css), icon: !!tool.querySelector('svg'),
          apart: b.left >= last.right + 8 || b.top >= last.bottom, fits: b.right <= innerWidth && [...nav.querySelectorAll('.chip')].every((c) => c.getBoundingClientRect().right <= innerWidth) };
      });
      assert.ok(look.icon && look.apart && look.fits, JSON.stringify(look));
      for (const tab of look.tabs) assert.ok(tab[0] !== look.tool[0] && tab[1] !== look.tool[1], 'Tidy up never looks like a tab, chosen or not');
    }

    // a series and a studio belong to Library, and go back to their own lists
    await page.goto(s.origin + '/legend/developer/d-bungie');
    await waitView(page);
    assert.equal(await page.locator('.nav-link.active:visible, .tabbar a.active:visible').first().innerText(), 'Library');
    await page.locator('#view .page-back').click();
    await page.waitForURL(s.origin + '/legend/developers/all');
    assert.deepEqual(h.rec.pageErrors, []);
    await h.close();
  }

  // the kinds of information turned off in Settings take their tab with them
  await s.ok('/settings', { method: 'PUT', body: { hide_info: 'genres' } });
  const h = await openPage(browser, s.origin, { viewport: PHONE });
  await h.page.goto(s.origin + '/library');
  await waitView(h.page);
  assert.deepEqual(await h.page.locator('#view .subnav .chips a').allInnerTexts(), ['Games', 'Series']);
  await h.close();
});
