import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, DESKTOP, openPage, skipReason, startApp, waitUntil, waitView } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false, timeout: 60000 };

// Firefox, and Safari on a Mac, have no month field: <input type="month"> is a plain box there. Chromium has
// one, so these pages are handed to it with a plain box in its place, as those browsers read them.
describe('Months in a browser without a month field', UI, () => {
  let S; let browser; let game;
  before(async () => {
    S = await startApp();
    browser = await chromium.launch();
    game = await S.ok('/games', { method: 'POST', body: { title: 'Amber Harbor' } });
  });
  after(async () => { await browser?.close(); S?.close(); });

  const open = async (sheet) => {
    const h = await openPage(browser, S.origin, { viewport: DESKTOP, reducedMotion: 'reduce', serviceWorkers: 'block' });
    await h.page.route(/\/pages\/(fix|statusdates)\.js/, async (r) => {
      const res = await r.fetch();
      await r.fulfill({ response: res, body: (await res.text()).replaceAll('type="month"', 'type="text"').replace("? 'month\" data-month=", "? 'text\" data-month=") });
    });
    await h.page.goto(`${S.origin}/game/${game.id}`);
    await waitView(h.page);
    await h.page.evaluate(async ([name, id]) => {
      const { api } = await import('/app.js');
      const m = await import(name === 'datesSheet' ? '/pages/statusdates.js' : '/pages/fix.js');
      m[name](await api(`/games/${id}`));
    }, [sheet, game.id]);
    return h;
  };

  test('Add past play reads "June 2004", asks again for what is no month, and saves the months typed', UI, async () => {
    const h = await open('playthroughSheet');
    try {
      const m = h.page.locator('.modal');
      const from = m.locator('[name=from]'); const save = m.getByRole('button', { name: 'Add this play' });
      assert.equal(await from.evaluate((i) => i.type), 'text');
      assert.equal(await from.getAttribute('placeholder'), 'June 2004');
      await m.locator('[name=on]').fill('PC');
      await from.fill('June 20');
      await waitUntil(async () => /Write each month like June 2004/.test(await m.innerText()), { message: 'what to write' });
      assert.doesNotMatch(await m.innerText(), /invalid date/i);
      assert.equal(await save.isDisabled(), true);
      await from.fill('June 2004');
      await m.locator('[name=to]').fill('8/2004');
      await m.locator('[name=hours]').fill('5');
      await waitUntil(() => save.isEnabled(), { message: 'ready to save' });
      await save.click();
      await m.waitFor({ state: 'detached' });
      const e = (await S.ok(`/games/${game.id}`)).entries.find((x) => x.playtime_min === 300);
      const day = (t) => new Date(t).toLocaleDateString('en-CA').slice(0, 7);
      assert.deepEqual([day(e.first_played_at), day(e.last_played_at)], ['2004-06', '2004-08']);
    } finally { await h.close(); }
  });

  test('a year alone is all of it', UI, async () => {
    const h = await open('playthroughSheet');
    try {
      const body = await h.page.evaluate(async () => {
        document.querySelector('.modal [name=from]').value = '2004';
        const b = (await import('/pages/fix.js')).readPlaythroughForm(document.querySelector('.modal'), 'play');
        return [b.first_played_at, b.last_played_at].map((t) => new Date(t).toLocaleDateString('en-CA'));
      });
      assert.deepEqual(body, ['2004-01-01', '2004-12-31']);
    } finally { await h.close(); }
  });

  test('the dates of your progress: a month typed in words, one still to come, and one that is no month', UI, async () => {
    const h = await open('datesSheet');
    try {
      const box = h.page.locator('.modal .sd-edit').first();
      await box.locator('[data-prec=month]').click();
      const field = box.locator('input'); const save = h.page.locator('.modal').getByRole('button', { name: 'Save dates' });
      assert.equal(await field.evaluate((i) => i.type), 'text');
      await field.fill('Junk 2004');
      assert.match(await box.locator('.sd-message').innerText(), /Enter a valid date/);
      await field.fill('June 2099');
      assert.match(await box.locator('.sd-message').innerText(), /today or an earlier date/);
      assert.equal(await save.isDisabled(), true);
      await field.fill('June 2005');
      assert.equal(await box.locator('.sd-message').innerText(), '');
      await waitUntil(() => save.isEnabled(), { message: 'ready to save' });
      await save.click();
      await h.page.locator('.modal').waitFor({ state: 'detached' });
      assert.equal((await S.ok(`/games/${game.id}`)).dates.started.on, '2005-06');
    } finally { await h.close(); }
  });
});
