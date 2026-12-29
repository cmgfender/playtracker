import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason, PHONE } from './helpers/ui-e2e-harness.js';

async function prepare(t, path, hide = '') {
  const guard = installFetchGuard();
  t.after(() => guard.restore());
  const server = await startApp();
  t.after(() => server.close());
  const { id } = await server.ok('/games', {method:'POST',body:{title:'Night Orchard'}});
  server.db.prepare("INSERT INTO game_tags (game_id,kind,name) VALUES (?, 'genre', 'Puzzle')").run(id);
  for (let i = 1; i <= 3; i++) await server.ok('/sessions', {method:'POST',body:{game_id:id, minutes:540, started_at:new Date(2023,3,i,8).getTime()}});
  const awards = await server.ok('/stats/milestones?all=true');
  assert.ok(awards.categories.genres);
  if (hide) await server.ok('/settings',{method:'PUT',body:{hide_info:hide}});
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const h = await openPage(browser,server.origin,{viewport:PHONE});
  t.after(() => h.close());
  await h.page.goto(server.origin+path);
  await waitView(h.page);
  return { page:h.page, awards };
}

test('hidden genres stay off the trophy shelves and out of the totals', {skip:skipReason || false}, async t => {
  const {page,awards} = await prepare(t,'/milestones?show=all','genres');
  assert.equal(await page.locator('[data-cat="genres"]').count(),0);
  assert.doesNotMatch(await page.locator('.tc-case').innerText(),/Puzzle/);
  assert.equal(await page.locator('.tc-big b').innerText(),String(awards.total-awards.categories.genres));
});

test('opening an unavailable category selects All and keyboard focus stays on the filter', {skip:skipReason || false}, async t => {
  const {page} = await prepare(t,'/milestones?category=achievements&show=all','achievements');
  assert.equal(await page.locator('[data-cat=""]').getAttribute('aria-pressed'),'true');
  assert.ok(await page.locator('.ms-year').count());
  const field = page.locator('[data-cat="playtime"]');
  await field.focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('[data-cat="playtime"]:focus').count(),1);
  const highlights = page.locator('[data-every="0"]');
  await highlights.focus();
  await page.keyboard.press('Space');
  assert.equal(await page.locator('[data-every="0"]:focus').count(),1);
  assert.equal(await highlights.getAttribute('aria-checked'),'true');
  // (one of two: a radio, not a toggle as well)
  assert.equal(await page.locator('.seg [aria-pressed]').count(),0);
});
