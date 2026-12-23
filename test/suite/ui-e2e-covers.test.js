// A game with no art gets a cover of its own: initials that fit, at every size a cover is drawn.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-covers.test.js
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
  S.app.db.exec("UPDATE games SET cover_url = NULL");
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

describe('covers without art', UI, () => {
  test('a big one and a small one both show their initials, inside the cover', async () => {
    const h = await open(`/game/${gameId}`);
    try {
      for (const path of [`/game/${gameId}`, '/sessions', '/library']) {
        await h.page.goto(`${S.origin}${path}`); await waitView(h.page); await h.settle();
        const r = await h.page.evaluate(() => [...document.querySelectorAll('#view .cover')].filter((c) => c.querySelector('.ph') && !c.querySelector('img') && c.getClientRects().length).map((c) => {
          const i = c.querySelector('.ini'); const a = c.getBoundingClientRect(); const range = document.createRange(); range.selectNodeContents(i); const b = range.getBoundingClientRect();
          return { t: i.textContent.trim(), shown: b.width > 0, inside: b.left >= a.left - 1 && b.right <= a.right + 1 };
        }));
        assert.ok(r.length, `${path}: a cover without art`);
        for (const x of r) assert.ok(x.t && x.shown && x.inside, `${path}: ${JSON.stringify(x)}`);
      }
    } finally { await h.close(); }
  });
});
