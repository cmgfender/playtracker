import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason, PHONE } from './helpers/ui-e2e-harness.js';

const ui = { skip:skipReason || false, timeout:60000 };
async function open(t, options = {}) {
  const guard = installFetchGuard();
  t.after(() => guard.restore());
  const server = await startApp();
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const h = await openPage(browser,server.origin,options);
  t.after(() => h.close());
  h.page.setDefaultTimeout(7000);
  const visit = async path => {
    await h.page.goto(server.origin+path);
    await waitView(h.page);
  };
  return {page:h.page,server,visit,errors:h.rec.pageErrors};
}

test('on a phone every riddle is reachable without giving away the answer', ui, async t => {
  const {page,visit,errors} = await open(t,{viewport:PHONE,reducedMotion:'reduce'});
  await visit('/milestones');
  await page.locator('.sc-door').click();
  const cards = page.locator('[data-card]');
  await cards.first().waitFor();
  assert.equal(await cards.count(),6);
  assert.equal(await page.locator('.sc-award').count(),0);
  assert.equal(await page.locator('.sc-clue').count(),0);
  const card = cards.first();
  await card.focus();
  await page.keyboard.press('Enter');
  const riddle = await card.locator('.sc-clue').innerText();
  await page.keyboard.press('Space');
  assert.notEqual(await card.locator('.sc-clue').innerText(),riddle);
  await page.keyboard.press('Enter');
  assert.equal(await card.locator('.sc-clue').count(),0);
  const theme = name => page.locator(`[data-sc-theme="${name}"]`);
  assert.equal(await page.locator('[data-sc-theme]').count(),21);
  const expected = [['Clock',23],['Stopwatch',26],['Rituals',22],['Credits',25],['100%',21],['Variety',19],['Wordplay',21],['Title pairs',30],['Calendar',27],['Expert',38],
    ['Sagas',60],['Unlocks',50],['Perfect timing',40],['Scavenger hunts',25],['Release dates',20],['Hardware',15],
    ['Crossovers',34],['Treasure maps',30],['Strange dates',30],['Dares',24],['Devotion',23]];
  for (const [name,n] of expected) {
    await theme(name).click();
    assert.equal(await page.locator('[data-sc-theme][aria-pressed=true]').count(),1);
    assert.equal(await theme(name).locator('circle').count(),n);
    assert.match(await page.locator('.sc-score').innerText(),new RegExp('0 of '+n+' found'));
    assert.equal(await cards.count(),6);
    assert.match(await card.getAttribute('aria-label'),new RegExp(name));
  }
  // pressed again, the whole deck is back
  await theme('Devotion').click();
  assert.equal(await page.locator('[data-sc-theme][aria-pressed=true]').count(),0);
  // rarity narrows a theme, and an empty pair says so
  await theme('Calendar').click();
  await page.locator('[data-sc-rarity=rare]').click();
  assert.match(await page.locator('.sc-score').innerText(),/0 of 1 found in Rare Calendar/);
  assert.match(await page.locator('[data-sc-said][role=status]').textContent(),/0 of 1 found in Rare Calendar/,'said aloud too');
  assert.match(await card.getAttribute('aria-label'),/Rare/);
  await page.locator('[data-sc-rarity=legendary]').click();
  assert.equal(await cards.count(),0);
  assert.match(await page.locator('.sc-none').innerText(),/no Legendary Calendar cards/);
  assert.match(await page.locator('[data-sc-said][role=status]').textContent(),/no Legendary Calendar cards/);
  await page.locator('[data-sc-rarity=legendary]').click();
  await theme('Calendar').click();
  const total = expected.reduce((sum, [,n]) => sum+n, 0);
  assert.equal(total,603);
  const hands = Math.ceil(total / 6);
  const seen = new Set();
  for (let i=0; i<hands; i++) {
    for (const id of await cards.evaluateAll(el => el.map(x => x.dataset.card))) seen.add(id);
    assert.equal(seen.size, Math.min(total, (i+1)*6), 'shuffle reveals every unseen clue before repeating one');
    if (i+1 < hands) {
      await card.click();
      await page.locator('[data-sc-deal]').click();
      assert.equal(await page.locator('.sc-clue').count(),0);
      assert.equal(await page.locator('[data-card]:focus').count(),1);
    }
  }
  assert.equal(seen.size,total);
  const more = page.locator('[data-sc-more]');
  for (let i=1; i<hands; i++) {
    if (i === hands-1) assert.match(await more.innerText(),new RegExp('Show '+(total-(hands-1)*6)+' more'));
    await more.click();
  }
  assert.equal(await cards.count(),total);
  assert.equal(await cards.evaluateAll(list => new Set(list.map(c => c.dataset.card)).size),total);
  assert.equal(await more.isVisible(),false);
  assert.equal(await page.locator('[data-card]:focus').count(),1);
  await page.locator('.sc-back').click();
  await page.locator('.sc-door').waitFor();
  assert.deepEqual(errors,[]);
});

