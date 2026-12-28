// What you came for comes first: your games in Library, the review in Check hours, and a trophy list
// that opens year by year instead of running for twenty screens.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-games-first.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const PHONE = { width: 390, height: 844 };
const DESK = { width: 1280, height: 900 };
let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

async function visit(path, viewport, ready) {
  const h = await openPage(browser, S.origin, { viewport });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.page.locator(ready).first().waitFor();
  await h.settle();
  return h;
}
const top = (page, sel) => page.locator(sel).first().evaluate((e) => e.getBoundingClientRect().top + scrollY);

describe('what you came for comes first', UI, () => {
  for (const [name, vp] of [['phone', PHONE], ['desktop', DESK]]) {
    test(`Library, ${name}: one waiting game is a line above your games, and opens the backlog`, async () => {
      const { page, rec, close } = await visit('/library', vp, '.shelf-line');
      try {
        const line = page.locator('.shelf-line[data-shelf="backlog"]');
        assert.ok((await line.boundingBox()).height <= 80);
        assert.equal(await page.locator('#lib-jump').count(), 0);
        const ini = await line.locator('.cover').first().evaluate((c) => {
          const i = c.querySelector('.ph .ini'); if (!i) return null; // (it has art)
          const r = document.createRange(); r.selectNodeContents(i);
          const [a, b] = [c.getBoundingClientRect(), r.getBoundingClientRect()];
          return { shown: b.width > 0, inside: b.left >= a.left - 1 && b.right <= a.right + 1, size: parseFloat(getComputedStyle(i).fontSize) };
        });
        assert.ok(ini && ini.shown && ini.inside && ini.size >= 10, `the small cover shows its initials: ${JSON.stringify(ini)}`);
        assert.ok(await top(page, '#lib-items .tile') < vp.height * 0.6, 'the first game is on the first screen');
        await line.getByRole('button', { name: 'Waiting in the backlog' }).press('Enter');
        await page.waitForURL(/status=backlog/);
        await page.waitForFunction(() => document.querySelectorAll('#lib-items .tile').length === 1);
        assert.deepEqual(rec.pageErrors, []);
      } finally { await close(); }
    });
  }

  test('Check hours, phone: the review is on the first screen, what explains the hours under it', async () => {
    const { page, close } = await visit('/librarian/review', PHONE, '.lr-item');
    try {
      const item = await top(page, '.lr-item [data-review]');
      assert.ok(item < PHONE.height - 100, `Review is ${item} px down`);
      assert.ok(await top(page, '.lr-explain') > item);
      assert.ok(await top(page, '#lr-points') > item);
      assert.ok(await top(page, '.lr-aside') < item, 'finding a game to fix stays above the list');
      assert.equal(await page.locator('#lr-new').isVisible(), false, 'no button for nothing new');
    } finally { await close(); }
  });

  test('Check hours, desktop: the review and the tools are side by side', async () => {
    const { page, close } = await visit('/librarian/review', DESK, '.lr-item');
    try {
      const a = await page.locator('.lr-item').first().boundingBox();
      const b = await page.locator('.lr-side').boundingBox();
      assert.ok(b.x > a.x + a.width - 1);
      assert.ok(await page.locator('.lr-explain').isVisible());
    } finally { await close(); }
  });

  test('Trophies, phone: the newest year first, a dozen at a time; older years open when asked', async () => {
    const { page, close } = await visit('/milestones', PHONE, '.ms-badge');
    try {
      const seen = () => page.locator('.ms-badge:visible').count();
      const years = await page.locator('.ms-year').evaluateAll((ys) => ys.map((y) => ({ open: y.open, n: y.querySelectorAll('.ms-badge').length })));
      const at = (y) => (y.n > 14 ? 12 : y.n); // what a year shows when it opens
      assert.ok(years.length > 1 && years.every((y, i) => y.open === (i === 0)), JSON.stringify(years));
      let shown = at(years[0]);
      assert.equal(await seen(), shown);
      // (in January the newest year has few yet: the long one is the year before)
      const long = years.findIndex((y) => y.n > 14);
      assert.ok(long === 0 || long === 1, JSON.stringify(years));
      if (long) { await page.locator('.ms-year > summary').nth(1).click(); shown += 12; assert.equal(await seen(), shown); }
      await page.locator('.ms-year').nth(long).locator('.ms-all').click();
      shown += years[long].n - 12;
      assert.equal(await seen(), shown);
      if (!long) { await page.locator('.ms-year > summary').nth(1).click(); assert.equal(await seen(), shown + at(years[1])); }
    } finally { await close(); }
  });
});
