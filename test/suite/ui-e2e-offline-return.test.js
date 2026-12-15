import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, installFetchGuard, startApp, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false, timeout: 120000 };
const title = 'Lantern Lake';
const password = 'local-test-only';

// A fresh profile for each journey, reopened after all browser processes exit.
// The iPhone case supplies the page shell and exercises the app's IndexedDB
// path. The browser case also tests the worker's copy of the page shell.
for (const phone of [false, true]) {
  test('Offline return • restart, retry and logout • ' + (phone ? 'iPhone page' : 'installed browser'), UI, async t => {
    const guard = installFetchGuard();
    const server = await startApp();
    const root = await mkdtemp(join(tmpdir(), 'vestigo-return-'));
    let context;
    let down = false;
    const errors = [];
    t.after(async () => {
      await context?.close();
      server.close();
      guard.restore();
      await rm(root, { recursive: true, force: true });
    });
    await server.ok('/games', { method: 'POST', body: { title, history: { minutes: 37 } } });
    await server.ok('/auth/password', { method: 'PUT', body: { password } });
    const open = async () => {
      await context?.close();
      context = await chromium.launchPersistentContext(root, {
        viewport: { width: 375, height: 667 }, locale: 'en-US', isMobile: true,
        hasTouch: true, reducedMotion: 'reduce', serviceWorkers: phone ? 'block' : 'allow',
      });
      context.setDefaultTimeout(12000);
      if (phone) await context.addInitScript(() => {
        window.vestigoApp = { mode: 'server', haptic() {}, nav() {}, openSettings() {} };
      });
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== server.origin) return route.abort();
        if (phone && down && url.pathname.startsWith('/api/')) return route.abort('internetdisconnected');
        return route.continue();
      });
      const page = context.pages()[0] || await context.newPage();
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(server.origin + '/library');
      return page;
    };
    const offline = async () => {
      down = true;
      if (!phone) {
        const listener = server.inst.server;
        await new Promise(resolve => { listener.close(resolve); listener.closeAllConnections(); });
      }
    };
    const online = async () => {
      down = false;
      if (!phone) await new Promise(resolve => server.inst.server.listen(Number(new URL(server.origin).port), '127.0.0.1', resolve));
    };
    // The cover fallback also contains a hidden copy of the title. Check
    // the actual library caption, including after the browser restarts.
    const game = page => page.locator('#lib-items .tile .t').filter({ hasText: /^Lantern Lake$/ });
    let page = await open();
    await page.locator('#login-password').waitFor();
    if (!phone) {
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
      await page.reload();
    }
    await page.locator('#login-password').fill(password);
    await page.locator('#login-form button').click();
    await game(page).waitFor();
    // Wait for the actual persisted copy, not an arbitrary sleep.
    await page.waitForFunction(async native => {
      if (!native) {
        const keys = await (await caches.open('vestigo-v2')).keys();
        return keys.some(k => k.url.includes('/api/v1/games?') && !k.url.includes('limit=1&') && !k.url.includes('limit=12&'));
      }
      return new Promise(resolve => {
        const req = indexedDB.open('vestigo-offline');
        req.onsuccess = () => {
          const db = req.result;
          const keys = db.transaction('answers').objectStore('answers').getAllKeys();
          keys.onsuccess = () => {
            db.close();
            resolve(keys.result.some(k => k.startsWith('/games?') && !k.includes('limit=1&') && !k.includes('limit=12&')));
          };
        };
      });
    }, phone);
    await offline();
    page = await open();
    await game(page).waitFor();
    await page.locator('#offline-bar [data-action=retry]').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await online();
    await page.locator('#offline-bar [data-action=retry]').click();
    await page.locator('#offline-bar [data-action=retry]').waitFor({ state: 'detached' });
    await game(page).waitFor();
    await page.goto(server.origin + '/more');
    await page.locator('#view [data-action="logout"]').click();
    await page.locator('#login-form').waitFor();
    await offline();
    page = await open();
    await page.locator('#retry-sign-in').waitFor();
    assert.equal(await page.locator('.shell').count(), 0);
    assert.ok(!(await page.locator('body').innerText()).includes(title));
    await online();
    await page.locator('#retry-sign-in').click();
    await page.locator('#login-form').waitFor();
    assert.deepEqual(errors, []);
    assert.deepEqual(guard.external, []);
  });
}
