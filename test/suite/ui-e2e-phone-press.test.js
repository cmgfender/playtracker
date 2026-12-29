// The iPhone app: everything a finger can tap answers while it is down, Return in the keyboard does what it says,
// and a row of filters runs to the edges of the screen.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-press.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, PHONE } from './helpers/ui-e2e-harness.js';

let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

async function visit(path, { app = true, width = PHONE.width } = {}) {
  const h = await openPage(browser, S.origin, { viewport: { width, height: PHONE.height }, phone: true, colorScheme: 'light' });
  if (app) await h.page.addInitScript(() => {
    window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.1', openSettings() {}, share() {}, haptic() {}, nav() {} });
  });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
const TAPS = '#view :is(a[href], button, summary, label:has(> input[type=checkbox]))';

/** What shows no change of its own while it is held down. */
async function silent(page) {
  await page.addStyleTag({ content: '*, ::before, ::after { transition: none !important; animation: none !important }' });
  const n = await page.evaluate((sel) => {
    const kinds = new Set(); let i = 0;
    for (const e of document.querySelectorAll(sel)) {
      if (!e.getClientRects().length || e.disabled || e.matches('.on, [aria-pressed="true"]')) continue;
      const kind = `${e.tagName}.${e.className}<${e.parentElement.className}`;
      if (!kinds.has(kind)) { kinds.add(kind); e.dataset.press = i++; }
    }
    return i;
  }, TAPS);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const out = [];
  for (let i = 0; i < n; i++) {
    const look = () => page.evaluate((k) => {
      const e = document.querySelector(`[data-press="${k}"]`);
      return [e, ...e.querySelectorAll('*')].slice(0, 40).flatMap((x) => [getComputedStyle(x), ...(x.matches('.switch span') ? [getComputedStyle(x, '::after')] : [])]).map((s) => [s.backgroundColor, s.opacity, s.transform, s.width].join()).join('|');
    }, i);
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `[data-press="${i}"]` });
    const up = await look();
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['active'] });
    if (await look() === up) out.push(await page.evaluate((k) => { const e = document.querySelector(`[data-press="${k}"]`); return `${e.tagName}.${e.className} ${e.textContent.trim().slice(0, 30)}`; }, i));
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
  }
  return { n, out };
}

describe('touch in the iPhone app', { skip: skipReason || false }, () => {
  test('whatever can be tapped answers while the finger is on it', async () => {
    const game = S.app.db.prepare("SELECT id FROM games WHERE title='ELDEN RING'").get().id;
    for (const path of ['/', '/library', '/sessions', '/stats', '/milestones', '/legends', `/game/${game}`, '/librarian', '/librarian/review', '/librarian/duplicates', '/more', '/settings#detection', '/settings#reporting']) {
      const { page, close } = await visit(path);
      try {
        const { n, out } = await silent(page);
        assert.ok(n > 1, path);
        assert.deepEqual(out, [], path);
      } finally { await close(); }
    }
  });

  test('Return goes on to the next field, then puts the keyboard away, and its key says so', async () => {
    const { page, close } = await visit('/legends');
    try {
      await page.getByRole('button', { name: 'Add an era' }).click();
      const [name, line] = [page.locator('.modal input').first(), page.locator('.modal input:not([type=checkbox])').last()];
      await name.tap();
      assert.equal(await name.evaluate((e) => e.enterKeyHint), 'next');
      await page.keyboard.type('College');
      await page.keyboard.press('Enter');
      assert.equal(await line.evaluate((e) => e === document.activeElement), true, 'on to the last field');
      assert.equal(await line.evaluate((e) => e.enterKeyHint), 'done');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.activeElement?.matches('input'));
      assert.equal(await name.inputValue(), 'College');
      assert.equal(await page.locator('.modal #era-save').count(), 1, 'the sheet is still open');
    } finally { await close(); }
  });

  test('Search in a list keeps what was found and puts the keyboard away', async () => {
    const { page, close } = await visit('/library');
    try {
      const q = page.locator('#view .search input').first();
      await q.tap();
      assert.equal(await q.evaluate((e) => e.enterKeyHint), 'search');
      await page.keyboard.type('hades');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.activeElement?.matches('input'));
      assert.equal(await q.inputValue(), 'hades');
    } finally { await close(); }
  });

  test('a form with its own button is still sent by Return', async () => {
    const { page, close } = await visit('/settings#security');
    try {
      const f = page.locator('#pw-f input[type=password]').first();
      await page.evaluate(() => { window.sent = 0; document.querySelector('#pw-f').addEventListener('submit', (e) => { window.sent++; e.preventDefault(); e.stopImmediatePropagation(); }, true); });
      await f.tap();
      assert.equal(await f.evaluate((e) => e.enterKeyHint), 'go');
      await page.locator('#pw-f input[type=password]').evaluateAll((l) => l.forEach((e) => { e.value = 'secret-1'; }));
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => window.sent), 1);
    } finally { await close(); }
  });

  test('a row of filters runs from edge to edge and starts in line with the page', async () => {
    for (const width of [320, 393]) {
      const { page, close } = await visit('/sessions', { width });
      try {
        const m = await page.locator('#s-chips').evaluate((e) => {
          e.scrollLeft = 0;
          const r = e.getBoundingClientRect();
          return { left: r.left, right: r.right, first: e.firstElementChild.getBoundingClientRect().left, h1: document.querySelector('#view h1').getBoundingClientRect().left, wide: document.documentElement.scrollWidth, w: innerWidth };
        });
        assert.deepEqual([m.left, m.right, m.wide], [0, m.w, m.w], JSON.stringify(m));
        assert.ok(Math.abs(m.first - m.h1) <= 1, JSON.stringify(m));
      } finally { await close(); }
    }
  });

  test('the website is left alone', async () => {
    const { page, close } = await visit('/sessions', { app: false });
    try {
      const q = page.locator('#view .search input').first();
      await q.tap();
      await page.keyboard.press('Enter');
      assert.equal(await q.evaluate((e) => e === document.activeElement), true);
      assert.ok(await page.locator('#s-chips').evaluate((e) => e.getBoundingClientRect().left) > 0);
    } finally { await close(); }
  });
});
