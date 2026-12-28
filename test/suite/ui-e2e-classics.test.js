import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, PHONE, skipReason, invariantViolations } from './helpers/ui-e2e-harness.js';

for (const runtime of ['server', 'ios']) {
  test('Librarian browses missing classics and reviews before saving on ' + runtime, {skip: skipReason || false}, async t => {
    const guard = installFetchGuard();
    t.after(() => guard.restore());
    const dir = mkdtempSync(join(tmpdir(), 'vestigo-shelf-'));
    t.after(() => rmSync(dir, {force:true,recursive:true}));
    const s = await startApp({runtime, dbFile:join(dir, 'library.db')});
    t.after(() => s.close());
    const browser = await chromium.launch();
    t.after(() => browser.close());
    await s.ok('/games', {method:'POST', body:{title:'Mario Kart 64'}});
    const {page, rec} = await openPage(browser, s.origin, {viewport:runtime === 'ios' ? PHONE : {width:1280,height:850}});
    page.setDefaultTimeout(7000);
    await page.goto(s.origin + '/librarian');
    await waitView(page);
    const count = () => s.db.prepare('SELECT COUNT(*) n FROM games').get().n;
    await page.locator('#lr-remember').click();
    const sheet = page.locator('#view .memories');
    const game = title => sheet.getByRole('article', {name:title, exact:true});
    const mario = game('Super Mario 64');
    await mario.waitFor();
    assert.equal(await game('Mario Kart 64').count(), 0);
    assert.equal(await sheet.evaluate(m => m.scrollWidth <= m.clientWidth + 1), true);
    for (const [name,title] of [['PS1','PlayStation (PS1)'],['PS2','PlayStation 2'],['PS3','PlayStation 3'],['N64','Nintendo 64']]) {
      await sheet.getByRole('button',{name,exact:true}).click();
      assert.equal(await sheet.locator('.mem-heading h2').innerText(),title);
      assert.ok(await sheet.locator('article').count() > 0);
    }
    const restore = sheet.locator('[data-restore]');
    await mario.locator('[data-skip]').click();
    assert.equal(await mario.count(),0);
    assert.equal(await restore.innerText(),'Show skipped (1)');
    await sheet.getByRole('button',{name:'PS2',exact:true}).click();
    assert.equal(await restore.isVisible(),false);
    const psGame = sheet.locator('article').first();
    await psGame.locator('[data-skip]').click();
    await restore.click();
    await sheet.getByRole('button',{name:'N64',exact:true}).click();
    assert.equal(await mario.count(),0);
    await restore.click();
    assert.equal(await mario.count(),1);
    if (runtime === 'ios') {
      const original = page.viewportSize();
      await page.setViewportSize({width:320,height:640});
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      assert.equal(await sheet.evaluate(m => m.scrollWidth <= m.clientWidth + 1),true);
      await page.evaluate(() => { document.documentElement.style.removeProperty('font-size'); });
      await page.setViewportSize(original);
    }
    await sheet.locator('.mem-retro summary').click();
    await sheet.locator('input[type=file]').setInputFiles({
      name:'progress.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify({Results:[
        {Title:'Super Mario 64', ConsoleName:'Nintendo 64', NumAwarded:3, HighestAwardKind:'beaten-hardcore'}
      ]}))
    });
    await mario.getByText('Beaten on RetroAchievements').waitFor();
    assert.equal(await sheet.locator('[data-go]').isDisabled(), true);
    await mario.getByText('Beat it',{exact:true}).click();
    const bounds = await mario.evaluate(card => ({
      edit:card.querySelector('.mem-edit').getBoundingClientRect().bottom,
      tray:document.querySelector('.mem-tray').getBoundingClientRect().top,
    }));
    assert.ok(bounds.edit <= bounds.tray, JSON.stringify(bounds));
    await mario.locator('.mem-details summary').click();
    assert.equal(await mario.locator('[data-when]').inputValue(),'');
    assert.equal(await mario.locator('[data-launch]').count(),0);
    await mario.locator('[data-when]').selectOption({label:'When it came out'});
    assert.equal(await mario.locator('[data-when]').inputValue(),'1996');
    assert.equal(await mario.locator('[data-hours]').inputValue(),'');
    assert.equal(await mario.locator('.mem-window').innerText(),'Saved under 1996. No hours added.');
    const finish = mario.getByLabel('I beat it in 1996');
    assert.equal(await finish.isChecked(),false);
    await finish.check();
    await sheet.getByRole('button',{name:'GameCube',exact:true}).click();
    await sheet.locator('#mem-era').selectOption('2002');
    const prime = game('Metroid Prime');
    await prime.getByText('Played',{exact:true}).click();
    await prime.locator('.mem-details summary').click();
    await prime.locator('[data-hours]').fill('13.5');
    await prime.locator('[data-when]').selectOption('2004');
    await sheet.getByText('Review 2 games').click();
    await sheet.getByText('Check your memories').waitFor();
    assert.match(await sheet.locator('.mem-review').innerText(), /You beat it in 1996\.\s*1996 · No hours added/);
    assert.equal(count(), 1);
    await sheet.getByText('Back',{exact:true}).click();
    assert.equal(await sheet.locator('#mem-era').inputValue(), '2002');
    assert.equal(await prime.locator('[data-when]').inputValue(), '2004');
    assert.equal(await prime.locator('[data-hours]').inputValue(), '13.5');
    await sheet.getByText('Review 2 games').click();
    await sheet.getByText('Save 2 games').click();
    await sheet.waitFor({state:'detached'});
    assert.equal(count(), 3);
    assert.equal(s.db.prepare("SELECT beaten_on FROM games WHERE title = 'Super Mario 64'").get().beaten_on, '1996');
    assert.equal(s.db.prepare("SELECT SUM(playtime_min) n FROM entries WHERE platform='gamecube'").get().n, 810);
    await page.locator('#lr-remember').click();
    await sheet.locator('.mem-list').waitFor();
    assert.equal(await mario.count(), 0);
    assert.deepEqual(invariantViolations(s.db), []);
    assert.deepEqual(rec.pageErrors, []);
    assert.deepEqual(rec.consoleErrors, []);
  });
}

