import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason, invariantViolations, waitUntil } from './helpers/ui-e2e-harness.js';
import { editions } from './helpers/editions.js';

let browser,guard;
before(async()=>{
  if (skipReason) return;
  guard=installFetchGuard();
  browser=await chromium.launch();
});
after(async()=>{await browser?.close();guard?.restore();});

function scenario(name,run,modes=['server','ios']) {
  for(const runtime of modes) test(runtime+' • recovering edits • '+name,{skip:skipReason || false},async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const ids=await editions(s);
    const h=await openPage(browser,s.origin,{viewport:{width:runtime==='server'?320:375,height:812},reducedMotion:'reduce'});
    t.after(()=>h.close());
    const p=h.page;
    p.setDefaultTimeout(4300);
    if(runtime==='ios') await p.addInitScript(()=>{
      window.vestigoApp=Object.freeze({mode:'device',version:'1.0',nav(){},haptic(){},openSettings(){}});
    });
    const go=async path=>{await p.goto(s.origin+path);await waitView(p);await h.settle();};
    const button=name=>p.getByRole('button',{name,exact:true});
    const open=async()=>{
      await go('/librarian/review?game='+ids.newer);
      await button('Correct hours').click();
      await p.locator('#lr-hours').fill('15');
      await p.locator('#fx-go:enabled').waitFor();
    };
    const time=async()=> (await s.ok('/games/'+ids.newer)).minutes;
    const fixes=async()=> (await s.ok('/changes')).items.filter(x=>['librarian','undo'].includes(x.kind));
    const expectedErrors=[];
    await run({p,s,ids,go,button,open,time,fixes,expectedErrors});
    await h.settle();
    assert.equal((await s.ok('/games/'+ids.older)).minutes,754);
    assert.deepEqual(h.rec.pageErrors,[]);
    assert.deepEqual(h.rec.httpErrors,expectedErrors);
    assert.deepEqual(invariantViolations(s.db),[]);
    assert.equal(guard.external.length,0);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  });
}

const apply='**/api/v1/librarian/apply';
const post=body=>({method:'POST',body});
const undoPath=id=>'/changes/'+id+'/undo';
async function undo(s,id) {
  return (await s.ok(undoPath(id),post({}))).change.id;
}
async function saved(p,open,fixes){
  await open();
  await p.locator('#fx-go').click();
  await p.locator('.toast-act',{hasText:'Undo'}).waitFor();
  return (await fixes())[0].id;
}

for(const fault of ['lost receipt','empty object','unreadable receipt','connection failed']) {
  scenario('correct hours • '+fault,async({p,time,fixes,open,button})=>{
    const commit=fault==='lost receipt'||fault==='unreadable receipt';
    let attempts=0;
    await open();
    await p.route(apply,async route=>{
      attempts++;
      if(commit) assert.ok((await route.fetch()).ok());
      if(fault==='empty object') return route.fulfill({json:{}});
      if(fault==='unreadable receipt') return route.fulfill({status:200,contentType:'application/json',body:'{'});
      await route.abort('failed');
    });
    await p.locator('#fx-go').click();
    const check=button('Check recent fixes');
    await check.waitFor();
    assert.equal(await p.locator('#fx-go').count(),0);
    assert.equal(await p.locator('.mf [data-close]').textContent(),'Close');
    assert.equal(await p.locator('.fx-preview h3').textContent(),'Proposed change');
    assert.match(await p.locator('.fx-warn').innerText(),/couldn’t confirm/i);
    assert.equal(await p.locator('.toast-msg',{hasText:/Saved|Corrected hours/}).count(),0);
    await check.click();
    await p.locator('#fix-log').waitFor();
    assert.equal(await time(),commit?934:754);
    assert.equal((await fixes()).length,commit?1:0);
    assert.equal(await p.locator('#fix-log .fx-log').filter({hasText:'Corrected hours'}).count(),commit?1:0);
    assert.equal(attempts,1);
  });
}

scenario('a missing preview never authorizes a save and retry shows actual totals',async({p,open,time,fixes,button})=>{
  await open();
  const pattern=apply+'?dry_run=true';
  await p.route(pattern,r=>r.fulfill({json:{}}));
  await p.locator('#lr-hours').fill('13');
  await button('Retry preview').waitFor();
  assert.equal(await p.locator('#fx-go').isDisabled(),true);
  assert.equal(await time(),754);
  await p.unroute(pattern);
  await button('Retry preview').click();
  await p.locator('#fx-go:enabled').waitFor();
  assert.match(await p.locator('.fx-body').innerText(),/13h 34m/);
  await p.locator('.modal button[data-close]:visible').last().click(); // Cancel; in the app, ×
  assert.equal((await fixes()).length,0);
});

