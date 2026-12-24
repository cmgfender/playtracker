// Real controls and a held response. No third-party provider is contacted.
import { before,after,test } from 'node:test';
import assert from 'node:assert/strict';
import {chromium,installFetchGuard,startApp,openPage,waitView,PHONE,skipReason} from './helpers/ui-e2e-harness.js';

let browser,guard;
before(async()=>{
  if(skipReason) return;
  guard=installFetchGuard();
  browser=await chromium.launch();
});
after(async()=>{await browser?.close();guard?.restore();});

for(const runtime of ['server','ios']) for(const scenario of ['cancel','change form','change after failure','bad key','outage']) {
  test(runtime+' • Steam connection • '+scenario,{skip:skipReason||false},async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const h=await openPage(browser,s.origin,{viewport:PHONE,reducedMotion:'reduce'});
    t.after(()=>h.close());
    const p=h.page;
    p.setDefaultTimeout(8000);
    const seen=Promise.withResolvers(),release=Promise.withResolvers();
    let writes=0;
    await p.route('**/api/v1/accounts',async route=>{
      if(route.request().method()!=='POST') return route.continue();
      writes++;
      await route.fulfill({status:409,json:{error:'Stale write'}});
    });
    await p.route('**/api/v1/accounts/test',async route=>{
      seen.resolve();
      await release.promise;
      const status=scenario==='bad key'?422:scenario==='outage'||scenario==='change after failure'?502:200;
      await route.fulfill({status,json:status===200?{ok:true}:{error:'Check Steam'}});
    });
    try {
      await p.goto(s.origin+'/accounts');
      await waitView(p);
      await p.locator('#acc-add').click();
      await p.locator('[data-p=steam]').click();
      const form=p.locator('#acc-f');
      const login=form.locator('[name=cfg_steam_id]');
      const save=p.locator('#acc-save');
      await login.fill('76561198000000001');
      await form.locator('[name=cfg_api_key]').fill('a'.repeat(32));
      await save.click();
      await seen.promise;
      if(scenario==='cancel') {
        await p.keyboard.press('Escape');
        await p.getByRole('button',{name:'Discard'}).click();
      }
      if(scenario.startsWith('change')) await login.fill('76561198000000002');
      const returned=p.waitForResponse(r=>r.url().endsWith('/accounts/test'));
      release.resolve();
      await returned;
      await h.settle();
      if(scenario==='cancel') await form.waitFor({state:'hidden'});
      else {
        await p.locator('#acc-save:enabled').waitFor();
        assert.equal(await save.innerText(),scenario==='outage'?'Connect anyway':'Connect & import');
        if(scenario.startsWith('change')) {
          assert.equal(await form.getByRole('alert').count(),0);
          assert.equal(await login.inputValue(),'76561198000000002');
        } else await form.getByRole('alert').waitFor();
      }
      assert.equal(writes,0);
      assert.deepEqual(await s.ok('/accounts'),[]);
      assert.deepEqual(h.rec.pageErrors,[]);
      assert.deepEqual(h.rec.external,[]);
    } finally { release.resolve(); }
  });
}

