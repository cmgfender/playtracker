// Vestigo web UI, end to end: the game page of a game played long ago. An Xbox 360 game whose
// hours are assumed from unlocks in 2013 and a game played in 2011 and again lately: the header
// says how long it has really been quiet (never "not played in four weeks" for 2013), the curve
// shows the months played with a break and a quiet tail instead of years of flat line, and "Add
// a time you played it" suggests the console, months and hours, and says the guess is replaced.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-old-games.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, PHONE, skipReason, DAY } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const T = (s) => new Date(s).getTime();

let browser; let guard;
before(async () => { if (skipReason) return; guard = installFetchGuard(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); guard?.restore(); });

describe('Vestigo web UI, games played long ago', UI, () => {
  let S; const id = {};
  before(async () => {
    S = await startApp();
    const { db } = S;
    const now = Date.now();
    // Diablo-like: an Xbox 360 copy, 7 of 45 unlocked in October 2013, no time; IGDB's typical times
    const acc = Number(db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('xbox', 'Xbox', 0, 0)").run().lastInsertRowid);
    const g = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, ?, ?)').run('Dungeon Crawler III', 'dungeon crawler iii', now, now).lastInsertRowid);
    const e = Number(db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at) VALUES (?, ?, 'xbox', 'dc3', 'Dungeon Crawler III', 0, ?, ?)").run(acc, g, now, T('2013-10-28T22:00')).lastInsertRowid);
    const ach = db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)');
    for (let i = 0; i < 45; i++) ach.run(e, `a${i}`, `A${i}`, i < 7 ? 1 : 0, i < 7 ? T(`2013-10-${10 + i * 2}T21:00`) : null);
    db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, ttb_main, ttb_extra, ttb_complete, fetched_at, release_date) VALUES (?, 77, 'title', 1920, 3613, 5700, 1, 1325376000000)").run(g);
    id.old = g;
    await S.ok('/settings', { method: 'PUT', body: { assumed_hours: true } });
    // played in 2011, then again two months ago
    const back = await S.ok('/games', { method: 'POST', body: { title: 'Puzzle Return', played_on: 'PC', history: { minutes: 1720, first_played_at: '2011-04-01', last_played_at: '2011-05-20' } } });
    await S.ok('/sessions', { method: 'POST', body: { game_id: back.id, minutes: 180, ended_at: now - 60 * DAY } });
    id.back = back.id;
  });
  after(() => { assert.deepEqual(guard.external, [], 'no server-side request left 127.0.0.1'); S?.close(); });

  async function visit(path, opts) {
    const h = await openPage(browser, S.origin, opts);
    await h.page.goto(`${S.origin}${path}`);
    await waitView(h.page);
    await h.settle();
    await h.page.locator('#g-curve .chart svg').waitFor();
    return h;
  }

  test('assumed hours from 2013: the header says "not since", the curve is October 2013 and a quiet tail', async () => {
    for (const viewport of [undefined, PHONE]) {
      const h = await visit(`/game/${id.old}`, viewport ? { viewport } : {});
      const { page } = h;
      try {
        const v = await page.locator('#g-verdict').textContent();
        assert.doesNotMatch(v, /four weeks/, v);
        assert.match(v, /Played in 2013, not since\./, v);
        const svg = page.locator('#g-curve .chart svg');
        assert.match(await svg.getAttribute('aria-label'), /quiet since October 2013/);
        // a month or two of play, not 160 months of slots: one hover target a column
        const tips = await page.locator('#g-curve [data-tip]').evaluateAll((els) => els.map((x) => x.dataset.tip));
        assert.ok(tips.length <= 4, tips.join(' | '));
        assert.match(tips.at(-1), /^Since October 2013: no play for 13 years · .* in all$/);
        assert.equal(await page.locator('#g-curve [data-key="assumed"]').count(), 1);
        assert.equal(await page.locator('#g-curve .legend, .legend').filter({ hasText: 'Tracked' }).count(), 0, 'nothing tracked: no Tracked in the legend');
        assert.deepEqual(h.rec.pageErrors, []);
      } finally { await h.close?.(); await page.close(); }
    }
  });

  test('played in 2011 and lately: one break between them, labelled in years', async () => {
    const h = await visit(`/game/${id.back}`);
    const { page } = h;
    try {
      assert.equal(await page.locator('#g-curve .cut').count(), 1);
      const tips = await page.locator('#g-curve [data-tip]').evaluateAll((els) => els.map((x) => x.dataset.tip));
      assert.ok(tips.some((t) => /^June 2011 to .*: no play for 1\d years/.test(t)), tips.join(' | '));
      assert.match(await page.locator('#g-curve svg .axis').textContent(), /1\d yrs/);
      // By month: the months of 2011, the break, the months lately; nothing from the years between
      await page.locator('#g-curve-mode [data-cm="month"]').click();
      await page.locator('#g-curve .chart.bar svg').waitFor();
      const bars = await page.locator('#g-curve [data-tip]').evaluateAll((els) => els.map((x) => x.dataset.tip));
      assert.ok(bars.some((t) => /2011/.test(t)) && bars.length < 30, bars.join(' | '));
    } finally { await page.close(); }
  });

  test('Add a time you played it: suggests Xbox 360, October 2013 and the hours; says the guess is replaced', async () => {
    const h = await visit(`/game/${id.old}`);
    const { page } = h;
    try {
      await page.locator('[data-fx="addpt"]').click();
      await page.locator('.play-sugs').first().waitFor();
      assert.match(await page.locator('.fx-sheet, [role=dialog]').last().textContent(), /replace the .* assumed from its achievements, unless you say to keep both/);
      await page.locator('[data-sug="on"]').click();
      assert.equal(await page.locator('#play-on').inputValue(), 'Xbox 360');
      await page.locator('[data-sug="months"]').click();
      assert.deepEqual([await page.locator('#play-from').inputValue(), await page.locator('#play-to').inputValue()], ['2013-10', '2013-10']);
      const hours = page.locator('[data-sug="hours"]');
      assert.ok(await hours.count() >= 2, 'the assumed hours and IGDB\'s');
      assert.match(await page.locator('#play-when option[value=release]').innerText(),/2012/);
      const extra = hours.filter({hasText:'main + extras'});
      assert.match(await extra.innerText(), /60h 13m/);
      await extra.click();
      assert.equal(Math.round(Number(await page.locator('#play-h').inputValue()) * 60),3613);
      assert.equal(await page.locator('#play-h').evaluate(e => e.validity.valid),true);
      await page.locator('#play-h').fill('30');
      await page.locator('.fx-warn').filter({ hasText: 'counts your 30h instead' }).waitFor();
      // or both: the guess stays beside the hours typed
      await page.locator('[name=keep_assumed]').check();
      await page.locator('.fx-warn').filter({ hasText: 'count beside the' }).waitFor();
    } finally { await page.close(); }
  });
});
