import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser;
before(async () => { if (!skipReason) browser = await chromium.launch(); });
after(async () => browser?.close());

async function launch(t, runtime) {
  const guard = installFetchGuard();
  t.after(() => guard.restore());
  const app = await startApp({ runtime });
  t.after(() => app.close());
  const h = await openPage(browser, app.origin, { viewport:{width:390,height:800}, reducedMotion:'reduce' });
  t.after(() => h.close());
  const { page } = h;
  page.setDefaultTimeout(6500);
  await page.addInitScript(mode => {
    window.vestigoApp = Object.freeze({ mode, haptic() {}, nav() {}, share() {}, openSettings() {},
      quickLog(game, action) { window.sheet = { game, action }; return true; },
    });
  }, runtime === 'server' ? 'server' : 'device');
  const open = async (path = '/library') => {
    await page.goto(app.origin + path);
    await waitView(page);
    await page.getByRole('button',{name:'Add play',exact:true}).first().click();
    await page.waitForFunction(() => !!window.sheet);
  };
  const run = data => page.evaluate(x => window.sheet.action(x), data);
  return { ...h, app, open, run };
}

for (const runtime of ['ios','server']) test('iPhone Add play • choose the right edition, save once and undo • ' + runtime, UI, async t => {
  const {app,page,open,run,rec} = await launch(t,runtime);
  for (const played_on of ['PS2','PS4']) {
    await app.ok('/games',{method:'POST',body:{title:'God of War',played_on,history:{minutes:120},merge:false}});
  }
  await open();
  const { games } = await run({action:'games',query:'god of war'});
  assert.equal(games.length,2);
  const id = games.find(g => g.platform === 'PlayStation 2').id;
  const other = games.find(g => g.platform === 'PlayStation 4').id;
  const get = id => app.ok('/games/' + id);
  const play = {action:'save',id,minutes:37,ended:Date.now()-90000,note:'One more level 👾'};
  assert.ok((await run({...play,minutes:0})).error);
  const replies = await page.evaluate(x => Promise.all([window.sheet.action(x),window.sheet.action(x)]), play);
  assert.equal(replies.filter(r=>r.ok).length,1);
  assert.equal((await get(id)).minutes,157);
  assert.equal((await get(other)).minutes,120);
  const session = (await app.ok('/sessions?game_id=' + id)).items.find(s=>s.minutes===37);
  assert.equal(session.note,play.note);
  assert.equal(session.ended_at,play.ended);
  const undone = page.waitForResponse(r => r.url().endsWith('/undo'));
  await page.getByRole('button',{name:'Undo',exact:true}).first().click();
  assert.ok((await undone).ok());
  assert.equal((await get(id)).minutes,120);
  await open('/game/' + id);
  assert.equal((await page.evaluate(()=>window.sheet.game)).id,id);
  assert.ok((await run({...play,id:other})).blocked);
  await run({action:'more'});
  await page.getByText('Add play: God of War',{exact:true}).first().waitFor();
  assert.deepEqual(rec.pageErrors,[]);
});

test('iPhone Add play • empty, unplayed, hidden, failed search and lost save reply', UI, async t => {
  const {app,page,open,run} = await launch(t,'server');
  await open();
  assert.deepEqual((await run({action:'games',group:'recent'})).games,[]);
  await app.ok('/import',{method:'POST',body:{games:Array.from({length:27},(_,i)=>({
    platform:'steam',title:'Archive ' + (100+i), playtime_minutes:0,
  }))}});
  const id = (await app.ok('/games?q=Archive')).items[0].id;
  await app.ok('/games/'+id,{method:'PATCH',body:{hidden:true}});
  await page.route('**/api/v1/games?*', route=>route.abort(), {times:1});
  assert.ok((await run({action:'games',query:'Archive'})).error);
  const first = await run({action:'games',query:'Archive'});
  const second = await run({action:'games',query:'Archive',offset:24});
  assert.equal(first.total,26);
  assert.equal(second.games.length,2);
  assert.ok([...first.games,...second.games].every(g=>g.id!==id));
  let requests=0;
  await page.route('**/api/v1/sessions', async route => {
    requests++;
    await route.fetch();
    await route.abort();
  });
  const play = {action:'save',id:first.games[0].id,minutes:23,ended:Date.now()-60000,note:''};
  assert.ok((await run(play)).blocked);
  assert.ok((await run(play)).blocked);
  assert.equal(requests,1);
  assert.equal((await app.ok('/games/'+play.id)).minutes,23);
});

