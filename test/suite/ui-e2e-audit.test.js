// Release audit (Dec 11) web fixes, end to end: each test is the audit's repro and fails before its fix.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-audit.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason, waitUntil } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };

describe('release audit: web journeys', UI, () => {
  let browser; let guard; let S;
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    seedDemo(S.db, { now: Date.now() });
  });
  after(async () => { await browser?.close(); S?.close(); guard?.restore(); });

  test('WEB-1: a mouse click on a filter option\'s text applies it (desktop)', async () => {
    const P = await openPage(browser, S.origin);
    try {
      const { page } = P;
      await page.goto(`${S.origin}/library`); await waitView(page); await P.settle();
      const before = await page.innerText('#lib-count');
      await page.click('[data-menu="platform"]');
      const label = page.locator('.fmenu label').filter({ has: page.locator('input') }).first();
      await label.waitFor();
      const box = await label.boundingBox();
      // the label's text, not its checkbox (the mouse press used to move focus to <main> and close the menu)
      await page.mouse.click(box.x + box.width - 12, box.y + box.height / 2);
      await waitUntil(async () => (await page.innerText('#lib-count')) !== before, { message: 'the count changes' });
      assert.match(page.url(), /platform=/);
    } finally { await P.close(); }
  });

  test('WEB-2: a double click on Connect & import makes one account', async () => {
    const P = await openPage(browser, S.origin);
    try {
      const { page } = P;
      // a slow network: the request takes 600 ms
      await page.route('**/api/v1/accounts', async (route) => { if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 600)); return route.continue(); });
      await page.goto(`${S.origin}/accounts`); await waitView(page);
      const n0 = S.db.prepare("SELECT COUNT(*) n FROM accounts WHERE platform = 'steam'").get().n;
      await page.click('#acc-add, #acc-add2');
      await page.click('[data-p="steam"]');
      await page.fill('[name=cfg_api_key]', 'ABCDEF0123456789ABCDEF0123456789');
      await page.fill('[name=cfg_steam_id]', '76561198000000077');
      await page.dblclick('#acc-save');
      await page.waitForTimeout(1500);
      assert.equal(S.db.prepare("SELECT COUNT(*) n FROM accounts WHERE platform = 'steam'").get().n, n0 + 1);
    } finally { await P.close(); }
  });

  test('WEB-3: retyping the title after a pick logs the session to the game typed, not the first pick', async () => {
    const P = await openPage(browser, S.origin);
    try {
      const { page } = P;
      const games = (await S.ok('/games?limit=200')).items;
      const [a, b] = games.filter((g) => !/\W/.test(g.title.slice(0, 3))).slice(0, 2);
      const minutes = async (g) => (await S.ok(`/games/${g.id}`)).minutes;
      const ma = await minutes(a);
      await page.goto(`${S.origin}/`); await waitView(page);
      await page.click('#dash-log');
      await page.click('[data-alt="0"]');
      await page.waitForSelector('#log-form #gp');
      await page.fill('#gp', a.title); await page.waitForSelector('.gp-list [data-pick]');
      await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
      await waitUntil(async () => (await page.locator('#log-form .vh[aria-live]').innerText()).includes('picked'), { message: 'picked' });
      await page.fill('#gp', b.title); // retyped, not picked
      await page.click('#log-save');
      await page.waitForTimeout(800);
      assert.equal(await minutes(a), ma, `${a.title} unchanged`);
    } finally { await P.close(); }
  });
});
