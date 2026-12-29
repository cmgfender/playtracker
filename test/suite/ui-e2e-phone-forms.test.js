// The iPhone app's settings and forms: groups of rows, a menu behind each choice, − and + beside a number,
// iOS's wheel for how long you played, and a question that opens from the button that was tapped.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-forms.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, PHONE } from './helpers/ui-e2e-harness.js';

let browser; let guard; let S; let game;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
  game = S.app.db.prepare("SELECT id FROM games WHERE title='ELDEN RING'").get().id;
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

/** `wheel`: what iOS's duration wheel answers (undefined: an app without one); `size`: the text size in px. */
async function visit(path, { app = true, wheel, width = PHONE.width, size = 0 } = {}) {
  const h = await openPage(browser, S.origin, { viewport: { width, height: PHONE.height }, phone: true, colorScheme: 'light' });
  if (app) await h.page.addInitScript(({ wheel }) => {
    window.wheels = []; window.asked = [];
    window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.3', openSettings() {}, share() {}, haptic() {}, nav() {},
      async ask(q) { window.asked.push(structuredClone(q)); return false; },
      ...(wheel === undefined ? {} : { async duration(o) { window.wheels.push(structuredClone(o)); return wheel; } }) });
  }, { wheel });
  h.saves = [];
  h.page.on('request', (r) => { if (r.method() === 'PUT' && r.url().endsWith('/settings')) h.saves.push(r.postDataJSON()); });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  if (size) {
    await h.page.addStyleTag({ content: `html.in-app { font-size: ${size}px !important }` });
    await h.page.evaluate(() => dispatchEvent(new Event('resize')));
  }
  await h.settle();
  return h;
}
const setting = (key) => S.app.db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value;

