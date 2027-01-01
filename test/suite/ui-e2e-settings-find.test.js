// Settings for someone new: a search in everyday words leads somewhere useful, a value that can't be
// saved is said plainly and put back, and details that don't work are never kept.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-settings-find.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, toast, fieldError, overflow, DESKTOP, PHONE } from './helpers/ui-e2e-harness.js';

describe('Settings, found and understood', { skip: skipReason || false }, () => {
  let S; let browser; let guard;
  before(async () => {
    guard = installFetchGuard();
    const inner = globalThis.fetch;
    globalThis.fetch = async (url, o) => (String(url).startsWith('https://id.twitch.tv/') ? new Response('{"message":"invalid client"}', { status: 403 }) : inner(url, o));
    browser = await chromium.launch();
    S = await startApp();
    seedDemo(S.app.db);
  });
  after(async () => { S?.close(); await browser?.close(); guard?.restore(); });

  const at = async (id, viewport, run) => {
    const h = await openPage(browser, S.origin, { viewport });
    try {
      await h.page.goto(`${S.origin}/settings${id ? `#${id}` : ''}`);
      await waitView(h.page);
      await run(h.page);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  };

  test('everyday words find the service, the import guide, the page or the reason', () => at('', DESKTOP, async (page) => {
    const search = async (words) => {
      await page.locator('#set-q').fill(words);
      return page.$$eval('.set-hit', (els) => els.map((el) => el.querySelector('.ttl').textContent));
    };
    await page.locator('#set-q').fill('nintendo');
    await page.locator('.set-hit', { hasText: 'Connect Nintendo' }).waitFor();
    assert.ok((await search('steam')).includes('Steam'), 'one that is connected is not offered as new');
    assert.ok((await search('epic')).includes('Connect GameScrobbler'));
    assert.ok((await search('retroarch')).includes('Import from RetroArch'));
    assert.equal((await search('undo'))[0], 'Recent fixes');
    assert.equal((await search('restore'))[0], 'Restore points');
    assert.ok((await search('wrong hours')).includes('Checkup'));
    assert.equal((await search('what\'s new'))[0], 'Release notes');
    assert.ok(!(await search('switch')).includes('Twitch client ID'));
    // a section's own words don't bring every row of it along
    assert.deepEqual(await search('dark mode'), ['Appearance']);
    for (const [words, says] of [['text size', /in your browser/], ['24 hour', /Clock times follow/], ['time zone', /server’s time zone/], ['erase', /no button that erases/]]) {
      await search(words);
      assert.match(await page.locator('.set-none').textContent(), says);
    }
    await search('nintendo');
    await page.locator('.set-hit', { hasText: 'Connect Nintendo' }).click();
    await page.locator('.modal h2', { hasText: 'Connect Nintendo' }).waitFor();
    assert.equal(new URL(page.url()).search, '', 'a reload does not open it again');
  }));

  test('an import guide opens at the app that was searched for', () => at('', PHONE, async (page) => {
    await page.locator('#set-q').fill('lutris');
    await page.locator('.set-hit', { hasText: 'Import from Lutris' }).click();
    assert.ok(await page.locator('.imp-guide p', { hasText: 'Lutris' }).first().isVisible());
  }));

  test('a number or time that can’t be saved is said plainly, and the saved one comes back', () => at('detection', PHONE, async (page) => {
    const box = page.locator('[data-num="min_session_minutes"]');
    const before = (await S.ok('/settings')).min_session_minutes;
    for (const bad of ['', '999', '1.5']) {
      await box.fill(bad);
      await box.press('Tab');
      await toast(page, 'Type a whole number from 0 to 120.');
      assert.equal(await box.inputValue(), String(before));
      assert.equal((await S.ok('/settings')).min_session_minutes, before, 'an emptied box is not saved as 0');
    }
    await box.fill('5');
    await box.press('Tab');
    await page.locator('#detection .saved').waitFor();
    await box.fill('');
    await box.press('Tab');
    assert.equal(await box.inputValue(), '5', 'back to the one saved last');
    await S.ok('/settings', { method: 'PUT', body: { min_session_minutes: before } });
  }));

  test('IGDB: what is missing is said at its box, and refused details are not kept', () => at('metadata', DESKTOP, async (page) => {
    const go = page.locator('#ig-f button.primary');
    await go.click();
    await fieldError(page, 'ig-id', 'Paste the client ID from Twitch.');
    await page.locator('#ig-id').fill('abc');
    await go.click();
    await fieldError(page, 'ig-secret', 'Paste the client secret from Twitch.');
    await page.locator('#ig-secret').fill('nope');
    await go.click();
    await toast(page, 'Twitch refused');
    assert.equal(await page.locator('#ig-secret').inputValue(), 'nope', 'what was typed stays, to put right');
    const s = await S.ok('/settings');
    assert.equal(s.igdb_client_id || '', '');
    assert.equal(s.igdb_secret_set, false);
  }));

  test('Report to other apps: a box finds one of many, and says when there is none', () => at('reporting', PHONE, async (page) => {
    const shown = () => page.$$eval('#reporting .rep-off', (els) => els.filter((el) => el.offsetParent).map((el) => el.querySelector('h2').textContent));
    const all = (await shown()).length;
    assert.ok(all > 8);
    await page.locator('[data-rep-find]').fill('notion');
    assert.deepEqual(await shown(), ['Notion']);
    await page.locator('[data-rep-find]').fill('friendster');
    assert.deepEqual(await shown(), []);
    assert.match(await page.locator('[data-rep-none]').textContent(), /can’t send to “friendster” yet/);
    await page.locator('[data-rep-find]').fill('');
    assert.equal((await shown()).length, all);
  }));

  for (const [name, viewport] of [['a phone', PHONE], ['a computer', DESKTOP]]) {
    test(`Back to defaults puts one section's look back, and Undo brings yours back, on ${name}`, () => at('', viewport, async (page) => {
      await S.ok('/settings', { method: 'PUT', body: { theme: 'light', ui_density: 'compact', currency: 'EUR', week_starts_on: 0, cover_size: 'l' } });
      await page.goto(`${S.origin}/settings#appearance`);
      await page.reload();
      await waitView(page);
      const now = async () => { const s = await S.ok('/settings'); return [s.theme, s.ui_density, s.currency, s.week_starts_on, s.cover_size]; };
      const reset = page.locator('[data-defaults=appearance]');
      await reset.click();
      await toast(page, 'Back to defaults');
      assert.deepEqual(await now(), ['auto', 'comfortable', 'EUR', 0, 'l'], 'the money, the week and the other sections stay');
      await reset.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('#appearance').isVisible(), true, 'the section stays open');
      await page.locator('#toasts .toast-act', { hasText: 'Undo' }).click();
      await reset.waitFor({ state: 'visible' });
      assert.deepEqual(await now(), ['light', 'compact', 'EUR', 0, 'l']);
      const o = await overflow(page);
      assert.equal(o.culprit, null);
      // a change made here brings the button, without a reload
      await page.goto(`${S.origin}/settings#library`);
      await page.reload();
      await waitView(page);
      await page.locator('[data-defaults=library]').click();
      await page.locator('[data-defaults=library]').waitFor({ state: 'hidden' });
      await page.locator('#library .switch').click();
      await page.locator('[data-defaults=library]').waitFor({ state: 'visible' });
      await page.locator('[data-defaults=library]').click();
      await page.locator('[data-defaults=library]').waitFor({ state: 'hidden' });
      assert.equal((await S.ok('/settings')).library_hide_unplayed, false);
    }));
  }

  test('Undo pressed on another page brings that page back as it was, and long decimal hours have their comma', () => at('', DESKTOP, async (page) => {
    await S.ok('/settings', { method: 'PUT', body: { time_format: 'decimal', dashboard_layout: 'recent,kpis' } });
    const undone = async (id, shows) => {
      await page.goto(`${S.origin}/settings#${id}`);
      await page.reload();
      await waitView(page);
      await page.locator(`[data-defaults=${id}]`).click();
      await toast(page, 'Back to defaults');
      await page.locator('.side a[href="/library"]').click();
      await page.locator('#lib-items .t').first().waitFor();
      if (id === 'home') { await page.locator('.side a[href="/"]').last().click(); await page.locator('#view').getByText('Top games', { exact: false }).first().waitFor(); }
      await page.locator('#toasts .toast-act', { hasText: 'Undo' }).click();
      await shows();
    };
    // (whole hours have no decimal: the demo's total is one on some days)
    await undone('appearance', () => page.locator('.page-h').getByText(/\d,\d{3}(\.\d)?h total/).waitFor());
    await undone('home', () => page.waitForFunction(() => !/Top games/.test(document.querySelector('#view').innerText)));
    await S.ok('/settings', { method: 'PUT', body: { time_format: 'hm', dashboard_layout: (await S.ok('/settings')).display_defaults.dashboard_layout } });
  }));

  test('each download says what it is, and fits a phone', () => at('export', PHONE, async (page) => {
    assert.deepEqual(await page.$$eval('#export .setting > a[download]', (els) => els.map((el) => el.getAttribute('href'))), ['/api/v1/export', '/api/v1/export?format=csv', '/api/v1/export/ryot', '/api/v1/backup']);
    // the file for Ryot can start at a day, and a day still to come downloads nothing
    const ryot = page.locator('#export a[aria-label="Download a file for Ryot"]');
    const since = page.getByLabel('New since');
    await since.fill('2025-03-09');
    assert.equal(await ryot.getAttribute('href'), '/api/v1/export/ryot?since=2025-03-09');
    await since.fill('2999-01-01');
    assert.equal(await ryot.evaluate((a) => a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))), false);
    await since.fill('');
    assert.equal(await ryot.getAttribute('href'), '/api/v1/export/ryot');
    const o = await overflow(page);
    assert.equal(o.culprit, null);
    assert.ok(o.doc <= PHONE.width);
  }));
});
