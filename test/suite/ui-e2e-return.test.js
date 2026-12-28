// A page left open says what was true when you left. With a server, an app opened again the next morning
// still showed yesterday's hours as today's until you went to another page.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-return.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, PHONE } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const MIN = 60_000;
// The page's clock starts now, but not in the day's last minutes: a test that lets a few pass would end on another day.
const start = () => Math.min(Date.now(), new Date().setHours(23, 50, 0, 0));
let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

// open a page, leave it, let time pass, come back; `away` runs while it is out of sight
async function leaveAndReturn(path, ms, { away, ready = () => {} } = {}) {
  const h = await openPage(browser, S.origin, { viewport: PHONE });
  const { page } = h;
  await page.clock.install({ time: start() });
  await page.goto(S.origin + path); await waitView(page);
  await page.waitForLoadState('networkidle');
  await ready(page);
  await page.evaluate(() => {
    window.left = document.querySelector('#view');
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await away?.(page);
  const asked = [];
  // (always asked for: the sample's timer, and the page itself, to see whether the server was updated)
  page.on('request', (r) => { const p = new URL(r.url()).pathname; if (p !== '/api/v1/timer' && p !== '/') asked.push(p); });
  await page.clock.setSystemTime(start() + ms);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  return { ...h, asked, kept: () => page.evaluate(() => window.left === document.querySelector('#view')) };
}
const settled = (page) => page.waitForTimeout(700);

describe('coming back to a page left open', UI, () => {
  test('Today shows what was played while you were away', async () => {
    const game = S.app.db.prepare('SELECT id, title FROM games WHERE hidden = 0 ORDER BY id LIMIT 1').get();
    const h = await leaveAndReturn('/', 45 * MIN, {
      away: async (page) => { const r = await page.request.post(`${S.origin}/api/v1/sessions`, { data: { game_id: game.id, minutes: 1 }, headers: { Origin: S.origin } }); assert.equal(r.ok(), true, await r.text()); },
    });
    try {
      await h.page.waitForFunction(() => window.left !== document.querySelector('#view'));
      await waitView(h.page);
      assert.ok(h.asked.includes('/api/v1/summary'), 'the numbers are asked for again');
    } finally { await h.close(); }
  });

  test('a short look elsewhere changes nothing and asks for nothing', async () => {
    const h = await leaveAndReturn('/', 2 * MIN);
    try {
      await settled(h.page);
      assert.equal(await h.kept(), true);
      assert.deepEqual(h.asked, []);
    } finally { await h.close(); }
  });

  for (const [what, path, ready] of [
    ['an open sheet', '/', async (page) => { await page.evaluate(() => import('/app.js').then((m) => m.modal({ title: 'Open', body: '<p>Still here</p>' }))); }],
    ['sessions being picked', '/sessions', async (page) => { await page.evaluate(() => document.querySelector('#s-bulk').classList.remove('hide')); }],
    ['another kind of page', '/settings', undefined],
  ]) {
    test(`${what} stays as it is, even on a new day`, async () => {
      const h = await leaveAndReturn(path, 26 * 60 * MIN, { ready });
      try {
        await settled(h.page);
        assert.equal(await h.kept(), true);
        assert.deepEqual(h.asked, []);
      } finally { await h.close(); }
    });
  }

  test('Activity turns over to the new day', async () => {
    const h = await leaveAndReturn('/stats', 26 * 60 * MIN);
    try {
      await h.page.waitForFunction(() => window.left !== document.querySelector('#view'));
    } finally { await h.close(); }
  });

  test('a server that does not answer leaves the page readable', async () => {
    const h = await leaveAndReturn('/', 45 * MIN, { away: (page) => page.route('**/api/**', (r) => r.abort()) });
    try {
      await settled(h.page);
      assert.equal(await h.kept(), true);
      assert.ok(h.asked.every((p) => p === '/api/v1/auth/status'), h.asked.join(' '));
      assert.equal(await h.page.locator('#view .empty').count(), 0);
    } finally { await h.close(); }
  });

  // a page that is never out of sight, and then it is another day
  async function stayOpen(path, origin = S.origin) {
    const h = await openPage(browser, origin, { viewport: PHONE });
    await h.page.clock.install({ time: start() });
    await h.page.goto(origin + path); await waitView(h.page);
    await h.page.waitForLoadState('networkidle');
    await h.page.evaluate(() => { window.left = document.querySelector('#view'); });
    return { ...h, kept: () => h.page.evaluate(() => window.left === document.querySelector('#view')) };
  }
  // (noon: 26 hours from 10 in the evening is just before the midnight after)
  const nextDay = (page) => page.clock.setSystemTime(new Date(start() + 24 * 60 * MIN).setHours(12, 0, 0, 0));
  const turned = (page) => page.waitForFunction(() => window.left !== document.querySelector('#view'), null, { timeout: 5000 });

  test('a page that stays open past midnight turns over by itself, once', async () => {
    const h = await stayOpen('/sessions');
    try {
      await h.page.clock.runFor(3 * MIN);
      await settled(h.page);
      assert.equal(await h.kept(), true, 'the same day: nothing happens');
      await nextDay(h.page);
      await h.page.clock.runFor(MIN + 1000);
      await turned(h.page);
      await waitView(h.page);
      await h.page.evaluate(() => { window.left = document.querySelector('#view'); });
      await h.page.clock.runFor(3 * MIN);
      await settled(h.page);
      assert.equal(await h.kept(), true, 'once');
    } finally { await h.close(); }
  });

  test('past midnight, a server that was asleep is asked again, and words being typed stay', async () => {
    const h = await stayOpen('/sessions');
    try {
      await h.page.route('**/api/**', (r) => r.abort());
      await nextDay(h.page);
      await h.page.clock.runFor(MIN + 1000);
      await settled(h.page);
      assert.equal(await h.kept(), true, 'no answer: the page stays');
      await h.page.unroute('**/api/**');
      await h.page.evaluate(() => document.querySelector('#view input').focus());
      await h.page.clock.runFor(MIN);
      await settled(h.page);
      assert.equal(await h.kept(), true, 'someone is typing');
      await h.page.evaluate(() => document.activeElement.blur());
      await h.page.clock.runFor(MIN);
      await turned(h.page);
    } finally { await h.close(); }
  });

  test('On this iPhone, every page that says Today turns over after the check on a new day', async () => {
    const own = await startApp({ runtime: 'ios' });
    seedDemo(own.app.db);
    try {
      for (const path of ['/sessions', '/stats', '/you']) {
        const h = await stayOpen(path, own.origin);
        const check = () => h.page.evaluate(() => { document.dispatchEvent(new Event('vestigo-device-check')); });
        try {
          await check();
          await settled(h.page);
          assert.equal(await h.kept(), true, path + ': the same day');
          await nextDay(h.page);
          await check();
          await turned(h.page).catch(() => { throw new Error(path + ' still shows yesterday'); });
        } finally { await h.close(); }
      }
    } finally { own.close(); }
  });
});
