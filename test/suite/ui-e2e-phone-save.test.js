// Drop a real receipt after committing to the disposable phone library.
// Check the database independently, including after trying the next action.
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, toLogForm, PHONE_SMALL, skipReason } from './helpers/ui-e2e-harness.js';

let browser, guard;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); guard?.restore(); });

async function phone(t, path, runtime='ios') {
  const s = await startApp({runtime});
  t.after(() => s.close());
  const game = await s.ok('/games', {method:'POST',body:{title:'Portal 2'}});
  const h = await openPage(browser,s.origin,{viewport:PHONE_SMALL,reducedMotion:'reduce'});
  t.after(() => h.close());
  const p = h.page;
  p.setDefaultTimeout(9000);
  await p.goto(s.origin + (path || '/game/'+game.id));
  await waitView(p);
  await h.settle();
  return {s,p,h,game};
}

for (const runtime of ['server','ios']) for (const flow of ['form','sentence','memory','new game','combined sessions']) {
  for (const fault of ['bad JSON','lost reply']) {
    test('Phone save • '+runtime+' • '+flow+' • '+fault,{skip:skipReason||false},async t=>{
      const memory=flow==='memory', adding=flow==='new game', split=flow==='combined sessions';
      const {s,p,h,game}=await phone(t,memory?'/librarian/remember':adding?'/library':null,runtime);
      const endpoint=memory?'playthroughs/bulk':adding?'games':split?'games/'+game.id+'/add-play':'sessions';
      let writes=0, committed=0;
      await p.route('**/api/v1/'+endpoint, async route=>{
        if(route.request().method()!=='POST') return route.continue();
        writes++;
        const response=await route.fetch();
        if(response.ok()) committed++;
        return fault==='bad JSON'?route.fulfill({status:200,contentType:'application/json',body:'{'}):route.abort('failed');
      });
      const button=name=>p.getByRole('button',{name,exact:true});
      if(memory){
        await p.locator('[data-pick="beaten"]').first().click();
        await button('Review 1 game').click();
        await button('Save 1 game').click();
      } else if(adding){
        if (runtime==='ios') await p.locator('#lib-add').click();
        else {
          await p.locator('#fab-add').click();
          await p.locator('.modal .add-alt [data-alt="1"]').click();
        }
        await p.locator('#ag-title').fill('Another local game');
        await p.locator('#ag-save').click();
      } else {
        await p.locator('#g-log').click();
        if(flow==='form'){
          await toLogForm(p);
          await p.locator('#log-save').click();
        } else {
          await p.locator('#add-say').fill(split?'1 hour 2 days ago, then 2 hours yesterday':'1 hour yesterday');
          await p.locator('#fx-go:enabled').click();
        }
      }
      const label=adding?'Check Library':flow==='form'?'Check Sessions':'Check recent fixes';
      const review=button(label);
      await review.waitFor();
      assert.equal(committed,1);
      assert.equal(await p.locator('.toast-msg',{hasText:/Logged|Game saved/}).count(),0);
      await review.click();
      await p.waitForURL('**'+(adding?'/library':flow==='form'?'/sessions':'/librarian/fixes'));
      await h.settle();
      assert.equal(writes,1);
      assert.equal((await s.ok('/games')).total,memory||adding?2:1);
      assert.equal((await s.ok('/games/'+game.id)).minutes,memory||adding?0:split?180:60);
      assert.deepEqual(h.rec.pageErrors,[]);
      assert.deepEqual(h.rec.external,[]);
    });
  }
}

