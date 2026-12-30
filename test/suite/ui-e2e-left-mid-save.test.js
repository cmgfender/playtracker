import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, openPage, PHONE, skipReason, startApp, waitView } from './helpers/ui-e2e-harness.js';

async function open(t, runtime) {
  const guard = installFetchGuard();
  t.after(() => guard.restore());
  const s = await startApp({ runtime });
  t.after(() => s.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const h = await openPage(browser, s.origin, { viewport: runtime === 'ios' ? PHONE : { width: 1250, height: 850 }, reducedMotion: 'reduce' });
  t.after(() => h.close());
  h.page.setDefaultTimeout(5500);
  return { s, p: h.page, rec: h.rec };
}

for (const runtime of ['server', 'ios']) {
  test(`${runtime} • Later pressed in Checkup and the page left at once: saved, and no error`, { skip: skipReason || false }, async (t) => {
    const { s, p, rec } = await open(t, runtime);
    for (const title of ['Fallout 76', 'Fallout 76 (PC)']) {
      const g = await s.ok('/games', { method: 'POST', body: { title, merge: false } });
      s.db.prepare("INSERT OR REPLACE INTO game_meta(game_id,igdb_id,matched_by,fetched_at) VALUES (?,11,'title',1)").run(g.id);
    }
    await p.goto(s.origin + '/librarian/review');
    await waitView(p);
    let answer; const held = new Promise((ok) => { answer = ok; });
    await p.route('**/api/v1/librarian/decision', async (r) => { await held; await r.continue(); });
    await p.locator('.lr-item').first().getByRole('button', { name: 'Later', exact: true }).click();
    await p.locator('a[href="/library"]:visible').first().click();
    await p.waitForFunction(() => location.pathname === '/library' && !document.querySelector('#lr-list'));
    const done = p.waitForResponse('**/api/v1/librarian/decision');
    answer();
    assert.equal((await done).status(), 200);
    await p.locator('#toasts').getByText('Deferred for seven days').waitFor();
    assert.doesNotMatch(await p.locator('body').innerText(), /Cannot read|null is not/);
    assert.deepEqual(rec.pageErrors, []);
  });
}

test('Diagnostics that cannot be read says why', { skip: skipReason || false }, async (t) => {
  const { s, p, rec } = await open(t, 'server');
  await p.goto(s.origin + '/system');
  await waitView(p);
  await p.route('**/api/v1/logs?limit=1000', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The log can’t be read"}' }));
  await p.locator('#sys-dl').click();
  await p.locator('#toasts').getByText('The log can’t be read').waitFor();
  assert.deepEqual(rec.pageErrors, []);
});
