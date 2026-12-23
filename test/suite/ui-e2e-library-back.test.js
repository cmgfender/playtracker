// In the app, Back to a Library scrolled far down: only the games in sight are read and drawn, in the
// place they were, and the ones above come as you scroll up to them.
// Run: node --test test/suite/ui-e2e-library-back.test.js
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const SIZE = 700;
let browser; let guard; let lib;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  lib = await startApp();
  await lib.ok('/import', { method: 'POST', body: { games: Array.from({ length: SIZE }, (_, i) => ({ title: `Garden ${1000 + i}`, platform: 'PC', playtime_minutes: SIZE - i })) } });
});
after(async () => { await lib?.close(); await browser?.close(); guard?.restore(); });

/** The Library in the app, scrolled until `pages` pages of games are drawn. */
async function deep({ pages = 5, width = 390, path = '/library?sort=title' } = {}) {
  const h = await openPage(browser, lib.origin, { viewport: { width, height: 780 }, reducedMotion: 'reduce' });
  const { page } = h;
  await page.addInitScript(() => { window.vestigoApp = { mode: 'server', nav() {}, haptic() {}, openSettings() {} }; });
  const asked = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname === '/api/v1/games' && u.searchParams.get('limit') === '120') asked.push(Number(u.searchParams.get('offset'))); });
  await page.goto(lib.origin + path);
  await waitView(page);
  for (let n = 1; n < pages; n++) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForFunction((want) => document.querySelectorAll('#lib-items [data-game]').length >= want, (n + 1) * 120);
  }
  return { ...h, asked };
}
const games = (page) => page.locator('#lib-items [data-game]');
const at = (page, title) => page.locator('#lib-items [data-game]', { hasText: title }).evaluate((el) => Math.round(el.getBoundingClientRect().top));
/** Bring a game to the middle of the screen, open it and come back: where it was, and where it is. */
async function there(h, title) {
  const { page, asked } = h;
  const card = page.locator('#lib-items [data-game]', { hasText: title });
  await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(100);
  const was = await at(page, title);
  await card.click();
  await page.waitForFunction(() => location.pathname.startsWith('/game/'));
  await waitView(page);
  asked.length = 0;
  await page.evaluate(() => history.back());
  await card.waitFor();
  await waitView(page);
  return was;
}
const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1, `${what}: ${a}, was ${b}`);

for (const [name, path] of [['covers', '/library?sort=title'], ['list', '/library?sort=title&view=list']]) {
  test(`Back to a long Library • ${name}: the games in sight at once, the rest on the way up`, UI, async () => {
    const h = await deep({ path });
    const { page, asked } = h;
    try {
      const tall = await page.evaluate(() => document.querySelector('#lib-items').offsetHeight);
      const was = await there(h, 'Garden 1430');
      near(await at(page, 'Garden 1430'), was, 'the game opened');
      assert.deepEqual(asked, [360], 'one page of games is read, not the four before it');
      assert.ok(await games(page).count() <= 240);
      assert.ok(await page.evaluate(() => document.querySelector('#lib-items').offsetHeight) <= tall, 'no longer than it was');

      // up through the ones not drawn: they arrive before they are seen, and nothing jumps
      for (let i = 0; i < 80 && await page.locator('.lib-gap').count(); i++) {
        const seen = await page.evaluate(() => { const el = document.elementFromPoint(60, 300)?.closest('[data-game]'); return el && [el.dataset.game, el.getBoundingClientRect().top]; });
        await page.evaluate(() => window.scrollBy(0, -600));
        await page.waitForTimeout(60);
        if (seen && await page.evaluate(() => scrollY > 0)) {
          const now = await page.evaluate((id) => document.querySelector(`#lib-items [data-game="${id}"]`).getBoundingClientRect().top, seen[0]);
          near(Math.round(now), Math.round(seen[1] + 600), `step ${i}`);
        }
      }
      assert.equal(await page.locator('.lib-gap').count(), 0);
      const order = await page.evaluate(() => [...document.querySelectorAll('#lib-items [data-game]')].map((el) => el.textContent.match(/Garden (\d+)/)[1]));
      assert.deepEqual(order, Array.from({ length: order.length }, (_, i) => String(1000 + i)), 'every game once, in order');
    } finally { await h.close(); }
  });
}

