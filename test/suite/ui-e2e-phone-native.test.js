// What makes the iPhone app feel like one: pages slide in and back out with their place kept, iOS's
// own alert answers "are you sure?", and a game touched and held answers the app's menu.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-native.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, PHONE } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser; let guard; let S; let gameId;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
  gameId = S.app.db.prepare("SELECT id FROM games WHERE title = 'ELDEN RING'").get().id;
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

/** The app around the page: `answer` is what its alert says (null: it couldn't show one). */
async function inApp(path, { answer = true, readOnly = false, bridge = true, motion = 'no-preference' } = {}) {
  const h = await openPage(browser, S.origin, { viewport: PHONE, colorScheme: 'light' });
  await h.page.emulateMedia({ reducedMotion: motion });
  await h.page.addInitScript(({ answer, readOnly, bridge }) => {
    window.asked = []; window.moves = [];
    const start = document.startViewTransition?.bind(document);
    if (start) document.startViewTransition = (f) => { window.moves.push(document.documentElement.dataset.slide); return start(f); };
    window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly, server: location.origin, version: '1.1', openSettings() {}, share() {}, haptic() {}, nav() {},
      ...(bridge ? { ask: async (q) => { window.asked.push(q); return answer; }, gameMenu(f) { window.menu = f; } } : {}) });
  }, { answer, readOnly, bridge });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
const still = (page) => page.waitForFunction(() => !document.documentElement.dataset.slide && document.querySelector('#view:not([aria-busy])'));
const game = () => S.app.db.prepare('SELECT favorite, status FROM games WHERE id = ?').get(gameId);

