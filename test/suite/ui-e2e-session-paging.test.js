import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, waitUntil, skipReason, invariantViolations } from './helpers/ui-e2e-harness.js';
const UI = { skip: skipReason || false, timeout: 60000 };
const base = Date.parse('2024-05-10T12:00:00Z');
const minute = 60000;

async function open(t, runtime) {
  const guard = installFetchGuard();
  t.after(() => guard.restore());
  const server = await startApp({ runtime });
  t.after(() => server.close());
  // Space out plays so the timeline does not fold them into one sitting.
  const sessions = Array.from({ length: 160 }, (_, i) => ({
    started_at: base + i * 12 * minute, minutes: 1, note: 'Level ' + i,
  }));
  await server.ok('/import', { method: 'POST', body: { games: [{ title: 'Lighthouse', sessions }] } });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const h = await openPage(browser, server.origin, runtime === 'ios' ? { phone: true, viewport: { width: 390, height: 844 } } : {});
  t.after(() => h.close());
  const { page } = h;
  page.setDefaultTimeout(8000);
  await page.goto(server.origin + '/sessions');
  await waitView(page);
  await page.locator('#s-select').click();
  const boxes = page.locator('#s-list [data-sel]');
  assert.equal(await boxes.count(), 150);
  const first = Number(await boxes.first().getAttribute('data-sel'));
  const more = async () => {
    const response = page.waitForResponse(r => r.url().includes('/api/v1/sessions?') && r.url().includes('before='));
    await page.locator('#s-more').scrollIntoViewIfNeeded();
    assert.equal((await response).status(), 200);
    await h.settle();
  };
  return { ...h, server, boxes, first, more };
}

for (const runtime of ['server', 'ios']) {
  for (const replace of [false, true]) {
    test(runtime + ' • scrolling after a selected play was ' + (replace ? 'replaced by another game' : 'moved to an earlier date'), UI, async t => {
      const { server, page, boxes, first, more, settle } = await open(t, runtime);
      await boxes.first().check();
      await boxes.nth(1).check();
      const earlier = { started_at: base - 10 * minute, ended_at: base - 9 * minute };
      if (replace) {
        // The newest session has the largest id. Deleting it lets SQLite reuse that id.
        const game = await server.ok('/games', { method: 'POST', body: { title: 'Harbour' } });
        await server.ok('/sessions/' + first, { method: 'DELETE' });
        const replacement = await server.ok('/sessions', { method: 'POST', body: {
          game_id: game.id, minutes: 1, ...earlier, note: 'A different game'
        } });
        assert.equal(replacement.id, first);
      } else {
        await server.ok('/sessions/' + first, { method: 'PATCH', body: { ...earlier, note: 'New date' } });
      }
      const snapshot = () => server.db.prepare('SELECT * FROM sessions ORDER BY id').all();
      const saved = snapshot();
      const writes = [];
      page.on('request', r => { if (r.url().includes('/sessions/bulk')) writes.push(r.url()); });
      await more();
      assert.equal(await page.locator('#s-bulk-n').innerText(), '0 selected');
      assert.equal(await page.locator('[data-sel]:checked').count(), 0);
      await page.locator('.toast-msg').filter({ hasText: 'Select your plays again' }).waitFor();
      await page.locator('[data-bulk=' + (replace ? 'delete' : 'baseline') + ']').click();
      await settle();
      assert.deepEqual(writes, []);
      assert.deepEqual(snapshot(), saved);
      if (await boxes.count() < 160) await more();
      const ids = await boxes.evaluateAll(rows => rows.map(row => Number(row.dataset.sel)));
      assert.equal(ids.length, 160);
      assert.equal(new Set(ids).size, 160);
      assert.equal(ids.at(-1), first);
      // A new range must not extend from the last selection before the refresh.
      await boxes.last().click({ modifiers: ['Shift'] });
      assert.equal(await page.locator('#s-bulk-n').innerText(), '1 selected');
      assert.deepEqual(invariantViolations(server.db), []);
    });
  }

  test(runtime + ' • an ordinary page boundary preserves the exact selection', UI, async t => {
    const { server, page, boxes, first, more } = await open(t, runtime);
    await boxes.first().check();
    await more();
    assert.equal(await boxes.count(), 160);
    await boxes.last().check();
    const last = Number(await boxes.last().getAttribute('data-sel'));
    await page.locator('[data-bulk=baseline]').click();
    await waitUntil(async () => await boxes.count() === 0);
    const changed = server.db.prepare("SELECT id FROM sessions WHERE kind = 'baseline' ORDER BY id DESC").all();
    assert.deepEqual(changed.map(x => x.id), [first, last]);
    assert.deepEqual(invariantViolations(server.db), []);
  });
}

for (const runtime of ['server', 'ios']) test(runtime + ' • leaving Sessions before a bulk reply still offers Undo', UI, async t => {
  const { page, boxes, server, first, settle } = await open(t, runtime);
  await boxes.first().check();
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/sessions/bulk', async route => { await held; await route.continue(); });
  const sent = page.waitForRequest('**/sessions/bulk');
  await page.locator('[data-bulk=baseline]').click();
  await sent;
  try {
    await page.evaluate(async () => { (await import('/app.js')).navigate('/library', { root: true }); });
    await page.locator('#lib-items').waitFor();
    await waitView(page);
  } finally { release(); }
  await settle();
  assert.equal(server.db.prepare('SELECT kind FROM sessions WHERE id=?').get(first).kind, 'baseline');
  assert.deepEqual(await page.locator('.toast.bad .toast-msg').allTextContents(), []);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await waitUntil(() => server.db.prepare('SELECT kind FROM sessions WHERE id=?').get(first)?.kind === 'play');
  await settle();
  assert.equal(new URL(page.url()).pathname, '/library');
  assert.deepEqual(await page.locator('.toast.bad .toast-msg').allTextContents(), []);
});
