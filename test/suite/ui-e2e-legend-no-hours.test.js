// Vestigo web UI, end to end: a legend's list of games says "not played yet" only of a game you have
// not played. An older console reports unlocks and a last played date but no hours: that game is played.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-legend-no-hours.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

let browser; let guard;
before(async () => { if (skipReason) return; guard = installFetchGuard(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); guard?.restore(); });

describe('Vestigo web UI: a legend with games that have no hours', { skip: skipReason || false }, () => {
  test('played without hours, played with hours, and never played', async () => {
    const S = await startApp();
    try {
      const acc = Number(S.db.prepare("INSERT INTO accounts(platform, name, enabled, created_at) VALUES ('psn', 'PlayStation', 0, 0)").run().lastInsertRowid);
      const add = (title, minutes, last) => {
        const g = Number(S.db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)').run(title, title.toLowerCase()).lastInsertRowid);
        S.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at) VALUES (?, ?, 'psn', ?, ?, ?, 0, ?)").run(acc, g, title, title, minutes, last);
      };
      add('Halo 3', 0, new Date(2012, 3, 2, 12).getTime());
      add('Halo: Reach', 300, new Date(2014, 3, 2, 12).getTime());
      add('Halo 4', 0, null);
      const h = await openPage(browser, S.origin);
      try {
        await h.page.goto(`${S.origin}/legend/platform/psn`); await waitView(h.page);
        const said = await h.page.$$eval('#lg-games .item', (els) => Object.fromEntries(els.map((e) => [e.querySelector('.ttl').textContent, e.querySelector('.sub').textContent.split(' · ')[0]])));
        assert.match(said['Halo 3'], /played, no hours on record$/);
        assert.match(said['Halo: Reach'], /not dated yet$/);
        assert.match(said['Halo 4'], /not played yet$/);
        // a maker's page is told as a series is: the same three, by what each is to you
        await h.page.goto(`${S.origin}/legend/maker/xbox`); await waitView(h.page);
        const title = (t) => h.page.locator('#fr-items-w a', { hasText: t }).first().getAttribute('title');
        assert.match(await title('Halo 3'), /: played/i);
        assert.match(await title('Halo: Reach'), /: played/i);
        assert.match(await title('Halo 4'), /: in your library/i);
      } finally { await h.ctx?.close?.(); }
    } finally { await S.close(); }
  });
});