for (const runtime of ['server','ios']) for (const outcome of ['refused','committed','unknown']) {
  test('Save session • '+runtime+' • server error • '+outcome,{skip:skipReason||false},async t=>{
    const {s,p,h,game}=await phone(t,null,runtime);
    await p.locator('#g-log').click();
    await toLogForm(p);
    const note=p.locator('#log-form [name=note]');
    await note.fill('Level 4');
    let attempts=0,checks=0;
    await p.route('**/api/v1/sessions*',async route=>{
      const req=route.request(), url=new URL(req.url());
      if(req.method()==='GET'&&url.searchParams.get('source')==='manual'){
        checks++;
        if(outcome==='unknown')return route.fulfill({status:503,json:{error:'Server unreachable'}});
        return route.continue();
      }
      if(req.method()!=='POST'||url.search)return route.continue();
      attempts++;
      if(attempts>1)return route.continue();
      if(outcome==='committed')assert.ok((await route.fetch()).ok());
      return route.fulfill({status:500,json:{error:'The database is busy'}});
    });
    await p.locator('#log-save').click();
    if(outcome==='refused'){
      await p.locator('.toast-msg',{hasText:'The database is busy'}).waitFor();
      assert.equal(await note.inputValue(),'Level 4');
      assert.equal((await s.ok('/sessions')).total,0);
      await p.locator('#log-save').click();
      await p.locator('.toast-msg',{hasText:'Logged 1h'}).waitFor();
    }else{
      await p.getByRole('button',{name:'Check Sessions',exact:true}).waitFor();
      assert.equal(await p.locator('#log-save').count(),0);
    }
    assert.equal(checks,1);
    assert.equal(attempts,outcome==='refused'?2:1);
    const result=await s.ok('/sessions');
    assert.equal(result.total,outcome==='unknown'?0:1);
    if(result.total)assert.equal(result.items[0].note,'Level 4');
    assert.deepEqual(h.rec.pageErrors,[]);
  });
}

for(const [field,value,notice] of [['ended','','Choose when'],['h','-1','whole hours'],['m','75','whole hours'],['h','1.5','whole hours'],['h','169','whole hours']]){
  test('Phone log • invalid '+field+' '+value+' • repair in place',{skip:skipReason||false},async t=>{
    const {s,p,h,game}=await phone(t);
    await p.locator('#g-log').click();
    await toLogForm(p);
    const input=p.locator('#log-form [name="'+field+'"]');
    const original=await input.inputValue();
    await p.locator('#log-form [name="note"]').fill('Only once');
    await input.fill(value);
    await p.locator('#log-save').click();
    await p.locator('.field-bad',{hasText:notice}).waitFor();
    assert.equal((await s.ok('/games/'+game.id)).minutes,0);
    await input.fill(original);
    await p.locator('#log-save').click();
    await p.locator('.toast-msg',{hasText:'Logged 1h'}).waitFor();
    const sessions=await s.ok('/sessions?game_id='+game.id);
    assert.equal(sessions.total,1);
    assert.equal(sessions.items[0].note,'Only once');
    assert.deepEqual(h.rec.pageErrors,[]);
  });
}

for(const runtime of ['server','ios']) {
  test('Typed play • '+runtime+' • unclear hours, amended to two precise sessions',{skip:skipReason||false},async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const game=await s.ok('/games',{method:'POST',body:{title:'Hollow Knight'}});
    const h=await openPage(browser,s.origin,{viewport:PHONE_SMALL,reducedMotion:'reduce'});
    t.after(()=>h.close());
    const p=h.page;
    p.setDefaultTimeout(9000);
    await p.goto(s.origin+'/game/'+game.id);
    await waitView(p);
    await p.locator('#g-log').click();
    const field=p.locator('#add-say');
    await field.fill('one hour or 2 hours yesterday');
    await p.locator('.say-ask',{hasText:'two lengths'}).waitFor();
    assert.equal(await p.locator('#fx-go').isDisabled(),true);
    await field.fill('1 hour and 30 minutes 2 days ago and 45m yesterday');
    await p.locator('#fx-go:enabled').waitFor();
    assert.deepEqual(await p.locator('[data-exact-duration]').allTextContents(),['1h 30m','45m']);
    const preview=p.locator('.fx-body');
    assert.match(await preview.innerText(),/2h 15m/);
    assert.match(await preview.innerText(),/undo them in one step/i);
    assert.equal((await s.ok('/games/'+game.id)).minutes,0);
    await p.locator('#fx-go').click();
    await p.locator('#fx-go').waitFor({state:'detached'});
    const saved=await s.ok('/sessions?game_id='+game.id);
    assert.deepEqual(saved.items.map(x=>x.minutes).sort((a,b)=>a-b),[45,90]);
    assert.equal((await s.ok('/games/'+game.id)).minutes,135);
    await p.getByRole('button',{name:'Undo',exact:true}).click();
    await p.locator('.toast-msg',{hasText:'Undone'}).waitFor();
    assert.equal((await s.ok('/games/'+game.id)).minutes,0);
    await p.getByRole('button',{name:'Redo',exact:true}).click();
    await p.locator('.toast-msg',{hasText:'Done again'}).waitFor();
    assert.equal((await s.ok('/games/'+game.id)).minutes,135);
    assert.deepEqual(h.rec.pageErrors,[]);
  });
}

