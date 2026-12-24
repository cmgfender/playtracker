// A sheet that waits for the server opens where it was asked for: not over the page you went to meanwhile.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-late-sheets.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const DESKTOP = { width: 1280, height: 900 };
let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

const SHEET = '.overlay:not(.closing) .modal';
const go = async (page, path) => {
  await page.evaluate(async (to) => { (await import('/app.js')).navigate(to, { root: true }); }, path);
  await page.waitForFunction((to) => location.pathname === to, path.split('#')[0]);
  await waitView(page);
};
/** Keeps the answers whose address matches until `release()`; `asked` settles when the first one is asked for. */
async function hold(page, address) {
  let release; const held = new Promise((r) => { release = r; });
  let heard; const asked = new Promise((r) => { heard = r; });
  await page.route((u) => address.test(u.pathname + u.search), async (r) => { heard(); await held; await r.continue().catch(() => {}); });
  return { asked, release: async () => { release(); await page.waitForTimeout(400); } };
}

describe('a sheet that waits for the server', UI, () => {
  const cases = [
    ['a session', '/sessions', /^\/api\/v1\/sessions\/\d+$/, (p) => p.locator('#view [data-edit-session]').first().click()],
    ['Add a game', '/library', /^\/api\/v1\/igdb\/status/, (p) => p.locator('#view .page-h').getByRole('button', { name: 'Add game' }).click()],
    ['What should I play?', '/library', /^\/api\/v1\/stats\/lifetime/, (p) => p.keyboard.press('p')],
    ['Add past play', '/game/2', /^\/api\/v1\/games\/2\/play-options/, (p) => p.locator('#g-add-play').click()],
    ['the dates of older hours', '/librarian/dates', /^\/api\/v1\/entries\/\d+\/history\/context/, async (p) => { await p.locator('#view .hist-q [data-more]').first().click(); await p.locator('#view [data-exact]:visible').first().click(); }],
    ['the weekly summary', '/settings#notifications', /^\/api\/v1\/summary\/week/, (p) => p.locator('#wk-preview').click()],
  ];
  for (const [name, path, address, tap] of cases) {
    test(`${name}: opens if you stay, not over the page you went to`, async () => {
      const h = await openPage(browser, S.origin, { viewport: DESKTOP });
      try {
        await h.page.goto(`${S.origin}${path}`); await waitView(h.page); await h.settle();
        let late = await hold(h.page, address);
        await tap(h.page); await late.asked;
        await go(h.page, '/milestones');
        await late.release();
        assert.equal(await h.page.locator(SHEET).count(), 0, 'nothing opens over another page');
        await h.page.unrouteAll({ behavior: 'ignoreErrors' });

        await go(h.page, path); await h.settle();
        late = await hold(h.page, address);
        await tap(h.page); await late.asked;
        await late.release();
        await h.page.locator(SHEET).waitFor();
        assert.equal(await h.page.locator(SHEET).count(), 1);
      } finally { await h.close(); }
    });
  }

  test('Suggest statuses on Today: opens if you stay, not over the page you went to', async () => {
    const T = await startApp(); // (a library whose games have no status yet)
    seedDemo(T.app.db);
    T.app.db.exec("UPDATE games SET status = 'unset'");
    const h = await openPage(browser, T.origin, { viewport: DESKTOP });
    try {
      await h.page.goto(`${T.origin}/`); await waitView(h.page); await h.settle();
      const card = h.page.locator('[data-attn="status-suggest"]');
      let late = await hold(h.page, /^\/api\/v1\/statuses\/suggestions$/);
      await card.click(); await late.asked;
      await go(h.page, '/milestones');
      await late.release();
      assert.equal(await h.page.locator(SHEET).count(), 0, 'nothing opens over another page');
      assert.equal(new URL(h.page.url()).pathname, '/milestones', 'nor does it take you elsewhere');
      await h.page.unrouteAll({ behavior: 'ignoreErrors' });

      await go(h.page, '/'); await h.settle();
      late = await hold(h.page, /^\/api\/v1\/statuses\/suggestions$/);
      await card.click(); await late.asked;
      await late.release();
      await h.page.waitForURL('**/librarian/checkup/check/statuses'); // (so many are chosen from on a page of their own)
    } finally { await h.close(); T.close(); }
  });

  test('of two asked for, one after the other, only the last opens', async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    try {
      await h.page.goto(`${S.origin}/sessions`); await waitView(h.page); await h.settle();
      const rows = h.page.locator('#view [data-edit-session]');
      const wanted = await rows.nth(1).getAttribute('data-edit-session');
      let release; const held = new Promise((r) => { release = r; });
      const answered = [];
      await h.page.route((u) => /^\/api\/v1\/sessions\/\d+$/.test(u.pathname), async (r) => {
        const id = new URL(r.request().url()).pathname.split('/').pop();
        await held; answered.push(id); await r.continue().catch(() => {});
      });
      await rows.nth(0).click(); await rows.nth(1).click();
      release();
      await h.page.locator(SHEET).waitFor(); await h.page.waitForTimeout(300);
      assert.equal(answered.length, 2);
      assert.equal(await h.page.locator(SHEET).count(), 1);
      const title = await h.page.evaluate(async (id) => (await (await fetch(`/api/v1/sessions/${id}`)).json()).title, wanted);
      assert.equal(await h.page.locator(`${SHEET} h2`).first().innerText(), title);
    } finally { await h.close(); }
  });

  test('nor over a sheet you opened instead', async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    try {
      await h.page.goto(`${S.origin}/sessions`); await waitView(h.page); await h.settle();
      const late = await hold(h.page, /^\/api\/v1\/sessions\/\d+$/);
      await h.page.locator('#view [data-edit-session]').first().click(); await late.asked;
      await h.page.keyboard.press('n');
      await h.page.locator(SHEET).waitFor();
      await late.release();
      assert.equal(await h.page.locator(SHEET).count(), 1);
      assert.equal(await h.page.locator(`${SHEET} h2`).first().innerText(), 'Add play');
    } finally { await h.close(); }
  });
});
