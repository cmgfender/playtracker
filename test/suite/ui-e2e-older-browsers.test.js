import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, DESKTOP, openPage, skipReason, startApp, waitView } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false, timeout: 60000 };

// An iPad that stops at iPadOS 15, Safari on macOS Mojave, Chrome from 2021: what they lack is taken from
// today's Chromium before the page starts.
describe('Older browsers', UI, () => {
  let S; let browser;
  before(async () => {
    S = await startApp();
    browser = await chromium.launch();
    const day = (n) => new Date(Date.now() - n * 86_400_000);
    for (const [i, title] of ['Amber Harbor', 'Quiet Signal'].entries()) {
      const g = await S.ok('/games', { method: 'POST', body: { title } });
      for (let n = 1; n < 6; n++) await S.ok('/sessions', { method: 'POST', body: { game_id: g.id, minutes: 40 + i, ended_at: day(n * 3 + i).toISOString() } });
    }
  });
  after(async () => { await browser?.close(); S?.close(); });

  const older = async (take) => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP, reducedMotion: 'reduce', serviceWorkers: 'block', colorScheme: 'light' });
    await h.page.addInitScript(take);
    return h;
  };

  test('every main page opens without Array.at and Object.hasOwn', UI, async () => {
    const h = await older(() => { delete Array.prototype.at; delete String.prototype.at; delete Object.getPrototypeOf(Int8Array).prototype.at; delete Object.hasOwn; });
    try {
      for (const path of ['/', '/library', '/milestones', '/stats', '/insights', `/wrapped/${new Date().getFullYear()}`, '/legends', '/librarian', '/settings', '/game/1']) {
        await h.page.goto(S.origin + path); await waitView(h.page);
        assert.doesNotMatch(await h.page.locator('#view').innerText(), /Something went wrong|Couldn’t load/, path);
      }
      assert.deepEqual(await h.page.evaluate(() => [[1, 2, 3].at(-1), [1].at(4) === undefined, 'abc'.at(1), Object.hasOwn({ a: 1 }, 'a'), Object.hasOwn({}, 'toString'), Object.keys(Array.prototype).length]),
        [3, true, 'b', true, false, 0]);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  test('without color-mix() the page keeps its colors, and changes them with the theme', UI, async () => {
    const h = await older(() => { const own = CSS.supports.bind(CSS); CSS.supports = (...a) => !a.join(' ').includes('color-mix') && own(...a); });
    try {
      await h.page.goto(`${S.origin}/stats?range=all`); await waitView(h.page);
      await h.page.waitForSelector('head style', { state: 'attached' });
      const css = () => h.page.evaluate(() => [...document.querySelectorAll('head style')].map((x) => x.textContent).join('\n'));
      const light = await css();
      assert.match(light, /\.wcard\.g1/); assert.doesNotMatch(light, /color-mix\(/);
      await h.page.waitForSelector('#view .chart svg');
      assert.equal(await h.page.evaluate(() => [...document.querySelectorAll('#view .chart svg')].filter((x) => x.outerHTML.includes('color-mix')).length), 0, 'charts too');
      await h.page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
      await h.page.waitForFunction((was) => [...document.querySelectorAll('head style')].map((x) => x.textContent).join('\n') !== was, light);
    } finally { await h.close(); }
  });

  test('a browser that cannot read the scripts is told so', UI, async () => {
    const h = await older(() => { delete Promise.any; });
    try {
      await h.page.route(/\/app\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: 'let = = ;' }));
      await h.page.goto(S.origin);
      assert.match(await h.page.locator('#app').innerText(), /This browser is too old for Vestigo\s+Update it, or open this page in a newer/);
    } finally { await h.close(); }
  });
});
