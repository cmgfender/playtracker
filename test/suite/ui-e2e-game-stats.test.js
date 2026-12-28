// Vestigo web UI, end to end: what the games counted, on Halo's series page and on a game's own page.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-game-stats.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tx } from '../../src/db.js';
import { applyItems, parseAccount } from '../../src/services/sync.js';
import { chromium, installFetchGuard, startApp, openPage, waitView, overflow, PHONE_SMALL, skipReason } from './helpers/ui-e2e-harness.js';

const ME = '2584878536129841';
const HALO = {
  219630713: ['Halo 5: Guardians', 9000, [['Matchmaking Victories', '247'], ['Multiplayer Spartans Killed', '3073'], ['Warzone Bosses Killed', '53']]],
  2043073184: ['Halo Infinite', 4000, [['Matches Won', '120'], ['Accuracy', '0.471', 'Percentage', 'Double'], ['Longest Killing Spree in One Match of Big Team Battle', '19'], ['Assists', '900'], ['Medals', '4100'], ['Flags Captured', '31'], ['Vehicles Hijacked', '12'], ['Power Weapons Held', '410'], ['Skulls Found', '7'], ['Best Rank', 'Diamond', 'String', 'String']]],
  1144039928: ['Halo: The Master Chief Collection', 7000, []],
};
const reply = (id) => ({ content: { groups: [{ name: 'Hero', titleid: id, statlistscollection: [{ arrangebyfield: 'xuid', arrangebyfieldid: ME, stats: HALO[id][2].map(([DisplayName, value, DisplayFormat = 'Integer', type = 'Integer'], i) => ({ groupproperties: { Ordinal: i, DisplayName, DisplayFormat }, xuid: ME, name: `S${i}`, type, value })) }] }], statlistscollection: [] }, code: 200 });

describe('Vestigo web UI, what the games counted', { skip: skipReason || false }, () => {
  let S; let browser; let guard; let guarded; const asked = [];
  before(async () => {
    guard = installFetchGuard(); guarded = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      const u = new URL(url);
      if (u.hostname !== 'xbl.io') return guarded(url, opts);
      const id = u.pathname.split('/').at(-1); asked.push(id);
      return new Response(JSON.stringify(reply(id)), { headers: { 'content-type': 'application/json' } });
    };
    browser = await chromium.launch(); S = await startApp();
    const { db, settings, gameStats } = S.app;
    gameStats.gap = async () => {};
    db.prepare("INSERT INTO accounts(platform, name, config, state, enabled, created_at) VALUES ('xbox', 'Me', ?, ?, 1, 0)").run(JSON.stringify({ api_key: 'test' }), JSON.stringify({ xuid: ME }));
    const now = Date.now();
    tx(db, () => applyItems(db, parseAccount(db.prepare('SELECT * FROM accounts').get()), Object.entries(HALO).map(([extId, [title, playtimeMin]], i) => ({ extId, title, playtimeMin, lastPlayedAt: now - (i + 2) * 86_400_000 })), { settings: settings.all(), now, initial: true }));
  });
  after(async () => { globalThis.fetch = guarded; S?.close(); await browser?.close(); guard?.restore(); });

  for (const [name, options] of [['desktop', {}], ['a small phone', { viewport: PHONE_SMALL }]]) {
    test(`Halo's page and Halo Infinite's, on ${name}`, async () => {
      const h = await openPage(browser, S.origin, options); const { page } = h;
      try {
        await page.goto(`${S.origin}/legend/series/halo`); await waitView(page);
        const card = page.locator('#sp-counted');
        await card.getByText('Diamond').or(card.getByText('Matches Won')).first().waitFor();
        await card.getByText('Multiplayer Spartans Killed').waitFor();
        assert.deepEqual(await card.locator('h3').allInnerTexts(), ['Halo 5: Guardians', 'Halo Infinite'], 'the collection counted nothing, so it is not there');
        assert.match(await card.innerText(), /3,073/); assert.match(await card.innerText(), /47\.1%/);
        assert.equal(await page.locator('.fr-links a[href="https://haloarchive.com/"]').count(), 1);
        let o = await overflow(page); assert.ok(o.doc <= o.client, JSON.stringify(o));
        await card.getByRole('link', { name: 'Halo Infinite' }).click(); await waitView(page);
        const own = page.locator('#g-counted'); await own.waitFor();
        await own.getByText('2 more').click();
        await own.getByText('Best Rank').waitFor();
        assert.match(await own.innerText(), /Diamond[\s\S]*From Xbox/);
        o = await overflow(page); assert.ok(o.doc <= o.client, JSON.stringify(o));
        assert.deepEqual(h.rec.pageErrors, []);
        if (process.env.SHOTS) { await own.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOTS}/game-${name.split(' ').at(-1)}.png` }); await page.goBack(); await waitView(page); await card.waitFor(); await card.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOTS}/series-${name.split(' ').at(-1)}.png` }); }
      } finally { await h.close(); }
    });
  }
  test('each game was asked once for all of that; switched off, the pages neither show nor ask', async () => {
    assert.deepEqual([...asked].sort(), Object.keys(HALO).sort());
    await S.ok('/settings', { method: 'PATCH', body: { hide_info: 'gamestats' } }).catch(async () => S.ok('/settings', { method: 'PUT', body: { hide_info: 'gamestats' } }));
    const h = await openPage(browser, S.origin, {}); const { page } = h; const calls = [];
    try {
      page.on('request', (r) => { if (r.url().includes('/game-stats')) calls.push(r.url()); });
      await page.goto(`${S.origin}/legend/series/halo`); await waitView(page); await page.waitForTimeout(500);
      assert.deepEqual([calls, await page.locator('#sp-counted').count()], [[], 0]);
    } finally { await h.close(); }
  });
});
