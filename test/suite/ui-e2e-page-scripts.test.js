// The page's scripts are named by their content (server.js versionedPage): a browser fetches each once,
// asks for none of them on the next visit, and still opens the app when the server is away.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, startApp, openPage, waitView } from './helpers/ui-e2e-harness.js';

let browser;
before(async () => { if (!skipReason) browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

test('each script is fetched once under one name, and none is fetched again on the next visit', { skip: skipReason || false }, async () => {
  const app = await startApp();
  const asked = [];
  app.inst.server.prependListener('request', (req) => { const u = new URL(req.url, app.origin); if (/\.(js|css)$/.test(u.pathname)) asked.push(u); });
  // (a context of its own: openPage watches every request, which turns the browser's cache off)
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${app.origin}/library`); await waitView(page);
    const paths = asked.map((u) => u.pathname);
    assert.ok(paths.length > 30, `${paths.length} scripts`);
    assert.equal(new Set(paths).size, paths.length, 'no module loads twice, under two names');
    assert.deepEqual(asked.filter((u) => !u.searchParams.get('v')).map((u) => u.pathname), [], 'every one by its content');
    asked.length = 0;
    await page.goto(`${app.origin}/stats`); await waitView(page);
    assert.deepEqual(asked.map(String), [], 'nothing asked for again');
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); await app.close(); }
});

test('with the offline worker: the app still opens when the server is away', { skip: skipReason || false }, async () => {
  const app = await startApp();
  const h = await openPage(browser, app.origin, { serviceWorkers: 'allow' });
  try {
    await h.page.goto(`${app.origin}/library`); await waitView(h.page);
    await h.page.evaluate(async () => { await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })); });
    await h.page.reload(); await waitView(h.page);
    const names = await h.page.evaluate(async () => { const c = await caches.open('vestigo-v2'); return (await c.keys()).map((r) => new URL(r.url)).filter((u) => u.pathname.endsWith('.js')).map((u) => u.pathname + u.search); });
    assert.deepEqual(names.filter((n) => n.includes('?')), [], 'kept under plain names, so old versions do not pile up');
    await h.page.context().setOffline(true);
    await h.page.reload(); await waitView(h.page);
    assert.ok(await h.page.locator('nav').count(), 'the app is there');
  } finally { await h.close(); await app.close(); }
});
