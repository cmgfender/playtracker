// Start from a task on Librarian home. Every journey gets its own library,
// tab and storage. Use visible controls to save. Check the result independently.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, PHONE, skipReason, invariantViolations } from './helpers/ui-e2e-harness.js';

let browser, guard;
before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); guard?.restore(); });
const post = body => ({method:'POST',body});
const melee = 'Super Smash Bros. Melee', bond = 'GoldenEye 007';
const xbox = s => s.ok('/games',post({title:bond,played_on:'Xbox',merge:false}));
const old = async s => {
  await s.ok('/playthroughs/bulk',post({rows:[{title:'Legacy win',platform:'GameCube',year:2001,minutes:600}]}));
  for (const table of ['games','entries']) s.db.prepare('UPDATE '+table+' SET title=?').run(melee);
};
const small = {width:320,height:640};
function journey(name,seed,run) {
  for (const runtime of ['server','ios']) test('Librarian UX • '+runtime+' • '+name,{skip:skipReason||false},async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    if (seed) await seed(s);
    const h=await openPage(browser,s.origin,{viewport:runtime==='ios'?PHONE:{width:1260,height:878},colorScheme:runtime==='ios'?'dark':'light',reducedMotion:'reduce'});
    t.after(()=>h.close());
    const {page:p,rec}=h;
    p.setDefaultTimeout(9000);
    await p.goto(s.origin+'/librarian');
    await waitView(p);
    const button=name=>p.getByRole('button',{name,exact:typeof name==='string'});
    const link=name=>p.getByRole('link',{name,exact:typeof name==='string'});
    const find=p.getByRole('searchbox',{name:'Find a game to fix or remember'});
    const card=name=>p.getByRole('article',{name,exact:true});
    const count=()=>s.db.prepare('SELECT count(*) n FROM games').get().n;
    const fits=async()=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    await find.waitFor();
    await run({p,s,button,link,find,card,count,fits});
    assert.deepEqual(invariantViolations(s.db),[]);
    assert.deepEqual(rec.pageErrors,[]);
    assert.deepEqual(rec.dialogs,[]);
    assert.deepEqual(rec.external,[]);
  });
}

journey('I only know part of the name, no year or hours',null,async({p,s,find,link,button,count})=>{
  await find.fill('smash brothers');
  await link(/Melee.*GameCube.*Remember/).click();
  await button('Beat it').click();
  await p.getByText('You beat it.',{exact:true}).waitFor();
  await button('Review 1 game').click();
  await p.getByText('No dates or hours added.',{exact:true}).waitFor();
  assert.equal(count(),0);
  await button('Save 1 game').click();
  await find.waitFor();
  assert.equal(count(),1);
  const g=s.db.prepare('SELECT status,beaten_on FROM games').get();
  assert.equal(g.status,'beaten');
  assert.equal(g.beaten_on,null);
  await find.fill('melee');
  await link(/Melee.*Hours unknown.*Edit game/).click();
  await button('View game').click();
  await p.getByRole('heading',{level:1,name:melee}).waitFor();
  assert.match(await p.locator('.hero-life').innerText(),/Hours unknown/);
  assert.doesNotMatch(await p.locator('.hero-line').innerText(),/not played yet|last opened/i);
  assert.equal(s.db.prepare('SELECT count(*) n FROM play_days').get().n,0);
});

journey('I played on N64 too, on the page I have for Xbox',xbox,async({p,find,link,button,card,fits,count})=>{
  await p.setViewportSize(small);
  await find.fill('Golden Eye');
  await link(/Xbox.*Edit game/).waitFor();
  const add=link(/Nintendo 64.*Add your play/);
  await add.waitFor();
  await fits();
  await add.click();
  await card(bond).waitFor();
  assert.match(await card(bond).innerText(),/You have GoldenEye 007 on Xbox\. This adds your Nintendo 64 play to the same page/);
  await button('Played').click();
  await card(bond).locator('.mem-details summary').click();
  await card(bond).locator('[data-when]').selectOption({label:'When it came out'});
  await p.getByLabel('How many hours?').fill('1.5');
  await button('Review 1 game').click();
  await p.locator('.mem-review').getByText(/spread from Aug 1997 to Dec 1997/).waitFor();
  await button('Save 1 game').click();
  await find.fill('goldeneye');
  await link(/Nintendo 64.*1h 30m.*Edit game/).waitFor();
  assert.equal(count(),1);
  assert.equal(await add.count(),0);
  await fits();
});

