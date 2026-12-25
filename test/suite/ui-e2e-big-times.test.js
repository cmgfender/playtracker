// Big times: the numbers lead and their h and m sit back, on every page, and they still read as before.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-big-times.test.js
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
  gameId = S.app.db.prepare("SELECT id FROM games WHERE title = 'ELDEN RING'").get().id;
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

/** A page as the iPhone app shows it (app), or as a browser does. */
async function open(path, { app = true, theme = 'dark', viewport = PHONE } = {}) {
  const h = await openPage(browser, S.origin, { viewport, colorScheme: theme });
  if (app) await h.page.addInitScript(() => { window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.1', openSettings() {}, share() {}, haptic() {}, nav() {} }); });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
let gameId;

describe('big times', UI, () => {
  test('the units are smaller than their numbers and the words are unchanged', async () => {
    const h = await open(`/game/${gameId}`);
    try {
      for (const [path, sel] of [[`/game/${gameId}`, '.hero .big'], ['/', '.kpi .value'], ['/stats', '.kpi .value'], ['/milestones', '.tc-fig']]) {
        await h.page.goto(`${S.origin}${path}`); await waitView(h.page); await h.settle();
        const r = await h.page.locator(sel).evaluateAll((els) => els.filter((e) => /\d[hm]\b/.test(e.textContent)).map((e) => ({ text: e.innerText.trim(), size: parseFloat(getComputedStyle(e).fontSize), units: [...e.querySelectorAll('small')].map((u) => parseFloat(getComputedStyle(u).fontSize)) })));
        assert.ok(r.length, `${path}: a time`);
        for (const x of r) {
          assert.match(x.text, /^[~≈]?[\d,.]+[hm]( \d+m)?$/, path);
          assert.ok(x.units.length && x.units.every((u) => u < x.size * 0.8), `${path}: ${JSON.stringify(x)}`);
        }
      }
    } finally { await h.close(); }
  });
});
