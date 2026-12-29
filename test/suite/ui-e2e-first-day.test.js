import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason, waitUntil } from './helpers/ui-e2e-harness.js';
import { libraryWithCopies } from './helpers/first-day.js';

let browser, guard;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); guard?.restore(); });

function visit(name, run) {
  for (const runtime of ['server','ios']) test(runtime+' • first visit • '+name, {skip:skipReason || false}, async t => {
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const ids=await libraryWithCopies(s,600);
    const h=await openPage(browser,s.origin,{viewport:{width:runtime==='server'?320:375,height:812},reducedMotion:'reduce'});
    t.after(()=>h.close());
    const p=h.page;
    p.setDefaultTimeout(6200);
    if (runtime==='ios') await p.addInitScript(()=>{
      window.vestigoApp=Object.freeze({mode:'device',version:'1.0',nav(){},haptic(){},openSettings(){}});
    });
    await p.goto(s.origin+'/');
    await waitView(p);
    await h.settle();
    await run(p,s,ids);
    await h.settle();
    assert.deepEqual(h.rec.pageErrors,[]);
    assert.deepEqual(h.rec.httpErrors,[]);
    assert.equal(guard.external.length,0);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  });
}

const sheet=p=>p.getByRole('dialog',{name:'How hours add up'});
const close=async p=>{
  await sheet(p).getByRole('button',{name:'Close'}).click();
  await sheet(p).waitFor({state:'hidden'});
};
const browseXbox=p=>p.getByRole('navigation',{name:'Browse by platform'}).getByRole('link',{name:'Xbox'}).click();
const saved=s=>s.db.prepare('SELECT id,game_id,playtime_min,excluded FROM entries ORDER BY id').all();

visit('where did my Xbox hours come from?',async (p,s)=>{
  const before=saved(s);
  assert.match(await p.locator('.health').innerText(),/3 accounts synced/);
  assert.match(await p.locator('.library-overview').innerText(),/111h 30m total/);
  await p.locator('#lo-hours').click();
  const detail=sheet(p);
  assert.match(await detail.innerText(),/1 hidden game accounts for 2h/);
  assert.match(await detail.innerText(),/111h 30m/);
  assert.match(await detail.innerText(),/100h of play/);
  assert.equal(await detail.locator('input,button:not([data-close],.grab)').count(),0);
  await close(p);
  await browseXbox(p);
  await p.locator('#lib-count').filter({hasText:'6h 30m on Xbox'}).waitFor();
  const pill=p.locator('[data-rm="platform:xbox"]');
  for(const button of [pill,p.locator('#lib-pills [data-clear]')]){
    const r=await button.boundingBox();
    assert.ok(r.x>=0 && r.x+r.width<=p.viewportSize().width && r.height>=44);
  }
  const games=p.locator('#lib-items a');
  assert.equal(await games.count(),4);
  assert.match(await games.filter({hasText:'Celeste'}).innerText(),/No play recorded/);
  const hades=games.filter({hasText:'Hades'});
  assert.match(await hades.innerText(),/1h 30m/);
  assert.doesNotMatch(await hades.innerText(),/Steam/);
  await hades.click();
  await p.locator('#g-copy-totals').click();
  assert.match(await detail.innerText(),/101h 30m/);
  assert.match(await detail.locator('li').filter({hasText:'Steam'}).innerText(),/100h/);
  assert.match(await detail.locator('li').filter({hasText:'Family Xbox'}).innerText(),/1h 30m/);
  assert.match(await detail.innerText(),/Excluded from the total[\s\S]*PlayStation[\s\S]*100h/);
  await close(p);
  await p.locator('.page-back:visible, .top-back:visible').click();
  await p.locator('#lib-count').filter({hasText:'6h 30m on Xbox'}).waitFor();
  await pill.click();
  await p.locator('#lib-count').filter({hasText:'109h 30m'}).waitFor();
  assert.deepEqual(saved(s),before);
});

