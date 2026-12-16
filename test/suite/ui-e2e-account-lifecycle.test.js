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