describe('settings and forms in the iPhone app', { skip: skipReason || false }, () => {
  test('− and + change a number, several taps are saved once, and it stops at its ends', async () => {
    const h = await visit('/settings#detection');
    try {
      const row = h.page.locator('#detection .setting', { hasText: 'Shortest session' });
      const box = row.locator('input');
      const from = Number(await box.inputValue());
      const more = row.getByRole('button', { name: 'More' });
      for (let i = 0; i < 3; i++) await more.tap();
      assert.equal(await box.inputValue(), String(from + 3));
      await waitUntil(() => h.saves.length, { message: 'saved' });
      await h.page.waitForTimeout(700);
      assert.deepEqual(h.saves, [{ min_session_minutes: from + 3 }]);
      assert.equal(Number(JSON.parse(setting('min_session_minutes'))), from + 3);

      const less = row.getByRole('button', { name: 'Less' });
      await less.dispatchEvent('pointerdown');
      await waitUntil(() => less.isDisabled(), { message: 'held down to its least' });
      assert.equal(await box.inputValue(), '0');
      await waitUntil(() => h.saves.length === 2, { message: 'one save when it stops' });
      assert.deepEqual(h.saves[1], { min_session_minutes: 0 });

      // typed, it is still a number box; by fives goes to the next five
      const leeway = h.page.locator('#detection .setting', { hasText: 'Leeway' });
      await leeway.locator('input').fill('7');
      await leeway.getByRole('button', { name: 'More' }).tap();
      assert.equal(await leeway.locator('input').inputValue(), '10');
      await leeway.locator('input').fill('');
      await leeway.locator('input').blur();
      await waitUntil(async () => (await leeway.locator('input').inputValue()) !== '', { message: 'an emptied box shows what is saved' });
    } finally { await h.close(); }
  });

  test('a button still held when the page goes away stops there, and what it reached is saved', async () => {
    const h = await visit('/settings#detection');
    try {
      const row = h.page.locator('#detection .setting', { hasText: 'Shortest session' });
      const from = Number(await row.locator('input').inputValue());
      await row.getByRole('button', { name: 'More' }).dispatchEvent('pointerdown');
      await waitUntil(async () => Number(await row.locator('input').inputValue()) > from, { message: 'counting' });
      const reached = await h.page.evaluate(() => {
        const box = document.querySelector('#detection .step-n input');
        document.querySelector('a[href="/library"]').click();
        return new Promise((done) => { const look = () => (box.isConnected ? setTimeout(look, 5) : done(Number(box.value))); look(); });
      });
      await waitUntil(() => h.saves.length, { message: 'saved' });
      await h.page.waitForTimeout(700);
      assert.deepEqual(h.saves, [{ min_session_minutes: reached }]);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  test('a choice is a row with a menu in the app, and segments on the website', async () => {
    const h = await visit('/settings#library');
    try {
      assert.equal(await h.page.locator('#library .seg').count(), 0);
      await h.page.getByLabel('Cover size').selectOption('l');
      await waitUntil(() => h.saves.length, { message: 'saved' });
      assert.deepEqual(h.saves, [{ cover_size: 'l' }]);
    } finally { await h.close(); }
    const web = await visit('/settings#library', { app: false });
    try {
      assert.ok(await web.page.locator('#library [data-seg=cover_size] button').count());
      assert.equal(await web.page.locator('.stepper').count(), 0);
    } finally { await web.close(); }
  });

  test('how long you played is iOS\'s wheel, and the number boxes where there is none', async () => {
    const form = async (h) => {
      await h.page.locator('.hero-act .btn.primary').tap();
      await h.page.getByRole('button', { name: 'Fill in a form instead' }).tap();
      await h.page.locator('#log-form').waitFor();
    };
    const h = await visit(`/game/${game}`, { wheel: 150 });
    try {
      await form(h);
      const pill = h.page.locator('#log-form .dur-pill');
      assert.equal(await h.page.locator('#log-form [name=h]').isVisible(), false);
      await pill.tap();
      await waitUntil(async () => /2h 30m/.test(await pill.textContent()), { message: 'the time that was picked' });
      const [spec] = await h.page.evaluate(() => window.wheels);
      assert.equal(spec.minutes, 60);
      assert.equal(spec.max, 10080);
      assert.ok(spec.rect.width > 0);
      assert.deepEqual(await h.page.locator('#log-form').evaluate((f) => [f.h.value, f.m.value]), ['2', '30']);
      await h.page.locator('#log-form [data-quick="15"]').tap();
      await waitUntil(async () => (await pill.textContent()) === '15m', { message: 'a chip fills it in too' });
    } finally { await h.close(); }
    for (const wheel of [undefined, null]) {
      const none = await visit(`/game/${game}`, { wheel });
      try {
        await form(none);
        if (wheel === null) await none.page.locator('.dur-pill').tap();
        await waitUntil(() => none.page.locator('#log-form [name=h]').isVisible(), { message: 'the boxes' });
      } finally { await none.close(); }
    }
    const cancelled = await visit(`/game/${game}`, { wheel: false });
    try {
      await form(cancelled);
      await cancelled.page.locator('.dur-pill').tap();
      await cancelled.page.waitForTimeout(100);
      assert.equal(await cancelled.page.locator('.dur-pill').textContent(), '1h');
    } finally { await cancelled.close(); }
  });

  test('something destructive asks from the button that was tapped', async () => {
    const h = await visit(`/game/${game}`);
    try {
      const ask = (danger) => h.page.evaluate(async (d) => {
        const { confirmBox } = await import(document.querySelector('script[src*="app.js"]')?.src || '/app.js');
        await confirmBox('It goes.', { title: 'Delete it?', ok: 'Delete', danger: d, cancel: 'Keep it' });
        return window.asked.at(-1);
      }, danger);
      await h.page.waitForTimeout(1600);
      assert.equal((await ask(true)).rect, null, 'nothing was tapped');
      await h.page.evaluate(() => { const b = document.createElement('button'); b.id = 'probe'; b.style.cssText = 'position:fixed;top:200px;left:20px;width:90px;height:44px;z-index:99'; document.body.append(b); });
      await h.page.locator('#probe').tap();
      const q = await ask(true);
      assert.deepEqual([q.cancel, q.rect], ['Keep it', { x: 20, y: 200, width: 90, height: 44 }]);
      await h.page.locator('#probe').tap();
      assert.equal((await ask(false)).rect, null, 'a plain question stays an alert');
    } finally { await h.close(); }
  });

  test('rows and fields stay inside their group at every text size', async () => {
    const all = [];
    for (const [width, size] of [[320, 0], [393, 28], [393, 53], [320, 53]]) for (const id of ['appearance', 'detection', 'schedule', 'export', 'notifications', 'metadata', 'security', 'tokens']) all.push([width, size, id]);
    await Promise.all([0, 1, 2].map(async () => {
      for (let job; (job = all.shift());) {
        const [width, size, id] = job;
        const h = await visit(`/settings#${id}`, { width, size });
        try {
          const out = await h.page.locator(`#${id}`).evaluate((pane) => [...pane.querySelectorAll('.setting *, .field *, form *')].filter((e) => e.getClientRects().length && !e.closest('svg, .vh, .sr-only')).filter((e) => {
            const r = e.getBoundingClientRect(); const box = e.closest('.setting, .field, form').getBoundingClientRect();
            return r.right > box.right + 1 || r.left < box.left - 1;
          }).map((e) => `${e.tagName}.${e.className} ${e.textContent.trim().slice(0, 30)}`));
          assert.deepEqual(out, [], `${id} ${width}/${size}`);
          assert.ok(await h.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${width}/${size} fits`);
        } finally { await h.close(); }
      }
    }));
  });
});
