// Vestigo web UI, end to end: the second new-user scan (Dec 11). On this iPhone (the iOS app's own
// engine) never promises a server's schedule or shows a server's pages; "2 hours of Hades last
// night" on a new library offers to add Hades; an empty year points at Connect, not at dating old
// play; nothing to tidy is offered before the first import.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-newuser2.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, waitUntil, PHONE, DESKTOP, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const YEAR = new Date().getFullYear();

let browser; let guard;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); guard?.restore(); });

const clean = (h) => {
  assert.deepEqual(h.rec.pageErrors, [], 'no uncaught page errors');
  assert.deepEqual(h.unexpectedConsole([]), [], 'no unexpected console errors');
};
async function onDevice(S, path, viewport = PHONE, mode = 'device') {
  const h = await openPage(browser, S.origin, { viewport, colorScheme: 'light' });
  await h.page.addInitScript((mode) => {
    window.vestigoApp = Object.freeze({ mode, demo: false, server: '', version: '1.0', openSettings() {}, share() {}, haptic() {}, nav() {} });
  }, mode);
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
const text = (page) => page.locator('#view').innerText();

describe('Vestigo web UI: On this iPhone talks like a phone, not a server', UI, () => {
  let S;
  before(async () => { S = await startApp({ runtime: 'ios' }); });
  after(() => { S?.close(); });

  test('Accounts says when the phone checks; the Connect picker offers no script-fed Custom account; an account has no schedule of its own', async () => {
    const h = await onDevice(S, '/accounts');
    const { page } = h;
    try {
      const t = await text(page);
      assert.match(t, /Checks while the app is open, and in the background when iOS allows/);
      assert.doesNotMatch(t, /4:00 AM/, 'no daily time the phone cannot keep');
      await page.locator('#view').getByRole('button', { name: 'Connect', exact: true }).click();
      const sheet = page.locator('.overlay:not(.closing) .modal');
      await sheet.locator('[data-p="steam"]').waitFor();
      assert.doesNotMatch(await sheet.innerText(), /Custom account|from a script/);
      assert.match(await sheet.innerText(), /Add games by hand/);
      await sheet.locator('[data-p="steam"]').click();
      await page.locator('.modal', { hasText: 'Connect Steam' }).waitFor();
      assert.equal(await page.locator('.modal #acc-own').count(), 0, 'no per-account schedule');
      assert.doesNotMatch(await page.locator('.modal').innerText(), /around the clock/);
      clean(h);
    } finally { await h.close(); }
  });

  test('More: no API, no password; Nintendo named; System and Export say nothing of Docker or Unraid', async () => {
    const h = await onDevice(S, '/more');
    const { page } = h;
    try {
      const t = await text(page);
      assert.match(t, /Steam, Xbox, PlayStation, Nintendo/);
      assert.match(t, /Appearance, sync, import, backups\n/);
      assert.doesNotMatch(t, /\bAPI\b|Tokens, push endpoint|password/i);
      await page.goto(`${S.origin}/system`);
      await waitView(page);
      await h.settle();
      assert.doesNotMatch(await text(page), /docker|Unraid|Running as uid|LOG_LEVEL/i);
      await page.goto(`${S.origin}/settings#export`);
      await waitView(page);
      await h.settle();
      const exp = await page.locator('#export').innerText();
      assert.doesNotMatch(exp, /Unraid|container|\/data/);
      assert.match(exp, /Your library is on this iPhone\. Check iCloud status in App settings/);
      assert.doesNotMatch(exp, /on this iPhone and in your iCloud/);
      assert.match(await page.locator('#schedule').textContent(), /while the app is open/);
      clean(h);
    } finally { await h.close(); }
  });

  test('a server keeps its own words', async () => {
    const SV = await startApp();
    const h = await openPage(browser, SV.origin, { viewport: DESKTOP });
    try {
      await h.page.goto(`${SV.origin}/accounts`);
      await waitView(h.page);
      await h.settle();
      assert.match(await text(h.page), /Checks every account daily at 4:00 AM/);
      clean(h);
    } finally { await h.close(); SV.close(); }
  });
});

describe('Vestigo web UI: the TrueAchievements script is for a browser, not the iPhone app', UI, () => {
  for (const [name, runtime, mode] of [['the app, library on this iPhone: not mentioned or found', 'ios', 'device'], ['the app, showing a server: not mentioned or found', 'server', 'server'], ['a server in a browser: offered and found', 'server', null]]) {
    const offered = !mode;
    test(name, async () => {
      const S = await startApp({ runtime });
      const h = mode ? await onDevice(S, '/settings#import', PHONE, mode) : await openPage(browser, S.origin, { viewport: DESKTOP, colorScheme: 'light' });
      const { page } = h;
      try {
        if (offered) { await page.goto(`${S.origin}/settings#import`); await waitView(page); await h.settle(); }
        const card = page.locator('#import');
        await card.waitFor();
        await card.getByText('Moving from another tracker').click();
        const t = await card.innerText();
        assert.match(t, /Export in GameTrack/);
        assert.match(t, /Yamtrack/);
        assert.equal(/TrueAchievements/.test(t), offered);
        assert.equal(await page.locator('a[href*="trueachievements"]').count(), offered ? 1 : 0);
        await page.goto(`${S.origin}/settings`);
        await waitView(page);
        await page.locator('#set-q').fill('trueachievements');
        await page.locator(offered ? '#set-hits .set-hit' : '#set-hits .set-none').first().waitFor();
        clean(h);
      } finally { await h.close(); S.close(); }
    });
  }
});

describe('Vestigo web UI: the first minutes with an empty library', UI, () => {
  let S;
  before(async () => { S = await startApp({ runtime: 'ios' }); });
  after(() => { S?.close(); });

  test('"2 hours of Hades last night" offers to add Hades; one tap adds it and the play is ready to save', async () => {
    const h = await onDevice(S, '/');
    const { page } = h;
    try {
      await page.locator('#view').getByRole('button', { name: 'Add play' }).first().click();
      const sheet = page.locator('.overlay:not(.closing) .modal');
      await sheet.locator('textarea').fill('2 hours of Hades last night');
      const add = sheet.locator('[data-add-new]');
      await add.waitFor();
      assert.equal((await add.innerText()).trim(), 'Add “Hades” as a new game');
      assert.match(await sheet.locator('.fx-body').innerText(), /Add “Hades” as a new game above/);
      await add.click(); // a real tap: the sentence box keeps focus, so nothing moves under it
      await waitUntil(async () => !(await sheet.locator('#fx-go').isDisabled()), { message: 'Add play is ready' });
      assert.equal(await sheet.locator('#add-gp').inputValue(), 'Hades');
      await sheet.locator('#fx-go').click();
      await waitUntil(async () => (await S.ok('/stats/lifetime')).total_minutes === 120, { message: '2 hours added' });
      const games = (await S.ok('/games?limit=5&hidden=all')).items.map((g) => g.title);
      assert.deepEqual(games, ['Hades'], 'one game, added once');
      clean(h);
    } finally { await h.close(); }
  });
});

describe('Vestigo web UI: before anything is imported', UI, () => {
  let S;
  before(async () => { S = await startApp(); });
  after(() => { S?.close(); });

  test('an empty year points at Connect; More and the sidebar leave Tidy up out, on whatever page opens first', async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/wrapped/${YEAR}`);
      await waitView(page);
      await h.settle();
      const empty = page.locator('#view .empty');
      assert.equal(await empty.locator('h2').innerText(), `No play in ${YEAR}`);
      assert.deepEqual((await empty.locator('.btn').allInnerTexts()).map((x) => x.trim()), ['Connect an account', 'Import CSV / JSON']);
      await waitUntil(() => page.evaluate(() => document.documentElement.classList.contains('no-data')), { message: 'no-data set without visiting Today' });
      assert.equal(await page.locator('.side-nav [data-sec="tidy-up"]').isVisible(), false);
      clean(h);
    } finally { await h.close(); }
    const p = await openPage(browser, S.origin, { viewport: PHONE });
    try {
      await p.page.goto(`${S.origin}/more`);
      await waitView(p.page);
      await p.settle();
      assert.equal(await p.page.locator('.more-sec[data-sec="tidy-up"]').isVisible(), false, 'no Duplicates or Date old games before the first import');
      assert.equal(await p.page.locator('.more-sec[data-sec="setup"]').isVisible(), true);
      clean(p);
    } finally { await p.close(); }
  });
});
