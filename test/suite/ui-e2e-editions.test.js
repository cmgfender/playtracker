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

function scenario(name,run) {
  for(const runtime of ['server','ios']) test(runtime+' • editions • '+name,{skip:skipReason || false},async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const ids=await editions(s);
    const h=await openPage(browser,s.origin,{viewport:{width:runtime==='server'?320:375,height:812},reducedMotion:'reduce'});
    t.after(()=>h.close());
    const p=h.page;
    p.setDefaultTimeout(5400);
    if(runtime==='ios') await p.addInitScript(()=>{
      window.vestigoApp=Object.freeze({mode:'device',version:'1.0',nav(){},haptic(){},openSettings(){}});
    });
    const go=async path=>{await p.goto(s.origin+path);await waitView(p);await h.settle();};
    const button=name=>p.getByRole('button',{name,exact:true});
    const add=async()=>{
      await go('/library');
      if(runtime==='ios') await p.locator('#lib-add').click();
      else {
        await p.locator('#fab-add').click();
        await p.locator('.modal .add-alt [data-alt="1"]').click();
      }
      await p.locator('#ag-title').waitFor();
    };
    const fits=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      [...document.querySelectorAll('.modal .mb')].every(el=>el.scrollWidth<=el.clientWidth+1)));
    await run({p,s,ids,go,button,add,fits});
    await h.settle();
    assert.deepEqual(h.rec.pageErrors,[]);
    assert.deepEqual(h.rec.httpErrors,[]);
    assert.deepEqual(invariantViolations(s.db),[]);
    assert.equal(guard.external.length,0);
    await fits();
  });
}
const allRows=s=>['games','entries','sessions','game_meta'].map(table=>s.db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all());

scenario('find the original ahead of nine sequels, then sort deliberately',async({p,go,add})=>{
  await go('/library');
  await p.locator('#lib-q').fill('echo point');
  const name=p.locator('#lib-items a .t').first();
  await p.locator('#lib-count').filter({hasText:'10 games'}).waitFor();
  assert.equal(await name.innerText(),'Echo Point');
  // (the box, less its border: from Chromium 159 on, an input's clientWidth leaves out its padding too)
  assert.ok(await p.locator('#lib-q').evaluate(el=>el.offsetWidth-2>=140),'Keep room for the typed title');
  assert.equal(await p.locator('#lib-sort').inputValue(),'match');
  await p.locator('#lib-sort').selectOption('playtime');
  await name.filter({hasText:'Echo Point 10'}).waitFor();
  await p.reload();
  await name.filter({hasText:'Echo Point 10'}).waitFor();
  await p.locator('#lib-q').fill('');
  await p.locator('#lib-count').filter({hasText:'12 games'}).waitFor();
  assert.equal(await p.locator('#lib-sort').inputValue(),'playtime');
  await add();
  await p.locator('#ag-title').fill('Echo Point');
  const first=p.locator('#ag-sugg [data-mine]').first();
  assert.equal(await first.locator('.ttl').innerText(),'Echo Point');
  assert.match(await first.innerText(),/GameCube.*7h 31m.*Beaten/s);
});

scenario('Add immediately cannot clear Beaten, create a copy or add undo history',async({p,s,ids,add})=>{
  await add();
  const rows=allRows(s);
  const history=await s.ok('/changes');
  await p.locator('#ag-title').fill('echo point');
  await p.locator('#ag-save').click();
  await p.waitForURL('**/game/'+ids.original);
  assert.equal(await p.locator('#g-status-sel').inputValue(),'beaten');
  assert.deepEqual(allRows(s),rows);
  assert.deepEqual(await s.ok('/changes'),history);
});