visit('where is my missing game?',async (p,s)=>{
  const before=saved(s);
  await p.locator('.library-overview').getByText('Browse library',{exact:true}).click();
  await p.locator('#lib-count').filter({hasText:'605 visible'}).waitFor();
  const top=p.locator('.shelf-tile').filter({hasText:'Hades'}).first();
  assert.match(await top.innerText(),/101h 30m/);
  await p.locator('#lib-hours').click();
  await sheet(p).getByRole('link',{name:'View hidden games'}).click();
  await p.locator('#lib-items a').filter({hasText:'Uncharted'}).waitFor();
  assert.equal(await sheet(p).isVisible(),false);
  assert.equal(await p.locator('#lib-items a').count(),1);
  assert.match(await p.locator('#lib-count').innerText(),/2h/);
  assert.deepEqual(saved(s),before);
  assert.equal((await s.ok('/stats/lifetime')).hidden_games,1);
});

visit('can I pick a few games across pages without changing the others?',async (p,s)=>{
  const before=saved(s);
  const suggest=p.locator('[data-attn="status-suggest"]');
  assert.match(await suggest.innerText(),/Choose games to play later/);
  await suggest.click();
  await p.getByRole('heading',{name:'Build your backlog'}).waitFor();
  const desk=p.locator('.check-desk');
  const q=desk.getByRole('searchbox');
  const rows=desk.locator('.check-row');
  assert.equal(await rows.count(),12);
  assert.doesNotMatch(await rows.first().innerText(),/never played/i);
  assert.equal(await desk.locator('input:checked').count(),0);
  await rows.first().getByRole('checkbox').check();
  await desk.getByRole('button',{name:'Next',exact:true}).click();
  await desk.locator('[data-page-all]').click();
  assert.equal(await desk.locator('#tidy-say').innerText(),'13 selected');
  await desk.locator('[data-page-all]').click();
  await q.fill('game 0600');
  await rows.first().getByRole('checkbox').check();
  assert.equal(await desk.locator('#tidy-say').innerText(),'2 selected');
  await desk.locator('#tidy-go').click();
  await p.locator('#fx-go:enabled').waitFor();
  assert.equal(await p.locator('.ss-list input:checked').count(),2);
  await p.locator('.modal button[data-close]:visible').last().click(); // Cancel; in the app, ×
  const countChanged=()=>s.db.prepare("SELECT title FROM games WHERE status<>'unset'").all().map(x=>x.title);
  assert.deepEqual(countChanged(),[]);
  await desk.getByRole('button',{name:'Clear all selections'}).click();
  assert.equal(await desk.locator('#tidy-go').isVisible(),false);
  await q.fill('fOrZa');
  await desk.getByRole('checkbox',{name:'Select Forza Horizon 5'}).check();
  await desk.locator('#tidy-go').click();
  const add=p.getByRole('button',{name:'Add to backlog',exact:true});
  await add.waitFor();
  assert.deepEqual(countChanged(),[]);
  await add.click();
  const undo=p.getByRole('button',{name:'Undo',exact:true});
  await undo.waitFor();
  assert.deepEqual(countChanged(),['Forza Horizon 5']);
  assert.equal((await s.ok('/statuses/suggestions')).total,600);
  assert.deepEqual(saved(s),before);
  await undo.click();
  await waitUntil(()=>countChanged().length===0);
  assert.equal((await s.ok('/statuses/suggestions')).total,601);
  assert.deepEqual(saved(s),before);
});

visit('a platform and an unrelated account cannot show a false match',async (p,s,ids)=>{
  await p.goto(s.origin+'/library?account_id='+ids.xbox+'&platform=steam');
  await p.getByText('Nothing matches',{exact:true}).waitFor();
  assert.match(await p.locator('#lib-items').innerText(),/Family Xbox on Steam/);
  assert.match(await p.locator('#lib-count').innerText(),/0 games/);
  await p.locator('[data-rm="platform:steam"]').click();
  await p.locator('#lib-count').filter({hasText:'6h 30m for Family Xbox'}).waitFor();
  await p.reload();
  await p.locator('#lib-count').filter({hasText:'6h 30m for Family Xbox'}).waitFor();
  assert.equal(await p.locator('#lib-items a').count(),4);
});

