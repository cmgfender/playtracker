import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, invariantViolations, openPage, PHONE, skipReason, startApp, toast, waitView } from './helpers/ui-e2e-harness.js';

for (const runtime of ['server','ios']) {
  async function library(t) {
    const guard=installFetchGuard();
    t.after(()=>guard.restore());
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const link=async (name,minutes)=>{
      const a=await s.ok('/accounts',{method:'POST',body:{platform:'custom',name,sync:false}});
      await s.ok('/accounts/'+a.id+'/report',{method:'POST',body:{games:[{id:'same',title:'Hades',playtime_minutes:minutes}]}});
      return a.id;
    };
    await link('Upstairs',180);
    const old=await link('Downstairs',600);
    const id=(await s.ok('/games')).items[0].id;
    const current=()=>s.ok('/games/'+id);
    const copy=(await current()).entries.find(e=>e.account_id===old);
    const browser=await chromium.launch();
    t.after(()=>browser.close());
    const h=await openPage(browser,s.origin,{viewport:runtime==='ios'?PHONE:{width:1190,height:848},reducedMotion:'reduce'});
    t.after(()=>h.close());
    const p=h.page;
    p.setDefaultTimeout(6000);
    const verify=()=>{
      assert.deepEqual(h.rec.pageErrors,[]);
      assert.deepEqual(h.rec.external,[]);
      assert.deepEqual(invariantViolations(s.db),[]);
    };
    const visit=async path=>{
      await p.goto(s.origin+path);
      await waitView(p);
    };
    return {s,h,p,link,old,id,current,copy,verify,visit};
  }
  test(runtime+' • when a tracker changes during preview, the old copy stays untouched and I can review the new one',{skip:skipReason||false},async t=>{
    const {s,h,p,link,old,current,copy,id,verify,visit}=await library(t);
    await visit('/game/'+id);
    const open=p.locator('[data-fx="copy:'+copy.id+'"]');
    await open.click();
    const dialog=p.getByRole('dialog');
    assert.match(await dialog.innerText(),/Downstairs/);
    await dialog.locator('[data-choice=nocount]').click();
    const save=dialog.locator('#fx-go');
    await dialog.locator('#fx-go:enabled').waitFor();
    await s.ok('/accounts/'+old,{method:'DELETE'});
    const other=await link('New tracker',600);
    assert.equal((await current()).entries.find(e=>e.account_id===other).id,copy.id);
    await save.click();
    await p.waitForFunction(()=>!document.querySelector('#fx-go[aria-busy]'));
    assert.equal((await current()).minutes,780);
    const refresh=dialog.getByRole('button',{name:'Review latest hours'});
    await refresh.waitFor();
    assert.ok(await save.isDisabled());
    await refresh.click();
    await p.locator('#g-fix').getByText(/New tracker/).first().waitFor();
    await open.click();
    assert.match(await dialog.innerText(),/New tracker/);
    await dialog.locator('[data-choice=nocount]').click();
    await dialog.locator('#fx-go:enabled').click();
    await dialog.waitFor({state:'detached'});
    assert.equal((await current()).minutes,180);
    assert.equal(h.rec.httpErrors.length,1);
    assert.match(h.rec.httpErrors[0],/^409 PATCH /);
    verify();
  });

  for (const view of ['game','list']) test(runtime+' • review just one missing copy in the '+view+' view',{skip:skipReason||false},async t=>{
    const {s,p,h,id,current,verify,visit}=await library(t);
    s.db.prepare('UPDATE entries SET missing_since=? WHERE game_id=?').run(Date.now()-86400000,id);
    const page=view==='game'?'/librarian/checkup/game/'+id:'/librarian/checkup/check/gone';
    await visit(page);
    if (view==='game') {
      const rows=p.locator('.tidy-todo').filter({hasText:'Missing since'});
      assert.equal(await rows.count(),2);
      await rows.filter({hasText:'Downstairs'}).locator('[data-act=right]').click();
      await rows.filter({hasText:'Downstairs'}).waitFor({state:'detached'});
      await waitView(p);
      assert.equal(await rows.count(),1);
      assert.equal(await rows.evaluate(el=>getComputedStyle(el).contentVisibility),'visible');
      assert.match(await rows.innerText(),/Upstairs/);
      assert.ok(await rows.locator('[data-act=right]').isVisible());
    } else {
      assert.match(await p.locator('.check-summary [role=status]').innerText(),/2 copies/);
      assert.equal(await p.locator('[data-act=right]').first().innerText(),'Keep hours');
      await p.locator('[data-filters]').click();
      const account=p.getByRole('combobox',{name:'Account',exact:true});
      await account.selectOption({label:'Upstairs'});
      assert.equal(await p.locator('.check-row').count(),1);
      assert.match(await p.locator('.check-row').innerText(),/Upstairs/);
      await account.selectOption('');
      await p.locator('[data-filters]').click();
      const find=p.getByRole('searchbox',{name:'Search these games'});
      await find.fill('downstairs');
      const target=p.getByRole('checkbox',{name:/Select Hades.*Downstairs/});
      await target.check();
      await p.locator('#tidy-go').click();
      const dialog=p.getByRole('dialog');
      await dialog.locator('#fx-go:enabled').waitFor();
      assert.match(await dialog.innerText(),/Downstairs/);
      assert.doesNotMatch(await dialog.innerText(),/Upstairs/);
      await dialog.locator('#fx-go').click();
      await dialog.waitFor({state:'detached'});
    }
    const remaining=(await s.ok('/librarian/checks/gone')).items;
    assert.deepEqual(remaining.map(x=>x.why.account_name),['Upstairs']);
    assert.equal((await current()).minutes,780);
    assert.deepEqual(h.rec.httpErrors,[]);
    verify();
  });

  test(runtime+' • an old history row cannot remove the replacement tracker from charts',{skip:skipReason||false},async t=>{
    const {s,p,h,old,copy,link,current,verify,visit}=await library(t);
    await visit('/history');
    const row=p.locator('.hist-row').filter({hasText:'Downstairs'});
    await row.waitFor();
    await row.getByRole('button',{name:'Choose dates',exact:true}).click();
    assert.equal(await row.locator('[name=y]').inputValue(),'','an undated title does not preselect the current year');
    assert.equal(await row.locator('[data-answer]').isDisabled(),true);
    await s.ok('/accounts/'+old,{method:'DELETE'});
    const other=await link('Replacement tracker',600);
    const read=async()=>(await current()).entries.find(e=>e.account_id===other);
    const replacement=await read();
    assert.equal(replacement.id,copy.id);
    await row.locator('[data-undated]').click();
    // The stale rows give way to the reason and a way to load the current copies.
    const alert=p.getByRole('alert').filter({hasText:'This copy changed or was replaced. Nothing was saved.'});
    await alert.waitFor();
    assert.ok(await alert.evaluate(el=>{
      const box=el.getBoundingClientRect();
      return box.top>=0 && box.bottom<=innerHeight && el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
    }),'the warning is on screen where the row was');
    assert.equal(await row.isVisible(),false);
    const again=p.getByRole('button',{name:'Review dates again',exact:true});
    assert.ok(await again.evaluate(el=>el===document.activeElement));
    assert.deepEqual((await read()).history,replacement.history);
    assert.equal((await current()).minutes,780);
    assert.equal(h.rec.httpErrors.length,1);
    assert.match(h.rec.httpErrors[0],/^409 PATCH /);
    await again.click();
    const fresh=p.locator('.hist-row').filter({hasText:'Replacement tracker'});
    await fresh.getByRole('button',{name:'Choose dates',exact:true}).click();
    assert.equal(await fresh.locator('[name=y]').inputValue(),'');
    await fresh.locator('[data-undated]').click();
    await toast(p,'Left out of charts');
    assert.equal((await current()).minutes,780);
    assert.equal((await read()).history.mode,'undated');
    verify();
  });

}
