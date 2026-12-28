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
});
