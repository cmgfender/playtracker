// Vestigo web UI, end to end: connecting Bungie for Destiny 2's numbers, and where they show.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-bungie.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tx } from '../../src/db.js';
import { applyItems, parseAccount } from '../../src/services/sync.js';
import { chromium, installFetchGuard, startApp, openPage, waitView, overflow, PHONE_SMALL, skipReason } from './helpers/ui-e2e-harness.js';

const allTime = (o) => ({ allTime: Object.fromEntries(Object.entries(o).map(([k, value]) => [k, { statId: k, basic: { value, displayValue: String(value) } }])) });
const STATS = { mergedAllCharacters: { results: { allPvE: allTime({ activitiesCleared: 2564, kills: 515407, deaths: 15799, secondsPlayed: 6638794, precisionKills: 102053, weaponKillsHandCannon: 78951, highestLightLevel: 1955, orbsDropped: 59928, publicEventsCompleted: 2765 }),
  allPvP: allTime({ activitiesEntered: 2206, activitiesWon: 1074, kills: 20619, deaths: 21320, secondsPlayed: 1247470 }) } } };
const reply = (Response, ErrorCode = 1) => Response && Response.json ? Response : new globalThis.Response(JSON.stringify({ Response, ErrorCode, ThrottleSeconds: 0, ErrorStatus: 'x', Message: 'x' }), { status: ErrorCode === 1 ? 200 : 401, headers: { 'content-type': 'application/json' } });

describe('Vestigo web UI, Destiny 2 from Bungie', { skip: skipReason || false }, () => {
  let S; let browser; let guard; let guarded; let badKey = false;
  before(async () => {
    guard = installFetchGuard(); guarded = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      const u = new URL(url);
      if (u.hostname !== 'www.bungie.net') return guarded(url, opts);
      if (badKey) return reply(undefined, 2101);
      if (u.pathname.startsWith('/d1/')) return reply(undefined, 1601);
      return u.pathname.includes('Search') ? reply([{ membershipType: 3, membershipId: '4611686018467284386', crossSaveOverride: 0 }]) : reply(STATS);
    };
    browser = await chromium.launch(); S = await startApp();
    const { db, settings } = S.app;
    db.prepare("INSERT INTO accounts(platform, name, config, state, enabled, created_at) VALUES ('psn', 'Me', '{}', '{}', 0, 0)").run();
    const now = Date.now();
    tx(db, () => applyItems(db, parseAccount(db.prepare('SELECT * FROM accounts').get()), [{ extId: 'CUSA1', title: 'Destiny 2', playtimeMin: 6000, lastPlayedAt: now - 2 * 86_400_000 }], { settings: settings.all(), now, initial: true }));
  });
  after(async () => { globalThis.fetch = guarded; S?.close(); await browser?.close(); guard?.restore(); });

  for (const [name, options] of [['desktop', {}], ['a small phone', { viewport: PHONE_SMALL }]]) {
    test(`connected in its own section, and shown on Destiny's pages, on ${name}`, async () => {
      const h = await openPage(browser, S.origin, options); const { page } = h;
      const shot = (what) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/bungie-${what}-${name.split(' ').at(-1)}.png` });
      const fits = async () => { const o = await overflow(page); assert.ok(o.doc <= o.client, JSON.stringify(o)); };
      try {
        await page.goto(`${S.origin}/accounts`); await waitView(page);
        await page.locator('#acc-add').click();
        const row = page.locator('.plat-pick [data-p=bungie]'); await row.waitFor();
        assert.equal(await row.evaluate((el) => { let x = el.previousElementSibling; while (x && x.tagName !== 'H3') x = x.previousElementSibling; return x.textContent; }), 'Stats for one game');
        await row.scrollIntoViewIfNeeded(); await shot('pick');
        await row.click();
        const form = page.locator('#acc-f'); await form.waitFor();
        assert.match(await page.locator('.acc-next').innerText(), /hours and history stay as they are/); await fits(); await shot('form');
        await page.locator('[name=cfg_username]').fill('Guardian'); await page.locator('[name=cfg_api_key]').fill('a1b2c3d4e5f60718293a4b5c6d7e8f90');
        const save = page.locator('#acc-save'); assert.equal(await save.innerText(), 'Connect');
        await save.click(); await page.getByText('A Bungie name ends with #').first().waitFor();
        await page.locator('[name=cfg_username]').fill('Guardian#42');
        badKey = true; await save.click(); await page.getByText('Bungie turned down the API key').first().waitFor(); badKey = false;
        assert.equal(await save.innerText(), 'Connect');
        await page.locator('#acc-test').click(); await page.locator('#acc-test-r').getByText('numbers about you').waitFor();
        await save.click(); await form.waitFor({ state: 'detached' });
        const card = page.locator('.acct', { hasText: 'It adds no hours' }); await card.getByText('OK', { exact: true }).waitFor({ timeout: 15_000 });
        assert.equal(await card.getByText('Games', { exact: true }).count(), 0); await fits(); await card.scrollIntoViewIfNeeded(); await shot('card');
        await page.goto(`${S.origin}/legend/series/destiny`); await waitView(page);
        const series = page.locator('#sp-counted'); await series.getByText('Enemies defeated').waitFor();
        assert.match(await series.innerText(), /515,407/); await fits(); await series.scrollIntoViewIfNeeded(); await shot('series');
        await series.getByRole('link', { name: 'Destiny 2', exact: true }).click(); await waitView(page);
        const own = page.locator('#g-counted'); await own.waitFor(); assert.match(await own.innerText(), /Hand cannon[\s\S]*From Bungie/); await fits(); await own.scrollIntoViewIfNeeded(); await shot('game');
        // unlinked again, for the next screen
        await page.goto(`${S.origin}/accounts`); await waitView(page);
        await card.locator('[data-edit]').click(); await page.locator('#acc-del').click();
        await page.getByText('Your games, hours and history stay').last().waitFor(); await shot('unlink');
        await page.getByRole('button', { name: 'Disconnect & delete' }).click(); await card.waitFor({ state: 'detached' });
        assert.equal(S.app.db.prepare('SELECT SUM(playtime_min) m FROM entries').get().m, 6000);
        assert.deepEqual(h.rec.pageErrors, []);
      } finally { await h.close(); }
    });
  }
});