test('Librarian keeps the next date after answering and invalidates a preview edited in flight',{skip:skipReason || false},async t => {
  const s = await startApp();
  t.after(() => s.close());
  const games = Array.from({length:36}, (_,i) => ({title:'Date fixture '+i,platform:'steam',playtime_minutes:1200+i}));
  await s.ok('/import',{method:'POST',body:{games}});
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const {page,rec} = await openPage(browser,s.origin,{viewport:PHONE});
  page.setDefaultTimeout(6500);
  await page.goto(s.origin + '/history');
  await waitView(page);
  assert.equal(new URL(page.url()).pathname,'/librarian/dates');
  const first = page.locator('#hist-list .hist-row').first();
  await first.locator('[data-more]').click();
  await first.locator('[data-undated]').click();
  await page.locator('.hist-row[data-done]').waitFor();
  await page.locator('#hist-more').click();
  await page.locator('#hist-more').waitFor({state:'detached'});
  const ids = await page.locator('#hist-list .hist-row').evaluateAll(rows => rows.map(row => row.dataset.entry));
  assert.equal(new Set(ids).size,36);
  await page.locator('[data-tool=add]').click();
  const input = page.locator('#played-before [name=title]').first();
  await input.fill('Test Play');
  let resume;
  const pause = new Promise(resolve => { resume = resolve; });
  await page.route('**/playthroughs/bulk?dry_run=true',async route => {
    const response = await route.fetch();
    await pause;
    await route.fulfill({response});
  },{times:1});
  const sent = page.waitForRequest(r => r.url().includes('playthroughs/bulk?dry_run=true'));
  await page.locator('#ptb-preview').click();
  await sent;
  await input.fill('Revised Play');
  const arrived = page.waitForResponse(r => r.url().includes('playthroughs/bulk?dry_run=true'));
  resume();
  await arrived;
  await page.locator('[data-tool=dates]').click();
  await page.locator('[data-tool=add]').click();
  assert.equal(await input.inputValue(),'Revised Play');
  assert.equal(await page.locator('#ptb-save').isDisabled(),true);
  await page.locator('#ptb-preview').click();
  await page.locator('#ptb-save:enabled').waitFor();
  await page.goto(s.origin + '/librarian/dates?add=1&system=ps2');
  await waitView(page);
  await page.waitForFunction(() => document.querySelector('#played-before [name=on]')?.value === 'PlayStation 2');
  assert.deepEqual(rec.pageErrors,[]);
});

test('A delayed PlayStation result cannot replace the current system or discard selections',{skip:skipReason || false},async t => {
  const s = await startApp();
  t.after(() => s.close());
  s.app.igdb.configured = () => true;
  s.app.igdb.query = async () => [];
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const {page,rec} = await openPage(browser,s.origin,{viewport:PHONE});
  page.setDefaultTimeout(6500);
  let release;
  const pause = new Promise(resolve => { release = resolve; });
  await page.route('**/librarian/discover?**',async route => {
    const platform = new URL(route.request().url()).searchParams.get('platform');
    if (platform === 'ps1') await pause;
    const item = {title:'Result on '+platform,year:2007,platform,aliases:[],igdb_id:123};
    await route.fulfill({json:{items:[item],more:false}});
  });
  await page.goto(s.origin + '/librarian/remember');
  await waitView(page);
  const requested = page.waitForRequest(r => r.url().includes('discover?platform=ps1'));
  await page.locator('[data-system=ps1]').click();
  await requested;
  await page.locator('[data-system=ps3]').click();
  const game = page.getByRole('article',{name:'Result on ps3'});
  await game.locator('[data-pick=played]').click();
  await game.locator('.mem-details summary').click();
  await game.locator('[data-hours]').fill('2.5');
  const arrived = page.waitForResponse(r => r.url().includes('discover?platform=ps1'));
  release();
  await arrived;
  await page.locator('[data-mem-back]').click();
  assert.equal(await game.locator('[data-hours]').inputValue(),'2.5');
  await page.locator('[data-mem-back]').click();
  assert.equal(await page.getByText('Result on ps1').count(),0);
  assert.deepEqual(rec.pageErrors,[]);
});