journey('I need to change my Xbox hours, not add a game',xbox,async({p,find,link,button,count})=>{
  await find.fill('goldeneye');
  await link(/Xbox.*Edit game/).click();
  await button('Correct hours').click();
  await p.locator('#lr-hours').fill('2');
  await p.locator('#lr-min').fill('30');
  await p.locator('#fx-go:enabled').waitFor();
  await p.locator('.modal').getByRole('button',{name:'Cancel'}).click();
  await p.locator('.modal').waitFor({state:'detached'});
  assert.equal(count(),1);
  assert.equal(await find.inputValue(),'goldeneye');
  await link(/Xbox.*0m.*Edit game/).waitFor();
});

journey('I searched on the wrong console and filtered the wrong year',null,async({p,link,card,button})=>{
  await link('Remember old games').click();
  await p.getByRole('combobox',{name:'Release year',exact:true}).selectOption('1996');
  const q=p.getByPlaceholder('Search by title');
  await q.fill('Melee');
  await button(/GameCube.*Melee/).click();
  await card(melee).waitFor();
  assert.equal(await q.inputValue(),'Melee');
  const years=p.getByRole('combobox',{name:'Release year',exact:true});
  assert.equal(await years.inputValue(),'');
  await years.selectOption('2002');
  await button(/All years on GameCube/).click();
  await card(melee).waitFor();
  assert.equal(await q.inputValue(),'Melee');
});

journey('I switched systems before noticing bad hours, then left and came back',null,async({p,link,card,button,count})=>{
  await link('Remember old games').click();
  const game=card(bond), input=game.getByLabel('How many hours?');
  await game.getByRole('button',{name:'Played',exact:true}).click();
  await game.locator('.mem-details summary').click();
  await input.fill('-5');
  await button('GameCube').click();
  await card(melee).getByRole('button',{name:'Beat it'}).click();
  await button('Review 2 games').click();
  await p.getByText(/Check your hours for GoldenEye/).waitFor();
  assert.equal(await input.evaluate(el=>el===document.activeElement && el.getAttribute('aria-invalid')==='true'),true);
  await input.fill('2.25');
  await p.locator('.lr-nav a[href="/librarian"]').click();
  await link(/Continue with 2 unsaved games/).click();
  await p.getByText('Your selections',{exact:true}).waitFor();
  assert.equal(await input.inputValue(),'2.25');
  await button('Review 2 games').click();
  await p.getByText(/2h 15m added/).waitFor();
  assert.equal(count(),0);
});

journey('My library changed between preview and save',null,async({p,s,link,button,card,count})=>{
  await link('Remember old games').click();
  for (const title of ['Super Mario 64',bond]) await card(title).getByRole('button',{name:'Played',exact:true}).click();
  await button('Review 2 games').click();
  await button('Save 2 games').waitFor();
  await s.ok('/playthroughs/bulk',post({remember:true,rows:[{title:bond,platform:'n64',year:1997,minutes:60}]}));
  await button('Save 2 games').click();
  await p.getByText(/GoldenEye 007 is already in your library/).waitFor();
  assert.equal(count(),1);
  const remove=card(bond).getByRole('button',{name:'Remove'});
  assert.ok(await remove.evaluate(el=>el===document.activeElement));
  await remove.click();
  await button('Review 1 game').click();
  await button('Save 1 game').click();
  await p.locator('#lr-find').waitFor();
  assert.equal(count(),2);
  assert.equal(s.db.prepare('SELECT sum(playtime_min) m FROM entries').get().m,60);
});

journey('My old Melee hours start in January, let me compare and undo',old,async({p,s,link,button,fits})=>{
  const first=()=>s.db.prepare('SELECT min(day) d FROM play_days').get().d;
  const original=first();
  assert.ok(original<'2001-12-03');
  await link(/Review 1 release-year estimate/).click();
  await button('Review dates').click();
  const diff=p.locator('.launch-diff');
  await diff.waitFor();
  assert.match(await diff.innerText(),/Jan 1, 2001/);
  assert.match(await diff.innerText(),/Dec 3, 2001/);
  await p.getByText(/Total unchanged/).first().waitFor();
  await fits();
  await p.locator('.modal').getByRole('button',{name:'Cancel'}).click();
  assert.equal(first(),original);
  await button('Review dates').click();
  await p.locator('#fx-go:enabled').click();
  await p.locator('.toast button',{hasText:'Undo'}).click({trial:true});
  assert.ok(first()>='2001-12-03');
  assert.equal(s.db.prepare('SELECT sum(minutes) m FROM play_days').get().m,600);
  await p.locator('.toast button',{hasText:'Undo'}).click();
  await p.locator('.toast',{hasText:'Undone'}).waitFor();
  assert.equal(first(),original);
});