scenario('invalid minutes say how to fix them and cancel keeps the old time',async({p,open,time,fixes,button})=>{
  await open();
  const minutes=p.locator('#lr-min');
  await minutes.fill('60');
  await p.locator('.fx-body').filter({hasText:/0 to 59/}).waitFor();
  assert.equal(await minutes.getAttribute('aria-invalid'),'true');
  assert.equal(await p.locator('#fx-go').isDisabled(),true);
  await minutes.fill('0');
  await p.locator('#fx-go:enabled').waitFor();
  assert.notEqual(await minutes.getAttribute('aria-invalid'),'true');
  await p.locator('.modal button[data-close]:visible').last().click(); // Cancel; in the app, ×
  assert.equal(await time(),754);
  assert.equal((await fixes()).length,0);
});

scenario('Can undo and Can redo agree with the button after each reversal',async({p,go,s,fixes,open,button,time})=>{
  let id=await saved(p,open,fixes);
  for(const redo of [true,false,true,false]) {
    id=await undo(s,id);
    await go('/librarian/fixes');
    const row=p.locator('#fix-log [data-undo="'+id+'"]');
    await row.waitFor();
    await button(redo?'Can undo':'Can redo').click();
    assert.equal(await row.count(),0);
    await button(redo?'Can redo':'Can undo').click();
    assert.equal(await button(redo?'Can redo':'Can undo').getAttribute('aria-pressed'),'true');
    assert.equal(await row.count(),1);
    await row.waitFor();
    assert.equal((await row.textContent()).trim(),redo?'Redo':'Undo');
    assert.equal(await time(),redo?754:934);
    await p.getByLabel('Type of fix').selectOption('librarian');
    assert.equal(await row.count(),1);
  }
});

for (const from of ['toast','recent fixes']) for(const fault of ['lost reply','empty object']) {
  scenario('Undo from '+from+' • '+fault,async({p,s,go,open,fixes,time,button})=>{
    const id=await saved(p,open,fixes);
    const where=from==='toast'?'.toast-act':'#fix-log [data-undo="'+id+'"]';
    if (from==='recent fixes') await go('/librarian/fixes');
    let attempts=0;
    await p.route('**/api/v1'+undoPath(id),async r=>{
      attempts++;
      if(fault==='empty object') return r.fulfill({json:{}});
      assert.ok((await r.fetch()).ok());
      await r.abort();
    });
    await p.locator(where).click();
    await button('Check recent fixes').waitFor();
    assert.equal(await p.locator('.toast-msg',{hasText:/^Undone|^Done again/}).count(),0);
    await button('Check recent fixes').click();
    const committed=fault==='lost reply';
    const last=(await fixes())[0];
    await p.locator('#fix-log [data-undo="'+last.id+'"]:enabled').waitFor();
    assert.equal((await s.ok('/changes')).items[0].id,last.id);
    assert.equal(await time(),committed?754:934);
    assert.equal(attempts,1);
    assert.equal((await fixes()).length,committed?2:1);
  });
}


for (const simulated of ['stale history','offline']) {
  scenario('connected phone • '+simulated+' cannot be used to check a lost reply',async({p,s,go,button,open,time,fixes})=>{
    // The hosted phone client can have an older Recent fixes response in IndexedDB.
    await p.addInitScript(()=>{window.vestigoApp=Object.freeze({mode:'server',demo:false,server:location.origin,nav(){},haptic(){},openSettings(){}});});
    const previous=await s.ok('/changes?limit=200');
    await go('/librarian/fixes');
    await p.locator('#fix-log').waitFor();
    await open();
    await p.route(apply,async r=>{assert.ok((await r.fetch()).ok());await r.abort();});
    const history='**/api/v1/changes?limit=200';
    await p.route(history,r=>simulated==='offline'?r.abort():r.fulfill({json:previous,headers:{'X-Vestigo-Offline':String(Date.now()-60000)}}));
    await p.locator('#fx-go').click();
    await button('Check recent fixes').click();
    await button('Check again').waitFor();
    assert.equal(await p.locator('#fix-log [data-undo]').count(),0);
    assert.match(await p.locator('#view [role=alert]').innerText(),/latest fixes/i);
    await p.unroute(history);
    await button('Check again').click();
    await p.locator('#fix-log .fx-log').filter({hasText:'Corrected hours'}).first().waitFor();
    assert.equal(await time(),934);
    assert.equal((await fixes()).length,1);
  },['server']);
}

