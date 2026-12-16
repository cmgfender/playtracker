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
      if(scenario==='cancel') await p.keyboard.press('Escape');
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

for (const scenario of ['before first check','missed check','completed while away','edit still open','reading help','unsaved title','manual schedule','mixed schedules']) {
  test('On this iPhone • '+scenario,{skip:skipReason||false},async t=>{
    const s=await startApp({runtime:'ios'});
    t.after(()=>s.close());
    const game=await s.ok('/games',{method:'POST',body:{title:'My local game'}});
    await s.ok('/sessions',{method:'POST',body:{game_id:game.id,minutes:30}});
    const now=Date.now(), hour=3600_000;
    const last=scenario==='before first check'?null:now-(scenario==='missed check'?96:2)*hour;
    s.db.prepare("INSERT INTO accounts(platform,name,config,enabled,last_sync_at,next_sync_at,last_status,created_at) VALUES ('steam','My Steam','{}',1,?,?,'ok',?)")
      .run(last,now+22*hour,now-120*hour);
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
    const path=schedules?'/accounts':scenario==='unsaved title'?'/library':['edit still open','reading help'].includes(scenario)?'/accounts':'/';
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
      const adding=scenario==='unsaved title';
      await (adding?p.locator('#lib-add'):p.locator('.acct [data-edit]')).click();
      const input=p.locator(adding?'#ag-title':'#acc-name');
      await input.fill('Still typing');
      await wake();
      await h.settle();
      assert.equal(await input.inputValue(),'Still typing');
      assert.equal(await p.locator('.modal:visible').count(),1);
    }
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    assert.deepEqual(h.rec.pageErrors,[]);
  });
}