for(const runtime of ['ios','server']){
  test('Session clock • '+runtime+' • show an estimate until corrected',{skip:skipReason||false},async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const game=await s.ok('/games',{method:'POST',body:{title:'Clock test'}});
    const play=await s.ok('/sessions',{method:'POST',body:{game_id:game.id,minutes:90,started_at:'2025-05-12T12:00'}});
    s.db.prepare("UPDATE sessions SET source='sync',confidence='pinned' WHERE id=?").run(play.id);
    const h=await openPage(browser,s.origin,{viewport:PHONE_SMALL,reducedMotion:'reduce'});
    t.after(()=>h.close());
    const p=h.page;
    p.setDefaultTimeout(9000);
    await p.goto(s.origin+'/sessions');
    await waitView(p);
    const row=p.locator('[data-sid="'+play.id+'"]');
    await row.waitFor();
    assert.match(await row.locator('.when-c').textContent(),/≈/);
    await row.locator('[data-edit-session]').click();
    await p.getByText('Estimated time.',{exact:true}).waitFor();
    await p.locator('.modal [name=started]').fill('2025-05-12T09:00');
    assert.equal(await p.getByLabel('Ended', { exact: true }).inputValue(), '2025-05-12T10:30');
    await p.locator('#s-save').click();
    await p.locator('.toast-msg',{hasText:'Session updated'}).waitFor();
    assert.equal((await s.ok('/sessions/'+play.id)).confidence,'exact');
    assert.equal((await s.ok('/games/'+game.id)).minutes,90);
    assert.deepEqual(h.rec.pageErrors,[]);
  });
}

for (const runtime of ['ios', 'server']) for (const fault of ['other device', 'missing receipt', 'lost reply']) {
  test('Edit session • ' + runtime + ' • ' + fault, { skip: skipReason || false }, async t => {
    const { s, h, p, game } = await phone(t, null, runtime);
    const play = await s.ok('/sessions', { method: 'POST', body: { game_id: game.id, minutes: 45, note: 'Original' } });
    const path = '/sessions/' + play.id;
    await p.goto(s.origin + '/sessions');
    await waitView(p);
    await p.locator('[data-edit-session="' + play.id + '"]').click();
    // Recovery replaces Save, so identify the sheet by a control it keeps.
    const modal = p.locator('.modal').filter({ has: p.locator('#s-del') });
    await modal.getByLabel('Note', { exact: true }).fill('First playthrough');
    if (fault === 'other device') await s.ok(path, { method: 'PATCH', body: { note: 'Other device' } });
    let writes = 0;
    await p.route('**/api/v1/sessions/' + play.id + '*', async route => {
      const req = route.request();
      if (req.method() !== 'PATCH' || new URL(req.url()).searchParams.has('dry_run')) return route.continue();
      writes++;
      if (fault === 'other device') return route.continue();
      const reply = await route.fetch();
      assert.ok(reply.ok());
      if (fault === 'lost reply') return route.abort('failed');
      return route.fulfill({ status: 200, json: { ok: true } });
    });
    await modal.locator('#s-save').click();
    if (fault === 'other device') {
      await modal.getByRole('alert').filter({ hasText: 'This session changed' }).waitFor();
      assert.equal(await modal.getByLabel('Note', { exact: true }).inputValue(), 'First playthrough');
      assert.ok(await modal.locator('#s-save').isDisabled());
    } else {
      await modal.getByRole('button', { name: 'Check Sessions' }).waitFor();
    }
    assert.ok(await modal.locator('#s-del').isDisabled());
    if (fault !== 'other device') {
      assert.equal(await modal.locator('#s-save').count(), 0);
      await modal.getByRole('button', { name: 'Check Sessions' }).click();
      await p.waitForURL(s.origin + '/sessions?game_id=' + game.id);
      await p.locator('.note[title="First playthrough"]').first().waitFor({ state: 'attached' });
      await p.locator('[data-edit-session="' + play.id + '"]').click();
      await modal.getByLabel('Note', { exact: true }).waitFor();
      assert.equal(await modal.getByLabel('Note', { exact: true }).inputValue(), 'First playthrough');
    }
    assert.equal(writes, 1);
    assert.equal((await s.ok(path)).note, fault === 'other device' ? 'Other device' : 'First playthrough');
    assert.equal((await s.ok('/games/' + game.id)).minutes, 45);
    assert.deepEqual(h.rec.pageErrors, []);
  });
}

