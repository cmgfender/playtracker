// The iPhone app: sections dragged by a handle, several games or sessions picked from a bar over the tabs,
// and sheets with one way out.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-arrange.test.js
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

async function visit(path, { app = true, width = PHONE.width, size = 0 } = {}) {
  const h = await openPage(browser, S.origin, { viewport: { width, height: PHONE.height }, phone: true, colorScheme: 'light' });
  if (app) await h.page.addInitScript((size) => {
    window.felt = [];
    window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.1', openSettings() {}, share() {}, haptic(k) { window.felt.push(k); }, nav() {} });
    if (size) document.documentElement.style.setProperty('font-size', `${size}px`, 'important');
  }, size);
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
const names = (page) => page.locator('.layout-row .grow').evaluateAll((l) => l.map((e) => e.firstChild.textContent.trim()));
const saved = () => (S.app.db.prepare("SELECT value FROM settings WHERE key='dashboard_layout'").get()?.value || '').replaceAll('"', '');
/** A finger that goes down on `loc`, moves by `dy` in small steps and lets go (or is taken away). */
async function drag(page, loc, dy, { cancel = false, hold = 0 } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const b = await loc.boundingBox();
  const x = b.x + b.width / 2; const y = b.y + b.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + dy * i / 10 }] });
  if (hold) await page.waitForTimeout(hold);
  await cdp.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
}

