// Phone width: small links answer over a finger's height, a past sync takes two lines, and nothing is cut,
// split or left alone on a line as the text grows (iOS's larger text sizes).
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-touch.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser; let guard; let S; let gameId; let wideId;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
  const id = (t) => S.app.db.prepare('SELECT id FROM games WHERE title = ?').get(t).id;
  gameId = id('Hollow Knight');
  wideId = id('Hades');
  const acc = S.app.db.prepare('SELECT id FROM accounts LIMIT 1').get().id;
  const add = S.app.db.prepare(`INSERT INTO syncs (account_id, trigger, started_at, finished_at, status, error, games_seen, sessions_created, minutes_added, baseline_minutes)
    VALUES (?, 'manual', ?, ?, ?, ?, 13, ?, ?, ?)`);
  const t = Date.now();
  add.run(acc, t - 1000, t, 'error', 'Steam did not answer. The next check tries again.', 0, 0, 0);
  add.run(acc, t - 2000, t, 'ok', null, 1, 60, 600);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

async function visit(path, { root = 0, width = 375 } = {}) {
  const h = await openPage(browser, S.origin, { viewport: { width, height: 667 }, hasTouch: true, isMobile: true });
  if (root) {
    await h.page.addInitScript((px) => new MutationObserver((_, o) => {
      if (!document.documentElement) return;
      o.disconnect();
      document.documentElement.style.setProperty('font-size', `${px}px`, 'important');
    }).observe(document, { childList: true }), root);
  }
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
/** How many pixels above and below its middle still press it. */
const reach = (page, sel) => page.locator(sel).first().evaluate((e) => {
  e.scrollIntoView({ block: 'center' });
  const r = e.getClientRects()[0];
  const x = r.left + Math.min(r.width / 2, 40); const y = r.top + r.height / 2;
  const hit = (dy) => { const at = document.elementFromPoint(x, y + dy); return !!at && (at === e || e.contains(at)); };
  let n = 0;
  for (const s of [-1, 1]) for (let d = 1; d <= 30 && hit(s * d); d++) n++;
  return n;
});

describe('phone: touch areas and larger text', UI, () => {
  for (const [what, path, sel] of [
    ['a game in the sessions list', '/sessions', '.sess a.ttl'],
    ['a game to date', '/librarian/dates', 'a.ttl'],
    ['Back to the checks', '/librarian/checkup/check/statuses', '.tidy-back'],
    ['what the statuses mean', () => `/game/${gameId}`, '#view [data-status-guide].linkbtn'],
    ['a play\'s name', () => `/game/${gameId}`, '.play-open'],
    ['how fixes are kept', '/librarian/fixes', 'summary:not([class])'],
  ]) {
    test(`${what} is at least 40 px to press`, async () => {
      const { page, close } = await visit(typeof path === 'function' ? path() : path);
      try { assert.ok(await reach(page, sel) >= 40, `${await reach(page, sel)} px`); } finally { await close(); }
    });
  }

  test('Sync history: two lines a sync, more only when it went wrong or brought old hours', async () => {
    const { page, close } = await visit('/accounts');
    try {
      const rows = await page.locator('.sh-tbl tbody tr:visible').evaluateAll((trs) => trs.map((tr) => ({ h: tr.getBoundingClientRect().height, t: tr.innerText.replace(/\s+/g, ' ') })));
      assert.ok(rows.some((r) => /Steam did not answer/.test(r.t)), 'what went wrong is said');
      assert.ok(rows.some((r) => /1 session\b.*10h from before tracking/.test(r.t)), 'old hours that came in are said');
      assert.ok(rows.length > 4);
      for (const r of rows.filter((x) => !/did not answer|before tracking/.test(x.t))) {
        assert.ok(r.h <= 70, `${r.h} px: ${r.t}`);
        assert.doesNotMatch(r.t, /\bok\b|—/);
        assert.match(r.t, /\d sessions?\b/);
      }
    } finally { await close(); }
  });

  test('Activity: a platform\'s name and share never overlap, at any text size', async () => {
    for (const root of [0, 21, 23, 28]) {
      const { page, close } = await visit('/stats', { root });
      try {
        const bad = await page.locator('.st-plat').evaluateAll((bs) => bs.filter((b) => {
          const boxes = [...b.children].map((c) => { const r = document.createRange(); r.selectNodeContents(c); return r.getBoundingClientRect(); }).filter((r) => r.width);
          return boxes.some((a, i) => boxes.slice(i + 1).some((c) => a.right > c.left + 1 && c.right > a.left + 1));
        }).map((b) => b.innerText));
        assert.deepEqual(bad, [], `text at ${root || 16} px`);
      } finally { await close(); }
    }
  });

  test('the largest text: no control is left alone on a line, and no word of a sitting is split', async () => {
    const { page, close } = await visit(`/game/${wideId}`, { root: 28 });
    try {
      const tops = await page.locator('#g-fav, #g-note-go, #g-more').evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().top)));
      assert.equal(new Set(tops).size, 1, 'favorite, note and more share a line');
      const words = await page.locator('#g-sessions .sess > .grow').evaluateAll((els) => {
        const out = [];
        for (const el of els) {
          const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let n = w.nextNode(); n; n = w.nextNode()) {
            for (const m of n.textContent.matchAll(/[A-Za-z]{3,}/g)) {
              const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
              if (new Set([...r.getClientRects()].filter((x) => x.width).map((x) => Math.round(x.top))).size > 1) out.push(m[0]);
            }
          }
        }
        return out;
      });
      assert.deepEqual(words, []);
    } finally { await close(); }
  });
});
