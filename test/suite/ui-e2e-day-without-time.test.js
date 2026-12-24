// Play logged for a day and no time of it reads as that: no clock time on Sessions, empty times in its sheet, and
// a start typed there later fills in the end.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-day-without-time.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, PHONE } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser; let guard; let S;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
});
after(async () => { await browser?.close(); guard?.restore(); S?.close(); });

for (const [name, viewport, words] of [['phone', PHONE, /^No time given$/], ['desktop', { width: 1280, height: 900 }, /^\w+ \d+(, \d+)?, no time given$/]]) {
  test(`${name}: the day alone, then a time added in its sheet`, UI, async () => {
    const g = await S.ok('/games', { method: 'POST', body: { title: `Hades ${name}` } });
    const day = new Date(Date.now() - 3 * 86_400_000).toLocaleDateString('sv');
    const s = await S.ok('/sessions', { method: 'POST', body: { game_id: g.id, minutes: 90, date: day } });
    const h = await openPage(browser, S.origin, { viewport });
    try {
      await h.page.goto(`${S.origin}/sessions`); await waitView(h.page);
      const row = h.page.locator(`[data-sid="${s.id}"]`);
      assert.match((await row.locator(name === 'phone' ? '.when-c' : '.when').first().innerText()).trim(), words);
      await row.locator('[data-edit-session]').click();
      const [from, to] = [h.page.locator('#session-started'), h.page.locator('#session-ended')];
      await from.waitFor();
      assert.deepEqual([await from.inputValue(), await to.inputValue()], ['', '']);
      await from.fill(`${day}T19:30`);
      assert.equal(await to.inputValue(), `${day}T21:00`);
      await h.page.locator('#s-save').click();
      await h.page.locator('.modal').waitFor({ state: 'detached' });
      const saved = await S.ok(`/sessions/${s.id}`);
      assert.deepEqual([saved.precise, saved.minutes, new Date(saved.started_at).toLocaleTimeString('sv').slice(0, 5)], [true, 90, '19:30']);
    } finally { await h.close(); }
  });
}
