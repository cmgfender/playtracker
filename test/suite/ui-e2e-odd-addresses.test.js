// Vestigo web UI, end to end: addresses with a day or a platform that isn't one, and the System page's
// log filter when its answers come late, out of order or after the page was left.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-odd-addresses.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };

describe('Vestigo web UI: odd addresses and late answers', UI, () => {
  let browser; let guard; let S; let page; const errors = [];
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    const { id } = await S.ok('/games', { method: 'POST', body: { title: 'Hades', status: 'playing' } });
    await S.ok('/sessions', { method: 'POST', body: { game_id: id, minutes: 60, ended_at: Date.now() - 3_600_000 } });
    const put = S.db.prepare('INSERT INTO logs(time, level, source, message) VALUES (?, ?, ?, ?)');
    put.run(Date.now(), 'error', 'sync', 'first fault'); put.run(Date.now(), 'error', 'sync', 'second fault');
    ({ page } = await openPage(browser, S.origin));
    page.on('pageerror', (e) => errors.push(e.message));
  });
  after(async () => { await browser?.close(); await S?.close(); guard?.restore(); });
  const text = () => page.evaluate(() => document.querySelector('#view').innerText);

  test('a day or a platform that is not one names no “Invalid Date” or “undefined”', async () => {
    for (const path of ['/sessions?from=abc', '/sessions?to=2024-02-31x', '/sessions?from=0&to=99999', '/library?platform=constructor']) {
      await page.goto(S.origin + path); await waitView(page);
      assert.doesNotMatch(await text(), /Invalid Date|undefined/, path);
    }
    await page.goto(`${S.origin}/sessions?from=2001-01-01`); await waitView(page);
    assert.equal(await page.inputValue('#s-from'), '2001-01-01');
  });

  test('the log filter: nothing found says so, a late answer never replaces a newer one, and leaving is quiet', async () => {
    let hold = null;
    await page.route('**/api/v1/logs?*', async (r) => {
      if (hold && r.request().url().includes('q=first')) await hold;
      await r.continue();
    });
    await page.goto(`${S.origin}/system`); await waitView(page);
    const list = page.locator('#log-list');
    await page.fill('#log-q', 'zzz');
    await list.getByText('Nothing in the log matches “zzz”.').waitFor();
    let release; hold = new Promise((r) => { release = r; });
    const asked = page.waitForRequest(/q=first/);
    await page.fill('#log-q', 'first'); await asked;
    await page.fill('#log-q', 'second');
    await list.getByText('second fault').waitFor();
    const late = page.waitForResponse(/q=first/); release(); await late;
    await page.waitForTimeout(100);
    assert.equal(await list.getByText('first fault').count(), 0);
    await page.fill('#log-q', 'fault');
    const last = page.waitForResponse(/q=fault/);
    await page.click('a[href="/library"]'); await last;
    await page.waitForTimeout(100);
    assert.deepEqual(errors, []);
  });
});
