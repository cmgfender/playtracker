// The order of a game's cards where they are one column (a phone): a game with sessions leads with
// them, then its charts, and your plays follow the story; a game with no session keeps its plays
// first; side by side nothing moves; a window that changes width is ordered anew.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, PHONE, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };

describe('the order of the game page in one column', UI, () => {
  let S; let browser; let guard; const id = {};
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    const add = async (title) => (await S.ok('/games', { method: 'POST', body: { title } })).id;
    id.played = await add('Tidal Run');
    for (const days of [1, 3, 9]) await S.ok('/sessions', { method: 'POST', body: { game_id: id.played, minutes: 45, ended_at: Date.now() - days * 864e5 } });
    // hours from long ago and no session
    id.old = await add('Tidal Past');
    await S.ok(`/games/${id.old}/playthroughs`, { method: 'POST', body: { platform: 'ps2', minutes: 600, year: 2004 } });
  });
  after(async () => { await browser?.close(); S?.close(); guard?.restore(); });

  const titles = (page) => page.locator('.game-cols .card h2').evaluateAll((hs) => hs.filter((h) => h.offsetParent).map((h) => h.textContent.trim()));
  const open = async (key, look, opts = {}) => {
    const h = await openPage(browser, S.origin, opts);
    try {
      await h.page.goto(`${S.origin}/game/${id[key]}`);
      await waitView(h.page); await h.settle();
      await look(h.page);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.page.close(); }
  };

  test('on a phone a game with sessions leads with them, then the charts; your plays follow the story', () => open('played', async (page) => {
    const got = await titles(page);
    assert.deepEqual(got.slice(0, 3), ['Recent sessions', 'Playtime over time', 'Activity']);
    assert.ok(got.indexOf('Your story with it') < got.indexOf('Your plays'), got.join(' | '));
    assert.ok(got.indexOf('Your plays') < got.indexOf('Notes & review'), got.join(' | '));
    // the first session is on the first screen and a half, not three screens down
    const top = await page.locator('#g-sessions').evaluate((el) => el.getBoundingClientRect().top + scrollY);
    assert.ok(top < 1300, `sessions start at ${top}px`);
    // every card is there once
    assert.equal(new Set(got).size, got.length);
  }, { viewport: PHONE }));

  test('a game with no session keeps its plays first', () => open('old', async (page) => {
    assert.equal((await titles(page))[0], 'Your plays');
  }, { viewport: PHONE }));

  test('side by side the columns are as they were, and a window made narrow is ordered anew', () => open('played', async (page) => {
    assert.equal(await page.locator('.game-cols > .stack').count(), 2);
    assert.equal((await titles(page))[0], 'Your plays');
    await page.setViewportSize({ width: 800, height: 900 });
    await page.waitForFunction(() => document.querySelectorAll('.game-cols > .stack').length === 1);
    assert.equal((await titles(page))[0], 'Recent sessions');
    await page.setViewportSize({ width: 1360, height: 900 });
    await page.waitForFunction(() => document.querySelectorAll('.game-cols > .stack').length === 2);
    assert.equal((await titles(page))[0], 'Your plays');
  }, { viewport: { width: 1360, height: 900 } }));

  test('a sheet that is open is not drawn over when the window changes width', () => open('played', async (page) => {
    await page.locator('#g-log').click();
    await page.locator('.modal').waitFor();
    await page.setViewportSize({ width: 800, height: 900 });
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.modal').count(), 1);
    assert.equal(await page.locator('.game-cols > .stack').count(), 2);
  }, { viewport: { width: 1360, height: 900 } }));
});
