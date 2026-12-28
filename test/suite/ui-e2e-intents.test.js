// A fresh start for each goal. Setup can seed data, but navigation starts on
// Today and uses the text and controls a person can see. Never open a deep link.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser;
before(async () => { if (!skipReason) browser = await chromium.launch(); });
after(async () => browser?.close());

async function start(t, runtime, width) {
  const guard = installFetchGuard();
  t.after(() => guard.restore());
  const app = await startApp({runtime});
  t.after(() => app.close());
  const h = await openPage(browser, app.origin, {
    viewport:{width,height:760}, colorScheme:width === 375 ? 'light' : 'dark', reducedMotion:'reduce',
  });
  t.after(() => h.close());
  h.page.setDefaultTimeout(6000);
  const home = async () => {
    await h.page.goto(app.origin + '/');
    await waitView(h.page);
  };
  const search = async q => {
    await h.page.getByRole('button',{name:/^Search/}).first().click();
    const input = h.page.getByRole('combobox',{name:/Search games/});
    await input.fill(q);
    return input;
  };
  return {app,home,search,...h};
}

const goals = [
  ['PS1', 'Remember old games', '/librarian/remember?system=ps1','PlayStation (PS1)'],
  ['ps2 games', 'Remember old games','/librarian/remember?system=ps2','PlayStation 2'],
  ['PlayStation 3', 'Remember old games','/librarian/remember?system=ps3','PlayStation 3'],
  ['games I played on N64', 'Remember old games','/librarian/remember?system=n64','Nintendo 64'],
  ['GameCube', 'Remember old games','/librarian/remember?system=gamecube','GameCube'],
  ['I had a PS2', 'Remember old games','/librarian/remember?system=ps2','PlayStation 2'],
  ['What did I play on Nintendo 64?', 'Remember old games','/librarian/remember?system=n64','Nintendo 64'],
  ['my Nintendo GameCube', 'Remember old games','/librarian/remember?system=gamecube','GameCube'],
  ['fix my hours','Check hours','/librarian/review'],
  ['counted twice','Duplicates','/librarian/duplicates'],
  ['missing dates','Date old games','/librarian/dates'],
  ['undo my last fix','Recent fixes','/librarian/fixes'],
  ['edit session','Sessions','/sessions'],
  ['wishlist','Library: Wishlist','/library?status=wishlist'],
  ['backlog','Library: Backlog','/library?status=backlog'],
  ['connect steam','Accounts','/accounts'],
  ['import csv','Settings: Import','/settings#import'],
  ['dark mode','Settings: Appearance','/settings#appearance'],
  ['backup','Settings: Export & backups','/settings#export'],
  ['support','Settings: Help & contact','/settings#help'],
];

for (const [condition,runtime,width] of [
  ['empty phone','ios',375], ['imported phone','ios',393], ['active desktop','server',1280],
]) test('Find tasks from Today on an ' + condition, UI, async t => {
  const {app,home,search,page,rec} = await start(t,runtime,width);
  const post = (path,body) => app.ok(path,{method:'POST',body});
  if (condition === 'imported phone') await post('/import',{games:[
    {title:'Hades',platform:'steam',playtime_minutes:615},
    {title:'Hades',platform:'switch',playtime_minutes:615},
  ]});
  if (runtime === 'server') {
    const {id} = await post('/games',{title:'Hades',played_on:'PC'});
    await post('/sessions',{game_id:id,minutes:35,ended_at:Date.now()-3600000});
  }
  const before = app.db.prepare('SELECT COUNT(*) n FROM games').get().n;
  for (const [query,label,path,heading] of goals) {
    await t.test(query, async () => {
      await home();
      await search(query);
      const result = page.getByRole('option').filter({hasText:label}).first();
      await result.waitFor();
      assert.equal(await page.getByRole('option').filter({hasText:/as a game/}).count(),0);
      await result.click();
      await page.waitForURL(app.origin + path);
      await waitView(page);
      if (heading) await page.getByRole('heading',{name:heading,exact:true}).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    });
  }
  assert.deepEqual(rec.pageErrors, []);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM games').get().n,before);
});