scenario('the Recent fixes summary accounts for every minute of a large correction',async({p,open,fixes})=>{
  await open();
  await p.locator('#lr-hours').fill('24');
  await p.locator('#lr-min').fill('57');
  await p.locator('#fx-go:enabled').click();
  await p.locator('.toast-act',{hasText:'Undo'}).waitFor();
  assert.equal((await fixes()).length,1);
  await p.locator('.lr-nav summary').click();
  await p.locator('.lr-nav a[href="/librarian/fixes"]').click();
  const row=p.locator('#fix-log .fx-log').filter({hasText:'Corrected hours'}).first();
  await row.waitFor();
  assert.match(await row.locator('.sub').first().textContent(),/12h 23m/);
});

scenario('a lost Redo receipt offers a check of the committed time',async({p,s,go,button,open,time,fixes})=>{
  const id=await undo(s,await saved(p,open,fixes));
  await go('/librarian/fixes');
  await p.route('**/api/v1'+undoPath(id),async r=>{assert.ok((await r.fetch()).ok());await r.abort();});
  await p.locator('#fix-log [data-undo="'+id+'"]').click();
  await button('Check recent fixes').waitFor();
  assert.match(await p.locator('#view [role=alert]').innerText(),/confirm Redo/);
  await button('Check recent fixes').click();
  await p.locator('#fix-log .fx-log').first().waitFor();
  assert.equal(await time(),934);
  assert.equal((await fixes()).length,3);
});

scenario('filter changes cannot offer a second Undo while waiting for confirmation',async({p,go,open,fixes,time,button})=>{
  const id=await saved(p,open,fixes);
  await go('/librarian/fixes');
  let attempts=0, committed=false;
  const hold=Promise.withResolvers();
  await p.route('**/api/v1'+undoPath(id),async r=>{
    attempts++;
    committed=(await r.fetch()).ok();
    await hold.promise;
    await r.abort();
  });
  const target=p.locator('#fix-log [data-undo="'+id+'"]');
  try {
    await target.click();
    await waitUntil(()=>committed);
    await button('Can undo').click();
    await p.locator('#fix-search').fill('Island Redux');
    assert.equal(await target.isDisabled(),true);
  } finally { hold.resolve(); }
  const check=button('Check recent fixes');
  await check.waitFor();
  assert.equal(await target.count(),0);
  assert.equal(await p.getByRole('navigation',{name:'Tidy up sections'}).isVisible(),true);
  await check.click();
  await p.locator('#fix-log [data-kind=undo]').first().waitFor();
  assert.equal(await time(),754);
  assert.equal((await fixes()).length,2);
  assert.equal(attempts,1);
});

scenario('incomplete totals in a preview cannot authorize a correction',async({p,open,time,fixes,button})=>{
  await open();
  await p.route(apply+'?dry_run=true',async r=>{
    const response=await r.fetch();
    const json=await response.json();
    delete json.effect.total.after;
    await r.fulfill({json});
  });
  await p.locator('#lr-hours').fill('22');
  await button('Retry preview').waitFor();
  assert.equal(await p.locator('#fx-go').isDisabled(),true);
  await p.locator('.modal button[data-close]:visible').last().click(); // Cancel; in the app, ×
  assert.equal(await time(),754);
  assert.equal((await fixes()).length,0);
});

scenario('same title, system and hours • search Recent fixes by release before undoing',async({p,s,ids,go,open,time,fixes,button})=>{
  const id=await saved(p,open,fixes);
  // A second correction with identical totals on the other PC release.
  const other=await s.ok('/games/'+ids.older);
  const actions=[{type:'hours',game:ids.older,entry:other.entries[0].id,minutes:934}];
  const {version}=await s.ok('/librarian/apply?dry_run=true',post({actions}));
  const second=await s.ok('/librarian/apply',post({actions,version}));
  await go('/librarian/fixes');
  const search=p.locator('#fix-search');
  await search.fill('Corrected hours');
  const rows=p.locator('#fix-log .fx-log');
  assert.equal(await rows.count(),2);
  assert.match(await rows.first().locator('.ttl').textContent(),/PC · 1998 \(IGDB\)/);
  assert.match(await rows.last().locator('.ttl').textContent(),/PC · 2018 \(IGDB\)/);
  await search.fill('2018');
  assert.equal(await rows.count(),1);
  assert.equal(await rows.locator('[data-undo]').getAttribute('data-undo'),String(id));
  await rows.locator('[data-undo]').click();
  await p.locator('.toast-act',{hasText:'Redo'}).waitFor();
  assert.equal(await time(),754);
  assert.equal((await s.ok('/games/'+ids.older)).minutes,934);
  await button('Can redo').click();
  assert.match(await rows.first().locator('.ttl').textContent(),/2018/);
  await undo(s,second.change.id);
});

