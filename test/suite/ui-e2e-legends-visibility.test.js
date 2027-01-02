import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, openPage, startApp, skipReason, waitView, PHONE } from './helpers/ui-e2e-harness.js';

async function tagged(t) {
  const guard = installFetchGuard();
  t.after(() => guard.restore());
  const s = await startApp();
  t.after(() => s.close());
  const put = s.db.prepare('INSERT INTO game_tags (game_id,kind,name) VALUES(?,?,?)');
  for (let i=1;i<=5;i++) {
    const {id} = await s.ok('/games',{method:'POST',body:{title:'Orchard '+i}});
    await s.ok('/sessions',{method:'POST',body:{game_id:id,date:'2024-05-0'+i,minutes:30}});
    put.run(id,'genre','Puzzle');
    put.run(id,'developer','Nintendo EPD');
  }
  return s;
}

test('genre and maker cards on TV follow What to show without changing the underlying lists', async t => {
  const s = await tagged(t);
  const before = await s.ok('/showcase');
  assert.ok(before.legends.some(l=>l.kind==='genre'));
  assert.ok(before.legends.some(l=>l.kind==='maker'));
  await s.ok('/settings',{method:'PUT',body:{hide_info:'genres'}});
  const after = await s.ok('/showcase');
  assert.deepEqual(after.legends, before.legends.filter(x=>!['genre','maker'].includes(x.kind)));
  assert.deepEqual(after.lifetime,before.lifetime);
  assert.ok((await s.ok('/legends')).genres.length);
  await s.ok('/settings',{method:'PUT',body:{hide_info:''}});
  assert.deepEqual((await s.ok('/showcase')).legends,before.legends);
});

test('hidden genre and maker sections stay out of Legends and saved links offer a way back', {skip:skipReason || false}, async t => {
  const s = await tagged(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const h = await openPage(browser,s.origin,{viewport:PHONE});
  t.after(() => h.close());
  const {page} = h;
  const visit = async path => { await page.goto(s.origin+path); await waitView(page); };
  const list = page.locator('#lg-genres, #lg-makers');
  await visit('/legends');
  assert.equal(await list.count(),2);
  await s.ok('/settings',{method:'PUT',body:{hide_info:'genres'}});
  await visit('/legends');
  assert.equal(await list.count(),0);
  for (const path of ['/legend/genre/puzzle','/legend/maker/nintendo','/legend/developers/all','/legend/developer/d-nintendo%20epd']) {
    await visit(path);
    assert.equal(await page.locator('#view a[href="/settings#show"]').count(),1);
    assert.doesNotMatch(await page.locator('#view').innerText(),/Nintendo|Puzzle games/);
  }
  await s.ok('/settings',{method:'PUT',body:{hide_info:''}});
  await visit('/legends');
  assert.equal(await list.count(),2);
  assert.deepEqual(h.rec.pageErrors,[]);
});

test('on a phone find a developer, explore play order and return to the directory', {skip:skipReason || false}, async t => {
  const s = await tagged(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const h = await openPage(browser,s.origin,{viewport:PHONE});
  t.after(() => h.close());
  const {page} = h;
  await page.goto(s.origin+'/legends');
  await page.locator('#view a[href="/legend/developers/all"]').click();
  const find = page.locator('#dev-find');
  await find.fill('nowhere');
  assert.equal(await page.locator('#dev-cards a').count(),0);
  await find.fill('planning and development');
  assert.match(await page.locator('#dev-cards').innerText(),/Nintendo EPD/,'by another of its names');
  await find.fill('ePd');
  await page.locator('#dev-cards a').click();
  await page.locator('.sp-hero h1', { hasText: 'Nintendo EPD' }).waitFor();
  assert.ok(await page.locator('#sp-map, .sp-map').count(), 'what it makes, with the games you do not have');
  await page.locator('#lg-series [data-main="0"]').click();
  await page.locator('#lg-series [data-order="yours"]').click();
  const mine = page.locator('#fr-items-w a[href^="/game/"]');
  assert.match(await mine.first().innerText(),/Orchard 1/);
  assert.equal(await mine.count(),5);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing runs off the side');
  await page.locator('#view a[href="/legend/developers/all"]').click();
  await find.waitFor();
  assert.ok(await page.locator('#fr-others a', { hasText: 'FromSoftware' }).count(), 'the ones you have nothing of are below');
  await page.locator('#fr-others a', { hasText: 'FromSoftware' }).click();
  await page.locator('.sp-hero h1', { hasText: 'FromSoftware' }).waitFor();
  assert.match(await page.locator('#view').innerText(),/best-known games played yet/);
  await page.goBack();
  await find.waitFor();
  assert.deepEqual(h.rec.pageErrors,[]);
});
