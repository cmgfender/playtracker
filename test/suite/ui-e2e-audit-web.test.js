// Vestigo web UI: the release audit's web findings (WEB-1 … WEB-20), each pinned as the audit
// reproduced it, on the demo library. Real mouse clicks and real typing, not .check() or .fill(),
// where the finding was about what a person's mouse or keyboard does.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-audit-web.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  chromium, installFetchGuard, startApp, openPage, waitView, waitUntil, toast, fieldError, invariantViolations, DESKTOP, PHONE, skipReason,
} from './helpers/ui-e2e-harness.js';
import { seedDemo } from '../../src/demo.js';
import { FakeSteam, KEY, STEAMID } from './helpers/steam-sync-harness.js';

const UI = { skip: skipReason || false };
const NOW = Date.now();

let browser;
let guard;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  guard?.restore();
});

const clean = (h, allow = []) => {
  assert.deepEqual(h.rec.pageErrors, [], 'no uncaught page errors');
  assert.deepEqual(h.unexpectedConsole(allow), [], 'no unexpected console errors');
  assert.deepEqual(h.rec.dialogs, [], 'no unexpected browser dialogs');
};
async function visit(S, path, opts = {}) {
  const h = await openPage(browser, S.origin, opts);
  if (opts.init) await h.ctx.addInitScript(opts.init);
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
const gameId = async (S, title) => (await S.ok(`/games?q=${encodeURIComponent(title)}&limit=5&hidden=all`)).items.find((g) => g.title === title).id;
const minutesOf = async (S, title) => (await S.ok(`/games/${await gameId(S, title)}`)).minutes;
/** Add play from Today's button, the sheet's sentence box focused. */
async function openAddPlay(page) {
  await page.locator('#dash-log').click();
  await page.locator('#add-say').waitFor();
  await waitUntil(() => page.evaluate(() => document.activeElement?.id === 'add-say'), { message: 'the sentence box has focus' });
}

describe('release audit, web: the demo library', UI, () => {
  let S;
  before(async () => {
    S = await startApp();
    seedDemo(S.db, { now: NOW });
  });
  after(() => {
    try {
      assert.deepEqual(guard.external, [], 'no server-side request left 127.0.0.1');
      assert.deepEqual(invariantViolations(S.db), [], 'sessions add up to every lifetime total');
    } finally { S?.close(); }
  });

  test('WEB-1: a real mouse click on a filter\'s label text (Platform › Xbox) applies it and keeps the menu open', async () => {
    const h = await visit(S, '/library', { viewport: DESKTOP });
    const { page } = h;
    try {
      const all = (await S.ok('/games?limit=500')).items.length;
      await page.locator('[data-menu="platform"]').click();
      // the words of the label (a span), as a person clicks them: not .check() on the input
      await page.locator('#lib-menu-platform label', { hasText: 'Xbox' }).locator('span').first().click();
      await waitUntil(() => new URL(page.url()).search === '?platform=xbox', { message: `URL has the filter (${page.url()})` });
      assert.ok(await page.locator('#lib-menu-platform').isVisible(), 'the menu stays open for another pick');
      const xbox = (await S.ok('/games?platform=xbox&limit=500')).items.length;
      assert.ok(xbox > 0 && xbox < all);
      await waitUntil(async () => (await page.locator('#lib-items .tile').count()) === xbox, { message: 'the Xbox games only' });
      // a click outside still closes it
      await page.locator('#view h1').click();
      await page.locator('#lib-menu-platform').waitFor({ state: 'detached' });
      clean(h);
    } finally { await h.close(); }
  });

  test('WEB-3: Log a session: a game picked, then its name retyped, is no longer the game logged', async () => {
    const h = await visit(S, '/', { viewport: DESKTOP });
    const { page } = h;
    try {
      const hades = await minutesOf(S, 'Hades'); const balatro = await minutesOf(S, 'Balatro');
      await openAddPlay(page);
      await page.locator('[data-alt="0"]').click();
      await page.locator('#gp').waitFor();
      await page.locator('#gp').pressSequentially('Hades');
      await page.locator('#gp-list [data-pick]').first().waitFor();
      await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
      await page.locator('#log-form .vh', { hasText: 'Hades picked' }).waitFor({ state: 'attached' });
      await page.locator('#gp').fill('');
      await page.locator('#gp').pressSequentially('Balatro');
      await page.locator('#gp-list [data-pick]', { hasText: 'Balatro' }).waitFor();
      await page.keyboard.press('Escape'); // the list closes, nothing picked
      await page.locator('#log-save').click();
      await fieldError(page, 'gp', 'Pick a game first');
      assert.equal(await minutesOf(S, 'Hades'), hades, 'Hades unchanged');
      // picked: it is Balatro that gets the hour
      await page.locator('#gp').fill('Balatr');
      await page.locator('#gp-list [data-pick]').first().waitFor();
      await page.locator('#gp-list [data-pick]').first().click();
      await page.locator('#log-save').click();
      await toast(page, 'Logged 1h of Balatro');
      assert.equal(await minutesOf(S, 'Balatro'), balatro + 60);
      assert.equal(await minutesOf(S, 'Hades'), hades);
      clean(h);
    } finally { await h.close(); }
  });

  test('WEB-4: N, then typing at once: every key lands in Add play\'s box ("45 min", not "5 min")', async () => {
    const h = await visit(S, '/', { viewport: DESKTOP });
    const { page } = h;
    try {
      await page.keyboard.press('n');
      await page.keyboard.type('45 min hollow knight this morning'); // no wait for the sheet
      await waitUntil(async () => (await page.locator('#add-say').inputValue()) === '45 min hollow knight this morning', { message: `all of it typed (${await page.locator('#add-say').inputValue().catch(() => '')})` });
      await page.locator('.fx-preview', { hasText: '45m' }).waitFor();
      // Esc: focus goes back to the page, not lost on <body>
      await page.keyboard.press('Escape');
      await page.locator('#add-say').waitFor({ state: 'detached' });
      assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'BODY');
      clean(h);
    } finally { await h.close(); }
  });

  test('WEB-14: Enter in Add play\'s box adds the play (Shift+Enter is a new line); Ctrl+Enter saves the form with exact times', async () => {
    const h = await visit(S, '/', { viewport: DESKTOP });
    const { page } = h;
    try {
      const hades = await minutesOf(S, 'Hades');
      await page.keyboard.press('n');
      await page.keyboard.type('2 hours of Hades');
      await page.keyboard.press('Shift+Enter');
      assert.equal(await page.locator('#add-say').inputValue(), '2 hours of Hades\n', 'Shift+Enter: a new line');
      await page.keyboard.press('Backspace');
      await page.keyboard.type(' yesterday');
      await page.waitForTimeout(400); // (the button is still on from the words before: the new ones are worked out after a pause)
      await waitUntil(() => page.locator('#fx-go').isEnabled(), { message: 'Add play can be pressed' });
      await page.keyboard.press('Enter');
      await toast(page, 'Logged 2h of Hades');
      assert.equal(await minutesOf(S, 'Hades'), hades + 120);
      // the form: pick a game, then Ctrl+Enter from where you are
      const bal = await minutesOf(S, 'Balatro');
      await openAddPlay(page);
      await page.locator('[data-alt="0"]').click();
      await page.locator('#gp').pressSequentially('Balatro');
      await page.locator('#gp-list [data-pick]').first().waitFor();
      await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
      await page.locator('#log-form .vh', { hasText: 'Balatro picked' }).waitFor({ state: 'attached' });
      await page.locator('#log-form [name=ended]').fill(`${new Date().getFullYear() - 1}-03-04T21:00`); // (an hour with no play of it yet)
      await page.keyboard.press('Control+Enter');
      await toast(page, 'Logged 1h of Balatro');
      assert.equal(await minutesOf(S, 'Balatro'), bal + 60);
      clean(h);
    } finally { await h.close(); }
  });

  test('WEB-5: short names the search palette finds ("stardew", "witcher 3", "isaac") are offered as that game before "add as new"', async () => {
    const h = await visit(S, '/', { viewport: DESKTOP });
    const { page } = h;
    try {
      await openAddPlay(page);
      for (const [said, title] of [['1h of witcher 3 yesterday', 'The Witcher 3: Wild Hunt'], ['1h of isaac yesterday', 'The Binding of Isaac: Rebirth'], ['1h of cyberpunk yesterday', 'Cyberpunk 2077']]) {
        await page.locator('#add-say').fill(said);
        await page.locator('.add-found [data-near]', { hasText: title }).waitFor();
      }
      const stardew = await minutesOf(S, 'Stardew Valley');
      const games = (await S.ok('/games?limit=500&hidden=all')).items.length;
      await page.locator('#add-say').fill('1h of stardew yesterday');
      const note = page.locator('.add-found');
      await note.locator('[data-near]', { hasText: 'Stardew Valley' }).waitFor();
      assert.match(await note.innerText(), /^Did you mean Stardew Valley\? Or add “Stardew” as a new game\.$/);
      await note.locator('[data-near]').click();
      await waitUntil(async () => (await page.locator('#add-gp').inputValue()) === 'Stardew Valley', { message: 'Stardew Valley is the game' });
      assert.equal(await page.locator('#add-say-read mark.say-game').innerText().catch(() => ''), 'stardew', 'its words marked as the game');
      await page.locator('.fx-preview', { hasText: 'Stardew Valley' }).waitFor();
      await page.locator('#fx-go').click();
      await toast(page, 'Logged 1h of Stardew Valley');
      assert.equal(await minutesOf(S, 'Stardew Valley'), stardew + 60);
      assert.equal((await S.ok('/games?limit=500&hidden=all')).items.length, games, 'no new game');
      clean(h);
    } finally { await h.close(); }
  });

  test('WEB-10: Add play with the server out of reach never offers to add a game you have as new', async () => {
    const h = await visit(S, '/', { viewport: DESKTOP });
    const { page } = h;
    try {
      await page.route('**/api/v1/**', (r) => r.abort('connectionrefused'));
      await page.keyboard.press('n');
      await page.locator('#add-say').waitFor();
      await page.keyboard.type('1h of Hades today');
      await page.locator('.fx-preview', { hasText: 'Can’t reach your Vestigo server' }).waitFor();
      assert.equal(await page.locator('[data-add-new]').count(), 0, 'no "Add “Hades” as a new game"');
      assert.doesNotMatch(await page.locator('.overlay').innerText(), /as a new game/);
      // back: the next keystroke reads the library again and finds Hades
      await page.unroute('**/api/v1/**');
      await page.keyboard.type(' ');
      await waitUntil(async () => (await page.locator('#add-gp').inputValue()) === 'Hades', { timeout: 15000, message: 'Hades found once the server answers' });
      assert.deepEqual(h.rec.pageErrors, []);
      assert.deepEqual(h.rec.consoleErrors.filter((x) => !/ERR_CONNECTION_REFUSED/.test(x)), [], 'only the refused requests');
    } finally { await h.close(); }
  });

  test('WEB-15: Add play\'s preview for an ordinary session says the hours, not "2 copies (was 1)"', async () => {
    const h = await visit(S, '/', { viewport: DESKTOP });
    const { page } = h;
    try {
      const id = await gameId(S, 'Hollow Knight');
      assert.equal((await S.ok(`/games/${id}`)).entries.filter((e) => e.source === 'manual' || e.account_id == null).length, 0, 'no by-hand copy yet');
      await openAddPlay(page);
      await page.locator('#add-say').fill('2 hours of Hollow Knight yesterday');
      const prev = page.locator('.fx-preview .fx-rows');
      await prev.waitFor();
      await page.locator('.fx-preview .fx-pill', { hasText: '+2h' }).first().waitFor();
      assert.doesNotMatch(await page.locator('.fx-preview').innerText(), /cop(y|ies)/);
      clean(h);
    } finally { await h.close(); }
  });

  test('WEB-8: Yamtrack "Save & test" that can\'t sign in saves nothing: the page and the server agree', async () => {
    const h = await visit(S, '/settings#yamtrack', { viewport: DESKTOP });
    const { page } = h;
    try {
      await page.locator('#yt-url').fill('http://127.0.0.1:9'); // nothing answers there
      await page.locator('#yt-user').fill('me');
      await page.locator('#yt-pass').fill('secretpw');
      await page.locator('#yt-f button.primary').click();
      await page.locator('#toasts .toast', { hasText: /Yamtrack/ }).waitFor();
      await waitUntil(() => page.locator('#yt-f button.primary').isEnabled(), { message: 'the button is back' });
      const st = await S.ok('/yamtrack/status');
      assert.equal(st.configured, false, 'nothing saved');
      assert.equal(st.password_set, false);
      assert.match(await page.locator('#yt-badge').innerText(), /Not set up/);
      assert.equal(await page.locator('#yt-pass').inputValue(), 'secretpw', 'what was typed stays, to correct');
      // after a reload it says the same
      await page.reload(); await waitView(page);
      assert.match(await page.locator('#yt-badge').innerText(), /Not set up/);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  test('WEB-9: server out of reach in a browser with no service worker: "Can\'t reach your Vestigo server", no promise of kept pages, and the page comes back by itself', async () => {
    const h = await visit(S, '/game/1', { viewport: DESKTOP }); // service workers blocked: as on plain http on a home network
    const { page } = h;
    try {
      await page.route('**/api/v1/**', (r) => r.abort('connectionrefused'));
      await page.locator('.side a[href="/library"]').click();
      const box = page.locator('#view [data-offline-state], #view .empty').first();
      await box.waitFor();
      const text = await box.innerText();
      assert.match(text, /Can’t reach your Vestigo server/);
      assert.doesNotMatch(text, /You’re offline|keep showing their last data/);
      await page.unroute('**/api/v1/**');
      await page.locator('#view h1', { hasText: 'Library' }).waitFor({ timeout: 10000 });
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  for (const [proxy, answer] of [
    ['nginx', { status: 502, contentType: 'text/html', body: '<h1>502 Bad Gateway</h1>' }],
    ['Traefik', { status: 404, contentType: 'text/plain; charset=utf-8', body: '404 page not found' }],
  ]) {
    test(`${proxy} in front of a server that restarts: "Can't reach your Vestigo server", never its error code, and the page comes back by itself`, async () => {
      const h = await visit(S, '/library', { viewport: DESKTOP });
      const { page } = h;
      try {
        await page.route('**/api/v1/**', (r) => r.fulfill(answer));
        await page.locator('#view a[href^="/game/"]').first().click();
        const box = page.locator('#view .empty').first();
        await box.waitFor();
        const text = await box.innerText();
        assert.match(text, /Can’t reach your Vestigo server/);
        assert.doesNotMatch(text, /502|404|Something went wrong|isn’t in your library/);
        await page.waitForTimeout(4500); // asked again in the meantime, and the proxy's answer isn't the server's
        assert.match(await box.innerText(), /Can’t reach your Vestigo server/);
        await page.unroute('**/api/v1/**');
        await page.locator('#view .empty').first().waitFor({ state: 'detached', timeout: 10000 });
        await page.locator('#view h1').first().waitFor();
        assert.deepEqual(h.rec.pageErrors, []);
      } finally { await h.close(); }
    });
  }

  for (const [gate, answer] of [
    ['Authelia', { status: 401, contentType: 'text/html', body: '<a href="http://sign-in.example/">401 Unauthorized</a>' }],
    ['Cloudflare Access', { status: 302, headers: { Location: 'http://127.0.0.1:9/login' } }],
  ]) {
    test(`${gate} in front of the server, its sign-in run out: "Sign in again" and a full page load, never the app's own password form`, async () => {
      const h = await visit(S, '/library', { viewport: DESKTOP });
      const { page } = h;
      try {
        await page.route('**/api/v1/**', (r) => r.fulfill(answer));
        await page.locator('#view a[href^="/game/"]').first().click();
        await page.locator('#view .empty h2', { hasText: 'Sign in again' }).waitFor({ timeout: 10000 });
        assert.equal(await page.locator('input[type=password]').count(), 0);
        const at = page.url();
        await page.unroute('**/api/v1/**');
        await page.evaluate(() => { window.before = true; });
        await page.locator('#view .empty button', { hasText: 'Sign in' }).click();
        await page.waitForFunction(() => !window.before);
        await page.locator('#view h1').first().waitFor();
        assert.equal(page.url(), at, 'the page that was asked for');
        assert.deepEqual(h.rec.pageErrors, []);
      } finally { await h.close(); }
    });
  }

  test('WEB-20: clearing Started in the session editor is said, not silently ignored; the session keeps its times', async () => {
    const h = await visit(S, '/sessions', { viewport: DESKTOP });
    const { page } = h;
    try {
      const id = Number(await page.locator('[data-edit-session]').first().getAttribute('data-edit-session'));
      const was = await S.ok(`/sessions/${id}`);
      await page.locator('[data-edit-session]').first().click();
      await page.locator('#s-save').waitFor();
      await page.locator('[name=started]').fill('');
      await page.locator('.fx-preview .fx-warn', { hasText: 'Started can’t be left empty' }).waitFor();
      await page.locator('#s-save').click();
      assert.ok(await page.locator('#s-save').isVisible(), 'the sheet stays open');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('name')), 'started', 'the field to fix has focus');
      const now = await S.ok(`/sessions/${id}`);
      assert.deepEqual([now.started_at, now.ended_at], [was.started_at, was.ended_at]);
      clean(h);
    } finally { await h.close(); }
  });

  /** Links a screen reader would announce as just "link": shown, not hidden from assistive tech, with no text or label. */
  const nameless = (page) => page.evaluate(() => {
    // the text a screen reader gets: text nodes not hidden by display or visibility (rows drawn later still count)
    const shown = (el) => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let t = ''; let n; while ((n = w.nextNode())) if (n.parentElement.checkVisibility({ visibilityProperty: true })) t += n.data; return t.trim(); };
    return [...document.querySelectorAll('#view a[href]')].filter((a) => a.checkVisibility() && !a.closest('[aria-hidden="true"]')
      && !shown(a) && !a.getAttribute('aria-label')?.trim() && !a.querySelector('img[alt]:not([alt=""])')).map((a) => a.outerHTML.slice(0, 80));
  });
  /** Text against what is behind it, both as painted (layers of see-through backgrounds blended): WCAG's ratio. */
  const contrastOf = (page, sel) => page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return null;
    const c = document.createElement('canvas'); c.width = c.height = 1;
    const g = c.getContext('2d', { willReadFrequently: true });
    const layers = []; for (let e = el; e; e = e.parentElement) layers.unshift(getComputedStyle(e).backgroundColor);
    g.fillStyle = '#fff'; g.fillRect(0, 0, 1, 1);
    for (const b of layers) { g.fillStyle = b; g.fillRect(0, 0, 1, 1); }
    const bg = [...g.getImageData(0, 0, 1, 1).data];
    g.fillStyle = getComputedStyle(el).color; g.fillRect(0, 0, 1, 1);
    const fg = [...g.getImageData(0, 0, 1, 1).data];
    const L = (px) => { const [r, gg, b] = px.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * gg + 0.0722 * b; };
    const [hi, lo] = [L(fg), L(bg)].sort((a, b) => b - a);
    return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
  }, sel);

  test('WEB-11, WEB-16: every link has a name (cover links beside the title are hidden from screen readers), section links say aria-current, not aria-pressed', async () => {
    for (const [path, vp] of [['/sessions', DESKTOP], ['/', PHONE], ['/duplicates', DESKTOP]]) {
      const h = await visit(S, path, { viewport: vp });
      try {
        assert.deepEqual(await nameless(h.page), [], `${path}: links with no name`);
        // a link that is only a cover, beside the title's own link: no extra Tab stop
        assert.deepEqual(await h.page.evaluate(() => [...document.querySelectorAll('#view a[href^="/game/"] > .cover:only-child')].map((c) => c.parentElement)
          .filter((a) => a.getAttribute('tabindex') !== '-1').map((a) => a.outerHTML.slice(0, 80))), [], `${path}: cover-only links`);
      } finally { await h.close(); }
    }
    const h = await visit(S, '/stats', { viewport: PHONE });
    try {
      assert.equal(await h.page.locator('a[aria-pressed]').count(), 0, 'no aria-pressed on a link');
      assert.equal(await h.page.locator('.subnav a.chip[aria-current="page"]').count(), 1);
      clean(h);
    } finally { await h.close(); }
  });

  test('WEB-16: names start with the words shown (brand, session links); sideways-scrolling code takes focus; counts on the accent chip and hints on a tinted status row reach 4.5:1', async () => {
    let h = await visit(S, '/', { viewport: DESKTOP, colorScheme: 'light' });
    try {
      const brand = h.page.locator('.side a.brand');
      const label = (await brand.getAttribute('aria-label')).toLowerCase().replace(/[^a-z ]/g, '');
      const shown = (await brand.innerText()).toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
      assert.ok(label.includes(shown), `"${label}" includes "${shown}"`);
    } finally { await h.close(); }
    h = await visit(S, '/api', { viewport: PHONE });
    try {
      const over = await h.page.evaluate(() => [...document.querySelectorAll('#view pre.code')].filter((p) => p.scrollWidth > p.clientWidth + 1).map((p) => p.tabIndex));
      assert.ok(over.length > 0, 'some code is wider than a phone');
      assert.deepEqual(over.filter((t) => t !== 0), [], 'each one can take focus');
    } finally { await h.close(); }
    h = await visit(S, '/milestones', { viewport: PHONE, colorScheme: 'light' });
    try {
      const dim = await contrastOf(h.page, '#view .chip.on .dim');
      assert.ok(dim >= 4.5, `the count on the accent chip: ${dim}`);
    } finally { await h.close(); }
    h = await visit(S, '/game/4', { viewport: PHONE, colorScheme: 'light' });
    try {
      const sel = '#view .sd-row.warn .muted';
      if (await h.page.locator(sel).count()) {
        const m = await contrastOf(h.page, sel);
        assert.ok(m >= 4.5, `a hint on a tinted status row: ${m}`);
      }
      const sess = h.page.locator('#view .ach-gh-link').first();
      if (await sess.count()) assert.ok((await sess.getAttribute('aria-label')).startsWith((await sess.innerText()).trim()), 'the session link\'s name starts with its words');
    } finally { await h.close(); }
  });

  test('WEB-12: in the iPhone app a link inside a sentence is bolder than the words around it (its tint alone is under 3:1)', async () => {
    const app = () => { window.vestigoApp = { mode: 'server', haptic() {}, nav() {}, share() {}, openSettings() {} }; };
    for (const path of ['/insights', '/milestones', '/accounts']) {
      const h = await visit(S, path, { viewport: PHONE, init: app });
      try {
        await h.page.evaluate(async () => { for (let i = 0; i < 6; i++) { window.scrollBy(0, 1500); await new Promise((r) => setTimeout(r, 150)); } });
        await h.settle();
        const same = await h.page.evaluate(() => [...document.querySelectorAll('#view a.link, #view .brief a')].filter((a) => {
          if (!a.getClientRects().length || getComputedStyle(a).display !== 'inline') return false;
          let p = a.parentElement; while (p && getComputedStyle(p).display === 'inline') p = p.parentElement;
          if (!p || p.textContent.trim() === a.textContent.trim()) return false; // the whole line is the link
          const d = getComputedStyle(a).textDecorationLine;
          return d === 'none' && getComputedStyle(a).fontWeight === getComputedStyle(p).fontWeight;
        }).map((a) => a.outerHTML.slice(0, 80)));
        assert.deepEqual(same, [], `${path}: links that only their tint sets apart`);
      } finally { await h.close(); }
    }
  });

  test('WEB-13: at the largest text size in the iPhone app no words run off the screen (Achievements, Today\'s pick, Duplicates, Legends, Series)', async () => {
    const app = () => { window.vestigoApp = { mode: 'server', haptic() {}, nav() {}, share() {}, openSettings() {} }; };
    for (const path of ['/achievements', '/', '/duplicates', '/legends', '/legends/series', `/game/${await gameId(S, 'Hades')}`, '/insights']) {
      const h = await visit(S, path, { viewport: { width: 375, height: 667 }, init: app });
      try {
        await h.page.addStyleTag({ content: 'html.in-app { font-size: 53px !important; }' }); // the largest Dynamic Type size
        await h.page.evaluate(() => dispatchEvent(new Event('resize')));
        await waitUntil(() => h.page.evaluate(() => document.documentElement.classList.contains('big-type')), { message: 'big-type' });
        await h.settle();
        const off = await h.page.evaluate(() => {
          const W = innerWidth; const out = [];
          for (const el of document.querySelectorAll('#view *')) {
            if (!el.offsetParent || el.children.length || !el.textContent.trim()) continue;
            if (el.closest('.vh, .sr-only, .carousel, .shelf-row, .tc-shelf, .fr-eras, .chips, .seg, .scroll-x, .subnav, svg, .hs-wrap, .fbtns, .lib-row2, [aria-hidden=true]')) continue; // rows that scroll sideways on purpose
            const r = el.getBoundingClientRect();
            if (r.width && r.right > W + 1) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}"`);
          }
          return [...new Set(out)];
        });
        assert.deepEqual(off, [], `${path}: words past the screen's right edge`);
      } finally { await h.close(); }
    }
  });
});

