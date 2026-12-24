// Settings › API tokens, TV & calendar: making a calendar link, copying it, and revoking it.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, toast, overflow, labelViolations, PHONE } from './helpers/ui-e2e-harness.js';

describe('Vestigo web UI, calendar link', { skip: skipReason || false }, () => {
  let S; let browser; let guard;
  before(async () => { guard = installFetchGuard(); browser = await chromium.launch(); S = await startApp(); });
  after(async () => { S?.close(); await browser?.close(); guard?.restore(); });

  test('make, copy, open and revoke a link, on a phone', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/settings#tokens`);
      await waitView(page);
      await page.locator('#cal-new').click();
      assert.match(await page.locator('.modal').innerText(), /Anyone with the link can see which games you played/);
      await page.locator('#cal-go').click();
      const url = await page.locator('#cal-url').innerText();
      assert.match(url, new RegExp(`^${S.origin}/calendar/[\\w-]{32}\\.ics$`));
      assert.equal(await page.locator('#cal-open').getAttribute('href'), url.replace('http:', 'webcal:'));
      assert.match(await page.locator('#cal-out').innerText(), /not https.*Google Calendar/s);
      assert.match(await (await page.request.get(url)).text(), /^BEGIN:VCALENDAR/);
      assert.equal((await overflow(page, PHONE.width)).culprit, null);
      assert.deepEqual(await labelViolations(page), []);
      // no clipboard on a plain http address: the link is still copied
      await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); document.addEventListener('copy', () => { window.copied = String(getSelection()); }); });
      await page.locator('#cal-copy').click();
      await toast(page, 'Copied');
      assert.equal((await page.evaluate(() => window.copied)).trim(), url);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/cal.png` });
      await page.locator('.modal .mf [data-close], .modal [data-close]').last().click();
      const row = page.locator('#tokens .item', { hasText: 'Calendar link' });
      // (the list is drawn again as the sheet closes: waited for, not read once)
      await row.filter({ hasText: /your sessions, nothing else/ }).waitFor();
      await row.locator('[data-revoke]').click();
      await page.locator('.modal .btn.danger').click();
      await waitUntil(async () => (await page.request.get(url)).status() === 404, { message: 'the link is gone' });
      // an API token shows up in the list however its sheet is closed
      await page.locator('#tok-new').click();
      await page.locator('#tok-name').fill('Kitchen display');
      await page.locator('#tok-go').click();
      await page.locator('#tok-copy').waitFor();
      const token = (await page.locator('#tok-out pre').innerText()).trim();
      await page.evaluate(() => { window.copied = null; });
      await page.locator('#tok-copy').click();
      await waitUntil(() => page.evaluate(() => window.copied), { message: 'the token is copied on plain http too' });
      assert.equal((await page.evaluate(() => window.copied)).trim(), token);
      await page.keyboard.press('Escape');
      await page.locator('#tokens .item', { hasText: 'Kitchen display' }).waitFor();
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  test('a link for upcoming releases says what it would show, and shows only that', async () => {
    const day = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
    S.app.db.prepare("INSERT INTO accounts(platform, name, created_at, config, state) VALUES ('steam', 'Wishes', 1, '{}', ?)").run(JSON.stringify({ steamid64: '1', wishlist: { steamid: '1', at: Date.now(), total: 3, games: [{ id: 5, title: 'Lantern & Tide', on: day }, { id: 6, title: 'Some Day', on: null }] } }));
    const h = await openPage(browser, S.origin, { viewport: PHONE });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/settings#tokens`);
      await waitView(page);
      await page.locator('#cal-new').click();
      await page.locator('#cal-shows').selectOption('calendar-releases');
      const about = page.locator('#cal-about');
      await about.filter({ hasText: /1 game to come\. Next: Lantern & Tide \(/ }).waitFor();
      assert.match(await about.innerText(), /1 more game has no month or day yet and is added once it does/);
      assert.match(await about.innerText(), /but not what you play/);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/cal-releases.png` });
      assert.equal((await overflow(page, PHONE.width)).culprit, null);
      assert.deepEqual(await labelViolations(page), []);
      await page.locator('#cal-shows').selectOption('calendar');
      assert.match(await about.innerText(), /which games you played/);
      await page.locator('#cal-shows').selectOption('calendar-releases');
      await page.locator('#cal-go').click();
      const ics = await (await page.request.get(await page.locator('#cal-url').innerText())).text();
      assert.match(ics, /SUMMARY:Lantern & Tide comes out/);
      assert.equal(ics.split('BEGIN:VEVENT').length, 2);
      await page.locator('.modal [data-close]').last().click();
      await page.locator('#tokens .item', { hasText: 'Upcoming releases link' }).filter({ hasText: /upcoming releases, nothing else/ }).waitFor();
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });
});
