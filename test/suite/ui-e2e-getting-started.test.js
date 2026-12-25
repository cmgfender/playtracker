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

// Start each journey with a fresh browser profile and a different library shape.
const change=body=>({method:'PATCH',body});
const tileNames=view=>view.locator('#lib-items .tile .t');
const hideUnplayed=s=>s.ok('/settings',{method:'PUT',body:{library_hide_unplayed:true}});
const accountGames=(view,name)=>view.locator('.acct').filter({hasText:name}).getByRole('link',{name:'Games',exact:true});
const excludedReport=async s=>{
  const a=await tracker(s);
  await report(s,a,[['Sunset',709],['Forest',18]]);
  for(const {id} of s.db.prepare('SELECT id FROM entries').all())await s.ok('/entries/'+id,change({excluded:true}));
  return a;
};

visit('library mix • my entire backlog exists even though I normally hide unplayed games',async({s,p,go,view,button})=>{
  const games=Array.from({length:40},(_,i)=>({title:'Weekend '+i,status:'backlog',platform:'steam'}));
  await s.ok('/import',post({games}));
  await hideUnplayed(s);
  await go('/library');
  await view.getByRole('heading',{name:'Waiting in the backlog'}).waitFor();
  assert.match(await view.locator('#lib-count').innerText(),/^40 games/);
  const show=button('Show all visible games');
  const box=await show.boundingBox();
  assert.ok(box && box.y+box.height<580, 'can reveal my list without scrolling past shelves');
  assert.equal(await view.locator('#lib-jump:visible').count(),0);
  await show.click();
  await tileNames(view).first().waitFor();
  await p.reload();
  await tileNames(view).first().waitFor();
  assert.equal(await tileNames(view).count(),40);
  assert.equal((await s.ok('/settings')).library_hide_unplayed,true);
});

visit('library mix • no played titles are visible but a private game has hours',async({s,p,go,view,button})=>{
  const g=await create(s,{history:{minutes:709}});
  await s.ok('/games/'+g.id,change({hidden:true}));
  await create(s,{title:'Next weekend'});
  await hideUnplayed(s);
  await go('/library');
  assert.doesNotMatch(await view.innerText(),/No played games yet|Harvest Moon|0m total/i);
  assert.match(await view.innerText(),/1 hidden game/);
  await p.locator('#lib-hours').click();
  const modal=p.locator('.hours-sheet');
  assert.match(await modal.innerText(),/11h 49m/);
  await p.keyboard.press('Escape');
  await button('Show all visible games').click();
  await tileNames(view).first().waitFor();
  assert.deepEqual(await tileNames(view).allInnerTexts(),['Next weekend']);
  assert.equal((await s.ok('/stats/lifetime')).hidden_games,1);
});

visit('library mix • a private tracker opens its own hidden list only when requested',async({s,p,go,view,button})=>{
  const a=await tracker(s,'Bedroom'), b=await tracker(s,'Living room');
  await report(s,a,[['Night game',709]]);
  await report(s,b,[['Family game',50],['Second secret',99]]);
  for(const {id} of s.db.prepare("SELECT id FROM games WHERE title!='Family game'").all())await s.ok('/games/'+id,change({hidden:true}));
  await hideUnplayed(s);
  await go('/accounts');
  await accountGames(view,'Bedroom').click();
  await view.locator('#lib-count').filter({hasText:'Bedroom'}).waitFor();
  assert.doesNotMatch(await view.innerText(),/Nothing matches|Night game|Second secret|Family game/);
  assert.match(await view.innerText(),/1 hidden game/);
  await button('View hidden games').click();
  for(const reload of [false,true]){
    if(reload)await p.reload();
    await tileNames(view).first().waitFor();
    assert.deepEqual(await tileNames(view).allInnerTexts(),['Night game']);
    assert.match(await view.locator('#lib-count').innerText(),/11h 49m for Bedroom/);
    assert.equal(new URL(p.url()).searchParams.get('account_id'),String(a.id));
  }
  assert.equal((await s.ok('/stats/lifetime')).hidden_games,2);
  assert.equal((await s.ok('/settings')).library_hide_unplayed,true);
});