test('First visit with no accounts, no dates and no known playtime', UI, async t => {
  const {app,home,page} = await start(t,'ios',375);
  await home();
  await page.getByRole('link',{name:/Remember old games/}).click();
  await page.getByRole('button',{name:'N64',exact:true}).click();
  const game = page.getByRole('article',{name:'Super Mario 64'});
  await game.getByRole('button',{name:'Beat it'}).click();
  await page.getByRole('button',{name:'Review 1 game'}).click();
  await page.getByText('No dates or hours added.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Back',exact:true}).last().click();
  await game.locator('.mem-details summary').click();
  await game.getByRole('button',{name:'Release year · 1996',exact:true}).click();
  await game.getByLabel('I beat it in 1996').check();
  await page.getByRole('button',{name:'Review 1 game'}).click();
  await page.locator('.mem-review').getByText('You beat it in 1996.',{exact:true}).waitFor();
  await page.getByText(/1996 · No hours added/).waitFor();
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM games').get().n,0);
  await page.getByRole('button',{name:'Save 1 game'}).click();
  await page.getByRole('heading',{name:'Tidy up',exact:true}).waitFor();
  assert.equal(app.db.prepare('SELECT beaten_on FROM games').get().beaten_on,'1996');
  assert.equal(app.db.prepare('SELECT SUM(playtime_min) n FROM entries').get().n,0);
});

test('Cancel a slow search, replace an older result and keep similarly named games separate', UI, async t => {
  const {app,home,search,page} = await start(t,'ios',393);
  for (const title of ['Hades','Hades II']) await app.ok('/games',{method:'POST',body:{title}});
  await home();
  const input = await search('Hades II');
  const choice = page.getByRole('option').filter({hasText:'Hades II'});
  await choice.waitFor();
  let release;
  const paused = new Promise(resolve => { release = resolve; });
  const held = url => url.pathname.endsWith('/games') && url.searchParams.get('q') === 'Hades';
  await page.route(held, async route => { await paused; await route.fallback(); });
  try {
    const request = page.waitForRequest(r => held(new URL(r.url())));
    await input.fill('Hades');
    assert.equal(await choice.count(),0);
    await input.press('Enter');
    await request;
    await page.keyboard.press('Escape');
    await input.waitFor({state:'hidden'});
    const response = page.waitForResponse(r => held(new URL(r.url())));
    release();
    await response;
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    assert.equal(page.url(),app.origin + '/');
  } finally { release(); }
  await search('Hades II');
  await choice.click();
  await page.getByRole('heading',{name:'Hades II',exact:true}).first().waitFor();
});

for (const runtime of ['server','ios']) test('Search only offers available settings on ' + runtime, UI, async t => {
  const {home,search,page} = await start(t,runtime,393);
  await home();
  const input = await search('password');
  const result = page.getByRole('option');
  const local = runtime === 'ios';
  await result.filter({hasText:local ? 'managed on your Vestigo server' : 'Settings: Password'}).waitFor();
  assert.equal(await result.filter({hasText:'Settings: Password'}).count(),local ? 0 : 1);
  await input.fill('API tokens');
  await result.filter({hasText:local ? 'managed on your Vestigo server' : 'Settings: TV, calendar & API tokens'}).waitFor();
  assert.equal(await result.filter({hasText:'Settings: TV, calendar & API tokens'}).count(),local ? 0 : 1);
});

const routes = [
  ['Find the collection', 'Library', null, 'Library'],
  ['Check hours', 'Library', 'Check hours', 'Check hours'],
  ['Revisit a console', 'Library', 'Remember old games', 'Remember old games'],
  ['Check for two copies', 'Library', 'Duplicates', 'Duplicates'],
  ['Place existing hours', 'Library', 'Date old games', 'Date old games'],
  ['Find undo', 'Library', 'Recent fixes', 'Recent fixes'],
  ['Find individual sessions', 'Activity', 'Sessions', 'Sessions'],
  ['Find unlocks', 'Trophies', 'Achievements', 'Achievements'],
];

