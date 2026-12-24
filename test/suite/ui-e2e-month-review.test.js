// Month in review (/wrapped/2025-05): its figures, moving between months, the ways in, the picture, and a phone.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil, overflow, labelViolations, sampleContrasts, PHONE } from './helpers/ui-e2e-harness.js';

describe('Vestigo web UI, month in review', { skip: skipReason || false }, () => {
  let S; let browser; let guard;
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    const ids = [];
    for (const title of ['Alpha Quest', 'Beta Racer', 'Gamma Tactics: The Very Long Subtitle Edition']) { const g = await S.ok('/games', { method: 'POST', body: { title } }); ids.push(g.id ?? g.game?.id); }
    const play = (i, day, minutes) => S.ok('/sessions', { method: 'POST', body: { game_id: ids[i], started_at: new Date(`${day}T14:00:00`).getTime(), minutes } });
    await play(0, '2025-03-10', 100);
    await play(0, '2025-05-01', 60); await play(1, '2025-05-02', 240); await play(1, '2025-05-03', 30); await play(2, '2025-05-17', 125);
    await play(0, '2025-06-08', 45);
    await S.ok(`/games/${ids[1]}/dates`, { method: 'PATCH', body: { beaten_on: '2025-05-17' } });
  });
  after(async () => { S?.close(); await browser?.close(); guard?.restore(); });
  const clean = (h) => { assert.deepEqual(h.rec.pageErrors, []); assert.deepEqual(h.unexpectedConsole([]), []); };

  test('the figures, the calendar and the months beside it', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      await page.goto(`${S.origin}/wrapped/2025-05`);
      await waitView(page);
      assert.equal(await page.locator('#view h1').innerText(), 'May 2025 in review');
      assert.equal(await page.title(), 'May 2025 in review · Vestigo');
      assert.equal(await page.locator('.wcard.g1 .big').innerText(), '7h 35m');
      assert.match(await page.locator('.wcard.g2').innerText(), /Game of the month\s+Beta Racer/);
      assert.match(await page.locator('.wcard.g3').innerText(), /3 days/);
      assert.equal(await page.locator('.wr-cal i').count(), 31);
      assert.equal(await page.locator('.wr-cal i[class]:not([class=""])').count(), 4, 'four days with play');
      assert.match(await page.locator('.wr-cal i.l4').getAttribute('title'), /May 2: 4h/);
      assert.match(await page.locator('#wr-finished').innerText(), /Beta Racer/);
      // April had no play: Back steps to March
      await page.locator('.wr-years a[href="/wrapped/2025-03"]').click();
      await waitUntil(async () => (await page.locator('#view h1').innerText()) === 'March 2025 in review', { message: 'March' });
      await waitView(page);
      await page.locator('.wr-years a[href="/wrapped/2025-05"]').click();
      await waitUntil(async () => (await page.locator('#view h1').innerText()) === 'May 2025 in review', { message: 'May again' });
      clean(h);
    } finally { await h.close(); }
  });

  test('a year without play yet, as on January 1: its title stays on one line, on a phone and beside the controls', async () => {
    for (const viewport of [{ width: 320, height: 640 }, PHONE, { width: 700, height: 900 }, { width: 1280, height: 900 }]) {
      const h = await openPage(browser, S.origin, { viewport });
      const { page } = h;
      try {
        await page.goto(`${S.origin}/wrapped/2024`);
        await waitView(page);
        assert.match(await page.locator('#view .empty').innerText(), /No (dated )?play in 2024/);
        const lines = await page.locator('#view h1').evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
        assert.equal(lines, 1, `at ${viewport.width} wide`);
        assert.equal((await overflow(page)).culprit ?? null, null);
        clean(h);
      } finally { await h.close(); }
    }
  });

  test('the first days of January: Year in review is the year just over, offered on Today when it has play', async () => {
    // (this library has play in 2025 only)
    for (const [day, year, offered] of [['2026-01-01T00:10:00', 2025, true], ['2025-12-20T18:00:00', 2025, true], ['2027-01-05T12:00:00', 2025, false], ['2024-12-20T12:00:00', 2025, false]]) {
      const h = await openPage(browser, S.origin, { viewport: PHONE });
      const { page } = h;
      try {
        await page.clock.setFixedTime(new Date(day));
        await page.goto(`${S.origin}/`);
        await waitView(page);
        await h.settle();
        assert.deepEqual(await page.locator('#view .dash-year').allInnerTexts(), offered ? [`Your ${year} in review is ready`] : [], day);
        await page.goto(`${S.origin}/you`);
        await waitView(page);
        await h.settle();
        assert.deepEqual([...new Set(await page.locator('a[href^="/wrapped/2"]').evaluateAll((all) => all.map((a) => a.getAttribute('href'))))].filter((x) => !/-/.test(x)), [`/wrapped/${year}`], day);
        // a page that doesn't ask itself, with its tabs drawn before the answer is in
        await page.route('**/api/v1/stats/years?played=true', async (r) => { await new Promise((ok) => setTimeout(ok, 700)); await r.continue(); });
        await page.goto(`${S.origin}/insights`);
        await waitView(page);
        await waitUntil(async () => (await page.locator('.subnav a[href^="/wrapped/"]').getAttribute('href')) === `/wrapped/${year}`, { message: `the tab above Insights, ${day}` });
        await page.goto(`${S.origin}/wrapped`);
        await waitView(page);
        assert.equal(new URL(page.url()).pathname, `/wrapped/${year}`, day);
        clean(h);
      } finally { await h.close(); }
    }
  });

  test('January, with the first play of the new year: last year stays the one offered, the new one is told as just begun', async () => {
    const own = await startApp();
    const g = await own.ok('/games', { method: 'POST', body: { title: 'Alpha Quest' } });
    const play = (day, minutes) => own.ok('/sessions', { method: 'POST', body: { game_id: g.id ?? g.game?.id, started_at: new Date(`${day}T14:00:00`).getTime(), minutes } });
    await play('2024-11-02', 90); await play('2025-03-10', 100); await play('2025-11-10', 200);
    const h = await openPage(browser, own.origin, { viewport: PHONE });
    const { page } = h;
    const go = async (path) => { await page.goto(`${own.origin}${path}`); await waitView(page); await h.settle(); };
    const view = page.locator('#view');
    try {
      // looked at in December, the review is offered once more when the year is whole
      await page.clock.setFixedTime(new Date('2025-12-30T12:00:00'));
      await go('/wrapped/2025');
      assert.match(await view.innerText(), /Game of the year/);
      await go('/');
      assert.equal(await page.locator('#view .dash-year').count(), 0);

      await page.clock.setFixedTime(new Date('2026-01-01T00:10:00'));
      await go('/');
      assert.deepEqual(await page.locator('#view .dash-year').allInnerTexts(), ['Your 2025 in review is ready']);
      await go('/wrapped/2026');
      assert.match(await view.innerText(), /2026 has just begun/);
      assert.doesNotMatch(await view.innerText(), /Date old games/);
      assert.equal(await page.locator('#view .empty a.primary').getAttribute('href'), '/wrapped/2025');
      await page.locator('#wr-add').click();
      await page.getByRole('dialog').waitFor();

      await play('2026-01-02', 45);
      await page.clock.setFixedTime(new Date('2026-01-03T12:00:00'));
      await go('/you');
      assert.match(await page.locator('#view a[href="/wrapped/2025"]:not(.subnav a)').innerText(), /The trail you left in 2025/);
      await go('/wrapped');
      assert.equal(new URL(page.url()).pathname, '/wrapped/2025');
      assert.match(await view.innerText(), /started fresh in 2025/);
      assert.match(await view.innerText(), /Biggest day: November 10 \(/);
      await go('/');
      assert.equal(await page.locator('#view .dash-year').count(), 0, 'read once it was whole');
      await go('/wrapped/2026');
      const text = await view.innerText();
      assert.match(text, /The trail so far in 2026: 45m/);
      assert.match(text, /Most played so far/);
      assert.doesNotMatch(text, /Game of the year|Best month|The reigns of/);
      assert.equal(await page.locator('#view .wr-head a.link').getAttribute('href'), '/wrapped/2025');
      assert.equal((await overflow(page, PHONE.width)).culprit ?? null, null);

      await page.clock.setFixedTime(new Date('2026-02-01T12:00:00'));
      await go('/wrapped');
      assert.equal(new URL(page.url()).pathname, '/wrapped/2026', 'from February on, this year');

      // New Year's Eve here, and the server (in another time zone) already has play in the year to come
      await page.clock.setFixedTime(new Date('2025-12-31T21:00:00'));
      await go('/wrapped');
      assert.equal(new URL(page.url()).pathname, '/wrapped/2025');
      clean(h);
    } finally { await h.close(); own.close(); }
  });

  test('the ways in: a year lists its months, You opens the last full one, a month to come opens the latest', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      await page.goto(`${S.origin}/wrapped/2025`);
      await waitView(page);
      assert.deepEqual(await page.locator('.wr-mlinks a').allInnerTexts(), ['Mar', 'May', 'Jun']);
      await page.locator('.wr-mlinks a').nth(1).click();
      await waitUntil(() => new URL(page.url()).pathname === '/wrapped/2025-05', { message: 'May' });
      await waitView(page);
      await page.goto(`${S.origin}/you`);
      await waitView(page);
      await page.locator('a[href="/wrapped/month"]').click();
      await waitUntil(() => new URL(page.url()).pathname === '/wrapped/2025-06', { message: 'the last month with play' });
      await page.goto(`${S.origin}/wrapped/2099-01`);
      await waitView(page);
      assert.equal(new URL(page.url()).pathname, '/wrapped/2025-06');
      await page.goto(`${S.origin}/wrapped/2025-04`);
      await waitView(page);
      assert.match(await page.locator('#view .empty').innerText(), /No play in April 2025/);
      clean(h);
    } finally { await h.close(); }
  });

  test('Share makes a picture', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      await page.goto(`${S.origin}/wrapped/2025-05`);
      await waitView(page);
      const [d] = await Promise.all([page.waitForEvent('download'), page.locator('[data-share]').click()]);
      assert.equal(d.suggestedFilename(), 'my-may-2025-in-games.png');
      if (process.env.SHOTS) await d.saveAs(`${process.env.SHOTS}/share.png`);
      clean(h);
    } finally { await h.close(); }
  });

  for (const colorScheme of ['dark', 'light']) {
    test(`on a phone, ${colorScheme}: nothing runs off the side, everything has a name, the calendar can be read`, async () => {
      const h = await openPage(browser, S.origin, { viewport: PHONE, colorScheme });
      const { page } = h;
      try {
        await page.goto(`${S.origin}/wrapped/2025-05`);
        await waitView(page);
        assert.equal((await overflow(page, PHONE.width)).culprit, null);
        assert.deepEqual(await labelViolations(page), []);
        const specs = ['.wr-cal i.l1', '.wr-cal i.l3', '.wr-cal i.l4', '.wr-cal i:not(.l1):not(.l2):not(.l3):not(.l4)'].map((sel) => ({ sel }));
        const got = await sampleContrasts(page, specs);
        got.forEach((x, i) => assert.ok((x?.ratio ?? x) >= 4.5, `${specs[i].sel} ${JSON.stringify(x)}`));
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/phone-${colorScheme}.png`, fullPage: true });
        clean(h);
      } finally { await h.close(); }
    });
  }

  test('a month with no play offers to add some', async () => {
    const h = await openPage(browser, S.origin, {});
    const { page } = h;
    try {
      await page.goto(`${S.origin}/wrapped/2025-04`);
      await waitView(page);
      await page.getByText('No play in April 2025').waitFor();
      await page.locator('#wr-add').click();
      await page.getByRole('dialog').waitFor();
      assert.match(await page.getByRole('dialog').innerText(), /Add play/);
      clean(h);
    } finally { await h.close(); }
  });
});
