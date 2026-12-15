// The Librarian home leads with what needs you most, and Remember says what it did.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, startApp, openPage, waitView, PHONE, skipReason } from './helpers/ui-e2e-harness.js';

test('Librarian home leads with the section that needs attention', { skip: skipReason || false }, async t => {
  const s = await startApp();
  t.after(() => s.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const { page, rec } = await openPage(browser, s.origin, { viewport: PHONE });
  const lead = async () => {
    await page.goto(s.origin + '/librarian');
    await waitView(page);
    await page.locator('.lr-destination').first().waitFor();
    return page.locator('.lr-destination').first().getAttribute('id');
  };
  assert.equal(await lead(), 'lr-remember', 'an empty library starts by remembering games');
  const saved = await s.ok('/playthroughs/bulk', { method: 'POST', body: { remember: true, rows: [
    { title: 'Super Mario 64', platform: 'n64', year: 1996, status: 'beaten' },
    { title: 'GoldenEye 007', platform: 'n64', year: null, status: null, minutes: null } ] } });
  assert.equal(saved.change.label, 'Remembered 2 old games');
  assert.equal(await lead(), 'lr-remember', 'a small, tidy library is invited to remember more');
  await s.ok('/games', { method: 'POST', body: { title: 'Guessed', played_on: 'PS2', history: { minutes: 600 } } });
  assert.equal(await lead(), 'lr-dates', 'rough date guesses come next');
  await s.ok('/import', { method: 'POST', body: { games: [
    { title: 'Hades', platform: 'steam', playtime_minutes: 3840 }, { title: 'Hades', platform: 'switch', playtime_minutes: 3840 } ] } });
  assert.equal(await lead(), 'lr-review', 'hours that may count twice lead');
  assert.equal(await page.locator('.lr-destination').count(), 6);
  // Optional details without IGDB point to one setting instead of 4 hand edits
  await page.goto(s.origin + '/librarian/review');
  await waitView(page);
  await page.locator('[data-state=details]').click();
  await page.locator('.lr-hint').waitFor();
  assert.match(await page.locator('.lr-hint').innerText(), /Game details/);
  // Move play names the most it can move and waits until the amount fits
  const guessed = s.db.prepare("SELECT id FROM games WHERE title='Guessed'").get().id;
  await page.goto(s.origin + '/librarian/review?game=' + guessed);
  await page.locator('.lr-tools').waitFor();
  await page.locator('.lr-tools [data-tool]', { hasText: 'Move play' }).click();
  await page.locator('#lr-hours').fill('11');
  await page.locator('.fx-note', { hasText: 'up to 10h' }).waitFor();
  assert.deepEqual([rec.pageErrors, rec.consoleErrors], [[], []]);
});
