// Back to a long page puts you where you left it. In the app, a Library scrolled far down reads and draws
// only the games in sight, in the place they were, and the ones above come as you scroll up to them.
// Run: node --test test/suite/ui-e2e-back-place.test.js
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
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

for (const name of ['grid', 'list']) {
  test(`Back to a long Library • ${name}: the games in sight at once, the rest on the way up`, UI, async () => {
    await lib.ok('/settings', { method: 'PUT', body: { library_view: name } });
    const h = await deep();
    const { page, asked } = h;
    try {
      assert.equal(await page.locator(name === 'list' ? '.lib-list' : '.lib-grid').count(), 1);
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
    } finally { await h.close(); await lib.ok('/settings', { method: 'PUT', body: { library_view: 'grid' } }); }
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

for (const [width, view] of [[1280, 'grid'], [1480, 'grid'], [1280, 'list']]) {
  test(`Back to a long Library • in a browser ${width} wide, ${view}: by the menu or by a game, the same place`, UI, async () => {
    await lib.ok('/settings', { method: 'PUT', body: { library_view: view } });
    const h = await openPage(browser, lib.origin, { viewport: { width, height: 800 }, reducedMotion: 'reduce' });
    const { page } = h;
    try {
      await page.goto(`${lib.origin}/library?sort=title`);
      await waitView(page);
      if (view === 'grid') {
        const cols = await page.locator('.lib-grid').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
        assert.equal(120 % cols === 0, width === 1280, `${cols} columns`);
      }
      for (let n = 1; n < 5; n++) {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await page.waitForFunction((want) => document.querySelectorAll('#lib-items [data-game]').length >= want, (n + 1) * 120);
      }
      const card = page.locator('#lib-items [data-game]', { hasText: 'Garden 1430' });
      await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const was = await at(page, 'Garden 1430');
      for (const way of ['menu', 'game', 'menu']) {
        if (way === 'game') await card.click({ position: { x: 20, y: 20 } });
        else await page.locator('a[href="/stats"]:visible').first().click();
        await page.waitForFunction(() => location.pathname !== '/library');
        await waitView(page);
        await page.evaluate(() => history.back());
        await card.waitFor();
        await waitView(page);
        await page.waitForTimeout(500);
        near(await at(page, 'Garden 1430'), was, way);
        assert.ok(await page.locator('.lib-gap').count() + await games(page).count() / 120 < 5, 'not everything is drawn again');
        if (way === 'game') assert.ok(await card.evaluate((el) => el === document.activeElement || el.contains(document.activeElement)), 'the game you opened has the focus');
      }
      // up to the first: every game once, in order
      for (let i = 0; i < 80 && await page.locator('.lib-gap').count(); i++) { await page.evaluate(() => window.scrollBy(0, -900)); await page.waitForTimeout(60); }
      const names = await games(page).evaluateAll((all) => all.map((el) => Number(/Garden (\d+)/.exec(el.textContent)[1])));
      assert.ok(names.length >= 480);
      assert.deepEqual(names, names.map((_, i) => 1000 + i));
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); await lib.ok('/settings', { method: 'PUT', body: { library_view: 'grid' } }); }
  });
}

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

test('Back to a long Library • offline, seven columns: the pages kept on this device are enough', UI, async () => {
  const h = await deep({ pages: 3, width: 1480 });
  const { page } = h;
  try {
    // (a saved copy answers only what was asked before: pages of 120)
    await page.route((u) => u.pathname === '/api/v1/games' && !['12', '120'].includes(u.searchParams.get('limit')), (route) => route.fulfill({ status: 503, json: { error: 'Offline' } }));
    const was = await there(h, 'Garden 1300');
    await page.waitForTimeout(300);
    near(await at(page, 'Garden 1300'), was, 'the game opened');
    assert.ok(await games(page).count() >= 360);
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
    // the page is drawn again, as after a save or when the server is back
    const y = await page.evaluate(() => scrollY);
    await page.evaluate(async () => (await import('/app.js')).rerender());
    await page.waitForTimeout(600);
    await waitView(page);
    assert.ok(Math.abs(await page.evaluate(() => scrollY) - y) <= 1);
    assert.ok(await page.locator('#lib-items [data-game]', { hasText: 'Garden 1430' }).isVisible());
  } finally { await h.close(); }
});

for (const app of [true, false]) {
  test(`Back to Sessions scrolled far down • ${app ? 'in the app' : 'in a browser'}: the same session, at the same height`, UI, async () => {
    const many = await startApp();
    let h;
    try {
      await many.ok('/import', { method: 'POST', body: { games: Array.from({ length: 12 }, (_, i) => ({ title: `Harbor ${i}`, platform: 'PC', playtime_minutes: 0 })) } });
      const ids = many.db.prepare('SELECT id FROM games ORDER BY id').all().map((g) => g.id);
      const start = Date.now() - 86400e3;
      for (let i = 0; i < 520; i++) await many.ok('/sessions', { method: 'POST', body: { game_id: ids[i % 12], minutes: 20 + (i % 50), started_at: start - i * 7 * 3600e3, note: i % 9 ? undefined : `Note ${i}` } });
      h = await openPage(browser, many.origin, { viewport: app ? { width: 390, height: 780 } : { width: 1200, height: 800 }, reducedMotion: 'reduce' });
      const { page } = h;
      if (app) await page.addInitScript(() => { window.vestigoApp = { mode: 'server', nav() {}, haptic() {}, openSettings() {} }; });
      await page.goto(`${many.origin}/sessions`);
      await waitView(page);
      for (const n of [300, 450]) {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await page.waitForFunction((want) => document.querySelectorAll('#s-list .item').length >= want, n);
      }
      const row = page.locator('#s-list > .item').nth(400);
      await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(150);
      const id = await row.getAttribute('data-sid');
      const top = () => page.locator(`#s-list > .item[data-sid="${id}"]`).evaluate((el) => Math.round(el.getBoundingClientRect().top));
      const was = await top();
      for (let again = 0; again < 2; again++) {
        await page.locator(`#s-list > .item[data-sid="${id}"] a.ttl`).click();
        await page.waitForFunction(() => location.pathname.startsWith('/game/'));
        await waitView(page);
        await page.evaluate(() => history.back());
        await page.locator(`#s-list > .item[data-sid="${id}"]`).waitFor({ state: 'attached' });
        await waitView(page);
        await page.waitForTimeout(150);
        near(await top(), was, `time ${again + 1}`);
      }
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h?.close(); await many.close(); }
  });
}

test('Back in a browser • a page that fills in late is still at its place, each time', UI, async () => {
  const played = await startApp();
  seedDemo(played.app.db);
  const h = await openPage(browser, played.origin, { viewport: { width: 1000, height: 600 }, reducedMotion: 'reduce' });
  const { page } = h;
  try {
    await page.goto(`${played.origin}/stats`);
    await waitView(page);
    await page.waitForTimeout(400);
    await page.evaluate(() => window.scrollTo(0, 700));
    const y = await page.evaluate(() => Math.round(scrollY));
    assert.ok(y > 300, 'a page long enough to scroll');
    await page.evaluate(() => document.querySelector('.nav a[href="/you"], a[href="/you"]').click());
    await page.waitForFunction(() => location.pathname === '/you');
    await waitView(page);
    // slower than the browser is willing to wait before it scrolls
    await page.route('**/api/v1/stats/**', async (route) => { await new Promise((go) => { setTimeout(go, 400); }); await route.continue(); });
    await page.evaluate(() => { window.scrollTo(0, 0); history.back(); });
    await page.waitForFunction(() => location.pathname === '/stats');
    await waitView(page);
    await page.waitForTimeout(200);
    near(await page.evaluate(() => Math.round(scrollY)), y, 'the place');
    // again without following a link: the page noted its place by itself
    await page.evaluate(() => history.forward());
    await page.waitForFunction(() => location.pathname === '/you');
    await waitView(page);
    await page.evaluate(() => history.back());
    await page.waitForFunction(() => location.pathname === '/stats');
    await waitView(page);
    await page.waitForTimeout(200);
    near(await page.evaluate(() => Math.round(scrollY)), y, 'Forward, and Back again');
  } finally { await h.close(); await played.close(); }
});

for (const app of [true, false]) {
  test(`A page loaded again is where it was • ${app ? 'in the app, as iOS does to free memory' : 'in a browser'}`, UI, async () => {
    const h = await openPage(browser, lib.origin, { viewport: app ? { width: 390, height: 780 } : { width: 1200, height: 800 }, reducedMotion: 'reduce' });
    const { page } = h;
    try {
      if (app) await page.addInitScript(() => { window.vestigoApp = { mode: 'server', nav() {}, haptic() {}, openSettings() {} }; });
      await page.goto(`${lib.origin}/library?sort=title`);
      await waitView(page);
      for (let n = 1; n < 4; n++) {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await page.waitForFunction((want) => document.querySelectorAll('#lib-items [data-game]').length >= want, (n + 1) * 120);
      }
      await page.locator('#lib-items [data-game]', { hasText: 'Garden 1300' }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(400); // (it stands still)
      const was = await at(page, 'Garden 1300');
      const trail = await page.evaluate(() => history.state?.n);
      await page.reload();
      await waitView(page);
      await page.waitForTimeout(300);
      near(await at(page, 'Garden 1300'), was, 'after the reload');
      assert.equal(await page.evaluate(() => history.state?.n), trail, 'as many pages behind it');
      // a new visit begins at the top
      await page.evaluate(async () => { (await import('/app.js')).navigate('/library?sort=title&q=Garden'); });
      await page.waitForFunction(() => location.search.includes('q=Garden'));
      await waitView(page);
      await page.waitForTimeout(300);
      assert.equal(await page.evaluate(() => scrollY), 0);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });
}

test('A page whose foot is still on its way: down to the place as it comes, but not once you scroll', UI, async () => {
  const played = await startApp();
  seedDemo(played.app.db);
  const h = await openPage(browser, played.origin, { viewport: { width: 1000, height: 600 }, reducedMotion: 'reduce' });
  const { page } = h;
  try {
    await page.goto(`${played.origin}/stats`);
    await waitView(page);
    await page.waitForTimeout(500);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(400);
    const y = await page.evaluate(() => Math.round(scrollY));
    const foot = async (touch) => {
      await page.reload();
      await page.evaluate(() => { const box = document.createElement('style'); box.id = 'short'; box.textContent = '#view > :last-child { max-height: 20px; overflow: hidden }'; document.head.append(box); });
      await waitView(page);
      await page.waitForTimeout(150);
      const early = await page.evaluate(() => Math.round(scrollY));
      if (touch) { await page.mouse.move(500, 300); await page.mouse.wheel(0, -200); await page.waitForTimeout(150); }
      const mine = await page.evaluate(() => Math.round(scrollY));
      await page.evaluate(() => document.querySelector('#short').remove());
      await page.waitForTimeout(250);
      return { early, mine, now: await page.evaluate(() => Math.round(scrollY)) };
    };
    const left = await foot(false);
    assert.ok(left.early < y - 20, `the page was too short at first: ${left.early} of ${y}`);
    near(left.now, y, 'the place');
    await page.waitForTimeout(400);
    const hand = await foot(true);
    near(hand.now, hand.mine, 'where the hand put it');
  } finally { await h.close(); await played.close(); }
});