for (const scenario of ['before first check','missed check','completed while away','edit still open','reading help','unsaved title','manual schedule','mixed schedules','network returns','service warning','paused after failure']) {
  test('On this iPhone • '+scenario,{skip:skipReason||false},async t=>{
    const s=await startApp({runtime:'ios'});
    t.after(()=>s.close());
    const game=await s.ok('/games',{method:'POST',body:{title:'My local game'}});
    await s.ok('/sessions',{method:'POST',body:{game_id:game.id,minutes:30}});
    const now=Date.now(), hour=3600_000;
    const last=scenario==='before first check'?null:now-(scenario==='missed check'?96:2)*hour;
    s.db.prepare("INSERT INTO accounts(platform,name,config,enabled,last_sync_at,next_sync_at,last_status,created_at) VALUES ('steam','My Steam','{}',1,?,?,'ok',?)")
      .run(last,now+22*hour,now-120*hour);
    if(scenario==='service warning') s.db.prepare("UPDATE accounts SET last_status='warning',last_error='Limit reached - paused until 6 PM, then continues automatically'").run();
    if(scenario==='paused after failure') s.db.prepare("UPDATE accounts SET enabled=0,last_status='error',last_error='Outage'").run();
    const schedules=scenario==='manual schedule'||scenario==='mixed schedules';
    if(schedules){
      s.db.prepare("UPDATE accounts SET schedule=?,next_sync_at=NULL").run(JSON.stringify({schedule_mode:'off'}));
      if(scenario==='mixed schedules')s.db.prepare("INSERT INTO accounts(platform,name,config,enabled,last_sync_at,next_sync_at,last_status,created_at) VALUES ('psn','PSN','{}',1,?,?,'ok',?)")
        .run(last,now+hour,now-120*hour);
    }
    const h=await openPage(browser,s.origin,{viewport:{width:360,height:740},reducedMotion:'reduce'});
    t.after(()=>h.close());
    const p=h.page;
    p.setDefaultTimeout(8000);
    const path=schedules||scenario==='paused after failure'?'/accounts':['unsaved title','network returns'].includes(scenario)?'/library':['edit still open','reading help'].includes(scenario)?'/accounts':'/';
    await p.goto(s.origin+path);
    await waitView(p);
    await h.settle();
    const wake=()=>p.evaluate(()=>document.dispatchEvent(new Event('vestigo-device-check')));
    const root=p.locator('#view');
    if (scenario==='before first check' || scenario==='missed check') {
      assert.match(await root.innerText(),scenario==='before first check'?/My Steam hasn’t synced yet/i:/My Steam last synced/i);
      assert.doesNotMatch(await root.innerText(),/Up to date|expected daily|next\s+\d+:\d\d/i);
    } else if (scenario==='completed while away') {
      assert.match(await root.locator('.health').innerText(),/Last sync 2 hours ago/i);
      s.db.prepare("UPDATE accounts SET last_sync_at=?").run(now-5*60_000);
      await wake();
      await root.locator('.health').filter({hasText:/Last sync 5 minutes ago/i}).waitFor();
    } else if (scenario==='service warning') {
      assert.match(await root.innerText(),/My Steam needs attention/);
      assert.equal(await root.locator('.health.h-good').count(),0);
    } else if (scenario==='paused after failure') {
      assert.match(await root.locator('.acct').innerText(),/Paused/);
      assert.doesNotMatch(await root.locator('.acct').innerText(),/Outage/);
    } else if (schedules) {
      assert.match(await root.locator('.page-h').innerText(),scenario==='manual schedule'?/Manual only · Tap Sync now/i:/Some accounts check automatically/i);
      const card=root.locator('.acct').filter({hasText:'My Steam'});
      assert.match(await card.innerText(),/Live presence off/i);
      assert.equal(await card.getByRole('button',{name:'Sync now'}).isVisible(),true);
    } else if (scenario==='reading help') {
      await p.getByText('Will my play count if I close Vestigo?').click();
      await p.getByText(/iOS decides when/).waitFor();
      assert.doesNotMatch(await root.locator('.acct .meta').innerText(),/next /i);
      await wake();
      await h.settle();
      await p.getByText(/iOS decides when/).waitFor();
    } else {
      const adding=['unsaved title','network returns'].includes(scenario);
      await (adding?p.locator('#lib-add'):p.locator('.acct [data-edit]')).click();
      const input=p.locator(adding?'#ag-title':'#acc-name');
      await input.fill('Still typing');
      if(scenario==='network returns') await p.evaluate(()=>window.dispatchEvent(new Event('online')));
      await wake();
      await h.settle();
      assert.equal(await input.inputValue(),'Still typing');
      assert.equal(await p.locator('.modal:visible').count(),1);
    }
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    assert.deepEqual(h.rec.pageErrors,[]);
  });
}

