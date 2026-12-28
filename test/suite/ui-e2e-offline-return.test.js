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
    const root = await mkdtemp(join(tmpdir(), 'vestigo-return-'));
    const server = await startApp({dbFile:join(root, 'library.db')});
    let context;
    let down = false;
    const errors = [];
    t.after(async () => {
      await context?.close();
      server.close();
      guard.restore();
      await rm(root, { recursive: true, force: true });
    });
    const saved = await server.ok('/games', { method:'POST', body:{title:'Morning Tide', history:{minutes:37}} });
    await server.ok('/backups', {method:'POST'});
    await server.ok('/games/' + saved.id, {method:'PATCH',body:{title}});
    await server.ok('/auth/password', { method: 'PUT', body: { password } });
    const open = async () => {
      await context?.close();
      context = await chromium.launchPersistentContext(join(root, 'profile'), {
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
    // Restore the same game ID under its saved title through Librarian.
    // Immediately relaunch offline, before opening the restored library.
    const detail = async page => page.evaluate(async id => {
      const {api} = await import('/app.js');
      try { return (await api('/games/' + id)).title; }
      catch (e) { if (e.offline) return null; throw e; }
    }, saved.id);
    assert.equal(await detail(page), title);
    await page.goto(server.origin + '/librarian/review');
    await page.locator('#lr-points').click();
    await page.locator('.lr-line[data-kind="scheduled"]').locator('[data-preview]').first().click();
    await page.locator('#lr-understand').check();
    await page.locator('#lr-restore').click();
    await page.locator('.toast-msg').filter({hasText:'Library restored'}).waitFor();
    await offline();
    page = await open();
    assert.equal(await detail(page), null);
    assert.equal(await game(page).count(), 0);
    await online();
    await page.goto(server.origin + '/library');
    await page.locator('#lib-items .tile .t').filter({hasText:/^Morning Tide$/}).waitFor();
    assert.equal(await detail(page), 'Morning Tide');
    // Make the writes through the page client. Restart without allowing a
    // live GET for the new title or list to repair stale offline answers.
    await page.evaluate(async id => {
      const {api} = await import('/app.js');
      await api('/games?limit=1&hidden=all');
      await api('/games?favorite=true&sort=playtime');
      await api('/games/' + id, {method:'PATCH',body:{title:'Evening Pond',notes:'Second playthrough',favorite:true}});
    }, saved.id);
    await offline();
    page = await open();
    await page.locator('#lib-items .tile .t').filter({hasText:/^Evening Pond$/}).waitFor();
    assert.equal(await detail(page), 'Evening Pond');
    const savedList = (page, path) => page.evaluate(async path => {
      const {api} = await import('/app.js');
      const list = await api(path);
      return [list.items.map(g => g.title),list.total,list.total_minutes,list.max_minutes];
    }, path);
    assert.deepEqual(await savedList(page,'/games?favorite=true&sort=playtime'),[['Evening Pond'],1,37,37]);
    await online();
    await page.evaluate(async id => {
      const {api} = await import('/app.js');
      await api('/games/' + id, {method:'DELETE'});
    }, saved.id);
    await offline();
    page = await open();
    assert.equal(await detail(page), null);
    assert.deepEqual(await savedList(page,'/games?limit=1&hidden=all'),[[],0,0,0]);
    assert.deepEqual(await savedList(page,'/games?favorite=true&sort=playtime'),[[],0,0,0]);
    await online();
    await page.goto(server.origin + '/more');
    const logout = page.locator('#view [data-action="logout"]');
    await logout.waitFor();
    // (a page still loading when the network goes shows the offline bar, which moves Log out under the tap)
    await page.waitForLoadState('networkidle');
    await offline();
    await logout.tap();
    const warning = page.locator('#view [role="alert"]').filter({ hasText: 'Couldn’t confirm sign-out' });
    await warning.waitFor();
    assert.equal(await page.locator('#login-form').count(), 0);
    assert.equal(await logout.isEnabled(), true);
    const checkRetry = async () => {
      assert.equal(await warning.count(), 1);
      assert.equal(await logout.getAttribute('aria-describedby'), await warning.getAttribute('id'));
      assert.ok(await warning.evaluate(el => el.getBoundingClientRect().bottom <= document.querySelector('.tabbar').getBoundingClientRect().top + 1));
      assert.ok(await logout.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), 'Log out stays tappable while the warning is visible');
    };
    await checkRetry();
    // A second failure should replace the message, never stack another.
    const retry = page.waitForRequest(r => r.url().endsWith('/api/v1/auth/logout') && r.method() === 'POST');
    await logout.tap();
    await retry;
    await page.waitForFunction(() => !document.querySelector('#view [data-action="logout"]').disabled);
    await checkRetry();
    await online();
    await logout.tap();
    await page.locator('#login-form').waitFor();
    assert.equal(await warning.count(), 0);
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
