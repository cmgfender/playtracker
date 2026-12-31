// Settings › GameTrack: connect a public profile by its username, see what it fills in first, and
// find the game's page there from its own.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-gametrack.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, PHONE } from './helpers/ui-e2e-harness.js';
import { ProviderError } from '../../src/providers/http.js';

describe('Vestigo web UI, GameTrack profile', { skip: skipReason || false }, () => {
  let S; let browser; let guard;
  before(async () => { guard = installFetchGuard(); browser = await chromium.launch(); });
  after(async () => { S?.close(); await browser?.close(); guard?.restore(); });

  for (const [name, options] of [['a computer', {}], ['a phone', { viewport: PHONE }]]) test(`on ${name}: connect, see what came in, open the game there, disconnect`, async () => {
    S = await startApp();
    const { db, gametrack } = S.app;
    await S.api('/import', { method: 'POST', body: { games: [{ title: 'Grand Theft Auto VI', platform: 'psn', playtime_hours: 40 }] } });
    const game = db.prepare('SELECT id, title FROM games').get();
    db.prepare(`INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, fetched_at, tries, name, summary) VALUES (?, 4242, 'title', 0, ?, 0, ?, 'About it')
      ON CONFLICT(game_id) DO UPDATE SET igdb_id = 4242`).run(game.id, Date.now(), game.title);
    gametrack.http = async (url) => {
      if (url.includes('/private/')) throw new ProviderError('no', { status: 404 });
      return url.includes('/finished') ? { finished: [{ igdb_id: 4242, title: game.title, finished_at: new Date(Date.now() - 86_400_000).toISOString(), rating: 9 }, { igdb_id: 1, title: 'Only In GameTrack', finished_at: '2026-01-02T10:00:00+00:00', rating: null }] } : { playing: [] };
    };
    const h = await openPage(browser, S.origin, options);
    const { page } = h;
    try {
      await page.goto(`${S.origin}/settings#gametrack`);
      await waitView(page);
      const pane = page.locator('#gametrack');
      // A zero-match preview used to save the wrong account automatically.
      let release;
      const delayed = new Promise(resolve => { release = resolve; });
      const check = '**/gametrack/check';
      await page.route(check, async route => {
        await delayed;
        await route.fulfill({json:{username:'old',games:0,titles:[]}});
      }, {times:1});
      const request = page.waitForRequest(check);
      const response = page.waitForResponse(check);
      await pane.getByLabel('GameTrack username').fill('old');
      await pane.getByRole('button', {name:'Connect'}).click();
      await request;
      await pane.getByLabel('GameTrack username').fill('private');
      release();
      await response;
      await pane.getByRole('button',{name:'Connect'}).waitFor();
      assert.equal(gametrack.status().configured,false);
      assert.equal(await pane.getByLabel('GameTrack username').inputValue(),'private');
      await pane.getByRole('button', { name: 'Connect' }).click();
      await pane.getByText(/no public profile named private/).waitFor();
      assert.equal(db.prepare('SELECT status FROM games WHERE id = ?').get(game.id).status, 'unset');
      await pane.getByLabel('GameTrack username').fill('@joe');
      await pane.getByRole('button', { name: 'Connect' }).click();
      const box = page.getByRole('dialog').or(page.getByRole('alertdialog'));
      await box.getByText(/1 status, 1 finish date, 1 rating/).waitFor();
      assert.ok(await pane.locator('#gt-err').isHidden(), 'the last answer is gone');
      await page.waitForTimeout(400);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/confirm-${name.slice(2)}.png` });
      await box.getByRole('button', { name: 'Connect' }).click();
      await pane.getByText(/Last filled in/).waitFor();
      await pane.getByText(/1 game there isn’t in/).waitFor();
      assert.deepEqual({ ...db.prepare('SELECT status, rating FROM games WHERE id = ?').get(game.id) }, { status: 'beaten', rating: 9 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing runs off the side');
      await page.waitForTimeout(300);
      if (process.env.SHOTS) await pane.screenshot({ path: `${process.env.SHOTS}/pane-${name.slice(2)}.png` });
      await pane.getByRole('button', { name: 'Check now' }).click();
      await pane.getByText(/Checked/).waitFor();
      await page.goto(`${S.origin}/game/${game.id}`);
      await waitView(page);
      assert.equal(await page.locator('#g-about').getByRole('link', { name: 'GameTrack' }).getAttribute('href'), 'https://gametrack.app/game/4242');
      if (process.env.SHOTS) await page.locator('#g-about').screenshot({ path: `${process.env.SHOTS}/about-${name.slice(2)}.png` });
      await page.goto(`${S.origin}/settings#gametrack`);
      await waitView(page);
      await pane.getByRole('button', { name: 'Disconnect' }).click();
      await box.getByRole('button', { name: 'Disconnect' }).click();
      await pane.getByRole('button', { name: 'Connect', exact: true }).waitFor();
      assert.equal(await pane.getByText(/Last filled in/).count(), 0);
      assert.equal(db.prepare('SELECT rating FROM games WHERE id = ?').get(game.id).rating, 9, 'what it filled in stays');
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); S.close(); S = null; }
  });
});
