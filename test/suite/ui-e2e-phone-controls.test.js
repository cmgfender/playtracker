// The iPhone app's pages use iOS's own controls: no browser triangles, square ticks or underlined tabs,
// a page's buttons beside its name, a setting's value at the end of its row, and iOS's menu for Sections.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-controls.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, PHONE } from './helpers/ui-e2e-harness.js';

let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

/** `menu`: what the person picks in iOS's menu, null when iOS can't show one, undefined in an app without menus; `size`: the text size in px. */
async function visit(path, { app = true, menu, width = PHONE.width, size = 0 } = {}) {
  const h = await openPage(browser, S.origin, { viewport: { width, height: PHONE.height }, phone: true, colorScheme: 'light' });
  if (app) await h.page.addInitScript(({ menu, size }) => {
    window.menus = [];
    window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.1', openSettings() {}, share() {}, haptic() {}, nav() {},
      ...(menu === undefined ? {} : { async menu(spec, pick) { window.menus.push(structuredClone(spec)); if (menu === null) return null; await pick(menu); return true; } }) });
    if (size) document.documentElement.style.setProperty('font-size', `${size}px`, 'important');
  }, { menu, size });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}

describe('the iPhone app\'s controls', { skip: skipReason || false }, () => {
  test('nothing that folds open has a browser\'s triangle, and what is open says so', async () => {
    for (const path of ['/stats', '/settings#import', '/librarian/review', '/librarian/fixes', '/librarian/remember']) {
      const { page, close } = await visit(path);
      try {
        await page.addStyleTag({ content: '*, ::after { transition: none !important }' });
        const seen = await page.locator('#view summary:visible').evaluateAll((all) => all.map((s) => {
          const turned = () => getComputedStyle(s, '::after').transform;
          const closed = turned(); const was = s.parentElement.open;
          s.parentElement.open = !was;
          const open = turned();
          s.parentElement.open = was;
          return { text: s.textContent.trim().slice(0, 30), list: getComputedStyle(s).listStyleType, mark: !!s.querySelector('svg') || (getComputedStyle(s, '::after').content !== 'none' && closed !== open) };
        }));
        assert.ok(seen.length, path);
        assert.deepEqual(seen.filter((s) => s.list !== 'none' || !s.mark), [], path);
      } finally { await close(); }
    }
  });

  test('Library and Sessions keep their buttons beside the name, clear of it down to the narrowest phone', async () => {
    for (const path of ['/library', '/sessions']) for (const width of [320, 393]) {
      const { page, close } = await visit(path, { width });
      try {
        const gap = await page.evaluate(() => {
          const name = document.createRange(); name.selectNodeContents(document.querySelector('#view h1'));
          const h = name.getBoundingClientRect();
          return [...document.querySelectorAll('.h-acts > .btn')].filter((b) => b.getClientRects().length).map((b) => {
            const r = b.getBoundingClientRect();
            return { beside: r.top < h.bottom && r.bottom > h.top, clear: r.left - h.right, inside: r.right <= innerWidth, tall: r.height };
          });
        });
        assert.ok(gap.length, path);
        for (const g of gap) assert.ok(g.beside && g.clear >= 0 && g.inside && g.tall >= 44, `${path} ${width}: ${JSON.stringify(g)}`);
        await page.locator('.h-acts > .btn:visible', { hasText: 'Select' }).tap();
        await waitUntil(() => page.getByRole('button', { name: 'Done' }).first().isVisible(), { message: 'selecting' });
      } finally { await close(); }
    }
  });

  test('a setting\'s choice ends its row, whole; at the largest text it goes below', async () => {
    for (const [width, size] of [[320, 0], [393, 0], [393, 40]]) for (const id of ['notifications', 'library', 'appearance']) {
      const { page, close } = await visit(`/settings#${id}`, { width, size });
      try {
        const rows = await page.locator(`#${id} .setting:has(> select.input)`).evaluateAll((all) => all.filter((e) => e.getClientRects().length).map((e) => {
          const s = e.querySelector('select'); const r = s.getBoundingClientRect(); const t = e.querySelector('.t'); const b = e.getBoundingClientRect();
          const name = t.getBoundingClientRect();
          return { t: t.textContent, beside: r.left >= name.left && r.top < e.firstElementChild.getBoundingClientRect().bottom, inside: r.right <= b.right + 9 && r.left >= b.left - 1, cut: t.scrollWidth > t.clientWidth + 1 };
        }));
        assert.ok(rows.length, id);
        for (const r of rows) assert.ok(r.inside && !r.cut && (size || r.beside), `${id} ${width}/${size}: ${JSON.stringify(r)}`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} fits`);
      } finally { await close(); }
    }
  });

  test('every tick is round, and Check hours\' lists are one segmented control', async () => {
    const { page, close } = await visit('/librarian/review');
    try {
      const tick = page.locator('.lr-item input[type=checkbox]').first();
      assert.deepEqual(await tick.evaluate((e) => { const s = getComputedStyle(e); return [s.appearance, s.borderRadius]; }), ['none', '50%']);
      await tick.tap();
      assert.equal(await page.locator('.lr-item input[type=checkbox]').first().isChecked(), true);
      const tops = await page.locator('.lr-states button').evaluateAll((all) => all.map((b) => [Math.round(b.getBoundingClientRect().top), b.scrollWidth <= b.clientWidth, getComputedStyle(b).borderBottomWidth]));
      assert.equal(new Set(tops.map((t) => t[0])).size, 1, 'on one line');
      assert.ok(tops.every((t) => t[1] && t[2] === '0px'), JSON.stringify(tops));
      await page.locator('.lr-states [data-state=details]').tap();
      assert.equal(await page.locator('.lr-states [data-state=details]').getAttribute('aria-pressed'), 'true');
    } finally { await close(); }
  });

  test('Sections is iOS\'s menu; where iOS can\'t show one, and in an older app, the page\'s own opens', async () => {
    const h = await visit('/librarian/review', { menu: 'dates' });
    try {
      await h.page.locator('.lr-nav summary').tap();
      await h.page.waitForURL(/\/librarian\/dates$/);
      const [spec] = await h.page.evaluate(() => window.menus);
      assert.equal(spec.items.length, 6);
      assert.ok(spec.items.every((i) => i.symbol));
      assert.deepEqual(spec.items.filter((i) => i.on).map((i) => i.id), ['review']);
    } finally { await h.close(); }
    for (const menu of [null, undefined]) {
      const { page, close } = await visit('/librarian/review', { menu });
      try {
        await page.locator('.lr-nav summary').tap();
        await page.locator('.lr-nav details a[href="/librarian/fixes"]').waitFor({ state: 'visible' });
        await page.locator('.lr-nav summary').tap();
        await waitUntil(async () => !(await page.locator('.lr-nav details').evaluate((d) => d.open)), { message: 'closed again' });
      } finally { await close(); }
    }
  });

  test('the website keeps its own look', async () => {
    const { page, close } = await visit('/librarian/review', { app: false });
    try {
      assert.equal(await page.locator('.lr-item input[type=checkbox]').first().evaluate((e) => getComputedStyle(e).appearance), 'auto');
      assert.equal(await page.locator('.lr-states button').first().evaluate((e) => getComputedStyle(e).borderBottomWidth), '2px');
    } finally { await close(); }
  });
});
