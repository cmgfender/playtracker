import { mkdtempSync, rmSync, renameSync, copyFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, PHONE, skipReason, invariantViolations } from './helpers/ui-e2e-harness.js';

for (const runtime of ['server','ios']) {
  test('Librarian review and manual corrections on ' + runtime, { skip: skipReason || false }, async t => {
    const guard = installFetchGuard();
    t.after(() => guard.restore());
    const dir = mkdtempSync(join(tmpdir(),'vestigo-review-'));
    t.after(() => rmSync(dir,{force:true,recursive:true}));
    const s = await startApp({runtime,dbFile:join(dir,'library.db')});
    t.after(() => s.close());
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const post = (path,body) => s.ok(path,{method:'POST',body});
    await post('/import',{games:[
      {title:'Hades',platform:'steam',playtime_minutes:3840},
      {title:'Hades',platform:'switch',playtime_minutes:3840},
      {title:'Outer Wilds',platform:'steam',playtime_minutes:1410},
      {title:'Celeste',platform:'switch',playtime_minutes:1320},
      {title:'Hollow Knight',platform:'steam',playtime_minutes:4560},
    ]});
    const {page,rec} = await openPage(browser,s.origin,{viewport: runtime === 'ios' ? PHONE : {width:1280,height:850}});
    page.setDefaultTimeout(4500);
    await page.goto(s.origin + '/librarian');
    await waitView(page);
    const snap = async name => {
      if (process.env.LIBRARIAN_PREVIEWS) {
        await page.waitForTimeout(450);
        await page.screenshot({path:process.env.LIBRARIAN_PREVIEWS + '/' + runtime + '-' + name + '.png'});
      }
    };
    await page.locator('#lr-review').waitFor();
    assert.equal(await page.locator('.lr-destination').count(),6);
    await snap('home');
    await page.locator('#lr-duplicates').click();
    const overlaps = page.locator('[data-dup=hours]');
    assert.equal(await overlaps.locator('[data-exclude]').count(),0);
    await overlaps.locator('[data-compare]').click();
    await page.waitForSelector('#fx-go:enabled');
    const comparison = await page.locator('.modal').innerText();
    assert.match(comparison,/Keep Steam/);
    assert.match(comparison,/Keep Switch/);
    await page.keyboard.press('Escape');
    await page.locator('.modal').waitFor({state:'detached'});
    await page.locator('.lr-nav a[href="/librarian"]').click();
    await page.locator('#lr-review').click();
    const queue = page.locator('[data-state=open]'), optional = page.locator('[data-state=details]');
    await queue.waitFor(); // the click starts navigation before the review response arrives
    const priority = await page.locator('.lr-item').count();
    assert.ok(priority > 0);
    assert.ok((await page.locator('.lr-hero h2').innerText()).startsWith(priority + ' '));
    assert.equal(await queue.locator('span').innerText(),String(priority));
    assert.equal(await page.locator('.lr-tag').filter({hasText:'Details'}).count(),0);
    await optional.click();
    assert.equal(await optional.evaluate(b => document.activeElement === b),true);
    const detailCount = await page.locator('.lr-item').count();
    assert.ok(detailCount > 0);
    assert.equal(await optional.locator('span').innerText(),String(detailCount));
    const optionalTags = await page.locator('.lr-tag').allTextContents();
    assert.equal(optionalTags.filter(t => /Details · Optional/.test(t)).length,4);
    assert.equal(optionalTags.filter(t => /Dates · Optional/.test(t)).length,5);
    assert.equal(optionalTags.length,9);
    await queue.click();
    assert.equal(await queue.evaluate(b => document.activeElement === b),true);
    if (runtime === 'ios') assert.equal(await page.locator('#lr-search').isVisible(),false);
    await page.locator('#lr-filter').fill('missing-title-test');
    assert.equal(await page.locator('.lr-item').count(),0);
    await page.locator('#lr-filter').fill('');
    await snap('queue');
    await page.locator('.lr-explain summary').first().click();
    await page.locator('#lr-mark').click();
    assert.ok(await page.locator('#lr-new').isDisabled());
    await page.locator('#lr-points').click();
    // The iPhone sheet slides in again after saving. Wait for the actual
    // sheet, including the new copy, before aiming at a moving control.
    const settled = button => button.evaluate(async b => {
      await Promise.all(b.closest('.modal').getAnimations().map(a => a.finished));
    });
    const save = page.locator('#lr-save-copy');
    const saved = page.locator('.lr-line[data-kind="scheduled"] [data-preview]').first();
    await settled(save);
    await save.click();
    await settled(saved);
    // Hold one real comparison while the user closes the sheet.
    let resume;
    const holding = new Promise(resolve => { resume = resolve; });
    const previewURL = u => u.pathname.endsWith('/restore') && u.searchParams.get('dry_run') === 'true';
    await page.route(previewURL, async route => { await holding; await route.continue(); }, {times:1});
    let response;
    try {
      await saved.click();
      await page.locator('.modal[aria-busy="true"]').waitFor();
      assert.ok(await save.isDisabled());
      assert.equal(await page.locator('.modal [data-preview]:enabled').count(),0);
      await page.locator('.modal [data-close]').click();
      response = page.waitForResponse(r => previewURL(new URL(r.url())));
    } finally { resume(); }
    assert.ok((await response).ok());
    await page.locator('.modal').waitFor({state:'detached'});
    await page.locator('#lr-points').click();
    await settled(saved);
    await saved.click();
    // the server opens and compares a whole copy first: that can take a loaded machine a while. If it never
    // comes, say what was on the page instead
    await page.locator('#lr-restore').waitFor({timeout:15_000}).catch(async err => {
      const shown = await page.locator('.modal, #toasts .toast').allInnerTexts();
      throw new Error(`no comparison; on the page: ${JSON.stringify(shown)}; failed requests: ${JSON.stringify(rec.httpErrors)}`,{cause:err});
    });
    assert.ok(await page.locator('#lr-restore').isDisabled());
    const preview = page.locator('.lr-restore-preview');
    const hours = preview.getByRole('table',{name:'Library comparison'}).locator('tbody tr:last-child td');
    assert.deepEqual(await hours.allTextContents(),['249h 30m','249h 30m']);
    assert.match(await preview.locator('.lr-restore-notice').innerText(), /Recent fixes and current activity will be cleared/);
    await preview.locator('summary').click();
    assert.ok(await preview.locator('details p').isVisible());
    await page.locator('#lr-understand').check();
    await page.locator('#lr-restore').click();
    await page.getByText(/Library restored/).first().waitFor();
    // on a phone the message lies over the first Review button until it goes by itself
    await page.waitForFunction(() => !document.querySelector('#toasts .toast'),null,{timeout:15_000});
    await page.waitForSelector('[data-review]');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    // (on a slow machine the message is still over the button)
    await page.mouse.move(0, 0);
    await page.locator('.toast').first().waitFor({ state: 'detached' });
    await page.locator('[data-review]').first().click();
    await page.waitForSelector('#fx-go:enabled');
    await snap('review');
    await page.locator('#fx-go').click();
    await page.waitForFunction(() => !document.querySelector('.lr-sources'));
    await page.locator('[data-decide="later"]').first().click();
    await page.locator('[data-state=later]').filter({hasText:'1'}).click();
    await page.locator('[data-decide=open]').first().click();
    if (!await page.locator('#lr-search').isVisible()) await page.locator('.lr-aside summary').click();
    await page.locator('#lr-search').fill('Celeste');
    await page.locator('#lr-results button').first().click();
    await page.getByText('Correct hours',{exact:true}).first().click();
    await page.locator('#lr-hours').fill('18');
    await page.waitForSelector('#fx-go:enabled');
    await snap('hours');
    await page.locator('#fx-go').click();
    await page.waitForFunction(() => !document.querySelector('#fx-go'));
    assert.equal(s.db.prepare("SELECT playtime_min FROM entries WHERE title='Celeste'").get().playtime_min,1080);
    assert.deepEqual(invariantViolations(s.db),[]);
    await page.goto(s.origin + '/fixes');
    await waitView(page);
    await page.locator('#fix-search').fill('Celeste');
    await page.locator('#fix-log summary').first().click();
    assert.match(await page.locator('#fix-log').innerText(),/22h/);
    await page.locator('#fix-log [data-undo]').first().click();
    await page.waitForFunction(() => document.querySelector('#fix-log')?.textContent.includes('Redo'));
    assert.equal(s.db.prepare("SELECT playtime_min FROM entries WHERE title='Celeste'").get().playtime_min,1320);
    assert.deepEqual(rec.pageErrors,[]);
    assert.deepEqual(rec.consoleErrors,[]);
  });
}

