// Insights draws its sections as you come to them, and they are taller than the grey boxes that hold their
// place. Nothing you read, tap or come back to may move because of that.
// Run: node --test test/suite/ui-e2e-insights-place.test.js
import { before, after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const PHONE = { width: 390, height: 780 };
const DESKTOP = { width: 1200, height: 800 };
let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await S?.close(); await browser?.close(); guard?.restore(); });

async function open(viewport, { app = false, motion = false, path = '/insights' } = {}) {
  const h = await openPage(browser, S.origin, { viewport, reducedMotion: motion ? 'no-preference' : 'reduce' });
  if (app) await h.page.addInitScript(() => { window.vestigoApp = { mode: 'server', nav() {}, haptic() {}, openSettings() {} }; });
  await h.page.goto(S.origin + path);
  await waitView(h.page);
  return h;
}
/** Resolves once every section near the screen is drawn and nothing has moved for a while. */
const settled = (page) => page.evaluate(async () => {
  for (let last = '', same = 0; same < 4;) {
    await new Promise((ok) => { setTimeout(ok, 80); });
    const waiting = [...document.querySelectorAll('#view .ins-ph')].some((e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
    const now = `${Math.round(scrollY)} ${document.documentElement.scrollHeight}`;
    same = now === last && !waiting ? same + 1 : 0;
    last = now;
  }
});
const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 2, `${what}: ${a}, was ${b}`);

describe('Insights stays put', UI, () => {
  for (const [name, viewport, app] of [['in the app', PHONE, true], ['in a browser', DESKTOP, false]]) {
    test(`Back ${name}: the same card at the same height, wherever you were`, UI, async () => {
      const h = await open(viewport, { app });
      const { page } = h;
      try {
        for (const id of ['what', 'style', 'records', 'library']) {
          await page.goto(`${S.origin}/insights`);
          await waitView(page);
          for (const s of await page.locator('#view [data-sec]').all()) { // down to it as a finger would, drawing each on the way
            await s.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 100));
            await settled(page);
            if (await s.getAttribute('data-sec') === id) break;
          }
          await page.evaluate(() => window.scrollBy(0, 260));
          await settled(page);
          const where = () => page.locator(`#ins-${id}`).evaluate((el) => Math.round(el.getBoundingClientRect().top));
          const was = await where();
          const asked = [];
          const listen = (r) => { if (r.url().includes('/api/v1/stats/')) asked.push(new URL(r.url()).pathname); };
          await page.evaluate(async () => { (await import('/app.js')).navigate('/milestones'); });
          await page.waitForFunction(() => location.pathname === '/milestones');
          await waitView(page);
          page.on('request', listen);
          await page.evaluate(() => history.back());
          await page.waitForFunction(() => location.pathname === '/insights');
          await waitView(page);
          await settled(page);
          page.off('request', listen);
          near(await where(), was, `${id}, back`);
          if (id === 'library') assert.ok(!asked.includes('/api/v1/stats/punchcard'), `the first sections wait until you come to them: ${asked}`);
        }
        assert.deepEqual(h.rec.pageErrors, []);
      } finally { await h.close(); }
    });
  }

  for (const [name, viewport, motion] of [['a phone', PHONE, true], ['a phone, less motion', PHONE, false], ['a desktop', DESKTOP, true]]) {
    test(`every section button lands on its section • ${name}`, UI, async () => {
      const h = await open(viewport, { motion });
      const { page } = h;
      try {
        const ids = await page.locator('[data-jump]').evaluateAll((all) => all.map((b) => b.dataset.jump));
        assert.ok(ids.length >= 7, ids.join());
        const tops = [];
        for (const id of ids) {
          await page.goto(`${S.origin}/insights`);
          await waitView(page);
          await settled(page);
          await page.locator(`[data-jump="${id}"]`).evaluate((b) => b.click());
          await page.waitForFunction((i) => !document.querySelector(`#ins-${i} .ins-ph`), id);
          await page.waitForTimeout(motion ? 700 : 200);
          await settled(page);
          tops.push(await page.locator(`#ins-h-${id}`).evaluate((el) => Math.round(el.getBoundingClientRect().top)));
          assert.equal(await page.evaluate(() => document.activeElement?.id), `ins-h-${id}`);
        }
        for (const [i, top] of tops.entries()) near(top, tops[1], ids[i]);
      } finally { await h.close(); }
    });
  }

  test('a section button on a busy computer: the scroll there ends at the section, not past it', UI, async () => {
    const h = await open(DESKTOP, { motion: true });
    const { page } = h;
    try {
      await settled(page);
      const heading = () => page.locator('#ins-h-findings').evaluate((el) => Math.round(el.getBoundingClientRect().top));
      const from = await heading();
      await page.evaluate(() => { // the page is held up for longer than the scroll is waited for, again and again
        document.querySelector('[data-jump="findings"]').click();
        let n = 0;
        const busy = () => { const t = performance.now(); while (performance.now() - t < 145); if (++n < 12) setTimeout(busy, 0); else window.calm = true; };
        busy();
      });
      await page.waitForFunction(() => window.calm);
      await page.waitForTimeout(700);
      await settled(page);
      const top = await heading();
      assert.ok(top < from && top >= 0, `the heading is in sight: ${top}, was ${from}`);
      await page.locator('[data-jump="findings"]').evaluate((b) => b.click());
      await page.waitForTimeout(700);
      await settled(page);
      near(top, await heading(), 'the same place as on a quiet one');
    } finally { await h.close(); }
  });

  test('a page scrolled by hand on the way to a section is left where the hand put it', UI, async () => {
    const h = await open(DESKTOP);
    const { page } = h;
    try {
      await page.route('**/api/v1/stats/library*', async (route) => { await new Promise((go) => { setTimeout(go, 900); }); await route.continue(); });
      await page.locator('[data-jump="library"]').click();
      await page.waitForTimeout(400);
      await page.mouse.move(600, 500);
      await page.mouse.wheel(0, -500);
      await page.waitForTimeout(200);
      const heading = () => page.locator('#ins-h-library').evaluate((el) => Math.round(el.getBoundingClientRect().top));
      const mine = await heading();
      await page.waitForFunction(() => !document.querySelector('#ins-library .ins-ph'));
      await settled(page);
      near(await heading(), mine, 'the heading');
    } finally { await h.close(); }
  });

  test('scrolling up to sections not drawn yet: what you are reading does not jump', UI, async () => {
    const h = await open(PHONE);
    const { page } = h;
    try {
      await settled(page);
      await page.locator('[data-jump="library"]').evaluate((b) => b.click());
      await settled(page);
      assert.ok(await page.locator('#view .ins-ph').count(), 'some sections were passed without being drawn');
      for (let i = 0; i < 60 && await page.evaluate(() => scrollY > 300); i++) {
        const moved = await page.evaluate(async () => {
          const e = document.elementFromPoint(innerWidth / 2, innerHeight - 200);
          const was = e.getBoundingClientRect().top; const y = scrollY;
          window.scrollBy(0, -250);
          const by = y - scrollY;
          await new Promise((ok) => { setTimeout(ok, 90); });
          return e.isConnected ? Math.abs(e.getBoundingClientRect().top - was - by) : 0;
        });
        assert.ok(moved <= 2, `step ${i}: ${moved} px`);
      }
      assert.equal(await page.locator('#view .ins-ph').count(), 0, 'all of them are drawn by now');
    } finally { await h.close(); }
  });

  test('a filter keeps the way back', UI, async () => {
    const h = await open(PHONE, { app: true, path: '/you' });
    const { page } = h;
    try {
      await page.evaluate(async () => { (await import('/app.js')).navigate('/insights'); });
      await page.waitForFunction(() => location.pathname === '/insights');
      await waitView(page);
      const trail = () => page.evaluate(() => [history.state?.n, history.state?.tab]);
      const was = await trail();
      assert.equal(was[0], 1);
      await page.locator('#in-range [data-r="90d"]').click();
      await page.waitForFunction(() => location.search.includes('range=90d'));
      assert.deepEqual(await trail(), was);
    } finally { await h.close(); }
  });
});