journey('No result, try hand entry and catch an incomplete second line',null,async({p,find,link,button,count})=>{
  await find.fill('My lost cartridge');
  await p.getByText(/No match in your library/).waitFor();
  await link('Add a game by hand').click();
  const rows=p.locator('.ptb-row');
  await rows.first().waitFor();
  assert.equal(await rows.first().getByLabel('Game',{exact:true}).inputValue(),'My lost cartridge');
  await rows.nth(1).getByLabel(/Hours/).fill('4');
  await button('See what changes').click();
  assert.equal(await rows.nth(1).getByLabel('Game',{exact:true}).evaluate(el=>!el.validity.valid && el===document.activeElement),true);
  assert.equal(count(),0);
  await rows.nth(1).getByLabel('Game',{exact:true}).fill('Another cartridge');
  await button('See what changes').click();
  await button('Add 2 plays').waitFor();
  await rows.first().getByLabel('Game',{exact:true}).fill('Changed my mind');
  assert.ok(await button('Add 2 plays').isDisabled());
  assert.equal(count(),0);
});

journey('Narrow a large queue to nothing and start again safely',s=>s.ok('/playthroughs/bulk',post({rows:Array.from({length:54},(_,i)=>({title:'Tape '+i,platform:i%2?'ps2':'ps3',year:2008,minutes:75}))})),async({p,link,button})=>{
  await link('Fill in dates and statuses').click();
  await p.locator('button[data-quick="start-dates"]').click();
  await button('Select page').click();
  const grid=p.locator('.check-desk');
  await grid.getByRole('searchbox').fill('unlikely spelling');
  await button('Show all games').click();
  await grid.getByRole('checkbox',{name:/Select Tape /}).first().waitFor();
  assert.equal(await grid.locator('input:checked').count(),0);
  assert.equal(await grid.locator('#tidy-go').isVisible(),false);
  assert.equal(await grid.locator('.check-row').count(),12);
});

journey('Rapid typing, keyboard navigation, zoom and clearing the search',xbox,async({p,find,link,fits})=>{
  await p.setViewportSize(small);
  await p.evaluate(()=>document.documentElement.style.fontSize='200%');
  await find.fill('GoldenEye');
  const edit=link(/Xbox.*Edit game/);
  await edit.waitFor();
  await fits();
  await find.fill('melee');
  assert.equal(await edit.count(),0);
  await link(/Melee.*GameCube/).waitFor();
  await find.press('ArrowDown');
  assert.ok(await link(/Melee.*GameCube/).evaluate(el=>el===document.activeElement));
  await find.press('Escape');
  assert.equal(await find.inputValue(),'');
  assert.equal(await link(/Melee.*GameCube/).count(),0);
  await fits();
});

const tenHours = s=>s.ok('/playthroughs/bulk',post({remember:true,rows:[{title:melee,platform:'gamecube',year:2001,minutes:600,status:'beaten'}]}));

journey('Use my year, see the game chart and keep the same ten hours',tenHours,async({p,s,find,link,button})=>{
  await find.fill('melee');
  await link(/Melee.*Edit game/).click();
  await button('View game').click();
  await p.getByRole('heading',{level:1,name:melee}).waitFor();
  assert.match(await p.locator('.hero-line').innerText(),/Played in 2001/);
  assert.match(await p.locator('#g-plays').innerText(),/You entered the hours/);
  await p.getByRole('img',{name:/Melee, playtime over time: 10h from December 2001 to December 2001/}).waitFor();
  await p.locator('#g-dates [data-sd="started"]').click();
  await p.locator('[data-col="started_on"] [data-clue]').click();
  const year=p.getByRole('spinbutton',{name:'Started',exact:true});
  assert.equal(await year.inputValue(),'2001');
  await year.fill('1997');
  await p.locator('[data-col=started_on] .sd-message').filter({hasText:/Dec 3, 2001/}).waitFor();
  assert.equal(await year.getAttribute('aria-invalid'),'true');
  assert.equal(await button('Save dates').isDisabled(),true);
  await year.fill('2001');
  await button('Save dates').click();
  await p.locator('.modal').waitFor({state:'detached'});
  assert.equal(s.db.prepare('SELECT started_on FROM games').get().started_on,'2001');
  assert.equal(s.db.prepare('SELECT sum(minutes) n FROM play_days').get().n,600);
});

