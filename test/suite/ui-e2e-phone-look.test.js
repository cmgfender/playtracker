// The iPhone app's touches and menus: iOS's menus stand in for the page's where the app has them, a
// sheet drags down from anywhere, a session swipes aside to edit, and pulling down asks the app's own
// refresh. Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-look.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, PHONE } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser; let guard; let S; let gameId;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
  gameId = S.app.db.prepare("SELECT id FROM games WHERE title = 'ELDEN RING'").get().id;
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

/** `menu`: the ids the person picks in iOS's menu, or null when iOS can't show one; undefined: an app without menus. */
async function inApp(path, { menu, theme = 'light' } = {}) {
  const h = await openPage(browser, S.origin, { viewport: PHONE, colorScheme: theme });
  await h.page.addInitScript(({ menu }) => {
    window.menus = [];
    window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.1', openSettings() {}, share() {}, haptic() {}, nav() {},
      ...(menu === undefined ? {} : {
        async menu(spec, pick) {
          window.menus.push(structuredClone(spec));
          if (!menu) return null;
          window.replies = [];
          for (const id of menu) window.replies.push(await pick(id));
          return true;
        },
        pullToRefresh(run) { window.pull = run; },
      }) });
  }, { menu });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
/** A one-finger drag, as WebKit sends it. */
const drag = (page, sel, dx, dy, steps = 8) => page.evaluate(async ({ sel, dx, dy, steps }) => {
  const el = document.querySelector(sel);
  const r = el.getBoundingClientRect();
  const x0 = r.left + r.width * 0.6; const y0 = r.top + Math.min(r.height / 2, 20);
  const fire = (type, x, y) => {
    const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
    el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [t], changedTouches: [t] }));
  };
  fire('touchstart', x0, y0);
  for (let i = 1; i <= steps; i++) { fire('touchmove', x0 + dx * i / steps, y0 + dy * i / steps); await new Promise((f) => setTimeout(f, 40)); }
  fire('touchend', x0 + dx, y0 + dy);
}, { sel, dx, dy, steps });

