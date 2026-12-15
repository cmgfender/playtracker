// Desktop web UI scan 2 (D1-D18): the fixes that a page shows, end to end, and the achievement
// overview rules behind two of them.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-desktop-scan2.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openDb } from '../../src/db.js';
import { achievementOverview } from '../../src/services/achoverview.js';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason, HOUR, MIN } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');

describe('achievement overview (D7, D8)', () => {
  let dir; let db;
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-scan2-'));
    execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/demo.js', path.join(dir, 'demo.db')], { cwd: ROOT, stdio: 'ignore' });
    db = openDb(path.join(dir, 'demo.db'));
  });
  after(() => { db?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  test('the rarest list takes at most two from one game, rarest first', () => {
    const o = achievementOverview(db, { limit: 12 });
    assert.ok(o.rarest.length > 2, 'the demo has rare unlocks');
    const per = new Map();
    for (const x of o.rarest) per.set(x.game_id, (per.get(x.game_id) || 0) + 1);
    assert.ok([...per.values()].every((n) => n <= 2), JSON.stringify([...per]));
    for (let i = 1; i < o.rarest.length; i++) assert.ok(o.rarest[i - 1].rarity <= o.rarest[i].rarity, 'rarest first');
  });

  test('games with an unlock are counted apart from games with a list', () => {
    const { totals } = achievementOverview(db);
    assert.ok(totals.games_unlocked > 0 && totals.games_unlocked <= totals.games, JSON.stringify(totals));
    const withUnlock = db.prepare(`SELECT COUNT(DISTINCT e.game_id) n FROM achievements a JOIN entries e ON e.id = a.entry_id
      WHERE a.unlocked = 1 AND e.excluded = 0`).get().n;
    assert.equal(totals.games_unlocked, withUnlock);
  });
});

describe('Vestigo web UI: desktop scan 2 fixes', UI, () => {
  let browser; let guard; let S; let long; let crumb;
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    long = (await S.ok('/games', { method: 'POST', body: { title: 'Long Haul', status: 'playing' } })).id;
    crumb = (await S.ok('/games', { method: 'POST', body: { title: 'Quick Launch' } })).id;
    // Sessions groups by local start day before folding consecutive reports.
    // Keep this same-day fixture intact even when CI runs at 00:20–00:49.
    const evening = new Date();
    evening.setDate(evening.getDate() - 1);
    const now = evening.setHours(18, 0, 0, 0);
    // one sitting seen in two parts, back to back
    await S.ok('/sessions', { method: 'POST', body: { game_id: long, minutes: 30, started_at: now - 50 * MIN, ended_at: now - 20 * MIN } });
    await S.ok('/sessions', { method: 'POST', body: { game_id: long, minutes: 12, started_at: now - 20 * MIN, ended_at: now - 8 * MIN } });
    await S.ok('/sessions', { method: 'POST', body: { game_id: long, minutes: 60, ended_at: now - 30 * HOUR } });
    await S.ok('/sessions', { method: 'POST', body: { game_id: crumb, minutes: 2, ended_at: now - 50 * HOUR } });
    // as a platform reported them (a typed session never folds: it is yours as you entered it)
    S.db.prepare("UPDATE sessions SET source = 'sync' WHERE minutes IN (30, 12)").run();
  });
  after(async () => {
    await browser?.close();
    assert.deepEqual(guard?.external || [], [], 'no server-side request left 127.0.0.1');
    guard?.restore();
    S?.close();
  });

  async function visit(p, viewport = { width: 1280, height: 900 }) {
    const h = await openPage(browser, S.origin, { viewport });
    await h.page.goto(`${S.origin}${p}`);
    await waitView(h.page);
    await h.settle();
    return h;
  }

  test('D18: a sitting seen in two back-to-back parts is one row, "2 parts", that opens to both', async () => {
    const h = await visit('/sessions');
    try {
      const row = h.page.locator('#view .sess-group', { hasText: 'Long Haul' });
      assert.equal(await row.count(), 1);
      assert.equal((await row.locator('.badge.launches').innerText()).trim(), '2 parts');
      assert.equal((await row.locator('.amt').innerText()).trim(), '42m');
      await row.locator('[data-launches]').click();
      assert.equal(await h.page.locator('#view .launch-parts:not([hidden]) .sess').count(), 2);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
  });

  test('D15: Jump back in leaves out a 2-minute launch while a game had real play', async () => {
    const h = await visit('/');
    try {
      const card = h.page.locator('#view .card', { has: h.page.locator('h2', { hasText: 'Jump back in' }) });
      if (await card.count()) {
        const text = await card.innerText();
        assert.match(text, /Long Haul/);
        assert.doesNotMatch(text, /Quick Launch/);
      }
      // D1: a quick fix drawn as a button has no browser-grey fill
      const bg = await h.page.evaluate(() => {
        const b = document.createElement('button'); b.className = 'attn-card'; b.textContent = 'x';
        document.querySelector('#view').append(b);
        const c = getComputedStyle(b).backgroundColor; b.remove(); return c;
      });
      assert.equal(bg, 'rgba(0, 0, 0, 0)');
    } finally { await h.close(); }
  });

  test('D3: the Played card\'s line never runs over its sparkline', async () => {
    const h = await visit('/stats');
    try {
      const hit = await h.page.evaluate(() => {
        const k = document.querySelector('.kpi.feature');
        const s = k?.querySelector('svg.spark'); const sub = k?.querySelector('.sub');
        if (!s || !sub) return 'missing';
        const a = s.getBoundingClientRect(); const b = sub.getBoundingClientRect();
        return !(a.bottom <= b.top || b.bottom <= a.top || a.right <= b.left || b.right <= a.left);
      });
      assert.equal(hit, false);
    } finally { await h.close(); }
  });

  for (const height of [900, 800]) {
    test(`D16: the sidebar fits a ${height}px window, no scrollbar`, async () => {
      const h = await visit('/', { width: 1280, height });
      try {
        const [sh, ch] = await h.page.evaluate(() => { const s = document.querySelector('aside.side'); return [s.scrollHeight, s.clientHeight]; });
        assert.ok(sh <= ch + 1, `${sh} > ${ch}`);
      } finally { await h.close(); }
    });
  }
});