for(const [scenario,message] of [
  ['empty','Couldn’t confirm'], ['history offline','Couldn’t confirm'],
  ['wrong account','Couldn’t confirm'], ['prior sync','Couldn’t confirm'],
  ['unfinished','Couldn’t confirm'], ['one account missing','Couldn’t confirm'],
  ['warning','My Steam needs attention'], ['service timeout','Couldn’t reach the service'],
  ['bad credentials','Check the API key'], ['no changes','Sync complete · no new play'],
  ['import','Sync complete · 2 new games'], ['ongoing at tap','Sync complete · 1 new session'],
  ['reading help','Sync complete · no new play'], ['editing','Sync complete · no new play'],
  ['unavailable status','Couldn’t check sync progress'],
]) {
  test('On this iPhone • Sync now • '+scenario,{skip:skipReason||false},async t=>{
    const s=await startApp({runtime:'ios'});
    t.after(()=>s.close());
    const add=s.db.prepare("INSERT INTO accounts(platform,name,config,enabled,created_at) VALUES ('steam',?,'{}',1,?)");
    const id=Number(add.run('My Steam',Date.now()).lastInsertRowid);
    const second=Number(add.run('Other Steam',Date.now()).lastInsertRowid);
    const h=await openPage(browser,s.origin,{viewport:{width:360,height:740},reducedMotion:'reduce'});
    t.after(()=>h.close());
    const p=h.page;
    p.setDefaultTimeout(8000);
    await p.goto(s.origin+'/accounts');
    await waitView(p);
    await h.settle();
    const all=scenario==='one account missing';
    const btn=p.locator(all?'#view .page-h [data-action="sync-all"]':'.acct [data-sync="'+id+'"]');
    let writes=0;
    await p.route(all?'**/api/v1/sync':'**/api/v1/accounts/*/sync',route=>{
      writes++;
      return route.fulfill({json:{ok:true,started:all?2:true}});
    });
    if(scenario==='reading help') await p.getByText('Will my play count if I close Vestigo?').click();
    const held=Promise.withResolvers();
    if(scenario!=='editing') held.resolve();
    t.after(()=>held.resolve());
    await p.route('**/api/v1/syncs?*',async route=>{
      await held.promise;
      if(scenario==='history offline') return route.fulfill({status:503,json:{error:'History unavailable'}});
      if(route.request().url().endsWith('limit=40')) return route.continue();
      const now=Date.now();
      const r={account_id:id,status:'ok',started_at:now,finished_at:now};
      if(scenario==='wrong account') r.account_id=second;
      if(scenario==='prior sync') Object.assign(r,{started_at:now-3000,finished_at:now-2000});
      if(scenario==='unfinished') Object.assign(r,{status:'running',finished_at:null});
      if(scenario==='import') r.games_new=2;
      if(scenario==='ongoing at tap') Object.assign(r,{started_at:now-60000,sessions_created:1,minutes_added:25});
      if(scenario==='warning') Object.assign(r,{status:'warning',error:'Limit reached - paused until 6 PM, then continues automatically'});
      if(scenario==='service timeout') Object.assign(r,{status:'error',error:'Request to api.steampowered.com timed out after 30s'});
      if(scenario==='bad credentials') Object.assign(r,{status:'error',error:'Check the API key'});
      return route.fulfill({json:scenario==='empty'?[]:[r]});
    });
    if(scenario==='unavailable status') await p.route('**/api/v1/accounts',r=>r.fulfill({status:503,json:{error:'Unavailable'}}));
    await btn.click();
    if(scenario==='editing'){
      await p.locator('.acct [data-edit="'+id+'"]').click();
      await p.locator('#acc-name').fill('Still entering a name');
      held.resolve();
    }
    if(scenario==='unavailable status'){
      await p.locator('.toast-msg',{hasText:'Sync started'}).waitFor();
      await p.evaluate(async()=>{
        const app=await import('/app.js');
        for(let i=0;i<3;i++) await app.watchSync();
      });
    }
    const result=p.locator('.toast-msg',{hasText:message}).first();
    await result.waitFor();
    if(!message.includes('Sync complete')) assert.equal(await p.locator('.toast-msg',{hasText:'Sync complete'}).count(),0);
    if(scenario==='warning') assert.doesNotMatch(await result.innerText(),/continues automatically/);
    if(scenario==='reading help') await p.getByText(/iOS decides when/).waitFor();
    if(scenario==='editing') assert.equal(await p.locator('#acc-name').inputValue(),'Still entering a name');
    if(scenario==='history offline'){
      await p.locator('#retry-sync-history').waitFor();
      assert.equal(await p.locator('.acct').count(),2);
      await p.unroute('**/api/v1/syncs?*');
      await p.locator('#retry-sync-history').click();
      await p.locator('#retry-sync-history').waitFor({state:'hidden'});
    }
    assert.equal(writes,1);
    assert.equal(await btn.isEnabled(),true);
    assert.deepEqual(h.rec.pageErrors,[]);
    assert.deepEqual(h.rec.external,[]);
  });
}

