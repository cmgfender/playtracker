// The Achievements page: a platform narrows all of it, a year's bar lists that year, long lists open on request.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-achievements-page.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, seed, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  await seed(S.ok, Date.now());
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

const unlock = (i, platform, year) => ({ id: `a${i}`, game_id: 1, title: 'Game', name: `${platform} ${year} ${i}`, platform, rarity: 50, unlocked_at: new Date(year, 5, 15).getTime() });
const game = (i, platform) => ({ game_id: 1, title: `${platform} game ${i}`, platform, left: i + 1, unlocked: 8, total: 9 + i, percent: 50 });
function answer(q) {
  const on = q.get('platform'); const year = Number(q.get('year')) || null; const p = on || 'xbox';
  return {
    totals: { unlocked: on === 'steam' ? 40 : on ? 1000 : 1040, total: 9000, percent: 12, points: on === 'steam' ? null : 5000, points_total: on === 'steam' ? null : 9000, platinum: 0, games: 900, games_unlocked: 90, completed: 2, average: 31.4, rare: 12, undated: 3, last_30_days: 7 },
    platforms: [{ platform: 'xbox', unlocked: 1000 }, { platform: 'steam', unlocked: 40 }],
    years: [{ year: 2014, unlocked: 30 }, { year: 2016, unlocked: 900 }, { year: 2026, unlocked: 107 }],
    recent: Array.from({ length: 8 }, (_, i) => unlock(i, p, year || 2026)), rarest: [], closest: Array.from({ length: 3 }, (_, i) => game(i, p)), completed: [],
  };
}
async function visit(path, viewport) {
  const h = await openPage(browser, S.origin, { viewport });
  await h.page.route((u) => u.pathname === '/api/v1/achievements/overview', (route) => route.fulfill({ json: answer(new URL(route.request().url()).searchParams) }));
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}

describe('Vestigo web UI: the Achievements page', { skip: skipReason || false }, () => {
  test('a platform narrows the page, and its address brings it back', async () => {
    const h = await visit('/achievements', { width: 390, height: 844 });
    const { page } = h;
    assert.match(await page.locator('#ao-total').innerText(), /1,040[\s\S]*90 of 900 games[\s\S]*31%/);
    await page.locator('[data-plat="steam"]').click();
    await page.waitForFunction(() => document.querySelector('.ao-big b').textContent === '40');
    assert.match(page.url(), /\/achievements\?platform=steam$/);
    assert.equal(await page.locator('[data-plat="steam"]').getAttribute('aria-pressed'), 'true');
    assert.doesNotMatch(await page.locator('#ao-total').innerText(), /gamerscore/i);
    assert.match(await page.locator('#ao-close .ao-foot a').getAttribute('href'), /^\/library\?sort=achievements&platform=steam$/);
    await page.reload(); await waitView(page);
    assert.equal(await page.locator('.ao-big b').innerText(), '40');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await h.close();
  });

  test('a year\'s bar lists that year, and lets go of it again', async () => {
    const h = await visit('/achievements', { width: 390, height: 844 });
    const { page } = h;
    await page.locator('.ao-years [data-year="2016"]').click();
    await page.getByRole('heading', { name: 'Unlocked in 2016' }).waitFor();
    assert.match(await page.locator('#ao-recent').innerText(), /latest 8 of 900[\s\S]*xbox 2016 0/);
    await page.waitForFunction(() => document.querySelector('#ao-recent').getBoundingClientRect().top < innerHeight * 0.75);
    await page.locator('#ao-recent [data-year=""]').click();
    await page.getByRole('heading', { name: 'Latest unlocks' }).waitFor();
    assert.match(page.url(), /\/achievements$/);
    await h.close();
  });

  test('a list shows five and opens the rest; a platform no longer connected shows everything', async () => {
    const h = await visit('/achievements?platform=psn&year=2016', { width: 1280, height: 900 });
    const { page } = h;
    assert.equal(await page.locator('.ao-big b').innerText(), '1,040');
    const rows = page.locator('#ao-recent .item:visible');
    assert.equal(await rows.count(), 5);
    await page.getByRole('button', { name: 'Show 3 more' }).click();
    assert.equal(await rows.count(), 8);
    assert.equal(await page.locator('#ao-recent [data-ao-more]').count(), 0);
    await h.close();
  });
});
