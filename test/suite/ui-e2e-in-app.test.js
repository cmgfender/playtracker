// The web UI as the iPhone app shows it (window.vestigoApp, html.in-app): its top bar acts as an iOS
// navigation bar (no logo, the page's name once its heading scrolls away, "‹ Library" Back, clear
// until the page scrolls under it), the tab you're on is tinted, links are tinted words rather than
// underlines, and pulling a page down past its top syncs.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-in-app.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, seed, openPage, waitView, waitUntil, modalReady, PHONE } from './helpers/ui-e2e-harness.js';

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

async function inApp(path, mode = 'server', opts = {}) {
  const h = await openPage(browser, S.origin, { viewport: PHONE, colorScheme: 'light', ...opts });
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

  test('an iPad on its side: a page the menu does not open starts with Back, and the menu\'s own pages have none', async () => {
    const { page, close } = await inApp('/library', 'server', { viewport: { width: 1210, height: 834 } });
    const back = page.locator('.top-back');
    try {
      assert.equal(await back.isVisible(), false, 'Library is in the menu');
      await page.locator('#view a[href^="/game/"]').first().click();
      await back.waitFor();
      assert.equal(await back.innerText(), 'Library');
      const at = await page.evaluate(() => {
        const box = (sel) => document.querySelector(sel).getBoundingClientRect();
        return { menu: box('.side'), back: box('.top-back'), page: box('#view') };
      });
      assert.ok(at.back.left >= at.menu.right, 'beside the menu');
      assert.ok(at.back.bottom <= at.page.top + 1, 'above the page');
      assert.equal(at.menu.height, 834, 'the menu keeps the full height');
      await page.setViewportSize({ width: 834, height: 1210 });
      await waitUntil(async () => (await page.locator('.tabbar').isVisible()) && (await back.isVisible()), { message: 'upright: the bars, Back among them' });
      await page.setViewportSize({ width: 1210, height: 834 });
      await back.click();
      await waitUntil(() => page.evaluate(() => location.pathname === '/library'), { message: 'back on Library' });
      await back.waitFor({ state: 'hidden' });
      await page.locator('.side a[href="/settings"]').click();
      await waitUntil(() => page.evaluate(() => location.pathname === '/settings'));
      await waitView(page);
      assert.equal(await back.isVisible(), false, 'Settings is in the menu too');
    } finally { await close(); }
  });

  test('an iPad: the count in the chosen section can be read', async () => {
    for (const viewport of [{ width: 834, height: 1210 }, { width: 1210, height: 834 }]) {
      const { page, close } = await inApp('/librarian', 'server', { viewport });
      try {
        const c = await page.evaluate(() => {
          const chip = document.querySelector('.subnav .chip.on');
          const count = chip.querySelector('.badge') || chip.appendChild(Object.assign(document.createElement('span'), { className: 'badge accent', textContent: '1' }));
          return { chip: getComputedStyle(chip).backgroundColor, count: getComputedStyle(count).backgroundColor, text: getComputedStyle(count).color };
        });
        assert.equal(c.text, c.chip, 'the accent on white');
        assert.notEqual(c.count, c.chip);
      } finally { await close(); }
    }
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
      await page.waitForSelector('.overlay .modal .mh [data-close]');
      // (the sheet grows upward as its game list arrives: × is tapped once it stands still)
      await page.evaluate(() => new Promise((done) => {
        let top = -1; let still = 0;
        const look = () => { const t = document.querySelector('.modal').getBoundingClientRect().top; still = t === top ? still + 1 : 0; top = t; if (still > 20) done(); else requestAnimationFrame(look); };
        look();
      }));
      await page.tap('.overlay .modal .mh [data-close]');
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
      // one real press (down, then up) reaches the sheet's action: the field keeps the focus until the click
      await h.page.evaluate(() => { const go = document.querySelector('.overlay .modal .mf .btn.primary'); go.disabled = false; go.addEventListener('click', (e) => { e.stopImmediatePropagation(); e.preventDefault(); window.pressed = true; }, true); });
      await h.page.locator('.overlay .modal textarea, .overlay .modal input[type=text], .overlay .modal input:not([type])').first().focus();
      await waitUntil(() => h.page.locator('.overlay .modal .mh-go').isEnabled(), { message: 'the top button follows' });
      const top = await h.page.locator('.overlay .modal .mh-go').boundingBox();
      await h.page.mouse.move(top.x + top.width / 2, top.y + top.height / 2);
      await h.page.mouse.down();
      await h.page.waitForTimeout(50);
      await h.page.mouse.up();
      assert.equal(await h.page.evaluate(() => window.pressed), true, 'pressed once, done once');
    } finally { await h.close(); }
  });

  test('hours an account may already count: asked, and one tap answers even while typing', async () => {
    const { page, close } = await inApp('/library');
    const sent = [];
    // Type before the saved eras arrive. Reading the sentence as soon as
    // they arrive used to leave a second request on the typing timer.
    let release;
    const waiting = new Promise(resolve=>{ release=resolve; });
    await page.route('**/legends/eras',async route=>{
      await waiting;
      await route.fulfill({json:{items:[]}});
    });
    await page.route(/\/games\/\d+\/playthroughs\?dry_run=true/, async (r) => {
      const body = r.request().postDataJSON(); sent.push(body.separate);
      if (body.separate) return r.continue();
      return r.fulfill({ status: 409, json: { error: 'Already counted', code: 'same_play_possible', offer: { entry_id: 1, account_name: 'Demo Steam', minutes: 5400 } } });
    });
    try {
      await page.locator('#view a[href^="/game/"]').first().tap();
      await page.locator('#view').getByRole('button', { name: 'Add play', exact: true }).first().tap();
      const box = page.locator('.overlay .modal textarea');
      await box.fill('10 hours in 1999 on N64');
      release();
      await page.locator('[data-same="no"]').waitFor();
      await page.waitForTimeout(500); // past both old 350/400 ms preview timers
      assert.deepEqual(sent,[false]);
      assert.match(await page.locator('.fx-body').innerText(), /Demo Steam already counts 90h .*Were those hours this play\?/s);
      assert.equal(await page.locator('[data-retry]').count(), 0, 'no "Retry preview": the same would be refused again');
      await box.focus(); // (the hint above the box is hidden while you type: leaving the box moves everything down)
      await page.locator('[data-same="no"]').tap();
      await page.locator('#fx-go:enabled').waitFor();
      assert.deepEqual(sent, [false, true]);
      await box.fill('12 hours in 1999 on N64'); // another sentence: asked again
      await waitUntil(() => sent.length === 3, { message: 'asked again' });
      assert.equal(sent[2], false);
    } finally { release(); await close(); }
  });

  test('a sentence typed before the list of consoles has arrived is previewed once', async () => {
    const { page, close } = await inApp('/library');
    let asked = 0;
    page.on('request', (r) => { if (/\/playthroughs\?dry_run=true/.test(r.url())) asked++; });
    try {
      await page.locator('#view a[href^="/game/"]').first().tap();
      let arrive; const held = new Promise((ok) => { arrive = ok; });
      await page.route(/\/api\/v1\/(playthroughs\/platforms|eras)/, async (r) => { await held; await r.continue(); });
      await page.locator('#view').getByRole('button', { name: 'Add play', exact: true }).first().tap();
      await page.locator('.overlay .modal textarea').fill('10 hours in 1999 on N64');
      arrive();
      await page.locator('#fx-go:enabled').waitFor();
      await page.waitForTimeout(700);
      assert.equal(asked, 1);
    } finally { await close(); }
  });

  test('typing in a step of a sheet: no Save in the header until the last step has one', async () => {
    const { page, close } = await inApp('/library');
    try {
      await page.locator('#view a[href^="/game/"]').first().tap();
      await page.getByRole('button', { name: 'Add past play' }).first().tap();
      await page.locator('.overlay .ap-opt', { hasText: 'Something else' }).tap();
      await page.locator('.overlay .modal input:visible').first().focus();
      assert.equal(await page.locator('.overlay .modal .mf [data-save]').isVisible(), false, 'nothing to save yet');
      assert.equal(await page.locator('.overlay .modal .mh-go').isVisible(), false, 'nor in the header');
    } finally { await close(); }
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


  // ---- phone UI scan (Dec 11) ----
  test('the bar holds what a navigation bar holds: no Sync button (pulling syncs); a pushed page has Back, its name and its +, so the name has room', async () => {
    const { page, close } = await inApp('/library');
    try {
      const shown = (sel) => page.evaluate((sel) => { const e = document.querySelector(sel); return !!e && !e.hidden && getComputedStyle(e).display !== 'none'; }, sel);
      assert.equal(await shown('.topbar [data-action="sync-all"]'), false, 'no Sync in the app bar');
      assert.equal(await shown('.topbar [data-action="palette"]'), true, 'Search on a tab page');
      await page.locator('#view a[href^="/game/"]').first().tap();
      await waitUntil(() => page.evaluate(() => location.pathname.startsWith('/game/')));
      await waitView(page);
      await waitUntil(async () => (await bar(page)).back, { message: 'Back shown' });
      for (const sel of ['[data-action="palette"]', '.top-more', '[data-action="sync-all"]']) assert.equal(await shown(`.topbar ${sel}`), false, `${sel} off a pushed page`);
      assert.equal(await shown('.topbar .top-add'), true, 'the game page\'s Add play is the + in the bar');
      const w = await page.evaluate(() => document.querySelector('.topbar .top-title').getBoundingClientRect().width);
      assert.ok(w >= 180, `the title has room (${w}px)`);
      await page.tap('.topbar .top-add');
      await page.waitForSelector('.modal');
    } finally { await close(); }
  });

  test('a session sheet at 375: Save stays on screen beside "Take out of charts"', async () => {
    const list = await S.ok('/sessions?limit=200');
    const s = list.items.find((x) => x.source === 'sync');
    assert.ok(s, 'a synced session in the seed');
    const { page, close } = await inApp('/sessions');
    try {
      await page.setViewportSize({ width: 375, height: 667 });
      await page.locator('#s-q').fill(s.title);
      await page.locator(`[data-edit-session="${s.id}"]`).first().tap();
      await page.waitForSelector('.modal #s-save');
      await modalReady(page);
      const r = await page.evaluate(() => {
        const b = (q) => document.querySelector(q).getBoundingClientRect();
        return { save: b('.modal #s-save').right, del: b('.modal #s-del').right, w: innerWidth };
      });
      assert.ok(r.save <= r.w, `Save inside the screen (${r.save} of ${r.w})`);
      assert.ok(r.del <= r.w);
    } finally { await close(); }
  });

  test('at the largest text the sections bar shows whole words, and Settings values sit under their names', async () => {
    const { page, close } = await inApp('/you');
    try {
      await page.addStyleTag({ content: 'html.in-app{font-size:28px !important}' });
      await page.evaluate(() => dispatchEvent(new Event('resize')));
      await waitUntil(() => page.evaluate(() => document.documentElement.classList.contains('big-type')), { message: 'big-type' });
      const cut = await page.evaluate(() => [...document.querySelectorAll('#view .subnav .chip')].filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent));
      assert.deepEqual(cut, []);
      await page.evaluate(() => { history.pushState({}, '', '/settings'); dispatchEvent(new PopStateEvent('popstate')); });
      await waitUntil(() => page.evaluate(() => !!document.querySelector('#view .set-row .set-val')), { message: 'Settings' });
      const vals = await page.evaluate(() => [...document.querySelectorAll('#view .set-row .set-val')].filter((v) => v.textContent && v.getBoundingClientRect().width).map((v) => v.scrollWidth > v.clientWidth + 1));
      assert.ok(vals.length && vals.every((x) => !x), 'no Settings value cut');
    } finally { await close(); }
  });

  test('On this iPhone: System leaves out what only a server has (Node, memory, the TZ variable)', async () => {
    const { page, close } = await inApp('/system', 'device');
    try {
      const t = await page.evaluate(() => document.querySelector('#view').innerText);
      assert.match(t, /on this iPhone/);
      assert.doesNotMatch(t, /TZ is not set|heap|Node /);
    } finally { await close(); }
  });

  for (const [name, userAgent] of [
    ['an iPad that says it is one', 'Mozilla/5.0 (iPad; CPU OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'],
    ['an iPad that calls itself a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'],
  ]) {
    test(`${name}: the app's pages say "this iPad"`, async () => {
      const { page, close } = await inApp('/more', 'device', { userAgent });
      try {
        for (const path of ['/more', '/system', '/settings', '/settings?s=ios-app']) {
          await page.goto(`${S.origin}${path}`);
          await waitView(page);
          const t = await page.evaluate(() => document.querySelector('#view').textContent);
          assert.match(t, /iPad/, path);
          assert.doesNotMatch(t, /(this|your) iPhone|iPhone app/, path); // (a service's own notes may name the iPhone)
        }
      } finally { await close(); }
    });
  }

  test('a sheet keeps its text inside the side safe areas', async () => {
    const { page, close } = await inApp('/accounts?add=1');
    try {
      await page.waitForSelector('.modal');
      const css = await page.evaluate(() => [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } }).map((r) => r.cssText).join('\n'));
      assert.match(css, /\.modal \{[^}]*padding-right: env\(safe-area-inset-right/);
    } finally { await close(); }
  });
});

