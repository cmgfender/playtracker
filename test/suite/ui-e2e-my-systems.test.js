import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, PHONE, skipReason, invariantViolations } from './helpers/ui-e2e-harness.js';

async function fixture(t,runtime) {
  const guard=installFetchGuard();
  t.after(()=>guard.restore());
  const s=await startApp({runtime});
  t.after(()=>s.close());
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const {page,rec}=await openPage(browser,s.origin,{viewport:PHONE});
  page.setDefaultTimeout(12000);
  return {page,rec,s};
}

for (const runtime of ['server','ios']) test('My systems • from console names alone to a reviewed library on '+runtime,{skip:skipReason || false},async t=>{
  const {page,rec,s}=await fixture(t,runtime);
  const card=name=>page.getByRole('article',{name,exact:true});
  const jump=id=>page.locator('.mem-steps [data-visit="'+id+'"]').click();
  const pick=id=>page.locator('[data-console="'+id+'"]').click();
  const fits=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await page.goto(s.origin+'/librarian/remember');
  await waitView(page);
  await page.locator('.mem-intro [data-edit-systems]').click();
  await page.setViewportSize({width:320,height:640});
  await fits();
  assert.ok(await page.locator('[data-start-systems]').isDisabled());
  const filter=page.locator('[data-filter-consoles]');
  await filter.fill('GBA SP');
  await pick('gba');
  await filter.fill('Nintendo DS');
  await pick('nds');
  await filter.fill('');
  await pick('n64');
  await pick('ps2');
  await page.locator('[data-start-systems]').click();
  await fits();
  assert.equal(await page.locator('.mem-feature h2').textContent(),'Game Boy Advance');
  const first='Golden Sun', sequel='Golden Sun: The Lost Age', third='Golden Sun: Dark Dawn';
  await card(first).locator('[data-pick=beaten]').click();
  await card(sequel).locator('[data-pick=beaten]').click();
  await card('Advance Wars').locator('[data-maybe]').click();
  await page.locator('[data-relative]').filter({hasText:third}).click();
  assert.equal(await page.locator('.mem-located h3').innerText(),third);
  await jump('n64');
  await page.locator('[data-next-set]').click();
  const titles=()=>page.locator('.mem-game h3').allTextContents();
  const second=await titles();
  await page.locator('[data-see-later]').click();
  assert.deepEqual(await titles(),['Advance Wars']);
  await page.locator('[data-return-games]').click();
  assert.deepEqual(await titles(),second);
  await page.locator('[data-go]').click();
  await page.locator('.mem-review').waitFor();
  assert.equal(await page.locator('.mem-line').count(),2);
  assert.doesNotMatch(await page.locator('.mem-review').innerText(),/Advance Wars|Dark Dawn/);
  assert.equal(s.db.prepare('SELECT count(*) n FROM games').get().n,0);
  await page.locator('[data-go]').click();
  await page.locator('.lr-continue').click();
  await page.locator('.mem-feature h2').waitFor();
  assert.deepEqual(await titles(),second);
  await jump('gba');
  assert.equal(await card(first).count(),0);
  assert.equal(await card(sequel).count(),0);
  await page.locator('[data-see-later]').click();
  assert.deepEqual(await titles(),['Advance Wars']);
  await fits();
  assert.equal(s.db.prepare('SELECT count(*) n FROM games WHERE status=? AND beaten_on IS NULL').get('beaten').n,2);
  assert.equal(s.db.prepare('SELECT sum(playtime_min) n FROM entries').get().n,0);
  assert.equal(s.db.prepare('SELECT count(*) n FROM play_days').get().n,0);
  assert.deepEqual(invariantViolations(s.db),[]);
  assert.deepEqual(rec.pageErrors,[]);
  assert.deepEqual(rec.consoleErrors,[]);
});

test('My systems • only the system in view is requested, and no result disappears between pages',{skip:skipReason || false},async t=>{
  const {page,rec,s}=await fixture(t,'server');
  const calls=[];
  s.app.igdb.configured=()=>true;
  s.app.igdb.browseReleases=async ({ids,page})=>{
    calls.push({ids,page});
    return Array.from({length:page?8:40},(_,i)=>({id:500+page*40+i,name:'Lake '+(page*40+i),
      release_dates:[{platform:24,y:2002,release_region:{region:'North America'}}]}));
  };
  await page.goto(s.origin+'/librarian/remember');
  await waitView(page);
  await page.locator('.mem-intro [data-edit-systems]').click();
  for(const id of ['gba','n64','ps1','ps2','ps3']) await page.locator('[data-console="'+id+'"]').click();
  await page.locator('[data-start-systems]').click();
  await page.locator('[data-next-set]').click();
  await page.locator('[data-next-set]').filter({hasText:'More from IGDB'}).click();
  const titles=()=>page.locator('.mem-game h3').allTextContents();
  const games=await titles();
  for(let i=0;i<6;i++) {
    await page.locator('[data-next-set]').click();
    games.push(...await titles());
  }
  assert.deepEqual(calls,[{ids:[24],page:0}]);
  await page.locator('[data-more]').click();
  await page.getByRole('article',{name:'Lake 40',exact:true}).waitFor();
  games.push(...await titles());
  await page.locator('[data-next-set]').click();
  games.push(...await titles());
  assert.deepEqual(games,Array.from({length:48},(_,i)=>'Lake '+i));
  assert.deepEqual(calls,[{ids:[24],page:0},{ids:[24],page:1}]);
  assert.deepEqual(rec.pageErrors,[]);
  assert.deepEqual(rec.consoleErrors,[]);
});
