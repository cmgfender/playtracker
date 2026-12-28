import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

test('a phone connected to a server keeps the subscription name and price after going offline', { skip: skipReason || false, timeout: 60000 }, async t => {
  const guard = installFetchGuard();
  t.after(() => guard.restore());
  const server = await startApp();
  t.after(() => server.close());
  const game = await server.ok('/games', {method:'POST',body:{title:'Lantern Lake'}});
  const path = '/games/' + game.id;
  await server.ok(path, {method:'PATCH',body:{have:'subscription',have_via:'First Pass'}});
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const h = await openPage(browser, server.origin, {phone:true,viewport:{width:390,height:844}});
  t.after(() => h.close());
  const {page} = h;
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => {
    window.vestigoApp = {mode:'server',haptic() {},nav() {},openSettings() {}};
  });
  const open = async () => {
    await page.goto(server.origin + '/game/' + game.id);
    await waitView(page);
    await page.locator('#g-more').click();
    await page.locator('#g-have').click();
    return page.locator('#gh-via');
  };
  const name = await open();
  assert.equal(await name.inputValue(),'First Pass');
  await name.fill('Second Pass');
  await page.locator('#gh-price').fill('12.50');
  await page.locator('#gh-save').click();
  // (the sheet closes once the phone's own copy has the change too: leaving before that would keep the old one)
  await page.locator('#gh-via').waitFor({state:'detached'});
  await h.settle();
  assert.equal((await server.ok(path)).have_via,'Second Pass');
  assert.equal((await server.ok('/subscriptions')).subscriptions[0].monthly,12.5);
  await page.route('**/api/**',route => route.abort('internetdisconnected'));
  const saved = await open();
  await page.locator('#offline-bar [data-action=retry]').waitFor();
  assert.equal(await saved.inputValue(),'Second Pass');
  assert.equal(await page.locator('#gh-price').inputValue(),'12.5');
});