test('Back to a long Library • straight to the top, and back twice', UI, async () => {
  const h = await deep();
  const { page } = h;
  try {
    const was = await there(h, 'Garden 1430');
    near(await there(h, 'Garden 1430'), was, 'left with the games above not drawn');
    near(await at(page, 'Garden 1430'), was, 'the second time');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('#lib-items [data-game]', { hasText: 'Garden 1000' }).waitFor();
    assert.equal(await page.evaluate(() => scrollY), 0);
  } finally { await h.close(); }
});

test('Back to a long Library • the games do not wait for the shelves above them, and stay put when those come', UI, async () => {
  const h = await deep({ path: '/library' });
  const { page } = h;
  try {
    assert.ok(await page.locator('.shelf-tile').count() > 0, 'this library has a shelf');
    let late;
    const slow = new Promise((resolve) => { late = resolve; });
    await page.route((u) => u.pathname === '/api/v1/games' && u.searchParams.get('limit') === '12', async (route) => { await slow; await route.continue(); });
    const was = await there(h, 'Garden 1430');
    near(await at(page, 'Garden 1430'), was, 'before the shelves');
    assert.equal(await page.locator('.shelf-tile').count(), 0);
    late();
    await page.locator('.shelf-tile').first().waitFor({ state: 'attached' });
    await page.waitForTimeout(400);
    near(await at(page, 'Garden 1430'), was, 'after the shelves');
    assert.equal(await page.evaluate(() => document.querySelector('#lib-shelves').style.height), '');
  } finally { await h.close(); }
});

test('Back to a long Library • a page that cannot be read says so where it belongs', UI, async () => {
  const h = await deep();
  const { page } = h;
  try {
    let down = true;
    await there(h, 'Garden 1430');
    await page.route('**/api/v1/games?**', (route) => (down ? route.fulfill({ status: 503, json: { error: 'Paused' } }) : route.continue()));
    await page.evaluate(() => { const gap = [...document.querySelectorAll('.lib-gap')].at(-1); window.scrollTo(0, gap.getBoundingClientRect().bottom + scrollY - 700); });
    const again = page.locator('.lib-gap button').last();
    await again.waitFor();
    assert.ok(await again.isVisible());
    down = false;
    await again.click();
    await page.locator('#lib-items [data-game]', { hasText: 'Garden 1355' }).waitFor();
  } finally { await h.close(); }
});

test('Back to a long Library • turned on its side meanwhile, the list is drawn whole', UI, async () => {
  const h = await deep({ pages: 3 });
  const { page } = h;
  try {
    const card = page.locator('#lib-items [data-game]', { hasText: 'Garden 1300' });
    await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await card.click();
    await page.waitForFunction(() => location.pathname.startsWith('/game/'));
    await waitView(page);
    await page.setViewportSize({ width: 780, height: 390 });
    await page.evaluate(() => history.back());
    await card.waitFor({ state: 'attached' });
    await waitView(page);
    assert.equal(await page.locator('.lib-gap').count(), 0);
    assert.ok(await games(page).count() >= 360);
  } finally { await h.close(); }
});

test('A long Library refreshed in place • far down stays far down', UI, async () => {
  const h = await deep();
  const { page } = h;
  try {
    await page.locator('#lib-items [data-game]', { hasText: 'Garden 1430' }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    // back online, the page is drawn again
    const y = await page.evaluate(() => scrollY);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(600);
    await waitView(page);
    assert.ok(Math.abs(await page.evaluate(() => scrollY) - y) <= 1);
    assert.ok(await page.locator('#lib-items [data-game]', { hasText: 'Garden 1430' }).isVisible());
  } finally { await h.close(); }
});
