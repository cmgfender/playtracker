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
    await mario.getByLabel('When did you play?', {exact:true}).selectOption('1996');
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
    await sheet.getByRole('button',{name:'Add Hades and play'}).click();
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
  await modal.locator('button[data-close]:visible').last().click(); // Cancel; in the app, ×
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

// Whatever comes last, the sheet asks which of two editions was played and never picks one itself.
for (const [what, late, words] of [
  ['the names come late', '/games/names', '37 minutes of God of War today'],
  ['the consoles come late', '/playthroughs/platforms', '37 minutes of God of War today'],
  ['the eras come late', '/legends/eras', '37 minutes of God of War today'],
  ['the title is among the words for when', null, 'beat God of War yesterday 37 minutes'],
]) test('Add play • two editions are asked about when ' + what, UI, async t => {
  const {app,page,open,run,rec} = await launch(t,'server');
  for (const played_on of ['PS2','PS4']) await app.ok('/games',{method:'POST',body:{title:'God of War',played_on,history:{minutes:120},merge:false}});
  let release; const held = new Promise(r => { release = r; });
  let asked = false;
  if (late) await page.route('**/api/v1' + late + '*', async route => { asked = true; await held; await route.continue().catch(() => {}); });
  await open();
  assert.ok((await run({action:'more'})).ok);
  const modal = page.locator('.overlay:not(.closing) .modal');
  await modal.locator('textarea').fill(words);
  if (late) {
    // long enough for all the others, and for a search of the library
    await page.waitForTimeout(900);
    assert.ok(asked);
    assert.ok(await modal.locator('#fx-go').isDisabled(),'nothing is picked meanwhile');
    release();
  }
  await modal.locator('[data-edition]').filter({hasText:'PlayStation 4'}).waitFor();
  assert.equal(await modal.locator('[data-edition]').count(),2);
  assert.ok(await modal.locator('#fx-go').isDisabled());
  assert.deepEqual(rec.pageErrors,[]);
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

for (const runtime of ['ios', 'server']) {
  test('A remembered win and its first session never offer competing Undo buttons • ' + runtime, UI, async t => {
    const { page, app, run, rec } = await launch(t, runtime);
    await page.goto(app.origin + '/librarian/remember');
    await waitView(page);
    const mario = page.getByRole('article', { name: 'Super Mario 64', exact: true });
    await mario.getByText('Beat it', { exact: true }).click();
    await mario.locator('.mem-details summary').click();
    await mario.getByLabel('I kept playing after I beat it').check();
    await page.getByRole('button', { name: 'Review 1 game' }).click();
    await page.getByRole('button', { name: 'Save 1 game' }).click();
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    await undo.waitFor();
    // A touch or keyboard focus can keep this notification alive through the next save.
    await undo.dispatchEvent('pointerenter');
    await page.locator('.tabbar a[href="/library"]').click();
    await page.getByText('1 game · Hours unknown', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Add play', exact: true }).first().click();
    const { games } = await run({ action: 'games', group: 'all' });
    assert.equal(games.length, 1);
    const id = games[0].id;
    assert.equal(await undo.count(), 1, 'prior memory notification is still present');
    assert.ok((await run({ action: 'save', id, minutes: 30, ended: Date.now(), note: '' })).ok);
    await page.getByText('1 game · 30m total', { exact: true }).waitFor();
    assert.equal(await undo.count(), 1, 'only the session should be offered for Undo');
    await undo.click();
    const redo = page.getByRole('button', { name: 'Redo', exact: true });
    await redo.waitFor();
    const saved = app.db.prepare("SELECT id FROM changes WHERE kind='log_session'").get();
    assert.equal(app.db.prepare("SELECT reverts FROM changes WHERE kind='undo'").get().reverts, saved.id);
    assert.equal(app.db.prepare("SELECT undone_at FROM changes WHERE kind='playthroughs'").get().undone_at, null);
    await page.reload();
    await waitView(page);
    await page.getByText('1 game · Hours unknown', { exact: true }).waitFor();
    const game = await app.ok('/games/' + id);
    assert.equal(game.status, 'beaten');
    assert.equal(game.entries[0].meta.kept_playing, true);
    assert.equal((await app.ok('/sessions')).total, 0);
    assert.deepEqual(rec.pageErrors, []);
  });
}

test('A new save replaces pending Redo even with focus and leaves other notices alone', UI, async t => {
  const { page, app, rec } = await launch(t, 'ios');
  await page.goto(app.origin + '/library');
  await waitView(page);
  const result = await page.evaluate(async () => {
    const { toast } = await import('/app.js');
    const calls = [];
    const notice = label => toast(label, { ms: Infinity, action: { label, run: () => calls.push(label) } });
    const unrelated = notice('Check');
    const old = notice('Redo').el.querySelector('button');
    old.focus();
    const current = notice('Undo').el.querySelector('button');
    old.click();
    const active = Array.from(document.querySelectorAll('#toasts .toast-act'), b => b.textContent);
    current.click();
    unrelated.el.querySelector('button').click();
    return { active, calls };
  });
  assert.deepEqual(result.active, ['Check', 'Undo']);
  assert.deepEqual(result.calls, ['Undo', 'Check']);
  assert.deepEqual(rec.pageErrors, []);
});

for (const runtime of ['server', 'ios']) {
  test('A stale detail screen cannot save notes to a replacement • ' + runtime, UI, async t => {
    const { app, page } = await launch(t, runtime);
    const add = title => app.ok('/games', {method: 'POST', body: { title, played_on: 'PS2' }});
    const old = await add('Old game');
    await page.goto(app.origin + '/game/' + old.id);
    await page.locator('#g-notes').waitFor();
    await app.ok('/games/' + old.id, {method: 'DELETE'});
    const fresh = await add('New game');
    assert.equal(fresh.id, old.id);
    await page.locator('#g-notes').fill('My first ending');
    await page.locator('#g-notes-st', {hasText: 'Not saved'}).waitFor();
    assert.ok(!(await app.ok('/games/' + fresh.id)).notes);
  });

  test('A stale detail delete preview cannot remove a newer copy of the same title • ' + runtime, UI, async t => {
    const { app, page } = await launch(t, runtime);
    const add = played_on => app.ok('/games', {method: 'POST', body: { title: 'GoldenEye 007', played_on }});
    const old = await add('Xbox');
    await page.goto(app.origin + '/game/' + old.id);
    await page.locator('#g-more').click();
    await page.locator('#g-del').click();
    await page.locator('#fx-go:enabled').waitFor();
    await app.ok('/games/' + old.id, {method: 'DELETE'});
    const fresh = await add('N64');
    assert.equal(fresh.id, old.id);
    const response = page.waitForResponse(r => r.request().method() === 'DELETE');
    await page.locator('#fx-go').click();
    assert.equal((await response).status(), 409);
    assert.equal((await app.ok('/games/' + fresh.id)).manual_system, fresh.manual_system);
    await page.reload();
    await page.locator('#g-more').click();
    await page.locator('#g-del').click();
    const success = page.waitForResponse(r => r.request().method() === 'DELETE' && !r.url().includes('dry_run'));
    await page.locator('#fx-go:enabled').click();
    assert.equal((await success).status(), 200);
    assert.equal((await app.ok('/games')).total, 0);
  });
}

for (const runtime of ['server', 'ios']) {
  test('Game notes • compare both drafts, recheck a third edit and keep both • ' + runtime, UI, async t => {
    const {app, page, rec} = await launch(t, runtime);
    const g = await app.ok('/games', {method:'POST', body:{title:'One journey', played_on:'PS2'}});
    const path = '/games/' + g.id;
    const elsewhere = notes => app.ok(path, {method:'PATCH', body:{notes}});
    await page.goto(app.origin + '/game/' + g.id);
    const editor = page.locator('#g-notes');
    await editor.waitFor();
    const first = '🌲 <forest> & 🏠';
    await elsewhere(first);
    await editor.fill('My checkpoint');
    const conflict = page.locator('#g-notes-compare');
    await conflict.waitFor();
    assert.ok((await conflict.textContent()).includes(first));
    assert.equal(await editor.inputValue(), 'My checkpoint');
    assert.equal((await app.ok(path)).notes, first);
    await elsewhere('Mushroom cave');
    await conflict.getByRole('button',{name:'Save my draft'}).click();
    await conflict.getByText('Mushroom cave', {exact:true}).waitFor();
    assert.equal((await app.ok(path)).notes, 'Mushroom cave');
    await conflict.getByRole('button',{name:'Keep both'}).click();
    await page.locator('#g-notes-st', {hasText:/^Saved$/}).waitFor();
    assert.equal((await app.ok(path)).notes, 'Mushroom cave\n\nMy checkpoint');
    assert.equal(await editor.inputValue(), 'Mushroom cave\n\nMy checkpoint');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(rec.pageErrors, []);
  });

  test('Game notes • a slow first save cannot mark later typing saved or overwrite it • ' + runtime, UI, async t => {
    const {app, page} = await launch(t, runtime);
    const g = await app.ok('/games', {method:'POST', body:{title:'Fast fingers', played_on:'PS2'}});
    const path = '/games/' + g.id;
    await page.goto(app.origin + '/game/' + g.id);
    const editor = page.locator('#g-notes');
    const started = Promise.withResolvers();
    const unblock = Promise.withResolvers();
    let saves = 0;
    await page.route('**/api/v1' + path, async route => {
      if (route.request().method() === 'PATCH' && ++saves === 1) {
        started.resolve();
        await unblock.promise;
      }
      await route.continue();
    });
    await editor.fill('Act one');
    await started.promise;
    try {
      await editor.fill('Act two');
      await editor.blur();
      await page.waitForTimeout(750);
      assert.equal(saves, 1);
      assert.equal(await page.locator('#g-notes-st').textContent(), 'Saving…');
    } finally { unblock.resolve(); }
    await page.locator('#g-notes-st', {hasText:/^Saved$/}).waitFor();
    assert.equal((await app.ok(path)).notes, 'Act two');
    assert.equal(saves, 2);
  });
}

test('Game notes • long drafts survive navigation, stay on their game and recover after shortening', UI, async t => {
  const {app, page} = await launch(t, 'server');
  const add = title => app.ok('/games', {method:'POST', body:{title, played_on:'PS2'}});
  const a = await add('A long review');
  const b = await add('Leave this alone');
  await page.goto(app.origin + '/game/' + a.id);
  const text = 'a'.repeat(9999) + '🎮';
  const editor = page.locator('#g-notes');
  await editor.fill(text);
  await page.locator('#g-notes-help', {hasText:'Shorten'}).waitFor();
  const go = id => page.evaluate(async id => (await import('/app.js')).navigate('/game/' + id), id);
  await go(b.id);
  await page.locator('#g-notes-st:empty').waitFor({state:'attached'});
  assert.equal(await editor.inputValue(), '');
  await go(a.id);
  await page.locator('#g-notes-help', {hasText:'Shorten'}).waitFor();
  assert.equal(await editor.inputValue(), text);
  assert.equal((await app.ok('/games/' + a.id)).notes, null);
  await editor.fill('🎮');
  await editor.blur();
  await page.locator('#g-notes-st', {hasText:/^Saved$/}).waitFor();
  assert.equal((await app.ok('/games/' + a.id)).notes, '🎮');
  assert.equal((await app.ok('/games/' + b.id)).notes, null);
});

test('Game notes • a confirmed save still lets the same person open a fresh delete preview', UI, async t => {
  const {app, page} = await launch(t, 'server');
  const g = await app.ok('/games', {method:'POST', body:{title:'Edit this game', played_on:'PS2'}});
  await page.goto(app.origin + '/game/' + g.id);
  await page.locator('#g-notes').fill('I beat it');
  await page.locator('#g-notes-st', {hasText:/^Saved$/}).waitFor();
  await page.locator('#g-more').click();
  const preview = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().includes('dry_run'));
  await page.locator('#g-del').click();
  assert.equal((await preview).status(), 200);
  assert.equal((await app.ok('/games/' + g.id)).notes, 'I beat it');
});

test('Game notes • backgrounding flushes the draft before the typing timer runs', UI, async t => {
  const {app, page} = await launch(t, 'server');
  const g = await app.ok('/games', {method:'POST', body:{title:'On the bus', played_on:'PS2'}});
  await page.goto(app.origin + '/game/' + g.id);
  await page.locator('#g-notes').waitFor();
  const calls = await page.evaluate(() => {
    const real = window.fetch;
    const writes = [];
    window.fetch = (url, opts) => {
      if (opts?.method === 'PATCH') writes.push(JSON.parse(opts.body).notes);
      return real(url, opts);
    };
    const editor = document.querySelector('#g-notes');
    editor.value = 'Next stop';
    editor.dispatchEvent(new Event('input', {bubbles:true}));
    Object.defineProperty(document, 'hidden', {configurable:true, value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    return writes;
  });
  assert.deepEqual(calls, ['Next stop']);
  await page.locator('#g-notes-st', {hasText:/^Saved$/}).waitFor();
  assert.equal((await app.ok('/games/' + g.id)).notes, 'Next stop');
});

test('Game notes • every conflict choice clears the bottom tabs on a short phone', UI, async t => {
  const {app, page} = await launch(t, 'server');
  await page.setViewportSize({width:320, height:640});
  const game = await app.ok('/games', {method:'POST', body:{title:'Cloudbound', played_on:'GameCube'}});
  const path = '/games/' + game.id;
  await page.goto(app.origin + '/game/' + game.id);
  const editor = page.locator('#g-notes');
  await editor.waitFor();
  await app.ok(path, {method:'PATCH', body:{notes:'I found the key near the blue door. Try it at the top of the tower.'}});
  await editor.fill('My checkpoint');
  await editor.evaluate(el => {
    window.scrollBy(0, el.getBoundingClientRect().top - 296);
    el.setSelectionRange(3, 7);
  });
  const compare = page.locator('#g-notes-compare');
  await compare.waitFor();
  // Playwright click() scrolls automatically and would hide an obstructed action.
  const visible = await compare.locator('button').evaluateAll(buttons => buttons.map(button => {
    const {x,y,width,height} = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  }));
  assert.deepEqual(visible, [true, true, true]);
  assert.deepEqual(await editor.evaluate(el => [
    document.activeElement === el, el.selectionStart, el.selectionEnd,
    el.getBoundingClientRect().top >= document.querySelector('.topbar').getBoundingClientRect().bottom,
  ]), [true, 3, 7, true]);
  await compare.getByRole('button', {name:'Use saved notes'}).click();
  assert.equal(await editor.inputValue(), (await app.ok(path)).notes);

  // A slow reply should not scroll the page back down if the player moved on.
  await app.ok(path, {method:'PATCH', body:{notes:'Second save elsewhere'}});
  await editor.fill('Another chapter');
  await page.evaluate(() => window.scrollTo({top:0, behavior:'instant'}));
  await compare.waitFor();
  assert.equal(await page.evaluate(() => window.scrollY), 0);
});
