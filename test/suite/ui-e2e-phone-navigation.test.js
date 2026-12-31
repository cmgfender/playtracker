// Moving around in the iPhone app: the open tab's own tap goes back to its first page as it was left, a page
// come back to is there at once, Settings' sections slide, long sheets have two heights, and the app is told
// what a held Back lists and when its bars may shrink or stay.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-navigation.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, PHONE } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

async function inApp(path, { motion = 'no-preference' } = {}) {
  const h = await openPage(browser, S.origin, { viewport: PHONE, phone: true, colorScheme: 'light' });
  await h.page.emulateMedia({ reducedMotion: motion });
  await h.page.addInitScript(() => {
    window.told = []; window.moves = [];
    const start = document.startViewTransition?.bind(document);
    if (start) document.startViewTransition = (f) => { window.moves.push(document.documentElement.dataset.slide); return start(f); };
    window.vestigoApp = Object.freeze({ mode: 'server', demo: false, server: location.origin, version: '1.3', openSettings() {}, share() {}, haptic() {}, nav() {}, pullToRefresh() {},
      bars(f) { window.fromApp = f; }, barState(s) { window.told.push(s); } });
  });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  const now = () => h.page.evaluate(() => window.told.at(-1));
  return { ...h, now, send: (m) => h.page.evaluate((x) => window.fromApp(x), m), until: (f, message) => waitUntil(async () => f(await now()), { message }) };
}
const still = (page) => page.waitForFunction(() => !document.documentElement.dataset.slide && document.querySelector('#view:not([aria-busy])') && !document.querySelector('.main.leaving'));
const scrollTo = async (page, y) => { await page.evaluate((to) => window.scrollTo(0, to), y); await page.waitForFunction((to) => Math.abs(window.scrollY - to) < 2, y); };
const openGame = async (page, n = 4) => { await page.locator('#lib-items a[href^="/game/"]').nth(n).tap(); await page.waitForURL('**/game/*'); await still(page); };
/** Every answer takes `ms`: what is on screen before the page can be drawn anew. */
const slow = (page, ms) => page.route('**/api/v1/**', async (r) => { await new Promise((done) => { setTimeout(done, ms); }); await r.continue().catch(() => {}); });

/** A finger from one height of the screen to another, over `ms`. */
async function drag(page, x, from, to, ms = 300) {
  const cdp = await page.context().newCDPSession(page);
  const point = (y) => [{ x, y, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(from) });
  for (let i = 1; i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(from + (to - from) * i / 10) });
    await new Promise((done) => { setTimeout(done, ms / 10); });
  }
  if (ms > 200) await new Promise((done) => { setTimeout(done, 150); }); // (a finger that rests before it lifts throws nothing)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

