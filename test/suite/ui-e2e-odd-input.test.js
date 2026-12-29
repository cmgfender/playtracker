// What a hurried or confused hand types into the forms: a year of two digits, From after To, a cover that is
// no address. Each is answered in plain words by the form, never with the API's name for the field.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, waitUntil } from './helpers/ui-e2e-harness.js';

describe('Vestigo web UI, odd input', { skip: skipReason || false }, () => {
  let browser; let guard; let S; let h; let page;
  const day = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  before(async () => {
    guard = installFetchGuard();
    browser = await chromium.launch();
    S = await startApp();
    const g = await S.ok('/games', { method: 'POST', body: { title: 'Hades' } });
    await S.ok('/sessions', { method: 'POST', body: { game_id: g.id, date: day(2), minutes: 40 } });
    await S.ok('/sessions', { method: 'POST', body: { game_id: g.id, started_at: Date.now() - 864e5, minutes: 30 } });
    h = await openPage(browser, S.origin, {});
    ({ page } = h);
    page.setDefaultTimeout(8000);
  });
  after(async () => { await h?.close(); S?.close(); await browser?.close(); guard?.restore(); });
  const to = async (path) => { await page.goto(S.origin + path); await waitView(page); await h.settle(); };
  const said = () => page.evaluate(() => [...document.querySelectorAll('.modal, .toast')].map((e) => e.innerText).join('\n'));

  test('a play dated in the year 26: the year is asked for again, nothing to save', async () => {
    await to('/game/1');
    await page.locator('#view').getByRole('button', { name: 'Add play', exact: true }).first().click();
    await page.locator('.modal textarea').fill('10 hours in 1999 on N64');
    await page.locator('#fx-go:enabled').waitFor();
    await page.locator('.modal [data-f="from"]').fill('0026-05-05');
    await waitUntil(async () => /Check the year/.test(await page.locator('.fx-body').innerText()), { message: 'the year is questioned' });
    assert.equal(await page.locator('#fx-go').isDisabled(), true);
    assert.equal(await page.locator('[data-retry]').count(), 0, 'the same again would be refused again');
  });

  test('a session that started in 1950: said in words, not "started_at"', async () => {
    await to('/sessions');
    await page.locator('#s-list').getByRole('button', { name: /Edit/ }).first().click();
    await page.locator('.modal input[name="started"]').first().fill('1950-01-01T10:00');
    await waitUntil(async () => /Check the start time/.test(await said()), { message: 'the start time is questioned' });
    assert.doesNotMatch(await said(), /_at\b/);
  });

  test('a cover that is no address: said in words, not "cover_url"', async () => {
    await to('/game/1');
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: /Name and cover/ }).or(page.locator('.modal button, .menu button').filter({ hasText: 'Name and cover' })).first().click();
    await page.locator('.modal input[name="cover_url"]').fill('my cover');
    await page.locator('.modal .btn.primary').last().click();
    await waitUntil(async () => /The cover’s address must start with https:/.test(await said()), { message: 'the address is questioned' });
    assert.doesNotMatch(await said(), /cover_url/);
  });

  test('Sessions from a later day to an earlier one: the days between them', async () => {
    await to(`/sessions?from=${day(0)}&to=${day(5)}`);
    assert.match(await page.locator('#view').innerText(), /2 sessions/);
    await to(`/sessions?from=${day(5)}&to=${day(0)}`);
    assert.match(await page.locator('#view').innerText(), /2 sessions/);
  });

  test('Add game pressed twice: one game, and no question whether to discard it', async () => {
    await to('/library');
    await page.getByRole('button', { name: 'Add game' }).first().click();
    await page.locator('.modal input').first().fill('Pressed twice');
    const slow = (r) => (r.request().method() === 'POST' ? setTimeout(() => r.continue(), 400) : r.continue());
    await page.route('**/api/v1/games', slow);
    await page.locator('#ag-save').dblclick();
    await page.waitForURL(/\/game\/\d+$/);
    await page.unroute('**/api/v1/games', slow);
    await waitView(page);
    assert.equal(await page.locator('.overlay:not(.closing)').count(), 0, 'nothing is asked');
    assert.equal((await S.ok('/games?q=Pressed')).items.length, 1);
  });

  test('Escape while a game is being added: the question goes once it is saved', async () => {
    await to('/library');
    await page.getByRole('button', { name: 'Add game' }).first().click();
    await page.locator('.modal input').first().fill('Left too early');
    let go;
    const held = (r) => (r.request().method() === 'POST' ? new Promise((ok) => { go = ok; }).then(() => r.continue()) : r.continue());
    await page.route('**/api/v1/games', held);
    await page.locator('#ag-save').click();
    await waitUntil(async () => go, { message: 'the save is under way' });
    await page.keyboard.press('Escape');
    await page.getByRole('heading', { name: 'Discard what you typed?' }).waitFor();
    go();
    await page.waitForURL(/\/game\/\d+$/);
    await page.unroute('**/api/v1/games', held);
    await waitView(page);
    assert.equal(await page.locator('.overlay:not(.closing)').count(), 0, 'nothing is asked of a saved game');
  });

  test('a setting that could not be saved goes back to what is saved', async () => {
    const refuse = (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full"}' }) : r.continue());
    await to('/settings#appearance');
    await page.route('**/api/v1/settings', refuse);
    const theme = page.locator('[data-seg="theme"]');
    const was = await theme.locator('.on').innerText();
    await theme.locator('button:not(.on)').first().click();
    await waitUntil(async () => /The disk is full/.test(await said()), { message: 'the refusal is said' });
    assert.equal(await theme.locator('.on').innerText(), was, 'the theme');
    const color = page.locator('[data-accent][aria-pressed="true"]');
    const wore = await color.getAttribute('data-accent');
    await page.locator('[data-accent][aria-pressed="false"]').first().click();
    await waitUntil(async () => (await color.getAttribute('data-accent')) === wore, { message: 'the color' });
    await to('/settings#today');
    const row = page.locator('#set-layout [data-on]').first();
    const on = await row.isChecked();
    await row.dispatchEvent('click');
    assert.equal(await row.isChecked(), !on);
    await waitUntil(async () => (await row.isChecked()) === on, { message: 'a section of Today' });
    await to('/settings#schedule');
    const mode = page.locator('[name="schedule_mode"]');
    const saved = await mode.inputValue();
    const shown = () => page.locator('#sched-f [data-when]').evaluateAll((all) => all.filter((el) => el.style.display !== 'none').length);
    const boxes = await shown();
    await mode.selectOption({ index: (await mode.evaluate((el) => el.selectedIndex)) ? 0 : 3 });
    await waitUntil(async () => (await mode.inputValue()) === saved, { message: 'the schedule' });
    assert.equal(await shown(), boxes, 'with its own boxes');
    await page.unroute('**/api/v1/settings', refuse);
  });

  test('Test in a sheet, by keyboard: Tab goes on from it, not from the top', async () => {
    await to('/accounts');
    await page.getByRole('button', { name: /Connect/ }).first().click();
    await page.locator('.modal [data-p]').first().click();
    for (const box of await page.locator('.modal input[required]').all()) await box.fill('0'.repeat(32));
    let asked;
    await page.route('**/api/v1/accounts/test*', (r) => { asked = true; setTimeout(() => r.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"That key was refused"}' }), 300); });
    await page.locator('#acc-test').focus();
    await page.keyboard.press('Enter');
    await waitUntil(async () => asked && page.locator('#acc-test').isEnabled(), { message: 'the test has answered' });
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true, 'a button that was off has lost the focus');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'acc-test');
  });
});