describe('the iPhone app answers as iOS does', UI, () => {
  let gameActions; // what iOS's game menu offers
  test('the game menu is iOS\'s, and its choices do what the page\'s did', async () => {
    const h = await inApp(`/game/${gameId}`, { menu: ['g-hidden'] });
    try {
      await h.page.locator('#g-more').tap();
      await waitUntil(() => S.app.db.prepare('SELECT hidden FROM games WHERE id = ?').get(gameId).hidden === 1, { message: 'hidden' });
      const [spec] = await h.page.evaluate(() => window.menus);
      assert.ok(spec.items.every((i) => i.symbol), 'each has its picture');
      gameActions = spec.items.map((i) => [i.id, i.title]);
      assert.ok(gameActions.length >= 7);
      assert.equal(spec.items.at(-1).danger, true);
      assert.ok(spec.rect.width >= 40 && spec.rect.y > 0);
      assert.equal(await h.page.locator('.modal').count(), 0, 'no sheet as well');
      await h.page.locator('.toast-act').tap();
      await waitUntil(() => S.app.db.prepare('SELECT hidden FROM games WHERE id = ?').get(gameId).hidden === 0, { message: 'Undo' });
    } finally { await h.close(); }
  });

  test('where iOS can\'t show a menu, and in an older app, the page shows its own', async () => {
    for (const menu of [null, undefined]) {
      const h = await inApp(`/game/${gameId}`, { menu });
      try {
        await h.page.locator('#g-more').tap();
        await h.page.waitForSelector('.modal #g-edit');
        assert.deepEqual(await h.page.locator('.modal .mitem').evaluateAll((all) => all.map((b) => [b.id, b.querySelector('.grow').firstChild.textContent])), gameActions, 'the same choices as iOS\'s menu');
        await h.page.locator('.modal #g-lock').tap();
        await waitUntil(() => S.app.db.prepare('SELECT merge_locked FROM games WHERE id = ?').get(gameId).merge_locked === 1, { message: 'kept apart' });
        await waitUntil(() => h.page.evaluate(() => { const b = document.querySelector('.modal #g-lock'); return !b || b.getAttribute('aria-checked') === 'true'; }), { message: 'ticked' });
        S.app.db.prepare('UPDATE games SET merge_locked = 0 WHERE id = ?').run(gameId);
      } finally { await h.close(); }
    }
  });

  test('library filters tick in iOS\'s menu, which stays open with what is on', async () => {
    const h = await inApp('/library', { menu: ['status:playing', 'status:completed', 'status:playing'] });
    try {
      await h.page.locator('[data-menu=status]').tap();
      await h.page.waitForURL(/status=completed/);
      assert.doesNotMatch(h.page.url(), /playing/);
      const on = await h.page.evaluate(() => window.replies.map((r) => r.filter((i) => i.on).map((i) => i.id)));
      assert.deepEqual(on, [['status:playing'], ['status:playing', 'status:completed'], ['status:completed']]);
      assert.equal(await h.page.locator('.modal').count(), 0);
    } finally { await h.close(); }
  });

  test('a sheet drags down from its content and closes; a short pull springs back', async () => {
    const h = await inApp(`/game/${gameId}`);
    try {
      await h.page.locator('#g-more').tap();
      await h.page.waitForSelector('.modal #g-fixes');
      await drag(h.page, '.modal #g-fixes', 0, 45);
      await waitUntil(() => h.page.evaluate(() => document.querySelector('.modal').style.transform === ''), { message: 'back in place' });
      assert.equal(await h.page.locator('.overlay:not(.closing)').count(), 1);
      await drag(h.page, '.modal #g-fixes', 0, 330);
      await waitUntil(async () => await h.page.locator('.overlay').count() === 0, { message: 'closed' });
    } finally { await h.close(); }
  });

  test('a sheet under a finger: the page comes out of the dark, a pull upward gives a little, a throw carries on', async () => {
    const h = await inApp(`/game/${gameId}`);
    try {
      await h.page.locator('#g-more').tap();
      await h.page.waitForSelector('.modal #g-fixes');
      await h.page.waitForTimeout(450); // (it has come up)
      const dim = () => h.page.evaluate(() => Number(getComputedStyle(document.querySelector('.overlay')).backgroundColor.match(/[\d.]+(?=\))/)[0]));
      assert.equal(await dim(), 0.35);
      // held halfway down: half as dark, and the sheet is where the finger is
      const held = await h.page.evaluate(async () => {
        const m = document.querySelector('.modal'); const el = m.querySelector('#g-fixes');
        const r = el.getBoundingClientRect(); const x = r.left + 40; const y = r.top + 10; const half = Math.round(m.offsetHeight / 2);
        const fire = (type, to) => { const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: to }); el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [t], changedTouches: [t] })); };
        fire('touchstart', y);
        for (let i = 1; i <= 10; i++) { fire('touchmove', y + half * i / 10); await new Promise((f) => setTimeout(f, 30)); }
        const at = { y: new DOMMatrix(getComputedStyle(m).transform).m42, half, dim: Number(getComputedStyle(m.parentElement).backgroundColor.match(/[\d.]+(?=\))/)[0]) };
        await new Promise((f) => setTimeout(f, 200)); // the finger rests, then lifts: nothing is thrown, and past a third it closes
        fire('touchmove', y + 20); await new Promise((f) => setTimeout(f, 200));
        fire('touchend', y + 20);
        return at;
      });
      assert.equal(held.y, held.half);
      assert.ok(Math.abs(held.dim - 0.175) < 0.01, `dimmed ${held.dim}`);
      // (brought back up to 20px and let go at rest: it stays, in its place and as dark as before)
      await waitUntil(() => h.page.evaluate(() => document.querySelector('.modal').style.transform === ''), { message: 'back in place' });
      assert.equal(await h.page.locator('.overlay:not(.closing)').count(), 1);
      await waitUntil(async () => await dim() === 0.35, { message: 'dark again' });
      // its top bar pulled upward: it gives a little and no more, and comes back
      const up = await h.page.evaluate(async () => {
        const m = document.querySelector('.modal'); const mh = m.querySelector('.mh');
        const r = mh.getBoundingClientRect(); const x = r.left + 60; const y = r.top + 20;
        const fire = (type, to) => mh.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', button: 0, clientX: x, clientY: to }));
        mh.setPointerCapture = () => {}; // (no such finger to hold on to here)
        fire('pointerdown', y); fire('pointermove', y - 100);
        const a = new DOMMatrix(getComputedStyle(m).transform).m42;
        fire('pointermove', y - 5000);
        const b = new DOMMatrix(getComputedStyle(m).transform).m42;
        const under = getComputedStyle(m).boxShadow;
        fire('pointerup', y - 5000);
        return { a, b, under };
      });
      assert.equal(up.a, -25);
      assert.equal(up.b, -40);
      assert.match(up.under, /0px 60px 0px/, 'the sheet goes on below its edge');
      await waitUntil(() => h.page.evaluate(() => document.querySelector('.modal').style.transform === ''), { message: 'back in place' });
      assert.equal(await h.page.locator('.overlay:not(.closing)').count(), 1);
      // thrown downward from near its top: closes, the rest of the way at that speed
      const out = await h.page.evaluate(async () => {
        const m = document.querySelector('.modal'); const el = m.querySelector('#g-fixes');
        const r = el.getBoundingClientRect(); const x = r.left + 40; const y = r.top + 10;
        const fire = (type, to) => { const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: to }); el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [t], changedTouches: [t] })); };
        fire('touchstart', y);
        // (1.25px a millisecond by the clock, however long each step takes on a busy machine)
        const t0 = performance.now(); let to = y;
        while (to < y + 80) { await new Promise((f) => setTimeout(f, 16)); to = y + 1.25 * (performance.now() - t0); fire('touchmove', to); }
        fire('touchend', to);
        return { ms: parseFloat(m.style.getPropertyValue('--out-ms')), closing: m.parentElement.classList.contains('closing'), run: getComputedStyle(m).animationDuration };
      });
      assert.ok(out.closing, 'a short, quick throw closes it');
      assert.ok(out.ms >= 140 && out.ms <= 300, `${out.ms}ms`);
      assert.equal(parseFloat(out.run) * 1000, out.ms);
      await waitUntil(async () => await h.page.locator('.overlay').count() === 0, { message: 'gone' });
    } finally { await h.close(); }
  });

  test('a session swiped to the left shows Edit and Delete, which stay; a small or upright drag does nothing', async () => {
    const h = await inApp('/sessions');
    try {
      const row = '#s-list .sess:has([data-edit-session])';
      await drag(h.page, row, -40, 0, 12);
      await drag(h.page, row, -10, 120);
      await h.page.waitForTimeout(350);
      assert.equal(await h.page.locator('.modal, .sess-acts').count(), 0);
      await drag(h.page, row, -120, 0);
      await h.page.waitForTimeout(450);
      // open, as wide as its two actions, and nothing was opened or asked
      assert.equal(await h.page.locator('.modal').count(), 0);
      const at = await h.page.evaluate((sel) => {
        const r = document.querySelector(sel); const acts = r.querySelector('.sess-acts');
        const box = (el) => { const b = el.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right), Math.round(b.height)]; };
        return { moved: Math.round(new DOMMatrix(getComputedStyle(r).transform).m41), words: [...acts.children].map((x) => x.textContent),
          edit: box(acts.children[0]), del: box(acts.children[1]), row: box(r), clip: getComputedStyle(r.closest('.card')).overflowX, wide: document.documentElement.scrollWidth - innerWidth };
      }, row);
      assert.equal(at.moved, -152);
      assert.equal(at.words[0], 'Edit');
      assert.match(at.words[1], /^(Delete|Remove)$/);
      assert.equal(at.edit[0], at.row[1], 'Edit starts where the row ends');
      assert.equal(at.del[0], at.edit[1]);
      assert.ok(at.edit[2] >= 44 && at.row[2] - at.edit[2] <= 1, 'as tall as the row (above its hairline)');
      assert.equal(at.clip, 'clip');
      assert.equal(at.wide, 0, 'the page is no wider for it');
      // a touch anywhere else closes it, and opens nothing
      await drag(h.page, '.page-h, h1', 0, 0, 1);
      await waitUntil(async () => await h.page.locator('.sess-acts').count() === 0, { message: 'the row is back' });
      assert.equal(await h.page.locator('.modal').count(), 0);
      // Edit is the session's sheet
      await drag(h.page, row, -120, 0);
      await h.page.locator('.sess-acts .sa-edit').click();
      await h.page.waitForSelector('.modal #s-save');
      await waitUntil(async () => await h.page.locator('.sess-acts').count() === 0, { message: 'the row is back' });
    } finally { await h.close(); }
  });

  test('a session swiped most of the way across asks what its Delete asks, and deletes nothing by itself', async () => {
    const h = await inApp('/sessions');
    try {
      const row = '#s-list .sess:has([data-edit-session])';
      const before = S.app.db.prepare('SELECT COUNT(*) n FROM sessions').get().n;
      await drag(h.page, row, -120, 0);
      await h.page.locator('.sess-acts .sa-del').click();
      await h.page.waitForSelector('.modal');
      const asked = await h.page.locator('.modal h2, .modal .mh').first().innerText();
      assert.match(asked, /Delete this .+ session\?|Take this .+ out of charts\?/);
      await h.page.locator('.modal button[data-close]:visible').first().click();
      await waitUntil(async () => await h.page.locator('.overlay').count() === 0, { message: 'closed' });
      await drag(h.page, row, -260, 0);
      await h.page.waitForSelector('.modal');
      assert.match(await h.page.locator('.modal h2, .modal .mh').first().innerText(), /Delete this .+ session\?|Take this .+ out of charts\?/);
      await waitUntil(async () => await h.page.locator('.sess-acts').count() === 0, { message: 'the row is back' });
      assert.equal(S.app.db.prepare('SELECT COUNT(*) n FROM sessions').get().n, before);
    } finally { await h.close(); }
  });

  test('a game in the Library\'s list swiped to the left shows Add play and Favorite; a tap on the open row only closes it', async () => {
    const h = await inApp('/library');
    try {
      await h.page.locator('#lib-view-t').tap();
      const row = '#lib-items .lib-list > a.li';
      await h.page.waitForSelector(row);
      const id = Number(await h.page.locator(row).first().getAttribute('data-game'));
      const fav = () => S.app.db.prepare('SELECT favorite FROM games WHERE id = ?').get(id).favorite;
      const was = fav();
      await drag(h.page, row, -120, 0);
      await h.page.waitForTimeout(450);
      const at = await h.page.evaluate((sel) => {
        const r = document.querySelector(sel); const acts = r.querySelector('.sess-acts');
        return { moved: Math.round(new DOMMatrix(getComputedStyle(r).transform).m41), words: [...acts.children].map((x) => x.textContent),
          left: Math.round(acts.getBoundingClientRect().left - r.getBoundingClientRect().right), wide: document.documentElement.scrollWidth - innerWidth };
      }, row);
      assert.deepEqual(at, { moved: -152, words: ['Add play', was ? 'Unfavorite' : 'Favorite'], left: 0, wide: 0 });
      // a tap on the open row closes it and stays on the Library
      await h.page.locator(row).first().tap({ position: { x: 200, y: 20 } });
      await waitUntil(async () => await h.page.locator('.sess-acts').count() === 0, { message: 'the row is back' });
      assert.equal(new URL(h.page.url()).pathname, '/library');
      // Favorite does what the held menu's does, with its Undo
      await drag(h.page, row, -120, 0);
      await h.page.locator('.sess-acts .sa-fav').click();
      await h.page.waitForSelector('.toast:has-text("favorites")');
      assert.equal(fav(), was ? 0 : 1);
      assert.equal(new URL(h.page.url()).pathname, '/library');
      await h.page.locator('.toast button:has-text("Undo")').click();
      await waitUntil(() => fav() === was, { message: 'undone' });
      // (Favorite and its Undo each draw the list again: the next swipe is for the rows that stay)
      await h.page.waitForSelector('.toast:has-text("Undone")');
      await h.page.evaluate((sel) => new Promise((settled) => {
        let seen = null; let since = 0;
        const look = () => {
          const now = document.querySelector(sel);
          if (now !== seen) { seen = now; since = performance.now(); }
          if (seen && !document.querySelector('#view[aria-busy]') && performance.now() - since > 600) settled(); else setTimeout(look, 50);
        };
        look();
      }), `${row}[data-game="${id}"]`);
      // Add play is the game's own sheet
      await drag(h.page, row, -120, 0);
      await h.page.locator('.sess-acts .sa-play').click();
      await h.page.waitForSelector('.modal');
      assert.equal(new URL(h.page.url()).pathname, '/library');
      await h.page.locator('.modal button[data-close]:visible').first().click();
      // while choosing games the rows only tick
      await waitUntil(async () => await h.page.locator('.overlay').count() === 0, { message: 'closed' });
      await h.page.locator('button:has-text("Select")').first().tap();
      await drag(h.page, row, -120, 0);
      await h.page.waitForTimeout(300);
      assert.equal(await h.page.locator('.sess-acts').count(), 0);
    } finally { await h.close(); }
  });

  test('iOS\'s pull to refresh asks for a sync, and the page draws no spinner of its own', async () => {
    const h = await inApp('/', { menu: [] });
    try {
      const asked = h.page.waitForRequest((r) => r.method() === 'POST' && /\/sync$/.test(r.url()));
      await h.page.evaluate(() => window.pull());
      await asked;
      assert.equal(await h.page.evaluate(() => document.documentElement.classList.contains('native-refresh')), true);
    } finally { await h.close(); }
  });

  test('a sitting\'s launches are read in full, and nothing waits in sight above the page', async () => {
    const h = await inApp('/sessions');
    try {
      await h.page.addStyleTag({ content: '.sess { content-visibility: visible !important; }' });
      const cut = await h.page.locator('.sess .sub:has(.launches)').evaluateAll((all) => [all.length, all.filter((e) => e.scrollWidth > e.clientWidth + 1).length]);
      assert.ok(cut[0] > 0, 'the demo has some');
      assert.equal(cut[1], 0);
      const skip = h.page.locator('.skip');
      assert.equal(await skip.evaluate((e) => getComputedStyle(e).clipPath), 'inset(50%)');
      await skip.focus();
      assert.equal(await skip.evaluate((e) => getComputedStyle(e).clipPath), 'none', 'there for a keyboard');
    } finally { await h.close(); }
  });

  test('the bar speaks for a page as it slides in, not for the one it left', async () => {
    const h = await inApp('/library');
    try {
      let go; const held = new Promise((r) => { go = r; });
      await h.page.route(`**/api/v1/games/${gameId}*`, async (route) => { await held; await route.continue(); });
      await h.page.evaluate((id) => { document.querySelector(`#lib-items a[href="/game/${id}"]`).click(); }, gameId);
      await waitUntil(() => h.page.evaluate(() => { const b = document.querySelector('.top-back'); return !b.hidden && b.textContent === 'Library'; }), { message: 'Back is there while the game loads' });
      assert.equal(await h.page.evaluate(() => document.querySelector('.top-title').textContent), '', 'no other page\'s name');
      go();
      await h.page.waitForSelector('#g-more');
      await waitUntil(() => h.page.evaluate(() => /ELDEN/.test(document.querySelector('.top-title').textContent)), { message: 'then its own' });
    } finally { await h.close(); }
  });

  test('a page drawn again keeps its covers', async () => {
    S.app.db.prepare("UPDATE games SET cover_url = '/icon-192.png'").run();
    const h = await inApp('/library');
    try {
      await h.page.waitForSelector('#lib-items img.ok');
      await h.page.evaluate(() => {
        window.bare = 0;
        new MutationObserver((all) => { for (const m of all) for (const n of m.addedNodes) window.bare += n.querySelectorAll?.('img[data-fade]:not(.ok)').length || 0; }).observe(document.querySelector('#app'), { childList: true, subtree: true });
      });
      await h.page.evaluate(async () => (await import('/app.js')).rerender());
      assert.equal(await h.page.evaluate(() => window.bare), 0);
      assert.ok(await h.page.locator('#lib-items img.ok').count() > 3);
    } finally { S.app.db.prepare('UPDATE games SET cover_url = NULL').run(); await h.close(); }
  });

  test('a held finger picks up no words, but what is typed can be selected', async () => {
    const h = await inApp(`/game/${gameId}`);
    try {
      assert.equal(await h.page.locator('#view h1').evaluate((e) => getComputedStyle(e).userSelect), 'none');
      await h.page.goto(`${S.origin}/library`);
      assert.equal(await h.page.locator('#view input').first().evaluate((e) => getComputedStyle(e).userSelect), 'text');
    } finally { await h.close(); }
  });

  test('a text size changed over the open app is noticed at once', async () => {
    const h = await inApp('/library');
    try {
      const big = () => h.page.evaluate(() => document.documentElement.classList.contains('big-type'));
      assert.equal(await big(), false);
      await h.page.evaluate(() => document.documentElement.style.setProperty('font-size', '30px', 'important'));
      await waitUntil(big, { message: 'the largest sizes\' layout' });
      await h.page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
      await waitUntil(async () => !(await big()), { message: 'and back' });
    } finally { await h.close(); }
  });

  test('a chosen button keeps its own ink on the accent', async () => {
    const h = await inApp('/librarian/duplicates');
    try {
      const [ink, on] = await h.page.locator('.btn[aria-pressed="true"]').first().evaluate((b) => {
        const probe = document.body.appendChild(document.createElement('i')); probe.style.color = 'var(--on-accent)';
        return [getComputedStyle(b).color, getComputedStyle(probe).color];
      });
      assert.equal(ink, on);
    } finally { await h.close(); }
  });

  test('the app\'s look keeps every word readable, light and dark, and the web keeps its own', async () => {
    for (const theme of ['light', 'dark']) {
      const h = await inApp('/library', { theme });
      try {
        const low = await h.page.evaluate(async () => {
          const { contrastRatio } = await import('/app.js');
          const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
          const rgb = (v) => { c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map((x) => x / 255); };
          const css = getComputedStyle(document.documentElement);
          const v = (k) => rgb(css.getPropertyValue(k).trim());
          const out = [];
          for (const ink of ['--text', '--muted', '--dim', '--accent-ink']) for (const under of ['--bg', '--panel', '--panel2']) {
            const r = contrastRatio(v(ink), v(under));
            if (r < 4.5) out.push(`${ink} on ${under}: ${r.toFixed(2)}`);
          }
          return out;
        });
        assert.deepEqual(low, [], theme);
      } finally { await h.close(); }
    }
    const web = await openPage(browser, S.origin, { viewport: PHONE, colorScheme: 'dark' });
    try {
      await web.page.goto(`${S.origin}/library`);
      await waitView(web.page);
      assert.equal(await web.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()), '#0b0d12');
    } finally { await web.close(); }
  });
});