scenario('return to a draft and save a different copy with explicit consent',async({p,s,ids,add,button,fits})=>{
  await add();
  const before=allRows(s);
  await p.locator('#ag-title').fill('Echo Point');
  await p.locator('#ag-st').selectOption('playing');
  await p.locator('#ag-hours').fill('2');
  await p.locator('#ag-mode [data-mode=none]').click();
  await p.locator('#ag-save').click();
  const separate=button('Add as a separate game');
  await separate.waitFor();
  assert.equal(await p.locator('.ag-matches button').evaluate(el=>getComputedStyle(el).contentVisibility),'visible');
  assert.match(await p.locator('.ag-matches').innerText(),/GameCube.*7h 31m.*Beaten/s);
  await fits();
  assert.deepEqual(allRows(s),before);
  await p.keyboard.press('Escape');
  await separate.waitFor({state:'detached'});
  assert.equal(await p.locator('#ag-hours').inputValue(),'2');
  await p.locator('#ag-save').click();
  await button('Return to my draft').click();
  assert.equal(await p.locator('#ag-hours').inputValue(),'2');
  assert.equal(await p.locator('#ag-st').inputValue(),'playing');
  await p.locator('#ag-save').click();
  await separate.click();
  await p.waitForURL('**/game/*');
  const games=await s.ok('/games?q=Echo%20Point&sort=match');
  const dup=games.items.filter(x=>x.title==='Echo Point');
  assert.equal(dup.length,2);
  assert.equal(dup.find(x=>x.id===ids.original).status,'beaten');
  assert.equal(dup.find(x=>x.id===ids.original).minutes,451);
  const copy=dup.find(x=>x.id!==ids.original);
  assert.equal(copy.minutes,120);
  assert.equal(copy.status,'playing');
  assert.equal(copy.merge_locked,true);
});

scenario('same name and system, open the later release without writing',async({p,s,ids,add})=>{
  await add();
  const before=allRows(s);
  await p.locator('#ag-title').fill('Island Redux');
  await p.locator('#ag-on').fill('PC');
  await p.locator('#ag-save').click();
  const choices=p.locator('.ag-matches button');
  await choices.first().waitFor();
  assert.equal(await choices.count(),2);
  await choices.filter({hasText:'2018'}).click();
  await p.waitForURL('**/game/'+ids.newer);
  assert.deepEqual(allRows(s),before);
});

scenario('Librarian can correct only the later release and undo it',async({p,s,ids,go,button})=>{
  await go('/librarian');
  // A correction changes the library-wide rankings even for untouched games.
  // Compare the actual stored game, copies, sessions and metadata.
  const older=()=>allRows(s).map((rows,i)=>rows.filter(row=>(i===0?row.id:row.game_id)===ids.older));
  const old=older();
  await p.locator('#lr-find').fill('Island Redux');
  const hits=p.locator('.lr-hit');
  await hits.filter({hasText:'1998'}).waitFor();
  await hits.filter({hasText:'2018'}).click();
  await p.locator('.lr-tools').waitFor();
  assert.match(await p.locator('.lr-tools').innerText(),/2018/);
  await button('Correct hours').click();
  assert.match(await p.locator('.modal').innerText(),/2018/);
  await p.locator('#lr-hours').fill('15');
  await p.locator('#lr-min').fill('0');
  await p.locator('#fx-go:enabled').click();
  await button('Undo').waitFor();
  assert.equal((await s.ok('/games/'+ids.newer)).minutes,900);
  assert.deepEqual(older(),old);
  await button('Undo').click();
  await waitUntil(async()=>(await s.ok('/games/'+ids.newer)).minutes===754);
  assert.deepEqual(older(),old);
});

scenario('a mistyped merge target offers only close names, says so, and retires the previous selection',async({p,s,ids,go,button})=>{
  await go('/librarian/review?game='+ids.original);
  const before=allRows(s);
  await button('Combine two games').click();
  const input=p.locator('[data-gp="merge"]');
  await input.fill('island redux');
  const options=p.locator('[data-gp-list="merge"] [data-pick]');
  await options.filter({hasText:'2018'}).click();
  await p.locator('#fx-go:enabled').waitFor();
  await input.fill('Isalnd Rdeux');
  await p.getByText('No exact match. Close names:').waitFor();
  for(const name of await options.allInnerTexts()) assert.match(name,/Island Redux/);
  assert.equal(await p.locator('#fx-go').isDisabled(),true,'A close name is never chosen for you');
  await input.fill('Qwzx Vbnm');
  await p.getByText(/No other game matches/).waitFor();
  assert.equal(await options.count(),0);
  assert.equal(await p.locator('#fx-go').isDisabled(),true);
  assert.deepEqual(allRows(s),before);
});

