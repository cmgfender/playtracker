import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

let browser, guard;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); guard?.restore(); });
// Populate a library before the first browser visit. No live provider traffic.
async function populate(s,{size=1200, mode='ok',manual=false,recent=false}={}){
  const now=Date.now(), day=86400000;
  const games=['Hades','GoldenEye 007','Super Smash Bros. Melee','Final Fantasy VII','Half-Life 2','Risk of Rain','Portal 2','Hollow Knight','Super Mario 64','Mass Effect 2'];
  const names=['Arcadia','Valley','Meridian','Forest','Horizons','Pilot','Empire','Kingdom','Moonlight','City','Orchard','Oasis','Citadel','Ocean','Ridge','Starfall','Outpost','Summit','Harbor','Sky','Cove','Voyage','Journey','Forge','Lake','Sunset','Racer','Meteor','Alley','River','Field','Festival','Crossing','Lighthouse','Planet','Wings','Courier','Airship','Odyssey','Studio'];
  games[13] = 'Chrono Trigger';
  const title=i=>games[i] || names[i%40]+' '+names[Math.floor(i/40)%40]+' '+String.fromCharCode(65+Math.floor(i/1600));
  const platforms=['steam','xbox','psn'];
  const create=(i)=>({id:'game-'+i,title:title(i),playtime_minutes:i%5===3 ? 0 : i===0? 5670 : (i*839)%1800+5});
  if(manual && !size) return;
  if(manual){
    await s.ok('/import',{method:'POST',body:{games:Array.from({length:size},(_,i)=>({...create(i),platform:platforms[i%3]}))}});
    return;
  }
  for (let k=0;k<3;k++){
    const a=await s.ok('/accounts',{method:'POST',body:{platform:'custom',name:['PC games','Family Xbox','PlayStation'][k],sync:false}});
    const rows=[];
    for(let i=k;i<size;i+=3) rows.push(create(i));
    if(k) rows.push(create(0));
    if(recent) for(let i=0;i<rows.length;i+=36) rows[i].last_played_at=now-((i+k)%200+1)*day;
    await s.ok('/accounts/'+a.id+'/report',{method:'POST',body:{games:rows}});
    const platform=platforms[k];
    s.db.prepare('UPDATE entries SET platform=? WHERE account_id=?').run(platform,a.id);
    const status=k===1?mode:'ok';
    const msg=mode==='partial'?'75 titles deferred to stay within the OpenXBL hourly limit':mode==='warning'?'Could not read some titles':mode==='error'?'Sign in again':null;
    s.db.prepare('UPDATE accounts SET platform=?,last_sync_at=?,last_status=?,last_error=? WHERE id=?')
      .run(platform,status==='pending'?null:now-(k?35:2)*60000,status==='partial'?'warning':status,k===1?msg:null,a.id);
  }
}

function scenario(name, opts, check) {
  test('Full library • ' + name, { skip: skipReason || false }, async t => {
    const s = await startApp({ runtime: opts.runtime || 'server' });
    t.after(() => s.close());
    await populate(s, opts);
    await opts.prepare?.(s);
    const h = await openPage(browser, s.origin, { viewport: { width: opts.width || 375, height: 812 }, reducedMotion: 'reduce' });
    t.after(() => h.close());
    const p = h.page;
    p.setDefaultTimeout(5500);
    if (opts.app) await p.addInitScript(demo => {
      window.vestigoApp = Object.freeze({mode:'device',demo,version:'1.0',nav(){},haptic(){},openSettings(){}});
    }, opts.app==='demo');
    if (opts.storage) await p.addInitScript(entries => {
      for (const [k,v] of Object.entries(entries)) localStorage.setItem(k,v);
    }, opts.storage);
    await p.goto(s.origin + (opts.path || '/'));
    await waitView(p);
    await h.settle();
    await check(p, s);
    assert.deepEqual(h.rec.pageErrors, []);
    assert.deepEqual(h.rec.httpErrors, []);
    assert.equal(guard.external.length, 0);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });
}

scenario('a good Steam sync cannot mask an Xbox warning', {mode:'warning'}, async p => {
  const view = p.locator('#view');
  assert.doesNotMatch(await view.innerText(), /Up to date/);
  const link = view.getByRole('link',{name:/Family Xbox needs attention/});
  assert.ok(await link.isVisible());
  assert.ok((await link.boundingBox()).y < 720);
  await link.click();
  await p.waitForURL('**/accounts');
  await waitView(p);
  assert.match(await view.innerText(), /Could not read some titles/);
});

