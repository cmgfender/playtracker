// Vestigo web UI at phone width (375 and 390 points, also with larger text as Dynamic Type gives it):
// a game's sessions keep their day and time whole (badges wrap under it), "Your eras, side by side"
// is one block an era instead of a six-column table squeezing names to a letter a line, and no page
// spills sideways.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-width.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, seed, openPage, waitView, skipReason, HOUR } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const NOW = Date.now();
const WIDTHS = [{ width: 375, height: 812 }, { width: 390, height: 844 }];

let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  await seed(S.ok, NOW);
  const g = await S.ok('/games', { method: 'POST', body: { title: 'Halo: The Master Chief Collection', status: 'playing' } });
  // exact sittings with the console they were played on: the badges that crowded out the time
  for (let k = 0; k < 4; k++) {
    const end = NOW - k * 26 * HOUR - HOUR;
    await S.ok('/sessions', { method: 'POST', body: { game_id: g.id, minutes: 95, started_at: end - 95 * 60_000, ended_at: end, device: 'scarlett' } });
  }
  S.gameId = g.id;
  const y = new Date(NOW).getFullYear();
  await S.ok('/legends/eras', { method: 'POST', body: { name: 'High School', from: String(y - 1), to: String(y - 1) } });
  await S.ok('/legends/eras', { method: 'POST', body: { name: 'The Xbox years', from: String(y) } });
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

async function visit(path, viewport, big) {
  const h = await openPage(browser, S.origin, { viewport });
  if (big) await h.page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '20px'; }));
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
/** Words of `sel`'s text drawn over more than one line (a name broken letter by letter). */
const brokenWords = (page, sel) => page.evaluate((s) => {
  const out = [];
  for (const el of document.querySelectorAll(s)) {
    for (const n of el.childNodes) {
      if (n.nodeType !== 3) continue;
      const re = /[^\s–-]{2,}/g; let m;
      while ((m = re.exec(n.textContent))) {
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        if (new Set([...r.getClientRects()].filter((x) => x.width).map((x) => Math.round(x.top))).size > 1) out.push(m[0]);
      }
    }
  }
  return out;
}, sel);