test('found cards link to the right game, preserve filters and fit narrow screens with large text', ui, async t => {
  const {page,visit,server,errors} = await open(t,{viewport:{width:340,height:750},colorScheme:'light',phone:true});
  const title = 'Moon & Star <Edition> ' + 'Quest'.repeat(18);
  const {id} = await server.ok('/games',{method:'POST',body:{title}});
  await server.ok('/sessions',{method:'POST',body:{game_id:id,date:'2024-02-29',minutes:75}});
  await visit('/milestones?show=all');
  await page.locator('.sc-door').click();
  const game = page.locator('.sc-award a').first();
  await game.waitFor();
  assert.equal(await game.getAttribute('href'),'/game/'+id);
  assert.equal(await game.locator(':scope > span').textContent(),title);
  assert.match(await page.locator('.sc-award').first().innerText(),/2024/);
  await page.evaluate(() => { document.documentElement.style.fontSize = '24px'; document.documentElement.classList.add('big-type'); });
  await page.locator('[data-sc-jump]').click();
  assert.equal(await page.locator('.sc-bar h2:focus').count(),1);
  await page.locator('[data-card]').first().click({clickCount:2});
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1));
  assert.match(await page.locator('.sc-back').getAttribute('href'),/show=all/);
  await game.click();
  await page.locator('#g-more').waitFor();
  assert.equal(new URL(page.url()).pathname,'/game/'+id);
  assert.deepEqual(errors,[]);
});

test('an older server leaves the original Trophy case available and a retry can recover', ui, async t => {
  const {page,visit,errors} = await open(t);
  await page.route('**/stats/secret-trophies',r => r.fulfill({status:404,json:{error:'Unavailable'}}),{times:1});
  await visit('/milestones?view=secrets');
  assert.match(await page.locator('#view [role=alert]').innerText(),/Update/);
  assert.equal(await page.locator('.sc-back').getAttribute('href'),'/milestones');
  await page.locator('[data-sc-retry]').click();
  await page.locator('[data-sc-deck]').waitFor();
  assert.deepEqual(errors,[]);
});

test('a full collection can be browsed by theme and expanded with the keyboard', ui, async t => {
  const {page,visit,errors} = await open(t,{viewport:PHONE});
  const themes = ['Clock','Calendar','100%'];
  await page.route('**/stats/secret-trophies', r => r.fulfill({json:{
    hints:[], found:Array.from({length:100},(_,i) => ({
      theme:themes[i%3], id:'card'+i, name:'Discovery '+i, day:'2024-04-03', note:'A timed game.',
      games:[{id:1+i,title:'Game '+i}]
    }))
  }}));
  await visit('/milestones?view=secrets');
  const cards = page.locator('.sc-award');
  const more = page.locator('[data-sc-older]');
  assert.equal(await cards.count(),6);
  assert.equal(await page.locator('[data-card],[data-sc-jump]').count(),0);
  await more.focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.sc-award a:focus').getAttribute('href'),'/game/7');
  for (let i=1;i<16;i++) await more.click();
  assert.equal(await cards.count(),100);
  assert.equal(await more.isVisible(),false);
  await page.locator('[data-sc-theme="Calendar"]').click();
  assert.match(await page.locator('.sc-score').innerText(),/33 of 33/);
  assert.equal(await cards.count(),6);
  assert.equal(await cards.first().locator('a').getAttribute('href'),'/game/2');
  assert.deepEqual(errors,[]);
});