scenario('a first visit explains lifetime hours and lets me find an unplayed game', {}, async p => {
  const guide = p.getByRole('region', {name:'Your library'});
  assert.ok(await guide.isVisible());
  const log = guide.getByRole('button',{name:'Add play'});
  assert.ok(await log.isVisible());
  assert.notEqual(await log.evaluate(b => getComputedStyle(b).position),'fixed');
  const text = await guide.innerText();
  assert.match(text, /1,200 games/);
  assert.match(text, /14,745h/);
  assert.match(text, /tracked sessions/i);
  assert.doesNotMatch(await p.locator('#view h1').innerText(), /0m this week/);
  await guide.getByRole('button',{name:'Find a game'}).click();
  const box = p.getByRole('combobox',{name:/Search games/});
  await box.fill('final fantasy vii');
  await p.locator('#pal-list').getByRole('option',{name:/Final Fantasy VII/i}).first().click();
  await p.waitForURL(/\/game\/\d+/);
  await waitView(p);
  assert.match(await p.locator('#view').innerText(), /Final Fantasy VII/);
  await p.goBack();
  await waitView(p);
  await guide.getByRole('button',{name:'Dismiss library overview'}).click();
  await guide.waitFor({state:'detached'});
  await p.reload();
  await waitView(p);
  assert.equal(await guide.count(), 0);
});

scenario('three copies of one game are three comparisons', {width:1280}, async p => {
  const view = p.locator('#view');
  assert.doesNotMatch(await view.innerText(), /3 games may be counted twice/);
  const pairs = view.getByRole('link',{name:/3 pairs of copies/});
  assert.ok(await pairs.isVisible());
  await pairs.click();
  await p.waitForURL('**/librarian/duplicates');
  await waitView(p);
  const first = view.locator('.dc-item').first();
  await first.getByRole('link',{name:'Hades'}).waitFor();
  await first.getByText(/This pair accounts for 189h of 283h 30m/).waitFor();
  await first.getByRole('button',{name:'Choose which copy to count'}).click();
  const dialog = p.getByRole('dialog');
  await dialog.getByText(/189h will still count/).first().waitFor();
  await p.keyboard.press('Escape');
});

for (const [mode, expect] of [
  ['partial',/Family Xbox importing .*75 titles left/],
  ['pending',/Family Xbox .*checked yet/],
  ['error',/Family Xbox couldn’t be checked/],
]) scenario(mode + ' remains visible when suggestions are folded', {size:90,width:320,mode}, async p => {
  const view = p.locator('#view');
  assert.doesNotMatch(await view.innerText(),/Up to date/);
  assert.ok(await view.getByRole('link',{name:expect}).first().isVisible());
});

scenario('review separates optional dates and filters by the account shown', {path:'/librarian'}, async (p,s) => {
  const overview = await s.ok('/librarian/overview');
  assert.equal(overview.optional_dates,962);
  const start = p.locator('#lr-review');
  assert.match(await start.innerText(),/32 suggestions/);
  await start.click();
  await waitView(p);
  const hero = p.locator('.lr-hero');
  assert.match(await hero.innerText(),/32 items to review/);
  await hero.getByRole('button',{name:/Check hours/}).click();
  const group = p.locator('[data-group=Hours]');
  assert.equal(await group.getAttribute('aria-pressed'),'true');
  assert.equal(await p.locator('.lr-item').count(),3);
  const query = p.locator('#lr-filter');
  await query.fill('FAMILY Xbox');
  assert.equal(await p.locator('.lr-item').count(),2);
  assert.equal(await p.locator('[data-state=open] span').innerText(),'2');
  assert.match(await group.innerText(), /Hours 2/);
  await query.fill('Há-des');
  assert.equal(await p.locator('[data-state=details] span').innerText(),'4','accents and marks do not matter');
  await p.locator('[data-state=details]').click();
  await p.locator('[data-group=Dates]').click();
  assert.equal(await p.locator('.lr-item').count(),3);
  assert.doesNotMatch(await p.locator('#lr-list').innerText(),/Needs review|Connect Game details/);
  assert.equal((await s.ok('/librarian/overview')).total,overview.total);
});

scenario('Xbox shortcut includes unplayed titles despite the default view', {
  prepare: s => s.ok('/settings',{method:'PUT',body:{library_hide_unplayed:true}})
}, async p => {
  await p.getByRole('navigation',{name:'Browse by platform'}).getByRole('link',{name:'Xbox'}).click();
  await waitView(p);
  const url = new URL(p.url());
  assert.equal(url.searchParams.get('platform'),'xbox');
  assert.equal(url.searchParams.get('played'),'');
  await p.locator('#lib-q').fill('Chrono Trigger');
  await p.locator('#lib-items').getByRole('link',{name:/Chrono Trigger/}).first().waitFor();
});