for (const runtime of ['server','ios']) for (const scenario of ['rename','replace','stale edit','stale unlink','lost reply','lost creation','lost unlink']) {
  test('Account recovery • '+runtime+' • '+scenario,{skip:skipReason||false},async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const h=await openPage(browser,s.origin,{viewport:PHONE,reducedMotion:'reduce'});
    t.after(()=>h.close());
    const p=h.page;
    p.setDefaultTimeout(9000);
    const initial='a'.repeat(32), replacement='b'.repeat(32);
    const config={steam_id:'76561198000000001',api_key:initial};
    const create=body=>s.ok('/accounts',{method:'POST',body:{...body,sync:false}});
    const creating=scenario==='lost creation';
    const a=creating?null:await create({platform:'steam',name:'My library',config});
    await p.goto(s.origin+'/accounts');
    await waitView(p);
    let commits=0;
    if (creating) {
      await p.route('**/api/v1/accounts/test',r=>r.fulfill({status:200,json:{ok:true}}));
      await p.route('**/api/v1/accounts',async r=>{
        if (r.request().method()!=='POST') return r.continue();
        await create(r.request().postDataJSON());
        commits++;
        return r.abort('failed');
      });
      await p.locator('#acc-add').click();
      await p.locator('[data-p=steam]').click();
      await p.locator('#acc-field-steam_id').fill(config.steam_id);
      await p.locator('#acc-field-api_key').fill(initial);
    } else {
      await p.locator('[data-edit="'+a.id+'"]').click();
      const key=p.locator('#acc-field-api_key');
      await key.waitFor();
      assert.equal(await key.inputValue(),'');
      assert.equal(await key.getAttribute('placeholder'),'Saved');
      if (scenario==='replace') await key.fill(replacement);
      if (scenario.startsWith('stale')) {
        await s.ok('/accounts/'+a.id,{method:'PATCH',body:{name:'From another device'}});
      }
      if (scenario.startsWith('lost')) {
        await p.route('**/api/v1/accounts/'+a.id+'*',async r=>{
          if (!['PATCH','DELETE'].includes(r.request().method())) return r.continue();
          const response=await r.fetch();
          assert.ok(response.ok());
          commits++;
          return r.abort('failed');
        });
      }
    }
    await p.locator('#acc-name').fill('Updated library');
    if (scenario.endsWith('unlink')) {
      await p.locator('#acc-del').click();
      await p.locator('.modal [data-ok]').click();
    } else await p.locator('#acc-save').click();
    if (scenario.startsWith('stale')) {
      await p.locator('#acc-test-r [role=alert]',{hasText:'This account changed'}).waitFor();
      assert.ok(await p.locator('#acc-del').isDisabled());
      await p.getByRole('button',{name:'Reload accounts'}).click();
    } else if (scenario.startsWith('lost')) {
      await p.getByRole('button',{name:'Check Accounts'}).click();
      assert.equal(commits,1);
    }
    const all=await s.ok('/accounts');
    if (scenario==='lost unlink') {
      await p.getByText('No accounts yet',{exact:true}).first().waitFor();
      assert.equal(all.length,0);
    } else {
      const expected=scenario.startsWith('stale')?'From another device':'Updated library';
      await p.locator('.acct',{hasText:expected}).first().waitFor();
      const rows=await s.ok('/accounts');
      assert.equal(rows.length,1);
      assert.equal(rows[0].name,expected);
      assert.equal(JSON.parse(s.db.prepare('SELECT config FROM accounts WHERE id=?').get(rows[0].id).config).api_key,
        scenario==='replace'?replacement:initial);
    }
    assert.deepEqual(h.rec.pageErrors,[]);
  });
}