test('a theme keeps its name on one line on the narrowest phone', ui, async t => {
  const {page,visit} = await open(t,{viewport:PHONE});
  for (const width of [320,375,393]) {
    await page.setViewportSize({width,height:700});
    await visit('/milestones?view=secrets');
    await page.locator('.sc-tile').first().waitFor();
    // Two words may take two lines. One word never does.
    const broken = await page.locator('.sc-tile b').evaluateAll(all => all.filter(b => !b.textContent.includes(' ') && b.getClientRects().length && b.offsetHeight > 1.8 * parseFloat(getComputedStyle(b).fontSize)).map(b => b.textContent));
    assert.deepEqual(broken,[],width+' px');
  }
});

test('the page goes by its own name, and the app shows one Back, to the Trophy case', ui, async t => {
  const {page,server,visit,errors} = await open(t,{viewport:PHONE});
  await visit('/milestones?view=secrets');
  assert.match(await page.title(),/^Secret trophies/);
  assert.equal((await page.locator('.sc-back').innerText()).trim(),'Trophy case');
  await page.addInitScript(() => { window.vestigoApp = { mode:'server', share() {}, haptic() {}, nav() {} }; });
  // opened with nothing behind it, as after a reload
  await page.evaluate(() => history.replaceState(null,''));
  await page.goto(server.origin+'/milestones?view=secrets');
  await waitView(page);
  assert.equal(await page.locator('.top-title').textContent(),'Secret trophies');
  assert.equal(await page.locator('#view .subnav').count(),0);
  assert.equal(await page.locator('.sc-back').isVisible(),false);
  await page.locator('.top-back').click();
  await page.locator('.sc-door').waitFor();
  assert.equal(await page.locator('.top-title').textContent(),'Trophy case');
  assert.equal(await page.locator('.top-back').isVisible(),false);
  assert.deepEqual(errors,[]);
});

test('a hunt that ends with a shelf of games stays the size of a card, and Expert cards stand out', ui, async t => {
  const {page,visit,errors} = await open(t,{viewport:PHONE});
  await page.route('**/stats/secret-trophies', r => r.fulfill({json:{ hints:[], found:[{
    theme:'Expert', rarity:'legendary', id:'abcShelf', name:'The whole alphabet', day:'2024-04-03', since:'2020-01-01', note:'Z was the last letter.',
    games:Array.from({length:26},(_,i) => ({id:1+i,title:'Game '+i}))
  }] }}));
  await visit('/milestones?view=secrets');
  const links = page.locator('.sc-award a');
  assert.equal(await links.count(),26);
  assert.equal(await links.nth(2).isVisible(),true);
  assert.equal(await links.nth(3).isVisible(),false);
  await page.locator('.sc-rest summary').click();
  assert.equal(await links.nth(25).isVisible(),true);
  assert.equal(await page.locator('.sc-award[data-rarity=legendary] .sc-gems .on').count(),5);
  assert.equal(await page.locator('.sc-tile .on').count(),1);
  assert.deepEqual(errors,[]);
});

test('the phone leaves hidden themes out of secret trophies and their help', ui, async t => {
  const { page, server, visit, errors } = await open(t,{viewport:PHONE,reducedMotion:'reduce'});
  const hide = hide_info => server.ok('/settings', { method:'PUT', body:{hide_info} });
  await hide('achievements,devices');
  await visit('/milestones?view=secrets');
  await page.locator('[data-sc-theme="Calendar"]').waitFor();
  for (const name of ['Sagas','Crossovers','Unlocks','Hardware']) {
    assert.equal(await page.locator(`[data-sc-theme="${name}"]`).count(),0);
  }
  assert.doesNotMatch(await page.locator('.sc-how').textContent(),/Sagas|Unlocks|Hardware/);
  await hide('');
  await visit('/milestones?view=secrets');
  await page.locator('[data-sc-theme="Unlocks"]').waitFor();
  assert.equal(await page.locator('[data-sc-theme="Hardware"]').count(),1);
  assert.deepEqual(errors,[]);
});
