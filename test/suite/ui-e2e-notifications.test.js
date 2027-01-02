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
      if (/^https?:\/\/(fluxer\.test|discord\.com)\//.test(url) && !o.body) return Response.json({ id: '1', avatar: null });
      if (/^https?:\/\/(fluxer\.test|discord\.com)\//.test(url)) { sent.push({ url: String(url), body: JSON.parse(o.body) }); return Response.json(answer === 200 ? { id: '1' } : { code: 'UNKNOWN_WEBHOOK' }, { status: answer }); }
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

  test('Fluxer: another service’s link is told apart, and its own gets a card, is saved and is hidden', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h; const token = 'aB1'.repeat(22).slice(0, 64); const link = `http://fluxer.test/api/webhooks/1234567890123456789/${token}`;
    try {
      await page.goto(`${S.origin}/settings#notifications`);
      await waitView(page);
      const form = page.locator('#notifications'); const before = sent.length;
      await page.locator('#nt-kind').selectOption('fluxer');
      assert.equal(await page.locator('#nt-token').count(), 0, 'one box is all it needs');
      for (const [typed, says] of [['https://discord.com/api/webhooks/1234567890123456789/abc', 'That is a Discord link'], ['http://fluxer.test/channels/1', 'Paste the whole webhook URL from Fluxer']]) {
        await page.locator('#nt-url').fill(typed);
        await page.locator('#nt-save').click();
        await form.getByText(says).waitFor();
      }
      assert.equal(sent.length, before);
      await page.locator('#nt-url').fill(link);
      answer = 404;
      await page.locator('#nt-save').click();
      await toast(page, 'no longer knows that webhook');
      assert.equal((await S.ok('/settings')).webhook_ready, false, 'nothing saved');
      answer = 200;
      await page.locator('#nt-save').click();
      await toast(page, 'Test message sent through Fluxer');
      await page.locator('#nt-off').waitFor();
      assert.deepEqual([sent.at(-1).url, sent.at(-1).body.embeds[0].title], [`${link}?wait=true`, 'Notifications work']);
      assert.ok(!(await page.content()).includes(token));
      // the saved one is used as it is, and only whole ones are taken over the API
      await page.locator('#nt-save').click();
      await toast(page, 'Test message sent through Fluxer');
      assert.equal(sent.at(-1).url, `${link}?wait=true`);
      await assert.rejects(S.ok('/settings', { method: 'PUT', body: { webhook_kind: 'fluxer', webhook_url: 'https://fluxer.test/x' } }), /400|Fluxer channel/);
      await page.locator('#nt-off').click();
      await toast(page, 'Notifications are off');
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  test('Discord: its own choice, also for a link saved as a plain webhook before it had one', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h; const link = 'https://discord.com/api/webhooks/1234567890123456789/abc_DEF-ghi';
    try {
      answer = 200;
      await S.ok('/settings', { method: 'PUT', body: { webhook_kind: 'webhook', webhook_url: link } });
      await page.goto(`${S.origin}/settings#notifications`);
      await waitView(page);
      assert.deepEqual([await page.locator('#nt-kind').inputValue(), await page.locator('#nt-url').inputValue()], ['discord', 'https://discord.com/••••••']);
      if (process.env.SHOTS) await page.locator('#notifications').screenshot({ path: `${process.env.SHOTS}/discord.png` });
      await page.locator('#nt-save').click();
      await toast(page, 'Test message sent through Discord');
      assert.deepEqual([sent.at(-1).url, sent.at(-1).body.embeds[0].title], [`${link}?wait=true`, 'Notifications work']);
      await page.locator('#nt-url').fill('https://discord.com/channels/1/2');
      await page.locator('#nt-save').click();
      await page.locator('#notifications').getByText('Paste the whole webhook URL from Discord').waitFor();
      // (an address sent alone, as other programs do, is a plain webhook's)
      const s = await S.ok('/settings', { method: 'PUT', body: { webhook_url: 'https://hooks.example.test/y' } });
      assert.deepEqual([s.webhook_kind, s.webhook_ready], ['webhook', true]);
      await S.ok('/settings', { method: 'PUT', body: { webhook_kind: 'webhook', webhook_url: '' } });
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
      for (const kind of ['ntfy', 'gotify', 'telegram', 'apprise', 'discord', 'fluxer', 'webhook']) {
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
