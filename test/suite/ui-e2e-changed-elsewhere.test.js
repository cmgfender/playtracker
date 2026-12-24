import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, DESKTOP, openPage, skipReason, startApp, waitView } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false, timeout: 60000 };

describe('A game renamed on another device while its page is open', UI, () => {
  let S; let browser;
  before(async () => { S = await startApp(); browser = await chromium.launch(); });
  after(async () => { await browser?.close(); S?.close(); });

  const open = async (title) => {
    const g = await S.ok('/games', { method: 'POST', body: { title } });
    const h = await openPage(browser, S.origin, { viewport: DESKTOP, reducedMotion: 'reduce', serviceWorkers: 'block' });
    await h.page.goto(`${S.origin}/game/${g.id}`); await waitView(h.page);
    return { h, p: h.page, id: g.id };
  };

  test('a new status says so and draws the game as it is, and then it can be set', UI, async () => {
    const { h, p, id } = await open('Amber Harbor');
    try {
      await S.ok(`/games/${id}`, { method: 'PATCH', body: { title: 'Amber Harbour' } });
      await p.selectOption('#g-status-sel', 'playing');
      await p.locator('.toast', { hasText: 'changed somewhere else' }).waitFor();
      await p.locator('#view h1', { hasText: 'Amber Harbour' }).waitFor();
      assert.equal((await S.ok(`/games/${id}`)).status, 'unset');
      await p.selectOption('#g-status-sel', 'playing');
      await p.locator('.toast', { hasText: 'Status: Playing' }).waitFor();
      assert.equal((await S.ok(`/games/${id}`)).status, 'playing');
    } finally { await h.close(); }
  });

  test('Name and cover keeps what was typed, and saves it the second time', UI, async () => {
    const { h, p, id } = await open('Quiet Signal');
    try {
      await p.getByRole('button', { name: /More/ }).first().click();
      await p.getByText('Name and cover').first().click();
      await p.locator('#ge [name=title]').fill('Quiet Signal II');
      await S.ok(`/games/${id}`, { method: 'PATCH', body: { title: 'Quiet Signals' } });
      await p.locator('#ge-save').click();
      await p.locator('.toast', { hasText: 'now called “Quiet Signals”' }).waitFor();
      assert.equal(await p.locator('#ge [name=title]').inputValue(), 'Quiet Signal II');
      await p.locator('#ge-save').click();
      await p.locator('#view h1', { hasText: 'Quiet Signal II' }).waitFor();
      assert.equal((await S.ok(`/games/${id}`)).title, 'Quiet Signal II');
    } finally { await h.close(); }
  });
});