visit('a played-only preference cannot quietly hide most of my games',async (p,s)=>{
  await s.ok('/settings',{method:'PUT',body:{library_hide_unplayed:true}});
  await p.goto(s.origin+'/library');
  await p.locator('#lib-count').filter({hasText:'4 played'}).waitFor();
  const reveal=p.getByRole('button',{name:'Show all 605 visible games'});
  await reveal.click();
  await p.locator('#lib-count').filter({hasText:'605 visible'}).waitFor();
  assert.match(await p.locator('#lib-hours').innerText(),/1 hidden/);
  await p.reload();
  await p.locator('#lib-count').filter({hasText:'605 visible'}).waitFor();
  assert.equal((await s.ok('/settings')).library_hide_unplayed,true);
  await p.goto(s.origin+'/');
  await p.locator('.library-overview').getByText('Browse library',{exact:true}).click();
  await p.locator('#lib-count').filter({hasText:'605 visible'}).waitFor();
  await p.locator('#lib-hours').click();
  assert.match(await sheet(p).innerText(),/1 hidden game accounts for 2h/);
});

visit('an all-hidden library still gives me a way in from Today',async (p,s)=>{
  s.db.exec('UPDATE games SET hidden=1');
  await s.ok('/settings',{method:'PUT',body:{library_hide_unplayed:true}});
  await p.goto(s.origin+'/library?played=');
  await p.getByRole('heading',{name:'All your games are hidden'}).waitFor();
  assert.doesNotMatch(await p.locator('#view').innerText(),/Uncharted|Hades|Halo/);
  await p.getByRole('button',{name:'View hidden games'}).click();
  await p.locator('#lib-count').filter({hasText:'606 games'}).waitFor();
  assert.equal((await s.ok('/stats/lifetime')).hidden_games,606);
});

visit('an ignored copy with hours is different from a game with no recorded play',async(p,s)=>{
  const game=(await s.ok('/games?q=halo')).items[0];
  const copy=(await s.ok('/games/'+game.id)).entries[0];
  await s.ok('/entries/'+copy.id,{method:'PATCH',body:{excluded:true}});
  const before=saved(s);
  const all=await s.ok('/games?q=Halo');
  assert.equal(all.items[0].excluded_minutes,300);
  await p.goto(s.origin+'/library?platform=xbox');
  const row=p.locator('#lib-items a').filter({hasText:'Halo'});
  assert.match(await row.innerText(),/Excluded from totals/);
  await row.click();
  const line=await p.locator('.hero-line').innerText();
  assert.match(line,/5h excluded/);
  assert.doesNotMatch(line,/no play recorded/i);
  await p.locator('#g-copy-totals').click();
  assert.match(await sheet(p).innerText(),/Excluded from the total[\s\S]*Family Xbox[\s\S]*5h/);
  assert.deepEqual(saved(s),before);
});

visit('I can see and clear several filters on a narrow phone',async(p,s)=>{
  await p.goto(s.origin+'/library?platform=steam,xbox&status=backlog,playing&multi=true&favorite=true');
  const filters=p.locator('#lib-pills');
  await filters.locator('.pill-clear').waitFor();
  assert.equal(await filters.locator('.pill').count(),6);
  assert.match(await filters.innerText(),/Multiple copies/);
  const clear=filters.getByRole('button',{name:'Clear all'});
  const rect=await clear.boundingBox();
  assert.ok(rect.x>=0 && rect.x+rect.width<=p.viewportSize().width);
  await clear.click();
  await p.locator('#lib-count').filter({hasText:'605 visible'}).waitFor();
  assert.equal(await filters.locator('.pill').count(),0);
});
