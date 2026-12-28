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
      const pane = page.locator('#homeassistant');
      await pane.getByText('Code accepted', { exact: true }).waitFor();
      const paired = await S.ok('/pair/' + pairing.id);
      await S.ok('/homeassistant/state', { headers: { authorization: 'Bearer ' + paired.token } });
      await pane.getByRole('button', { name: 'Check connection' }).click();
      await pane.getByText('Connected', { exact: true }).waitFor();
      const now = await call('GET', '/homeassistant');
      assert.equal(now.keys.length, 1); assert.equal(now.changes, false, 'off until it is turned on');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing runs off the side');
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await call('DELETE', '/homeassistant'); await h.close(); }
  });

  test('Home Assistant pairing can recover from a TV code and add a second connection', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE });
    const { page } = h;
    const start = (kind) => S.ok('/pair', { method: 'POST', body: { for: kind } });
    try {
      const wrong = await start('tv');
      await page.goto(S.origin + '/settings#homeassistant');
      await waitView(page);
      const code = page.locator('#ha-code');
      const pair = page.locator('[data-ha-pair] .primary');
      await code.fill(wrong.code);
      await pair.click();
      await page.locator('[data-ha-pair] .field-bad').filter({ hasText: 'Pair a TV' }).waitFor();
      assert.equal((await S.ok('/pair/' + wrong.id)).status, 'pending');
      const first = await start('homeassistant');
      await code.fill(first.code);
      await page.locator('label.switch:has(#ha-allow)').click();
      await pair.click();
      await page.locator('#homeassistant').getByText('Code accepted', { exact: true }).waitFor();
      const next = await start('homeassistant');
      await page.goto(S.origin + '/settings?pair=' + next.code + '#homeassistant');
      await waitView(page);
      await code.waitFor({ state: 'visible' });
      assert.equal(await code.inputValue(), next.code);
      await pair.click();
      await page.getByText(/2 connections share this permission/).waitFor();
      const after = await S.ok('/homeassistant');
      assert.equal(after.keys.length, 2);
      assert.equal(after.changes, true);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await S.ok('/homeassistant', { method: 'DELETE' }); await h.close(); }
  });

  test('a delayed live update has a retry and overnight play shows both days', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE });
    const { page } = h;
    let failed = true;
    const dates = await page.evaluate(() => [new Date(2026, 11, 20, 23, 30), new Date(2026, 11, 21, 1, 0)].map(d => d.toISOString()));
    try {
      await page.route('**/api/v1/homeassistant', route => route.fulfill({ json: {
        changes: false, keys: [{ created_at: Date.now(), last_used_at: Date.now() }],
        report: { on: true, last: { ok: !failed, at: Date.now() } },
        plays: [{ id: 'p', name: 'Living room', games: [], start: dates[0], end: dates[1], minutes: 90 }],
      } }));
      await page.route(/\/api\/v1\/reporting\/homeassistant\/send\?all=true$/, route => {
        failed = false;
        return route.fulfill({ json: { ok: true } });
      });
      await page.goto(S.origin + '/settings#homeassistant');
      await waitView(page);
      const pane = page.locator('#homeassistant');
      assert.equal(await pane.locator('.badge').first().textContent(), 'Updates delayed');
      assert.match(await pane.locator('.ha-play .sub').innerText(), /20.*21.*1h 30m/);
      await pane.getByRole('button', { name: 'Retry live update' }).click();
      await pane.locator('.badge.good').waitFor();
      assert.equal(failed, false);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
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
