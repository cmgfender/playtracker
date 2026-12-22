import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, invariantViolations, openPage, PHONE, skipReason, startApp, toast, waitView } from './helpers/ui-e2e-harness.js';

for (const runtime of ['server','ios']) {
  async function overlap(t,live=600) {
    const guard=installFetchGuard();
    t.after(()=>guard.restore());
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const post=(path,body)=>s.ok(path,{method:'POST',body});
    const a=await post('/accounts',{platform:'custom',name:'Living room',sync:false});
    const report=playtime_minutes=>post('/accounts/'+a.id+'/report',{games:[{id:'1',title:'Hades',playtime_minutes}]});
    await report(live);
    await post('/import',{games:[{title:'Hades',platform:'steam',playtime_minutes:600}]});
    if (live !== 600) {
      // Model a short first Steam import without contacting the provider.
      s.db.prepare("UPDATE accounts SET platform='steam' WHERE id=?").run(a.id);
      s.db.prepare("UPDATE entries SET platform='steam' WHERE account_id=?").run(a.id);
    }
    assert.equal((await s.ok('/duplicates')).double_counted.length,1);
    const browser=await chromium.launch();
    t.after(()=>browser.close());
    const h=await openPage(browser,s.origin,{viewport:runtime==='ios'?PHONE:{width:1152,height:840},reducedMotion:'reduce'});
    t.after(()=>h.close());
    const visit=async (p,section)=>{
      p.setDefaultTimeout(7000);
      await p.goto(s.origin+'/librarian/'+section);
      await waitView(p);
    };
    const {page:p}=h;
    await visit(p,'duplicates');
    await p.locator('[data-exclude],[data-compare]').waitFor();
    const total=async()=> (await s.ok('/games')).total_minutes;
    const verify=()=>{
      assert.deepEqual(h.rec.external,[]);
      assert.deepEqual(h.rec.pageErrors,[]);
      assert.deepEqual(invariantViolations(s.db),[]);
    };
    return {p,s,h,total,report,visit,verify};
  }

  test(runtime+' • an old Duplicates tab cannot overrule Keep in Library review',{skip:skipReason||false},async t=>{
    const {p,h,visit,total,verify}=await overlap(t);
    const other=await h.ctx.newPage();
    await visit(other,'review');
    const pair=other.locator('.lr-item').filter({hasText:'Hades'}).filter({has:other.locator('.lr-sources')});
    await pair.locator('[data-decide=kept]').click();
    await pair.waitFor({state:'detached'});
    await other.close();
    await p.bringToFront();
    await p.locator('[data-exclude]').click();
    await toast(p,'Nothing was saved');
    await p.getByText('No likely overlaps found.').waitFor();
    assert.equal(await total(),1200);
    assert.equal(h.rec.httpErrors.length,1);
    assert.match(h.rec.httpErrors[0],/^409 PATCH /);
    verify();
  });

  test(runtime+' • the account gains minutes during review, then I choose the copy to count',{skip:skipReason||false},async t=>{
    const {p,h,total,report,verify}=await overlap(t);
    await report(609);
    await p.locator('[data-exclude]').click();
    await toast(p,'Nothing was saved');
    assert.equal(await total(),1209);
    await p.getByRole('button',{name:'Choose which copy to count'}).click();
    const dialog=p.getByRole('dialog');
    await dialog.getByRole('radio',{name:/Keep Steam/}).click();
    await dialog.locator('#fx-go:enabled').waitFor();
    assert.equal(await total(),1209);
    await dialog.locator('#fx-go').click();
    await dialog.waitFor({state:'detached'});
    assert.equal(await total(),600);
    assert.equal(h.rec.httpErrors.length,1);
    verify();
  });

  test(runtime+' • a longer import is easy to keep and cannot be dropped in a batch',{skip:skipReason||false},async t=>{
    const {p,h,total,visit,verify}=await overlap(t,61);
    assert.equal(await total(),661);
    assert.equal(await p.locator('[data-exclude]').count(),0);
    await p.getByRole('button',{name:'Choose which copy to count'}).click();
    const dialog=p.getByRole('dialog');
    const keep=dialog.getByRole('radio',{name:/Keep Steam.*10h/});
    await keep.waitFor();
    assert.equal(await dialog.getByRole('radio',{checked:true}).count(),0);
    assert.ok(await dialog.locator('#fx-go').isDisabled());
    await keep.click();
    await dialog.locator('#fx-go:enabled').waitFor();
    assert.match(await dialog.innerText(),/1h 1m/);
    assert.equal(await total(),661);
    await visit(p,'review');
    const card=p.locator('.lr-item').filter({has:p.locator('.lr-sources')});
    await card.waitFor();
    assert.equal(await card.getByRole('checkbox').count(),0);
    await card.locator('[data-review]').click();
    await keep.waitFor();
    assert.equal(await dialog.getByRole('radio',{checked:true}).count(),0);
    await keep.click();
    await dialog.locator('#fx-go:enabled').waitFor();
    assert.equal(await keep.getAttribute('aria-checked'),'true');
    await dialog.locator('#fx-go').click();
    await dialog.waitFor({state:'detached'});
    assert.equal(await total(),600);
    assert.deepEqual(h.rec.httpErrors,[]);
    verify();
  });

  test(runtime+' • I can restore a dismissed edition comparison from Duplicates',{skip:skipReason||false},async t=>{
    const {p,h,s,total,visit,verify}=await overlap(t);
    s.db.prepare("UPDATE entries SET title='Hades Remastered' WHERE account_id IS NULL").run();
    await visit(p,'duplicates');
    await p.getByRole('button',{name:'Same game',exact:true}).click();
    await p.getByRole('button',{name:'Show it again'}).click();
    await p.getByRole('button',{name:'Same game',exact:true}).waitFor();
    assert.equal(await p.locator('[data-exclude],[data-compare]').count(),0);
    assert.equal(await total(),1200);
    assert.deepEqual(h.rec.httpErrors,[]);
    verify();
  });

  test(runtime+' • Show it again refreshes when a second comparison was dismissed',{skip:skipReason||false},async t=>{
    const {p,h,s,total,visit,verify}=await overlap(t);
    await s.ok('/games',{method:'POST',body:{title:'Hades (PC)',merge:false}});
    await visit(p,'duplicates');
    await p.getByRole('button',{name:'Both are real'}).click();
    const reset=p.getByRole('button',{name:'Show it again'});
    await reset.waitFor();
    const [match]=(await s.ok('/duplicates')).suggestions;
    await s.ok('/duplicates/dismiss',{method:'POST',body:{key:match.key,review:{key:match.key,version:match.version}}});
    await reset.click();
    await toast(p,'Nothing was reopened');
    const showAll=p.getByRole('button',{name:'Show them again'});
    await showAll.waitFor();
    const d=await s.ok('/duplicates');
    assert.equal(d.ignored.suggestions,1);
    assert.equal(d.ignored.double_counted,1);
    await showAll.click();
    await p.getByRole('button',{name:'Both are real'}).waitFor();
    assert.equal((await s.ok('/duplicates')).suggestions.length,1);
    assert.equal(await total(),1200);
    assert.equal(h.rec.httpErrors.length,1);
    assert.match(h.rec.httpErrors[0],/^409 DELETE /);
    verify();
  });

}
