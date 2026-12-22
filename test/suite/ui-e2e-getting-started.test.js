import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium, installFetchGuard, startApp, openPage, waitView, skipReason, invariantViolations} from './helpers/ui-e2e-harness.js';

let browser,guard;
before(async()=>{
  if(skipReason) return;
  guard=installFetchGuard();
  browser=await chromium.launch();
});
after(async()=>{await browser?.close();guard?.restore();});

const post=body=>({method:'POST',body});
const create=(s,opt={})=>s.ok('/games',post({title:'Harvest Moon 64',played_on:'Nintendo 64',merge:false,...opt}));
const tracker=(s,name='Family console')=>s.ok('/accounts',post({platform:'custom',name,sync:false}));
const report=(s,a,games)=>s.ok('/accounts/'+a.id+'/report',post({games:games.map(([title,minutes],i)=>({title,id:String(i+1),playtime_minutes:minutes}))}));
function visit(name,run,modes=['server','ios']) {
  for(const runtime of modes) test(runtime+' • first visit • '+name,{skip:skipReason||false},async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const h=await openPage(browser,s.origin,{viewport:{width:runtime==='ios'?375:320,height:667},reducedMotion:'reduce'});
    t.after(()=>h.close());
    const p=h.page, view=p.locator('#view');
    p.setDefaultTimeout(4000);
    if(runtime==='ios') await p.addInitScript(()=>{
      window.vestigoApp=Object.freeze({mode:'device',version:'1.0',nav(){},haptic(){},openSettings(){}});
    });
    const check=async()=>{
      await h.settle();
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Fits phone');
      assert.doesNotMatch(await view.innerText(),/undefined|\bNaN\b|\[object Object\]|Something went wrong/);
    };
    const go=async route=>{await p.goto(s.origin+route);await waitView(p);await check();};
    const link=name=>view.getByRole('link',{name,exact:true});
    const button=name=>view.getByRole('button',{name,exact:true});
    await run({s,p,go,check,view,link,button,h});
    await check();
    assert.deepEqual(h.rec.pageErrors,[]);
    assert.deepEqual(h.rec.httpErrors,[]);
    assert.deepEqual(invariantViolations(s.db),[]);
    assert.equal(guard.external.length,0);
  });
}

visit('one account’s Games shows only that account, including games with no hours',async({s,p,go})=>{
  const first=await tracker(s,'Upstairs');
  const other=await tracker(s,'Downstairs');
  await report(s,first,[['Dusk',754],['Still sealed',0]]);
  await report(s,other,[['Another game',231],['Dusk',30]]);
  await s.ok('/settings',{method:'PUT',body:{library_hide_unplayed:true}});
  await go('/accounts');
  const card=p.locator('.acct').filter({hasText:'Upstairs'});
  await card.getByRole('link',{name:'Games'}).click();
  await p.locator('#lib-count').filter({hasText:/game/}).waitFor();
  assert.match(await p.locator('#lib-count').innerText(),/2 games · 12h 34m for Upstairs/);
  assert.equal(new URL(p.url()).searchParams.get('account_id'),String(first.id));
  for(const pass of [0,1]){
    if(pass) {await p.reload();await waitView(p);}
    await p.locator('#lib-items .tile .t').filter({hasText:/^Still sealed$/}).first().waitFor();
    assert.doesNotMatch(await p.locator('#lib-items').innerText(),/Another game/);
  }
  assert.equal((await s.ok('/settings')).library_hide_unplayed,true);
});

visit('a connected tracker is waiting for a report, not another signup',async({s,go,view})=>{
  await tracker(s);
  for (const path of ['/library','/stats','/you','/','/insights','/wrapped/1999']) {
    await go(path);
    assert.match(await view.innerText(),/first report/i,path);
    assert.equal(await view.locator('a[href="/accounts"]').first().isVisible(),true,path);
    assert.equal(await view.locator('a[href="/accounts?add=1"]').count(),0,path);
  }
});

