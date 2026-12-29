import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, DESKTOP, openPage, PHONE, skipReason, startApp, waitView } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false, timeout: 60000 };

// A sheet's own buttons close it. A slip of the hand must not take what was typed with it.
describe('Leaving a sheet', UI, () => {
  let S; let browser;
  before(async () => {
    S = await startApp();
    browser = await chromium.launch();
    await S.ok('/games', { method: 'POST', body: { title: 'Amber Harbor' } });
  });
  after(async () => { await browser?.close(); S?.close(); });

  /** Library, opened from Today, with a small sheet over it. */
  const open = async (viewport, words = 'half a note') => {
    const h = await openPage(browser, S.origin, { viewport, reducedMotion: 'reduce' });
    const { page } = h;
    await h.ctx.addInitScript(() => {
      window.watchers = [];
      window.CloseWatcher = class { constructor() { window.watchers.push(this); } destroy() { this.gone = true; } };
    });
    await page.goto(`${S.origin}/`);
    await waitView(page);
    await page.evaluate(async () => (await import('/app.js')).navigate('/library'));
    await waitView(page);
    await page.evaluate(async () => {
      (await import('/app.js')).modal({ title: 'A note', body: '<div class="field"><label>Note</label><textarea class="input" id="t-note"></textarea></div><input type="search" id="t-find" aria-label="Find">',
        foot: '<button class="btn" data-close>Cancel</button><button class="btn primary">Save</button>' });
    });
    await page.locator('#t-note').click();
    if (words) await page.keyboard.type(words);
    const sheets = () => page.locator('.overlay:not(.closing) .mh h2').allInnerTexts();
    const box = await page.locator('.modal').boundingBox();
    return { ...h, sheets, box };
  };
  const ASK = ['A note', 'Discard what you typed?'];
  const beside = (h) => [Math.max(10, h.box.x - 40), Math.max(10, h.box.y - 40)];

  test('words selected with the mouse and let go beside the sheet: it stays', UI, async () => {
    const h = await open(DESKTOP);
    try {
      const f = await h.page.locator('#t-note').boundingBox();
      await h.page.mouse.move(f.x + 60, f.y + 15);
      await h.page.mouse.down();
      await h.page.mouse.move(h.box.x - 60, f.y + 15, { steps: 5 });
      await h.page.mouse.up();
      assert.deepEqual(await h.sheets(), ['A note']);
      assert.equal(await h.page.locator('#t-note').inputValue(), 'half a note');
    } finally { await h.close(); }
  });

  test('a click beside it and Escape ask first, and Keep editing keeps the words', UI, async () => {
    const h = await open(DESKTOP);
    try {
      for (const go of [() => h.page.mouse.click(...beside(h)), () => h.page.keyboard.press('Escape')]) {
        await go();
        assert.deepEqual(await h.sheets(), ASK);
        await h.page.locator('.modal').last().getByRole('button', { name: 'Keep editing' }).click();
        assert.deepEqual(await h.sheets(), ['A note']);
        assert.equal(await h.page.locator('#t-note').inputValue(), 'half a note');
      }
      await h.page.keyboard.press('Escape');
      await h.page.getByRole('button', { name: 'Discard' }).click();
      assert.deepEqual(await h.sheets(), []);
    } finally { await h.close(); }
  });

  test('nothing typed, only a search, or its own button: it closes at once', UI, async () => {
    for (const [words, go] of [
      ['', (h) => h.page.mouse.click(...beside(h))],
      ['', async (h) => { await h.page.locator('#t-find').fill('amber'); await h.page.keyboard.press('Escape'); }],
      ['half a note', (h) => h.page.locator('.modal .mf').getByRole('button', { name: 'Cancel' }).click()],
      ['half a note', (h) => h.page.locator('.modal .mh').getByRole('button', { name: 'Close' }).click()],
    ]) {
      const h = await open(DESKTOP, words);
      try { await go(h); assert.deepEqual(await h.sheets(), []); } finally { await h.close(); }
    }
  });

  test('a sheet that saved and stays open to show the result closes at once', UI, async () => {
    const h = await open(DESKTOP);
    try {
      await h.page.locator('.modal .mf .btn.primary').evaluate((b) => b.remove());
      await h.page.keyboard.press('Escape');
      assert.deepEqual(await h.sheets(), []);
    } finally { await h.close(); }
  });

  test('on a phone: the first tap beside it puts the keyboard away, a tap or a swipe after that asks', UI, async () => {
    const h = await open(PHONE);
    try {
      await h.page.touchscreen.tap(...beside(h));
      assert.deepEqual(await h.sheets(), ['A note']);
      assert.notEqual(await h.page.evaluate(() => document.activeElement.id), 't-note');
      await h.page.touchscreen.tap(...beside(h));
      assert.deepEqual(await h.sheets(), ASK);
      await h.page.locator('.modal').last().getByRole('button', { name: 'Keep editing' }).click();
      await h.page.mouse.move(h.box.x + 100, h.box.y + 20);
      await h.page.mouse.down();
      await h.page.mouse.move(h.box.x + 100, h.box.y + 20 + h.box.height * 0.6, { steps: 5 });
      await h.page.mouse.up();
      assert.deepEqual(await h.sheets(), ASK);
      assert.equal(await h.page.locator('.modal').first().evaluate((m) => m.style.transform), '', 'back in its place');
    } finally { await h.close(); }
  });

  for (const words of ['', 'half a note']) {
    test(`Back with a sheet open${words ? ' and words in it asks' : ' closes it'}, and the page under it stays`, UI, async () => {
      const h = await open(PHONE, words);
      try {
        const path = () => new URL(h.page.url()).pathname;
        await h.page.evaluate(() => { window.first = document.querySelector('#view').firstElementChild; history.back(); });
        await h.page.waitForTimeout(400);
        assert.deepEqual(await h.sheets(), words ? ASK : []);
        assert.equal(path(), '/library');
        assert.equal(await h.page.evaluate(() => window.first.isConnected), true, 'the page was not drawn again');
        if (words) await h.page.getByRole('button', { name: 'Discard' }).click();
        // and the next Back leaves the page, as ever
        await h.page.evaluate(() => history.back());
        await h.page.waitForFunction(() => location.pathname === '/');
        await waitView(h.page);
      } finally { await h.close(); }
    });
  }

  test('Back with a sheet over a Settings section, on a phone: the section stays, and the next Back leaves it', UI, async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE, reducedMotion: 'reduce' });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/`);
      await waitView(page);
      await page.evaluate(async () => (await import('/app.js')).navigate('/settings'));
      await waitView(page);
      await page.locator('[data-open="tokens"]').click();
      await page.waitForFunction(() => location.hash === '#tokens');
      await page.evaluate(async () => { (await import('/app.js')).modal({ title: 'A note', body: '<p>One</p>' }); });
      const at = () => page.evaluate(() => [location.pathname + location.hash, document.querySelectorAll('.overlay:not(.closing)').length]);
      await page.evaluate(() => history.back());
      await page.waitForTimeout(400);
      assert.deepEqual(await at(), ['/settings#tokens', 0]);
      await page.waitForTimeout(700);
      await page.evaluate(() => history.back());
      await page.waitForFunction(() => location.pathname === '/settings' && !location.hash);
      await page.evaluate(() => history.back());
      await page.waitForFunction(() => location.pathname === '/');
    } finally { await h.close(); }
  });

  test('a search inside a sheet has nothing to lose: it closes at once', UI, async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP, reducedMotion: 'reduce' });
    const { page } = h;
    try {
      const g = (await S.ok('/games?limit=1')).items[0];
      await page.goto(`${S.origin}/game/${g.id}`);
      await waitView(page);
      await page.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: /Same game as another/ }).or(page.getByRole('button', { name: /Same game as another/ })).first().click();
      await page.getByLabel('Search your games').fill('amb');
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.overlay:not(.closing)').count(), 0);
    } finally { await h.close(); }
  });

  test('Android: its Back button is heard by the sheet that is open, and by none once it is closed', UI, async () => {
    const h = await open(PHONE);
    try {
      const live = () => h.page.evaluate(() => window.watchers.filter((w) => !w.gone).length);
      const press = () => h.page.evaluate(() => { const w = window.watchers.filter((x) => !x.gone).pop(); w.gone = true; w.onclose(); });
      assert.equal(await live(), 1);
      await press();
      assert.deepEqual(await h.sheets(), ASK);
      await press(); // Back again: no, keep it
      await h.page.waitForTimeout(100);
      assert.deepEqual(await h.sheets(), ['A note']);
      assert.equal(await live(), 1, 'the sheet listens again');
      await h.page.locator('.modal .mf').getByRole('button', { name: 'Cancel' }).click();
      assert.equal(await live(), 0);
    } finally { await h.close(); }
  });
});
