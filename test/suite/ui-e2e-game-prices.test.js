import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false, timeout: 60000 };

async function open(t, runtime, from = 'First Pass') {
  const guard = installFetchGuard();
  t.after(() => guard.restore());
  const server = await startApp({ runtime });
  t.after(() => server.close());
  const g = await server.ok('/games', { method: 'POST', body: { title: 'Bridge of Clouds' } });
  const path = '/games/' + g.id;
  const read = () => server.ok(path);
  const setPrice = (name, monthly) => server.ok('/subscriptions', { method: 'PUT', body: { name, monthly } });
  await setPrice('First Pass', 9);
  await setPrice('Second Pass', 17);
  await server.ok(path, { method: 'PATCH', body: from ? { have: 'subscription', have_via: from } : { have: 'bought', paid: 49 } });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const h = await openPage(browser, server.origin, runtime === 'ios' ? { phone: true, viewport: { width: 390, height: 844 } } : {});
  t.after(() => h.close());
  const { page } = h;
  page.setDefaultTimeout(10000);
  await page.goto(server.origin + '/game/' + g.id);
  await waitView(page);
  await page.locator('#g-more').click();
  await page.locator('#g-have').click();
  const via = page.locator('#gh-via'); const price = page.locator('#gh-price');
  const save = async (expected = 200) => {
    // A quiet page can predate the click. Wait for this game's write before reading prices.
    const button = page.locator('#gh-save');
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === server.origin + '/api/v1' + path + '/ownership'),
      button.click(),
    ]);
    assert.equal(response.status(), expected, await response.text());
    if (expected === 200) await button.waitFor({ state: 'hidden' });
    else await page.locator('.toast-msg').last().waitFor({ state: 'visible' });
  };
  const rates = async () => Object.fromEntries((await server.ok('/subscriptions')).subscriptions.map(s => [s.name, s.monthly]));
  return { page, read, via, price, save, rates, setPrice };
}

for (const runtime of ['server', 'ios']) {
  test(runtime + ' • moving a game leaves the destination subscription price alone', UI, async t => {
    const { via, price, save, rates, read } = await open(t, runtime);
    await via.fill('Second Pass');
    await via.blur();
    assert.equal(await price.inputValue(), '17');
    await save();
    assert.equal((await read()).have_via, 'Second Pass');
    assert.equal((await rates())['Second Pass'], 17);
  });
  test(runtime + ' • an invalid monthly rate cannot erase a purchase', UI, async t => {
    const { page, read, via, price, save } = await open(t, runtime, null);
    await page.locator('#gh-ways [data-have="subscription"]').click();
    await via.fill('Third Pass');
    await price.fill('9.999');
    await save(400);
    const g = await read();
    assert.match(await page.locator('.toast-msg').last().innerText(), /monthly price/);
    assert.equal(g.have, 'bought');
    assert.equal(g.paid, 49);
  });
  test(runtime + ' • a new plan starts blank and drafts stay with their plan', UI, async t => {
    const { via, price, save, rates } = await open(t, runtime);
    await price.fill('11.95');
    await via.fill('Other Plan');
    assert.equal(await price.inputValue(), '');
    await via.fill('first   PASS');
    assert.equal(await price.inputValue(), '11.95');
    await save();
    assert.deepEqual(await rates(), { 'first PASS': 11.95, 'Second Pass': 17 });
  });

  test(runtime + ' • an unchanged form cannot replace a newer rate', UI, async t => {
    const { save, rates, setPrice } = await open(t, runtime);
    await setPrice('First Pass', 28);
    await save();
    assert.equal((await rates())['First Pass'], 28);
  });

  test(runtime + ' • another device changed the rate while I was typing', UI, async t => {
    const { page, save, rates, setPrice, price } = await open(t, runtime);
    await price.fill('11');
    await setPrice('First Pass', 28);
    await save(409);
    assert.equal((await rates())['First Pass'], 28);
    assert.match(await page.locator('.toast-msg').last().innerText(), /changed elsewhere/);
    assert.equal(await price.inputValue(), '11');
  });
}
