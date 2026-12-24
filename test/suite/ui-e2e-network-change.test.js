import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, openPage, PHONE, skipReason, startApp, waitView } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false, timeout: 60000 };

// A phone fires "online" each time it moves between Wi-Fi and mobile data, also when no request failed.
describe('The network changes while a page is in use', UI, () => {
  let S; let browser;
  before(async () => {
    S = await startApp();
    browser = await chromium.launch();
    await S.ok('/import', { method: 'POST', body: { games: ['Amber', 'Birch', 'Cedar', 'Dune'].map((n) => ({ title: `${n} Harbor`, platform: 'steam', playtime_minutes: 60 })) } });
  });
  after(async () => { await browser?.close(); S?.close(); });

  const open = async (path) => {
    const h = await openPage(browser, S.origin, { viewport: PHONE });
    await h.page.goto(S.origin + path);
    await waitView(h.page);
    await h.page.evaluate(() => { window.first = document.querySelector('#view').firstElementChild; });
    return h;
  };
  /** A request of this page is lost on the way. */
  const lose = async (page) => {
    await page.route('**/api/v1/tags', (r) => r.abort('internetdisconnected'));
    await page.evaluate(async () => { await (await import('/app.js')).api('/tags').catch(() => {}); });
    await page.unroute('**/api/v1/tags');
  };
  const online = async (page) => {
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(500);
    await waitView(page);
    return page.evaluate(() => !window.first.isConnected); // drawn again?
  };

  for (const lost of [false, true]) {
    const when = lost ? 'a request was lost' : 'nothing was lost';
    test(`${when} • words typed in a form stay`, UI, async () => {
      const h = await open('/settings#security');
      try {
        if (lost) await lose(h.page);
        await h.page.locator('#pw-new').fill('half a passw');
        assert.equal(await online(h.page), false);
        assert.equal(await h.page.locator('#pw-new').inputValue(), 'half a passw');
        await h.page.locator('#pw-new').blur();
        assert.equal(await online(h.page), false, 'also with the keyboard away');
        assert.equal(await h.page.locator('#pw-new').inputValue(), 'half a passw');
      } finally { await h.close(); }
    });

    test(`${when} • an import being looked at stays`, UI, async () => {
      const h = await open('/settings#import');
      try {
        if (lost) await lose(h.page);
        await h.page.setInputFiles('#imp-file', { name: 'games.csv', mimeType: 'text/csv', buffer: Buffer.from('title,platform,playtime_minutes\nElm Harbor,steam,60\n') });
        await h.page.locator('#imp-apply').waitFor();
        assert.equal(await online(h.page), false);
        assert.equal(await h.page.locator('#imp-apply').count(), 1);
      } finally { await h.close(); }
    });

    test(`${when} • games picked in Library stay picked`, UI, async () => {
      const h = await open('/library');
      try {
        if (lost) await lose(h.page);
        await h.page.locator('#view button', { hasText: /^Select$/ }).click();
        for (const n of [0, 1, 2]) await h.page.locator('#lib-items [data-game]').nth(n).click();
        assert.equal(await online(h.page), false);
        assert.match(await h.page.locator('#lib-bulk').innerText(), /3 selected/);
      } finally { await h.close(); }
    });
  }

  test('a page that has everything stays as it is; one that lost a request is drawn again', UI, async () => {
    const h = await open('/library');
    try {
      assert.equal(await online(h.page), false);
      await lose(h.page);
      assert.equal(await online(h.page), true);
      await h.page.evaluate(() => { window.first = document.querySelector('#view').firstElementChild; });
      assert.equal(await online(h.page), false, 'once is enough');
    } finally { await h.close(); }
  });

  test('drawn again, a search keeps its words and its results', UI, async () => {
    const h = await open('/settings');
    try {
      await lose(h.page);
      await h.page.locator('#set-q').fill('backup');
      await h.page.locator('#set-hits:not([hidden])').waitFor();
      assert.equal(await online(h.page), true);
      assert.equal(await h.page.locator('#set-q').inputValue(), 'backup');
      assert.match(await h.page.locator('#set-hits').innerText(), /backup/i);
    } finally { await h.close(); }
  });
});