visit('push accounts do not promise a scheduled import',async({s,go,view})=>{
  await tracker(s);
  await go('/accounts');
  assert.doesNotMatch(await view.innerText(),/Checks every account|Live presence every|Live while open|Sync all/i);
  assert.match(await view.innerText(),/report/i);
});

visit('a game I beat without tracking time is still a game I played',async({s,go,view})=>{
  await create(s,{status:'beaten'});
  await go('/stats');
  assert.doesNotMatch(await view.innerText(),/nothing has been played/i);
  assert.match(await view.innerText(),/1 game.*played|played.*1 game/i);
  assert.match(await view.innerText(),/hours|playtime/i);
  await go('/library');
  assert.doesNotMatch(await view.locator('#lib-count').innerText(),/0m total/);
  assert.equal((await s.ok('/stats/lifetime')).games_played,1);
});

visit('undated time keeps its minutes and the chart explains where it went',async({s,go,view,link})=>{
  await create(s,{history:{minutes:754}});
  for(const route of ['/','/library','/you','/insights','/stats']){
    await go(route);
    assert.match(await view.innerText(),/12h 34m/,route);
  }
  assert.equal(await link('Date old games').count(),1);
  assert.equal(await view.locator('[data-r-all]').count(),0);
  assert.doesNotMatch(await view.innerText(),/Nothing played/);
  await link('Date old games').click();
  await view.locator('.hist-row').first().waitFor();
  assert.equal((await s.ok('/stats/lifetime')).total_minutes,754);
});

visit('the first screen offers account setup and manual paths above the phone tabs',async({s,p,go,view})=>{
  await go('/');
  for(const label of ['Connect an account','Add play','Remember old games','Import CSV / JSON']){
    const action=view.locator('a,button').filter({hasText:label}).first();
    const r=await action.boundingBox();
    assert.ok(r && r.y>=0 && r.y+r.height<=603,label+' must be visible');
  }
  assert.match(await view.innerText(),/optional|without (an )?account|no account/i);
  await view.locator('[data-ck=connect]').first().click();
  await p.locator('.modal [data-p=steam]').waitFor();
  await p.keyboard.press('Escape');
  assert.equal((await s.ok('/accounts')).length,0);
});

visit('I can add one game from an empty Library without connecting or logging time',async({s,p,go,view})=>{
  await go('/library');
  const entry=view.getByRole('button',{name:'Add a game',exact:true});
  assert.ok(await entry.first().isVisible());
  await entry.first().click();
  await p.locator('#ag-title').waitFor();
  await p.keyboard.press('Escape');
  assert.equal((await s.ok('/stats/lifetime')).games,0);
});

visit('a hidden collection can be found without unhiding or adding a second copy',async({s,p,go,view,link})=>{
  const game=await create(s,{history:{minutes:65}});
  await s.ok('/games/'+game.id,{method:'PATCH',body:{hidden:true}});
  await s.ok('/settings',{method:'PUT',body:{library_hide_unplayed:true}});
  await go('/');
  assert.match(await view.innerText(),/all.*hidden/i);
  assert.equal(await view.locator('#dash-suggest').count(),0);
  await link('View hidden games').click();
  await p.locator('#lib-items .tile .t').filter({hasText:'Harvest Moon 64'}).first().waitFor();
  assert.equal((await s.ok('/stats/lifetime')).hidden_games,1);
});

visit('an empty year checks counts without downloading every title or asking me to date zero hours',async({s,p,go,view,link})=>{
  await create(s,{status:'beaten'});
  const urls=[];
  p.on('request',req=>urls.push(new URL(req.url()).pathname));
  await go('/wrapped/1999');
  assert.doesNotMatch(await view.innerText(),/Connect an account|Date old games/);
  assert.ok(await link('Review games').isVisible());
  assert.ok(!urls.includes('/api/v1/games/names'));
});