scenario('Find, manual review and Add play all distinguish the saved releases',async({p,go,button})=>{
  await go('/librarian/review');
  if(!await p.locator('#lr-search').isVisible()) await p.locator('.lr-aside summary').first().click();
  await p.locator('#lr-search').fill('island redux');
  const expectYears=async target=>{
    await target.filter({hasText:'2018'}).waitFor();
    assert.equal(await target.filter({hasText:'1998'}).count(),1);
  };
  await expectYears(p.locator('#lr-results button'));
  await go('/');
  await button('Find a game').click();
  await p.locator('#pal-q').fill('Island Redux');
  await expectYears(p.locator('#pal-list [role=option]'));
  await p.keyboard.press('Escape');
  await p.keyboard.press('n');
  await p.locator('#add-gp').fill('Island Redux');
  await expectYears(p.locator('#gp-list [data-pick]'));
  assert.equal(await p.locator('#gp-o-new').count(),0);
});

scenario('a failed search clears the selected merge target and retry never auto-selects',async({p,s,ids,go,button})=>{
  await go('/librarian/review?game='+ids.original);
  const before=allRows(s);
  await button('Combine two games').click();
  const input=p.locator('[data-gp="merge"]');
  const options=p.locator('[data-gp-list="merge"] [data-pick]');
  await input.fill('echo point 10');
  await options.first().click();
  await p.locator('#fx-go:enabled').waitFor();
  const query='**/api/v1/games?q=Island&*';
  await p.route(query,route=>route.abort());
  await input.fill('Island');
  await button('Try again').waitFor();
  assert.equal(await options.count(),0);
  assert.equal(await p.locator('#fx-go').isDisabled(),true);
  await p.unroute(query);
  await button('Try again').click();
  await options.filter({hasText:'2018'}).waitFor();
  assert.equal(await options.count(),2);
  assert.equal(await options.filter({hasText:'1998'}).count(),1);
  assert.equal(await p.locator('#fx-go').isDisabled(),true);
  assert.deepEqual(allRows(s),before);
});

scenario('local matches load while the catalogue is slow, then an explicitly different release saves separately',async({p,s,ids,add})=>{
  await p.route('**/api/v1/igdb/status',r=>r.fulfill({json:{configured:true,enabled:true}}));
  let resume;
  const pending=new Promise(resolve=>{resume=resolve;});
  const day=Date.UTC(2024,4,1);
  const hit={id:412,name:'Island Redux',year:2024,release_date:day,main:true,platforms:['PC']};
  s.app.igdb.lookup=async()=>{await pending;return [hit];};
  s.app.igdb.details=async()=>new Map([[412,{id:412,name:hit.name,first_release_date:day/1000}]]);
  await add();
  try {
    await p.locator('#ag-title').fill(hit.name);
    await p.locator('#ag-sugg a').filter({hasText:'2018'}).waitFor();
    assert.equal(await p.locator('#ag-sugg a').count(),2);
    assert.equal(await p.locator('#ag-sugg [data-ig]').count(),0);
  } finally {resume();}
  await p.locator('#ag-sugg [data-ig]').filter({hasText:'2024'}).click();
  await p.locator('#ag-save').click();
  await p.waitForURL('**/game/*');
  const third=await s.ok('/games/'+p.url().split('/').pop());
  assert.equal(third.meta.igdb_id,412);
  assert.deepEqual(third.edition.years,[2024]);
  assert.equal(third.merge_locked,true);
  assert.equal((await s.ok('/games/'+ids.older)).meta.igdb_id,410);
  assert.equal((await s.ok('/games/'+ids.newer)).meta.igdb_id,411);
});

