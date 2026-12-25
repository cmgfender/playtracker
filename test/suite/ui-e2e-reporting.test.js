// Settings › Report to other apps: a short list by what each is for; one opens at a time to be set up.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-reporting.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, PHONE } from './helpers/ui-e2e-harness.js';

describe('Vestigo web UI, report to other apps', { skip: skipReason || false }, () => {
  let S; let browser; let guard;
  before(async () => { guard = installFetchGuard(); browser = await chromium.launch(); S = await startApp(); });
  after(async () => { S?.close(); await browser?.close(); guard?.restore(); });

  for (const [name, options] of [['a computer', {}], ['a phone', { viewport: PHONE }]]) test(`on ${name}: services are grouped and closed, and an empty box is named`, async () => {
    const h = await openPage(browser, S.origin, options);
    const { page } = h;
    try {
      const sent = [];
      page.on('request', (r) => { if (r.method() !== 'GET') sent.push(r.url()); });
      await page.goto(`${S.origin}/settings#reporting`);
      await waitView(page);
      const list = page.locator('#reporting');
      for (const title of ['Keep a list of your games', 'Post when you finish a game', 'Goals and your own servers']) await list.getByText(title, { exact: true }).waitFor();
      assert.equal(await list.locator('[data-rep] input:visible').count(), 0, 'no form is open');
      assert.equal(await list.locator('[data-rep="homeassistant"]').count(), 0, 'it has a section of its own');
      const one = list.locator('[data-rep="mastodon"]');
      await one.locator('summary').first().click();
      // who sees a post is chosen, not typed
      assert.deepEqual(await one.locator('select option').allInnerTexts(), ['Everyone', 'Everyone, but not in public timelines', 'Followers only']);
      await one.getByRole('button', { name: 'Save & test' }).click();
      await one.getByText('Fill this in first.').waitFor();
      assert.deepEqual(sent, []);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing runs off the side');
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  for (const [name, options] of [['a computer', {}], ['a phone', { viewport: PHONE }]]) test(`on ${name}: Home Assistant is let in with its code, and may change things only when allowed`, async () => {
    const h = await openPage(browser, S.origin, options);
    const { page } = h;
    const call = (method, path, body) => page.request.fetch(`${S.origin}/api/v1${path}`, { method, ...(body ? { data: body } : {}) }).then((r) => r.json());
    try {
      const pairing = await call('POST', '/pair', { name: 'Home Assistant', for: 'homeassistant' });
      await page.goto(`${S.origin}/settings?pair=${pairing.code}#homeassistant`);
      await waitView(page);
      assert.equal(await page.locator('#ha-code').inputValue(), pairing.code, 'the link brings the code along');
      await page.locator('#homeassistant button.primary').first().click();
      await page.locator('#homeassistant').getByText('Connected', { exact: true }).waitFor();
      const now = await call('GET', '/homeassistant');
      assert.equal(now.keys.length, 1); assert.equal(now.changes, false, 'off until it is turned on');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing runs off the side');
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await call('DELETE', '/homeassistant'); await h.close(); }
  });

  test('what a service turns down is said at the box it is about', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      await page.goto(`${S.origin}/settings#reporting`);
      await waitView(page);
      const cases = [
        ['mastodon', { url: 'not a site', token: 'abc' }, 'url', 'That is not a web address. It looks like https://mastodon.social.'],
        ['bluesky', { handle: 'me', password: 'x' }, 'handle', 'A handle looks like you.bsky.social.'],
        ['notion', { page: 'my page', token: 'abc' }, 'page', 'That is not a link to a Notion page. Copy it with Share › Copy link.'],
      ];
      for (const [id, values, at, words] of cases) {
        const one = page.locator(`#reporting [data-rep="${id}"]`);
        await one.locator('summary').first().click();
        for (const [k, v] of Object.entries(values)) await one.locator(`[name="${k}"]`).fill(v);
        await one.getByRole('button', { name: 'Save & test' }).click();
        await one.locator('.field', { has: page.locator(`[name="${at}"]`) }).getByText(words).waitFor();
        assert.equal(await one.locator(`[name="${at}"]`).getAttribute('aria-invalid'), 'true');
      }
      assert.equal(await page.locator('.toast').count(), 0);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });
});
