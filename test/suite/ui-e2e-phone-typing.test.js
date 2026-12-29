// The iPhone app as it opens and as it is typed in: its own look from the first paint, no browser's tap or hold on
// anything, a keyboard that leaves names alone, and a sheet's button in reach whatever kind of field has the keyboard.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-typing.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, PHONE } from './helpers/ui-e2e-harness.js';

let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

async function open(path, { app = true, first } = {}) {
  const h = await openPage(browser, S.origin, { viewport: PHONE, phone: true, colorScheme: 'dark' });
  if (app) await h.page.addInitScript(() => {
    window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.3', openSettings() {}, share() {}, haptic() {}, nav() {} });
  });
  await first?.(h.page);
  await h.page.goto(`${S.origin}${path}`);
  if (!first) { await waitView(h.page); await h.settle(); }
  return h;
}
const typing = (page, sel) => page.locator(sel).evaluate((f) => {
  f.focus();
  return ['autocapitalize', 'autocorrect', 'spellcheck', 'inputmode'].map((a) => f.getAttribute(a) || '');
});

describe('the iPhone app opening and typing', { skip: skipReason || false }, () => {
  for (const app of [true, false]) {
    test(`${app ? 'the app has' : 'a browser does not have'} the app's look before any script file has arrived`, async () => {
      const { page } = await open('/', { app, first: (p) => p.route('**/app.js*', (r) => r.abort()) });
      assert.equal(await page.evaluate(() => document.documentElement.classList.contains('in-app')), app);
      await page.context().close();
    });
  }

  test('nothing answers a tap with a gray box', async () => {
    const { page } = await open('/library');
    const look = await page.evaluate(() => {
      const at = (sel) => getComputedStyle(document.querySelector(sel)).webkitTapHighlightColor;
      return [at('#app .main button'), at('#lib-items a'), at('#lib-q')];
    });
    assert.deepEqual(look, Array(3).fill('rgba(0, 0, 0, 0)'));
    await page.context().close();
  });

  test('the keyboard corrects no names and capitalizes no address, and a note is still corrected', async () => {
    const { page } = await open('/sessions');
    assert.deepEqual(await typing(page, '#s-q'), ['none', 'off', 'false', '']);
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', `<div id="t"><input name="title"><input name="played_on" list="x"><input name="cover_url"><input name="note"><textarea></textarea>
      <input type="search" autocapitalize="words"><input type="password"></div>`));
    assert.deepEqual(await typing(page, '#t [name=title]'), ['words', 'off', 'false', '']);
    assert.deepEqual(await typing(page, '#t [name=played_on]'), ['words', 'off', 'false', '']);
    assert.deepEqual(await typing(page, '#t [name=cover_url]'), ['none', 'off', 'false', 'url']);
    assert.deepEqual(await typing(page, '#t [type=search]'), ['words', 'off', 'false', '']);
    for (const plain of ['[name=note]', 'textarea', '[type=password]']) assert.deepEqual(await typing(page, `#t ${plain}`), ['', '', '', ''], plain);
    await page.context().close();
  });

  test('a sheet has its button in its header while a password or an address is typed, as for any other field', async () => {
    const { page } = await open('/library');
    await page.evaluate(async () => {
      const { modal } = await import('/app.js');
      modal({ title: 'Connect', body: ['password', 'url', 'email', 'tel', 'text'].map((t) => `<input class="input" type="${t}">`).join(''), foot: '<button class="btn primary">Connect</button>' });
    });
    const go = page.locator('.modal .mh-go');
    assert.equal(await go.isVisible(), false);
    for (const type of ['text', 'password', 'url', 'email', 'tel']) {
      await page.locator(`.modal [type=${type}]`).focus();
      assert.equal(await go.isVisible(), true, type);
    }
    await page.context().close();
  });
});
