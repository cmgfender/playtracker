// A browser that knows your password for this server fills it into any password box that doesn't say it is for another
// one, also with autocomplete="off". In the sheet of a connected account, Save then put it over the working key.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-saved-passwords.test.js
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

/** The boxes in `within` for a secret or a code, with what they tell the browser and an iPhone's keyboard. */
const boxes = (page, within) => page.locator(`${within} input:is([type=password], [type=text], :not([type]))`).evaluateAll((all) => all.map((e) => ({
  name: e.id || e.name, secret: e.type === 'password', fill: e.getAttribute('autocomplete'), capital: e.getAttribute('autocapitalize'), spell: e.getAttribute('spellcheck'),
})));

test('no key in an account’s sheet can be filled with your sign-in password', UI, async () => {
  const h = await openPage(browser, S.origin, { viewport: PHONE });
  try {
    await h.page.goto(`${S.origin}/accounts`); await waitView(h.page);
    const ids = await h.page.evaluate(async () => (await (await fetch('/api/v1/platforms')).json()).filter((p) => p.fields?.length).map((p) => p.id));
    assert.ok(ids.length > 5, `platforms with something to type: ${ids}`);
    let secrets = 0;
    for (const id of ids) {
      await h.page.evaluate(async (platform) => {
        document.querySelectorAll('.overlay').forEach((o) => o.remove());
        const all = await (await fetch('/api/v1/platforms')).json();
        const config = Object.fromEntries(all.find((p) => p.id === platform).fields.map((f) => [f.key, f.type === 'password' ? '••••' : '']));
        (await import('/pages/accounts.js')).accountModal(all, { id: 1, platform, name: 'Mine', enabled: true, schedule: null, config });
      }, id);
      await h.page.locator('.modal #acc-f').waitFor();
      for (const b of (await boxes(h.page, '.modal')).filter((x) => /^acc-field-/.test(x.name))) {
        if (b.secret) { secrets += 1; assert.equal(b.fill, 'new-password', `${id} ${b.name}`); }
        assert.equal(b.capital, 'none', `${id} ${b.name}: an iPhone starts it with a capital`);
        assert.equal(b.spell, 'false', `${id} ${b.name}`);
      }
    }
    assert.ok(secrets > 5, `${secrets} keys looked at`);
  } finally { await h.close(); }
});

test('nor any in Settings', UI, async () => {
  const h = await openPage(browser, S.origin, { viewport: { width: 1280, height: 900 } });
  try {
    await h.page.goto(`${S.origin}/settings`); await waitView(h.page);
    await h.page.locator('#ig-secret').waitFor({ state: 'attached' });
    const all = await boxes(h.page, '#view');
    assert.deepEqual(all.filter((b) => b.secret && !['new-password', 'current-password'].includes(b.fill)).map((b) => b.name), []);
    assert.deepEqual(all.filter((b) => ['ig-id', 'nt-hook'].includes(b.name) && b.capital !== 'none').map((b) => b.name), []);
  } finally { await h.close(); }
});
