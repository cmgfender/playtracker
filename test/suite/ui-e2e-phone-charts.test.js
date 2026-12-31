// The iPhone app's game page and charts: the page starts with the game's art behind the bar, a finger
// reads a chart as in Health, and the icons are the ones iOS hands over.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-charts.test.js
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

const DOT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
async function inApp(path, { app = true, symbols = null } = {}) {
  const h = await openPage(browser, S.origin, { viewport: PHONE, isMobile: true, hasTouch: true });
  if (app) {
    await h.page.addInitScript(({ symbols }) => {
      window.felt = [];
      window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.3', openSettings() {}, share() {}, nav() {}, haptic(k) { window.felt.push(k); },
        bars(f) { f({ fit: { top: 113, bottom: 49, cover: 59 } }); }, barState() {},
        ...(symbols ? { async symbols(names) { window.asked = names; return symbols; } } : {}) });
    }, { symbols });
  }
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
/** A finger on a chart, by its share of the chart's width; `hold` ms before it moves. */
async function finger(page, sel, { from = 0.3, dx = 100, dy = 0, hold = 0, during = null } = {}) {
  const el = page.locator(sel).first();
  await el.evaluate((e) => scrollTo(0, e.getBoundingClientRect().top + scrollY - 330));
  await page.waitForTimeout(150);
  const r = await el.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const x = r.x + r.width * from; const y = r.y + r.height * 0.55;
  await page.evaluate(() => { window.felt = []; });
  await send('touchStart', x, y);
  if (hold) await page.waitForTimeout(hold);
  else if (dx) await send('touchMove', x + Math.sign(dx) * 12, y); // (at once: a slow machine's pause is not a hold)
  for (let i = 1; i <= 10; i++) { await send('touchMove', x + dx * i / 10, y + dy * i / 10); await page.waitForTimeout(16); }
  if (during) await during();
  await send('touchEnd');
  await page.waitForTimeout(100);
}
/** Words a person can see that a callout stands on. */
const under = (page) => page.evaluate(() => {
  const t = document.querySelector('.tip.on'); if (!t) return ['no callout'];
  const a = t.getBoundingClientRect(); const hit = [];
  const walk = document.createTreeWalker(document.querySelector('#view'), NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const n = walk.currentNode; const e = n.parentElement;
    if (!n.data.trim() || e.closest('.tip, .vh, .chart-read') || !e.checkVisibility()) continue;
    const g = document.createRange(); g.selectNodeContents(n); const b = g.getBoundingClientRect();
    if (b.width && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3) hit.push(n.data.trim());
  }
  return hit;
});
const tip = (page, sel) => page.locator(`${sel} .tip.on`).first().evaluate((t) => ({ name: t.querySelector('small')?.textContent, value: t.querySelector('b')?.textContent })).catch(() => null);
const shown = (page, sel) => page.locator(`${sel} .tip.on`).count();

