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
  ['fix my hours','Library review','/librarian/review'],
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
  await page.getByText(/Year unknown · No hours added/).waitFor();
  await page.getByRole('button',{name:'Back',exact:true}).last().click();
  await game.getByRole('button',{name:/Around launch/}).click();
  await page.getByRole('button',{name:'Review 1 game'}).click();
  await page.getByText(/Beaten · 1996 · No hours added/).waitFor();
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM games').get().n,0);
  await page.getByRole('button',{name:'Save 1 game'}).click();
  await page.getByRole('heading',{name:'Librarian',exact:true}).waitFor();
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
  await result.filter({hasText:local ? 'managed on your Vestigo server' : 'Settings: API tokens'}).waitFor();
  assert.equal(await result.filter({hasText:'Settings: API tokens'}).count(),local ? 0 : 1);
});