for (const runtime of ['server','ios']) for (const platform of ['steam','xbox','psn','nintendo']) {
  test('Downloaded library • '+runtime+' • rename '+platform+' before sign-in arrives',{skip:skipReason||false},async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    // A cloud copy has no secrets. Optional fields may have never been set.
    const original=platform==='steam'?{steam_id:'76561198000000001'}:{};
    const config=JSON.stringify(original);
    const result=s.db.prepare('INSERT INTO accounts(platform,name,config,enabled,created_at) VALUES (?,?,?,0,?)')
      .run(platform,'Old library',config,Date.now());
    const id=Number(result.lastInsertRowid);
    const h=await openPage(browser,s.origin,{viewport:PHONE,reducedMotion:'reduce'});
    t.after(()=>h.close());
    const p=h.page;
    p.setDefaultTimeout(9000);
    await p.goto(s.origin+'/accounts');
    await waitView(p);
    await p.locator('[data-edit="'+id+'"]').click();
    await p.locator('#acc-name').fill('Family games');
    const sent=p.waitForRequest(r=>r.method()==='PATCH' && new URL(r.url()).pathname==='/api/v1/accounts/'+id);
    await p.locator('#acc-save').click();
    const request=await sent;
    assert.deepEqual(request.postDataJSON(),{name:'Family games'});
    await p.locator('.acct',{hasText:'Family games'}).waitFor();
    const row=s.db.prepare('SELECT config,enabled FROM accounts WHERE id=?').get(id);
    assert.deepEqual(JSON.parse(row.config),original);
    assert.equal(row.enabled,0);
    assert.deepEqual(h.rec.pageErrors,[]);
  });
}

for (const runtime of ['server','ios']) test('Unlink • ' + runtime + ' • a session note during confirmation can be reviewed first', {skip:skipReason||false}, async t => {
  const s = await startApp({runtime});
  t.after(() => s.close());
  const h = await openPage(browser, s.origin, {viewport:PHONE, reducedMotion:'reduce'});
  t.after(() => h.close());
  const p = h.page;
  p.setDefaultTimeout(9000);
  const a = await s.ok('/accounts', {method:'POST', body:{platform:'steam', name:'Our library',
    config:{steam_id:'76561198000000001', api_key:'a'.repeat(32)}, sync:false}});
  const report = minutes => s.ok('/accounts/' + a.id + '/report', {method:'POST',
    body:{games:[{id:'101', title:'A shared game', playtime_minutes:minutes}]}});
  await report(10);
  await report(32);
  const session = s.db.prepare('SELECT id FROM sessions ORDER BY id DESC').get();
  await p.goto(s.origin + '/accounts');
  await waitView(p);
  await p.locator('[data-edit="' + a.id + '"]').click();
  await p.locator('#acc-del').click();
  await p.locator('.modal [data-ok]').waitFor();
  await s.ok('/sessions/' + session.id, {method:'PATCH', body:{note:'First time together'}});
  await p.locator('.modal [data-ok]').click();
  await p.getByText(/Your library changed/).first().waitFor();
  assert.ok(await p.locator('#acc-del').isDisabled());
  await p.getByRole('button',{name:'Reload accounts'}).click();
  await p.locator('.acct',{hasText:'Our library'}).first().waitFor();
  assert.equal(s.db.prepare('SELECT note FROM sessions WHERE id=?').get(session.id).note, 'First time together');
  assert.deepEqual(h.rec.pageErrors, []);
});