visit('library mix • a tracker with visible and hidden games explains the smaller total',async({s,go,view,button})=>{
  const a=await tracker(s,'Only mine');
  await report(s,a,[['Day game',50],['Night game',99]]);
  await s.ok('/games/'+s.db.prepare("select id from games where title='Night game'").get().id,change({hidden:true}));
  await go('/accounts');
  await accountGames(view,'Only mine').click();
  await tileNames(view).first().waitFor();
  assert.match(await view.locator('#lib-count').innerText(),/50m for Only mine/);
  assert.match(await view.innerText(),/1 hidden game/);
  assert.doesNotMatch(await view.innerText(),/Night game/);
  await button('Include hidden games').click();
  await view.locator('#lib-count').filter({hasText:'2h 29m'}).waitFor();
  assert.deepEqual((await tileNames(view).allInnerTexts()).sort(),['Day game','Night game']);
  assert.equal((await s.ok('/stats/lifetime')).hidden_games,1);
});

visit('library mix • all hours were intentionally excluded and must not be logged again',async({s,p,go,view})=>{
  await excludedReport(s);
  await go('/');
  assert.doesNotMatch(await view.innerText(),/No playtime recorded yet|Add games or connect|add past play/i);
  assert.match(await view.innerText(),/12h 7m excluded/i);
  await view.locator('#lo-hours').click();
  assert.match(await p.locator('.hours-sheet').innerText(),/12h 7m/);
  for(const route of ['/library','/accounts','/you','/stats']){
    await go(route);
    assert.match(await view.innerText(),/exclud/i,route);
  }
  const life=await s.ok('/stats/lifetime');
  assert.deepEqual([life.total_minutes,life.excluded_minutes,life.sessions],[0,727,0]);
});

visit('library mix • a long tracker name fits every surface before the first report',async({s,go,view})=>{
  const name='HomeConsole'.repeat(7);
  await tracker(s,name);
  for(const path of ['/','/library','/stats','/you','/wrapped/2001','/insights']){
    await go(path);
    assert.match(await view.innerText(),/first report/);
    assert.ok((await view.innerText()).includes(name));
  }
});

visit('library mix • all automatic checks are paused so Sync all would do nothing',async({s,go,view})=>{
  await tracker(s,'North');
  await tracker(s,'South');
  s.db.exec("UPDATE accounts SET platform='steam',enabled=0");
  await go('/accounts');
  assert.equal(await view.locator('[data-action="sync-all"]').count(),0);
  assert.equal(await view.locator('[data-toggle]').count(),2);
  assert.doesNotMatch(await view.innerText(),/Hours update when|Live presence every/i);
  assert.match(await view.innerText(),/paused/i);
  await go('/');
  assert.doesNotMatch(await view.innerText(),/wait for an import/i);
  assert.match(await view.innerText(),/resume an account/i);
});

visit('library mix • titles in several scripts and with punctuation stay searchable',async({s,go,view,p})=>{
  const games=['Pokémon Émeraude','Majora’s Mask','МЕТРО 2033','東京ゲーム','عالم الألعاب','100% Orange Juice','Hades','Hades II'];
  for(const title of games)await create(s,{title});
  await go('/library');
  const field=p.locator('#lib-q');
  for(const [q,i] of [['pokemon emeraude',0],['majoras',1],['метро',2],['東京',3],['الألعاب',4],['%',5],['hades 2',7]]){
    await field.fill(q);
    await tileNames(view).filter({hasText:games[i]}).first().waitFor();
    await view.locator('#lib-count').filter({hasText:/^1 game ·/}).waitFor();
    assert.deepEqual(await tileNames(view).allInnerTexts(),[games[i]],q);
  }
});

visit('library mix • a successful unlink keeps my own notes and favorite when I come back',async({s,go,view})=>{
  const a=await tracker(s,'Handheld');
  await report(s,a,[['Classic',900],['Unedited',0]]);
  const id=s.db.prepare("SELECT id FROM games WHERE title='Classic'").get().id;
  await s.ok('/games/'+id,change({favorite:true,notes:'First game with Dad',status:'beaten'}));
  await s.ok('/accounts/'+a.id,{method:'DELETE'});
  await go('/library?favorite=true');
  await tileNames(view).first().waitFor();
  assert.deepEqual(await tileNames(view).allInnerTexts(),['Classic']);
  const game=await s.ok('/games/'+id);
  assert.equal(game.notes,'First game with Dad');
  assert.equal(game.status,'beaten');
  assert.equal((await s.ok('/stats/lifetime')).total_minutes,0);
});

