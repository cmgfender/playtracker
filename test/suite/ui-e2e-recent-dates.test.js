// A date of the last weeks names no year: on New Year's Day every line of Today said "Dec 28, 2026".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView } from './helpers/ui-e2e-harness.js';

test('the year is said once a date is weeks away, not because January has come', { skip: skipReason || false }, async () => {
  const guard = installFetchGuard();
  const browser = await chromium.launch();
  const S = await startApp();
  const h = await openPage(browser, S.origin, {});
  const { page } = h;
  try {
    const says = async (now, dates) => {
      await page.clock.setFixedTime(new Date(now));
      await page.goto(`${S.origin}/`);
      await waitView(page);
      return page.evaluate(async (all) => {
        const src = document.querySelector('script[type="module"]')?.src || '/app.js';
        const { fmtDate } = await import(src);
        return all.map((d) => fmtDate(new Date(`${d}T12:00`).getTime()));
      }, dates);
    };
    assert.deepEqual(await says('2026-01-01T00:10:00', ['2025-12-31', '2025-12-28', '2025-11-10', '2025-10-20', '2025-01-02', '2026-01-03', '2024-12-31']),
      ['Dec 31', 'Dec 28', 'Nov 10', 'Oct 20, 2025', 'Jan 2, 2025', 'Jan 3', 'Dec 31, 2024']);
    // ahead, the year stays: in December "Jan 3" is the one of this year
    assert.deepEqual(await says('2025-12-28T12:00:00', ['2026-01-03', '2025-01-03', '2024-12-28']), ['Jan 3, 2026', 'Jan 3', 'Dec 28, 2024']);
    assert.deepEqual(h.rec.pageErrors, []);
  } finally { await h.close(); S.close(); await browser.close(); guard.restore(); }
});
