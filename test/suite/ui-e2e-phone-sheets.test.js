// Sheets on a phone: the versions of a series game line up, a red answer sits where the purple one
// would, choices on two lines fill them, small links answer to a finger, and Add play from a game
// asks only what is left to say.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-phone-sheets.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../src/demo.js';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
const SE = { width: 375, height: 667 };
let browser; let guard; let S; let hades; let byHand;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  seedDemo(S.app.db);
  hades = S.app.db.prepare("SELECT id FROM games WHERE title = 'Hades'").get().id;
  byHand = (await S.ok('/games', { method: 'POST', body: { title: 'Tunic' } })).id;
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

async function open(path, { app = false } = {}) {
  const h = await openPage(browser, S.origin, { viewport: SE, colorScheme: 'light' });
  if (app) await h.page.addInitScript(() => { window.vestigoApp = Object.freeze({ mode: 'server', demo: false, readOnly: false, server: location.origin, version: '1.1', openSettings() {}, share() {}, haptic() {}, nav() {} }); });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
const box = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; });

describe('sheets on a phone', UI, () => {
  for (const app of [false, true]) {
    test(`a series game's versions: words beside the cover, hours and Add under the words${app ? ' (in the app)' : ''}`, async () => {
      const { page, close } = await open('/legend/series/elden-ring', { app });
      try {
        await page.locator('[data-versions]').first().click();
        const rows = page.locator('.modal .fr-item');
        await rows.first().waitFor();
        assert.ok(await rows.count() >= 2);
        for (const row of await rows.all()) {
          // (measured in one go: a cover that can't load is swapped for its placeholder, and the old one measures nothing)
          const [cover, words, right] = await row.evaluate((e) => ['.fr-thumb', '.grow', '.fr-right'].map((q) => { const r = e.querySelector(q).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; }));
          assert.ok(words.left >= cover.right && words.top < cover.bottom, 'the words are beside the cover, not below it');
          assert.ok(Math.abs(right.left - words.left) < 1, 'what is under the words starts where they do');
        }
      } finally { await close(); }
    });
  }

  test('a question with a red answer: Cancel first, the answer wide at the end', async () => {
    const { page, close } = await open('/system');
    try {
      await page.locator('#log-clear').click();
      const ok = page.locator('.modal [data-ok]');
      await ok.waitFor();
      const [no, yes] = [await box(page.locator('.modal .mf [data-close]')), await box(ok)];
      assert.ok(yes.left >= no.right, 'after Cancel');
      assert.ok(yes.width > no.width, 'and wider');
    } finally { await close(); }
  });

  test('Add a game: the choices of when fill their lines, inside the group\'s corners', async () => {
    const { page, close } = await open('/library', { app: true });
    try {
      await page.evaluate(() => import('/pages/when.js').then((m) => m.addGameModal()));
      const seg = page.locator('#ag-mode');
      await seg.waitFor();
      // (measured in one go: the choice for your eras joins the others when they have been read)
      const short = await seg.evaluate((e) => {
        const lines = new Map(); const end = e.getBoundingClientRect().right;
        for (const b of e.querySelectorAll('button')) { const r = b.getBoundingClientRect(); if (r.width) lines.set(Math.round(r.top), Math.max(lines.get(Math.round(r.top)) || 0, r.right)); }
        return [...lines.values()].map((right) => end - right);
      });
      assert.ok(short.length && short.every((x) => x < 6), `lines end ${short} px short`);
      assert.ok(await seg.evaluate((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius)) <= 24);
      for (const s of await page.locator('#ag-when select').all()) if (await s.isVisible()) assert.ok((await box(s)).height >= 44);
    } finally { await close(); }
  });

  test('Add play from a game asks how long and when, not which game', async () => {
    const { page, close } = await open(`/game/${hades}`, { app: true });
    try {
      await page.locator('#g-log').click();
      const say = page.locator('.modal textarea');
      await say.waitFor();
      assert.equal(await say.getAttribute('placeholder'), '2 hours last night');
      assert.match(await page.locator('.modal').innerText(), /Say how long you played, and when\./);
      await say.fill('2 hours last night');
      await page.locator('.modal #fx-go:not([disabled])').waitFor();
    } finally { await close(); }
  });

  test('from + the game is still asked for', async () => {
    const { page, close } = await open('/');
    try {
      await page.evaluate(() => import('/pages/shared.js').then((m) => { m.addPlaySheet(); }));
      await page.locator('.modal textarea').waitFor();
      assert.equal(await page.locator('.modal textarea').getAttribute('placeholder'), '2 hours of Hades last night');
    } finally { await close(); }
  });

  test('a game added by hand: no count of clues when there are none, and the last line reads as one', async () => {
    const { page, close } = await open(`/game/${byHand}`);
    try {
      await page.evaluate((id) => Promise.all([import('/pages/when.js'), fetch(`/api/v1/games/${id}`).then((r) => r.json())]).then(([m, g]) => { m.whenDialog(g.entries[0].id, { entry: g.entries[0], game: g }); }), byHand);
      await page.locator('.modal .hx-clues').waitFor();
      const undo = page.locator('.modal .fx-undo');
      assert.ok(await undo.evaluate((p) => { const a = p.querySelector('a'); const dot = document.createRange(); dot.selectNodeContents(a.nextSibling); return dot.getBoundingClientRect().left - a.getBoundingClientRect().right < 2; }), 'no gap before the full stop');
      assert.equal((await page.locator('.modal .hx-clues > summary').innerText()).trim(), 'The clues');
    } finally { await close(); }
  });

  test('Status filters: the small links are easy to tap and leave the last status alone', async () => {
    const { page, close } = await open('/library', { app: true });
    try {
      await page.locator('button:has-text("Status")').first().click();
      const link = page.locator('.modal [data-status-guide]');
      await link.waitFor(); await link.scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      const r = await link.evaluate((e) => {
        const b = e.getBoundingClientRect(); const x = b.left + b.width / 2; const hit = (y) => e.contains(document.elementFromPoint(x, y));
        let top = b.top; while (hit(top - 1)) top--; let end = b.bottom - 1; while (hit(end + 1)) end++;
        const above = [...document.querySelectorAll('.modal label, .modal [role="menuitemcheckbox"]')].map((l) => l.getBoundingClientRect()).filter((l) => l.height && l.bottom <= b.top + 2).pop();
        return { tall: end - top + 1, above: above ? above.bottom : null, top };
      });
      assert.ok(r.tall >= 40, `${r.tall} px tall`);
      if (r.above != null) assert.ok(r.top >= r.above - 2, `reaches ${r.above - r.top} px into the last status`);
    } finally { await close(); }
  });
});