visit('library mix • choosing an account in Library includes its zero-hour games like the account card does',async({s,go,p,view})=>{
  const a=await tracker(s,'Back room');
  const b=await tracker(s,'Other room');
  await report(s,a,[['First',0],['Second',0]]);
  await report(s,b,[['Third',81]]);
  await hideUnplayed(s);
  await go('/library');
  await view.locator('[data-menu="platform"]').click();
  await p.locator('.modal label').filter({hasText:'Back room'}).click();
  await p.keyboard.press('Escape');
  const count=view.locator('#lib-count');
  await count.filter({hasText:'Back room'}).waitFor();
  assert.match(await count.innerText(),/^2 games/);
  for(const reload of [false,true]){
    if(reload)await p.reload();
    await tileNames(view).first().waitFor();
    assert.deepEqual((await tileNames(view).allInnerTexts()).sort(),['First','Second']);
  }
  await go('/library?account_id='+a.id+'&played=true');
  assert.match(await count.innerText(),/^0 games/);
  assert.equal((await s.ok('/settings')).library_hide_unplayed,true);
});

visit('library mix • a tracker sends its own reports and global Sync never leads back to sign-up',async({s,go,p})=>{
  await tracker(s,'Handheld');
  await go('/');
  await p.locator('.topbar [data-action="sync-all"]').click();
  const toast=p.locator('#toasts .toast-msg').first();
  await toast.waitFor();
  assert.match(await toast.innerText(),/reports/i);
  await p.locator('#toasts .toast-act').click();
  await p.locator('.acct').filter({hasText:'Handheld'}).waitFor();
  assert.equal(await p.locator('.modal:visible').count(),0);
  assert.equal((await s.ok('/accounts')).length,1);
},['server']);

visit('library mix • only an empty account list should offer sign-up on global Sync',async({s,p,go})=>{
  await go('/');
  await p.locator('.topbar [data-action="sync-all"]').click();
  await p.locator('#toasts .toast-act',{hasText:'Add account'}).click();
  await p.locator('.modal [data-p=steam]').waitFor();
  await p.keyboard.press('Escape');
  assert.equal((await s.ok('/accounts')).length,0);
},['server']);

visit('library mix • losing access to the account list during Sync never means I need to sign up',async({s,p,go})=>{
  await tracker(s);
  await go('/');
  let failed=0;
  await p.route('**/api/v1/accounts',route=>{failed++;return route.abort('failed');});
  await p.locator('.topbar [data-action="sync-all"]').click();
  const msg=p.locator('#toasts .toast-msg').first();
  await msg.waitFor();
  assert.ok(failed>0);
  assert.match(await msg.innerText(),/couldn’t check|unavailable/i);
  assert.equal(await p.locator('#toasts .toast-act',{hasText:'Add account'}).count(),0);
  await p.unroute('**/api/v1/accounts');
  await p.locator('#toasts .toast-act').click();
  await p.locator('.acct').filter({hasText:'Family console'}).waitFor();
},['server']);

