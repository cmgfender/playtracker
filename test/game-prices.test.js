import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/library-harness.js';

async function purchase(t) {
  const h = await startApp();
  t.after(() => h.close());
  const game = await h.createGame('Bridge of Clouds');
  const path = '/games/' + game.id;
  await h.patch(path, { have: 'bought', paid: 49 });
  await h.put('/subscriptions', { name: 'Pass', monthly: 17 });
  const change = {
    expected_game: { title: game.title, created_at: game.created_at },
    previous: { have: 'bought', have_via: null, paid: 49 },
    have: 'subscription', have_via: '  Pass ', paid: null, monthly: '9,95', expected_monthly: 17,
  };
  const save = (extra = {}, preview = false) => h.put(path + '/ownership' + (preview ? '?dry_run=true' : ''), { ...change, ...extra });
  const check = async (paid = 49, monthly = 17) => {
    const { data: g } = await h.get(path);
    assert.deepEqual([g.have, g.paid, g.have_via], ['bought', paid, null]);
    const prices = (await h.get('/subscriptions')).data.subscriptions;
    assert.deepEqual(prices, [{ name: 'Pass', monthly }]);
    const saved = JSON.parse(h.db.prepare("SELECT value FROM settings WHERE key = 'subscriptions'").get().value);
    assert.equal(saved.pass.monthly, monthly * 100);
  };
  return { h, save, path, check };
}

test('A preview changes neither the saved rate nor its cached value', async t => {
  const { h, save, check, path } = await purchase(t);
  const preview = await save({}, true);
  assert.equal(preview.status, 200);
  assert.equal(preview.data.subscriptions.pass.monthly, 995);
  await check();
  assert.equal((await save()).status, 200);
  assert.equal((await h.get(path)).data.have_via, 'Pass');
  assert.equal((await h.get('/subscriptions')).data.subscriptions[0].monthly, 9.95);
});

test('A failed game update rolls the shared rate back on disk and in memory', async t => {
  const { h, save, check } = await purchase(t);
  h.db.exec("CREATE TRIGGER fail_save BEFORE UPDATE OF have ON games BEGIN SELECT RAISE(ABORT, 'test write failed'); END");
  assert.equal((await save()).status, 500);
  await check();
});

test('Reject invalid names, amounts and stale games before either update', async t => {
  const { save, check } = await purchase(t);
  for (const wrong of [{ monthly: '12.345' }, { monthly: -1 }, { have_via: '   ' }, { have: 'disc' }]) {
    assert.equal((await save(wrong)).status, 400);
    await check();
  }
  assert.equal((await save({ expected_game: { title: 'Removed' } })).status, 409);
  await check();
});

test('An old editor cannot replace another device’s purchase or subscription rate', async t => {
  const { h, save, path, check } = await purchase(t);
  await h.put('/subscriptions', { name: 'Pass', monthly: 29 });
  assert.equal((await save()).status, 409);
  await check(49, 29);
  await h.patch(path, { paid: 5 });
  assert.equal((await save({ expected_monthly: 29 })).status, 409);
  await check(5, 29);
});
