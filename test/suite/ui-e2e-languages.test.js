// The app speaks English in a browser set to any language: its dates and numbers are English too, never a mix
// of two languages, another calendar or other digits. And a game named in Arabic keeps to itself in a line.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, PHONE, TZ } from './helpers/ui-e2e-harness.js';

const ARABIC = 'لعبة العرش 37';

describe('Vestigo web UI, browsers set to another language', { skip: skipReason || false }, () => {
  let S; let browser; let guard; let named;
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    const add = async (title) => { const g = await S.ok('/games', { method: 'POST', body: { title } }); return g.id ?? g.game?.id; };
    const play = (id, at, minutes) => S.ok('/sessions', { method: 'POST', body: { game_id: id, started_at: new Date(at).getTime(), minutes } });
    const long = await add('Alpha Quest');
    // 2,118 hours of it
    for (let i = 0; i < 118; i++) await play(long, new Date(2024, 0, 1 + 2 * i, 6).getTime(), 1077);
    named = await add(ARABIC);
    await play(named, '2024-12-10T15:05:00', 480);
  });
  after(async () => { S?.close(); await browser?.close(); guard?.restore(); });

  const read = async (locale, paths) => {
    const ctx = await browser.newContext({ locale, timezoneId: TZ, viewport: PHONE, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    try {
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      const out = [];
      for (const p of paths) {
        await page.goto(`${S.origin}${p}`);
        await waitView(page);
        out.push(await page.locator('#view').innerText());
      }
      assert.deepEqual(errors, []);
      return out.map((t) => t.replace(/[\u00a0\u202f]/g, ' '));
    } finally { await ctx.close(); }
  };

  for (const [locale, clock, date] of [
    ['en-US', /11:05 PM/, 'Dec 10, 2024'], ['en-GB', /15:05/, '10 Dec 2024'], ['de-DE', /15:05/, '10 Dec 2024'], ['th-TH', /15:05/, '10 Dec 2024'],
    ['fa-IR', /15:05/, '10 Dec 2024'], ['ar-EG', /11:05 pm/, '10 Dec 2024'], ['es-US', /11:05 PM/, 'Dec 10, 2024'],
  ]) {
    test(`${locale}: the month, the date, the clock and the thousands`, async () => {
      const [month, sessions, game, year] = await read(locale, ['/wrapped/2024-12', '/sessions?period=all', `/game/${named}`, '/wrapped/2024']);
      assert.match(month, /^December 2024 in review/m);
      assert.match(sessions, clock);
      assert.ok(game.includes(date), `the game's page says ${date}`);
      assert.match(year, /2,1\d\d/);
      for (const text of [month, sessions, game, year]) assert.doesNotMatch(text, /[\u0660-\u0669\u06f0-\u06f9\u0e00-\u0e7f]|\b2567\b|\b1403\b|Dez(ember)?\b/);
    });
  }

  test('a number after an Arabic name stands after it', async () => {
    const h = await openPage(browser, S.origin, {});
    try {
      await h.page.goto(`${S.origin}/`);
      await waitView(h.page);
      // the same line in a link, in bold and in a title: the hours are drawn to the right of the whole name
      const placed = await h.page.evaluate((name) => ['a', 'b', 'strong', 'span class="ttl"'].map((tag) => {
        const p = document.createElement('p');
        p.innerHTML = `<${tag}>${name}</${tag.split(' ')[0]}> · <span>8h 5m</span>`;
        document.querySelector('#view').append(p);
        const [n, hours] = [...p.children].map((el) => el.getBoundingClientRect());
        p.remove();
        return hours.left >= n.right;
      }), 'لعبة العرش');
      assert.deepEqual(placed, [true, true, true, true]);
    } finally { await h.close(); }
  });
});