for (const runtime of ['server','ios']) {
  test('Settings to restore points • '+runtime+' • distinguish two saves and recover a replaced selection',{skip:skipReason||false},async t=>{
    const guard=installFetchGuard();
    t.after(()=>guard.restore());
    const dir=mkdtempSync(join(tmpdir(),'restore-choice-'));
    t.after(()=>rmSync(dir,{force:true,recursive:true}));
    const s=await startApp({runtime,dbFile:join(dir,'library.db')});
    t.after(()=>s.close());
    await s.ok('/games',{method:'POST',body:{title:'Celeste',merge:false}});
    const at=new Date(1700000000000);
    for(let i=0;i<2;i++){
      const {name}=await s.ok('/backups',{method:'POST'});
      utimesSync(join(dir,'backups',name),at,at);
    }
    const [first]=(await s.ok('/backups')).files;
    const browser=await chromium.launch();
    t.after(()=>browser.close());
    const h=await openPage(browser,s.origin,{viewport:runtime==='ios'?{width:320,height:640}:{width:1220,height:840},reducedMotion:'reduce'});
    t.after(()=>h.close());
    const {page,rec}=h;
    page.setDefaultTimeout(7000);
    await page.goto(s.origin+'/settings#backups');
    await waitView(page);
    await page.locator('#bk-box').getByRole('link',{name:'Restore points'}).click();
    const choices=page.locator('[data-preview]');
    await choices.first().waitFor();
    assert.equal(await choices.count(),2);
    const titles=await choices.evaluateAll(bs=>bs.map(b=>b.getAttribute('aria-label')));
    assert.equal(new Set(titles).size,2);
    assert.ok(titles.every(n=>n.includes('2023') && n.includes('Library backup')));
    const file=join(dir,'backups',first.name);
    renameSync(file,file+'.old');
    copyFileSync(file+'.old',file);
    utimesSync(file,at,at);
    await choices.first().click();
    await page.getByText(/This backup changed/).first().waitFor();
    await choices.first().waitFor();
    assert.equal(await page.locator('#lr-restore').count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await choices.first().click();
    await page.locator('#lr-understand').check();
    await page.locator('#lr-restore').click();
    await page.getByText(/Library restored/).first().waitFor();
    await waitView(page);
    assert.equal(new URL(page.url()).searchParams.has('restore'),false);
    assert.equal(await page.locator('#lr-save-copy').count(),0);
    assert.deepEqual(rec.httpErrors,['409 POST /api/v1/backups/'+first.name+'/restore']);
    assert.deepEqual(rec.pageErrors,[]);
    assert.deepEqual(rec.external,[]);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
}
