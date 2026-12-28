// The game page of a long career, end to end: every year can be picked under Activity and opens on
// the weeks that were played, "By month" pages back through the months that do not fit, time added with no date is
// folded away, and achievements from before tracking are grouped by month.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, PHONE, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const T = (s) => new Date(s).getTime();

describe('the game page of a long career', UI, () => {
  let S; let browser; let guard; const id = {};
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    const add = async (title) => (await S.ok('/games', { method: 'POST', body: { title } })).id;
    const year = new Date().getFullYear();
    // eight past years with play every month of them; the latest played only in February
    id.long = await add('Lasting Harbour');
    for (let y = year - 8; y < year; y++) for (const m of y === year - 1 ? [2] : [1, 2, 3, 5, 7, 9, 11]) await S.ok('/sessions', { method: 'POST', body: { game_id: id.long, minutes: 60, ended_at: T(`${y}-${String(m).padStart(2, '0')}-10T20:00`) } });
    // time the platform added later, with no date
    const entry = S.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(id.long).id;
    for (let i = 0; i < 9; i++) S.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_end, note, created_at) VALUES (?, 'sync', 'baseline', 20, ?, 'Reported late', ?)").run(entry, Date.now() - i * 864e5, Date.now());
    id.short = await add('Brief Harbour');
    for (const y of [2, 1]) await S.ok('/sessions', { method: 'POST', body: { game_id: id.short, minutes: 60, ended_at: T(`${year - y}-03-10T20:00`) } });
    // achievements and no time
    id.old = await add('Harbour Creed');
    const acc = Number(S.db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('xbox', 'Xbox', 0, 0)").run().lastInsertRowid);
    S.db.prepare('DELETE FROM entries WHERE game_id = ?').run(id.old);
    const e = Number(S.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, ?, 'xbox', 'c1', 'x', 0, 1)").run(acc, id.old).lastInsertRowid);
    ['2009-11-20T20:00', '2009-11-23T20:00', '2010-01-30T20:00'].forEach((t, i) => S.db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, 0, 0)').run(e, `a${i}`, `A${i}`, T(t)));
  });
  after(async () => { await browser?.close(); S?.close(); guard?.restore(); });

  const open = async (key, look, opts = {}) => {
    const h = await openPage(browser, S.origin, opts);
    try {
      await h.page.goto(`${S.origin}/game/${id[key]}`);
      await waitView(h.page); await h.settle();
      await look(h.page);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.page.close(); }
  };
  const heat = async (page) => { await page.locator('#g-activity').scrollIntoViewIfNeeded(); await page.locator('#g-heat .chart.heat svg').waitFor(); return page.locator('#g-heat .chart.heat'); };

  test('every year with play can be picked, from a menu once there are many', () => open('long', async (page) => {
    const pick = page.locator('select#g-hm-year');
    assert.equal(await pick.locator('option').count(), 8);
    const el = await heat(page);
    const first = String(new Date().getFullYear() - 8);
    await pick.selectOption(first);
    await page.waitForFunction((y) => document.querySelector('#g-heat svg')?.getAttribute('aria-label')?.startsWith(y), first);
    assert.match(await el.locator('svg').getAttribute('aria-label'), /7h on 7 days/);
  }));

  test('few years stay buttons', () => open('short', async (page) => assert.equal(await page.locator('div#g-hm-year button').count(), 2)));

  test('on a phone a year opens on the weeks that were played', () => open('long', async (page) => {
    const el = await heat(page);
    const seen = await el.evaluate((c) => { const box = c.getBoundingClientRect(); return [...c.querySelectorAll('rect[data-tip]')].filter((r) => !/no play/.test(r.dataset.tip)).map((r) => { const b = r.getBoundingClientRect(); return b.left >= box.left - 1 && b.right <= box.right + 1; }); });
    assert.deepEqual(seen, [true]);
  }, { viewport: PHONE }));

  test('"By month" pages back through the months that do not fit', async () => {
    await open('long', async (page) => {
      const nav = page.locator('#g-curve-pages'); const [earlier, later] = [nav.locator('[data-cp="1"]'), nav.locator('[data-cp="-1"]')];
      const year = new Date().getFullYear();
      assert.equal(await nav.isVisible(), false);
      await page.locator('[data-cm="month"]').click();
      assert.equal(await later.isDisabled(), true);
      const latest = await nav.locator('span').innerText();
      assert.match(latest, new RegExp(`– ${year - 1}$`));
      // back to the first months, which were left out before
      await earlier.click();
      assert.equal(await later.isDisabled(), false);
      await earlier.click();
      assert.match(await nav.locator('span').innerText(), new RegExp(`^${year - 8} –`));
      assert.match(await page.locator('#g-curve').innerHTML(), new RegExp(`January ${year - 8}: 1h`));
      assert.equal(await earlier.isDisabled(), true);
      await later.click(); await later.click();
      assert.equal(await nav.locator('span').innerText(), latest);
      assert.equal(await later.isDisabled(), true);
      await page.locator('[data-cm="total"]').click();
      assert.equal(await nav.isVisible(), false);
    });
    await open('short', async (page) => { await page.locator('[data-cm="month"]').click(); assert.equal(await page.locator('#g-curve-pages').isVisible(), false); });
  });

  test('many additions with no date are one line, opened for the rows and their edit buttons', () => open('long', async (page) => {
    const fold = page.locator('#g-undated');
    assert.match(await fold.locator('summary').innerText(), /9 additions with no date\s+3h/);
    assert.equal(await fold.locator('[data-edit-session]').first().isVisible(), false);
    await fold.locator('summary').click();
    assert.equal(await fold.locator('[data-edit-session]:visible').count(), 9);
  }));

  test('achievements with nothing tracked: by month, and no empty playtime chart', () => open('old', async (page) => {
    assert.deepEqual(await page.locator('#g-ach-tl .ach-gh').allInnerTexts().then((x) => x.map((t) => t.replace(/\s+/g, ' '))), ['January 2010 1', 'November 2009 2']);
    assert.equal(await page.locator('#g-curve').count(), 0);
    assert.match(await page.locator('#g-ach-tl .ach-row').first().innerText(), /Jan 30, 8:00\sPM/);
  }));
});