describe('Vestigo web UI at phone width', UI, () => {
  for (const vp of WIDTHS) {
    for (const big of [false, true]) {
      const name = `${vp.width}${big ? ', larger text' : ''}`;
      test(`${name}: a game's sessions show their whole day and time`, async () => {
        const h = await visit(`/game/${S.gameId}`, vp, big);
        try {
          const rows = await h.page.locator('#g-sessions .sess .when-c').evaluateAll((els) => els.map((e) => ({ text: e.textContent, shown: e.getBoundingClientRect().width > 0, cut: e.scrollWidth > e.clientWidth + 1, right: e.getBoundingClientRect().right, box: e.closest('.sub').getBoundingClientRect().right })));
          assert.ok(rows.length >= 4, 'the sittings are listed');
          for (const r of rows) {
            assert.ok(r.shown, `${r.text} is shown`);
            assert.ok(!r.cut && r.right <= r.box + 1, `${r.text} is not cut off`);
          }
          assert.deepEqual(await brokenWords(h.page, '#g-sessions .sess .when-c'), []);
        } finally { await h.close(); }
      });

      test(`${name}: on the Sessions page an exact console sitting shows its badges whole, on one line at 390`, async () => {
        const h = await visit('/sessions', vp, big);
        try {
          await h.page.locator('#s-list .sess').first().waitFor();
          // the busiest row a real library has: exact, on an Xbox Series X|S, a long time (the device was cut off before)
          const r = await h.page.evaluate(async () => {
            const { sessionItem } = await import('/pages/shared.js');
            const start = new Date(2026, 11, 7, 22, 4).getTime();
            document.querySelector('#s-list .day-h').insertAdjacentHTML('afterend', sessionItem({ id: 999999, game_id: 1, title: 'Grand Theft Auto VI', platform: 'xbox', minutes: 87, started_at: start, ended_at: start + 87 * 60_000, source: 'sync', kind: 'play', confidence: 'exact', precise: 1, device: 'Scarlett' }));
            const row = document.querySelector('[data-sid="999999"]'), sub = row.querySelector('.sub').getBoundingClientRect();
            return { when: row.querySelector(".when-c").getBoundingClientRect().width, amt: row.querySelector(".amt").getBoundingClientRect().width, h: row.getBoundingClientRect().height, badges: [...row.querySelectorAll('.sub .badge')].map((e) => ({ t: e.textContent, cut: e.scrollWidth > e.clientWidth + 1, right: e.getBoundingClientRect().right, w: e.getBoundingClientRect().width })), right: sub.right };
          });
          if (!big && vp.width >= 390) assert.ok(r.h <= 64.5, `the row is ${r.h}px`);
          assert.equal(r.badges.length, 2, 'exact and the console');
          for (const b of r.badges) assert.ok(b.w > 4 && b.right <= r.right + 1 && !b.cut, `${b.t} is in the row: ${JSON.stringify(r)}`);
        } finally { await h.close(); }
      });

      test(`${name}: on the Sessions page every mark beside a time is whole`, async () => {
        const h = await visit('/sessions', vp, big);
        try {
          await h.page.locator('#s-list .sess').first().waitFor();
          const rows = await h.page.evaluate(async () => {
            const { sessionItem } = await import('/pages/shared.js');
            const at = (h, m) => new Date(2026, 11, 7, h, m).getTime();
            const of = (id, start, minutes, more) => ({ id, game_id: 1, title: 'Chess with Dad', platform: 'manual', minutes, started_at: start, ended_at: start + minutes * 60_000, kind: 'play', precise: true, ...more });
            const list = [of(999991, at(15, 0), 149, { source: 'manual' }), of(999992, at(22, 38), 150, { source: 'manual' }), of(999993, at(22, 38), 150, { source: 'import' }), of(999994, at(22, 38), 150, { source: 'sync', device: 'Steam Deck' })];
            document.querySelector('#s-list .day-h').insertAdjacentHTML('afterend', list.map((s) => sessionItem(s)).join(''));
            return list.flatMap(({ id }) => {
              const sub = document.querySelector(`[data-sid="${id}"] .sub`); const box = sub.getBoundingClientRect();
              return [...sub.querySelectorAll('.badge')].map((e) => { const r = e.getBoundingClientRect(); return { t: e.textContent, w: r.width, cut: e.scrollWidth > e.clientWidth + 1 || r.right > box.right + 1 || r.bottom > box.bottom + 1 }; });
            });
          });
          assert.ok(rows.length >= 4, JSON.stringify(rows));
          for (const b of rows) assert.ok(b.w > 4 && !b.cut, JSON.stringify(b));
        } finally { await h.close(); }
      });

      test(`${name}: "Your eras, side by side" keeps every era's name on its line`, async () => {
        const h = await visit('/legend/era/1', vp, big);
        try {
          assert.equal(await h.page.locator('#lg-compare .lg-cmp-wrap').isVisible(), false, 'the table is for wider screens');
          assert.equal(await h.page.locator('#lg-compare .lg-ce').count(), 3, 'two eras and the whole record');
          assert.deepEqual(await brokenWords(h.page, '#lg-compare .lg-ce-name, #lg-compare .lg-ce-h .tiny'), []);
        } finally { await h.close(); }
      });

      test(`${name}: no page spills sideways`, async () => {
        for (const path of ['/', '/library', `/game/${S.gameId}`, '/sessions', '/stats', '/insights', '/milestones', '/legends', '/legend/era/1', '/you', '/accounts', '/settings', '/librarian', '/librarian/review', '/librarian/remember', '/duplicates', '/history', '/fixes', '/more']) {
          const h = await visit(path, vp, big);
          try {
            const over = await h.page.evaluate(() => document.scrollingElement.scrollWidth - innerWidth);
            assert.ok(over <= 0, `${path} is ${over}px wider than the screen`);
          } finally { await h.close(); }
        }
      });
    }
  }

  test('on a wide screen the eras are still a table', async () => {
    const h = await visit('/legend/era/1', { width: 1280, height: 900 }, false);
    try {
      assert.equal(await h.page.locator('#lg-compare table.lg-cmp').isVisible(), true);
      assert.equal(await h.page.locator('#lg-compare .lg-cmp-list').isVisible(), false);
    } finally { await h.close(); }
  });
});