visit('a paused import and a failed check each offer a way back to the account',async({s,go,view,link})=>{
  const a=await tracker(s,'My console');
  for (const [enabled,status,words] of [[0,null,/paused/i],[1,'pending',/sign-in/i],[1,'error',/needs attention/i],[1,'ok',/no games came through/i]]){
    s.db.prepare('UPDATE accounts SET platform=?,enabled=?,last_status=?,last_sync_at=? WHERE id=?')
      .run('steam',enabled,status,status==='ok'?Math.floor(Date.now()/1000):null,a.id);
    await go('/library');
    assert.match(await view.innerText(),words);
    assert.ok(await link('Check accounts').isVisible());
    assert.equal(await view.locator('a[href="/accounts?add=1"]').count(),0);
  }
});

visit('my first manual game survives a refresh without a date, time or account',async({s,p,go,view})=>{
  await go('/library');
  await view.locator('[data-first-game]').click();
  await p.locator('#ag-title').fill('Paper Mario');
  await p.locator('#ag-save').click();
  await p.locator('#ag-title').waitFor({state:'detached'});
  await go('/library');
  await view.locator('.tile .t').filter({hasText:'Paper Mario'}).first().waitFor();
  const life=await s.ok('/stats/lifetime');
  assert.deepEqual([life.games,life.total_minutes,life.sessions],[1,0,0]);
  assert.equal((await s.ok('/accounts')).length,0);
});

visit('the year I beat a game is worth showing even when I don’t remember the hours',async({s,go,view,link})=>{
  const game=await create(s,{status:'beaten'});
  const setDates=body=>s.ok('/games/'+game.id+'/dates',{method:'PATCH',body});
  await setDates({beaten_on:'2001',completed_on:'2003-07'});
  const dates=await s.ok('/stats/year/2001');
  assert.equal(dates.finished,1);
  assert.equal(dates.total_minutes,0);
  await go('/wrapped/2001');
  assert.match(await view.innerText(),/Finished in 2001/);
  assert.doesNotMatch(await view.innerText(),/Nothing recorded|No play in 2001|Connect an account|Date old games/);
  assert.equal(await view.locator('#wr-finished .item').count(),1);
  assert.match(await view.locator('#wr-finished').innerText(),/Harvest Moon 64/);
  await link('2003 in review').click();
  await view.locator('#wr-finished').filter({hasText:'Finished in 2003'}).waitFor();
  assert.match(await view.locator('#wr-finished').innerText(),/100%/);
  await go('/wrapped/'+new Date().getFullYear());
  await link('2003 in review').click();
  await view.locator('#wr-finished').filter({hasText:'Finished in 2003'}).waitFor();
  await setDates({completed_on:null});
  await go('/wrapped/'+new Date().getFullYear());
  assert.ok(await link('2001 in review').isVisible());
  assert.equal(await link('2003 in review').count(),0);
  const life=await s.ok('/stats/lifetime');
  assert.deepEqual([life.total_minutes,life.sessions],[0,0]);
});

visit('a short first play is never rounded down to zero hours in my year',async({s,go,view})=>{
  const game=await create(s);
  const ended_at=new Date(2008,6,15,15).getTime();
  await s.ok('/sessions',post({game_id:game.id,minutes:17,ended_at}));
  await go('/wrapped/2008');
  assert.equal(await view.locator('.wcard.g1 .big').innerText(),'17m');
  assert.match(await view.locator('.wr-head').innerText(),/17m/);
  assert.doesNotMatch(await view.locator('.wrapped .legend').allInnerTexts().then(x=>x.join(' ')),/\b0h\b/);
  assert.equal((await s.ok('/stats/year/2008')).total_minutes,17);
});

visit('the no-account path opens one Add play form and leaves nothing behind on cancel',async({s,p,go,button})=>{
  await go('/');
  const action=button('Add play');
  assert.match(await action.ariaSnapshot(),/Add play/);
  await action.click();
  await p.locator('.modal').first().waitFor();
  assert.equal(await p.locator('.modal:visible').count(),1);
  await p.keyboard.press('Escape');
  await p.locator('.modal:visible').waitFor({state:'hidden'});
  assert.equal((await s.ok('/stats/lifetime')).games,0);
});