describe('arranging and picking in the iPhone app', { skip: skipReason || false }, () => {
  test('a section of the Today page is dragged by its handle, and stays where it was let go', async () => {
    const { page, close } = await visit('/settings#home');
    try {
      const grip = (i) => page.locator('.layout-row').nth(i).locator('.lay-grip');
      await grip(0).waitFor();
      const before = await names(page);
      const y = await page.evaluate(() => scrollY);
      const step = (await grip(2).boundingBox()).y - (await grip(0).boundingBox()).y;
      await drag(page, grip(0), step);
      const want = [before[1], before[2], before[0], ...before.slice(3)];
      assert.deepEqual(await names(page), want);
      assert.equal(await page.evaluate(() => scrollY), y, 'the page did not scroll along');
      assert.ok((await page.evaluate(() => window.felt)).filter((k) => k === 'selection').length >= 2, 'each place is felt');
      await waitUntil(() => saved().startsWith('suggest,almost,live'), { what: 'saved' });
      // and back up; a drag that iOS takes away changes nothing
      await drag(page, grip(2), -step);
      assert.deepEqual(await names(page), before);
      await drag(page, grip(0), step, { cancel: true });
      assert.deepEqual(await names(page), before);
      assert.equal(await page.locator('.sorting, .held').count(), 0);
    } finally { await close(); }
  });

  test('held at the end of the screen, the list scrolls along to the last place', async () => {
    const { page, close } = await visit('/settings#home');
    try {
      const grip = page.locator('.layout-row').first().locator('.lay-grip');
      await grip.waitFor();
      const before = await names(page);
      const from = (await grip.boundingBox()).y;
      await drag(page, grip, PHONE.height - 40 - from, { hold: 2500 });
      assert.deepEqual(await names(page), [...before.slice(1), before[0]]);
    } finally { await close(); }
  });

  test('the arrows are still there for VoiceOver and a keyboard, out of sight', async () => {
    const { page, close } = await visit('/settings#home');
    try {
      const down = page.locator('.layout-row').first().getByRole('button', { name: 'Move down' });
      await down.waitFor({ state: 'attached' });
      assert.ok((await down.boundingBox()).width <= 1);
      const before = await names(page);
      await down.focus();
      await page.keyboard.press('Enter');
      assert.deepEqual((await names(page)).slice(0, 2), [before[1], before[0]]);
    } finally { await close(); }
  });

  test('picking several: the bar stands over the tabs, inside the screen, and hides nothing at the end of the list', async () => {
    for (const [path, open, bar] of [['/library', '#lib-select', '#lib-bulk'], ['/sessions', '#s-select', '#s-bulk']]) for (const [width, size] of [[320, 0], [393, 0], [393, 40]]) {
      const { page, close } = await visit(path, { width, size });
      const at = `${path} ${width} ${size}`;
      try {
        await page.locator(open).click();
        await page.locator(bar).waitFor();
        await page.evaluate(() => window.scrollTo(0, 900));
        const m = await page.evaluate((bar) => {
          const r = document.querySelector(bar).getBoundingClientRect();
          const tabs = document.querySelector('.tabbar').getBoundingClientRect();
          const out = [...document.querySelectorAll(`${bar} button`)].filter((b) => { const q = b.getBoundingClientRect(); return q.left < r.left || q.right > r.right + 0.5 || q.top < r.top || q.bottom > r.bottom + 0.5; }).map((b) => b.textContent);
          return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, tabs: tabs.height ? tabs.top : innerHeight, w: innerWidth, h: innerHeight, out, pad: parseFloat(getComputedStyle(document.querySelector('.main')).paddingBottom) };
        }, bar);
        assert.ok(m.bottom <= m.tabs + 1, `${at}: above the tabs (${m.bottom}, ${m.tabs})`);
        assert.ok(m.top > (size ? 0 : m.h / 2) && m.left >= 0 && m.right <= m.w, `${at}: on the screen ${JSON.stringify(m)}`);
        assert.deepEqual(m.out, [], at);
        assert.ok(m.pad >= m.h - m.top, `${at}: the last row can be scrolled clear of it (${m.pad}, ${m.h - m.top})`);
      } finally { await close(); }
    }
  });

  test('picking games: a fifth thing to do with them goes on a line of its own, and a message stands clear of the bar', async () => {
    for (const width of [320, 393, 430]) {
      const { page, close } = await visit('/library', { width });
      try {
        await page.locator('#lib-select').click();
        await page.locator('#lib-bulk').waitFor();
        const m = await page.evaluate(async () => {
          const acts = document.querySelector('.lib-bulk-acts');
          if (!acts.querySelector('[data-bulk="have"]')) acts.insertAdjacentHTML('beforeend', '<button class="btn sm" data-bulk="have">How you have them</button>');
          (await import('/app.js')).toast('Saved');
          const box = (e) => { const { left, right, top, bottom, height } = e.getBoundingClientRect(); return { left, right, top, bottom, height }; };
          return { bar: box(document.querySelector('#lib-bulk')), buttons: [...acts.children].map(box), message: box(document.querySelector('.toasts')) };
        });
        for (const b of m.buttons) assert.ok(b.left >= m.bar.left && b.right <= m.bar.right && b.height < 60, `${width}: ${JSON.stringify(b)}`);
        assert.ok(m.message.bottom <= m.bar.top, `${width}: ${JSON.stringify([m.message, m.bar])}`);
      } finally { await close(); }
    }
  });

  test('a sheet with × has no Cancel as well; a question keeps it', async () => {
    const { page, close } = await visit('/legends');
    try {
      await page.getByRole('button', { name: 'Add an era' }).click();
      await page.locator('#era-save').waitFor();
      assert.equal(await page.locator('.modal .mf [data-close]').isVisible(), false);
      assert.equal(await page.locator('.modal .mh [data-close]').isVisible(), true);
      await page.locator('.modal .mh [data-close]').click();
      await page.evaluate(() => { import('/app.js').then((m) => m.confirmBox('Really?', { title: 'Sure', ok: 'Yes' })); });
      await page.locator('.modal [data-ok]').waitFor();
      assert.equal(await page.locator('.modal .mf [data-close]').isVisible(), true);
    } finally { await close(); }
  });

  test('the website keeps its arrows, its Cancel and its bar at the top', async () => {
    const { page, close } = await visit('/settings#home', { app: false });
    try {
      await page.locator('.layout-row').first().waitFor();
      assert.equal(await page.locator('.lay-grip').count(), 0);
      assert.equal(await page.locator('.layout-row [data-down]').first().isVisible(), true);
      await page.goto(`${S.origin}/library`);
      await waitView(page);
      await page.locator('#lib-select').click();
      assert.equal(await page.locator('#lib-bulk').evaluate((e) => getComputedStyle(e).position), 'sticky');
    } finally { await close(); }
  });
});