journey('Find dates from a file, keep only a year and leave other dates alone',async s=>{
  await s.ok('/import',post({games:[
    {title:melee,platform:'gamecube',first_played:'2001',last_played:'2001',playtime_minutes:600},
    {title:'Winter break',platform:'steam',first_played:'2014-02',last_played:'2014-03',playtime_minutes:60}
  ]}));
  await s.ok('/playthroughs/bulk',post({rows:[{title:'Summer trip',platform:'ps3',year:2011,minutes:60}]}));
},async({p,s,link,button,fits})=>{
  await link('Fill in dates and statuses').click();
  await p.locator('button[data-quick="start-dates"]').click();
  const desk=p.locator('.check-desk');
  const meleeBox=desk.getByRole('checkbox',{name:'Select '+melee,exact:true});
  await meleeBox.waitFor();
  assert.equal(await meleeBox.isChecked(),false);
  assert.equal(await desk.locator('input:checked').count(),0);
  assert.equal(await desk.locator('#tidy-go').isVisible(),false);
  await button('Select page').click();
  assert.equal(await desk.locator('input:checked').count(),3);
  await button('Filters').click();
  await desk.locator('[data-for="source"]').selectOption({label:'Imported file'});
  assert.equal(await desk.locator('.check-row').count(),2);
  assert.equal(await desk.locator('input:checked').count(),0);
  await desk.getByText(/only the year/).waitFor();
  await desk.getByText(/only the month/).waitFor();
  await fits();
  await meleeBox.check();
  assert.equal(await desk.locator('#tidy-say').textContent(),melee);
  await fits();
  await button('Add 1 start date').click();
  await p.getByRole('heading',{name:'Fill in dates and statuses',exact:true,level:1}).waitFor();
  const saved=s.db.prepare('SELECT title,started_on FROM games WHERE started_on IS NOT NULL').all();
  assert.deepEqual(saved.map(x=>[x.title,x.started_on]),[[melee,'2001']]);
});

const findMelee = async ({p,find,link,button})=>{
  await find.fill('Melee');
  await link(/Melee.*GameCube.*Remember/).click();
  await button('Beat it').click();
  // (kept playing, 100% and where I left off sit under More)
  await p.locator('.mem-details summary').click();
};
const keepLabel='I kept playing after I beat it';
journey('I beat it and kept going, no idea when or for how long',null,async h=>{
  const {p,link,button,count,fits}=h;
  await p.setViewportSize({width:360,height:755});
  await findMelee(h);
  assert.equal(await p.locator('[data-hours]').isVisible(),true);
  await p.getByRole('checkbox',{name:keepLabel}).check();
  await p.getByText('You beat it and kept playing.',{exact:true}).waitFor();
  await fits();
  await button('Review 1 game').click();
  await p.locator('.mem-review').getByText('You beat it and kept playing.',{exact:true}).waitFor();
  assert.equal(count(),0);
  await button('Save 1 game').click();
  await link('View game').click();
  await p.getByRole('heading',{name:melee,level:1}).waitFor();
  assert.match(await p.locator('.hero-line').innerText(),/You beat it and kept playing/);
  assert.equal(await p.locator('.sd-ask,#g-no-sessions').count(),0);
  assert.equal(await p.locator('#g-dates [data-sd=beaten]').count(),1);
  assert.equal(count(),1);
  await fits();
});

journey('My 25 hours and 30 minutes include the ending, even after editing my pick',null,async h=>{
  const {p,button,s,card}=h;
  await findMelee(h);
  await p.getByLabel(keepLabel).check();
  await p.getByLabel('How many hours?').fill('25.5');
  await button('Review 1 game').click();
  await button('Edit '+melee).click();
  assert.equal(await p.getByLabel(keepLabel).isChecked(),true);
  assert.equal(await p.getByLabel('How many hours?').inputValue(),'25.5');
  await button('Review 1 game').click();
  await p.locator('.mem-review').getByText(/25h 30m in all/).waitFor();
  await button('Save 1 game').click();
  await p.getByText('Saved to your library').waitFor();
  assert.equal(s.db.prepare('SELECT sum(playtime_min) n FROM entries').get().n,1530);
  assert.equal(s.db.prepare('SELECT count(*) n FROM play_days').get().n,0);
  assert.equal(s.db.prepare('SELECT beaten_on FROM games').get().beaten_on,null);
});

journey('I got 100 percent, then remembered I only borrowed it and stopped',null,async h=>{
  const {p,button,find,s}=h;
  await findMelee(h);
  await p.getByLabel(keepLabel).check();
  await p.getByLabel('I got 100%').check();
  await button('Review 1 game').click();
  await p.locator('.mem-review').getByText('You got 100% and kept playing.').waitFor();
  await button('Edit '+melee).click();
  await button('Played').click();
  await p.locator('[data-progress]').selectOption({label:'Stopped playing'});
  await button('Review 1 game').click();
  await p.locator('.mem-review').getByText('You stopped playing.').waitFor();
  await button('Save 1 game').click();
  await find.waitFor();
  const r=s.db.prepare('SELECT status,beaten_on,completed_on,meta FROM games JOIN entries ON games.id=game_id').get();
  assert.deepEqual([r.status,r.beaten_on,r.completed_on,!!JSON.parse(r.meta).kept_playing],['dropped',null,null,false]);
});

