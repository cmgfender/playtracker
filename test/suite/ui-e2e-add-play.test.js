// Vestigo web UI, end to end: "Your plays" and "Add a play", as a beginner uses them. Metal Gear
// Solid 4 was played on PS3 in 2008; the library has the 2026 Master Collection version from a
// store. The game page lists the plays; "Played the 2008 release?" and "Add a play" ask one question
// per screen (where, when, how long, finished?), show what the library will show, then save on the
// same page, with Undo. An original game gets the consoles of its year. Desktop and phone, no page
// errors, nothing wider than the screen. The iPhone's own engine (runtime ios) answers the same.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-add-play.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, overflow, toast, PHONE, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const MGS4 = 'METAL GEAR SOLID 4: Guns of the Patriots - Master Collection Version';

let browser; let guard;
before(async () => { if (skipReason) return; guard = installFetchGuard(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); guard?.restore(); });

async function library(S) {
  const acc = await S.ok('/accounts', { method: 'POST', body: { platform: 'custom', name: 'Store', config: {} } });
  const ago = Date.now() - 90 * 86_400_000;
  await S.ok(`/accounts/${acc.id}/report`, { method: 'POST', body: { games: [
    { id: 'mgs4', title: MGS4, playtime_minutes: 225, last_played_at: ago },
    { id: 'mgs3', title: 'Metal Gear Solid 3: Snake Eater', playtime_minutes: 600, last_played_at: ago },
    { id: 'obl', title: 'The Elder Scrolls IV: Oblivion', playtime_minutes: 900, last_played_at: ago },
    { id: 'oblr', title: 'The Elder Scrolls IV: Oblivion Remastered', playtime_minutes: 300, last_played_at: ago },
  ] } });
  const id = (t) => S.db.prepare('SELECT game_id FROM entries WHERE title = ?').get(t).game_id;
  return { mgs4: id(MGS4), mgs3: id('Metal Gear Solid 3: Snake Eater'), obl: id('The Elder Scrolls IV: Oblivion'), oblr: id('The Elder Scrolls IV: Oblivion Remastered') };
}