for (const [condition,width] of [
  ['first visit',375], ['wishlist only',360], ['beaten without hours',393],
  ['two copies',390], ['large collection',430], ['played today',375],
]) test('Navigate without search from Today with ' + condition, UI, async t => {
  const {app,home,page,rec} = await start(t,'ios',width);
  const post = (path,body) => app.ok(path,{method:'POST',body});
  if (condition === 'first visit') {
    await home();
    await page.getByRole('navigation',{name:'Tabs'}).getByRole('link',{name:'Library',exact:true}).click();
    await page.getByRole('link',{name:'remember old games',exact:true}).click();
    await page.getByRole('heading',{name:'Remember old games',exact:true}).waitFor();
  } else if (condition === 'wishlist only') {
    await post('/import',{games:[{title:'New adventure', platform:'steam',status:'wishlist',playtime_minutes:0}]});
    assert.equal(app.db.prepare("SELECT count(*) n FROM games WHERE status='wishlist'").get().n,1);
  } else if (condition === 'beaten without hours') {
    await post('/playthroughs/bulk',{remember:true,rows:[
      {title:'Super Mario 64',platform:'n64',status:'beaten',year:1996,minutes:null},
    ]});
  } else if (condition === 'two copies') {
    await post('/import',{games:['steam','switch'].map(platform => ({title:'Celeste',platform,playtime_minutes:699}))});
  } else if (condition === 'large collection') {
    await post('/import',{games:Array.from({length:180},(_,i) => ({
      title:'Long distance racing championship ' + i,platform:'steam',playtime_minutes:i * 60 + 1,
    }))});
    assert.equal(app.db.prepare('SELECT COUNT(*) n FROM games').get().n,180);
  } else {
    const {id} = await post('/games',{title:'Puzzle Quest',played_on:'PC'});
    await post('/sessions',{game_id:id,minutes:35,ended_at:Date.now()-3600000});
  }
  const snapshot = () => app.db.prepare('SELECT (SELECT COUNT(*) FROM games) games, (SELECT COUNT(*) FROM sessions) records, SUM(playtime_min) minutes FROM entries').get();
  const before = snapshot();
  for (const [goal,tab,section,heading] of routes) {
    await t.test(goal,async () => {
      await home();
      const tabs = page.getByRole('navigation',{name:'Tabs'});
      const name = tab === 'Library' ? /^Library/ : tab;
      await tabs.getByRole('link',{name,exact:true}).click();
      if (tab === 'Library' && section) await page.getByRole('navigation',{name:'Library'}).getByRole('link',{name:/^Tidy up/}).click();
      if (section) await page.getByRole('link',{name:section,exact:true}).first().click();
      await page.getByRole('heading',{level:1,name:heading,exact:true}).waitFor();
      await waitView(page);
      if (condition === 'two copies' && section === 'Duplicates') {
        await page.getByRole('button',{name:'Choose which copy to count'}).first().click();
        const dialog = page.getByRole('dialog');
        await dialog.getByText(/Keep Steam/).first().waitFor();
        await dialog.getByText(/Keep Switch/).first().waitFor();
        await page.keyboard.press('Escape');
        await dialog.waitFor({state:'hidden'});
      }
      assert.deepEqual(snapshot(),before,'looking around must not change the library');
    });
  }
  assert.deepEqual(rec.pageErrors,[]);
});

test('Manual first library with unavailable duplicate and date checks, then recovery', UI, async t => {
  const {app,page,home} = await start(t,'ios',375);
  await home();
  await page.getByText('Getting started',{exact:true}).waitFor();
  await app.ok('/games',{method:'POST',body:{title:'First game'}});
  const checks = url => /\/(duplicates|history\/summary)$/.test(url.pathname);
  await page.route(checks,r => r.fulfill({status:503,json:{error:'Try again'}}));
  await home();
  await page.getByRole('link',{name:'Check duplicates',exact:true}).waitFor();
  await page.getByRole('link',{name:'Check dates',exact:true}).waitFor();
  assert.equal(await page.getByText('First import',{exact:true}).count(),0);
  await page.unroute(checks);
  await home();
  assert.equal(await page.getByText('Finish setting up',{exact:true}).count(),0);
  assert.equal(await page.getByText('Couldn’t check play dates.',{exact:true}).count(),0);
  assert.equal(app.db.prepare('SELECT count(*) n FROM games').get().n,1);
});