scenario('the exact title still wins after six sequels and spin-offs', {
  size: 90,
  prepare: async s => {
    for (const title of ['Halo Wars','Halo Reach','Halo 2','Halo 3','Halo 4','Halo Infinite','Halo 5','Halo'])
      await s.ok('/games',{method:'POST',body:{title,merge:false}});
  }
}, async (p,s) => {
  await p.getByRole('button',{name:'Find a game', exact:true}).click();
  await p.locator('#pal-q').fill('Halo');
  const options = p.locator('#pal-list [role=option]');
  await options.first().filter({hasText:/Halo/}).waitFor();
  assert.doesNotMatch(await p.locator('#pal-list').innerText(),/Not in your library|Add “Halo” as a game/);
  await p.locator('#pal-list').getByText('See all 8 matches').click();
  await p.waitForURL(/\/library\?/);
  await waitView(p);
  assert.equal(await p.locator('#lib-items a[data-link]').count(),8);
  await p.goBack();
  await waitView(p);
  await p.getByRole('button',{name:'Find a game',exact:true}).click();
  await p.locator('#pal-q').fill('Halo');
  await options.first().filter({hasText:/Halo/}).waitFor();
  await options.first().click();
  await p.waitForURL(/\/game\/\d+/);
  assert.equal((await s.ok('/games/'+p.url().split('/').pop())).title,'Halo');
  await p.goto(s.origin+'/librarian');
  await waitView(p);
  await p.locator('#lr-find').fill('Halo');
  const first = p.locator('.lr-matches a').first();
  await first.waitFor();
  const game = new URL(await first.getAttribute('href'),s.origin).searchParams.get('game');
  assert.equal((await s.ok('/games/'+game)).title,'Halo');
});

scenario('Back returns to the same title after browsing several pages', {path:'/library?sort=title'},async p=>{
  const links = p.locator('#lib-items a[data-link]');
  for(const index of [120,240,360]){
    await p.locator('#lib-more').scrollIntoViewIfNeeded();
    await links.nth(index).waitFor();
  }
  const link = links.nth(409);
  const href = await link.getAttribute('href');
  await link.click();
  await p.waitForURL('**'+href);
  await waitView(p);
  await p.goBack();
  await waitView(p);
  await p.waitForFunction(path => document.activeElement?.getAttribute('href') === path, href);
  const restored = p.locator('#lib-items a[href="'+href+'"]');
  const box = await restored.boundingBox();
  assert.ok(box.y > 48 && box.y < 730);
  // the games above it come as you scroll up to them
  for(let i=0;i<40 && await p.locator('.lib-gap').count();i++){
    await p.evaluate(() => window.scrollBy(0,-1500));
    await p.waitForTimeout(80);
  }
  await p.waitForFunction(() => document.querySelectorAll('#lib-items a[data-link]').length >= 480);
  const paths = await links.evaluateAll(rows => rows.map(a => a.getAttribute('href')));
  assert.equal(new Set(paths).size,paths.length);
  assert.ok(paths.includes(href));
});

scenario('a manual library can be explored without adding an account', {size:50,manual:true},async p=>{
  assert.doesNotMatch(await p.locator('#view').innerText(), /Up to date|Connect an account/);
  await p.getByRole('link',{name:'Browse library'}).click();
  await waitView(p);
  assert.match(await p.locator('#lib-count').innerText(),/50 games/);
});

scenario('a hosted library with no minutes reports what is known', {
  size:0,manual:true,
  prepare: async s=>{
    for(const title of ['Half-Life','Hades','Halo','Halo Wars'])
      await s.ok('/games',{method:'POST',body:{title}});
  }
},async p=>{
  const guide=p.getByRole('region',{name:'Your library'});
  assert.match(await guide.innerText(),/No playtime recorded yet/);
  assert.doesNotMatch(await guide.innerText(),/already count|0m this week/);
});

scenario('a new visit on the phone with a large account', {runtime:'ios',app:'device',size:300,mode:'partial'},async p=>{
  const view=p.locator('#view');
  assert.match(await view.innerText(),/300 games/);
  assert.match(await view.innerText(),/75 titles left/);
  assert.equal(await p.locator('#fab-log').isVisible(),false);
  await view.getByRole('button',{name:'Find a game'}).click();
  await p.locator('#pal-q').fill('goldeneye');
  await p.locator('#pal-list').getByRole('option',{name:/GoldenEye 007/}).first().click();
  await p.waitForURL(/\/game\/\d+/);
});

for(const [name,opts] of [
  ['sample app',{runtime:'ios',app:'demo'}],
  ['existing setup checklist',{storage:{'vg-firstrun':'1'}}],
  ['custom home',{prepare:s=>s.ok('/settings',{method:'PUT',body:{dashboard_layout:'recent,-suggest'}})}],
]) scenario(name+' keeps its own first screen', {size:90,...opts},async p=>{
  assert.equal(await p.locator('.library-overview').count(),0);
  if (opts.storage) assert.ok(await p.locator('#checklist').isVisible());
});
