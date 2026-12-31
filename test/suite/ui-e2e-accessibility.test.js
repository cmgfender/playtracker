// Vestigo web UI: what the accessibility and pre-launch checklists found, pinned. Keyboard focus is never
// hidden under a bar or dropped, errors sit beside their field, pages print, and names and headings hold.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-accessibility.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, waitUntil, modalReady, fieldError, labelViolations, contrast, srgb, DESKTOP, PHONE, skipReason } from './helpers/ui-e2e-harness.js';
import { seedDemo } from '../../src/demo.js';

const UI = { skip: skipReason || false };
const LONG = 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft';

describe('accessibility checklists', UI, () => {
  let browser; let guard; let S;
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    seedDemo(S.db, { now: Date.now() });
  });
  after(async () => {
    await browser?.close();
    S?.close();
    guard?.restore();
  });
  const visit = async (path, opts = {}, app = S) => {
    const h = await openPage(browser, app.origin, { reducedMotion: 'reduce', ...opts });
    await h.page.goto(`${app.origin}${path}`);
    return h;
  };
  const focused = (page) => page.evaluate(() => {
    const el = document.activeElement;
    return { body: el === document.body, tag: el.tagName, text: (el.getAttribute('aria-label') || el.textContent).trim().replace(/\s+/g, ' ') };
  });

  for (const [name, viewport] of [['a phone', PHONE], ['a desktop zoomed to 200%', { width: 640, height: 450 }], ['a desktop', DESKTOP]]) {
    for (const key of ['Tab', 'Shift+Tab']) {
      test(`${key} on ${name}: what has focus is never under a bar`, async () => {
        const h = await visit('/stats', { viewport });
        const { page } = h;
        try {
          await waitView(page);
          await h.settle();
          const hidden = [];
          for (let i = 0; i < 70; i++) {
            await page.keyboard.press(key);
            const bad = await page.evaluate(() => {
              const el = document.activeElement;
              if (!el.closest('#view') || el.id === 'view') return null;
              const r = el.getBoundingClientRect();
              if (!r.width || !r.height) return null; // (a switch: its own track shows the focus)
              const over = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
              return !over || over.closest('.topbar, .tabbar, .fab') ? (el.getAttribute('aria-label') || el.textContent).trim().slice(0, 40) : null;
            });
            if (bad) hidden.push(bad);
          }
          assert.deepEqual(hidden, []);
        } finally { await h.close(); }
      });
    }
  }

  test('a button that redraws its own list keeps focus; one whose row is gone hands it to the next', async () => {
    const h = await visit('/milestones');
    const { page } = h;
    try {
      await waitView(page);
      await page.locator('.chip[data-cat]').nth(1).focus();
      const was = (await focused(page)).text;
      await page.keyboard.press('Enter');
      await waitUntil(async () => !(await focused(page)).body, { message: 'focus came back' });
      assert.equal((await focused(page)).text, was, 'the same chip');

      await page.goto(`${S.origin}/librarian/dates`);
      await waitView(page);
      // (with something on the page that changes every second, as a running clock does)
      await page.evaluate(() => { const t = document.querySelector('#view').appendChild(document.createElement('i')); setInterval(() => { t.textContent = Date.now(); }, 500); });
      await page.locator('[data-confirm]').first().focus();
      await page.keyboard.press('Enter');
      await waitUntil(async () => { const f = await focused(page); return f.tag === 'BUTTON' && !(await page.evaluate(() => document.activeElement.disabled)); }, { timeout: 6000, message: 'focus moved on to a button that works' });

      // letting go of focus on purpose stays let go
      await page.goto(`${S.origin}/milestones`);
      await waitView(page);
      await page.locator('.chip[data-cat]').nth(1).focus();
      await page.mouse.click(DESKTOP.width - 4, DESKTOP.height - 4);
      await page.waitForTimeout(400);
      assert.notEqual((await focused(page)).text, was);
      await page.locator('.chip[data-cat]').nth(1).focus();
      await page.evaluate(() => { document.activeElement.blur(); document.querySelector('#view').append(document.createElement('i')); });
      await page.waitForTimeout(400);
      assert.equal((await focused(page)).body, true, 'the page let go of it itself');
    } finally { await h.close(); }
  });

  test('Tab into the notes box on a phone shows the box, not only a line of it under the tab bar', async () => {
    const id = S.app.db.prepare("SELECT id FROM games WHERE title = 'Hades'").get().id;
    const h = await visit(`/game/${id}`, { viewport: PHONE });
    const { page } = h;
    try {
      await waitView(page);
      await h.settle();
      await page.evaluate(() => {
        const notes = document.querySelector('#g-notes');
        const before = [...document.querySelectorAll('#view :is(a[href], button, input, select, summary)')].filter((x) => x.checkVisibility() && x.tabIndex >= 0 && x.compareDocumentPosition(notes) & 4);
        before.at(-1).focus();
        window.scrollBy({ top: notes.getBoundingClientRect().top - innerHeight + 30, behavior: 'instant' });
      });
      for (let i = 0; i < 3 && (await focused(page)).tag !== 'TEXTAREA'; i++) await page.keyboard.press('Tab');
      const gap = await page.evaluate(() => document.querySelector('.tabbar').getBoundingClientRect().top - document.activeElement.getBoundingClientRect().bottom);
      assert.equal((await focused(page)).tag, 'TEXTAREA');
      assert.ok(gap >= 0, `the notes box is ${-gap}px under the tab bar`);
    } finally { await h.close(); }
  });

  test('errors sit under their field, and go once it is being put right', async () => {
    const h = await visit('/legends');
    const { page } = h;
    try {
      await waitView(page);
      await page.getByRole('button', { name: 'Add an era' }).first().click();
      await modalReady(page);
      await page.locator('#era-save').click();
      await fieldError(page, 'era-name', 'Give the era a name');
      await page.keyboard.type('College');
      assert.equal(await page.locator('.field-bad').count(), 0);
      assert.equal(await page.locator('#era-name').getAttribute('aria-invalid'), null);
      const year = new Date().getFullYear();
      await page.locator('#era-f [name=fy]').selectOption(String(year));
      await page.locator('#era-f [name=ty]').selectOption(String(year - 1));
      await page.locator('#era-save').click();
      await fieldError(page, 'ty', 'An era ends after it begins');
    } finally { await h.close(); }
  });

  test('sign-in: a heading and a main part, a wrong password marks the field, and a session that ended puts you in it', async () => {
    const T = await startApp({ password: 'secret99' });
    const h = await visit('/library', {}, T);
    const { page } = h;
    try {
      await page.locator('main #login-form').waitFor();
      assert.equal(await page.locator('h1').textContent(), 'Sign in to Vestigo');
      const input = page.locator('#login-password');
      await page.route('**/auth/login', route => route.abort(), { times: 1 });
      await input.fill('secret99');
      await page.keyboard.press('Enter');
      await page.locator('#login-error', { hasText: 'Can’t reach the server' }).waitFor();
      assert.equal(await input.getAttribute('aria-invalid'), null);
      await input.fill('wrong');
      await page.keyboard.press('Enter');
      await page.locator('#login-error', { hasText: 'Wrong password' }).waitFor();
      assert.equal(await page.locator('#login-password').getAttribute('aria-invalid'), 'true');
      await input.fill('secret99');
      assert.equal(await input.getAttribute('aria-invalid'), null);
      assert.equal(await page.locator('#login-error').textContent(), '');
      await page.keyboard.press('Enter');
      await page.locator('#view h1', { hasText: 'Library' }).waitFor();
      await h.settle();
      await h.ctx.clearCookies();
      await page.locator('.side-nav [data-nav="/stats"]').click();
      await page.locator('#login-form').waitFor();
      assert.equal(await page.evaluate(() => document.activeElement.id), 'login-password');
    } finally { await h.close(); T.close(); }
  });

  test('on paper: dark ink on white from the dark theme, without the bars', async () => {
    const h = await visit('/wrapped/2026');
    const { page } = h;
    try {
      await waitView(page);
      await page.emulateMedia({ media: 'print' });
      for (const bar of ['.side', '.topbar', '.tabbar', '.subnav']) assert.equal(await page.locator(bar).first().isVisible(), false, bar);
      // (a colour may still be fading over from the dark theme)
      await waitUntil(async () => {
        const [ink, paper] = await srgb(page, await page.evaluate(() => [getComputedStyle(document.querySelector('#view h1')).color, getComputedStyle(document.body).backgroundColor]));
        return contrast(ink, paper) > 10;
      }, { message: 'dark ink on white' });
    } finally { await h.close(); }
  });

  test('names and headings: dates sheet, an unknown page, no heading level skipped', async () => {
    const id = (await S.ok('/games?q=Hades&limit=1')).items[0].id;
    const h = await visit(`/game/${id}`);
    const { page } = h;
    try {
      await waitView(page);
      await page.locator('[data-sd]').first().click();
      await modalReady(page);
      assert.deepEqual(await labelViolations(page), []);
      assert.equal(await page.locator('.sd-prec [role=radio][aria-pressed]').count(), 0, 'a radio says checked, not pressed');
      await page.goto(`${S.origin}/no-such-page`);
      await page.locator('#not-found').waitFor();
      assert.equal(await page.locator('h1').textContent(), 'Not found');
      for (const path of ['/milestones', '/settings#export']) {
        await page.setViewportSize(PHONE);
        await page.goto(`${S.origin}${path}`);
        await waitView(page);
        const levels = await page.evaluate(() => [...document.querySelectorAll('h1, h2, h3, h4')].filter((x) => x.checkVisibility()).map((x) => Number(x.tagName[1])));
        assert.ok(levels.every((n, i) => !i || n <= levels[i - 1] + 1), `${path}: ${levels}`);
      }
    } finally { await h.close(); }
  });

  test('a very long word in a title stays inside its sheet', async () => {
    const g = await S.ok('/games', { method: 'POST', body: { title: LONG } });
    const h = await visit(`/game/${g.id}`);
    const { page } = h;
    try {
      await waitView(page);
      await page.locator('#g-log').click();
      await modalReady(page);
      assert.ok(await page.evaluate(() => { const m = document.querySelector('.modal'); return m.querySelector('[data-close]').getBoundingClientRect().right <= m.getBoundingClientRect().right; }), 'the close button is in reach');
    } finally { await h.close(); }
  });
});
