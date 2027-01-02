// Loading screens: the page's own name and tabs at once, then shapes where its parts will be.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-loading.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, PHONE } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

/** A page as the iPhone app shows it (app), or as a browser does. */
async function open(path, { app = true, theme = 'dark', viewport = PHONE } = {}) {
  const h = await openPage(browser, S.origin, { viewport, colorScheme: theme });
  if (app) await h.page.addInitScript(() => { window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.1', openSettings() {}, share() {}, haptic() {}, nav() {} }); });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}

describe('while a page loads', UI, () => {
  for (const [path, name] of [['/library', 'Library'], ['/stats', 'Activity'], ['/milestones', 'Trophy case'], ['/insights', 'Insights'], ['/settings', 'Settings']]) test(`${path} says ${name}, hides its shapes from a screen reader and moves nothing for someone who asked for that`, async () => {
    const h = await open('/');
    try {
      await h.page.emulateMedia({ reducedMotion: 'reduce' });
      let release; const held = new Promise((r) => { release = r; });
      await h.page.route('**/api/v1/**', async (r) => { if (/settings|auth|accounts|status/.test(r.request().url())) return r.continue().catch(() => {}); await held; return r.continue().catch(() => {}); });
      await h.page.goto(`${S.origin}${path}`, { waitUntil: 'domcontentloaded' });
      const sk = h.page.locator('#view .sk');
      if (await sk.waitFor({ timeout: 4000 }).then(() => true, () => false)) {
        assert.equal(await sk.locator('.sk-title').innerText(), name);
        assert.equal(await sk.getAttribute('aria-hidden'), 'true');
        assert.equal(await sk.locator('.skel').first().evaluate((e) => getComputedStyle(e).animationName), 'none');
        assert.ok(await h.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
      } else assert.equal(path, '/settings', 'only Settings can be ready before its shapes are');
      release(); await waitView(h.page);
      assert.equal(await h.page.locator('#view .sk').count(), 0);
    } finally { await h.close(); }
  });
});

describe('nothing moves once it is on screen', UI, () => {
  const top = (page, sel) => page.locator(sel).first().evaluate((e) => Math.round(e.getBoundingClientRect().top + scrollY));
  const SHELF = /\/games\?.*limit=12&/; // what a Library shelf asks for; the games below ask for more at a time
  /** Hold the answers whose address matches until the returned function is called. */
  const hold = async (page, address) => {
    let release; const held = new Promise((r) => { release = r; });
    await page.route((u) => u.pathname.startsWith('/api/v1/') && address.test(u.pathname + u.search), async (r) => { await held; await r.continue().catch(() => {}); });
    return release;
  };

  for (const app of [true, false]) test(`Activity: tabs and controls stand still when the charts come (${app ? 'in the app' : 'browser'})`, async () => {
    const h = await open('/', app ? {} : { app, viewport: { width: 1280, height: 900 } });
    try {
      const release = await hold(h.page, /^\/api\/v1\/stats\?/);
      await h.page.goto(`${S.origin}/stats`, { waitUntil: 'domcontentloaded' });
      await h.page.locator('#st-body > .sk').waitFor();
      assert.equal(await h.page.locator('#view .subnav').count(), 1, 'the tabs are there before the charts');
      const parts = ['#view .page-h h1', '#view .subnav', '#st-plat', '#st-body'];
      const before = []; for (const s of parts) before.push(await top(h.page, s));
      release(); await waitView(h.page); await h.page.locator('#st-body .kpis:not(.sk .kpis)').waitFor();
      const after = []; for (const s of parts) after.push(await top(h.page, s));
      assert.deepEqual(after, before);
      assert.equal(await h.page.locator('#view .subnav').count(), 1);
      assert.equal(await h.page.locator('#view .sk').count(), 0);
    } finally { await h.close(); }
  });

  test('Library: the games wait for the shelves above them', async () => {
    const h = await open('/');
    try {
      const release = await hold(h.page, SHELF);
      const answered = h.page.waitForResponse((r) => /\/games\?.*offset=/.test(r.url()) && !SHELF.test(r.url()));
      await h.page.goto(`${S.origin}/library`, { waitUntil: 'domcontentloaded' });
      await answered;
      await h.page.waitForTimeout(200);
      assert.equal(await h.page.locator('#lib-items [data-id], #lib-items a').count(), 0, 'no games under shelves that are still coming');
      assert.match(await h.page.locator('#lib-count').innerText(), /^[\d,]+ games · /, 'the count is said at once');
      const head = await top(h.page, '#lib-shelves');
      release(); await waitView(h.page);
      await h.page.locator('#lib-items a').first().waitFor();
      assert.equal(await top(h.page, '#lib-shelves'), head);
      assert.ok(await h.page.locator('#lib-shelves .shelf').count(), 'the shelves came');
    } finally { await h.close(); }
  });

  test('Library with a filter on: the buttons and tabs stand still when the games are counted', async () => {
    const h = await open('/');
    try {
      const release = await hold(h.page, /\/games\?.*offset=/);
      await h.page.goto(`${S.origin}/library?sort=title`, { waitUntil: 'domcontentloaded' });
      await h.page.locator('#view .subnav').waitFor();
      const parts = ['#view .page-h h1', '#view .page-h .row', '#view .subnav', '#lib-items'];
      const before = []; for (const s of parts) before.push(await top(h.page, s));
      release(); await waitView(h.page); await h.page.locator('#lib-items a').first().waitFor();
      const after = []; for (const s of parts) after.push(await top(h.page, s));
      assert.deepEqual(after, before);
    } finally { await h.close(); }
  });

  test('Library: shelves that never answer do not keep the games away', async () => {
    const h = await open('/');
    try {
      const release = await hold(h.page, SHELF);
      await h.page.goto(`${S.origin}/library`, { waitUntil: 'domcontentloaded' });
      await h.page.locator('#lib-items a').first().waitFor({ timeout: 5000 });
      release();
    } finally { await h.close(); }
  });

  test('Library: when the games cannot load there is nothing to skip to', async () => {
    const h = await open('/');
    try {
      await h.page.route((u) => u.pathname === '/api/v1/games' && u.searchParams.has('offset'), (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"no"}' }));
      await h.page.goto(`${S.origin}/library`);
      await h.page.locator('#lib-items [data-retry]').waitFor();
      assert.equal(await h.page.locator('#lib-count').innerText(), 'Library unavailable');
      assert.equal(await h.page.locator('#lib-jump:visible').count(), 0);
    } finally { await h.close(); }
  });

  // from one page of a section to the next: what each says below its title is longer or shorter
  const SECTION_PAGES = [['/library', '/franchises', '/legend/developers/all', '/librarian'], ['/stats', '/sessions'], ['/milestones', '/achievements'], ['/you', '/insights', '/legends', '/wrapped/' + new Date().getFullYear()]];
  const goTo = async (page, path) => {
    await page.evaluate(async (to) => { (await import('/app.js')).navigate(to, { root: true }); }, path);
    await page.waitForFunction((to) => location.pathname === to && document.querySelector('#view:not([hidden]) .subnav [aria-current]'), path);
    await waitView(page);
  };
  for (const [what, viewport, big] of [['on an iPhone', PHONE], ['on an iPhone, at the largest text size', PHONE, true], ['on an iPad', { width: 1024, height: 1100 }]]) {
    test(`a section's tabs stay under your finger from page to page (${what})`, async () => {
      const h = await open('/', { viewport });
      try {
        if (big) await h.page.evaluate(() => { document.documentElement.style.fontSize = '40px'; document.dispatchEvent(new Event('visibilitychange')); });
        if (big) assert.equal(await h.page.evaluate(() => document.documentElement.classList.contains('big-type')), true);
        for (const paths of SECTION_PAGES) {
          const tops = [];
          for (const path of paths) {
            await goTo(h.page, path);
            assert.equal(await h.page.locator('#view .subnav').count(), 1, path);
            tops.push(await top(h.page, '#view .subnav'));
            const labels = await h.page.locator('#view .subnav .chip').evaluateAll((chips) => chips.map((c) => {
              const r = document.createRange(); r.selectNodeContents(c); const t = r.getBoundingClientRect(); const b = c.getBoundingClientRect();
              return { name: c.textContent, cut: t.left < b.left - 1 || t.right > b.right + 1 || b.right > innerWidth };
            }));
            assert.deepEqual(labels.filter((l) => l.cut), [], `${path}: every label fits its tab`);
          }
          assert.deepEqual(tops, tops.map(() => tops[0]), paths.join(' '));
        }
      } finally { await h.close(); }
    });
  }

  test('the tabs of a page still loading are where the page will have them', async () => {
    const h = await open('/');
    try {
      const release = await hold(h.page, /^\/api\/v1\/(stats|summary|milestones)/);
      await h.page.evaluate(async () => { (await import('/app.js')).navigate('/milestones', { root: true }); });
      await h.page.locator('#view .sk .subnav').waitFor();
      const before = await top(h.page, '#view .sk .subnav');
      release(); await waitView(h.page);
      await h.page.waitForFunction(() => !document.querySelector('#view .sk') && document.querySelector('#view .subnav'));
      assert.equal(await top(h.page, '#view .subnav'), before);
    } finally { await h.close(); }
  });
});