async function openLibrary(h) {
  await h.home();
  await h.page.getByRole('navigation',{name:'Tabs'}).getByRole('link',{name:'Library',exact:true}).click();
  await h.page.getByRole('searchbox',{name:'Search library'}).waitFor();
}

for (const [runtime,width] of [['ios',375],['server',393]]) {
  test(runtime + ' • a shelf promises games hidden by the default view', UI, async t => {
    const h = await start(t,runtime,width);
    const {app,page,rec,search} = h;
    const games = Array.from({length:21}, (_,i) => ({
      title:'Someday ' + (i+1), status:i < 15 ? 'wishlist' : 'backlog', platform:'steam',
    }));
    await app.ok('/import',{method:'POST',body:{games}});
    await app.ok('/settings',{method:'PUT',body:{library_hide_unplayed:true}});
    await openLibrary(h);
    const all = page.getByRole('button',{name:'Show all visible games'});
    await all.waitFor();
    await page.getByRole('region',{name:'Want to play'}).getByRole('button',{name:'Want to play'}).click();
    await page.getByText(/^15 games ·/).waitFor();
    const field = page.getByRole('searchbox',{name:'Search library'});
    await field.fill('Someday 21');
    await page.getByRole('heading',{name:'Nothing matches'}).waitFor();
    await page.getByRole('button',{name:'Clear filters',exact:true}).click();
    await all.click();
    await page.getByText(/^21 games ·/).waitFor();
    await page.reload();
    await page.getByText(/^21 games ·/).waitFor();
    await page.getByRole('button',{name:'Clear all',exact:true}).click();
    await all.waitFor();
    await field.fill('Someday 21');
    await page.getByText(/^1 game ·/).waitFor();
    await search('wishlist');
    await page.getByRole('option').filter({hasText:'Library: Wishlist'}).click();
    await page.getByText(/^15 games ·/).waitFor();
    assert.equal((await app.ok('/settings')).library_hide_unplayed,true);
    assert.deepEqual(rec.pageErrors,[]);
  });

  test(runtime + ' • all hidden, no public names until requested, no accidental unhide', UI, async t => {
    const h = await start(t,runtime,width);
    const {app,page,rec} = h;
    const {id} = await app.ok('/games',{method:'POST',body:{title:'Private journal'}});
    await app.ok('/games/' + id,{method:'PATCH',body:{hidden:true}});
    await app.ok('/settings',{method:'PUT',body:{library_hide_unplayed:runtime === 'ios'}});
    await openLibrary(h);
    const show = page.getByRole('button',{name:'View hidden games'});
    await show.waitFor();
    assert.equal(await page.getByText('Private journal',{exact:true}).count(),0);
    await show.click();
    await page.getByRole('link').filter({hasText:'Private journal'}).first().waitFor();
    await page.getByRole('button',{name:'Clear all',exact:true}).click();
    await show.waitFor();
    assert.equal((await app.ok('/games')).total,0);
    assert.equal((await app.ok('/games?hidden=only')).items[0].id,id);
    await page.getByRole('navigation',{name:'Tabs'}).getByRole('link',{name:'Library',exact:true}).click();
    await page.getByRole('navigation',{name:'Library'}).getByRole('link',{name:'Tidy up',exact:true}).click();
    await page.getByText('Your games are hidden. Their hours still count.',{exact:true}).waitFor();
    await page.getByRole('link',{name:'Check hours',exact:true}).click();
    const inspect = page.getByRole('link',{name:'View hidden games',exact:true});
    await inspect.waitFor();
    assert.equal(await page.getByText(/Your first review|Your review is complete|Private journal/).count(),0);
    await inspect.click();
    await page.getByRole('link').filter({hasText:'Private journal'}).first().waitFor();
    assert.equal((await app.ok('/games')).total,0);
    assert.deepEqual(rec.pageErrors,[]);
  });
}