for (const runtime of ['ios','server']) {
  test('First launch • no accounts • add an unplayed game from a failed title search • ' + runtime, UI, async t => {
    const {page,app,run,rec} = await launch(t,runtime);
    await page.goto(app.origin + '/');
    await waitView(page);
    await page.getByRole('button',{name:'Add play',exact:true}).first().click();
    assert.equal((await run({action:'games',group:'recent'})).total,0);
    const query = 'Čas & Stars';
    assert.equal((await run({action:'games',query})).total,0);
    assert.ok((await run({action:'new',query})).ok);
    assert.equal(await page.locator('#ag-title').inputValue(),query);
    await page.locator('#ag-on').fill('PS2');
    await page.locator('#ag-st').selectOption('backlog');
    await page.getByRole('button',{name:'Add game',exact:true}).click();
    await page.locator('#ag').waitFor({state:'detached'});
    const {items} = await app.ok('/games');
    assert.equal(items.length,1);
    assert.equal(items[0].title,query);
    assert.equal(items[0].status,'backlog');
    assert.equal(items[0].manual_system,'PlayStation 2');
    assert.deepEqual(items[0].platforms,['manual']);
    await page.locator('.hero').getByText('PlayStation 2',{exact:true}).first().waitFor();
    await page.getByRole('button',{name:'Add play',exact:true}).first().click();
    assert.equal(await page.evaluate(()=>window.sheet.game?.platform),'PlayStation 2');
    assert.equal(items[0].minutes,0);
    assert.equal((await app.ok('/sessions')).total,0);
    await page.goto(app.origin + '/library');
    await waitView(page);
    await page.locator('#lib-items').getByText('PlayStation 2',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Show as a list'}).click();
    await page.locator('#lib-items .li').getByText('PlayStation 2',{exact:true}).waitFor();
    assert.deepEqual(rec.pageErrors,[]);
  });

  test('First launch • no accounts • remember a 1996 finish without inventing hours • ' + runtime, UI, async t => {
    const {page,app,run,rec} = await launch(t,runtime);
    await page.goto(app.origin + '/');
    await waitView(page);
    await page.getByRole('button',{name:'Add play',exact:true}).first().click();
    assert.ok((await run({action:'remember'})).ok);
    const mario = page.getByRole('article',{name:'Super Mario 64',exact:true});
    await mario.getByText('Beat it',{exact:true}).click();
    await mario.locator('.mem-details summary').click();
    await mario.locator('select').selectOption('1996');
    await mario.getByLabel('I beat it in 1996').check();
    await page.getByText(/Review 1 game/).click();
    const review = page.locator('.mem-review');
    await page.getByText('Check your memories').waitFor();
    assert.match(await review.innerText(),/You beat it in 1996\.\s*1996 · No hours added/);
    assert.equal((await app.ok('/games')).total,0);
    await page.getByText(/Save 1 game/).click();
    await review.waitFor({state:'detached'});
    const {items} = await app.ok('/games');
    assert.equal(items.length,1);
    assert.equal(items[0].title,'Super Mario 64');
    assert.equal(items[0].minutes,0);
    assert.equal(app.db.prepare('SELECT beaten_on FROM games').get().beaten_on,'1996');
    assert.deepEqual(rec.pageErrors,[]);
  });

  test('First launch • free-text session for a game outside the library • ' + runtime, UI, async t => {
    const {page,app,run,rec} = await launch(t,runtime);
    await page.goto(app.origin + '/');
    await waitView(page);
    await page.getByRole('button',{name:'Add play',exact:true}).first().click();
    assert.ok((await run({action:'more'})).ok);
    const sheet = page.locator('.overlay:not(.closing) .modal');
    await sheet.locator('textarea').fill('2 hours of Hades last night');
    await sheet.locator('[data-add-new]').click();
    await sheet.locator('#fx-go').click();
    await sheet.waitFor({state:'detached'});
    const {items} = await app.ok('/games');
    assert.deepEqual(items.map(g=>[g.title,g.minutes]),[['Hades',120]]);
    assert.deepEqual(rec.pageErrors,[]);
  });
}

test('Welcome • setup without a provider is visible on a small phone and cancel is safe', UI, async t => {
  const {page,app,rec} = await launch(t,'server');
  await page.setViewportSize({width:375,height:667});
  await page.goto(app.origin + '/');
  await waitView(page);
  for (const [role,name] of [['button','Add play'],['link','Remember old games'],['link','Import CSV / JSON']]) {
    const control = page.getByRole(role,{name,exact:true}).first();
    const rect = await control.boundingBox();
    assert.ok(rect && rect.y > 0 && rect.y + rect.height <= 580, name + ' is visible above the tabs');
  }
  await page.getByRole('button',{name:'Connect an account',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click();
  assert.deepEqual(await app.ok('/accounts'),[]);
  assert.equal((await app.ok('/games')).total,0);
  assert.deepEqual(rec.pageErrors,[]);
});

test('Editing a sentence or typing a game overrides a delayed automatic match', UI, async t => {
  const {app,page,open,run,rec} = await launch(t,'server');
  const first = await app.ok('/games',{method:'POST',body:{title:'Hades'}});
  await app.ok('/games',{method:'POST',body:{title:'Tunic'}});
  await open();
  await run({action:'more'});
  const modal = page.locator('.overlay:not(.closing) .modal');
  const box = modal.locator('textarea');
  const game = modal.locator('#add-gp');
  let release;
  const gate = new Promise(resolve=>{ release = resolve; });
  const url = app.origin + '/api/v1/games/' + first.id;
  await page.route(url,async route=>{ await gate; await route.continue(); },{times:1});
  const pending = page.waitForRequest(url);
  try {
    await box.fill('30 minutes of Hades today');
    await pending;
    await box.fill('45 minutes of Tunic today');
    await page.waitForFunction(()=>document.querySelector('#add-gp')?.value === 'Tunic');
  } finally { release(); }
  await modal.locator('#fx-go:enabled').waitFor();
  assert.equal(await game.inputValue(),'Tunic');
  await game.fill('Had');
  await modal.locator('#fx-go:disabled').waitFor();
  assert.equal(await game.inputValue(),'Had');
  await modal.getByRole('option').filter({hasText:'Hades'}).first().click();
  await modal.locator('#fx-go:enabled').waitFor();
  assert.equal(await game.inputValue(),'Hades');
  await modal.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal((await app.ok('/sessions')).total,0);
  assert.deepEqual(rec.pageErrors,[]);
});

test('The iPhone sheet cannot save to a replacement game with the same ID', UI, async t => {
  const {app,open,run} = await launch(t,'server');
  const original = await app.ok('/games',{method:'POST',body:{title:'Sunrise'}});
  await open();
  const {games} = await run({action:'games',query:'Sunrise'});
  assert.equal(games[0].id,original.id);
  await app.ok('/games/'+original.id,{method:'DELETE'});
  const other = await app.ok('/games',{method:'POST',body:{title:'Sunset',status:'wishlist'}});
  assert.equal(other.id,original.id);
  const reply = await run({action:'save',id:original.id,minutes:45,ended:Date.now()-1000,note:'Sunrise only'});
  assert.ok(reply.blocked);
  assert.match(reply.error,/pick it again/i);
  // Reopen and let a second result arrive after the user taps a row.
  await open();
  const row = (await run({action:'games',group:'all'})).games[0];
  await app.ok('/games/'+row.id,{method:'PATCH',body:{title:'Other title'}});
  await run({action:'games',group:'all'});
  const stale = await run({action:'save',id:row.id,minutes:33,ended:Date.now()-1000,note:'Sunset only'});
  assert.ok(stale.blocked);
  assert.match(stale.error,/reopen Add play/i);
  assert.equal((await app.ok('/sessions')).total,0);
  assert.equal((await app.ok('/games/'+other.id)).status,'wishlist');
});

for (const runtime of ['ios','server']) test('Add play • a sentence with two editions requires a console choice • '+runtime,UI,async t=>{
  const {app,page,open,run,rec} = await launch(t,runtime);
  await page.setViewportSize({width:375,height:667});
  const add = played_on => app.ok('/games',{method:'POST',body:{title:'God of War',played_on,history:{minutes:120},merge:false}});
  const ps2 = await add('PS2');
  const ps4 = await add('PS4');
  await open();
  assert.ok((await run({action:'more'})).ok);
  const modal = page.locator('.overlay:not(.closing) .modal');
  const box = modal.locator('textarea');
  const play = '37 minutes of God of War today';
  await box.fill(play);
  const option = modal.locator('[data-edition]').filter({hasText:'PlayStation 4'});
  await option.waitFor();
  assert.equal(await modal.locator('[data-edition]').count(),2);
  assert.ok(await modal.locator('#fx-go').isDisabled());
  await box.fill('');
  await option.waitFor({state:'hidden'});
  assert.ok(await modal.locator('#fx-go').isDisabled());
  await box.fill(play);
  await option.waitFor();
  const size = await option.boundingBox();
  assert.ok(size && size.height>=44 && size.x>=0 && size.x+size.width<=375);
  await option.click();
  await modal.locator('#fx-go:enabled').waitFor();
  assert.match(await modal.locator('.add-found').innerText(),/PlayStation 4/);
  await modal.locator('#fx-go').click();
  await modal.waitFor({state:'detached'});
  assert.equal((await app.ok('/games/'+ps2.id)).minutes,120);
  assert.equal((await app.ok('/games/'+ps4.id)).minutes,157);
  assert.deepEqual(rec.pageErrors,[]);
});
