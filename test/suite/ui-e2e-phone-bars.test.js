// The iPhone app's own tab bar and top bar: the page tells the app what they say, a tap in them does
// what the page's own buttons do, and the page leaves them the room they take.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-bars.test.js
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

async function inApp(path, { bars = true, readOnly = false, viewport = PHONE } = {}) {
  const h = await openPage(browser, S.origin, { viewport, phone: true, colorScheme: 'light' });
  await h.page.addInitScript(({ bars, readOnly }) => {
    window.told = [];
    window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly, server: location.origin, version: '1.1', openSettings() {}, share() {}, haptic() {}, nav() {}, pullToRefresh(f) { window.pull = f; },
      ...(bars ? { bars(f) { window.fromApp = f; }, barState(s) { window.told.push(s); } } : {}) });
  }, { bars, readOnly });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  const now = () => h.page.evaluate(() => window.told.at(-1));
  const tap = (id) => h.page.evaluate((id) => window.fromApp({ tap: id }), id);
  const until = (f, message) => waitUntil(async () => f(await now()), { message });
  return { ...h, now, tap, until };
}

describe('the iPhone app draws the bars', UI, () => {
  test('they say what the page says, and the page keeps its own out of sight', async () => {
    const h = await inApp('/library');
    try {
      await h.until((s) => s?.title === 'Library', 'the page is named');
      const s = await h.now();
      assert.deepEqual(s.tabs.map((t) => t.label), ['Today', 'Library', 'Trophies', 'Activity', 'You']);
      assert.deepEqual(s.tabs.filter((t) => t.active).map((t) => t.id), ['/library']);
      assert.deepEqual(s.buttons.map((b) => b.id), ['add', 'search', 'settings']);
      assert.match(s.ground, /^#[0-9a-f]{6}$/);
      assert.notEqual(s.ground, s.tint);
      assert.equal(s.back, null);
      assert.equal(s.covered, false);
      assert.equal(s.dark, false);
      assert.match(s.tint, /^#[0-9a-f]{6}$/);
      assert.equal(await h.page.evaluate(() => getComputedStyle(document.querySelector('.tabbar')).visibility), 'hidden');
      assert.equal(await h.page.evaluate(() => getComputedStyle(document.querySelector('.topbar')).visibility), 'hidden');
    } finally { await h.close(); }
  });

  test('a phone on its side keeps them, the wider ones too; an iPad on its side has the sidebar', async () => {
    for (const [width, height, bars] of [[852, 393, true], [874, 402, true], [956, 440, true], [1180, 820, false]]) {
      const h = await inApp('/settings', { viewport: { width, height } });
      try {
        await h.until((s) => !!s === bars, `${width}x${height}: ${bars ? 'the bars' : 'no bars'}`);
        const side = await h.page.evaluate(() => getComputedStyle(document.querySelector('.side')).display);
        assert.equal(side === 'none', bars, `${width}x${height}`);
        // Settings is one list with the bars, a list beside a pane with the sidebar
        assert.equal(await h.page.evaluate(() => !!document.querySelector('.set-pane.on')), !bars, `${width}x${height}`);
      } finally { await h.close(); }
    }
  });

  test('a tap opens a tab, a game is one deeper, and Back returns', async () => {
    const h = await inApp('/');
    try {
      await h.tap('/library');
      await h.page.waitForURL('**/library');
      await h.until((s) => s.tab === '/library' && s.depth === 0 && s.title === 'Library', 'the Library tab');
      await h.page.locator('#lib-items a[href^="/game/"]').first().tap();
      await h.page.waitForURL('**/game/*');
      await h.until((s) => s.depth === 1 && s.back === 'Library', 'a pushed page with Back to Library');
      assert.deepEqual((await h.now()).tabs.filter((t) => t.active).map((t) => t.id), ['/library']);
      // every state on the way agrees with itself: the depth never moves before the page does
      assert.ok((await h.page.evaluate(() => window.told)).every((s) => !s || (s.depth > 0) === (s.back !== null)));
      await h.tap('back');
      await h.page.waitForURL('**/library');
      await h.until((s) => s.depth === 0 && s.back === null, 'back at the tab');
      await h.tap('settings');
      await h.page.waitForURL('**/more');
    } finally { await h.close(); }
  });

  test('a sheet covers the bars and closing it brings them back; a tap under it does nothing', async () => {
    const h = await inApp('/library');
    try {
      await h.tap('search');
      await h.page.waitForSelector('.modal.palette');
      await h.until((s) => s.covered, 'covered');
      await h.tap('/stats');
      assert.match(h.page.url(), /\/library$/);
      await h.page.keyboard.press('Escape');
      await h.until((s) => !s.covered, 'uncovered');
    } finally { await h.close(); }
  });

  test('the page keeps clear of them by the room the app says they take', async () => {
    const h = await inApp('/library');
    try {
      const sizes = await h.page.evaluate(() => {
        window.fromApp({ fit: { top: 113, bottom: 58, cover: 59 } });
        const r = (q) => document.querySelector(q).getBoundingClientRect();
        window.scrollTo(0, 0);
        return { bar: r('.topbar').height, toolbar: r('.toolbar').top, tabs: r('.tabbar').height, pad: parseFloat(getComputedStyle(document.querySelector('#view')).paddingBottom) };
      });
      assert.equal(sizes.bar, 113);
      assert.ok(sizes.toolbar >= 113, `the search row starts below the bar (${sizes.toolbar})`);
      assert.equal(sizes.tabs, 58);
      assert.ok(sizes.pad >= 58);
      await h.page.evaluate(() => window.scrollTo(0, 900));
      await waitUntil(() => h.page.evaluate(() => Math.round(document.querySelector('.toolbar').getBoundingClientRect().top) === 113), { message: 'the sticky row sits under the bar' });
      await h.tap('search');
      await h.page.waitForSelector('.modal.palette #pal-q');
      assert.ok(await h.page.evaluate(() => document.querySelector('#pal-q').getBoundingClientRect().top) >= 59, 'search clears what the app keeps on top');
    } finally { await h.close(); }
  });

  test('the title appears once the heading has scrolled away', async () => {
    const h = await inApp('/achievements');
    try {
      await h.until((s) => s && !s.titleShown, 'the large title says it');
      await h.page.evaluate(() => window.scrollTo(0, 600));
      await h.until((s) => s.titleShown, 'the bar says it');
    } finally { await h.close(); }
  });

  test('pulling again and again with every account paused says so once', async () => {
    const h = await inApp('/sessions');
    try {
      await h.page.evaluate(async () => { for (let i = 0; i < 3; i++) await window.pull(); });
      const toasts = h.page.locator('#toasts .toast:not(.out)');
      assert.deepEqual(await toasts.locator('.toast-msg').allTextContents(), ['All your accounts are paused']);
      await toasts.locator('.toast-act').click();
      await waitUntil(() => new URL(h.page.url()).pathname === '/accounts', { message: 'its button still opens Accounts' });
    } finally { await h.close(); }
  });

  test('a view-only library has no Tidy up or +', async () => {
    const h = await inApp('/library', { readOnly: true });
    try {
      await h.until((s) => s?.title === 'Library', 'the page is named');
      const s = await h.now();
      assert.deepEqual(await h.page.locator('.subnav a:visible').allInnerTexts(), ['Games', 'Series', 'Developers']);
      assert.equal(s.tabs.length, 5);
      assert.ok(!s.buttons.some((b) => b.id === 'add'));
    } finally { await h.close(); }
  });

  test('the wide layout has its sidebar instead, and an app without bars keeps the page\'s', async () => {
    let h = await inApp('/library', { viewport: { width: 1024, height: 900 } });
    try { assert.equal(await h.now(), null); } finally { await h.close(); }
    h = await inApp('/library', { bars: false });
    try {
      assert.equal(await h.page.evaluate(() => getComputedStyle(document.querySelector('.tabbar')).visibility), 'visible');
      assert.equal(await h.page.evaluate(() => document.documentElement.classList.contains('native-bars')), false);
    } finally { await h.close(); }
  });
});
