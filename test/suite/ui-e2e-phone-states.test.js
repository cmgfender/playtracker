// The iPhone app when there is nothing to show, something fails, a search is on, or the phone lies on its side.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-states.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, PHONE } from './helpers/ui-e2e-harness.js';

let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

async function open(path, { app = true, width = PHONE.width, height = PHONE.height, before: first } = {}) {
  const h = await openPage(browser, S.origin, { viewport: { width, height }, phone: true, colorScheme: 'light' });
  if (app) await h.page.addInitScript(() => {
    window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.2', openSettings() {}, share() {}, haptic() {}, nav() {} });
  });
  await first?.(h.page);
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
const fail = (page, what) => page.route(what, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full"}' }));

describe('the iPhone app, when a page is not at its best', { skip: skipReason || false }, () => {
  test('a search that finds nothing says what was searched for, and offers to clear the search', async () => {
    const { page } = await open('/library');
    await page.locator('#lib-q').fill('zzqx');
    const empty = page.locator('#lib-items .empty');
    await empty.waitFor();
    assert.equal(await empty.locator('p').innerText(), 'No game in your library fits “zzqx”.');
    await empty.getByRole('button', { name: 'Clear search', exact: true }).click();
    await page.locator('#lib-items .tile').first().waitFor();
    assert.equal(await page.locator('#lib-q').inputValue(), '');
    await page.context().close();
  });

  test('settings that fail to load leave the look of last time, now and at the next launch', async () => {
    const { page } = await open('/library');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    await fail(page, '**/api/v1/settings');
    await page.reload();
    await waitView(page);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    assert.equal(await page.evaluate(() => localStorage.getItem('pt-theme')), 'light');
    await page.context().close();
  });

  test('a game that does not open is called Game in the bar, not Today', async () => {
    const { id } = S.app.db.prepare('SELECT id FROM games LIMIT 1').get();
    const { page } = await open('/more', { before: (p) => fail(p, `**/api/v1/games/${id}*`) });
    await page.evaluate((to) => { const a = document.createElement('a'); a.href = to; a.dataset.link = ''; document.querySelector('#view').append(a); a.click(); }, `/game/${id}`);
    await page.getByRole('heading', { name: 'Something went wrong' }).waitFor();
    assert.match(await page.title(), /^Game · /);
    assert.equal(await page.locator('.topbar .top-title').textContent(), 'Game');
    await page.context().close();
  });

  test('scrolling the results puts the keyboard away and keeps the words; a tap on a result does not', async () => {
    const { page } = await open('/library');
    await page.locator('#lib-q').fill('e');
    await page.locator('#lib-items .tile').first().waitFor();
    const drag = (dy) => page.evaluate((by) => {
      const el = document.querySelector('#lib-items .tile');
      const at = (type, y) => { const t = new Touch({ identifier: 1, target: el, clientX: 100, clientY: y }); el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [t], changedTouches: [t] })); };
      at('touchstart', 500); at('touchmove', 500 + by); at('touchend', 500 + by);
      return document.activeElement?.id;
    }, dy);
    await page.locator('#lib-q').focus();
    assert.equal(await drag(-4), 'lib-q');
    assert.notEqual(await drag(-60), 'lib-q');
    assert.equal(await page.locator('#lib-q').inputValue(), 'e');
    await page.context().close();
  });

  test('on its side the tabs stay under the page’s name, with its buttons beside it', async () => {
    for (const path of ['/library', '/sessions', '/you', '/milestones', '/wrapped/2026']) {
      const { page } = await open(path, { width: 852, height: 393 });
      const box = await page.evaluate(() => {
        const r = (s) => document.querySelector(s)?.getBoundingClientRect();
        const h = r('#view h1'); const t = r('#view .subnav .chips'); const a = r('#view .h-acts');
        return { h: h.bottom, t: t.top, wide: t.width, acts: a ? a.top < h.bottom && a.bottom > h.top : true, over: document.documentElement.scrollWidth - innerWidth };
      });
      assert.ok(box.t >= box.h, `${path}: tabs under the name`);
      assert.ok(box.wide <= 420, `${path}: ${box.wide}`);
      assert.ok(box.acts, `${path}: buttons beside the name`);
      assert.ok(box.over <= 0, `${path}: ${box.over} px too wide`);
      await page.context().close();
    }
  });

  test('nothing to show is a plain gray symbol in the app; the website keeps its tile', async () => {
    const look = async (app) => {
      const { page } = await open('/sessions', { app });
      await page.locator('#s-q').fill('zzqx');
      await waitUntil(() => page.locator('#s-list .empty').count(), { message: 'the empty list' });
      const out = await page.evaluate(() => ({ tile: getComputedStyle(document.querySelector('.empty .em-ic')).backgroundImage, card: getComputedStyle(document.querySelector('#s-list').closest('.card')).backgroundColor }));
      await page.context().close();
      return out;
    };
    assert.deepEqual(await look(true), { tile: 'none', card: 'rgba(0, 0, 0, 0)' });
    assert.match((await look(false)).tile, /gradient/);
  });

  test('Settings: every group keeps its distance from the one above, with a title or without', async () => {
    const { page } = await open('/settings');
    const cards = page.locator('.set-group > .card');
    await waitUntil(async () => await cards.count() > 3, { message: 'the settings groups' });
    assert.ok(await page.locator('.set-group:not([aria-labelledby])').count(), 'the app has a group without a title');
    const gaps = await cards.evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r, i, all) => (i ? r.top - all[i - 1].bottom : 99)));
    assert.ok(gaps.every((g) => g >= 10), `gaps: ${gaps.map(Math.round)}`);
    await page.context().close();
  });
});
