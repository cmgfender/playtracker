// The server is updated while a page is open (a pinned tab, the iPhone app): the page finds out, and the next link
// opens its page as the new version. Nothing did before: the old page went on for as long as it stayed open.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-after-update.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, startApp, openPage, waitView, waitUntil, PHONE, MIN } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser; let S; let game;
before(async () => {
  if (skipReason) return;
  browser = await chromium.launch();
  S = await startApp();
  for (let i = 0; i < 40; i++) game = await S.ok('/games', { method: 'POST', body: { title: `Game ${i}`, platform: 'steam' } });
});
after(async () => { await browser?.close(); await S?.close(); });

/** Library, open since before the update. `update({ page })` is the new version: for the page itself too, or (false) only when asked. */
async function opened({ app = false } = {}) {
  const h = await openPage(browser, S.origin, { viewport: PHONE });
  let updated = null; let looked = 0; let loads = 0;
  await h.page.route((u) => u.origin === S.origin && !/\.|^\/api\//.test(u.pathname), async (route) => {
    const own = route.request().resourceType() === 'document';
    if (own) loads += 1;
    const res = await route.fetch(); const html = await res.text();
    await route.fulfill({ response: res, body: updated && (!own || updated.page) ? html.replaceAll('?v=', '?v=2') : html });
    if (!own) looked += 1;
  });
  if (app) await h.page.addInitScript(() => { window.vestigoApp = { mode: 'server', nav() {}, haptic() {}, openSettings() {}, gameMenu(fn) { window.held = fn; } }; });
  await h.page.goto(`${S.origin}/library`); await waitView(h.page);
  return {
    ...h, loads: () => loads,
    update({ page = true } = {}) { updated = { page }; },
    /** The page is looked at again, some minutes later. */
    async back() {
      const was = looked;
      await h.page.evaluate((ms) => { const now = Date.now.bind(Date); Date.now = () => now() + ms; document.dispatchEvent(new Event('visibilitychange')); }, 2 * MIN);
      await waitUntil(() => looked > was, { message: 'the page asks whether it is out of date' });
      await h.page.waitForTimeout(100);
    },
    async tap(path) { await h.page.locator(`a[data-link][href="${path}"]:visible`).first().click(); await h.page.waitForURL(`**${path}`); await waitView(h.page); },
  };
}

test('after an update the next link opens its page as the new version, once', UI, async () => {
  const p = await opened();
  try {
    await p.back(); await p.tap('/stats');
    assert.equal(p.loads(), 1, 'no update: a page opens as always');
    await p.tap('/library');
    p.update(); await p.back();
    assert.equal(p.loads(), 1, 'the page being looked at stays');
    await p.page.evaluate(() => window.scrollTo(0, 600));
    await p.tap('/stats');
    assert.equal(p.loads(), 2);
    assert.match(await p.page.evaluate(() => document.querySelector('script[type=importmap]').textContent), /\/app\.js\?v=2/);
    assert.equal(await p.page.evaluate(() => window.scrollY), 0, 'from its top');
    await p.page.goBack(); await p.page.waitForURL('**/library'); await waitView(p.page);
    await p.back(); await p.tap('/stats');
    assert.equal(p.loads(), 2, 'the new page is up to date');
    assert.deepEqual(p.errors ?? [], []);
  } finally { await p.close(); }
});

test('not while an Undo is on offer, and never again and again when something in between keeps the old page', UI, async () => {
  const p = await opened();
  try {
    p.update({ page: false }); await p.back();
    await p.page.evaluate(async () => (await import('/app.js')).undoToast('Removed', () => {}));
    await p.tap('/stats');
    assert.equal(p.loads(), 1, 'Undo stays');
    await p.page.locator('#toasts .toast').evaluateAll((all) => all.forEach((t) => t.remove()));
    await p.tap('/library');
    assert.equal(p.loads(), 2);
    await p.back(); await p.tap('/stats'); await p.back(); await p.tap('/library');
    assert.equal(p.loads(), 2);
  } finally { await p.close(); }
});

test('in the iPhone app the menu of a held game still opens after an update', UI, async () => {
  const p = await opened({ app: true });
  try {
    await p.page.waitForTimeout(2300);
    // the new version's menu asks the page for something only the new page has
    await p.page.route('**/pages/gamemenu.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: "import { onlyInTheNewOne } from '../app.js'; export const gameMenu = onlyInTheNewOne;" }));
    const menu = await p.page.evaluate((id) => window.held({ action: 'show', id }).catch((e) => ({ title: String(e) })), game.id);
    assert.equal(menu.title, 'Game 39');
  } finally { await p.close(); }
});
