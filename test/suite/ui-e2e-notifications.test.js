// Settings › Notifications: choosing ntfy, Gotify or Telegram, a test before anything is saved, and
// the token that never comes back to the page.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, toast, PHONE } from './helpers/ui-e2e-harness.js';

describe('Vestigo web UI, notifications', { skip: skipReason || false }, () => {
  let S; let browser; let guard; let answer = 200; const sent = [];
  before(async () => {
    guard = installFetchGuard();
    const inner = globalThis.fetch;
    globalThis.fetch = async (url, o) => {
      if (!String(url).startsWith('http://gotify.test')) return inner(url, o);
      sent.push({ url: String(url), token: o.headers['X-Gotify-Key'], body: JSON.parse(o.body) });
      return new Response('{}', { status: answer });
    };
    browser = await chromium.launch();
    S = await startApp();
  });
  after(async () => { S?.close(); await browser?.close(); guard?.restore(); });

  test('Gotify: a wrong token saves nothing, a right one is tested, saved and kept out of the page', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      await page.goto(`${S.origin}/settings#notifications`);
      await waitView(page);
      await page.locator('#nt-kind').selectOption('gotify');
      await page.locator('#nt-url').fill('http://gotify.test');
      await page.locator('#nt-token').fill('WRONG');
      answer = 401;
      await page.locator('#nt-save').click();
      await toast(page, 'the token is wrong or missing');
      assert.equal((await S.ok('/settings')).webhook_ready, false, 'nothing saved');
      answer = 200;
      await page.locator('#nt-token').fill('RIGHT');
      await page.locator('#nt-save').click();
      await toast(page, 'Test message sent through Gotify');
      await page.locator('#nt-off').waitFor();
      assert.equal(sent.at(-1).token, 'RIGHT');
      assert.match(sent.at(-1).body.message, /Test message/);
      assert.equal(await page.locator('#nt-token').getAttribute('placeholder'), 'Saved');
      assert.ok(!(await page.content()).includes('RIGHT'));
      assert.equal(await page.locator('#nt-url').inputValue(), 'http://gotify.test');
      // looking at another channel changes nothing
      await page.locator('#nt-kind').selectOption('telegram');
      assert.equal(await page.locator('#nt-chat').inputValue(), '');
      assert.equal((await S.ok('/settings')).webhook_kind, 'gotify');
      await page.locator('#nt-kind').selectOption('gotify');
      await page.locator('#nt-off').click();
      await toast(page, 'Notifications are off');
      assert.equal((await S.ok('/settings')).webhook_ready, false);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  test('a webhook address still saves as it is typed; on a phone every form fits', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/settings#notifications`);
      await waitView(page);
      await page.locator('[data-str="webhook_url"]').fill('https://hooks.example.test/x');
      const saved = page.waitForResponse((r) => r.url().endsWith('/settings') && r.request().method() === 'PUT');
      await page.locator('[data-str="webhook_url"]').press('Tab');
      await saved;
      const s = await S.ok('/settings');
      assert.deepEqual([s.webhook_kind, s.webhook_url, s.webhook_ready], ['webhook', 'https://hooks.example.test/••••••', true], 'the private part is not sent back');
      for (const kind of ['ntfy', 'gotify', 'telegram', 'apprise', 'webhook']) {
        await page.locator('#nt-kind').selectOption(kind);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), kind);
        if (kind === 'telegram' && process.env.SHOT) await page.locator('#notifications').screenshot({ path: process.env.SHOT });
      }
      assert.equal(await page.locator('[data-str="webhook_url"]').inputValue(), 'https://hooks.example.test/••••••');
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  test('what is missing or mistyped is said at its own box, and nothing is sent', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      const asked = [];
      page.on('request', (r) => { if (r.method() !== 'GET') asked.push(r.url()); });
      await page.goto(`${S.origin}/settings#notifications`);
      await waitView(page);
      const form = page.locator('#notifications');
      await page.locator('#nt-kind').selectOption('ntfy');
      await page.locator('#nt-url').fill('my-topic');
      await page.locator('#nt-save').click();
      await form.getByText('Type the server and the topic, such as https://ntfy.sh/your-topic').waitFor();
      assert.equal(await page.locator('#nt-url').getAttribute('aria-invalid'), 'true');
      // typing takes the words away
      await page.locator('#nt-url').fill('https://ntfy.sh/my-topic');
      assert.equal(await form.getByText('Type the server and the topic').count(), 0);
      await page.locator('#nt-kind').selectOption('telegram');
      await page.locator('#nt-save').click();
      await form.getByText('Paste the token @BotFather gave you.').waitFor();
      await page.locator('#nt-token').fill('123:abc');
      await page.locator('#nt-chat').fill('my chat');
      await page.locator('#nt-save').click();
      await form.getByText('The chat ID is a number').waitFor();
      await page.locator('#nt-kind').selectOption('webhook');
      await page.locator('#nt-hook').fill('discord');
      await page.locator('#nt-hook').press('Tab');
      await form.getByText('Paste the whole webhook URL. It starts with https://').waitFor();
      assert.deepEqual(asked, []);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });
});
