// Today with libraries of unusual kinds: one game only, only wishes, a hidden game played most, one game's many gaps.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView } from './helpers/ui-e2e-harness.js';

describe('Vestigo web UI, unusual libraries', { skip: skipReason || false }, () => {
  let browser; let guard;
  before(async () => { guard = installFetchGuard(); browser = await chromium.launch(); });
  after(async () => { await browser?.close(); guard?.restore(); });

  /** Today, for the library `fill` makes; `gaps`: what the server asks about days without a sync. */
  const today = async (fill, check, gaps = null) => {
    const S = await startApp();
    const add = async (title, body = {}) => { const g = await S.ok('/games', { method: 'POST', body: { title, ...body } }); return g.id ?? g.game?.id; };
    const play = (id, minutes, ago = 0) => S.ok('/sessions', { method: 'POST', body: { game_id: id, started_at: Date.now() - (minutes + ago) * 60_000, minutes } });
    let h;
    try {
      await fill({ S, add, play });
      h = await openPage(browser, S.origin, {});
      if (gaps) await h.page.route('**/api/v1/which-days*', (r) => r.fulfill({ json: { items: gaps } }));
      await h.page.goto(`${S.origin}/`);
      await waitView(h.page);
      await h.settle();
      await check(h.page);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h?.close(); S.close(); }
  };
  const nothing = (page) => page.locator('#dash-suggest .sg-empty p').first().innerText();

  test('one game, played now: what was left out, not "connect an account"', async () => {
    await today(async ({ add, play }) => play(await add('Dota 2'), 45), async (page) => {
      assert.equal(await nothing(page), 'Nothing to suggest with these choices. Left out: the game you are in the middle of.');
    });
  });

  test('only wishes: they are what was left out', async () => {
    await today(async ({ add }) => { for (const t of ['Silksong', 'Light No Fire']) await add(t, { status: 'wishlist' }); }, async (page) => {
      assert.equal(await nothing(page), 'Nothing to suggest with these choices. Left out: 2 games on your wishlist.');
    });
  });

  test('a hidden game played most today is not named under the headline', async () => {
    let secret;
    const line = (page) => page.locator('#view h1 + p').innerText();
    // (the two sittings may straddle midnight: whatever is of today, the hidden game is the most of it)
    await today(async ({ S, add, play }) => {
      secret = await add('Secret One'); const other = await add('Open Book');
      await play(other, 5, 40); await play(secret, 30);
      await S.ok(`/games/${secret}`, { method: 'PATCH', body: { hidden: true } });
    }, async (page) => {
      assert.match(await line(page), /today/);
      assert.doesNotMatch(await line(page), /Secret|mostly/);
    });
    // (two games today: the one played most; one alone is all of it)
    await today(async ({ add, play }) => { await play(await add('Small One'), 1); await play(await add('Open Book'), 30); }, async (page) => {
      // (in the first minutes after midnight next to none of the sitting is of today)
      const now = new Date(); const early = now.getHours() === 0 && now.getMinutes() < 3;
      assert.match(await line(page), early ? /today/ : /today, mostly Open Book/);
    });
    await today(async ({ add, play }) => play(await add('Open Book'), 30), async (page) => assert.match(await line(page), /today, all Open Book/));
  });

  test('gaps are counted by game', async () => {
    const gap = (game_id, title, n) => ({ key: `gap:${game_id}:${n}`, entry_id: game_id, game_id, title, platform: 'steam', minutes: 300, from: Date.now() - 9e8, to: Date.now() - 1e8 * n, days: [] });
    const card = (page) => page.locator('[href="#which-days"], [data-attn="#which-days"], .attn-card').filter({ hasText: /days/i }).first().innerText();
    const fill = async ({ add }) => { await add('Alpha'); await add('Beta'); };
    await today(fill, async (page) => assert.match(await card(page), /^Which days did you play Alpha\?/m), [gap(1, 'Alpha', 1), gap(1, 'Alpha', 2), gap(1, 'Alpha', 3)]);
    await today(fill, async (page) => assert.match(await card(page), /^2 games played over days without a sync/m), [gap(1, 'Alpha', 1), gap(2, 'Beta', 2), gap(1, 'Alpha', 3)]);
  });

  /** The words of `path` in the library `fill` makes, on a phone. */
  const words = async (fill, paths, check) => {
    const S = await startApp();
    const add = async (title) => { const g = await S.ok('/games', { method: 'POST', body: { title } }); return g.id ?? g.game?.id; };
    const play = (id, minutes) => S.ok('/sessions', { method: 'POST', body: { game_id: id, started_at: Date.now() - minutes * 60_000, minutes } });
    let h;
    try {
      await fill({ add, play });
      h = await openPage(browser, S.origin, { viewport: { width: 390, height: 844 } });
      for (const path of paths) {
        await h.page.goto(`${S.origin}${path}`);
        await waitView(h.page);
        await h.settle();
        await check(h.page, path);
      }
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h?.close(); S.close(); }
  };

  test('one game, one play of 45 minutes: one of each is said as one, and its time in minutes', async () => {
    await words(async ({ add, play }) => play(await add('Chrono Trigger'), 45), ['/', '/stats', '/insights', '/milestones', '/system', '/settings', '/game/1'], async (page, path) => {
      if (path === '/insights') await page.locator('[data-jump="library"]').click().then(() => page.locator('#ins-library .kpis').waitFor());
      const text = await page.locator('#view').innerText();
      assert.doesNotMatch(text, /\b1 (games|sessions|entries|hours|days|titles|achievements|trophies)\b/i, path);
      assert.doesNotMatch(text, /\b0\.\d\s*h\b/, `${path}: 45m, not 0.8h`);
    });
  });

  test('a library never played: Insights says it once, and shows only what is about the library', async () => {
    await words(({ add }) => add('Chrono Trigger'), ['/insights'], async (page) => {
      await page.locator('#ins-library .kpis').waitFor();
      const text = await page.locator('#view').innerText();
      assert.equal(text.match(/Nothing played yet/g)?.length, 1);
      assert.doesNotMatch(text, /in this range/);
      assert.equal(await page.locator('#in-range').isVisible(), false);
      await page.locator('#in-log').click();
      await page.locator('.modal').filter({ hasText: 'Add play' }).waitFor();
    });
  });

  test('a phone: the ranges and "More" of Activity share one line', async () => {
    await words(async ({ add, play }) => play(await add('Chrono Trigger'), 45), ['/stats'], async (page) => {
      const [a, b] = [await page.locator('#st-range').boundingBox(), await page.locator('#st-year').boundingBox()];
      assert.ok(Math.abs((a.y + a.height / 2) - (b.y + b.height / 2)) < 8, JSON.stringify([a, b]));
    });
  });
});
