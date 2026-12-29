// A household inside the iPhone app: iOS draws the bars, so the page's own avatar is out of sight, and the
// screens without bars need their own way to the app's settings.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-household-app.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, skipReason, startApp, openPage, waitUntil, PHONE } from './helpers/ui-e2e-harness.js';

// A touch viewport with the host Mac's user agent looks like iPadOS. Give
// each app case the identity a real WebView reports, independent of the host.
for (const profile of [
  { device: 'iPhone', viewport: PHONE, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' },
  { device: 'iPad', viewport: { width: 768, height: 1024 }, userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' },
]) {
  test(`Household • in the ${profile.device} app every screen leads to App settings, More switches people, and an invitation can be pasted`,
    { skip: skipReason || false, timeout: 60000 }, t => householdJourney(t, profile));
}

async function householdJourney(t, { device, viewport, userAgent }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-family-app-'));
  const server = await startApp({ dbFile: path.join(dir, 'library.db'), password: 'home server' });
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const inApp = async () => {
    const h = await openPage(browser, server.origin, { viewport, phone: true, userAgent });
    h.page.setDefaultTimeout(8000);
    await h.page.addInitScript(() => {
      window.told = []; window.opened = 0;
      window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.3', openSettings() { window.opened++; }, share() {}, haptic() {}, nav() {}, pullToRefresh() {},
        bars(f) { window.fromApp = f; }, barState(s) { window.told.push(s); } });
    });
    return h;
  };
  const { page, rec } = await inApp();
  const click = (host, name) => host.getByRole('button', { name, exact: true }).click();
  const dialog = page.locator('dialog[open]');
  const covered = (want) => waitUntil(async () => (await page.evaluate(() => window.told.at(-1)?.covered)) === want, { message: `bars covered: ${want}` });
  const reachesSettings = async (where, p = page) => {
    await click(p, `${device} app settings`);
    assert.equal(await p.evaluate(() => { const n = window.opened; window.opened = 0; return n; }), 1, where);
  };
  await page.goto(`${server.origin}/settings#household`);
  await page.locator('#login-password').fill('home server');
  await page.locator('#login-form button').click();
  await click(page, 'Set up household');
  assert.equal(await dialog.locator('[name=device]').inputValue(), `My ${device}`);
  await covered(true);
  // a tap that reaches iOS's bars all the same does nothing behind the dialog
  await page.evaluate(() => window.fromApp({ tap: '/library' }));
  assert.equal(new URL(page.url()).pathname, '/settings');
  await click(dialog, 'Cancel');
  await covered(false);
  await click(page, 'Set up household');
  await dialog.getByLabel('Household name').fill('Home');
  await dialog.locator('[name=name]').fill('Alex');
  await dialog.locator('[name=current]').fill('home server');
  await dialog.locator('[name=password]').fill('Example personal');
  await click(dialog, 'Set up household');
  await click(dialog, 'I’ve saved it');
  await click(page, 'Add member');
  await dialog.locator('[name=name]').fill('Lee');
  await dialog.locator('[name=role]').selectOption({ label: 'Child' });
  await click(dialog, 'Continue');
  await page.locator('.hh-welcome [name=password]').fill('Example child');
  await reachesSettings('joining');
  await click(page, 'Join household');
  await click(dialog, 'I’ve saved it');
  await page.getByRole('heading', { name: 'Lee’s games' }).waitFor();
  await reachesSettings('a child’s games');
  await page.locator('.hh-profile').click();
  await click(dialog, 'Switch member');
  await page.getByText('Who’s here?').waitFor();
  await reachesSettings('who’s here');
  await click(page, 'Alex, Violet');
  await page.locator('.hh-welcome [name=password]').fill('Example personal');
  await reachesSettings('unlocking');
  await click(page, 'Unlock');
  await page.locator('.shell').waitFor();
  await page.goto(`${server.origin}/more`);
  await page.locator('.hh-account').click();
  await dialog.getByRole('button', { name: 'Switch member' }).waitFor();
  await covered(true);
  await click(dialog, 'Cancel');
  await covered(false);

  await page.goto(`${server.origin}/settings#household`);
  await click(page, 'Add member');
  await dialog.locator('[name=name]').fill('Sam');
  await dialog.locator('[name=method]').selectOption({ label: 'Invite a device' });
  await click(dialog, 'Continue');
  const link = await dialog.getByLabel('Private link').inputValue();
  const { page: phone, rec: other } = await inApp();
  await phone.goto(server.origin);
  await click(phone, 'I have an invitation link');
  await phone.locator('[name=link]').fill('http://home.test/library');
  await click(phone, 'Continue');
  await phone.getByText(/isn’t an invitation link/).waitFor();
  await phone.locator('[name=link]').fill(` ${link} `);
  await click(phone, 'Continue');
  await phone.locator('[name=password]').fill('Sam’s example');
  await click(phone, 'Join household');
  await click(phone, 'I’ve saved it');
  await phone.locator('.shell').waitFor();
  assert.deepEqual(rec.pageErrors, []);
  assert.deepEqual(other.pageErrors, []);
}

test('Household • a browser is offered neither', { skip: skipReason || false, timeout: 30000 }, async (t) => {
  const server = await startApp({});
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.close(); });
  const { page } = await openPage(browser, server.origin, { viewport: PHONE });
  await page.route('**/api/v1/auth/status', (r) => r.fulfill({ json: { authenticated: false, auth_enabled: true, runtime: 'server', household: { me: null, people: [], multiple: true } } }));
  await page.goto(server.origin);
  await page.getByRole('heading', { name: 'Unlock your library' }).waitFor();
  assert.equal(await page.locator('[data-hh-app], [data-hh="invited"]').count(), 0);
});