test('Unknown time, unknown date and hidden history in Find, covers and list', UI, async t => {
  const h = await start(t,'ios',375);
  const {page,app,rec} = h;
  await app.ok('/playthroughs/bulk',{method:'POST',body:{remember:true,rows:[
    {title:'Metroid Prime',platform:'gamecube',status:null,year:null,minutes:null},
  ]}});
  await app.ok('/import',{method:'POST',body:{games:[
    {title:'Undated import',platform:'steam',playtime_minutes:65},
    {title:'Private journal',platform:'steam',playtime_minutes:120},
    {title:'Still waiting',platform:'steam',playtime_minutes:0},
  ]}});
  const id = (await app.ok('/games?q=Private')).items[0].id;
  await app.ok('/games/' + id,{method:'PATCH',body:{hidden:true}});
  await openLibrary(h);
  const memory = page.getByRole('link').filter({hasText:'Metroid Prime'}).first();
  await memory.waitFor();
  assert.match(await memory.innerText(),/\bPlayed\b/);
  await page.getByRole('button',{name:'Show as a list'}).click();
  const waiting = page.getByRole('link').filter({hasText:'Still waiting'}).first();
  await waiting.getByText('No play recorded',{exact:true}).waitFor();
  for (const title of ['Metroid Prime','Undated import']) {
    const row = page.getByRole('link').filter({hasText:title}).first();
    assert.doesNotMatch(await row.innerText(),/never played|unplayed|no play recorded/i);
  }
  await page.getByRole('button',{name:/^Search/}).first().click();
  const options = page.getByRole('option');
  await options.filter({hasText:'Metroid Prime'}).waitFor();
  assert.equal(await options.filter({hasText:/Private journal|Still waiting/}).count(),0);
  assert.doesNotMatch(await options.filter({hasText:'Metroid Prime'}).innerText(),/unplayed|no play recorded/i);
  await page.getByRole('combobox',{name:/Search games/}).fill('Private journal');
  await options.filter({hasText:'Private journal'}).filter({hasText:'Hidden'}).waitFor();
  assert.deepEqual(rec.pageErrors,[]);
});

test('A failed search and interrupted second page recover without stale games or duplicates', UI, async t => {
  const h = await start(t,'server',393);
  const {app,page,rec} = h;
  const games = Array.from({length:134}, (_,i) => ({title:'Disc number ' + (i+1), platform:'steam',playtime_minutes:1}));
  games.push({title:'Something else', platform:'psn',playtime_minutes:54});
  await app.ok('/import',{method:'POST',body:{games}});
  await openLibrary(h);
  await page.getByRole('link').filter({hasText:'Something else'}).first().waitFor();
  const fail = new Set(['0','120']);
  await page.route(url => url.pathname.endsWith('/games') && url.searchParams.get('q') === 'Disc', async route => {
    const off = new URL(route.request().url()).searchParams.get('offset');
    if (fail.delete(off)) return route.fulfill({status:503,json:{error:'offline'}});
    return route.fallback();
  });
  await page.getByRole('searchbox',{name:'Search library'}).fill('Disc');
  const retry = page.getByRole('button',{name:'Try again',exact:true});
  await retry.waitFor();
  assert.equal(await page.getByText('Something else',{exact:true}).count(),0);
  await retry.click();
  await page.getByText(/^134 games ·/).waitFor();
  const discs = page.getByRole('link').filter({hasText:/Disc number/});
  await discs.nth(119).scrollIntoViewIfNeeded();
  await retry.click();
  await discs.nth(133).waitFor({state:'attached'});
  assert.equal(await discs.count(),134);
  assert.equal(new Set(await discs.allTextContents()).size,134);
  assert.equal(fail.size,0);
  assert.deepEqual(rec.pageErrors,[]);
});