scenario('an original with no known year never borrows the remake year in history',async({p,s,ids,go,open,fixes})=>{
  s.db.prepare("UPDATE entries SET meta=json_set(meta,'$.release','original') WHERE game_id=?").run(ids.newer);
  await saved(p,open,fixes);
  await go('/librarian/fixes');
  const label=await p.locator('#fix-log .ttl').first().textContent();
  assert.match(label,/PC · Original release/);
  assert.doesNotMatch(label,/2018/);
});

// Imported purchase and last-play dates create real medium-confidence guesses.
async function dateQueue(s,p,go,count=3){
  const day=n=>new Date(Date.now()-86400000*n).toISOString();
  const games=Array.from({length:count},(_,i)=>({title:'Cloudstep '+(i+1),platform:'switch',playtime_minutes:754+i,last_played:day(90),date_added:day(230)}));
  await s.ok('/import',{method:'POST',body:{games}});
  const rev=await s.ok('/history/review?limit=30');
  const picks=rev.items.filter(it=>it.title.startsWith('Cloudstep'));
  if(count<=3) assert.equal(picks.length,count);
  else assert.ok(picks.length>2 && picks.length<count);
  assert.ok(picks.every(it=>it.window && it.confidence==='medium'));
  await go('/librarian/dates');
  const group=p.locator('#hist-keep-good');
  const row=i=>p.locator('.hist-row[data-entry="'+picks[i].entry_id+'"]');
  const manual=()=>picks.map(it=>{
    const data=s.db.prepare('SELECT hist FROM entries WHERE id=?').get(it.entry_id);
    return !!JSON.parse(data.hist).manual;
  });
  const history=async()=> (await s.ok('/changes?limit=200')).items.filter(x=>x.kind==='history');
  return {row,group,manual,history,picks};
}

scenario('Not now leaves that game out of Keep guesses and of the following Undo',async({p,s,go})=>{
  const {row,group,manual,history}=await dateQueue(s,p,go);
  await row(0).locator('[data-skip]').click();
  assert.equal(await group.textContent(),'Keep 2 guesses');
  await group.click();
  await p.locator('.toast-act',{hasText:'Undo'}).waitFor();
  assert.deepEqual(manual(),[false,true,true]);
  assert.equal((await history()).length,2);
  await p.locator('.toast-act',{hasText:'Undo'}).click();
  await p.locator('.toast-msg',{hasText:'Undone'}).waitFor();
  assert.deepEqual(manual(),[false,false,false]);
});

scenario('a date accepted individually leaves the group immediately',async({p,s,go})=>{
  const {row,group,manual,history}=await dateQueue(s,p,go);
  await row(0).locator('[data-confirm]').click();
  await p.locator('.toast-act',{hasText:'Undo'}).waitFor();
  assert.match(await group.textContent(),/2 guesses/);
  await group.click();
  await p.locator('.toast-msg',{hasText:'Kept 2 guesses'}).waitFor();
  assert.deepEqual(manual(),[true,true,true]);
  assert.equal((await history()).length,3);
  await p.locator('.toast-act',{hasText:'Undo'}).click();
  await p.locator('.toast-msg',{hasText:'Undone'}).waitFor();
  assert.deepEqual(manual(),[true,false,false]);
});

scenario('choosing dates • unchecked games stay out and a group needs a selection',async({p,s,go})=>{
  const {picks,group,manual,history}=await dateQueue(s,p,go);
  await p.locator('#hist-group summary').click();
  const checks=p.locator('#hist-group [data-guess]');
  assert.equal(await checks.count(),3);
  for(const box of await checks.all()) await box.uncheck();
  assert.equal(await group.isDisabled(),true);
  await p.locator('[data-guess="'+picks[1].entry_id+'"]').check();
  assert.equal(await group.textContent(),'Keep 1 guess');
  await group.click();
  await p.locator('.toast-msg',{hasText:'Kept 1 guess'}).waitFor();
  assert.deepEqual(manual(),[false,true,false]);
  assert.equal((await history()).length,1);
});

