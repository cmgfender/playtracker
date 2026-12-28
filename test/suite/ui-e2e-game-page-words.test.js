// The game page, end to end, for games that are not the usual tracked one: what the line under the
// title, the big figure and the four figures say of a game never started, one not out yet, one played
// with no time on record, one remembered without its hours, and a long game just begun.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason, DAY } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };

describe('the game page says what is known of the game', UI, () => {
  let S; let browser; let guard; const id = {};
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    const now = Date.now();
    const add = async (key, title, body = {}) => { id[key] = (await S.ok('/games', { method: 'POST', body: { title, ...body } })).id; return id[key]; };
    const meta = (g, main, release = Date.UTC(2015, 4, 5)) => S.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, ttb_main, release_date, fetched_at) VALUES (?, ?, 'title', 'x', ?, ?, 1)").run(g, 5000 + g, main, release);
    meta(await add('new', 'Quiet Harbour'), 480);
    meta(await add('future', 'Far Harbour Two'), null, now + 400 * DAY);
    meta(await add('long', 'Endless Harbour', { status: 'playing' }), 6000);
    await S.ok('/sessions', { method: 'POST', body: { game_id: id.long, minutes: 100, ended_at: now - 3 * DAY } });
    meta(await add('beaten', 'Harbour 64', { status: 'beaten' }), 540, Date.UTC(1997, 7, 25));
    meta(await add('typed', 'Harbour Zero', { status: 'beaten' }), 540, Date.UTC(1997, 7, 25));
    await S.ok(`/games/${id.typed}/playthroughs`, { method: 'POST', body: { platform: 'n64', year: 1998 } });
    // an Xbox 360 game: achievements, no time; and two copies of one game on one platform
    const acc = Number(S.db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('xbox', 'Xbox', 0, 0)").run().lastInsertRowid);
    const copy = (g, ext, min, last) => Number(S.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at, last_played_at) VALUES (?, ?, 'xbox', ?, ?, ?, ?, ?, ?)").run(acc, g, ext, 'x', min, min, now, last).lastInsertRowid);
    for (const [key, title] of [['no_time', 'Harbour Creed'], ['copies', 'Harbour Racing']]) { await add(key, title); S.db.prepare('DELETE FROM entries WHERE game_id = ?').run(id[key]); }
    meta(id.no_time, 1140);
    const e = copy(id.no_time, 'c1', 0, new Date('2010-02-01T20:00').getTime());
    const ach = S.db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)');
    ['2009-11-20T20:00', '2010-01-30T20:00', null].forEach((t, i) => ach.run(e, `a${i}`, `A${i}`, t ? 1 : 0, t ? new Date(t).getTime() : null));
    copy(id.copies, 'r1', 300, now - 90 * DAY); copy(id.copies, 'r2', 200, now - 80 * DAY);
    S.app?.rebuildRollups?.();
  });
  after(async () => { await browser?.close(); S?.close(); guard?.restore(); });

  const open = async (key, look) => {
    const h = await openPage(browser, S.origin, {});
    try {
      await h.page.goto(`${S.origin}/game/${id[key]}`);
      await waitView(h.page); await h.settle();
      await look(h.page);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.page.close(); }
  };
  const verdict = (page) => page.locator('#g-verdict').innerText();
  const life = async (page) => (await page.locator('.hero-life').innerText()).replace(/\s+/g, ' ');

  test('never started: said so, and nothing counts down to an end', () => open('new', async (page) => {
    assert.equal(await verdict(page), 'Not started. It usually takes about 8h.');
    await page.locator('#g-notes').waitFor();
    assert.equal(await page.getByText('four weeks').count(), 0);
  }));

  test('not out yet: when it comes out', () => open('future', async (page) => assert.match(await verdict(page), /^Comes out \w+ \d+, \d{4}\.$/)));

  test('achievements and no time: played, not "Not started", and no forecast from 0 minutes', () => open('no_time', async (page) => {
    assert.match(await verdict(page), /^Played from 2009 to 2010, not since\. 67% of its achievements unlocked\.$/);
    assert.equal(await page.locator('#g-forecast').count(), 0);
  }));

  test('marked Beaten without hours reads "Played, hours unknown"; the status put back brings the 0 back', () => open('beaten', async (page) => {
    assert.equal(await life(page), 'Played Hours unknown');
    await page.locator('#g-status-sel').selectOption('unset');
    await page.locator('.hero-life', { hasText: 'lifetime' }).waitFor();
    assert.equal(await life(page), '0m lifetime');
    await page.locator('#g-status-sel').selectOption('beaten');
    await page.locator('.hero-life', { hasText: 'Hours unknown' }).waitFor();
  }));

  test('a play remembered without its hours, on a game added by hand: the empty copy does not make it 0m', () => open('typed', async (page) => {
    assert.equal(await life(page), 'Played Hours unknown');
    assert.match(await page.locator('.hero-line').innerText(), /Played in 1998/);
    assert.equal(await page.locator('#g-fill-hours').count(), 1, 'its hours are one tap away');
    assert.equal(await page.locator('#g-sessions').count(), 0, 'no "No sessions yet" for a play of 1998');
  }));

  test('a long game just begun is under a tenth of its length, never 0×', () => open('long', async (page) => {
    assert.match(await page.locator('#g-kpis').innerText(), /under 0\.1×/);
    assert.match(await verdict(page), /^Playing since \d{4}\./);
  }));

  test('two copies on one platform are not "several platforms"', () => open('copies', async (page) => {
    assert.match(await page.locator('#g-plays').innerText(), /You have more than one copy: totals are summed\./);
  }));

  test('a session known only to its day says so', () => open('new', async (page) => {
    const said = await page.evaluate(async () => {
      const { windowWords } = await import('/pages/shared.js');
      const t = (h, d = 5, m = 0) => new Date(2026, 4, d, h, m).getTime();
      return [windowWords(t(0), t(0, 6)), windowWords(t(0), t(0, 6) - 1000), windowWords(t(0), t(15)), windowWords(t(21), t(1, 6))];
    });
    assert.deepEqual(said, ['sometime that day', 'sometime that day', 'sometime between 12 AM and 3 PM', 'sometime between 9 PM and 1 AM the next day']);
  }));
});