journey('I beat a game that is not on the list and kept playing',null,async({p,find,link,button,s})=>{
  await find.fill('The Sunday Cartridge');
  await link('Add a game by hand').click();
  const row=p.locator('.ptb-row').first();
  await row.getByLabel('Played on').fill('PS2');
  await row.getByLabel('Status').selectOption({label:'Beat it and kept playing'});
  await button('See what changes').click();
  await p.getByText(/Hours unknown. No finish date added/).waitFor();
  await button('Add it').click();
  await p.getByRole('button',{name:'Undo',exact:true}).waitFor();
  const r=s.db.prepare('SELECT status,beaten_on,playtime_min,meta FROM games JOIN entries ON games.id=game_id').get();
  assert.deepEqual([r.status,r.beaten_on,r.playtime_min,JSON.parse(r.meta).kept_playing],['beaten',null,0,true]);
});

for (const via of ['home','review']) journey('I remember a detail later and can change my mind without adding a second copy via '+via,
  s=>s.ok('/playthroughs/bulk',post({remember:true,rows:[{title:melee,platform:'gamecube',status:'beaten',minutes:90}]})),
  async({p,s,find,link,button,count})=>{
    await find.fill('melee');
    const edit=link(/Melee.*Edit game/);
    if(via==='home') await edit.click(); // in-place on the home page
    else await p.goto(await edit.evaluate(a=>a.href)); // open the shareable review link
    await button(keepLabel).click();
    const home=via==='home';
    const endpoint=home?'**/api/v1/librarian/overview':'**/api/v1/librarian';
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    const refresh=p.waitForRequest(endpoint);
    await p.route(endpoint,async route=>{await held;await route.continue();},{times:1});
    const undo=button('Undo');
    let left;
    try {
      await button('Save this detail').click();
      await refresh;
      await undo.waitFor();
      await p.locator('#view[aria-busy=true]').waitFor();
      left=(await undo.boundingBox()).x;
    } finally { release(); }
    await p.locator(home?'#view #lr-find':'#view .lr-grid').waitFor();
    if(home) assert.equal(await find.inputValue(),'melee');
    assert.ok(Math.abs((await undo.boundingBox()).x-left)<2,'Undo moved while Librarian refreshed');
    const kept=()=>!!JSON.parse(s.db.prepare('SELECT meta FROM entries').get().meta).kept_playing;
    assert.equal(kept(),true);
    await undo.click();
    await button('Redo').waitFor();
    assert.equal(await p.locator('.toast-act',{hasText:'Undo'}).count(),0);
    assert.equal(kept(),false);
    await button('Redo').click();
    await p.locator('.toast:not(.out) .toast-act',{hasText:'Undo'}).waitFor();
    assert.equal(kept(),true);
    assert.equal(count(),1);
    assert.equal(s.db.prepare('SELECT sum(playtime_min) n FROM entries').get().n,90);
  });

journey('I remembered my time later and want to update the same game', null, async h => {
  const {p,s,link,button,fits} = h;
  await p.setViewportSize(small);
  await findMelee(h);
  await p.getByLabel(keepLabel).check();
  await button('Review 1 game').click();
  await button('Save 1 game').click();
  await link('View game').click();
  await button('Add hours').click();
  await p.getByRole('heading',{name:'How long did you play?'}).waitFor();
  assert.equal(await p.locator('.toast:not(.bad):visible').count(),0);
  await p.locator('#lr-hours').fill('25');
  await p.locator('#lr-min').fill('30');
  await p.locator('#fx-go:enabled').waitFor();
  assert.match(await p.locator('.fx-preview').innerText(),/25h 30m/);
  await fits();
  await p.locator('#fx-go').click();
  await p.locator('.hero-life',{hasText:'25h 30m'}).waitFor();
  assert.doesNotMatch(await p.locator('#g-fix').innerText(),/26h/);
  assert.equal(await button('Add hours').count(),0);
  await button(/Played on GameCube: edit hours/i).click();
  assert.equal(await p.locator('#lr-min').inputValue(),'30');
  await p.locator('#lr-hours').fill('20');
  await p.locator('#lr-min').fill('0');
  await p.locator('#fx-go:enabled').click();
  await p.locator('.hero-life',{hasText:'20h'}).waitFor();
  await p.locator('.toast:not(.out) .toast-act',{hasText:'Undo'}).last().click();
  await p.locator('.hero-life',{hasText:'25h 30m'}).waitFor();
  assert.equal(s.db.prepare('SELECT count(*) n FROM play_days').get().n,0);
  const rows=s.db.prepare('SELECT playtime_min,meta FROM entries').all();
  assert.equal(rows.length,1);
  assert.equal(rows[0].playtime_min,1530);
  assert.equal(JSON.parse(rows[0].meta).kept_playing,true);
  await fits();
});