for (const runtime of ['ios', 'server']) {
  test('Sessions • ' + runtime + ' • no matching game never looks like an empty library', { skip: skipReason || false }, async t => {
    const { s, p, h, game } = await phone(t, null, runtime);
    const other = await s.ok('/games', { method: 'POST', body: { title: 'Other game' } });
    const play = await s.ok('/sessions', { method: 'POST', body: { game_id: game.id, minutes: 45 } });
    for (const filter of ['', '&kind=baseline', '&q=missing&period=week']) {
      await p.goto(s.origin + '/sessions?game_id=' + other.id + filter);
      await waitView(p);
      await p.getByText('No sessions in this view', { exact: true }).waitFor();
      await p.getByRole('button', { name: 'Show all sessions', exact: true }).click();
      await p.locator('[data-edit-session="' + play.id + '"]').waitFor();
      assert.equal(new URL(p.url()).search, '');
    }
    assert.deepEqual(h.rec.pageErrors, []);
  });
}

for (const runtime of ['ios','server']) {
  test('Steam daily • '+runtime+' • early check limits the second day and keeps odd minutes',{skip:skipReason||false},async t=>{
    const {p,h}=await phone(t,'/sessions',runtime);
    await p.route('**/which-days*',route=>route.fulfill({json:{}}));
    await p.evaluate(async()=>{
      const {steamDaysSheet}=await import('/pages/fix.js');
      steamDaysSheet({title:'Last turn',key:'preview',minutes:301,parts:2,
        days:[{day:'2025-12-31',minutes:241,max:1380},{day:'2026-01-01',minutes:60,max:60}]});
    });
    const editor=p.locator('.steam-edit');
    assert.equal(await editor.getByRole('button',{name:/All here/}).count(),1);
    assert.equal(await editor.getByText('Split evenly').count(),0);
    await editor.getByRole('spinbutton',{name:/Minutes on/}).first().fill('0');
    assert.match(await editor.getByRole('alert').textContent(),/at least 4h 1m/);
    assert.ok(await p.locator('#fx-go').isDisabled());
    await editor.getByRole('button',{name:/All here/}).click();
    assert.deepEqual(await editor.locator('input').evaluateAll(els=>els.map(e=>e.valueAsNumber)),[5,1,0,0]);
    await editor.getByRole('spinbutton',{name:/Hours on/}).last().fill('2');
    assert.match(await editor.getByRole('alert').textContent(),/Up to 1h/);
    await editor.getByRole('button',{name:'Reset estimate'}).click();
    assert.deepEqual(await editor.locator('input').evaluateAll(els=>els.map(e=>e.valueAsNumber)),[4,1,1,0]);
    assert.deepEqual(h.rec.pageErrors,[]);
  });

  test('Correction keyboard • '+runtime+' • number fields keep arrow keys and cards still navigate',{skip:skipReason||false},async t=>{
    const {p,h}=await phone(t,'/sessions',runtime);
    await p.evaluate(async()=>{
      const {fixSheet}=await import('/pages/fix.js');
      const choice=id=>({id,label:id,cta:'Apply',ready:()=>false,
        input:'<input aria-label="Minutes" type="number" value="1">'});
      fixSheet({title:'Which copy?',choices:[choice('first'),choice('second')],pick:'first'});
    });
    const input=p.getByRole('spinbutton',{name:'Minutes'});
    await input.press('ArrowUp');
    assert.equal(await p.locator('[aria-checked=true][data-choice]').getAttribute('data-choice'),'first');
    assert.equal(await input.inputValue(),'2');
    await p.locator('[data-choice=first]').press('ArrowRight');
    assert.equal(await p.locator('[aria-checked=true][data-choice]').getAttribute('data-choice'),'second');
    assert.deepEqual(h.rec.pageErrors,[]);
  });

  test('Steam overnight • '+runtime+' • a quick reopen can be moved off tomorrow',{skip:skipReason||false},async t=>{
    const {s,p,h,game}=await phone(t,'/sessions',runtime);
    const at=(d,h,m=0)=>new Date(2025,4,d,h,m).getTime();
    const play=await s.ok('/sessions',{method:'POST',body:{game_id:game.id,minutes:137,started_at:at(12,22,2),note:'Good race'}});
    s.db.prepare("UPDATE entries SET platform='steam' WHERE game_id=?").run(game.id);
    s.db.prepare("UPDATE sessions SET source='sync',confidence='pinned',window_start=?,window_end=?,created_at=? WHERE id=?")
      .run(at(12,19),at(13,1),at(13,1),play.id);
    await p.goto(s.origin+'/sessions');
    await waitView(p);
    await p.locator('[data-sid="'+play.id+'"] [data-edit-session]').click();
    // The editor fetches the session after the click. allTextContents()
    // samples immediately and may see the previous page on a slower API.
    const amounts=p.locator('.steam-estimate strong');
    await amounts.nth(1).waitFor({state:'visible'});
    assert.deepEqual(await amounts.allTextContents(),['1h 58m','19m']);
    await p.getByRole('button',{name:'Choose days without times'}).click();
    const editor=p.locator('.steam-edit');
    await p.getByText(/Finished before midnight/).waitFor();
    const all=editor.getByRole('button',{name:/All here on/});
    assert.equal(await all.count(),1);
    await all.click();
    const preview=p.locator('.fx-body .steam-distribution strong');
    await preview.first().filter({hasText:/^2h 17m$/}).waitFor();
    assert.deepEqual(await preview.allTextContents(),['2h 17m','0m']);
    await p.locator('.fx-body').getByText(/Your total stays at 2h 17m/).waitFor();
    await p.locator('#fx-go:enabled').click();
    await p.locator('.toast-msg').waitFor();
    const saved=await s.ok('/sessions/'+play.id);
    assert.equal(saved.minutes,137);
    assert.equal(saved.note,'Good race');
    assert.equal(saved.day_confirmed,true);
    assert.equal((await s.ok('/games/'+game.id)).minutes,137);
    assert.equal(saved.started_at,null);
    assert.equal(new Date(saved.window_start).getDate(),12);
    assert.equal(new Date(saved.window_end).getDate(),12);
    assert.deepEqual(h.rec.pageErrors,[]);
  });

  test('Steam daily • '+runtime+' • fix dates without guessing times on a small phone',{skip:skipReason||false},async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const game=await s.ok('/games',{method:'POST',body:{title:'Evening race'}});
    const at=(d,h)=>new Date(2025,4,d,h).getTime();
    const play=await s.ok('/sessions',{method:'POST',body:{game_id:game.id,minutes:180,started_at:at(13,0),note:'Final lap'}});
    s.db.prepare("UPDATE entries SET platform='steam' WHERE game_id=?").run(game.id);
    s.db.prepare("UPDATE sessions SET source='sync',confidence='pinned',window_start=?,window_end=? WHERE id=?")
      .run(at(12,4),at(13,4),play.id);
    const h=await openPage(browser,s.origin,{viewport:PHONE_SMALL,reducedMotion:'reduce'});
    t.after(()=>h.close());
    const p=h.page;
    p.setDefaultTimeout(9000);
    await p.goto(s.origin+'/sessions');
    await waitView(p);
    await p.locator('[data-sid="'+play.id+'"] [data-edit-session]').click();
    await p.locator('#session-note').fill('Do not lose my edit');
    assert.ok(await p.locator('#s-days').isDisabled());
    await p.locator('#session-note').fill('Final lap');
    const dates=p.locator('.steam-estimate time');
    assert.deepEqual(await dates.evaluateAll(els=>els.map(e=>e.dateTime)),['2025-05-12','2025-05-13']);
    assert.deepEqual(await p.locator('.steam-estimate strong').allTextContents(),['0m','3h']);
    await p.getByRole('button',{name:'Choose days without times'}).click();
    const editor=p.locator('.steam-edit');
    const values=()=>editor.locator('input').evaluateAll(els=>els.map(e=>e.valueAsNumber));
    assert.deepEqual(await values(),[0,0,3,0]);
    const all=editor.getByRole('button',{name:/All here on/});
    await all.first().click();
    assert.deepEqual(await values(),[3,0,0,0]);
    await all.last().click();
    assert.deepEqual(await values(),[0,0,3,0]);
    await editor.getByRole('button',{name:'Split evenly'}).click();
    assert.deepEqual(await values(),[1,30,1,30]);
    await editor.getByRole('button',{name:'Reset estimate'}).click();
    assert.deepEqual(await values(),[0,0,3,0]);
    const hours=editor.getByRole('spinbutton',{name:/Hours on/});
    const minutes=editor.getByRole('spinbutton',{name:/Minutes on/});
    await p.locator('#fx-go:enabled').waitFor();
    await hours.first().fill('4');
    assert.ok(await p.locator('#fx-go').isDisabled());
    assert.match(await editor.getByRole('alert').textContent(),/Up to 3h/);
    await hours.first().fill('1');
    for (const invalid of ['60','-1','0.1','']) {
      await minutes.first().fill(invalid);
      assert.ok(await p.locator('#fx-go').isDisabled());
      assert.equal(await minutes.first().getAttribute('aria-invalid'),'true');
    }
    await minutes.first().fill('20');
    assert.deepEqual(await values(),[1,20,1,40]);
    await minutes.last().fill('45');
    assert.deepEqual(await values(),[1,15,1,45]);
    await p.locator('.fx-body').getByText(/Your total stays at 3h/).waitFor();
    assert.deepEqual(await p.locator('.fx-body strong').allTextContents(),['1h 15m','1h 45m']);
    for (const scale of ['200%','']) {
      await p.evaluate(v=>{document.documentElement.style.fontSize=v;},scale);
      assert.ok(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      assert.ok(await editor.locator('input,button').evaluateAll(els=>els.every(el=>{
        const r=el.getBoundingClientRect();
        return r.width>=44 && r.height>=44;
      })));
    }
    assert.ok(await p.locator('.fx-sheet .mb').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await p.locator('#fx-go').click();
    await p.locator('.toast-msg',{hasText:'Evening race'}).waitFor();
    const saved=(await s.ok('/sessions?game_id='+game.id)).items;
    assert.deepEqual(saved.map(r=>r.minutes).sort((a,b)=>a-b),[75,105]);
    assert.ok(saved.every(r=>r.day_confirmed && !r.precise));
    assert.deepEqual(saved.map(r=>r.note).filter(Boolean),['Final lap']);
    assert.equal((await s.ok('/games/'+game.id)).minutes,180);
    assert.deepEqual(h.rec.pageErrors,[]);
  });
}

for (const runtime of ['ios','server']) for (const count of [3,15]) {
  test('Gap editor • '+runtime+' • '+count+' days • keep other dates and conserve the total',{skip:skipReason||false},async t=>{
    const {p,h,s,game}=await phone(t,'/sessions',runtime);
    const at=(d,hour)=>new Date(2025,4,d,hour).getTime();
    for(const [day,minutes] of [[1,60],[count===3?2:7,60],[count,180]]) {
      const session=await s.ok('/sessions',{method:'POST',body:{game_id:game.id,minutes,started_at:at(day,9)}});
      s.db.prepare(`UPDATE sessions SET source='sync',basis='gap',confidence='window',started_at=NULL,ended_at=NULL,
        window_start=?,window_end=?,created_at=? WHERE id=?`).run(at(day,0),at(day,23),at(16,0),session.id);
    }
    s.db.prepare("UPDATE entries SET platform='steam' WHERE game_id=?").run(game.id);
    const [q]=(await s.ok('/which-days?all=1')).items;
    assert.equal(q.days.length,count);
    await p.evaluate(async item=>{
      const {whichDaysSheet}=await import('/pages/fix.js');
      whichDaysSheet(item);
    },q);
    const box=p.locator('.wd-edit');
    const go=p.locator('#fx-go');
    const values=()=>box.locator('input').evaluateAll(els=>els.map(e=>e.valueAsNumber));
    await p.locator('#fx-go:enabled').waitFor();
    await box.locator('[data-all="0"]').click();
    assert.deepEqual(await values(),[5,0,0,0,0,0]);
    await box.locator('[data-reset]').click();
    await box.locator('[data-balance="0"]').click();
    assert.ok(await box.locator('input').first().evaluate(el=>el.readOnly));
    await box.locator('[data-reset]').click();
    const hour=box.locator('.wd-row').nth(1).locator('input').first();
    const minute=box.locator('.wd-row').nth(1).locator('input').last();
    await hour.fill('1');
    for (const bad of ['-1','1.9','60','']) {
      await minute.fill(bad);
      assert.ok(await go.isDisabled());
      assert.equal(await minute.getAttribute('aria-invalid'),'true');
    }
    await minute.fill('10');
    assert.deepEqual(await values(),count===3?[1,0,1,10,2,50]:[2,0,1,10,1,50]);
    await p.locator('#fx-go:enabled').waitFor();
    assert.ok(await box.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await go.click();
    await p.locator('.toast-msg',{hasText:'Portal 2'}).waitFor();
    const actual=s.db.prepare('SELECT window_start,minutes FROM sessions ORDER BY window_start').all()
      .map(r=>[new Date(r.window_start).getDate(),r.minutes]);
    assert.deepEqual(actual,count===3?[[1,60],[2,70],[3,170]]:
      [[1,60],[7,60],[8,10],[9,10],[10,10],[11,10],[12,10],[13,10],[14,10],[15,110]]);
    assert.equal((await s.ok('/games/'+game.id)).minutes,300);
    assert.deepEqual(h.rec.pageErrors,[]);
  });
}

for (const runtime of ['ios','server']) {
  test('Streak dates • '+runtime+' • review the right three days and platform across New Year',{skip:skipReason||false},async t=>{
    const {s,p,h,game}=await phone(t,'/sessions',runtime);
    const ids=[];
    for(const day of [29,31,32,33]) {
      const r=await s.ok('/sessions',{method:'POST',body:{game_id:game.id,minutes:45,started_at:new Date(2025,11,day,18).getTime()}});
      ids.push(r.id);
    }
    s.db.prepare("UPDATE entries SET platform='steam' WHERE game_id=?").run(game.id);
    s.db.exec("UPDATE sessions SET source='sync',minutes=minutes");
    await p.goto(s.origin+'/stats?range=all&platform=steam');
    await waitView(p);
    const box=p.locator('.streak-review');
    await box.locator('summary').click();
    assert.match(await box.textContent(),/estimated dates can affect the count/);
    const link=box.getByRole('link',{name:/Review your longest streak/});
    assert.ok(await link.evaluate(el=>el.getBoundingClientRect().height>=44 && el.scrollWidth<=el.clientWidth+1));
    await link.click();
    await p.locator('[data-sid="'+ids[3]+'"]').first().waitFor();
    const dest=new URL(p.url());
    assert.equal(dest.pathname,'/sessions');
    assert.equal(dest.searchParams.get('platform'),'steam');
    assert.equal(dest.searchParams.get('from'),'2025-12-31');
    assert.equal(dest.searchParams.get('to'),'2026-01-02');
    assert.equal(await p.locator('[data-sid="'+ids[0]+'"]').count(),0);
    for(const id of ids.slice(1)) assert.ok(await p.locator('[data-sid="'+id+'"]').count()>0);
    assert.deepEqual(h.rec.pageErrors,[]);
  });
}