describe('moving around in the iPhone app', UI, () => {
  test('a page opened from far down a list starts at its top, also when the first scroll there is lost', async () => {
    const h = await inApp('/library'); const { page } = h;
    try {
      await page.setViewportSize({ width: PHONE.width, height: 480 }); // (shorter than a game page's outline)
      await scrollTo(page, 900);
      await slow(page, 250);
      // as WebKit does it now and then: put as far down as the page goes, after the scroll to its top
      await page.evaluate(() => {
        const real = window.scrollTo.bind(window); window.lost = 0;
        window.scrollTo = (...a) => { if (!window.lost && document.documentElement.dataset.slide === 'push' && a[0]?.top === 0) { window.lost = 1; real({ top: 1e6 }); return; } real(...a); };
      });
      await openGame(page);
      assert.equal(await page.evaluate(() => window.lost), 1);
      await waitUntil(() => page.evaluate(() => window.scrollY === 0), { message: 'at its top' });
    } finally { await h.close(); }
  });

  test('a tap on the open tab slides back to its first page, where it was left', async () => {
    const h = await inApp('/library'); const { page } = h;
    try {
      await scrollTo(page, 520);
      await openGame(page);
      await page.evaluate(() => document.querySelector('#view a[href^="/franchise"], #view a[data-link][href^="/library?"]')?.click());
      await still(page);
      const deep = await page.evaluate(() => history.state.n);
      assert.ok(deep >= 1);
      await h.send({ tap: '/library' });
      await h.send({ tap: '/library' }); // (tapped twice: no further than the first page)
      await page.waitForURL('**/library');
      await still(page);
      assert.equal(await page.evaluate(() => history.state.n), 0);
      assert.equal(await page.evaluate(() => window.moves.at(-1)), 'pop');
      await waitUntil(() => page.evaluate(() => Math.abs(window.scrollY - 520) < 3), { message: 'as it was left' });
      await page.waitForTimeout(700);
      await h.send({ tap: '/library' });
      await waitUntil(() => page.evaluate(() => window.scrollY === 0), { message: 'then to its top' });
      assert.match(page.url(), /\/library$/);
    } finally { await h.close(); }
  });

  test('Sessions goes to its top first, and only then to the charts', async () => {
    const h = await inApp('/sessions'); const { page } = h;
    try {
      await scrollTo(page, 400);
      await h.send({ tap: '/stats' });
      await waitUntil(() => page.evaluate(() => window.scrollY === 0), { message: 'to its top' });
      assert.match(page.url(), /\/sessions$/);
      await h.send({ tap: '/stats' });
      await page.waitForURL((url) => url.pathname === '/stats');
    } finally { await h.close(); }
  });

  test('swiped back, and on another tab: the page as it was left is there at once, even from a slow server', async () => {
    const h = await inApp('/library'); const { page } = h;
    try {
      await scrollTo(page, 520);
      const was = await page.evaluate(() => document.querySelector('#view').offsetHeight);
      await openGame(page);
      await slow(page, 700);
      // (a swipe is WebKit's own Back: nothing tapped)
      const seen = await page.evaluate(() => new Promise((done) => {
        addEventListener('popstate', () => requestAnimationFrame(() => {
          const v = document.querySelector('.main.back');
          done({ here: !!v, tiles: v?.querySelectorAll('a[href^="/game/"]').length, tall: v?.offsetHeight, y: Math.round(scrollY), dim: v && getComputedStyle(v).opacity, title: document.querySelector('.top-title').textContent, others: document.querySelectorAll('.main:not([hidden])').length });
        }), { once: true });
        history.back();
      }));
      assert.deepEqual({ ...seen, tiles: seen.tiles > 5 }, { here: true, tiles: true, tall: was, y: 520, dim: '1', title: 'Library', others: 1 });
      await still(page);
      assert.ok(await page.evaluate(() => Math.abs(scrollY - 520) < 3), 'and still there once it is drawn anew');
      assert.deepEqual(await page.evaluate(() => window.moves.slice(1)), [], 'no second slide after the swipe');

      await h.send({ tap: '/you' });
      await page.waitForURL('**/you');
      await still(page);
      const back = await page.evaluate(() => new Promise((done) => {
        window.fromApp({ tap: '/library' });
        requestAnimationFrame(() => requestAnimationFrame(() => done({ here: !!document.querySelector('.main.back a[href^="/game/"]'), y: Math.round(scrollY) })));
      }));
      assert.deepEqual(back, { here: true, y: 520 });
      // it is no picture: a game in it opens, and nothing is left behind
      await page.locator('.main.back a[href^="/game/"]').nth(4).tap();
      await page.waitForURL('**/game/*');
      await still(page);
      assert.equal(await page.locator('.main').count(), 1);
      assert.equal(await page.evaluate(() => { const ids = [...document.querySelectorAll('[id]')].map((e) => e.id); return ids.length - new Set(ids).size; }), 0, 'no id twice');
    } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }); await h.close(); }
  });

  test('scrolled while it is drawn anew, the page stays where the finger took it', async () => {
    const h = await inApp('/library'); const { page } = h;
    try {
      await scrollTo(page, 520);
      await openGame(page);
      await slow(page, 600);
      await page.evaluate(() => history.back());
      await page.waitForSelector('.main.back');
      await page.mouse.move(190, 400);
      await page.mouse.wheel(0, 240);
      await page.waitForFunction(() => window.scrollY > 740);
      await still(page);
      assert.ok(await page.evaluate(() => Math.abs(scrollY - 760) < 3), 'not thrown back to where it was left');
    } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }); await h.close(); }
  });

  test('a section of Settings slides in and out, and the list is where it was', async () => {
    for (const motion of ['no-preference', 'reduce']) {
      const h = await inApp('/settings', { motion }); const { page } = h;
      try {
        const row = page.locator('.set-row[data-open]:visible').last();
        await row.scrollIntoViewIfNeeded();
        const y = await page.evaluate(() => Math.round(scrollY));
        const id = await row.getAttribute('data-open');
        await row.tap();
        await page.waitForFunction((x) => document.querySelector(`#${x}.on`) && !document.documentElement.dataset.slide, id);
        await h.until((s) => s.back === 'Settings', 'one page deeper');
        await h.send({ tap: 'back' });
        await page.waitForFunction(() => !document.querySelector('.set-pane.on') && !document.documentElement.dataset.slide);
        assert.ok(Math.abs(await page.evaluate(() => scrollY) - y) < 3, `${motion}: the list as it was left`);
        assert.deepEqual(await page.evaluate(() => window.moves), motion === 'reduce' ? [] : ['push', 'pop']);
      } finally { await h.close(); }
    }
  });

  test('a long sheet opens half way, its content pulls it up, and it goes down in two steps', async () => {
    const h = await inApp('/milestones'); const { page } = h;
    try {
      const sheet = page.locator('.modal');
      const open = async () => {
        await page.evaluate(async () => (await import('/pages/shared.js')) && (await import('/app.js')).modal({ title: 'A long list', heights: 2, body: Array.from({ length: 60 }, (_, i) => `<p>Line ${i}</p>`).join('') }));
        await page.waitForTimeout(500);
      };
      const at = () => page.evaluate(() => { const m = document.querySelector('.overlay:not(.closing) .modal'); return m && { d: m.dataset.detent, h: Math.round(m.offsetHeight / innerHeight * 100), y: m.scrollTop }; });
      await open();
      assert.deepEqual(await at(), { d: 'half', h: 56, y: 0 });
      assert.equal((await h.now()).topStays, true, 'the top bar stays in sight');
      await drag(page, 190, 700, 300);
      await page.waitForTimeout(450);
      assert.equal((await at()).d, 'full');
      assert.ok((await at()).h > 85);
      assert.equal((await at()).y, 0, 'the pull that raised it scrolled nothing');
      await h.until((s) => s.topStays === false, 'the sheet reaches the top bar');
      await drag(page, 190, 300, 620);
      await page.waitForTimeout(450);
      assert.equal((await at())?.d, 'half', 'half way first');
      await drag(page, 190, 420, 800);
      await sheet.waitFor({ state: 'detached' });

      // the grabber: a tap, and a button to anyone who can't drag
      await open();
      await page.locator('.grab').tap();
      await page.waitForTimeout(450);
      assert.equal((await at()).d, 'full');
      await page.locator('.grab').focus();
      await page.keyboard.press('Enter');
      await page.waitForTimeout(450);
      assert.equal((await at()).d, 'half');
      assert.equal(await page.locator('.grab').getAttribute('aria-label'), 'Make this sheet taller');
      // a quick flick down throws it away
      await drag(page, 190, 400, 600, 60);
      await sheet.waitFor({ state: 'detached' });
    } finally { await h.close(); }
  });

  test('a short sheet has one height', async () => {
    const h = await inApp('/you'); const { page } = h;
    try {
      await page.evaluate(async () => (await import('/app.js')).modal({ title: 'Short', heights: 2, body: '<p>One line</p>' }));
      assert.equal(await page.locator('.modal').getAttribute('data-detent'), null);
      assert.equal(await page.locator('.grab').count(), 0);
    } finally { await h.close(); }
  });

  test('a held Back lists the pages behind it and goes to the one picked', async () => {
    const h = await inApp('/library'); const { page } = h;
    try {
      assert.deepEqual((await h.now()).trail, []);
      await h.send({ tap: 'settings' });
      await page.waitForURL('**/more');
      await still(page);
      await page.locator('#view a[href="/settings"]').tap();
      await page.waitForURL('**/settings');
      await still(page);
      await h.until((s) => s.trail.length === 2, 'two pages behind');
      assert.deepEqual((await h.now()).trail, ['More', 'Library']);
      await h.send({ back: 2 });
      await page.waitForURL('**/library');
      await still(page);
      assert.equal(await page.evaluate(() => history.state.n), 0);
      await h.until((s) => s.trail.length === 0 && s.back === null, 'at the first page');
      assert.equal((await h.now()).shrinks, true);
    } finally { await h.close(); }
  });
});