visit('library mix • counted hours, hidden hours and excluded copies stay separate after edits',async({s,go,view})=>{
  const a=await tracker(s,'Mine'), b=await tracker(s,'Guest');
  await report(s,a,[['Race',80],['Platformer',0],['Hidden',99]]);
  await report(s,b,[['Race',145]]);
  const snapshot=async()=> (await s.ok('/accounts')).find(x=>x.id===a.id);
  const before=await snapshot();
  const ids=s.db.prepare('SELECT title,game_id,id FROM entries WHERE account_id=?').all(a.id);
  const hidden=ids.find(row=>row.title==='Hidden').game_id;
  const race=ids.find(row=>row.title==='Race').id;
  await s.ok('/games/'+hidden,change({hidden:true}));
  const privateVersion=await snapshot();
  assert.equal(privateVersion.hidden_games,1);
  assert.equal(privateVersion.removal_version,before.removal_version);
  await s.ok('/entries/'+race,change({excluded:true}));
  const counted=await snapshot();
  assert.deepEqual([counted.games,counted.title_count,counted.hidden_games,counted.minutes,counted.excluded_minutes],[3,3,1,99,80]);
  assert.notEqual(counted.removal_version,before.removal_version);
  await go('/accounts');
  const card=view.locator('.acct').filter({hasText:'Mine'});
  assert.match(await card.innerText(),/1 hidden game/);
  assert.match(await card.innerText(),/1h 20m excluded/);
  assert.doesNotMatch(await view.locator('.acct').filter({hasText:'Guest'}).innerText(),/hidden game|excluded/);
  await s.ok('/entries/'+race,change({excluded:false}));
  await s.ok('/games/'+hidden,change({hidden:false}));
  const restored=await snapshot();
  assert.deepEqual([restored.hidden_games,restored.excluded_minutes,restored.minutes],[0,0,179]);
});

visit('library mix • unlink warns about excluded time even when the counted total is zero',async({s,p,go})=>{
  const a=await excludedReport(s);
  await go('/accounts');
  await p.locator('[data-edit="'+a.id+'"]').click();
  await p.locator('#acc-del').click();
  const warning=p.locator('.modal').filter({has:p.locator('[data-ok]')});
  await warning.waitFor();
  const text=await warning.innerText();
  assert.match(text,/12h 7m excluded/);
  assert.doesNotMatch(text,/removes 0m/i);
  await warning.getByRole('button',{name:'Cancel'}).click();
  assert.equal((await s.ok('/accounts')).length,1);
  assert.equal((await s.ok('/stats/lifetime')).excluded_minutes,727);
});

visit('library mix • the unlink summary separates hidden play from excluded time without double counting',async({s,p,go})=>{
  const a=await tracker(s,'Handheld');
  await report(s,a,[['Private game',6016],['Copy to ignore',12]]);
  const rows=s.db.prepare('SELECT * FROM entries ORDER BY id').all();
  await s.ok('/games/'+rows[0].game_id,change({hidden:true}));
  await s.ok('/entries/'+rows[1].id,change({excluded:true}));
  await go('/accounts');
  await p.locator('[data-edit="'+a.id+'"]').click();
  await p.locator('#acc-del').click();
  const warning=p.locator('.modal').filter({has:p.locator('[data-ok]')});
  const text=await warning.innerText();
  assert.match(text,/100h 16m counted/);
  assert.match(text,/12m excluded/);
  assert.match(text,/1 hidden game/);
  assert.doesNotMatch(text,/Private game|Copy to ignore/);
  await warning.getByRole('button',{name:'Cancel'}).click();
  assert.equal((await s.ok('/stats/lifetime')).total_minutes,6016);
  assert.equal((await s.ok('/stats/lifetime')).hidden_games,1);
});

visit('library mix • two family trackers with the same name and hours stay distinct through Games, Edit and Unlink',async({s,go,p,view})=>{
  const a=await tracker(s,'Family'), b=await tracker(s,'Family');
  assert.equal(b.name,'Family (2)');
  s.db.prepare("UPDATE accounts SET name='Family' WHERE id=?").run(b.id); // (as linked before names were kept apart)
  await report(s,a,[['Racing',120]]);
  await report(s,b,[['Puzzle',120]]);
  await go('/accounts');
  const first='Account '+a.id+' · Family', second='Account '+b.id+' · Family';
  assert.deepEqual((await view.locator('.acct h2').allInnerTexts()).sort(),[first,second].sort());
  const card=view.locator('.acct').filter({hasText:second});
  await card.getByRole('link',{name:'Games'}).click();
  await tileNames(view).first().waitFor();
  assert.deepEqual(await tileNames(view).allInnerTexts(),['Puzzle']);
  assert.ok((await view.locator('#lib-count').innerText()).includes(second));
  await view.locator('[data-menu="platform"]').click();
  await p.locator('.modal label').filter({hasText:first}).click();
  await p.keyboard.press('Escape');
  await view.locator('#lib-count').filter({hasText:first}).waitFor();
  assert.deepEqual(await tileNames(view).allInnerTexts(),['Racing']);
  await go('/accounts');
  await card.getByRole('button',{name:'Edit'}).click();
  assert.equal(await p.locator('#acc-name').inputValue(),'Family');
  assert.ok((await p.locator('.modal').innerText()).includes('Edit '+second));
  await p.locator('#acc-del').click();
  const warning=p.locator('.modal').filter({has:p.locator('[data-ok]')});
  assert.equal(await warning.locator('bdi').innerText(),second);
  await warning.getByRole('button',{name:'Cancel'}).click();
  assert.deepEqual((await s.ok('/accounts')).map(x=>[x.name,x.minutes]),[['Family',120],['Family',120]]);
});