describe('release audit, web: connecting an account', UI, () => {
  let S; let prevFetch;
  before(async () => {
    const steam = new FakeSteam();
    steam.game(1145360, { name: 'Hades', playtime_forever: 600 });
    steam.game(570, { name: 'Dota 2', playtime_forever: 1234 });
    // Steam answers from the fake; every other host stays blocked by the guard
    prevFetch = globalThis.fetch;
    globalThis.fetch = async (url, o) => {
      const u = new URL(typeof url === 'string' ? url : url.url ?? String(url));
      return u.host.endsWith('steampowered.com') ? steam.handle(u, o) : prevFetch(url, o);
    };
    S = await startApp();
  });
  after(() => { globalThis.fetch = prevFetch; S?.close(); });
  const steamForm = async (page, key) => {
    await page.locator('#acc-add:visible, #acc-add2:visible').first().click();
    await page.locator('.plat-pick button', { hasText: 'Steam' }).click();
    await page.locator('#acc-f').waitFor();
    await page.locator('[name=cfg_api_key]').fill(key);
    await page.locator('[name=cfg_steam_id]').fill(STEAMID);
  };

  test('WEB-7: a key Steam refuses: nothing is saved, the sheet stays open with what Steam said, no "Connected" toast', async () => {
    const h = await visit(S, '/accounts', { viewport: DESKTOP });
    const { page } = h;
    try {
      await steamForm(page, 'BADKEY');
      await page.locator('#acc-save').click();
      const problem = page.locator('.field:has([name=cfg_api_key]) .field-bad[role=alert]');
      await problem.waitFor();
      assert.match(await problem.innerText(), /Steam did not accept this Web API key.*Nothing was saved\./);
      assert.equal(await page.evaluate(() => document.activeElement?.name), 'cfg_api_key', 'at the box to correct');
      assert.equal(await page.locator('[name=cfg_api_key]').inputValue(), 'BADKEY', 'what was typed stays, to correct');
      assert.equal(await page.locator('#toasts .toast', { hasText: 'Connected' }).count(), 0);
      assert.deepEqual((await S.ok('/accounts')), [], 'no account');
      // corrected: it connects
      await page.locator('[name=cfg_api_key]').fill(KEY);
      await page.locator('#acc-save').click();
      await toast(page, 'Connected');
      assert.equal((await S.ok('/accounts')).length, 1);
      clean(h, [422]);
    } finally { await h.close(); }
  });

  test('WEB-2: a double click on "Connect & import" over a slow network links the account once', async () => {
    for (const a of await S.ok('/accounts')) await S.ok(`/accounts/${a.id}`, { method: 'DELETE' });
    const h = await visit(S, '/accounts', { viewport: DESKTOP });
    const { page } = h;
    try {
      await page.route('**/api/v1/accounts', async (r) => { if (r.request().method() === 'POST') await new Promise((x) => setTimeout(x, 700)); return r.continue(); });
      await steamForm(page, KEY);
      await page.locator('#acc-save').dblclick();
      assert.equal(await page.locator('#acc-save').isDisabled(), true, 'the button waits for the first request');
      await toast(page, 'Connected');
      await page.waitForTimeout(900);
      assert.equal((await S.ok('/accounts')).length, 1, 'one Steam account');
      clean(h);
    } finally { await h.close(); }
  });
});

