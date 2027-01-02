// Vestigo web UI, end to end: Legends - the page, a series' legend (its story, then the series in
// release order with the games you don't own too, its map and what to play next, its eras, versions linked to their originals, story
// order), an era of your own added and removed, and the game page's card with its era and the main
// games either side.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-franchises.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, labelViolations, overflow, PHONE_SMALL, DESKTOP, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const ago = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n - 1); return d.getTime(); };

describe('Vestigo web UI: legends and series', UI, () => {
  let browser; let guard; let S; const id = {};
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    const add = async (title) => (await S.ok('/games', { method: 'POST', body: { title } })).id;
    id.h3 = await add('Halo 3');
    id.h5 = await add('Halo 5: Guardians');
    // where IGDB says each came out: play logged by hand goes on that console's generation, in its
    // years (Halo 3 on a 360 today is after its era; Halo 5 is given a Series release here so the
    // current generation has a game)
    for (const [g, p] of [[id.h3, 'Xbox 360'], [id.h5, 'Xbox Series X|S']]) S.db.prepare("INSERT INTO game_tags(game_id, kind, name) VALUES (?, 'platform', ?)").run(g, p);
    await S.ok('/sessions', { method: 'POST', body: { game_id: id.h3, minutes: 300, ended_at: ago(20) } });
    await S.ok('/sessions', { method: 'POST', body: { game_id: id.h5, minutes: 120, ended_at: ago(2) } });
  });
  after(async () => {
    await browser?.close();
    assert.deepEqual(guard?.external || [], [], 'nothing left 127.0.0.1');
    guard?.restore();
    S?.close();
  });
  const clean = (h) => {
    assert.deepEqual(h.rec.pageErrors, [], 'no uncaught page errors');
    assert.deepEqual(h.unexpectedConsole([]), [], 'no unexpected console errors');
  };

  test('a series you have nothing of is found by its names, browsed on request, and Back returns to the list as it was', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE_SMALL });
    const { page } = h;
    try {
      const asked = []; page.on('request', (r) => { if (r.url().endsWith('/franchises/not-yours')) asked.push(1); });
      await page.goto(`${S.origin}/franchises`);
      await waitView(page);
      await page.locator('#fr-others [data-others]').waitFor();
      assert.equal(asked.length, 0, 'not asked for until it is wanted');
      await page.locator('#fr-q').fill('biohazard');
      const re = page.locator('.sl-new', { hasText: 'Resident Evil' });
      await re.waitFor();
      assert.match(await page.locator('#fr-list').innerText(), /None of your series match/);
      await page.locator('#fr-q').fill('no such series');
      assert.match(await page.locator('#fr-list').innerText(), /No series match/);
      assert.equal(asked.length, 1, 'asked for once');
      await page.locator('#fr-q').fill('');
      await page.locator('[data-others="1"]').click();
      const some = await page.locator('.sl-new').count();
      await page.locator('[data-others="all"]').click();
      const all = await page.locator('.sl-new').count();
      assert.ok(all > some && all === (await S.ok('/franchises/not-yours')).total, `${some}, ${all}`);
      assert.deepEqual(await labelViolations(page), []);
      const wide = await overflow(page, PHONE_SMALL.width);
      assert.ok(wide.doc <= wide.client, JSON.stringify(wide));
      await page.locator('.sl-new', { hasText: 'Resident Evil' }).click();
      await page.waitForURL(/\/legend\/series\/resident-evil$/);
      await waitView(page);
      await page.goBack();
      await waitView(page);
      await page.locator('.sl-new').first().waitFor();
      assert.equal(await page.locator('.sl-new').count(), all);
      clean(h);
    } finally { await h.close(); }
  });

  for (const [name, viewport] of [['a 360px phone', PHONE_SMALL], ['a desktop', DESKTOP]]) {
    test(`the list and a franchise in release order, on ${name}`, async () => {
      const h = await openPage(browser, S.origin, { viewport });
      const { page } = h;
      try {
        await page.goto(`${S.origin}/franchises`);
        await waitView(page);
        const card = page.locator('.fr-card', { hasText: 'Halo' });
        assert.match(await card.innerText(), /2 of 8 main games played/);
        assert.equal(await card.locator('.sp-steps i').count(), 8, 'a step for each main game');
        const { pick } = (await S.ok('/franchises')).items.find((f) => f.id === 'halo');
        assert.ok((await card.locator('.sl-next').innerText()).endsWith(pick.title.replace(/^Halo: /, '')), 'what its page suggests first');
        await page.locator('[data-sort="close"]').click();
        assert.equal(await page.locator('[data-sort="close"]').getAttribute('aria-checked'), 'true');
        assert.equal(await page.locator('[role="radio"][aria-pressed]').count(), 0, 'a choice is told as one, not as pressed too');
        const wide = await overflow(page, viewport.width);
        assert.ok(wide.doc <= wide.client, JSON.stringify(wide));
        await card.click();
        await page.waitForURL(/\/legend\/series\/halo$/);
        await waitView(page);
        assert.equal((await page.locator('#view h1').innerText()).trim(), 'Halo');
        // the top: a step for each main game, two of them played
        assert.equal(await page.locator('.sp-steps li').count(), 8);
        assert.equal(await page.locator('.sp-steps li:is(.s-played, .s-playing, .s-finished)').count(), 2);
        // its map: who is in which game, in the story's order
        assert.equal((await page.locator('#sp-map h2').innerText()).trim(), 'Whose war you fought');
        assert.match(await page.locator('#sp-map tbody tr').first().innerText(), /Master Chief[\s\S]*2 of 6/);
        // its games as covers: a remaster is with its original, one tap from it
        const wall = page.locator('.sp-wall .sp-t');
        assert.equal(await wall.filter({ hasText: 'Combat Evolved Anniversary' }).count(), 0);
        await page.locator('[data-versions]').first().click();
        const vs = page.locator('.modal .fr-item');
        assert.match((await vs.allInnerTexts()).join(' '), /Halo: Combat Evolved Anniversary[\s\S]*Halo: Campaign Evolved/);
        await page.locator('.modal [data-add-game]').first().click();
        const fromSheet = page.locator('.modal', { hasText: 'Add a game' });
        await fromSheet.waitFor();
        assert.match(await fromSheet.locator('#ag-title').inputValue(), /^Halo: Combat Evolved \(2001\)$/);
        await page.keyboard.press('Escape');
        await fromSheet.waitFor({ state: 'detached' });
        assert.equal(await page.locator('.sp-wall a.sp-t[href="/game/' + id.h5 + '"]').count(), 1, 'a game you have opens its page');
        // as a list: every entry on a row of its own
        await page.locator('[data-view="list"]').click();
        assert.match(page.url(), /view=list/);
        const rows = page.locator('#fr-items .fr-item');
        assert.deepEqual((await rows.locator('.fr-year').allInnerTexts()).slice(0, 3), ['2001', '2004', '2007']);
        assert.match(await rows.filter({ hasText: 'Halo 3:' }).first().innerText(), /Not in your library/, 'ODST: not owned');
        // a game not in your library is one tap from it: Add opens Add a game with its title and year
        const odst = rows.filter({ hasText: 'Halo 3: ODST' }).first();
        await odst.locator('[data-add-game]').click();
        const ag = page.locator('.modal', { hasText: 'Add a game' });
        await ag.waitFor();
        assert.match(await ag.locator('#ag-title').inputValue(), /^Halo 3: ODST \(2009\)$/);
        await page.keyboard.press('Escape');
        await ag.waitFor({ state: 'detached' });
        assert.equal(await rows.filter({ hasText: 'Halo 5: Guardians' }).locator('[data-add-game]').count(), 0, 'a game you own has no Add');
        assert.equal(await rows.filter({ hasText: 'Halo 5: Guardians' }).locator('a').getAttribute('href'), `/game/${id.h5}`);
        // what to play next, each with its reason: the line played most, whose newest game is Infinite
        assert.match(await page.locator('#sp-next').innerText(), /Master Chief: 2 of 6 played[\s\S]*/);
        assert.match(await page.locator('#sp-next').innerText(), /Halo Infinite/);
        // eras: each one heading its games in release order
        assert.deepEqual(await page.locator('#fr-items .fr-era-h b').allInnerTexts(), ['Bungie', '343 Industries', 'Halo Studios']);
        // a remaster says what it is a version of; the original lists its versions
        const row = (t) => rows.filter({ has: page.locator('.ttl', { hasText: new RegExp(`^${t}$`) }) });
        assert.match(await row('Halo: Combat Evolved Anniversary').innerText(), /Remaster of Halo: Combat Evolved \(2001\)/);
        assert.match(await row('Halo 2').innerText(), /Remastered as Halo 2: Anniversary \(2014\)/);
        await page.locator('[data-order="story"]').click();
        assert.equal((await rows.first().locator('.ttl').innerText()).trim(), 'Halo Wars');
        const o = await overflow(page, viewport.width);
        assert.ok(o.doc <= o.client, `no horizontal overflow: ${JSON.stringify(o)}`);
        clean(h);
      } finally { await h.close(); }
    });
  }

  test('Legends: the career, the series found, a series told as a story; the old series address still opens it', async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/legends`);
      await waitView(page);
      assert.equal((await page.locator('#view h1').innerText()).trim(), 'Legends');
      assert.match(await page.locator('.lg-career').innerText(), /across 2 games/);
      // (platforms are consoles: Halo 3 on the 360 and Halo 5 on the Series X are two, so the section shows)
      assert.deepEqual(await page.locator('.lg-sec h2').allInnerTexts(), ['Your eras', 'Series', 'Console generations', 'Trends', 'Makers', 'Platforms']);
      assert.equal(await page.locator('.side-nav a.active').innerText(), 'You');
      assert.equal(await page.locator('#view .subnav a[aria-current="page"]').innerText(), 'Legends');
      await page.locator('#lg-series .fr-card', { hasText: 'Halo' }).click();
      await page.waitForURL(/\/legend\/series\/halo$/);
      await waitView(page);
      // (the chapter heads are set in small capitals: read the text, not how it is drawn)
      assert.deepEqual(await page.locator('.lg-ch h3').allTextContents(), ['Where it began', 'The peak', 'What defined it', 'How far it went', 'Where you stand', 'Where it stands']);
      assert.match(await page.locator('.lg-ch[data-ch="began"] p').innerText(), /^The series began in 2001\. You arrived on .+ with Halo 3, \d+ years in\.$/);
      assert.equal(await page.locator('.lg-ch[data-ch="defined"] a').first().getAttribute('href'), `/game/${id.h3}`);
      assert.equal(await page.locator('#lg-series .sp-wall .sp-t').count() > 8, true, 'the series, game by game, under its story');
      await page.goto(`${S.origin}/franchise/halo`);
      await waitView(page);
      assert.equal((await page.locator('#view h1').innerText()).trim(), 'Halo');
      await page.goto(`${S.origin}/legend/trend/space-marines`);
      await waitView(page);
      assert.equal((await page.locator('#view h1').innerText()).trim(), 'When space marines were cool');
      clean(h);
    } finally { await h.close(); }
  });

  test('an era of your own: added from the page, told from what you played then, removed', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE_SMALL });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/legends`);
      await waitView(page);
      await page.locator('[data-era-add]').first().click();
      const m = page.locator('.modal', { hasText: 'Add an era' });
      await m.locator('[name=name]').fill('These weeks');
      const now = new Date(); const from = new Date(now.getFullYear(), now.getMonth() - 2, 1);
      await m.locator('[name=fm]').selectOption(String(from.getMonth() + 1));
      await m.locator('[name=fy]').selectOption(String(from.getFullYear()));
      await m.locator('[name=ongoing]').check();
      await m.locator('#era-save').click();
      await page.waitForURL(/\/legend\/era\/1$/);
      await waitView(page);
      assert.equal((await page.locator('#view h1').innerText()).trim(), 'These weeks');
      assert.match(await page.locator('.lg-ch[data-ch="defined"] p').innerText(), /^Halo 3 is the heart of it: 5 hours, 71% of the total\. Then Halo 5: Guardians \(2 hours\)\.$/);
      assert.equal(await page.locator('#lg-games .item').count(), 2);
      const o = await overflow(page, PHONE_SMALL.width);
      assert.ok(o.doc <= o.client, `fits a 360px phone: ${JSON.stringify(o)}`);
      await page.goto(`${S.origin}/legends`);
      await waitView(page);
      assert.match(await page.locator('#lg-eras .fr-card').innerText(), /These weeks/);
      await page.locator('#lg-eras .fr-card').click();
      await waitView(page);
      await page.locator('#lg-del').click();
      await page.locator('.modal button', { hasText: 'Remove' }).click();
      await page.waitForURL(/\/legends$/);
      await waitView(page);
      assert.equal(await page.locator('#lg-eras .fr-card').count(), 0);
      assert.deepEqual((await S.ok('/legends')).eras, []);
      clean(h);
    } finally { await h.close(); }
  });

  test('every kind of map fits a phone and is drawn; a game page opens its line of the series', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE_SMALL });
    const { page } = h;
    try {
      for (const [series, mark] of [['zelda', '.sp-tree .r-branch'], ['super-mario', '.sp-lanes .sp-row'], ['final-fantasy', '.sp-num'], ['resident-evil', '.sp-grid tbody tr'], ['assassins-creed', '.k-rail .sp-row'], ['madden-nfl', '.sp-wall li']]) {
        await page.goto(`${S.origin}/legend/series/${series}`);
        await waitView(page);
        assert.ok(await page.locator(mark).count() >= 3, `${series}: ${mark}`);
        const o = await overflow(page, PHONE_SMALL.width);
        assert.ok(o.doc <= o.client, `${series} fits a 360px phone: ${JSON.stringify(o)}`);
        assert.deepEqual(await labelViolations(page), [], `${series}: every control is named`);
      }
      await page.goto(`${S.origin}/legend/series/halo?line=0`);
      await waitView(page);
      assert.match(await page.locator('.fr-line-on').innerText(), /^Master Chief only/);
      assert.equal(await page.locator('.sp-wall .sp-t').count(), 6);
      await page.locator('[data-line-off]').click();
      assert.ok(await page.locator('.sp-wall .sp-t').count() > 6);
      clean(h);
    } finally { await h.close(); }
  });

  test('your life with a series: when you played each game, and your hours as covers, filling their box', async () => {
    const game = async (title, year, minutes, daysAgo) => {
      const g = (await S.ok('/games', { method: 'POST', body: { title } })).id;
      S.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, 0)").run(g, 7000 + g, title, Date.UTC(year, 5, 1));
      await S.ok('/sessions', { method: 'POST', body: { game_id: g, minutes, ended_at: ago(daysAgo) } });
      return g;
    };
    const re5 = await game('Resident Evil 5', 2009, 400, 30);
    await game('Resident Evil 6', 2012, 200, 20);
    await game('Resident Evil Village', 2021, 100, 10);
    for (const viewport of [PHONE_SMALL, DESKTOP]) {
      const h = await openPage(browser, S.origin, { viewport });
      const { page } = h;
      try {
        await page.goto(`${S.origin}/legend/series/resident-evil`);
        await waitView(page);
        assert.match(await page.locator('.sp-there').innerText(), /You came to each of them later\. (Resident Evil )?5 waited longest: \d+ years\./);
        assert.equal(await page.locator('.chart.there .ln').count(), 3);
        assert.match(await page.locator('.chart.there .ln[data-href="/game/' + re5 + '"]').getAttribute('data-tip'), /years after it came out/);
        const share = await page.locator('.sp-mosaic').evaluate((el) => {
          const area = (e) => { const r = e.getBoundingClientRect(); return r.width * r.height; };
          return [...el.children].map((li) => Math.round((area(li) / area(el)) * 100));
        });
        assert.deepEqual(share, [57, 29, 14], 'each box its share of the hours, and no gap');
        const o = await overflow(page, viewport.width);
        assert.ok(o.doc <= o.client, JSON.stringify(o));
        assert.deepEqual(await labelViolations(page), []);
        await page.locator('.sp-mosaic a').first().click();
        await page.waitForURL(`**/game/${re5}`);
        clean(h);
      } finally { await h.close(); }
    }
    // two games of Halo are too few for a picture
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    try {
      await h.page.goto(`${S.origin}/legend/series/halo`);
      await waitView(h.page);
      assert.equal(await h.page.locator('.sp-you').count(), 0);
    } finally { await h.close(); }
  });

  test('launch day in the picture: an achievement of that day counts, though the hours on record start years later', async () => {
    const game = async (title, [y, m, d], unlocked, playedOn) => {
      const g = (await S.ok('/games', { method: 'POST', body: { title } })).id;
      S.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, 0)").run(g, 8000 + g, title, Date.UTC(y, m - 1, d));
      await S.ok('/sessions', { method: 'POST', body: { game_id: g, minutes: 90, ended_at: playedOn } });
      if (unlocked) S.db.prepare("INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES ((SELECT id FROM entries WHERE game_id = ?), 'a', 'First', 1, ?, 0, 0)").run(g, unlocked);
      return g;
    };
    const at = (y, m, d) => new Date(y, m - 1, d, 20).getTime();
    const late = await game('Uncharted 2: Among Thieves', [2009, 10, 13], at(2009, 10, 13), at(2020, 3, 3));
    const eve = await game("Uncharted 4: A Thief's End", [2016, 1, 1], null, at(2015, 12, 31)); // (a release moved to New Year's Day)
    await game("Uncharted 3: Drake's Deception", [2011, 11, 1], null, at(2014, 5, 5));
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/legend/series/uncharted`);
      await waitView(page);
      assert.equal(await page.locator('.chart.there .ln').count(), 3);
      const tip = (g) => page.locator(`.chart.there .ln[data-href="/game/${g}"]`).getAttribute('data-tip');
      assert.match(await tip(late), /played in 2009, on launch day/);
      assert.match(await tip(eve), /played in 2016, on launch day/);
      assert.match(await page.locator('.sp-there').innerText(), /You played 2 of 3 the year they came out, each on launch day\./);
      await page.goto(`${S.origin}/franchises`);
      await waitView(page);
      const badge = page.locator('.fr-card[href="/legend/series/uncharted"] .sl-star');
      assert.equal((await badge.innerText()).trim(), '2 on launch day');
      assert.equal(await badge.locator('svg.ic-inline').getAttribute('aria-hidden'), 'true');
      clean(h);
    } finally { await h.close(); }
  });

  test('a re-release of a game you knew before it came out is drawn from the year of the original', async () => {
    const game = async (title, year, playedOn) => {
      const g = (await S.ok('/games', { method: 'POST', body: { title } })).id;
      S.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, 0)").run(g, 8500 + g, title, Date.UTC(year, 5, 1));
      await S.ok('/sessions', { method: 'POST', body: { game_id: g, minutes: 120, ended_at: playedOn } });
      return g;
    };
    const first = await game('Banjo-Kazooie', 2008, new Date(1998, 6, 5, 20).getTime());
    await game('Banjo-Tooie', 2009, new Date(2010, 3, 5, 20).getTime());
    await game('Banjo-Kazooie: Nuts & Bolts', 2008, new Date(2009, 3, 5, 20).getTime());
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    try {
      await h.page.goto(`${S.origin}/legend/series/banjo-kazooie`);
      await waitView(h.page);
      assert.equal(await h.page.locator('.chart.there .ln').count(), 3);
      assert.match(await h.page.locator(`.chart.there .ln[data-href="/game/${first}"]`).getAttribute('data-tip'), /1998.*the year it came out/);
      clean(h);
    } finally { await h.close(); }
  });

  test('the game page: its place in the series and the main games either side', async () => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP });
    try {
      await h.page.goto(`${S.origin}/game/${id.h5}`);
      await waitView(h.page);
      const c = h.page.locator('#g-franchise');
      assert.match(await c.innerText(), /The 7th of its 8 main games, released 2015/);
      assert.match(await c.innerText(), /343 Industries era \(2011–2021\)/);
      assert.match(await c.innerText(), /Halo 4[\s\S]*Halo Infinite/);
      assert.equal(await c.locator('a[href="/legend/series/halo"]').count(), 1);
      clean(h);
    } finally { await h.close(); }
  });

  test('Back returns to the list as you left it; a search needs no accents and knows the other names of a series; a name with no spaces stays on the page', async () => {
    for (const t of ['Pokémon Red', 'Final Fantasy VII', 'Doom', 'Portal 2', 'Hades', 'Diablo III', 'Tekken 7', 'Gears of War', 'Fallout 4', 'Far Cry 3', 'Assassin’s Creed II', 'Grand Theft Auto V']) await S.ok('/games', { method: 'POST', body: { title: t } });
    const long = (await S.ok('/games', { method: 'POST', body: { title: `Halo Wars ${'W'.repeat(90)}` } })).id;
    // (the first of it played is named at the top of its page)
    await S.ok('/sessions', { method: 'POST', body: { game_id: long, minutes: 30, ended_at: ago(400) } });
    const h = await openPage(browser, S.origin, { viewport: PHONE_SMALL });
    const { page } = h;
    try {
      await page.goto(`${S.origin}/legends/series`);
      await waitView(page);
      await page.locator('#fr-q').fill('pokemon');
      assert.deepEqual(await page.locator('.sl-card .ttl').allInnerTexts(), ['Pokémon']);
      await page.locator('#fr-q').fill('assassins');
      assert.equal(await page.locator('.sl-card .ttl', { hasText: /Assassin.s Creed/ }).count(), 1, 'nor its apostrophe');
      await page.locator('#fr-q').fill('gta');
      assert.deepEqual(await page.locator('#fr-list .ttl').allInnerTexts(), ['Grand Theft Auto'], 'nor the name it has in full');
      await page.locator('#fr-q').fill('');
      await page.locator('[data-sort="close"]').click();
      const names = await page.locator('.sl-card .ttl').allInnerTexts();
      const last = page.locator('.sl-card').last();
      await last.scrollIntoViewIfNeeded();
      const y = await page.evaluate(() => window.scrollY);
      assert.ok(y > 300, `far enough down to tell: ${y}`);
      await last.click();
      await page.waitForURL(/\/legend\/series\//);
      await waitView(page);
      await page.goBack();
      await page.locator('.sl-card').first().waitFor();
      assert.equal(await page.locator('[data-sort="close"]').getAttribute('aria-checked'), 'true');
      assert.deepEqual(await page.locator('.sl-card .ttl').allInnerTexts(), names);
      await page.waitForFunction((was) => Math.abs(window.scrollY - was) < 5, y);
      await page.goto(`${S.origin}/legend/series/halo`);
      await waitView(page);
      const o = await overflow(page, PHONE_SMALL.width);
      assert.ok(o.doc <= o.client, JSON.stringify(o));
      // the same from a game at the foot of a series' page
      const game = page.locator('#lg-series a.sp-t').last();
      await game.scrollIntoViewIfNeeded();
      const deep = await page.evaluate(() => window.scrollY);
      assert.ok(deep > 1000, String(deep));
      await game.click();
      await page.waitForURL(/\/game\//);
      await waitView(page);
      await page.goBack();
      await page.waitForURL(/\/legend\/series\/halo/);
      await page.waitForFunction((was) => Math.abs(window.scrollY - was) < 5, deep);
      clean(h);
    } finally { await h.close(); }
  });

  test('the largest text sizes: nothing at the top is cut off, and every game has its name beside its cover', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE_SMALL });
    const { page } = h;
    try {
      for (const id of ['halo', 'zelda', 'final-fantasy']) {
        for (const size of ['28px', '53px']) {
          await page.goto(`${S.origin}/legend/series/${id}`);
          await waitView(page);
          await page.evaluate((v) => { document.documentElement.style.fontSize = v; window.dispatchEvent(new Event('resize')); }, size);
          await page.locator('html.big-type').waitFor();
          const out = await page.evaluate(() => {
            const hero = document.querySelector('.sp-hero').getBoundingClientRect();
            const cut = [...document.querySelectorAll('.sp-hero :is(h1, p, dt, dd, .eyebrow, .badge)')].filter((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().right > hero.right; }).map((e) => e.textContent);
            const unnamed = [...document.querySelectorAll('.sp-wall .sp-t')].filter((e) => !e.querySelector('.sp-cap')?.getClientRects().length).length;
            const row = document.querySelector('.sp-grid tbody th');
            return { cut, unnamed, row: row ? row.offsetWidth / row.closest('.sp-grid-w').clientWidth : 0 };
          });
          assert.deepEqual(out.cut, [], `${id} at ${size}`);
          assert.equal(out.unnamed, 0, `${id} at ${size}`);
          assert.ok(out.row < 0.6, `the names of the rows leave room for the games: ${id} at ${size}, ${out.row}`);
        }
      }
      clean(h);
    } finally { await h.close(); }
  });
});