scenario('choosing dates • Show more preserves exclusions and requires opting in to extra games',async({p,s,go})=>{
  const {group,picks,row,history}=await dateQueue(s,p,go,39);
  const extra=p.locator('#hist-group [data-guess]:not(:checked)');
  await p.locator('#hist-group summary').click();
  await p.locator('[data-guess="'+picks[0].entry_id+'"]').uncheck();
  await row(1).locator('[data-more]').click();
  await row(1).locator('[data-skip]').click();
  const before=await group.textContent();
  assert.equal(before,'Keep '+(picks.length-2)+' guesses');
  await p.locator('#hist-more').click();
  await p.locator('#hist-group [data-guess]').nth(37).waitFor({state:'attached'});
  assert.equal(await group.textContent(),before);
  assert.equal(await extra.count(),39-picks.length+1);
  assert.equal(await p.locator('[data-guess="'+picks[0].entry_id+'"]').isChecked(),false);
  assert.equal(await p.locator('[data-guess="'+picks[1].entry_id+'"]').count(),0);
  assert.equal((await history()).length,0);
});

for(const fault of ['empty reply','dropped reply','conflict']) {
  scenario('choosing dates • stop the group at the first '+fault,async({p,s,go,button,expectedErrors})=>{
    const {group,picks,manual,history}=await dateQueue(s,p,go);
    const writes=[];
    if(fault==='conflict') expectedErrors.push('409 PATCH /api/v1/entries/'+picks[1].entry_id+'/history');
    await p.route('**/api/v1/entries/*/history',async r=>{
      writes.push(Number(r.request().url().split('/').at(-2)));
      if (writes.length!==2) return r.continue();
      if(fault==='empty reply') return r.fulfill({json:{}});
      if(fault==='conflict') return r.fulfill({status:409,json:{error:'This copy changed. Nothing was saved.'}});
      assert.ok((await r.fetch()).ok());
      await r.abort();
    });
    await group.click();
    await button('Check recent fixes').waitFor();
    const message=await p.locator('#view [role=alert]').innerText();
    assert.match(message,/Kept 1 guess\./);
    assert.doesNotMatch(message,/Nothing was saved/);
    assert.equal(await group.isVisible(),false);
    assert.equal(await group.evaluate(b=>!!b.closest('[inert]')),true);
    assert.deepEqual(writes,picks.slice(0,2).map(i=>i.entry_id));
    await button('Check recent fixes').click();
    await p.locator('#fix-log [data-undo]').first().waitFor();
    assert.deepEqual(manual(),[true,fault==='dropped reply',false]);
    assert.equal((await history()).length,fault==='dropped reply'?2:1);
  });
}

scenario('choosing dates • missing single reply never claims the guess was kept',async({p,s,go,button})=>{
  const {row,manual,history}=await dateQueue(s,p,go);
  await p.route('**/api/v1/entries/*/history',r=>r.fulfill({json:{}}));
  await row(0).locator('[data-confirm]').click();
  await button('Check recent fixes').waitFor();
  assert.deepEqual(manual(),[false,false,false]);
  assert.equal((await history()).length,0);
});

for (const fault of ['conflict','lost reply']) scenario('choosing dates • second Undo stops the group • '+fault,async({p,s,go,button,expectedErrors})=>{
  const {group,manual,history}=await dateQueue(s,p,go);
  let attempts=0;
  await group.click();
  await p.locator('.toast-msg',{hasText:'Kept 3 guesses'}).waitFor();
  const second=(await history())[1];
  if(fault==='conflict') expectedErrors.push('409 POST /api/v1/changes/'+second.id+'/undo');
  await p.route('**/api/v1/changes/*/undo',async r=>{
    if(++attempts!==2) return r.continue();
    if(fault==='conflict') return r.fulfill({status:409,json:{error:'Changed since saving.'}});
    assert.ok((await r.fetch()).ok());
    await r.abort();
  });
  await p.locator('.toast-act',{hasText:'Undo'}).click();
  await button('Check recent fixes').waitFor();
  assert.match(await p.locator('.toast-msg').last().textContent(),/Undid 1/);
  await button('Check recent fixes').click();
  await p.locator('#fix-log [data-kind=undo]').first().waitFor();
  assert.deepEqual(manual(),[true,fault==='conflict',false]);
  assert.equal(attempts,2);
});
