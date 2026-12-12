// Desktop web UI scan 3 (Dec 12, D1-D18): the facts behind two of the fixes, and the fixes a page
// shows, end to end on the demo library.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-desktop-scan3.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { gameStory } from '../../src/services/gamestory.js';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const DAY = 86_400_000;

describe('desktop scan 3: one last-played date, one night (D1, D2)', () => {
  let S;
  before(async () => { S = await startApp(); seedDemo(S.db); });
  after(() => S?.close());

  test('the story\'s "where it is now" takes the platform\'s last played when it is newer than the last session', () => {
    const g = S.db.prepare("SELECT id FROM games WHERE title = 'Baldur''s Gate 3'").get();
    const lastSession = S.db.prepare(`SELECT MAX(COALESCE(s.ended_at, s.started_at, s.window_end)) t FROM sessions s JOIN entries e ON e.id = s.entry_id
      WHERE e.game_id = ? AND s.kind = 'play'`).get(g.id).t;
    // the platform saw a launch a day after the last session (as Steam's last played can)
    const opened = Math.min(Date.now() - 60_000, lastSession + DAY);
    S.db.prepare('UPDATE entries SET last_played_at = ? WHERE game_id = ?').run(opened, g.id);
    const now = gameStory(S.db, g.id).chapters.find((c) => c.id === 'now');
    const day = now.parts.flat(3).find((p) => p && typeof p === 'object' && p.d)?.d;
    const d = new Date(opened);
    const want = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    assert.equal(day, want, JSON.stringify(now.parts));
  });

  test('Findings\' "after midnight" and the Highlights\' night are the same 12a-6a share', async () => {
    const f = (await S.ok('/stats/findings?range=12m')).findings.find((x) => x.id === 'late');
    assert.ok(f, 'the demo plays late');
    const words = f.parts.map((p) => (typeof p === 'string' ? p : p.b || '')).join('');
    assert.match(words, /between midnight and 6 a\.m\./);
    const late = Number(/(\d+)%/.exec(words)[1]);
    // the same rows, hour < 6, over the same range: the share the Highlights' night is worked out from
    const r = (await S.ok('/stats/findings?range=12m')).range;
    const h = S.db.prepare(`SELECT SUM(CASE WHEN hour < 6 THEN minutes ELSE 0 END) n, SUM(minutes) t FROM play_hours
      WHERE excluded = 0 AND estimated = 0 AND day >= ? AND day <= ?`).get(r.from, r.to);
    assert.equal(late, Math.round((h.n / h.t) * 100));
  });
});