journey('I remember only the release year later, and I can take it back',null,async h=>{
  const {p,link,button,s,fits}=h;
  await findMelee(h);
  await p.getByLabel(keepLabel).check();
  await button('Review 1 game').click();
  await button('Save 1 game').click();
  await link('View game').click();
  await button('Add year').click();
  const year=p.locator('#memory-year');
  assert.equal(await year.inputValue(),'');
  assert.equal(await year.locator('option[value="2000"]').count(),0);
  await year.selectOption('2001');
  await p.getByText('Played in 2001. Hours stay unknown.').waitFor();
  assert.doesNotMatch(await p.locator('.fx-preview').innerText(),/Nothing moves|dates stay|0m/);
  await fits();
  await button('Save play year').click();
  await button('Change year').waitFor();
  assert.equal(s.db.prepare('SELECT beaten_on FROM games').get().beaten_on,null);
  await button('Add hours').click();
  await p.locator('#lr-min').fill('30');
  await p.locator('#fx-go:enabled').click();
  await p.locator('.hero-life',{hasText:'30m'}).waitFor();
  const chart=()=>s.db.prepare('SELECT min(day) first, sum(minutes) n FROM play_days').get();
  assert.ok(chart().first>='2001-12-03');
  assert.equal(chart().n,30);
  await button('Change year').click();
  assert.equal(await year.inputValue(),'2001');
  await year.selectOption('');
  await p.locator('#fx-go:enabled').click();
  await button('Add year').waitFor();
  assert.equal(chart().n,null);
  assert.equal(s.db.prepare('SELECT sum(playtime_min) n FROM entries').get().n,30);
});

journey('I played at launch but cannot date the ending',null,async h=>{
  const {p,s,button,card,fits}=h;
  await p.setViewportSize(small);
  await findMelee(h);
  await p.getByLabel('When did you play?').selectOption('2001');
  // the year I played is the year I beat it unless I say I am not sure, and "not sure" stays said
  assert.equal(await p.getByLabel('I beat it in 2001').isChecked(),true);
  await p.getByLabel('I beat it in 2001').uncheck();
  await p.getByLabel('When did you play?').selectOption('2002');
  assert.equal(await p.getByLabel('I beat it in 2002').isChecked(),false);
  await p.getByLabel('I beat it in 2002').check();
  await p.getByLabel('I got 100%',{exact:true}).check();
  assert.equal(await p.getByLabel('I got 100% in 2002').isChecked(),true);
  await p.getByLabel('I got 100%',{exact:true}).uncheck();
  await p.getByLabel('When did you play?').selectOption({label:'When it came out'});
  assert.equal(await p.getByLabel('I beat it in 2001').isChecked(),true);
  await p.getByLabel('I beat it in 2001').uncheck();
  await p.getByLabel('How many hours?').fill('3');
  await fits();
  await button('Review 1 game').click();
  await p.locator('.mem-review').getByText(/Finish date unknown/).waitFor();
  await button('Save 1 game').click();
  await p.getByText('Saved to your library').waitFor();
  const r=s.db.prepare('SELECT status,beaten_on,completed_on,playtime_min FROM games JOIN entries ON games.id=game_id').get();
  assert.deepEqual([r.status,r.beaten_on,r.completed_on,r.playtime_min],['beaten',null,null,180]);
  await h.link('View game').click();
  const win=p.locator('#g-dates [data-sd=beaten]');
  await win.waitFor();
  assert.equal(await p.locator('.sd-ask').count(),0);
  assert.match(await win.innerText(),/No date/);
  assert.doesNotMatch(await win.innerText(),/2001/);
  await fits();
});

journey('I know when I finished a game I entered by hand',null,async({p,s,find,link,button,fits})=>{
  await p.setViewportSize(small);
  await find.fill('The Sunday Cartridge');
  await link('Add a game by hand').click();
  const row=p.locator('.ptb-row').first();
  await row.getByLabel('Played on').fill('PS2');
  await row.getByLabel('Year',{exact:true}).fill('2003');
  await row.getByLabel('Status').selectOption('beaten');
  // ticked unless I untick it, and my answer stays when the year changes
  const ended=row.getByLabel('I beat it when this play ended');
  assert.equal(await ended.isChecked(),true);
  await ended.uncheck();
  await row.getByLabel('Year',{exact:true}).fill('2004');
  assert.equal(await ended.isChecked(),false);
  await ended.check();
  await fits();
  await button('See what changes').click();
  await p.locator('#ptb-out').getByText(/You beat it when this play ended/).waitFor();
  await button('Add it').click();
  await button('Undo').waitFor();
  assert.equal(s.db.prepare('SELECT beaten_on FROM games').get().beaten_on,'2004');
});