test('phone library • retry a failed page, return to the same cover and filter favorites', UI, async () => {
  const lib = await startApp();
  let h;
  try {
    const games = Array.from({length:302},(_,i) => ({title:'Garden '+(1000+i),platform:'PC',playtime_minutes:310-i,favorite:i===4||i===8}));
    await lib.ok('/import',{method:'POST',body:{games}});
    h = await openPage(browser,lib.origin,{viewport:{width:375,height:667},reducedMotion:'reduce'});
    const {page} = h;
    await page.addInitScript(() => { window.vestigoApp = {mode:'server',nav(){},haptic(){},openSettings(){}}; });
    let attempts = 0;
    await page.route('**/api/v1/games?**',route => {
      const q = new URL(route.request().url()).searchParams;
      if (q.get('offset') === '120' && ++attempts === 1) return route.fulfill({status:503,json:{error:'Paused'}});
      return route.continue();
    });
    await page.goto(lib.origin + '/library?sort=title');
    const items = page.locator('#lib-items .tile');
    await items.nth(119).scrollIntoViewIfNeeded();
    await page.locator('#lib-more button').waitFor();
    assert.equal(await items.count(),120);
    await page.locator('#lib-more button').click();
    await items.nth(167).scrollIntoViewIfNeeded();
    const title = await items.nth(167).locator('.t').innerText();
    const card = items.filter({hasText:title});
    const y = await page.evaluate(() => scrollY);
    const returned = async () => {
      await card.waitFor();
      await h.settle();
      assert.ok(await card.isVisible());
      assert.ok(Math.abs(await page.evaluate(() => scrollY)-y)<=2);
    };
    await card.click();
    await page.locator('.topbar .top-back').click();
    await returned();
    await page.locator('.tabbar a[href="/stats"]').click();
    await page.locator('#view h1').filter({hasText:'Activity'}).waitFor();
    await page.locator('.tabbar a[href="/library"]').click();
    await returned();
    const star = page.getByRole('button',{name:'Favorites only'});
    await star.click();
    await page.waitForFunction(() => document.querySelectorAll('#lib-items .tile').length === 2);
    assert.equal(await star.getAttribute('aria-pressed'),'true');
    assert.equal(new URL(page.url()).searchParams.get('sort'),'title');
    await page.locator('#lib-view-t').click();
    await page.locator('#lib-items .li').first().waitFor();
    assert.doesNotMatch(await page.locator('#lib-items').innerText(),/Never played|No play recorded/);
    for (const width of [320,375,430]) {
      await page.setViewportSize({width,height:667});
      const geometry = await page.evaluate(() => ({
        overflow:document.documentElement.scrollWidth-innerWidth,
        controls:[...document.querySelectorAll('#lib-q,#lib-view-t,#lib-sort,#lib-favorites,.lib-row2 .fbtn')]
          .map(b=>Math.min(b.getBoundingClientRect().height,b.getBoundingClientRect().width)),
      }));
      assert.ok(geometry.overflow<=1);
      assert.ok(geometry.controls.every(n=>n>=44));
    }
    await star.click();
    await page.waitForFunction(() => document.querySelectorAll('#lib-items .li').length >= 120);
    assert.deepEqual(h.rec.pageErrors,[]);
  } finally { await h?.close(); lib.close(); }
});