describe('Vestigo web UI: desktop scan 3 fixes', UI, () => {
  let browser; let guard; let S;
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    seedDemo(S.db);
  });
  after(async () => { await browser?.close(); S?.close(); guard?.restore?.(); });

  const visit = async (path, width = 1280, height = 800) => {
    const h = await openPage(browser, S.origin, { viewport: { width, height }, colorScheme: 'dark' });
    await h.page.goto(`${S.origin}${path}`);
    await waitView(h.page);
    await h.settle?.();
    return h;
  };

  test('D3: the game page\'s year heatmap fits its column at 1280 and 1440, January and the weekdays shown', async () => {
    const id = S.db.prepare("SELECT id FROM games WHERE title = 'Baldur''s Gate 3'").get().id;
    for (const w of [1280, 1440]) {
      const h = await visit(`/game/${id}`, w, 900);
      try {
        // (drawn once its card comes into view)
        await h.page.locator('#g-activity').scrollIntoViewIfNeeded();
        await h.page.waitForFunction(() => document.querySelector('#g-heat .chart.heat svg'));
        const heat = h.page.locator('#g-heat .chart.heat');
        const o = await heat.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, left: el.scrollLeft, text: el.querySelector('svg').textContent }));
        assert.ok(o.sw <= o.cw + 1, `${w}px: ${o.sw} in ${o.cw}`);
        assert.equal(o.left, 0);
        assert.match(o.text, /Jan/);
        assert.match(o.text, /Tue|Mon/);
      } finally { await h.close(); }
    }
  });

  test('D4: with every account paused, Accounts says so instead of a schedule', async () => {
    const h = await visit('/accounts');
    try {
      const p = await h.page.locator('.page-h p').first().textContent();
      assert.match(p, /All 3 accounts are paused/);
      assert.doesNotMatch(p, /Checks every account/);
      assert.equal(await h.page.locator('.acct', { hasText: 'not checked while paused' }).count(), 3);
    } finally { await h.close(); }
  });

  test('D6: at 1920 wide the page sits in the middle of the room beside the sidebar', async () => {
    const h = await visit('/library', 1920, 1080);
    try {
      const r = await h.page.evaluate(() => { const m = document.querySelector('.main').getBoundingClientRect(); const s = document.querySelector('.side').getBoundingClientRect(); return { left: m.left - s.right, right: innerWidth - m.right }; });
      assert.ok(Math.abs(r.left - r.right) <= 2, JSON.stringify(r));
    } finally { await h.close(); }
  });

  test('D7: a sideways row fades at the edge its arrow scrolls to', async () => {
    const h = await visit('/', 1280, 900);
    try {
      const wrap = h.page.locator('.hs-wrap.hs-over').first();
      await wrap.waitFor();
      assert.ok(await wrap.evaluate((w) => w.classList.contains('hs-more-r') && !w.classList.contains('hs-more-l')));
      const mask = await wrap.evaluate((w) => getComputedStyle(w.querySelector('.carousel, .shelf-row, .tc-shelf, .fr-eras')).maskImage || getComputedStyle(w.querySelector('.carousel, .shelf-row, .tc-shelf, .fr-eras')).webkitMaskImage);
      assert.match(mask, /linear-gradient/);
    } finally { await h.close(); }
  });

  test('D8: Today\'s two columns of half-width cards end level', async () => {
    const h = await visit('/', 1440, 900);
    try {
      const ends = await h.page.$$eval('.dash-cols', (gs) => gs.map((g) => [...g.children].map((st) => Math.round(st.lastElementChild.getBoundingClientRect().bottom))));
      assert.ok(ends.length, 'Today has half-width cards');
      for (const [a, b] of ends) assert.ok(Math.abs(a - b) <= 1, JSON.stringify(ends));
    } finally { await h.close(); }
  });

  test('D9: the backlog shelf shows the same monogram cover as the grid', async () => {
    const h = await visit('/library', 1440, 900);
    try {
      await h.page.locator('.shelf-tile').first().waitFor();
      const shown = await h.page.$eval('.shelf-tile .cover .ph', (ph) => ({ full: getComputedStyle(ph.querySelector('.full')).display, ini: getComputedStyle(ph.querySelector('.ini')).display }));
      assert.deepEqual(shown, { full: 'none', ini: 'block' });
    } finally { await h.close(); }
  });

  test('D10: an empty month field is marked empty, and not once it has a month', async () => {
    const id = S.db.prepare("SELECT id FROM games WHERE title = 'Baldur''s Gate 3'").get().id;
    const h = await visit(`/game/${id}`, 1440, 900);
    try {
      await h.page.getByRole('button', { name: /Add a time you played it/ }).click();
      const from = h.page.locator('.modal input[type="month"]').first();
      await h.page.locator('.modal summary', { hasText: /field by field/ }).click().catch(() => {});
      await from.waitFor({ state: 'attached' });
      assert.ok(await from.evaluate((i) => i.classList.contains('mo-empty')));
      await from.evaluate((i) => { i.value = '2025-09'; i.dispatchEvent(new Event('change', { bubbles: true })); });
      assert.ok(!(await from.evaluate((i) => i.classList.contains('mo-empty'))));
    } finally { await h.close(); }
  });

  test('D12: Activity\'s streak card says no streak is going, not "play today"', async () => {
    const h = await visit('/stats', 1440, 900);
    try {
      const t = await h.page.locator('.kpis').textContent();
      if (/Longest streak/.test(t)) assert.match(t, /best run · none going now/);
      assert.doesNotMatch(t, /play today to start a new one/);
    } finally { await h.close(); }
  });

  test('D14, D16: segmented toggles reach 24px, API examples wrap in their card', async () => {
    let h = await visit('/stats', 1440, 900);
    try {
      const hs = await h.page.$$eval('#st-wd button', (bs) => bs.map((b) => b.getBoundingClientRect().height));
      assert.ok(hs.length && hs.every((x) => x >= 24), JSON.stringify(hs));
    } finally { await h.close(); }
    h = await visit('/api', 1280, 800);
    try {
      const over = await h.page.$$eval('.api-docs pre.code', (ps) => ps.filter((p) => p.scrollWidth > p.clientWidth + 1).length);
      assert.equal(over, 0);
    } finally { await h.close(); }
  });
});
