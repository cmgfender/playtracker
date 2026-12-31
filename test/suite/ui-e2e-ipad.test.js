// The web UI in the app on an iPad: a sidebar that folds, a trackpad's pointer, the arrow keys, and a
// window that turns or changes size with your place kept.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-ipad.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const LANDSCAPE = { width: 1210, height: 834 };
const PORTRAIT = { width: 834, height: 1210 };
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

async function iPad(path, viewport = LANDSCAPE, { app = true } = {}) {
  const h = await openPage(browser, S.origin, { viewport, phone: app, colorScheme: 'light', reducedMotion: 'reduce', userAgent: app ? IPAD : undefined });
  if (app) await h.page.addInitScript(() => {
    window.vestigoApp = Object.freeze({ mode: 'server', demo: false, keys: true, server: location.origin, version: '1.3', openSettings() {}, share() {}, haptic() {}, nav() {},
      bars(f) { window.fromApp = f; }, barState(s) { window.bars = s; }, pullToRefresh() {} });
    // (WebKit doesn't hold a page's place by itself, as Chromium does)
    document.addEventListener('DOMContentLoaded', () => { document.head.insertAdjacentHTML('beforeend', '<style>* { overflow-anchor: none !important }</style>'); });
  });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}

describe('the app on an iPad', UI, () => {
  test('the sidebar folds to a strip that still names every place, and stays folded', async () => {
    const h = await iPad('/library');
    const { page } = h;
    try {
      const main = () => page.evaluate(() => Math.round(document.querySelector('#view').getBoundingClientRect().left));
      const wide = await main();
      const fold = page.locator('.side-fold');
      assert.equal(await fold.getAttribute('aria-label'), 'Hide sidebar');
      await fold.tap();
      await waitUntil(async () => await main() <= wide - 140, { message: 'the page gets the room' });
      assert.equal(await fold.getAttribute('aria-label'), 'Show sidebar');
      assert.equal(await fold.getAttribute('aria-expanded'), 'false');
      const cut = await page.evaluate(() => [...document.querySelectorAll('.side :is(.nav-link, .btn, .side-search)')].filter((e) => {
        const r = e.getBoundingClientRect(); const s = document.querySelector('.side').getBoundingClientRect();
        return r.height < 44 || r.left < s.left || r.right > s.right || e.scrollWidth > e.clientWidth + 1;
      }).map((e) => e.textContent.trim()));
      assert.deepEqual(cut, []);
      assert.match(await page.locator('.side-nav').innerText(), /Today\s+Library\s+Trophies\s+Activity\s+You/);
      await page.reload();
      await waitView(page);
      assert.equal(await page.locator('.side-fold').getAttribute('aria-label'), 'Show sidebar');
      await page.locator('.side-fold').tap();
      await waitUntil(async () => await main() === wide, { message: 'and it opens again' });
    } finally { await h.close(); }
  });

  test('a browser has no fold button', async () => {
    const h = await iPad('/', LANDSCAPE, { app: false });
    try { assert.equal(await h.page.locator('.side-fold').count(), 0); } finally { await h.close(); }
  });

  test('hover follows a trackpad\'s pointer, and a touch ends it', async () => {
    const h = await iPad('/');
    const { page } = h;
    try {
      const ground = () => page.evaluate(() => getComputedStyle(document.querySelector('.side-nav [data-nav="/milestones"]')).backgroundColor);
      const plain = await ground();
      const box = await page.locator('.side-nav [data-nav="/milestones"]').boundingBox();
      await page.mouse.move(box.x + 20, box.y + 12);
      await page.mouse.move(box.x + 24, box.y + 14);
      await waitUntil(async () => await ground() !== plain, { message: 'the row under the pointer lights up' });
      assert.ok(await page.locator('.side-search kbd').isVisible(), 'and the search field names its key');
      await page.touchscreen.tap(900, 12);
      await waitUntil(async () => await ground() === plain, { message: 'a finger leaves nothing lit' });
    } finally { await h.close(); }
  });

  test('turning the iPad keeps the game you were looking at on screen, and turning back puts it where it was', async () => {
    const h = await iPad('/sessions', PORTRAIT);
    const { page } = h;
    try {
      await page.evaluate(() => scrollTo(0, 1500));
      await page.waitForTimeout(400);
      const at = () => page.evaluate(() => Math.round(window.row.getBoundingClientRect().top));
      await page.evaluate(() => { window.row = [...document.querySelectorAll('#view .sess')].find((e) => e.getBoundingClientRect().top > 200); });
      const was = await at();
      await page.setViewportSize(LANDSCAPE);
      await page.waitForTimeout(900);
      const turned = await at();
      assert.ok(turned > 0 && turned < 400, `still near the top: ${was} -> ${turned}`);
      await page.setViewportSize({ width: 620, height: 834 });
      await page.waitForTimeout(900);
      await page.setViewportSize(PORTRAIT);
      await page.waitForTimeout(900);
      assert.ok(Math.abs(await at() - was) <= 4, `back where it was: ${was} -> ${await at()}`);
    } finally { await h.close(); }
  });

  test('a window dragged to a phone\'s width and back moves the section\'s tabs with it', async () => {
    const h = await iPad('/library', PORTRAIT);
    const { page } = h;
    try {
      const under = () => page.evaluate(() => !!document.querySelector('#view .page-h .subnav'));
      assert.equal(await under(), false);
      await page.setViewportSize({ width: 400, height: 834 });
      await waitUntil(under, { message: 'under the title, as on a phone' });
      await page.setViewportSize(LANDSCAPE);
      await waitUntil(async () => !await under(), { message: 'above it again' });
      assert.equal(await page.locator('#view .subnav').count(), 1);
    } finally { await h.close(); }
  });

  test('a page opened from the sidebar keeps its own tab lit when the window is made narrow', async () => {
    const h = await iPad('/', LANDSCAPE);
    const { page } = h;
    try {
      const lit = () => page.evaluate(() => window.bars?.tabs.filter((t) => t.active).map((t) => t.id));
      for (const [path, tab] of [['/library', ['/library']], ['/stats', ['/stats']], ['/settings', []], ['/', ['/']]]) {
        await page.setViewportSize(LANDSCAPE);
        await page.locator(`.side a[data-nav="${path}"]`).click();
        await page.waitForURL((url) => url.pathname === path); // (Activity adds its range to the address)
        await waitView(page);
        await page.setViewportSize({ width: 400, height: 834 });
        await waitUntil(async () => JSON.stringify(await lit()) === JSON.stringify(tab), { message: `${path}: ${JSON.stringify(await lit())}` });
      }
      assert.equal(await page.evaluate(() => window.bars.back), null, 'and nothing to go back to');
    } finally { await h.close(); }
  });

  test('the arrow keys walk the covers, from the search field and back to it', async () => {
    const h = await iPad('/library');
    const { page } = h;
    try {
      const on = () => page.evaluate(() => [...document.querySelectorAll('#lib-items [data-game]')].indexOf(document.activeElement));
      const across = await page.evaluate(() => { const t = [...document.querySelectorAll('#lib-items [data-game]')]; return t.findIndex((x) => x.offsetTop > t[0].offsetTop); });
      assert.ok(across > 2);
      await page.focus('#lib-q');
      for (const [key, want] of [['ArrowDown', 0], ['ArrowRight', 1], ['ArrowDown', 1 + across], ['ArrowLeft', across], ['ArrowUp', 0], ['ArrowUp', -1]]) {
        await page.keyboard.press(key);
        assert.equal(await on(), want, key);
      }
      assert.equal(await page.evaluate(() => document.activeElement.id), 'lib-q');
    } finally { await h.close(); }
  });

  test('the list of shortcuts names the app\'s own keys', async () => {
    const h = await iPad('/');
    try {
      await h.page.keyboard.press('?');
      const words = await h.page.locator('.modal .keys').innerText();
      for (const what of ['Search games, pages and actions', 'Show or hide the sidebar', 'Settings']) assert.ok(words.includes(what), what);
    } finally { await h.close(); }
  });

  test('nothing runs off any window size, folded or not', async () => {
    const h = await iPad('/');
    const { page } = h;
    const wrong = [];
    try {
      const game = await page.evaluate(async () => (await (await fetch('/api/v1/games?limit=1')).json()).items[0].id);
      for (const path of ['/', '/library', '/stats', `/game/${game}`]) {
        await page.goto(`${S.origin}${path}`);
        await waitView(page);
        for (const width of [375, 507, 610, 639, 678, 744, 834, 861, 981, 1032, 1210, 1376]) {
          for (const folded of width > 860 ? [false, true] : [false]) {
            await page.evaluate((f) => document.documentElement.classList.toggle('side-folded', f), folded);
            await page.setViewportSize({ width, height: 834 });
            await page.waitForTimeout(60);
            const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
            if (over > 0) wrong.push(`${path} at ${width}${folded ? ' folded' : ''}: ${over}px over`);
            if (path.startsWith('/game/') && width > 600) {
              const rows = await page.evaluate(() => { const y = (s) => document.querySelector(s)?.getBoundingClientRect().top; return [y('.hero-act .pop-wrap'), y('.hero-act #g-fav')]; });
              if (Math.abs(rows[0] - rows[1]) > 4) wrong.push(`${path} at ${width}: the More button is on a line of its own`);
            }
          }
        }
      }
      assert.deepEqual(wrong, []);
    } finally { await h.close(); }
  });
});
