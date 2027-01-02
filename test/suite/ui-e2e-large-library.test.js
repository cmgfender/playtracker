// Vestigo web UI with a large library: long counts are grouped (3,390, not 3390) and lone cards use their row.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-large-library.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, seed, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  await seed(S.ok, Date.now());
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

/** The page at `path`, with the API's answer for `api` changed by `edit`. */
async function visit(path, api, edit) {
  const h = await openPage(browser, S.origin, { viewport: { width: 1440, height: 900 } });
  await h.page.route((u) => u.pathname === `/api/v1${api}`, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    edit(json);
    await route.fulfill({ response, json });
  });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}

describe('Vestigo web UI: a large library', { skip: skipReason || false }, () => {
  test('activity: thousands of sessions and days in a row are grouped', async () => {
    const h = await visit('/stats', '/stats', (s) => { s.sessions = 3390; s.streaks.current = 2191; s.streaks.longest = 2191; });
    const text = await h.page.locator('#view .kpis').first().innerText();
    assert.match(text, /3,390/);
    assert.match(text, /2,191/);
    assert.doesNotMatch(text, /3390|2191/);
    await h.close();
  });

  test('year in review: a year with nothing new says so, and thousands of games are grouped', async () => {
    const y = new Date().getFullYear();
    const h = await visit(`/wrapped/${y}`, `/stats/year/${y}`, (w) => { w.games_played = 1810; w.new_games = 0; w.new_game_list = []; });
    const text = await h.page.locator('#view').innerText();
    assert.match(text, /1,810/);
    assert.match(text, /none started fresh this year/);
    assert.match(text, /No game was new to you this year/);
    await h.close();
  });

  test('achievements: a last card without a neighbour takes the whole row', async () => {
    const game = { game_id: 1, title: 'Game', platform: 'steam', left: 2, unlocked: 8, total: 10 };
    const h = await visit('/achievements', '/achievements/overview', (o) => {
      const unlock = { game_id: 1, title: 'Game', name: 'First', platform: 'steam', percent: 5, unlocked_at: Date.now() };
      o.totals = { ...o.totals, unlocked: 40, total: 80, percent: 50, games: 4 };
      o.recent = [unlock]; o.closest = [game]; o.completed = []; o.rarest = Array.from({ length: 4 }, () => unlock);
    });
    const m = await h.page.locator('#ao-rarest').evaluate((card) => ({
      card: card.getBoundingClientRect().width, row: card.parentElement.getBoundingClientRect().width,
      tops: [...card.querySelectorAll('.item')].map((e) => Math.round(e.getBoundingClientRect().top)) }));
    assert.equal(Math.round(m.card), Math.round(m.row));
    assert.equal(m.tops[0], m.tops[1]);
    assert.ok(m.tops[2] > m.tops[0]);
    await h.close();
  });
});