describe('a chart under a finger, in the iPhone app', UI, () => {
  test('it follows the finger along the chart, with a line and a haptic at each mark', async () => {
    const h = await inApp(`/game/${gameId}`);
    try {
      const sel = '#g-curve .chart';
      const read = () => h.page.locator(sel).evaluate((c) => {
        const r = c.getBoundingClientRect(); const t = c.querySelector('.tip.on').getBoundingClientRect(); const l = c.querySelector('.rule.on').getBoundingClientRect();
        const dot = getComputedStyle(c.querySelector('.rule'), '::after');
        return { over: t.bottom <= r.top + 1, inside: t.left >= r.left - 1 && t.right <= r.right + 1, line: l.left > r.left && l.right < r.right,
          centred: Math.abs(parseFloat(dot.marginLeft) + parseFloat(dot.width) / 2) < 0.1, heading: document.querySelector('#g-curve').previousElementSibling.classList.contains('chart-read') };
      });
      let first; let later; let at; let hidden;
      await finger(h.page, sel, { dx: 60, during: async () => { first = await tip(h.page, sel); } });
      const felt = await h.page.evaluate(() => window.felt);
      assert.ok(felt.length >= 2 && felt.every((k) => k === 'selection'), `felt ${felt}`);
      await finger(h.page, sel, { dx: 150, during: async () => { later = await tip(h.page, sel); at = await read(); hidden = await under(h.page); } });
      assert.ok(first.name && later.name && first.name !== later.name, `${first.name}, then ${later.name}`);
      assert.deepEqual(at, { over: true, inside: true, line: true, centred: true, heading: true });
      assert.deepEqual(hidden, [], 'it stands on no words');
      assert.equal(await shown(h.page, sel), 0, 'it goes with the finger');
      assert.equal(await h.page.locator('.chart-read').count(), 0, 'and the heading is back');
      // tapped, it stays until a tap elsewhere
      const box = await h.page.locator(sel).boundingBox();
      await h.page.locator(sel).tap({ position: { x: box.width / 2, y: box.height / 2 } });
      assert.equal(await shown(h.page, sel), 1);
      await h.page.locator('#g-activity h2').first().tap();
      assert.equal(await shown(h.page, sel), 0);
      const years = await h.page.locator(`${sel} .axis text`).evaluateAll((all) => all.map((t) => t.textContent).filter((t) => /^20\d\d$/.test(t)));
      assert.equal(new Set(years).size, years.length, `each year once: ${years}`);
    } finally { await h.close(); }
  });

  test('up and down over a chart scrolls the page and shows nothing', async () => {
    const h = await inApp(`/game/${gameId}`);
    try {
      const sel = '#g-curve .chart';
      await finger(h.page, sel, { dx: 0, dy: -120 });
      assert.ok(await h.page.evaluate((s) => document.querySelector(s).getBoundingClientRect().top, sel) < 300, 'scrolled');
      assert.equal(await shown(h.page, sel), 0);
      assert.deepEqual(await h.page.evaluate(() => window.felt), []);
    } finally { await h.close(); }
  });

  test('the year scrolls sideways, and reads its days once held', async () => {
    const h = await inApp(`/game/${gameId}`);
    try {
      const sel = '.chart.heat';
      await h.page.locator('#g-activity').evaluate((e) => e.scrollIntoView()); // (drawn once it is near)
      await h.page.waitForSelector(sel);
      // (once it has stopped gliding)
      const left = () => h.page.locator(sel).first().evaluate(async (e) => {
        for (let was = -1, still = 0; still < 5;) { still = e.scrollLeft === was ? still + 1 : 0; was = e.scrollLeft; await new Promise((f) => setTimeout(f, 40)); }
        return e.scrollLeft;
      });
      const before = await left();
      await finger(h.page, sel, { dx: 80 });
      const scrolled = await left();
      assert.ok(scrolled < before, 'dragged at once, it scrolls');
      assert.equal(await shown(h.page, '.tip-host >'), 0);
      let said;
      await finger(h.page, sel, { dx: 80, hold: 400, during: async () => { said = await tip(h.page, '.tip-host >'); said.under = await under(h.page); } });
      assert.equal(await left(), scrolled, 'held, it stays');
      assert.ok(said.name);
      assert.deepEqual(said.under, []);
      assert.ok((await h.page.evaluate(() => window.felt)).length >= 2);
    } finally { await h.close(); }
  });

  test('a first tap on a bar only reads it, the next opens it', async () => {
    const h = await inApp('/stats');
    try {
      const sel = '.chart.bar:has([data-href])';
      const url = h.page.url();
      const spot = await h.page.locator(sel).first().boundingBox();
      await h.page.locator(sel).first().tap({ position: { x: spot.width * 0.5, y: spot.height * 0.5 } });
      assert.equal(h.page.url(), url);
      assert.equal(await shown(h.page, sel), 1);
      await h.page.locator(sel).first().tap({ position: { x: spot.width * 0.5, y: spot.height * 0.5 } });
      await waitUntil(() => h.page.url() !== url, { message: 'opened' });
    } finally { await h.close(); }
  });

  test('a tooltip\'s words become a heading, a figure and the rest', async () => {
    const h = await inApp('/stats');
    try {
      const said = await h.page.evaluate(async () => {
        const { callout } = await import('/charts.js');
        return [callout('Dec 2: 3h (1h tracked, 2h estimated) · 2 sessions', 'bar'), callout('Aug: 6h 25m (6h 25m before tracking)', 'bar'), callout('Halo: Reach · Dec 2026: 3h', 'lanes'), callout('Jan 1: no play', 'heat'), callout('<b>x</b>', 'bar')];
      });
      assert.deepEqual(said, [
        '<small>Dec 2</small><b>3h</b><span>1h tracked, 2h estimated · 2 sessions</span>',
        '<small>Aug</small><b>6h 25m</b><span>before tracking</span>',
        '<small>Halo: Reach · Dec 2026</small><b>3h</b>',
        '<small>Jan 1</small><b>No play</b>',
        '<b>&lt;b&gt;x&lt;/b&gt;</b>',
      ]);
    } finally { await h.close(); }
  });
});

describe('the game page in the iPhone app', UI, () => {
  test('its art starts at the top of the screen, edge to edge, and the page is no wider for it', async () => {
    const h = await inApp(`/game/${gameId}`);
    try {
      const art = await h.page.locator('.hero .bgclip').evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, left: r.left, right: r.right, wide: document.documentElement.scrollWidth, screen: innerWidth, layer: getComputedStyle(e).transform }; });
      assert.notEqual(art.layer, 'none', 'iOS draws it above the page only as a layer of its own');
      assert.ok(art.top < -300, 'there is more of it above, for a pull');
      assert.equal(art.left, 0); assert.equal(art.right, art.screen); assert.equal(art.wide, art.screen);
    } finally { await h.close(); }
  });

  test('icons are iOS\'s where the app has them, and the page\'s where it doesn\'t', async () => {
    const h = await inApp(`/game/${gameId}`, { symbols: { heart: DOT, 'heart.fill': 'javascript:alert(1)' } });
    try {
      await h.page.waitForSelector('#sf-symbols', { state: 'attached' });
      const look = await h.page.evaluate(() => {
        const own = (n) => { const e = document.querySelector(`#view svg[data-ic="${n}"]`); return [getComputedStyle(e).maskImage !== 'none', getComputedStyle(e.firstElementChild).display]; };
        return { heart: own('heart'), edit: own('edit'), css: document.getElementById('sf-symbols').textContent.includes('javascript'), asked: window.asked.includes('heart') };
      });
      assert.deepEqual(look, { heart: [true, 'none'], edit: [false, 'inline'], css: false, asked: true });
    } finally { await h.close(); }
    const web = await inApp(`/game/${gameId}`, { app: false });
    try {
      assert.equal(await web.page.locator('#sf-symbols').count(), 0);
      assert.equal(await web.page.locator('.hero').evaluate((e) => getComputedStyle(e).borderTopLeftRadius), '22px', 'the website keeps its card');
    } finally { await web.close(); }
  });
});