for (const runtime of ['server', 'ios']) {
  describe(`Vestigo web UI, adding a play (${runtime})`, UI, () => {
    let S; let id;
    before(async () => { S = await startApp({ runtime }); id = await library(S); });
    after(() => { assert.deepEqual(guard.external, [], 'no server-side request left 127.0.0.1'); S?.close(); });

    async function visit(path, viewport) {
      const h = await openPage(browser, S.origin, viewport ? { viewport } : {});
      await h.page.goto(`${S.origin}${path}`);
      await waitView(h.page);
      await h.settle();
      return h;
    }
    const clean = (h) => { assert.deepEqual(h.rec.pageErrors, []); assert.deepEqual(h.unexpectedConsole(), []); };

    test('MGS4: "Played the 2008 release?", PS3, when it came out, about 30 hours, finished: one page, in 2008; Undo', async () => {
      const h = await visit(`/game/${id.mgs4}`);
      const { page } = h;
      try {
        assert.equal(await page.locator('#g-plays .play-row').count(), 1, 'one play: the store copy');
        const btn = page.locator('#g-release [data-add-original]');
        assert.match(await btn.textContent(), /Played the 2008 release\?/);
        await btn.click();
        const sheet = page.locator('.ap-sheet');
        await sheet.locator('.ap-q', { hasText: 'Where did you play' }).waitFor();
        const ps3 = sheet.locator('.ap-opt[data-on="ps3"]');
        assert.equal(await ps3.getAttribute("data-rel"), "original", "PS3 sits under the 2008 release");
        assert.match(await sheet.locator(".ap-group").first().textContent(), /The 2008 release/);
        await ps3.click();
        await sheet.locator('.ap-q', { hasText: 'When did you play it on PlayStation 3' }).waitFor();
        await sheet.locator('[data-when="release"]').click();
        await sheet.locator('.ap-q', { hasText: 'About how long' }).waitFor();
        await sheet.locator('[data-min="1800"]').click();
        await sheet.locator('.ap-q', { hasText: 'Did you finish it' }).waitFor();
        await sheet.locator('[data-fin="yes"]').click();
        await sheet.locator('.ap-prev').waitFor();
        assert.match(await sheet.locator('.ap-prev').textContent(), /PlayStation 3 · 2008.*the 2008 release.*~30h.*Total\s*33h 45m/s);
        assert.equal(S.db.prepare("SELECT COUNT(*) n FROM entries WHERE ext_id LIKE 'playthrough:%'").get().n, 0, 'nothing saved before Save');
        await page.locator('[data-save]').click();
        await toast(page, 'Added your PlayStation 3 play (2008)');
        const pt = S.db.prepare("SELECT game_id, platform, playtime_min, meta FROM entries WHERE ext_id LIKE 'playthrough:%'").get();
        assert.equal(pt.game_id, id.mgs4, 'on the same game');
        assert.equal(pt.platform, 'ps3');
        assert.equal(pt.playtime_min, 1800);
        assert.equal(JSON.parse(pt.meta).release.year, 2008);
        assert.equal(S.db.prepare('SELECT status FROM games WHERE id = ?').get(id.mgs4).status, 'beaten');
        const row = page.locator('#g-plays .play-row', { hasText: 'Played on PlayStation 3' });
        await row.waitFor();
        assert.doesNotMatch(await row.innerText(), /PlayStation 3 · PlayStation 3/, 'says the console once');
        assert.match(await row.innerText(), /the 2008 release/);
        // Undo from the toast takes it back
        await page.locator('.toast button', { hasText: 'Undo' }).click();
        await toast(page, 'Undone');
        assert.equal(S.db.prepare("SELECT COUNT(*) n FROM entries WHERE ext_id LIKE 'playthrough:%'").get().n, 0);
        clean(h);
      } finally { await h.close(); }
    });

    test('an original (MGS3, 2004): "Add a play" offers the consoles of 2004, a year you pick, typed hours; Back works', async () => {
      const h = await visit(`/game/${id.mgs3}`);
      const { page } = h;
      try {
        await page.locator('#g-add-play').click();
        const sheet = page.locator('.ap-sheet');
        await sheet.locator('.ap-q', { hasText: 'Where did you play' }).waitFor();
        const ons = await sheet.locator('.ap-opt[data-on]').evaluateAll((xs) => xs.map((x) => x.dataset.on));
        assert.ok(ons.includes('ps2'), `PS2 offered for 2004: ${ons}`);
        assert.ok(!ons.includes('ps5') && !ons.includes('switch'), 'no console that came later');
        await sheet.locator('.ap-opt[data-on="ps2"]').click();
        await sheet.locator('[data-when]').first().waitFor();
        await page.locator('[data-ap-back]').click();
        await sheet.locator('.ap-q', { hasText: 'Where did you play' }).waitFor();
        await sheet.locator('.ap-opt[data-on="ps2"]').click();
        await sheet.locator('[data-year]').selectOption('2006');
        await sheet.locator('[data-min="typed"]').click();
        await sheet.locator('[data-hours] input').fill('25');
        await sheet.locator('[data-hours-go]').click();
        await sheet.locator('[data-fin="unsure"]').click();
        await sheet.locator('.ap-prev').waitFor();
        assert.match(await sheet.locator('.ap-prev').textContent(), /PlayStation 2 · 2006.*~25h/s);
        await page.locator('[data-save]').click();
        await toast(page, 'Added your PlayStation 2 play (2006)');
        assert.equal(S.db.prepare("SELECT playtime_min FROM entries WHERE game_id = ? AND ext_id LIKE 'playthrough:%'").get(id.mgs3).playtime_min, 1500);
        clean(h);
      } finally { await h.close(); }
    });

    test('an original (MGS3, 2004): "One of your eras" on When; an era over before it came out is not offered', async () => {
      const prior = S.db.prepare('SELECT release_date FROM game_meta WHERE game_id = ?').get(id.mgs3);
      S.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, fetched_at, tries, release_date) VALUES (?, 986, 'title', 0, 0, 0, ?) ON CONFLICT(game_id) DO UPDATE SET release_date = excluded.release_date").run(id.mgs3, Date.UTC(2004, 10, 17));
      const early = await S.ok('/legends/eras', { method: 'POST', body: { name: 'Summer', from: '2004-06', to: '2004-08' } });
      const old = await S.ok('/legends/eras', { method: 'POST', body: { name: 'Middle school', from: '1998', to: '2001' } });
      const era = await S.ok('/legends/eras', { method: 'POST', body: { name: 'First job', from: '2004-03', to: '2009-08' } });
      const h = await visit(`/game/${id.mgs3}`);
      const { page } = h;
      try {
        await page.locator('#g-add-play').click();
        const sheet = page.locator('.ap-sheet');
        await sheet.locator('.ap-q', { hasText: 'Where did you play' }).waitFor();
        await sheet.locator('.ap-opt[data-on="ps2"]').click();
        await sheet.locator('[data-era]').waitFor();
        assert.deepEqual(await sheet.locator('[data-era] option').allTextContents(), ['Era', 'First job (2004 – 2009)'], 'A summer before the November launch is also excluded');
        const label = await sheet.locator('.ap-q').textContent();
        await sheet.locator('[data-era]').selectOption(String(era.id));
        await sheet.locator('[data-min="typed"]').click();
        await sheet.locator('[data-hours] input').fill('60');
        await sheet.locator('[data-hours-go]').click();
        if (await sheet.locator('[data-fin]').count()) await sheet.locator('[data-fin="unsure"]').click();
        await sheet.locator('.ap-prev').waitFor();
        assert.match(await sheet.locator('.ap-prev').textContent(), /First job \(2004 – 2009\).*~60h/s);
        await page.locator('[data-save]').click();
        await toast(page, 'play (First job)');
        const pt = S.db.prepare("SELECT id, playtime_min FROM entries WHERE game_id = ? AND ext_id LIKE 'playthrough:%' ORDER BY id DESC").get(id.mgs3);
        assert.equal(pt.playtime_min, 3600);
        const r = S.db.prepare('SELECT MIN(COALESCE(started_at, window_start)) a, MAX(COALESCE(ended_at, window_end)) b FROM sessions WHERE entry_id = ?').get(pt.id);
        assert.ok(r.a >= new Date(2004, 10, 17).getTime() && r.b < new Date(2009, 8, 1).getTime(), `within First job (${label}): ${new Date(r.a)} - ${new Date(r.b)}`);
        clean(h);
      } finally {
        await h.close();
        if (prior) S.db.prepare('UPDATE game_meta SET release_date = ? WHERE game_id = ?').run(prior.release_date, id.mgs3);
        else S.db.prepare('DELETE FROM game_meta WHERE game_id = ?').run(id.mgs3);
        for (const e of [early, old, era]) await S.ok(`/legends/eras/${e.id}`, { method: 'DELETE' });
      }
    });

    test('Oblivion Remastered, with Oblivion (2006) in the library: a 2006 play goes on Oblivion’s own page', async () => {
      const h = await visit(`/game/${id.oblr}`);
      const { page } = h;
      try {
        await page.locator('#g-add-play').click();
        const sheet = page.locator('.ap-sheet');
        await sheet.locator('.ap-q', { hasText: 'Where did you play' }).waitFor();
        assert.match(await sheet.locator('.ap-group').first().textContent(), /The 2006 release · has its own page/);
        await sheet.locator('.ap-opt[data-rel="original"]').first().click();
        await sheet.locator('[data-when="release"]').click();
        await sheet.locator('[data-min="0"]').click();
        await sheet.locator('[data-fin="unsure"]').click();
        await sheet.locator('.ap-q', { hasText: 'The Elder Scrolls IV: Oblivion will show' }).waitFor();
        await page.locator('[data-save]').click();
        await toast(page, 'to The Elder Scrolls IV: Oblivion');
        const n = (g) => S.db.prepare("SELECT COUNT(*) n FROM entries WHERE game_id = ? AND ext_id LIKE 'playthrough:%'").get(g).n;
        assert.equal(n(id.obl), 1, 'on Oblivion');
        assert.equal(n(id.oblr), 0, 'not on Remastered');
        clean(h);
      } finally { await h.close(); }
    });

    test('typed on the remaster’s Add play, "at release on PS3 for about 40 hours": the 2008 release, on this page, in 2008', async () => {
      const h = await visit(`/game/${id.mgs4}`);
      const { page } = h;
      try {
        await page.locator('#g-log').click();
        await page.locator('#add-say').fill('at release on PS3 for about 40 hours');
        await page.locator('.fx-preview .fx-rows').waitFor();
        assert.doesNotMatch(await page.locator('.modal').innerText(), /Which year did it come out/i, 'nothing asked');
        await page.locator('#fx-go').click();
        await toast(page, /PlayStation 3/);
        const pt = S.db.prepare("SELECT game_id, platform, meta, first_played_at FROM entries WHERE ext_id LIKE 'playthrough:%' AND playtime_min = 2400").get();
        assert.equal(pt.game_id, id.mgs4);
        assert.equal(JSON.parse(pt.meta).release.year, 2008);
        assert.equal(new Date(pt.first_played_at).getFullYear(), 2008);
        clean(h);
      } finally { await h.close(); }
    });

    test('phone: the plays card and every step fit the screen', async () => {
      const h = await visit(`/game/${id.mgs4}`, PHONE);
      const { page } = h;
      try {
        { const o = await overflow(page); assert.ok(o.doc <= o.client && !o.culprit, JSON.stringify(o)); }
        await page.locator('#g-add-play').click();
        const sheet = page.locator('.ap-sheet');
        await sheet.locator('.ap-q', { hasText: 'Where did you play' }).waitFor();
        { const o = await overflow(page); assert.ok(o.doc <= o.client && !o.culprit, JSON.stringify(o)); }
        await sheet.locator('.ap-opt[data-on]').first().click();
        await sheet.locator('[data-when]').first().waitFor();
        { const o = await overflow(page); assert.ok(o.doc <= o.client && !o.culprit, JSON.stringify(o)); }
        const box = await sheet.locator('[data-when]').first().boundingBox();
        assert.ok(box.height >= 44, 'answers are big enough to tap');
        clean(h);
      } finally { await h.close(); }
    });
  });
}
