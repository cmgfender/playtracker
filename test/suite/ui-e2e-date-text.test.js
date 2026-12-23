// Long lists write hundreds of dates and times. toLocaleDateString(undefined, options) builds a formatter
// for every one, which took a third of the time Sessions needed to open; dateText() keeps them.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-date-text.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, PHONE } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

describe('dates and times', UI, () => {
  test('read the same as the browser writes them, on both sides of a clock change and for a date that is none', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE });
    try {
      await h.page.goto(`${S.origin}/`); await waitView(h.page);
      const wrong = await h.page.evaluate(async () => {
        const { dateText, fmtTime } = await import('/app.js');
        const kinds = [{ month: 'short', day: 'numeric' }, { month: 'short', day: 'numeric', year: 'numeric' }, { month: 'long', year: 'numeric' }, { weekday: 'long' }, { weekday: 'short', month: 'short', day: 'numeric' }, { day: 'numeric' }];
        const out = [];
        for (const t of [0, Date.now(), Date.UTC(2026, 2, 8, 6, 30), Date.UTC(2026, 2, 8, 7, 30), Date.UTC(2026, 10, 1, 5, 30), Date.UTC(2026, 10, 1, 6, 30), '2024-02-29T12:00', NaN]) {
          for (const k of kinds) { const a = dateText(t, k); const b = new Date(t).toLocaleDateString(undefined, k); if (a !== b) out.push([t, a, b]); }
          const a = fmtTime(t); const b = t ? new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
          if (a !== b) out.push([t, a, b]);
        }
        return out;
      });
      assert.deepEqual(wrong, []);
    } finally { await h.close(); }
  });

  test('a page full of them builds only a few formatters', async () => {
    const h = await openPage(browser, S.origin, { viewport: PHONE });
    try {
      await h.page.addInitScript(() => {
        window.built = 0;
        for (const k of ['toLocaleDateString', 'toLocaleTimeString']) { const own = Date.prototype[k]; Date.prototype[k] = function (...a) { window.built++; return own.apply(this, a); }; }
        const Own = Intl.DateTimeFormat; Intl.DateTimeFormat = new Proxy(Own, { construct(t, a) { window.built++; return new t(...a); } });
      });
      for (const path of ['/sessions', '/milestones', '/stats', '/insights']) {
        await h.page.goto(`${S.origin}${path}`); await waitView(h.page); await h.settle();
        const n = await h.page.evaluate(() => window.built);
        assert.ok(n < 40, `${path}: ${n} formatters built`);
      }
    } finally { await h.close(); }
  });
});
