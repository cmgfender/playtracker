import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, invariantViolations, openPage, PHONE, skipReason, startApp, waitView } from './helpers/ui-e2e-harness.js';

for (const runtime of ['server','ios']) {
  for (const [state,label] of [['kept','Keep as is'],['later','Later']]) {
    test(runtime+' • '+label+' survives navigation to Duplicates until I reopen the pair',{skip:skipReason||false},async t=>{
      const guard = installFetchGuard();
      t.after(()=>guard.restore());
      const s=await startApp({runtime});
      t.after(()=>s.close());
      for (const title of ['Fallout 76','Fallout 76 (PC)','Fallout 76 Public Test Server']) {
        const g=await s.ok('/games',{method:'POST',body:{title,merge:false}});
        s.db.prepare("INSERT OR REPLACE INTO game_meta(game_id,igdb_id,matched_by,fetched_at) VALUES (?,11,'title',1)").run(g.id);
      }
      const browser=await chromium.launch();
      t.after(()=>browser.close());
      const h=await openPage(browser,s.origin,{viewport:runtime==='ios'?PHONE:{width:1250,height:850},reducedMotion:'reduce'});
      t.after(()=>h.close());
      const {page:p,rec}=h;
      p.setDefaultTimeout(5500);
      const visit=async path=>{
        await p.goto(s.origin+'/librarian/'+path);
        await waitView(p);
        await p.locator(path==='review'?'#lr-list':'[data-show=all]').waitFor();
        assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      };
      await visit('review');
      const pair=p.locator('.lr-item').filter({hasText:'Fallout 76 / Fallout 76 (PC)'});
      await pair.getByRole('button',{name:label,exact:true}).click();
      await pair.waitFor({state:'detached'});
      await visit('duplicates');
      assert.equal(await p.locator('[data-merge]').count(),0);
      await visit('review');
      await p.locator('[data-state='+state+']').click();
      await pair.waitFor();
      assert.equal(await pair.locator('[data-review],input[type=checkbox]').count(),0);
      await pair.getByRole('button',{name:'Reopen'}).click();
      await pair.waitFor({state:'detached'});
      await visit('duplicates');
      assert.equal(await p.locator('[data-merge]').count(),1);
      assert.doesNotMatch(await p.locator('[data-dup=merge]').innerText(),/Public Test Server/);
      assert.equal((await s.ok('/games')).total,3);
      assert.deepEqual(invariantViolations(s.db),[]);
      assert.deepEqual(rec.pageErrors,[]);
      assert.deepEqual(rec.external,[]);
    });
  }
}
