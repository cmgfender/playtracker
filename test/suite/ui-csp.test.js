// The page runs under a Content-Security-Policy (no inline script, no inline handlers): the app
// itself never trips it, broken covers still fall back, and injected markup cannot run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, startApp, openPage, waitView, seed, HOUR } from './helpers/ui-e2e-harness.js';

test('the page under its Content-Security-Policy', { skip: skipReason || false, timeout: 120_000 }, async (t) => {
  const app = await startApp();
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); app.close(); });
  const s = await seed(app.ok, Date.now() - HOUR);

  const res = await fetch(`${app.origin}/`);
  const csp = res.headers.get('content-security-policy') || '';
  assert.match(csp, /script-src 'self' 'sha256-[A-Za-z0-9+/=]+'/);
  assert.match(csp, /object-src 'none'/);
  assert.doesNotMatch(csp, /unsafe-eval|script-src[^;]*unsafe-inline/);
  // API answers and other files carry none of it (not pages)
  assert.equal((await fetch(`${app.origin}/app.js`)).headers.get('content-security-policy'), null);

  const p = await openPage(browser, app.origin);
  const violations = [];
  await p.page.exposeFunction('__cspViolation', (v) => violations.push(v));
  await p.page.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => window.__cspViolation(`${e.violatedDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`)));
  for (const route of ['/', '/library', `/game/${s.ids.celeste}`, `/game/${s.ids.zelda}`, '/insights', '/sessions', '/settings', '/accounts', '/legends', '/milestones', '/wrapped', '/you']) {
    await p.page.goto(`${app.origin}${route}`);
    await waitView(p.page).catch(() => {});
    await p.settle();
  }
  assert.deepEqual(violations, [], 'the app itself never trips its policy');
  assert.deepEqual(p.rec.pageErrors, []);

  // Celeste's cover is on a host the test blocks: the failing image is removed, its placeholder shows
  await p.page.goto(`${app.origin}/library`);
  await waitView(p.page);
  await p.settle();
  await p.page.waitForFunction(() => ![...document.querySelectorAll('img[data-fail="remove"]')].some((i) => i.src.includes('celeste')), null, { timeout: 5000 });

  // markup that slipped past escaping does not run
  const ran = await p.page.evaluate(async () => {
    window.__xss = 0;
    const d = document.createElement('div');
    d.innerHTML = '<img src="data:," onerror="window.__xss=1"><a href="#" onclick="window.__xss=2" id="x-a">x</a>';
    document.body.append(d);
    document.getElementById('x-a').click();
    await new Promise((r) => setTimeout(r, 300));
    d.remove();
    return window.__xss;
  });
  assert.equal(ran, 0);

  // the Back link on a game page and the reload button keep working without inline handlers
  await p.page.goto(`${app.origin}/library`);
  await waitView(p.page);
  await p.page.goto(`${app.origin}/game/${s.ids.hollow}`);
  await waitView(p.page);
  await p.page.click('a.page-back[data-back]');
  await p.page.waitForURL(/\/library$/);
  await p.close();
});