describe('release audit, web: sign-in feedback', UI, () => {
  let S;
  before(async () => { S = await startApp({ password: 'right-one' }); });
  after(() => S?.close());

  test('WEB-18: four rejected passwords keep one inline alert linked to the password field', async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    const { page } = h;
    try {
      await page.goto(S.origin);
      const pw = page.locator('input[type=password]');
      await pw.waitFor();
      for (let i = 0; i < 4; i++) {
        await pw.fill(`nope${i}`);
        const rejected = page.waitForResponse((r) => r.url() === S.origin + '/api/v1/auth/login' && r.request().method() === 'POST');
        await pw.press('Enter');
        assert.equal((await rejected).status(), 401);
        const alert = page.locator('#login-form [role=alert]');
        await alert.filter({ hasText: 'Wrong password' }).waitFor();
        assert.equal(await alert.innerText(), 'Wrong password');
        assert.equal(await alert.getAttribute('id'), 'login-error');
        assert.equal(await page.locator('#login-password[aria-describedby~="login-error"]').count(), 1);
        assert.equal(await page.locator('#toasts .toast', { hasText: 'Wrong password' }).count(), 0);
        assert.equal(await page.locator('#login-form button').isEnabled(), true);
      }
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });
});

describe('release audit, web: On this iPhone', UI, () => {
  let S;
  before(async () => { S = await startApp({ runtime: 'ios' }); seedDemo(S.db, { now: NOW }); });
  after(() => S?.close());
  const device = () => { window.vestigoApp = { mode: 'device', haptic() {}, nav() {}, share() {}, openSettings() {} }; };

  test('WEB-17: Settings shows no clock time for the sync schedule ("Daily at 4:00 AM"); Steam\'s steps don\'t say "$5"', async () => {
    const h = await visit(S, '/settings', { viewport: PHONE, init: device });
    const { page } = h;
    try {
      const v = (await page.locator('[data-val="schedule"]').innerText()).trim();
      assert.equal(v, 'While the app is open');
      assert.doesNotMatch(await page.locator('#set-list').innerText(), /Daily at|4:00/);
      await page.goto(`${S.origin}/accounts?add=1`); await waitView(page);
      await page.locator('.plat-pick button', { hasText: 'Steam' }).click();
      await page.locator('#acc-f').waitFor();
      const form = await page.locator('#acc-f').innerText();
      assert.doesNotMatch(form, /\$5/);
      assert.match(form, /bought something in the Steam store/);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });
});