scenario('an original play never borrows the remaster’s year or completion estimate',async({p,s,ids,go})=>{
  const stamp=Date.UTC(2018,8,4);
  s.app.igdb.store(ids.newer,{id:411,name:'Island Redux Remastered',first_release_date:stamp/1000,
    ttb:{normally:4*3600}},'manual',{locked:true});
  await go('/game/'+ids.newer);
  await p.locator('#g-about').waitFor();
  assert.match(await p.locator('#g-about').innerText(),/Time to beat/i);
  assert.match(await p.locator('#g-kpis').innerText(),/against typical/i);
  const mark=s.db.prepare("UPDATE entries SET meta=json_set(meta,'$.release',json(?)) WHERE game_id=?");
  for (const release of [{title:'Island Redux',year:1998},'original']) {
    mark.run(JSON.stringify(release),ids.newer);
    await go('/game/'+ids.newer);
    const about=p.locator('#g-about');
    await about.waitFor();
    const tiles=await p.locator('#g-kpis').allInnerTexts();
    assert.doesNotMatch(tiles.join(' '),/2018|against typical/i);
    assert.equal(await p.locator('#g-forecast').count(),0);
    assert.match(await about.innerText(),/IGDB release/i);
    assert.match(await about.innerText(),/2018/);
    assert.doesNotMatch(await about.innerText(),/You have played|Time to beat/i);
    if (release.year) assert.match(await p.locator('.hero-rel').innerText(),/1998/);
  }
});

scenario('two releases inside one game show which copy will change',async({s,ids,p,go,button})=>{
  const mark=s.db.prepare("UPDATE entries SET meta=json_set(meta,'$.release',json(?)) WHERE game_id=?");
  for (const [id,year] of [[ids.older,1998],[ids.newer,2018]]) mark.run(JSON.stringify({title:'Island Redux',year}),id);
  await s.ok('/games/'+ids.older+'/merge',{method:'POST',body:{source_ids:[ids.newer]}});
  await go('/librarian/review?game='+ids.older);
  const panels=p.locator('.lr-tools section').filter({has:button('Correct hours')});
  await panels.first().waitFor();
  const headings=await panels.locator('h3').allInnerTexts();
  assert.equal(headings.length,2);
  assert.equal(headings.filter(x=>x.includes('1998')).length,1,JSON.stringify(headings));
  assert.equal(headings.filter(x=>x.includes('2018')).length,1,JSON.stringify(headings));
  await panels.filter({hasText:'2018'}).getByRole('button',{name:'Correct hours'}).click();
  await p.locator('#lr-hours').waitFor();
  assert.doesNotMatch(await p.locator('.modal').innerText(),/1998/);
  assert.match(await p.locator('.modal').innerText(),/2018/);
  await p.locator('#lr-hours').fill('13');
  await p.locator('#fx-go:enabled').click();
  await button('Undo').waitFor();
  const read=async()=>Object.fromEntries((await s.ok('/games/'+ids.older)).entries.map(e=>[e.meta.release.year,e.playtime_min]));
  assert.deepEqual(await read(),{1998:754,2018:814});
  await button('Undo').click();
  await waitUntil(async()=>(await read())[2018]===754);
  assert.deepEqual(await read(),{1998:754,2018:754});
});

scenario('identical copies without a release year keep their number after a correction changes their order',async({s,ids,p,go,button})=>{
  await s.ok('/games/'+ids.older+'/merge',{method:'POST',body:{source_ids:[ids.newer]}});
  const open=async()=>{
    await go('/librarian/review?game='+ids.older);
    await p.locator('.lr-tools section h3').filter({hasText:'Copy 2'}).waitFor();
  };
  await open();
  const section=i=>p.locator('.lr-tools section').filter({hasText:'Copy '+i});
  await section(2).getByRole('button',{name:'Correct hours'}).click();
  await p.locator('#lr-hours').waitFor();
  assert.match(await p.locator('.modal').innerText(),/Copy 2/);
  await p.locator('#lr-hours').fill('13');
  await p.locator('#fx-go:enabled').click();
  await button('Undo').waitFor();
  await open();
  assert.match(await section(2).locator('h3').innerText(),/13h 34m/);
  assert.match(await section(1).locator('h3').innerText(),/12h 34m/);
});
