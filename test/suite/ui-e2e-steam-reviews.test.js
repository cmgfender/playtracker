// Vestigo web UI, end to end: Steam's reviews on the demo library, stored directly (no network): the game
// page's line, the library's sort, the Insights card and the setting. Nothing of it shows without reviews.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-steam-reviews.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, waitUntil, overflow, DESKTOP, PHONE_SMALL, skipReason } from './helpers/ui-e2e-harness.js';
import { seedDemo } from '../../src/demo.js';
import { reviewScore } from '../../src/services/steamreviews.js';

const SHOTS = process.env.SHOTS; // a folder to keep pictures in
describe('Steam reviews in the UI', { skip: skipReason || false }, () => {
  let browser; let guard; let S; let games; let without;
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    seedDemo(S.db, { now: Date.now() });
    const steam = S.db.prepare("SELECT g.id, g.title, CAST(MIN(e.ext_id) AS INTEGER) appid FROM games g JOIN entries e ON e.game_id = g.id WHERE e.platform = 'steam' AND e.ext_id NOT GLOB '*[^0-9]*' AND g.hidden = 0 GROUP BY g.id ORDER BY g.id").all();
    assert.ok(steam.length > 5, 'the demo has Steam games');
    without = S.db.prepare("SELECT g.id FROM games g WHERE g.hidden = 0 AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND e.platform = 'steam') LIMIT 1").get().id;
    const put = S.db.prepare('INSERT INTO steam_reviews(appid, positive, total, score, label, recent_positive, recent_total, fetched_at, next_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 9e15)');
    steam.forEach((g, i) => {
      const total = 100_000 - i; const positive = Math.round(total * (0.98 - i * 0.02));
      put.run(g.appid, positive, total, reviewScore(positive, total), i < 2 ? 'Overwhelmingly Positive' : 'Mixed', i ? null : 600, i ? null : 1000);
    });
    // ratings in the opposite order, on enough games to compare
    const copy = S.db.prepare("INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, 'steam', ?, ?, 90, 0)");
    for (let i = 0; i < 24; i++) {
      const id = Number(S.db.prepare("INSERT INTO games(title, norm_title, rating, created_at, updated_at) VALUES (?, ?, ?, 0, 0)").run(`Rated ${i}`, `rated ${i}`, 1 + (i % 10)).lastInsertRowid);
      copy.run(id, String(900_000 + i), `Rated ${i}`);
      const positive = 9000 - (i % 10) * 700;
      put.run(900_000 + i, positive, 10_000, reviewScore(positive, 10_000), 'Mostly Positive', null, null);
    }
    games = steam;
  });
  after(async () => {
    await browser?.close();
    assert.deepEqual(guard?.external || [], [], 'nothing left 127.0.0.1');
    guard?.restore();
    S?.close();
  });
  for (const [size, viewport] of [['desktop', DESKTOP], ['phone', PHONE_SMALL]]) {
    const visit = async (url) => { const h = await openPage(browser, S.origin, { viewport }); await h.page.goto(`${S.origin}${url}`); await waitView(h.page); return h; };
    const done = async (h, name, el) => {
      if (SHOTS) await (el || h.page).screenshot({ path: `${SHOTS}/${name}-${size}.png` });
      assert.deepEqual(h.rec.pageErrors, []); assert.deepEqual(h.unexpectedConsole([]), []);
      const o = await overflow(h.page); assert.ok(o.doc <= o.client, `no sideways scroll: ${JSON.stringify(o)}`);
      await h.close();
    };
    test(`${size}: a game page says what Steam's players think, and lately`, async () => {
      const h = await visit(`/game/${games[0].id}`);
      const card = h.page.locator('#g-about');
      const said = await card.innerText();
      assert.match(said, /Steam reviews/); assert.match(said, /Overwhelmingly Positive · 98% positive/); assert.match(said, /of 100,000 reviews/);
      assert.match(said, /Lately worse: 60% of 1,000 in the last 3 months/);
      assert.equal(await card.locator('a[href^="https://store.steampowered.com/app/"]').getAttribute('rel'), 'noopener');
      await card.scrollIntoViewIfNeeded();
      await done(h, 'game', card);
      const b = await visit(`/game/${without}`);
      assert.equal(await b.page.getByText('Steam reviews').count(), 0);
      await b.close();
    });
    test(`${size}: the library sorts by them and shows them`, async () => {
      const h = await visit('/library');
      await h.page.selectOption('#lib-sort', 'reviews');
      await waitUntil(async () => (await h.page.locator('#view').innerText()).includes('98% positive'));
      assert.match(await h.page.locator('#view [data-game]').first().innerText(), /98% positive/);
      assert.match(h.page.url(), /sort=reviews/);
      await done(h, 'library');
    });
    test(`${size}: Insights sets your ratings beside theirs`, async () => {
      const h = await visit('/insights?range=all#ins-library');
      const card = h.page.locator('#ins-reviews');
      await card.waitFor({ timeout: 20_000 });
      const said = await card.innerText();
      assert.match(said, /You liked more than most/); assert.match(said, /You liked less than most/); assert.match(said, /You: 5 of 5/);
      await card.scrollIntoViewIfNeeded();
      await done(h, 'insights', card);
    });
    test(`${size}: the setting turns them off`, async () => {
      const h = await visit('/settings#metadata');
      const box = h.page.locator('[data-set=steam_reviews]');
      assert.equal(await box.isChecked(), true);
      await box.scrollIntoViewIfNeeded();
      if (SHOTS) await h.page.screenshot({ path: `${SHOTS}/settings-${size}.png` });
      await box.evaluate((x) => x.click());
      await waitUntil(() => S.app.settings.get('steam_reviews') === false);
      await done(h, 'settings-off');
      const g = await visit(`/game/${games[0].id}`);
      assert.equal(await g.page.getByText('Overwhelmingly Positive').count(), 0);
      await g.close();
      S.app.settings.set({ steam_reviews: true });
    });
  }
});