journey('I remember fragments of the name and console, then correct the console',null,async({p,find,link,button,card,fits})=>{
  await p.setViewportSize(small);
  for (const [q,expected] of [['FF7 PS1',/Final Fantasy VII.*PS1/],['ssx ps2',/SSX.*PlayStation 2/],['Smash Melee',/Melee.*GameCube/]]) {
    await find.fill(q);
    await link(expected).first().waitFor();
    await fits();
  }
  await link(/Melee.*GameCube/).click();
  await card(melee).waitFor();
  await button('Browse other games').click();
  const search=p.getByPlaceholder('Search by title');
  await search.fill('GoldenEye');
  await button('N64').click();
  await card(bond).waitFor();
  assert.equal(await search.inputValue(),'GoldenEye');
  await fits();
});

journey('The console was missing on my old copy. I inspect it or deliberately save a different one',
  s=>s.ok('/games',post({title:'Demon’s Souls'})),async({p,find,link,card,button,count,fits})=>{
    await p.setViewportSize(small);
    await find.fill('Demons Souls PS3');
    await link(/Demon.*PlayStation 3.*Remember/).click();
    const g=card('Demon’s Souls');
    await link(/Check Demon.*System unknown/).waitFor();
    await button('Beat it').click();
    await p.getByText(/confirm this is a different copy first/).waitFor();
    assert.equal(count(),1);
    await g.getByRole('checkbox',{name:/different copy on PlayStation 3/}).check();
    await button('Beat it').click();
    await button('Review 1 game').click();
    await p.getByText(/Your saved game stays as it is/).waitFor();
    await fits();
    await button('Save 1 game').click();
    await find.waitFor();
    assert.equal(count(),2);
    await find.fill('Demons Souls PS3');
    await link(/PlayStation 3.*Edit game/).first().waitFor();
    assert.equal(await link(/PlayStation 3.*Remember/).count(),0);
  });

journey('The exact game I picked stays selected even with numbered sequels on the shelf',null,async({p,find,link,card})=>{
  await find.fill('Super Mario Bros NES');
  await link(/Super Mario Bros\. NES .*Remember/).first().click();
  await card('Super Mario Bros.').waitFor();
  assert.equal(await p.locator('.mem-game').count(),1);
});

journey('The original and a later release have the same name on PC',async s=>{
  s.app.igdb.configured=()=>true;
  s.app.igdb.browseReleases=async()=>[1998,2018].map((y,i)=>({id:410+i,name:'Island Redux',
    release_dates:[{platform:6,y,date:Date.UTC(y,8,4)/1000,date_format:{format:'YYYYMMMMDD'}}]}));
},async({p,link,button,s,count})=>{
  await link('Remember old games').click();
  await p.locator('#mem-system').selectOption('pc');
  await p.getByPlaceholder('Search by title').fill('Island Redux');
  const cards=p.getByRole('article',{name:'Island Redux'});
  for (const y of [1998,2018]) {
    const game=cards.filter({has:p.locator('.mem-meta',{hasText:String(y)})});
    await game.getByRole('button',{name:'Played',exact:true}).click();
  }
  await button('Review 2 games').click();
  await button('Save 2 games').click();
  await p.locator('#lr-find').waitFor();
  assert.equal(count(),2);
  assert.deepEqual(s.db.prepare('SELECT igdb_id i FROM game_meta ORDER BY i').all().map(x=>x.i),[410,411]);
});

import { providers } from '../../src/providers/index.js';
journey('Connect, cancel removal, unlink and reconnect without duplicating a saved game',null,async({p,s,button,fits})=>{
  const original=providers.steam;
  providers.steam={...original,enrich:null,achievements:null,resolveCovers:null,
    fetchLibrary:async()=>({items:[{title:'Keep my notes',extId:'51',playtimeMin:62}]})};
  try {
    await p.goto(s.origin+'/accounts');
    await waitView(p);
    const connect=async()=>{
      await p.locator('#acc-add').click();
      await p.locator('[data-p=steam]').click();
      await p.getByLabel('Display name',{exact:true}).fill('Family library');
      await p.locator('[name=cfg_steam_id]').fill('76561198000000001');
      await p.locator('[name=cfg_api_key]').fill('a'.repeat(32));
      await button('Connect & import').click();
      await p.locator('[data-edit]').filter({hasText:'Edit'}).first().waitFor();
      const [a]=await s.ok('/accounts');
      assert.equal(a.minutes,62);
      return a;
    };
    const account=await connect();
    const first=(await s.ok('/games')).items[0];
    await s.ok('/games/'+first.id,{method:'PATCH',body:{notes:'Played together'}});
    await p.locator('[data-edit="'+account.id+'"]').filter({hasText:'Edit'}).click();
    await button('Disconnect account').click();
    await p.getByText(/Reconnecting may only restore totals/).waitFor();
    await p.locator('.modal').filter({has:button('Disconnect & delete')}).getByRole('button',{name:'Cancel'}).click();
    assert.equal((await s.ok('/accounts')).length,1);
    await button('Disconnect account').click();
    await button('Disconnect & delete').click();
    await p.locator('[data-edit="'+account.id+'"]').first().waitFor({state:'detached'});
    assert.equal((await s.ok('/games/'+first.id)).minutes,0);
    const next=await connect();
    assert.notEqual(next.id,account.id);
    assert.equal((await s.ok('/games')).total,1);
    assert.equal((await s.ok('/games/'+first.id)).notes,'Played together');
    await fits();
  } finally {providers.steam=original;}
});