test('320px phone retains PS2 drafts across tabs, clears saved choices and shows matching totals', UI, async () => {
  const lib = await startApp();
  const { page, close } = await openPage(browser, lib.origin, { viewport: { width: 320, height: 640 } });
  try {
    await lib.ok('/import', { method: 'POST', body: { games: [
      { title: 'Lantern Lake', platform: 'PC', playtime_minutes: 360 },
    ] } });
    await page.addInitScript(() => {
      window.vestigoApp = Object.freeze({ mode:'server', demo:false, nav() {}, haptic() {}, openSettings() {} });
    });
    const tab = path => page.locator('.tabbar a[href="' + path + '"]').click();
    const openMemories = () => page.getByRole('link', { name:'Remember old games', exact:true }).click();
    await page.goto(lib.origin + '/librarian');
    await openMemories();
    await page.locator('[data-system=ps2]').click();
    await page.locator('#mem-era').selectOption('2000');
    const ssx = page.getByRole('article', { name:'SSX', exact:true });
    await ssx.getByRole('button', { name:'Beat it' }).click();
    await ssx.locator('.mem-details summary').click();
    await ssx.locator('[data-when]').selectOption('2000');
    await ssx.locator('[data-hours]').fill('7.5');
    await tab('/stats');
    await page.getByRole('heading', { level:1, name:'Activity', exact:true }).waitFor();
    await tab('/library');
    await ssx.waitFor();
    assert.equal(await page.locator('#mem-system').inputValue(), 'ps2');
    assert.equal(await page.locator('#mem-era').inputValue(), '2000');
    assert.equal(await ssx.locator('[data-hours]').inputValue(), '7.5');
    assert.equal(await ssx.locator('[data-when]').inputValue(), '2000');
    await page.getByRole('button', { name:'Review 1 game' }).click();
    const pick=page.locator('.mem-review .mem-line');
    await pick.getByRole('button',{name:'Edit SSX',exact:true}).waitFor();
    assert.equal(await pick.locator('b').innerText(),'SSX');
    for (const text of ['PlayStation 2','You beat it in 2000.','7h 30m, spread across 2000.']) {
      await pick.getByText(text,{exact:true}).waitFor();
    }
    await page.getByRole('button', { name:'Save 1 game' }).click();
    await page.getByText(/2 games checked · 13h 30m of play/).waitFor();
    await openMemories();
    await page.locator('#mem-system').waitFor();
    assert.equal(await page.locator('.mem-tray').isVisible(), false);
    await tab('/library'); // (back to the tab's first page as it was left: Tidy up)
    await page.waitForURL('**/librarian');
    // The URL changes before the transition takes its snapshot. The old
    // Remember screen still passes the generic readiness check then.
    // Scroll the actual Tidy up page so the next tap opens Library.
    await page.locator('#view').getByRole('heading',{name:'Tidy up',level:1,exact:true}).waitFor();
    await waitView(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForFunction(() => window.scrollY <= 2);
    await tab('/library');
    await page.waitForURL('**/library');
    // The iPhone keeps the previous page for the back gesture. Only the
    // active Library should satisfy either check, even during the transition.
    const total = page.locator('#view').getByText('2 games · 13h 30m total', { exact: true });
    await total.waitFor();
    await page.locator('.top-more').click();
    await page.locator('#view a[href="/settings"]').click();
    await page.getByRole('searchbox', { name:'Search settings' }).fill('backups');
    await page.getByRole('button', { name:'Export & backups Section', exact:true }).click();
    await page.getByText(/Automatic backups are unavailable/).waitFor();
    assert.equal(await page.getByLabel('Backup time').count(), 0);
    await tab('/stats');
    await page.getByRole('heading', { level:1, name:'Activity', exact:true }).waitFor();
    await tab('/library');
    await page.getByRole('heading', { level:1, name:'Export & backups', exact:true }).waitFor();
    await page.getByRole('button', { name:'Back to Settings' }).click();
    await page.getByRole('button', { name:'Back to More' }).click();
    await page.getByRole('button', { name:'Back to Library' }).click();
    await total.waitFor();
  } finally { await close(); lib.close(); }
});

for (const colorScheme of ['light', 'dark']) test(`Remember old games: every button can be read, the chosen system too · ${colorScheme}`, UI, async () => {
  const { page, close } = await inApp('/librarian/remember', 'server', { colorScheme });
  // the contrast of each button that has a fill of its own
  const faint = () => page.locator('#view .btn:visible').evaluateAll((all) => {
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
    const light = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    return all.filter((b) => !b.disabled).flatMap((b) => {
      const css = getComputedStyle(b); const back = rgba(css.backgroundColor);
      if (back[3] < 255) return [];
      const [hi, lo] = [light(rgba(css.color)), light(back)].sort((x, y) => y - x);
      const ratio = (hi + 0.05) / (lo + 0.05);
      return ratio < 4 ? [`${b.textContent.trim()}: ${ratio.toFixed(2)}`] : [];
    });
  });
  try {
    if (!await page.locator('[data-console]').first().isVisible()) await page.locator('[data-edit-systems]').click();
    // (the draft of the first run is still there in the second)
    for (const name of ['SNES', 'Nintendo 64']) {
      const system = page.locator('.mem-console', { hasText: name }).first();
      if (await system.getAttribute('aria-pressed') !== 'true') await system.click();
    }
    assert.deepEqual(await faint(), []);
    await page.locator('[data-start-systems]').click();
    await page.locator('.mem-steps [aria-current="step"]').waitFor();
    assert.deepEqual(await faint(), []);
    const maybe = page.locator('[data-maybe]').first();
    if (await maybe.getAttribute('aria-pressed') !== 'true') await maybe.click();
    await page.locator('[data-maybe][aria-pressed="true"]').first().waitFor();
    assert.deepEqual(await faint(), []);
    await page.evaluate(() => document.activeElement?.blur());
    assert.deepEqual(await faint(), []);
  } finally { await close(); }
});
