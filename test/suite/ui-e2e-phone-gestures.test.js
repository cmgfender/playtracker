// Gestures and haptics in the iPhone app: stars rated by sliding, a session held for its menu, what a held
// game offers, sharing with a picture, a game dragged out by name, and a file dropped on Import.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-gestures.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, PHONE } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const NEW = ['selection', 'light', 'medium', 'rigid', 'success', 'warning', 'error', 'ready'];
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

/** `now`: the app of this version; else one from before it, with four haptics and no pictures to share. */
async function inApp(path, { now = true, readOnly = false, pick = null } = {}) {
  const h = await openPage(browser, S.origin, { viewport: PHONE, colorScheme: 'light' });
  await h.page.addInitScript(({ now, readOnly, pick, NEW }) => {
    Object.assign(window, { felt: [], shared: [], menus: [] });
    window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly, server: location.origin, version: '1.3', openSettings() {}, nav() {},
      share(x) { window.shared.push(x); }, haptic(k) { window.felt.push(k); }, gameMenu(f) { window.menu = f; },
      menu: async (spec, run) => { window.menus.push(spec); if (pick) await run(pick); return true; },
      ...(now ? { haptics: NEW, sharesPictures: true } : {}) });
  }, { now, readOnly, pick, NEW });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  const cdp = await h.page.context().newCDPSession(h.page);
  const touch = (type, points = []) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y]) => ({ x, y })) });
  return { ...h, touch };
}
const middle = async (loc) => { await loc.scrollIntoViewIfNeeded(); const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const rating = () => S.app.db.prepare('SELECT rating FROM games WHERE id = ?').get(gameId).rating;

describe('touches in the iPhone app', UI, () => {
  test('a finger slid along the stars rates by the one it is lifted from', async () => {
    S.app.db.prepare('UPDATE games SET rating = NULL WHERE id = ?').run(gameId);
    const { page, touch, close } = await inApp(`/game/${gameId}`);
    try {
      const star = (n) => middle(page.locator('#g-stars button').nth(n - 1));
      const slide = async (from, to, end = 'touchEnd') => {
        const a = await star(from); const b = await star(to);
        await touch('touchStart', [a]);
        for (let i = 1; i <= 8; i++) await touch('touchMove', [[a[0] + (b[0] - a[0]) * i / 8, a[1]]]);
        const lit = await page.locator('#g-stars button.on').count();
        await touch(end);
        return lit;
      };
      await page.evaluate(() => { window.felt.length = 0; });
      assert.equal(await slide(1, 4), 4, 'filled as the finger goes');
      await waitUntil(() => rating() === 8, { message: 'four stars' });
      const felt = await page.evaluate(() => window.felt);
      assert.equal(felt[0], 'ready');
      assert.ok(felt.filter((k) => k === 'selection').length >= 3, felt.join());
      // back to where it is already: stays, where a tap would clear it
      await slide(1, 4);
      await page.waitForTimeout(300);
      assert.equal(rating(), 8);
      // taken away by the system: as it was
      await slide(1, 2, 'touchCancel');
      assert.equal(await page.locator('#g-stars button.on').count(), 4);
      assert.equal(rating(), 8);
      const at = await star(4);
      await touch('touchStart', [at]); await touch('touchEnd');
      await waitUntil(() => rating() === null, { message: 'a tap on it still clears it' });
    } finally { await close(); }
  });

  test('a session held on its game\'s page has a menu; one that is scrolled has none', async () => {
    const { page, touch, close } = await inApp(`/game/${gameId}`, { pick: 'session-edit' });
    try {
      const at = await middle(page.locator('#view .sess:has([data-edit-session]) .amt').first());
      await touch('touchStart', [at]); await touch('touchMove', [[at[0], at[1] - 30]]);
      await page.waitForTimeout(600);
      await touch('touchEnd');
      assert.equal(await page.evaluate(() => window.menus.length), 0);
      await page.waitForTimeout(200);
      const again = await middle(page.locator('#view .sess:has([data-edit-session]) .amt').first());
      await touch('touchStart', [again]);
      await page.waitForFunction(() => window.menus.length === 1);
      await touch('touchEnd');
      const [spec] = await page.evaluate(() => window.menus);
      assert.deepEqual(spec.items.map((i) => i.id), ['session-edit', 'session-remove']);
      assert.match(spec.items[1].title, /^(Remove|Delete) session…$/);
      assert.ok(await page.evaluate(() => window.felt.includes('medium')));
      await page.locator('.modal').waitFor();
      assert.equal(await page.locator('.held-row').count(), 0);
    } finally { await close(); }
  });

  test('a held game says what it is, and a session\'s has the session\'s actions too', async () => {
    const { page, touch, close } = await inApp('/sessions');
    try {
      await page.waitForFunction(() => window.menu);
      const link = page.locator('#view .sess:has([data-edit-session]) a.ttl').first();
      const id = Number((await link.getAttribute('href')).split('/').pop());
      await page.evaluate(() => window.menu({ action: 'show', id: 1 })); // (the menu's file is here)
      const ask = (input) => page.evaluate((i) => window.menu(i), input);
      await touch('touchStart', [await middle(link)]);
      const shown = await ask({ action: 'show', id });
      await touch('touchCancel');
      assert.match(shown.line, /\d.*Played/);
      assert.ok(shown.where && Number.isFinite(shown.hue));
      assert.match(shown.cover, /^https:/);
      assert.deepEqual(shown.more.map((m) => m.id), ['timer', 'share', 'session-edit', 'session-remove']);
      assert.equal(await ask({ action: 'session-remove', id }), true);
      await page.locator('.modal').waitFor();
      assert.match(await page.locator('.modal').textContent(), /out of charts|Remove|Delete/);
    } finally { await close(); }
  });

  test('a read-only library shares, and offers nothing else', async () => {
    const { page, close } = await inApp('/library', { readOnly: true });
    try {
      await page.waitForFunction(() => window.menu);
      assert.deepEqual((await page.evaluate((id) => window.menu({ action: 'show', id }), gameId)).more.map((m) => m.id), ['share']);
      assert.equal(await page.evaluate((id) => window.menu({ action: 'timer', id }), gameId), false);
      assert.equal(await page.evaluate((id) => window.menu({ action: 'share', id }), gameId), true);
      await page.waitForFunction(() => window.shared.length === 1);
    } finally { await close(); }
  });

  test('sharing hands the app a whole picture; an older app still makes its own', async () => {
    // A new year without play has no share card yet.
    const [year] = await S.ok('/stats/years?played=true');
    assert.ok(year);
    for (const now of [true, false]) {
      const { page, close } = await inApp(`/wrapped/${year}`, { now });
      try {
        await page.locator('[data-share]').first().tap();
        await page.waitForFunction(() => window.shared.length === 1);
        const [x] = await page.evaluate(() => window.shared);
        assert.ok(!x.text.includes(S.origin), 'never the server\'s address');
        assert.ok(x.rect.width > 0);
        if (now) { assert.equal(Buffer.from(x.image, 'base64').subarray(1, 4).toString(), 'PNG'); assert.equal(x.selector, ''); }
        else { assert.equal(x.image, undefined); assert.equal(x.selector, '.wrapped'); }
      } finally { await close(); }
    }
  });

  test('an app from before has the nearest haptic it knows', async () => {
    const { page, close } = await inApp('/library', { now: false });
    try {
      const felt = await page.evaluate(async () => {
        const { haptic, toast } = await import('/app.js');
        window.felt.length = 0;
        ['medium', 'rigid', 'error', 'ready', 'selection', 'success'].forEach(haptic);
        toast('no', { bad: true });
        return window.felt;
      });
      assert.deepEqual(felt, ['light', 'light', 'warning', 'selection', 'success', 'warning']);
    } finally { await close(); }
  });

  test('a game is dragged out as its name, and nothing else comes loose', async () => {
    const { page, close } = await inApp('/library');
    try {
      const drag = (sel) => page.evaluate((s) => {
        const e = new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() });
        e.dataTransfer.setData('text/uri-list', location.href);
        document.querySelector(s).dispatchEvent(e);
        return { stopped: e.defaultPrevented, text: e.dataTransfer.getData('text/plain'), link: e.dataTransfer.getData('text/uri-list') };
      }, sel);
      assert.deepEqual(await drag(`#lib-items a[href="/game/${gameId}"]`), { stopped: false, text: 'ELDEN RING', link: '' });
      assert.equal((await drag('.tabbar a')).stopped, true);
    } finally { await close(); }
  });

  test('a file let go over Import is previewed', async () => {
    const { page, close } = await inApp('/settings#import');
    try {
      await page.locator('#imp-file').waitFor({ state: 'attached' });
      await page.evaluate(() => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File(['title,minutes\nDropped Quest,90\n'], 'games.csv', { type: 'text/csv' }));
        const at = document.querySelector('#import p');
        at.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }));
        window.lit = document.querySelector('#import').classList.contains('dropping');
        at.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
      });
      assert.equal(await page.evaluate(() => window.lit), true);
      await page.waitForFunction(() => /Dropped Quest|1 (new )?game/.test(document.querySelector('#imp-r').textContent));
      assert.equal(await page.locator('#import.dropping').count(), 0);
    } finally { await close(); }
  });
});