visit('library mix • the only played game is private and the visible backlog cannot jump to an empty grid',async({s,p,go,view,button})=>{
  const g=await create(s,{history:{minutes:709}});
  await s.ok('/games/'+g.id,change({hidden:true}));
  await create(s,{title:'Next weekend',status:'backlog'});
  await hideUnplayed(s);
  await go('/library');
  await view.getByRole('heading',{name:'Waiting in the backlog'}).waitFor();
  assert.equal(await view.locator('#lib-jump:visible, .shelf-all-h:visible').count(),0);
  assert.doesNotMatch(await view.innerText(),/Harvest Moon/);
  await button('Show all visible games').click();
  await tileNames(view).first().waitFor();
  assert.deepEqual(await tileNames(view).allInnerTexts(),['Next weekend']);
  await go('/library');
  await s.ok('/games/'+g.id,change({hidden:false}));
  await p.reload();
  await tileNames(view).first().waitFor();
  assert.equal(await view.locator('#lib-jump').count(),0,'one waiting game is a line: nothing to skip');
  assert.ok((await view.locator('#lib-items a').first().boundingBox()).y<667-80,'the played game is on the first screen');
  assert.deepEqual(await tileNames(view).allInnerTexts(),['Harvest Moon 64']);
});

visit('library mix • pause a real tracker card, reject new reports, resume and catch up once',async({s,p,go,view})=>{
  const a=await tracker(s,'Study');
  const send=minutes=>report(s,a,[['Tracks',minutes]]);
  await send(20);
  await go('/accounts');
  const card=view.locator('.acct');
  assert.match(await card.innerText(),/Pause stops incoming reports/);
  await card.getByRole('button',{name:'Pause',exact:true}).click();
  await card.getByRole('button',{name:'Resume',exact:true}).waitFor();
  await p.reload();
  await card.getByRole('button',{name:'Resume',exact:true}).waitFor();
  assert.match(await card.innerText(),/send the latest totals/i);
  const r=await s.api('/accounts/'+a.id+'/report',post({games:[{id:'1',title:'Tracks',playtime_minutes:80}]}));
  assert.equal(r.status,409);
  assert.equal((await s.ok('/stats/lifetime')).total_minutes,20);
  await card.getByRole('button',{name:'Resume',exact:true}).click();
  await card.getByRole('button',{name:'Pause',exact:true}).waitFor();
  await send(80);
  await send(80);
  await p.reload();
  await card.filter({hasText:'1h 20m'}).waitFor();
  assert.doesNotMatch(await card.innerText(),/Reports are paused/);
  assert.equal((await s.ok('/stats/lifetime')).total_minutes,80);
});

visit('library mix • imported blank names and lookalikes cannot be mistaken for another account',async({s,go,view})=>{
  const names=['   ','Account 1','family','ＦＡＭＩＬＹ','Account 3 · family','Plain'];
  for(const name of names)await tracker(s,name);
  await go('/accounts');
  const headings=await view.locator('.acct h2').allInnerTexts();
  assert.deepEqual(headings,['Account 1','Account 2 · Account 1','Account 3 · family','Account 4 · ＦＡＭＩＬＹ','Account 5 · Account 3 · family','Plain']);
  assert.deepEqual((await s.ok('/accounts')).map(x=>x.name),names);
});
