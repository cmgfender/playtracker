import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, invariantViolations, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false, timeout: 90000 };
const password = 'import-fixture-only';

async function open(t, protectedServer = false, runtime='server', width=375) {
  const guard = installFetchGuard();
  const server = await startApp({runtime});
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
    guard.restore();
  });
  if (protectedServer) await server.ok('/auth/password', { method: 'PUT', body: {password} });
  const h = await openPage(browser,server.origin,{viewport:{width,height:667},reducedMotion:'reduce'});
  const {page} = h;
  page.setDefaultTimeout(12000);
  await page.addInitScript(mode => {
    window.vestigoApp = { mode, haptic() {}, nav() {}, openSettings() {} };
  },runtime === 'ios' ? 'device' : 'server');
  await page.goto(server.origin + '/settings#import');
  const login = async () => {
    await page.locator('#login-password').fill(password);
    await page.locator('#login-form button').click();
  };
  if (protectedServer) await login();
  await waitView(page);
  const text = page.locator('#imp-text');
  const paste = async csv => {
    if (!(await text.isVisible())) await page.locator('#imp-paste summary').click();
    await text.fill(csv);
    await page.locator('#imp-go').click();
    await page.locator('#imp-apply').waitFor();
  };
  const titles = () => server.db.prepare('SELECT title,playtime_min FROM entries ORDER BY id').all().map(r => [r.title,r.playtime_min]);
  return {...h, login, paste, titles, server, text};
}

test('First import • edit a paste, preview again and open the correct games on a phone', UI, async t => {
  const {page,rec,paste,titles,server,text} = await open(t);
  await paste('title,playtime_hours\nWrong file,500');
  const corrected = 'title,playtime_hours\nLake,1h 30m\nFog,0:99\n,33';
  await text.fill(corrected);
  assert.equal(await page.locator('#imp-apply').count(),0);
  await paste(corrected);
  const preview = await page.locator('#imp-r').innerText();
  assert.match(preview,/1 row skipped/);
  assert.match(preview,/1 playtime total/);
  assert.match(preview,/Fog/);
  assert.doesNotMatch(preview,/dated from the file/);
  assert.deepEqual(titles(),[]);
  await page.locator('#imp-apply').click();
  await page.locator('#imp-r a[href="/library"]').click();
  await page.locator('#lib-items .tile .t').filter({hasText:/^Lake$/}).waitFor();
  assert.deepEqual(titles(),[['Lake',90],['Fog',0]]);
  assert.deepEqual(invariantViolations(server.db),[]);
  assert.deepEqual(rec.pageErrors,[]);
});

test('First import • session ends between preview and confirmation with no automatic write after login', UI, async t => {
  const {page,ctx,rec,login,paste,titles} = await open(t,true);
  const data = 'title,playtime_hours\nLighthouse,6h';
  await paste(data);
  await ctx.clearCookies();
  await page.locator('#imp-apply').click();
  await page.locator('#login-password').waitFor();
  assert.deepEqual(titles(),[]);
  await login();
  await waitView(page);
  await page.locator('#imp-paste').waitFor();
  assert.equal(await page.locator('#imp-apply').count(),0);
  assert.deepEqual(titles(),[]);
  await paste(data);
  await page.locator('#imp-apply').click();
  await page.locator('#imp-r a[href="/library"]').waitFor();
  assert.deepEqual(titles(),[['Lighthouse',360]]);
  assert.deepEqual(rec.pageErrors,[]);
});

test('First import • a lost confirmation after commit never triggers another write', UI, async t => {
  const {page,paste,titles,rec} = await open(t);
  let writes = 0;
  await page.route(url => url.pathname === '/api/v1/import' && !url.searchParams.has('dry_run'),async route => {
    writes++;
    const response = await route.fetch();
    assert.equal(response.status(),200);
    await route.fulfill({status:200,contentType:'text/html',body:'<p>Temporarily unavailable</p>'});
  });
  await paste('title,playtime_minutes\nOrchard,42');
  await page.locator('#imp-apply').click();
  await page.locator('#imp-r').getByText(/check your library/i).waitFor();
  assert.doesNotMatch(await page.locator('#imp-r').innerText(),/✓ Imported/);
  assert.equal(writes,1);
  assert.deepEqual(titles(),[['Orchard',42]]);
  assert.deepEqual(rec.pageErrors,[]);
});

