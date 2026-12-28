// Vestigo web UI, end to end: the Checkup (Tidy up). The page counts what can be filled in and what
// may be wrong. Date suggestions start unchecked. Applying a selection changes
// only the chosen games, and one Undo takes the batch back. A game's checkup
// shows what Vestigo knows and its suggestion; a finding's "This is right" keeps the game out.
// Desktop and phone, server and the iPhone's own engine, no page errors, nothing wider than the screen.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-checkup.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, overflow, toast, PHONE, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser; let guard;
before(async () => { if (skipReason) return; guard = installFetchGuard(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); guard?.restore(); });

async function library(S) {
  const acc = await S.ok('/accounts', { method: 'POST', body: { platform: 'custom', name: 'PlayStation-like', config: {} } });
  const ago = Date.now() - 40 * 86_400_000;
  const first = new Date(2024, 5, 20, 21).getTime();
  await S.ok(`/accounts/${acc.id}/report`, { method: 'POST', body: { games: [
    { id: 'sm2', title: 'Spider-Man 2', playtime_minutes: 1900, first_played_at: first, last_played_at: ago },
    { id: 'gow', title: 'God of War', playtime_minutes: 1500, first_played_at: new Date(2025, 4, 10, 12).getTime(), last_played_at: ago },
    { id: 'sdv', title: 'Stardew Valley', playtime_minutes: 9000, last_played_at: ago },
    { id: 'ow', title: 'Outer Wilds', playtime_minutes: 0 },
  ] } });
  const id = (t) => S.db.prepare('SELECT game_id FROM entries WHERE title = ?').get(t).game_id;
  const ids = { sm2: id('Spider-Man 2'), gow: id('God of War'), sdv: id('Stardew Valley'), ow: id('Outer Wilds') };
  await S.ok(`/games/${ids.ow}`, { method: 'PATCH', body: { status: 'beaten' } });
  return ids;
}

for (const runtime of ['server', 'ios']) {
  describe(`Vestigo web UI, the Checkup (${runtime})`, UI, () => {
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
    const started = (g) => S.db.prepare('SELECT started_on FROM games WHERE id = ?').get(g).started_on;

    test('Checkup lists the fills and findings; start dates require a selection and support one Undo', async () => {
      const h = await visit('/librarian');
      await h.page.locator('#lr-checkup').click();
      await h.page.locator('h1', { hasText: 'Fill in dates and statuses' }).waitFor();
      const { page } = h;
      try {
        assert.equal(await page.locator('h1').textContent(), 'Fill in dates and statuses');
        assert.match(await page.locator('.tidy-quick', { hasText: 'Review start dates' }).textContent(), /Review 2/);
        assert.match(await page.locator('.fix-item', { hasText: 'Finished, but no play at all' }).textContent(), /Outer Wilds/);
        await page.locator('button[data-quick="start-dates"]').click();
        await waitView(page);
        await page.locator('h1', { hasText: 'Review start dates' }).waitFor();
        assert.equal(await page.locator('[data-group="sure"] .tidy-pick input:checked').count(), 0, 'even dates from a platform wait for a choice');
        assert.equal(await page.locator('[data-group="likely"] .tidy-pick input:checked').count(), 0, 'likely ones never do');
        assert.equal(await page.locator('#tidy-go').isVisible(),false);
        await page.getByRole('button',{name:'Select page',exact:true}).click();
        assert.equal(await page.locator('.tidy-pick input:checked').count(),2);
        await page.locator('.tidy-pick', { hasText: 'God of War' }).locator('input').uncheck();
        assert.equal(await page.locator('#tidy-say').textContent(),'Spider-Man 2');
        assert.match(await page.locator('#tidy-go').textContent(), /Add 1 start date/);
        await page.locator('#tidy-go').click();
        await toast(page, 'Added 1 start date');
        assert.equal(started(id.sm2), '2024-06-20');
        assert.equal(started(id.gow), null, 'unticked: left alone');
        assert.equal(started(id.sdv), null, 'likely: left alone');
        await page.locator('.toast button', { hasText: 'Undo' }).click();
        await toast(page, 'Undone');
        assert.equal(started(id.sm2), null, 'Undo takes it back');
        { const o = await overflow(page); assert.ok(o.doc <= o.client && !o.culprit, JSON.stringify(o)); }
        clean(h);
      } finally { await h.close(); }
    });

    test('a game\'s checkup, from the game page ⋯ menu; a finding marked right; phone fits', async () => {
      const h = await visit(`/game/${id.gow}`, PHONE);
      const { page } = h;
      try {
        await page.locator('#g-more').click();
        await page.locator('#g-checkup').click();
        await waitView(page);
        await page.locator('h2', { hasText: 'What Vestigo knows' }).waitFor();
        assert.match(await page.locator('.tidy-facts').textContent(), /First played/);
        assert.match(await page.locator('.tidy-todo', { hasText: 'Add a start date' }).textContent(), /May 2025|2025/);
        { const o = await overflow(page); assert.ok(o.doc <= o.client && !o.culprit, JSON.stringify(o)); }
        await page.goto(`${S.origin}/tidy/check/finished-no-play`);
        await waitView(page);
        await page.locator('.tidy-finding', { hasText: 'Outer Wilds' }).locator('[data-act="right"]').click();
        await toast(page, 'marked as right');
        await page.locator('.tidy-finding', { hasText: 'Outer Wilds' }).waitFor({ state: 'detached' });
        { const o = await overflow(page); assert.ok(o.doc <= o.client && !o.culprit, JSON.stringify(o)); }
        clean(h);
      } finally { await h.close(); }
    });

    test('more suggestions than one page: every one a platform recorded is chosen in one press, over all pages, and one Undo takes them back', async () => {
      const acc = await S.ok('/accounts', { method: 'POST', body: { platform: 'custom', name: 'Many games', config: {} } });
      const day = (i) => new Date(2023, 0, 1 + i, 20).getTime();
      await S.ok(`/accounts/${acc.id}/report`, { method: 'POST', body: { games: Array.from({ length: 30 }, (_, i) => (
        { id: `many${i}`, title: `Harbour Tale ${String(i + 1).padStart(2, '0')}`, playtime_minutes: 600, first_played_at: day(i), last_played_at: day(i + 60) })) } });
      const dated = () => S.db.prepare("SELECT COUNT(*) n FROM games WHERE title LIKE 'Harbour Tale%' AND started_on IS NOT NULL").get().n;
      const h = await visit('/librarian/checkup/check/start-dates', PHONE);
      const { page } = h;
      try {
        const every = page.locator('[data-every]');
        const n = Number((await every.textContent()).match(/\d+/)[0]);
        assert.ok(n >= 30, await every.textContent());
        await every.click();
        assert.match(await page.locator('#tidy-go').textContent(), new RegExp(`Add ${n} start dates`));
        { const o = await overflow(page); assert.ok(o.doc <= o.client && !o.culprit, JSON.stringify(o)); }
        await page.locator('#tidy-go').click();
        await toast(page, `Added ${n} start dates`);
        assert.equal(dated(), 30);
        assert.equal(started(id.sdv), null, 'a likely date is not part of it');
        await page.locator('.toast button', { hasText: 'Undo' }).click();
        await toast(page, 'Undone');
        assert.equal(dated(), 0);
        clean(h);
      } finally { await h.close(); }
    });
  });
}