describe('the iPhone app feels native', UI, () => {
  test('a game slides in at its top, and Back slides it away to where you were', async () => {
    const { page, close } = await inApp('/library');
    try {
      await page.evaluate(() => window.scrollTo(0, 520));
      await page.waitForFunction(() => window.scrollY === 520);
      const link = page.locator('#lib-items a[href^="/game/"]').nth(4);
      await link.tap();
      await page.waitForURL('**/game/*');
      await still(page);
      assert.equal(await page.evaluate(() => window.scrollY), 0);
      await page.locator('.top-back').tap();
      await page.waitForURL('**/library');
      await still(page);
      await waitUntil(() => page.evaluate(() => Math.abs(window.scrollY - 520) < 3), { message: 'back where the library was left' });
      assert.deepEqual(await page.evaluate(() => window.moves), ['push', 'pop']);
      assert.equal(await page.locator('.main').count(), 1, 'the page left is gone');
    } finally { await close(); }
  });

  test('Back to a page that loads slowly still ends where you were', async () => {
    const { page, close } = await inApp('/library');
    try {
      await page.evaluate(() => window.scrollTo(0, 520));
      await page.waitForFunction(() => window.scrollY === 520);
      await page.locator('#lib-items a[href^="/game/"]').nth(4).tap();
      await page.waitForURL('**/game/*');
      await still(page);
      await page.route('**/api/v1/**', async (route) => { await new Promise((r) => { setTimeout(r, 350); }); await route.continue(); });
      await page.locator('.top-back').tap();
      await page.waitForURL('**/library');
      await page.waitForSelector('#lib-items a');
      await still(page);
      await waitUntil(() => page.evaluate(() => Math.abs(window.scrollY - 520) < 3), { message: 'back where the library was left' });
    } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }); await close(); }
  });

  test('Back in a long list of sessions ends on the same row', async () => {
    for (const motion of ['no-preference', 'reduce']) {
      const { page, close } = await inApp('/sessions', { motion });
      try {
        // the row in the middle of the screen, far down
        await page.evaluate(async () => { for (let y = 0; y <= 4200; y += 300) { window.scrollTo(0, y); await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }); } });
        await page.waitForTimeout(300);
        const row = () => page.evaluate(() => {
          const a = [...document.querySelectorAll('#view .sess a.ttl')].map((x) => ({ x, r: x.getBoundingClientRect() })).filter(({ r }) => r.height && r.top > 250 && r.top < 700)[0];
          return a && { top: Math.round(a.r.top), at: [...document.querySelectorAll('#view .sess')].indexOf(a.x.closest('.sess')) };
        });
        const was = await row();
        assert.ok(was?.at > 20, 'far down the list');
        await page.evaluate((n) => document.querySelectorAll('#view .sess')[n].querySelector('a.ttl').click(), was.at);
        await page.waitForURL('**/game/*');
        await still(page);
        await page.locator('.top-back').tap();
        await page.waitForURL('**/sessions');
        await still(page);
        await page.waitForTimeout(300);
        const top = await page.evaluate((n) => Math.round(document.querySelectorAll('#view .sess')[n].querySelector('a.ttl').getBoundingClientRect().top), was.at);
        assert.ok(Math.abs(top - was.top) <= 3, `${motion}: was at ${was.top}, now at ${top}`);
      } finally { await close(); }
    }
  });

  test('Back brings the library\'s covers with it, not their placeholders', async () => {
    S.app.db.prepare("UPDATE games SET cover_url = '/icon-192.png'").run();
    const { page, close } = await inApp('/library');
    try {
      await page.waitForFunction(() => document.querySelector('#lib-items img.ok'));
      // what is drawn of the covers in sight at the moment the page starts to slide
      await page.evaluate(() => {
        const start = document.startViewTransition;
        document.startViewTransition = (f) => start(() => f().then(() => {
          const seen = [...document.querySelectorAll(':is(#view, .main.back) img[data-fade]')].filter((i) => { const r = i.getBoundingClientRect(); return r.width && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; });
          window.covers = { seen: seen.length, drawn: seen.filter((i) => getComputedStyle(i).opacity === '1').length };
        }));
      });
      // (a slow machine slides the library's outline in first, with no covers yet: then again)
      let seen = 0; let drawn = 0;
      for (let go = 0; go < 5 && seen < 3; go++) {
        await page.locator('#lib-items a[href^="/game/"]').first().tap();
        await page.waitForURL('**/game/*');
        await still(page);
        await page.locator('.top-back').tap();
        await page.waitForURL('**/library');
        await page.waitForSelector('#lib-items a');
        await still(page);
        ({ seen, drawn } = await page.evaluate(() => window.covers));
      }
      assert.ok(seen > 2, 'covers are in sight');
      assert.equal(drawn, seen);
    } finally { S.app.db.prepare('UPDATE games SET cover_url = NULL').run(); await close(); }
  });

  test('a tab switches at once, and Reduce Motion never slides', async () => {
    let h = await inApp('/');
    try {
      await h.page.locator('.tabbar a[href="/library"]').tap();
      await h.page.waitForURL('**/library');
      await still(h.page);
      assert.deepEqual(await h.page.evaluate(() => window.moves), []);
    } finally { await h.close(); }
    h = await inApp('/library', { motion: 'reduce' });
    try {
      await h.page.locator('#lib-items a[href^="/game/"]').first().tap();
      await h.page.waitForURL('**/game/*');
      await still(h.page);
      assert.deepEqual(await h.page.evaluate(() => window.moves), []);
      assert.equal(await h.page.evaluate(() => window.scrollY), 0);
    } finally { await h.close(); }
  });

  test('two quick taps end on the last page, with nothing left over', async () => {
    const { page, close } = await inApp('/library');
    try {
      await page.evaluate(async (id) => {
        const { navigate } = await import('/app.js');
        navigate(`/game/${id}`); navigate('/achievements');
      }, gameId);
      await still(page);
      await waitUntil(() => page.locator('#view h1').first().textContent().then((t) => /Achievements/.test(t)), { message: 'the last page' });
      assert.equal(await page.locator('.main').count(), 1);
    } finally { await close(); }
  });

  test('are you sure? is the app\'s own alert, in plain words, and the page\'s when there is none', async () => {
    const clear = async (opts) => {
      const h = await inApp('/system', opts);
      await h.page.locator('#log-clear').tap();
      return h;
    };
    let h = await clear({ answer: false });
    try {
      await h.page.waitForFunction(() => window.asked.length === 1);
      const [q] = await h.page.evaluate(() => window.asked);
      assert.equal(q.title, 'Clear the log?');
      assert.equal(q.ok, 'Clear');
      assert.equal(q.danger, true);
      assert.doesNotMatch(q.message, /[<>&]/);
      assert.equal(await h.page.locator('.modal').count(), 0);
    } finally { await h.close(); }
    for (const opts of [{ answer: null }, { bridge: false }]) {
      h = await clear(opts);
      try { await h.page.locator('.modal [data-ok]').waitFor(); } finally { await h.close(); }
    }
  });

  test('touch and hold: the menu says what the game is, changes it, and Undo takes it back', async () => {
    const { page, close } = await inApp('/library');
    const ask = (input) => page.evaluate((i) => window.menu(i), input);
    const undo = async (was) => {
      await page.locator('.toast button', { hasText: 'Undo' }).last().tap();
      await waitUntil(() => JSON.stringify(game()) === JSON.stringify(was), { message: 'as it was' });
    };
    try {
      const was = game();
      const shown = await ask({ action: 'show', id: gameId });
      assert.equal(shown.title, 'ELDEN RING');
      assert.equal(shown.status, was.status);
      assert.equal(shown.canChange, true);
      assert.ok(shown.statuses.some((s) => s.key === 'completed' && s.label === 'Completed (100%)'));
      assert.equal(await ask({ action: 'favorite', id: gameId }), true);
      assert.equal(!!game().favorite, !was.favorite);
      await undo(was);
      await ask({ action: 'show', id: gameId });
      assert.equal(await ask({ action: 'status', id: gameId, value: 'dropped' }), true);
      assert.equal(game().status, 'dropped');
      await undo(was);
      // only the game the menu was opened on, and only a status there is
      assert.equal(await ask({ action: 'favorite', id: gameId + 1 }), false);
      await ask({ action: 'show', id: gameId });
      await ask({ action: 'status', id: gameId, value: 'nonsense' });
      assert.deepEqual(game(), was);
      assert.equal(await ask({ action: 'show', id: 999999 }), null);
    } finally { await close(); }
  });

  test('touch and hold in a read-only library offers no changes', async () => {
    const { page, close } = await inApp('/library', { readOnly: true });
    try {
      const was = game();
      assert.equal((await page.evaluate((id) => window.menu({ action: 'show', id }), gameId)).canChange, false);
      assert.equal(await page.evaluate((id) => window.menu({ action: 'favorite', id }), gameId), false);
      assert.deepEqual(game(), was);
    } finally { await close(); }
  });
});
