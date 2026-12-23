// The play timer in the browser: started from a game, Add play and search; its bar stays on every
// page, covers nothing at phone size, and Stop saves a session with Undo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason, DESKTOP, PHONE, overflow, toast, labelViolations } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser;
before(async () => { if (!skipReason) browser = await chromium.launch(); });
after(async () => browser?.close());

async function launch(t, viewport) {
  const guard = installFetchGuard(); t.after(() => guard.restore());
  const app = await startApp(); t.after(() => app.close());
  const h = await openPage(browser, app.origin, { viewport, reducedMotion: 'reduce' }); t.after(() => h.close());
  h.page.setDefaultTimeout(6500);
  const add = async (title) => (await app.ok('/games', { method: 'POST', body: { title, merge: false } })).id;
  const go = async (path) => { await h.page.goto(app.origin + path); await waitView(h.page); };
  // the timer started a while ago: the clock is the server's, so its row is moved back
  const age = (min) => app.db.prepare("UPDATE settings SET value = json_set(value, '$.started_at', json_extract(value, '$.started_at') - ?) WHERE key = 'play_timer'").run(min * 60_000);
  return { ...h, app, add, go, age, bar: h.page.locator('#timer-bar') };
}

for (const [name, viewport] of [['desktop', DESKTOP], ['phone', PHONE], ['narrow phone', { width: 320, height: 640 }]]) test(`timer: start on the game page, pause, move around, stop, undo (${name})`, UI, async (t) => {
  const { app, page, add, go, age, bar, rec } = await launch(t, viewport);
  const id = await add('The Legend of Zelda: Ocarina of Time Master Quest');
  await go(`/game/${id}`);
  assert.equal(await bar.isVisible(), false);
  await page.click('#g-more'); await page.click('#g-timer');
  await bar.waitFor();
  assert.match(await bar.textContent(), /Ocarina of Time.*Playing · 0:0\d/s);
  await bar.getByRole('button', { name: 'Pause the timer' }).click();
  await bar.getByText('Paused').waitFor();
  assert.equal((await app.ok('/timer')).paused, true);
  await bar.getByRole('button', { name: 'Resume the timer' }).click();
  await bar.getByText('Playing').waitFor();
  age(65);
  await go('/library');
  await bar.getByText(/1:05:\d\d/).waitFor();
  await overflow(page, viewport.width);
  assert.deepEqual(await labelViolations(page), []);
  // the + and the tabs stay clear of the bar
  const boxes = await page.evaluate(() => Object.fromEntries(['#timer-bar', '.fab', '.tabbar', '[data-tm=stop]', '.tm-title'].map((s) => [s, document.querySelector(s)?.getBoundingClientRect().toJSON()])));
  if (viewport !== DESKTOP) {
    assert.ok(boxes['.fab'].bottom <= boxes['#timer-bar'].top, 'the + is above the bar');
    assert.ok(boxes['#timer-bar'].bottom <= boxes['.tabbar'].top, 'the bar is above the tabs');
  }
  assert.ok(boxes['[data-tm=stop]'].right <= boxes['#timer-bar'].right && boxes['.tm-title'].width > 80);
  await bar.getByRole('button', { name: 'Stop the timer and save' }).click();
  await toast(page, 'Logged 1h 5m');
  await bar.waitFor({ state: 'hidden' });
  assert.equal((await app.ok(`/games/${id}`)).minutes, 65);
  await page.locator('#toasts').getByRole('button', { name: 'Undo' }).click();
  await toast(page, 'Undone');
  assert.equal((await app.ok(`/games/${id}`)).minutes, 0);
  assert.deepEqual(rec.pageErrors, []);
});

test('timer: from Add play and search; another game asks to switch; one left overnight asks how long', UI, async (t) => {
  const { app, page, add, go, age, bar } = await launch(t, DESKTOP);
  const a = await add('Super Metroid'); const b = await add('Chrono Trigger');
  await go('/');
  await page.keyboard.press('Control+k');
  await page.fill('#pal-q', 'start a timer');
  await page.getByRole('option', { name: /Start a timer/ }).click();
  await page.fill('#tm-pick', 'metroid');
  await page.locator('#gp-list [role=option]').first().click();
  await page.click('[data-tm-go]');
  await bar.locator('.tm-title', { hasText: 'Super Metroid' }).waitFor();
  age(30);
  await go(`/game/${b}`);
  await page.click('#g-log');
  await page.getByRole('button', { name: 'Playing it now? Start a timer' }).click();
  await page.getByRole('button', { name: 'Stop and start' }).click();
  await bar.locator('.tm-title', { hasText: 'Chrono Trigger' }).waitFor();
  assert.equal((await app.ok(`/games/${a}`)).minutes, 30);
  age(14 * 60);
  await bar.getByRole('button', { name: 'Stop the timer and save' }).click();
  await page.fill('#tm-h', '2');
  await page.click('[data-tm-save]');
  await toast(page, 'Logged 2h');
  assert.equal((await app.ok(`/games/${b}`)).minutes, 120);
});

test('timer: stopped on another device, Stop here says so and the bar goes', UI, async (t) => {
  const { app, page, add, go, bar } = await launch(t, PHONE);
  const id = await add('Ico');
  await app.ok('/timer/start', { method: 'POST', body: { game_id: id } });
  await go('/');
  await bar.locator('.tm-title', { hasText: 'Ico' }).waitFor();
  await app.ok('/timer', { method: 'DELETE' });
  await bar.getByRole('button', { name: 'Stop the timer and save' }).click();
  await toast(page, 'No timer is running');
  await bar.waitFor({ state: 'hidden' });
});