test('Import • a correction in a file needs its own review before replacing existing hours', UI, async t => {
  const {page,rec,paste,titles,server} = await open(t);
  await server.ok('/import', { method:'POST', body:{ games:[{ title:'Lighthouse', platform:'PC', playtime_minutes:3000 }] } });
  await paste('title,platform,playtime_minutes,vestigo_source_minutes\nLighthouse,PC,2399,3000');
  const result = page.locator('#imp-r');
  assert.match(await result.innerText(), /50h.*39h 59m/);
  assert.equal(await page.locator('#imp-review-0').count(), 0);
  await page.locator('#imp-apply').click();
  await page.locator('#imp-review-0').click();
  assert.deepEqual(titles(), [['Lighthouse',3000]]);
  await page.locator('#fx-go').click();
  await page.locator('#imp-review-0').filter({hasText:'Saved'}).waitFor();
  assert.deepEqual(titles(), [['Lighthouse',2399]]);
  assert.deepEqual(invariantViolations(server.db), []);
  assert.deepEqual(rec.pageErrors, []);
});

for (const mode of ['server','ios']) {
  test(mode+' • import review • a second tab adds a game and the file needs a fresh confirmation',UI,async t=>{
    const {page,paste,server,titles,rec}=await open(t,false,mode,320);
    const data='title,playtime_minutes\nLake,6016';
    await paste(data);
    const out=page.locator('#imp-r');
    const after=out.locator('.imp-totals > div').last();
    assert.match(await after.innerText(),/100h 16m/);
    await server.ok('/games',{method:'POST',body:{title:'Forest',history:{minutes:46}}});
    await out.locator('#imp-apply').click();
    const retry=out.getByRole('button',{name:'Preview again'});
    await retry.waitFor();
    assert.deepEqual(titles(),[['Forest',46]]);
    assert.equal(await out.locator('#imp-apply').count(),0);
    await retry.click();
    await out.locator('#imp-apply').waitFor();
    assert.match(await after.innerText(),/101h 2m/);
    assert.deepEqual(titles(),[['Forest',46]]);
    await out.locator('#imp-apply').click();
    await out.getByRole('link',{name:'View library'}).waitFor();
    assert.deepEqual(titles(),[['Forest',46],['Lake',6016]]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.deepEqual(rec.pageErrors,[]);
    assert.deepEqual(invariantViolations(server.db),[]);
  });
  test(mode+' • import review • a broken paste can be fixed in place and the good rows arrive once',UI,async t=>{
    const {page,text,paste,titles}=await open(t,false,mode,320);
    const first='title,playtime_hours\nLake,12,5\nPlain,1';
    const out=page.locator('#imp-r');
    await page.locator('#imp-paste summary').click();
    await text.fill(first);
    await page.locator('#imp-go').click();
    await out.getByText(/line 2/i).waitFor();
    assert.match(await out.innerText(),/quotes/);
    assert.equal(await out.locator('#imp-apply').count(),0);
    assert.equal(await text.inputValue(),first);
    assert.deepEqual(titles(),[]);
    const valid=first.replace('12,5','"12,5"');
    await paste(valid);
    assert.match(await out.innerText(),/13h 30m/);
    await out.locator('#imp-cancel').click();
    assert.deepEqual(titles(),[]);
    assert.equal(await text.inputValue(),valid);
    await paste(valid);
    await out.locator('#imp-apply').click();
    await out.getByRole('link',{name:'View library'}).waitFor();
    assert.deepEqual(titles(),[['Lake',750],['Plain',60]]);
    await paste(valid);
    assert.match(await out.innerText(),/Nothing new/);
    await out.locator('#imp-apply').click();
    await out.getByRole('link',{name:'View library'}).waitFor();
    assert.deepEqual(titles(),[['Lake',750],['Plain',60]]);
  });
  test(mode+' • import review • mixed JSON clearly separates excluded hours and names skipped sessions',UI,async t=>{
    const {page,paste,server}=await open(t,false,mode);
    const body={games:[
      {title:'Lake',minutes:34,sessions:[{date:'2024-01-01',minutes:30},{date:'2099-01-01',minutes:3}]},
      {title:'The other copy',minutes:125,excluded:true},
    ]};
    await paste(JSON.stringify(body));
    const out=page.locator('#imp-r');
    for(const receipt of [false,true]){
      if(receipt){
        await out.locator('#imp-apply').click();
        await out.getByRole('link',{name:'View library'}).waitFor();
      }
      const message=await out.innerText();
      assert.match(message,/1 session left out/);
      assert.match(message,/Check Lake/);
      assert.match(message,/2h 5m .*excluded/);
      assert.match(await out.locator('.imp-totals > div').last().innerText(),/34m/);
    }
    const life=await server.ok('/stats/lifetime');
    assert.deepEqual([life.games,life.total_minutes,life.excluded_minutes],[2,34,125]);
    assert.deepEqual(invariantViolations(server.db),[]);
  });
  test(mode+' • import review • a file with only non-game media explains what to export',UI,async t=>{
    const {page,text,titles}=await open(t,false,mode,320);
    await page.locator('#imp-paste summary').click();
    await text.fill('media_type,media_id,title,progress\nmovie,1,Arrival,1');
    await page.locator('#imp-go').click();
    const out=page.locator('#imp-r');
    await out.getByText('No games to import').waitFor();
    assert.match(await out.innerText(),/Only games transfer/);
    assert.doesNotMatch(await out.innerText(),/each game has a title|undefined|not defined/);
    assert.equal(await out.locator('#imp-apply').count(),0);
    assert.deepEqual(titles(),[]);
  });
}

for (const mode of ['server','ios']) {
  test(mode+' • short screen and keyboard • reach preview, cancel, fix and see the receipt without losing focus',UI,async t=>{
    const {page,paste,text,titles,settle}=await open(t,false,mode,320);
    await page.setViewportSize({width:320,height:568});
    const out=page.locator('#imp-r');
    const focus=()=>page.evaluate(()=>document.activeElement?.id);
    const visible=locator=>locator.evaluate(el=>{
      const r=el.getBoundingClientRect();
      const x=r.x+r.width/2;
      return [r.top+3,r.bottom-3].every(y=>el.contains(document.elementFromPoint(x,y)));
    });
    await paste('title,hours\nLake,12.5');
    await settle();
    assert.ok(await visible(page.locator('#imp-apply')),'The bottom navigation must not cover Import');
    assert.equal(await focus(),'imp-r');
    await page.keyboard.press('Tab');
    assert.equal(await focus(),'imp-apply');
    await page.keyboard.press('Tab');
    assert.equal(await focus(),'imp-cancel');
    await page.keyboard.press('Enter');
    assert.equal(await focus(),'imp-text');
    assert.deepEqual(titles(),[]);
    await text.fill('title,hours\nLake,12,5');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await out.getByText(/line 2/i).waitFor();
    await settle();
    assert.ok(await visible(out));
    assert.equal(await focus(),'imp-r');
    await paste('title,hours\nLake,12.5');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    const link=out.getByRole('link',{name:'View library'});
    await link.waitFor();
    await settle();
    assert.equal(await focus(),'imp-r');
    assert.ok(await visible(link));
    assert.deepEqual(titles(),[['Lake',750]]);
  });
}

test('Import • a newcomer can fix split hours and minutes using the example before committing',UI,async t=>{
  const {page,paste,titles,rec}=await open(t,false,'ios',320);
  const out=page.locator('#imp-r');
  await paste('Title,Hours,Minutes\nLake,2,15');
  assert.match(await out.innerText(),/Lake.*Using 15 minutes.*2:15/);
  assert.deepEqual(titles(),[]);
  await page.locator('#imp-cancel').click();
  await paste('Title,Hours\nLake,2:15');
  assert.doesNotMatch(await out.innerText(),/Using 15/);
  assert.match(await out.innerText(),/2h 15m/);
  await page.locator('#imp-apply').click();
  await out.getByRole('link',{name:'View library'}).waitFor();
  assert.deepEqual(titles(),[['Lake',135]]);
  assert.deepEqual(rec.pageErrors,[]);
});

for (const runtime of ['server', 'ios']) {
  test(runtime + ' • system changed after preview, check again before saving', UI, async t => {
    const { page, paste, titles, server, text, rec } = await open(t, false, runtime);
    const game = await server.ok('/games', { method: 'POST', body: { title: 'GoldenEye 007', played_on: 'N64' } });
    const csv = 'title,minutes,notes\nGoldenEye 007,120,On the N64';
    await paste(csv);
    await server.ok('/entries/' + game.entries[0].id, { method: 'PATCH', body: { played_on: 'Xbox' } });
    await page.locator('#imp-apply').click();
    await page.locator('#imp-recheck').waitFor();
    assert.match(await page.locator('#imp-r').innerText(), /no games were imported/i);
    assert.equal(await text.inputValue(), csv);
    assert.deepEqual(titles(), [['GoldenEye 007', 0]]);
    await page.locator('#imp-recheck').click();
    await page.locator('#imp-apply').waitFor();
    assert.deepEqual(titles(), [['GoldenEye 007', 0]], 'a new preview must not confirm itself');
    await page.locator('#imp-cancel').click();
    assert.equal(await text.inputValue(), csv);
    assert.deepEqual(titles(), [['GoldenEye 007', 0]]);
    assert.deepEqual(invariantViolations(server.db), []);
    assert.deepEqual(rec.pageErrors, []);
  });
}