async function addFromLibrary(p) {
  const add = p.getByRole('button',{name:'Add game',exact:true}).first();
  await add.waitFor({state:'visible'});
  const frame = await add.boundingBox();
  assert.ok(frame && frame.x>=0 && frame.x+frame.width<=p.viewportSize().width && frame.y+frame.height<=p.viewportSize().height,'Add game must be visible without scrolling');
  await add.click();
}

journey('I use Add a game instead of Librarian for a December release',null,async({p,s,fits})=>{
  await p.goto(s.origin+'/library');
  await waitView(p);
  await addFromLibrary(p);
  await p.locator('#ag-title').fill(melee);
  await p.locator('#ag-on').fill('GameCube');
  await p.locator('#ag-hours').fill('10');
  await p.locator('#ag-when [name=y]').selectOption('2001');
  await p.locator('#ag-sum').filter({hasText:/Dec.*2001/}).waitFor();
  await fits();
  await p.locator('#ag-save').click();
  await p.waitForURL(/\/game\/\d+$/);
  const d=s.db.prepare('SELECT min(day) first, sum(minutes) m FROM play_days').get();
  assert.ok(d.first>='2001-12-03' && d.first<='2001-12-31',JSON.stringify(d));
  assert.equal(d.m,600);
});

journey('I choose an IGDB match and then realize I meant a different game',null,async({p,s,count})=>{
  await p.route('**/api/v1/igdb/status',r=>r.fulfill({json:{configured:true,enabled:true}}));
  await p.route('**/api/v1/igdb/search?*',r=>r.fulfill({json:[{id:777,name:'Later Edition',year:2022,
    release_date:Date.UTC(2022,5,4),platforms:['PlayStation 5'],main:true,cover_url:'https://example.invalid/test-cover.jpg'}]}));
  await p.goto(s.origin+'/library');
  await waitView(p);
  await addFromLibrary(p);
  await p.locator('#ag-title').fill('Later');
  await p.locator('#ag-sugg [data-ig]').click();
  assert.equal(await p.locator('#ag-when [name=y]').inputValue(),'');
  assert.equal(await p.locator('#ag [name=cover_url]').inputValue(),'https://example.invalid/test-cover.jpg');
  await p.locator('#ag-title').fill('My original');
  assert.equal(await p.locator('#ag-picked').innerText(),'');
  assert.equal(await p.locator('#ag [name=cover_url]').inputValue(),'');
  await p.locator('#ag-when [name=y]').selectOption('1998');
  await p.locator('#ag-hours').fill('5');
  await p.locator('#ag-save').click();
  await p.waitForURL(/\/game\/\d+$/);
  assert.equal(count(),1);
  assert.equal(s.db.prepare('SELECT title FROM games').get().title,'My original');
  assert.equal(s.db.prepare('SELECT count(*) n FROM game_meta WHERE igdb_id=777').get().n,0);
});

journey('a changed release date needs a fresh play year preview',null,async h=>{
  const {p,s,button,link,fits}=h;
  await findMelee(h);
  await p.getByLabel(keepLabel).check();
  await button('Review 1 game').click();
  await button('Save 1 game').click();
  await link('View game').click();
  await button('Add year').click();
  await p.locator('#memory-year').selectOption('2001');
  await button('Save play year').and(p.locator(':enabled')).waitFor();
  s.db.prepare("UPDATE entries SET meta=json_set(meta,'$.memory.release_on','2001-12-22')").run();
  const result=p.waitForResponse(r=>r.url().endsWith('/history') && r.request().method()==='PATCH');
  await button('Save play year').click();
  assert.equal((await result).status(),409);
  assert.equal(JSON.parse(s.db.prepare('SELECT meta FROM entries').get().meta).memory.year,null);
  await button('Review current play').click();
  await button('Add year').click();
  await p.locator('#memory-year').selectOption('2001');
  await button('Save play year').click();
  await button('Change year').waitFor();
  await fits();
  const m=JSON.parse(s.db.prepare('SELECT meta FROM entries').get().meta).memory;
  assert.equal(m.year,2001);
  assert.equal(m.release_on,'2001-12-22');
});
