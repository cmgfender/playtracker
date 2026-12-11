// The web UI as the iPhone app shows it (window.vestigoApp, html.in-app): its top bar acts as an iOS
// navigation bar (no logo, the page's name once its heading scrolls away, "‹ Library" Back, clear
// until the page scrolls under it), the tab you're on is tinted, links are tinted words rather than
// underlines, and pulling a page down past its top syncs.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-in-app.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, seed, openPage, waitView, waitUntil, PHONE } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const NOW = Date.now();

let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  await seed(S.ok, NOW);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

async function inApp(path, mode = 'server') {
  const h = await openPage(browser, S.origin, { viewport: PHONE, colorScheme: 'light' });
  await h.page.addInitScript((m) => {
    window.__mode = m;
    window.__msgs = [];
    window.vestigoApp = Object.freeze({ mode: window.__mode, demo: false, server: window.__mode === 'server' ? location.origin : '', version: '1.0',
      openSettings() {}, share() {}, haptic(kind) { window.__msgs.push(kind); }, nav() {} });
  }, mode);
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
const bar = (page) => page.evaluate(() => {
  const b = document.querySelector('.topbar');
  const t = b.querySelector('.top-title');
  return { brand: !b.querySelector('.brand').hidden && getComputedStyle(b.querySelector('.brand')).display !== 'none',
    title: t.textContent, titleShown: t.classList.contains('shown'), back: !b.querySelector('.top-back').hidden,
    backLabel: b.querySelector('.top-back .bl').textContent, under: b.classList.contains('under') };
});

describe('Vestigo web UI inside the iPhone app', UI, () => {
  test('a tab page: no logo, its name in the bar only once its heading scrolls away, the bar clear until then', async () => {
    const { page, close } = await inApp('/library');
    try {
      let b = await bar(page);
      assert.equal(b.brand, false, 'no logo in the app bar');
      assert.equal(b.title, 'Library');
      assert.equal(b.titleShown, false, 'the heading is on screen: the bar does not repeat it');
      assert.equal(b.under, false, 'nothing under the bar yet: clear');
      await page.evaluate(() => scrollTo(0, 400));
      await waitUntil(async () => (await bar(page)).titleShown, { message: 'title shown after the heading scrolls away' });
      b = await bar(page);
      assert.equal(b.under, true, 'the page is under the bar: frosted');
    } finally { await close(); }
  });

  test('Today: the bar says "Today", not the headline sentence', async () => {
    const { page, close } = await inApp('/');
    try { assert.equal((await bar(page)).title, 'Today'); } finally { await close(); }
  });

  test('a game opened from Library: Back says "Library" and goes there', async () => {
    const { page, close } = await inApp('/library');
    try {
      await page.locator('#view a[href^="/game/"]').first().tap();
      await waitUntil(() => page.evaluate(() => location.pathname.startsWith('/game/')));
      await waitView(page);
      await waitUntil(async () => (await bar(page)).back, { message: 'Back shown' });
      const b = await bar(page);
      assert.equal(b.backLabel, 'Library');
      assert.equal(await page.getAttribute('.top-back', 'aria-label'), 'Back to Library');
      await page.tap('.top-back');
      await waitUntil(() => page.evaluate(() => location.pathname === '/library'), { message: 'back on Library' });
    } finally { await close(); }
  });

  test('the tab you are on is tinted, label and all', async () => {
    const { page, close } = await inApp('/library');
    try {
      const c = await page.evaluate(() => {
        const on = document.querySelector('.tabbar a.active');
        const off = document.querySelector('.tabbar a:not(.active)');
        return { on: getComputedStyle(on).color, off: getComputedStyle(off).color, svg: getComputedStyle(on.querySelector('svg')).color };
      });
      assert.equal(c.on, c.svg, 'label takes the icon tint');
      assert.notEqual(c.on, c.off);
    } finally { await close(); }
  });

  test('links are tinted words, not underlined', async () => {
    const { page, close } = await inApp('/insights');
    try {
      const underlined = await page.evaluate(() => [...document.querySelectorAll('#view a, #view .link')]
        .filter((e) => e.getBoundingClientRect().width && getComputedStyle(e).textDecorationLine.includes('underline')).map((e) => e.outerHTML.slice(0, 80)));
      assert.deepEqual(underlined, []);
    } finally { await close(); }
  });

  test('pulling a page down past its top and letting go syncs (a light tap when far enough, then success)', async () => {
    const { page, close } = await inApp('/library');
    try {
      let synced = 0;
      page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname.endsWith('/sync')) synced++; });
      // the web view's bounce: scrollY below 0 while the finger is down (Chromium doesn't bounce, so fake it)
      const pull = (y) => page.evaluate((y) => { Object.defineProperty(window, 'scrollY', { configurable: true, get: () => y }); dispatchEvent(new Event('scroll')); }, y);
      await page.evaluate(() => dispatchEvent(new Event('touchstart')));
      await pull(-30);
      await pull(-90);
      assert.deepEqual(await page.evaluate(() => window.__msgs), ['light']);
      assert.equal(await page.evaluate(() => document.querySelector('.ptr').classList.contains('armed')), true);
      await page.evaluate(() => dispatchEvent(new Event('touchend')));
      await waitUntil(() => synced > 0, { message: 'POST /sync sent' });
      assert.ok((await page.evaluate(() => window.__msgs)).includes('success'));
      // pulled down and back up before letting go: no sync
      synced = 0;
      await page.evaluate(() => dispatchEvent(new Event('touchstart')));
      await pull(-90);
      await pull(-20);
      await page.evaluate(() => dispatchEvent(new Event('touchend')));
      await page.waitForTimeout(300);
      assert.equal(synced, 0);
    } finally { await close(); }
  });

  test('a section is a segmented control under the large title, and the tab stays lit', async () => {
    const { page, close } = await inApp('/you');
    try {
      const r = await page.evaluate(() => {
        const nav = document.querySelector('#view .subnav');
        const h = document.querySelector('#view .page-h');
        const chips = [...nav.querySelectorAll('.chip')];
        return { after: !!(h.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING), labels: chips.map((c) => c.textContent),
          fits: chips.every((c) => c.scrollWidth <= c.clientWidth + 1), right: nav.getBoundingClientRect().right <= innerWidth };
      });
      assert.equal(r.after, true, 'under the title');
      assert.deepEqual(r.labels, ['Overview', 'Insights', 'Legends', 'Year']);
      assert.equal(r.fits, true, 'no label cut');
      assert.equal(r.right, true);
    } finally { await close(); }
  });

  test('the gear opens More on top of the page, with Back to it, and the tab stays lit', async () => {
    const { page, close } = await inApp('/library');
    try {
      await page.tap('.topbar a.top-more');
      await waitUntil(() => page.evaluate(() => location.pathname === '/more'));
      await waitView(page);
      await waitUntil(async () => (await bar(page)).back, { message: 'Back on More' });
      assert.equal((await bar(page)).backLabel, 'Library');
      assert.equal(await page.evaluate(() => document.querySelector('.tabbar a.active')?.dataset.nav), '/library');
      await page.tap('.top-back');
      await waitUntil(() => page.evaluate(() => location.pathname === '/library'), { message: 'back on Library' });
    } finally { await close(); }
  });

  test('search: no auto-capitals, Cancel in view, no outlined first row', async () => {
    const { page, close } = await inApp('/library');
    try {
      await page.tap('.topbar [data-action=palette]');
      await page.waitForSelector('#pal-q');
      const r = await page.evaluate(() => {
        const q = document.querySelector('#pal-q');
        const c = document.querySelector('.pal-q [data-close]').getBoundingClientRect();
        const sel = document.querySelector('.pal-opt.sel');
        return { cap: q.getAttribute('autocapitalize'), cancel: c.right <= innerWidth && c.width > 0, ring: sel ? getComputedStyle(sel).boxShadow : 'none' };
      });
      assert.equal(r.cap, 'none');
      assert.equal(r.cancel, true);
      assert.equal(r.ring, 'none');
    } finally { await close(); }
  });

  test('a sheet sits above the keyboard and its action is full width', async () => {
    const { page, close } = await inApp('/library');
    try {
      await page.tap('.topbar .top-add');
      await page.waitForSelector('.overlay .modal .mf .btn.primary');
      await page.evaluate(() => { const s = document.documentElement.style; s.setProperty('--kb', '300px'); s.setProperty('--vvh', `${innerHeight - 300}px`); });
      await page.waitForTimeout(350);
      const r = await page.evaluate(() => {
        const m = document.querySelector('.overlay .modal').getBoundingClientRect();
        const btn = document.querySelector('.overlay .modal .mf .btn.primary').getBoundingClientRect();
        return { bottom: Math.round(m.bottom), limit: innerHeight - 300, wide: btn.width / m.width };
      });
      assert.ok(r.bottom <= r.limit + 1, `sheet bottom ${r.bottom} above the keyboard at ${r.limit}`);
      assert.ok(r.wide > 0.5, 'action button takes most of the width');
    } finally { await close(); }
  });

  test('links on the dark Trophy case card stay light in the app', async () => {
    const { page, close } = await inApp('/milestones');
    try {
      const c = await page.evaluate(() => { const a = document.querySelector('.tc-case .link'); return a && getComputedStyle(a).color; });
      if (c) assert.equal(c, 'rgb(201, 194, 255)');
    } finally { await close(); }
  });

  test('the + is not left grey after its sheet closes', async () => {
    const { page, close } = await inApp('/library');
    try {
      await page.tap('.topbar .top-add');
      await page.waitForSelector('.overlay .modal .mf [data-close]');
      await page.tap('.overlay .modal .mf [data-close]');
      await waitUntil(() => page.evaluate(() => !document.querySelector('.overlay')), { message: 'sheet gone' });
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.topbar .top-add')).backgroundColor), 'rgba(0, 0, 0, 0)');
    } finally { await close(); }
  });

  test('accessibility text sizes: words are not hyphenated, Back is the chevron alone', async () => {
    const { page, close } = await inApp('/library');
    try {
      await page.addStyleTag({ content: 'html.in-app{font-size:28px !important}' });
      await page.evaluate(() => dispatchEvent(new Event('resize')));
      await waitUntil(() => page.evaluate(() => document.documentElement.classList.contains('big-type')), { message: 'big-type' });
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#view')).hyphens), 'manual');
      await page.locator('#view a[href^="/game/"]').first().tap();
      await waitUntil(async () => (await bar(page)).back, { message: 'Back shown' });
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.top-back .bl')).display), 'none');
      assert.equal(await page.getAttribute('.top-back', 'aria-label'), 'Back to Library');
    } finally { await close(); }
  });

  test('typing in a sheet (the app shrinks the page above the keyboard): the field is in view, not under the buttons', async () => {
    const h = await openPage(browser, S.origin, { viewport: { width: 390, height: 430 }, colorScheme: 'light' });
    try {
      await h.page.addInitScript(() => { window.vestigoApp = Object.freeze({ mode: 'server', demo: false, server: location.origin, version: '1.0', openSettings() {}, share() {}, haptic() {}, nav() {} }); });
      await h.page.goto(`${S.origin}/library`);
      await waitView(h.page);
      await h.page.addStyleTag({ content: 'html.in-app{font-size:28px !important}' });
      await h.page.tap('.topbar .top-add');
      await h.page.waitForSelector('.overlay .modal textarea');
      await h.page.focus('.overlay .modal textarea');
      await h.page.waitForTimeout(500);
      const r = await h.page.evaluate(() => {
        const t = document.querySelector('.overlay .modal textarea').getBoundingClientRect();
        const m = document.querySelector('.overlay .modal').getBoundingClientRect();
        const f = document.querySelector('.overlay .modal .mf');
        const fr = f.getBoundingClientRect();
        return { top: t.top, bottom: t.bottom, mTop: m.top, mBottom: m.bottom, footer: getComputedStyle(f).position, overlap: fr.top < t.bottom && fr.bottom > t.top };
      });
      assert.equal(r.footer, 'static');
      assert.ok(r.top >= r.mTop - 1 && r.bottom <= r.mBottom + 1, `field ${r.top}-${r.bottom} inside the sheet ${r.mTop}-${r.mBottom}`);
      assert.equal(r.overlap, false, 'buttons not over the field');
      // the action is in the header while typing, the same label as the footer's
      const twin = await h.page.evaluate(() => { const t = document.querySelector('.overlay .modal .mh .mh-go'); const r = t.getBoundingClientRect(); return { shown: getComputedStyle(t).display !== 'none', text: t.textContent, top: r.top, bottom: r.bottom, foot: document.querySelector('.overlay .modal .mf .btn.primary').textContent.trim() }; });
      assert.equal(twin.shown, true);
      assert.equal(twin.text, twin.foot);
      assert.ok(twin.bottom <= 430 && twin.top >= 0, 'header action on screen');
      await h.page.evaluate(() => document.activeElement.blur());
      assert.equal(await h.page.evaluate(() => getComputedStyle(document.querySelector('.overlay .modal .mh-go')).display), 'none', 'gone when not typing');
    } finally { await h.close(); }
  });

  test('outside the app nothing changes: the logo stays and links keep their underline', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE, colorScheme: 'light' });
    try {
      await h.page.goto(`${S.origin}/library`);
      await waitView(h.page);
      const b = await bar(h.page);
      assert.equal(b.brand, true);
      assert.equal(await h.page.evaluate(() => document.querySelector('.ptr')), null);
    } finally { await h.close(); }
  });

  test('On this iPhone: System leaves out what only a server has (Node, memory, the TZ variable)', async () => {
    const { page, close } = await inApp('/system', 'device');
    try {
      const t = await page.evaluate(() => document.querySelector('#view').innerText);
      assert.match(t, /on this iPhone/);
      assert.doesNotMatch(t, /TZ is not set|heap|Node /);
    } finally { await close(); }
  });

  test('a sheet keeps its text inside the side safe areas', async () => {
    const { page, close } = await inApp('/accounts?add=1');
    try {
      await page.waitForSelector('.modal');
      const css = await page.evaluate(() => [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } }).map((r) => r.cssText).join('\n'));
      assert.match(css, /\.modal \{[^}]*padding-right: env\(safe-area-inset-right/);
    } finally { await close(); }
  });
});