test('Two releases with matching names stay distinct on small screens and in Find', UI, async t => {
  const {app,page,search,rec} = await start(t,'server',375);
  for (const played_on of ['PS2','PlayStation 4']) {
    await app.ok('/games',{method:'POST',body:{title:'God of War',played_on,history:{minutes:120},merge:false}});
  }
  await page.goto(app.origin + '/library');
  await waitView(page);
  const distinct = async rows => {
    for (const label of ['PlayStation 2','PlayStation 4']) {
      await rows.filter({hasText:'God of War'}).filter({hasText:label}).waitFor();
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
  await distinct(page.locator('#lib-items .tile'));
  await page.getByRole('button',{name:'Show as a list'}).click();
  await distinct(page.locator('#lib-items .li'));
  await search('God of War');
  await distinct(page.getByRole('option'));
  assert.deepEqual(rec.pageErrors,[]);
});

test('Desktop Library restores deep results and rebuilt shelves, without leaving the app on a direct link', UI, async t => {
  const {app,page,rec} = await start(t,'server',1280);
  const games = Array.from({length:265}, (_,i) => ({title:'Disc ' + (1000+i),platform:'steam',playtime_minutes:i+1,status:i<15?'playing':'unset'}));
  await app.ok('/import',{method:'POST',body:{games}});
  await page.goto(app.origin + '/library?q=Disc');
  await waitView(page);
  const discs = page.locator('#lib-items .tile');
  await discs.nth(119).scrollIntoViewIfNeeded();
  const target = discs.nth(145);
  const path = await target.getAttribute('href');
  await target.press('Enter');
  const back = page.locator('a[data-back]');
  await back.waitFor();
  await back.click();
  await page.waitForFunction(p => document.activeElement.getAttribute('href') === p, path);
  const pos = await page.locator('#lib-items a:focus').boundingBox();
  assert.ok(pos && pos.y > 0 && pos.y + pos.height <= 760);
  await page.evaluate(() => window.scrollTo(0,0)); // (the games above come as you reach them)
  await discs.nth(239).waitFor({state:'attached'});
  const links = await discs.evaluateAll(all => all.map(a=>a.href));
  assert.equal(new Set(links).size,links.length);
  await page.getByRole('searchbox',{name:'Search library'}).fill('');
  const shelf = page.getByRole('region',{name:'Playing',exact:true});
  await shelf.locator('.hs-next:not([disabled])').waitFor({state:'attached'});
  const choice = shelf.getByRole('link').nth(10);
  const href = await choice.getAttribute('href');
  await choice.press('Enter');
  await back.waitFor();
  await page.goBack();
  await page.waitForFunction(p => document.activeElement.closest('[data-shelf]') && document.activeElement.getAttribute('href')===p,href);
  await page.goto(app.origin + '/');
  await page.goto(app.origin + path);
  await back.click();
  await page.waitForURL(app.origin + '/library');
  assert.deepEqual(rec.pageErrors,[]);
});

for (const [runtime, width, mode] of [['ios', 375, 'device'], ['server', 393, 'server'], ['server', 375, 'browser']]) {
  test(mode + ' • reconnect during a game search keeps the text, cursor and results', UI, async t => {
    const h = await start(t, runtime, width);
    const { app, page, rec } = h;
    if (mode !== 'browser') {
      await page.addInitScript(m => { window.vestigoApp = { mode: m, haptic() {}, nav() {}, openSettings() {} }; }, mode);
    }
    for (const title of ['Hades', 'Celeste']) await app.ok('/games', { method: 'POST', body: { title } });
    await openLibrary(h);
    const field = page.getByRole('searchbox', { name: 'Search library' });
    await page.locator('#lib-count').filter({ hasText: /^2 games/ }).waitFor();
    await field.tap();
    // Both events in one task, strictly before the debounced input handler can run.
    const editing = await field.evaluate(el => {
      el.value = 'Hades';
      el.setSelectionRange(2, 2);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      window.dispatchEvent(new Event('online'));
      return document.activeElement === el && el === document.querySelector('#view #lib-q');
    });
    assert.equal(editing, true, 'keep the existing input and keyboard session');
    await page.locator('#lib-count').filter({ hasText: /^1 game ·/ }).waitFor();
    assert.equal(await field.inputValue(), 'Hades');
    assert.equal(await field.evaluate(el => el.selectionStart), 2);
    assert.equal(new URL(page.url()).searchParams.get('q'), 'Hades');
    assert.equal(await page.locator('#lib-items a[data-link]').count(), 1);
    assert.match(await page.locator('#lib-items').innerText(), /Hades/);
    // Dismiss the keyboard immediately after clearing a previous search.
    await field.evaluate(el => {
      el.value = '';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.blur();
      window.dispatchEvent(new Event('online'));
    });
    await page.locator('#lib-count').filter({ hasText: /^2 games/ }).waitFor();
    assert.equal(await field.inputValue(), '');
    assert.equal(new URL(page.url()).searchParams.has('q'), false);
    assert.deepEqual(rec.pageErrors, []);
  });
}
