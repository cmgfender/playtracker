// Households with a screen reader and a keyboard: each step says its name, buttons say whose they are, focus is never lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, skipReason, startApp, openPage } from './helpers/ui-e2e-harness.js';

test('Household • every step is named, its buttons say whose they are and focus stays in place', {skip:skipReason || false,timeout:60000}, async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vestigo-hh-names-'));
  const server=await startApp({dbFile:path.join(dir,'library.db'),password:'home server'});
  t.after(()=>{server.close(); fs.rmSync(dir,{recursive:true,force:true});});
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const {page}=await openPage(browser,server.origin,{reducedMotion:'reduce'});
  const {page:kid}=await openPage(browser,server.origin,{reducedMotion:'reduce'});
  for (const p of [page,kid]) p.setDefaultTimeout(7500);
  const press=(host,name)=>host.getByRole('button',{name,exact:true}).first().click();
  const dialog=page.locator('dialog[open]');
  const described=el=>el.evaluate(x=>(x.getAttribute('aria-describedby') || '').split(' ').map(id=>document.getElementById(id)?.textContent || '').join(' '));
  const at=p=>p.evaluate(()=>document.activeElement.textContent.trim());

  await page.goto(server.origin+'/settings#household');
  await page.locator('#login-password').fill('home server');
  await page.locator('#login-form button').click();
  await press(page,'Set up household');
  await dialog.getByLabel('Household name').fill('The Back Row');
  await dialog.locator('[name=name]').fill('Alex');
  await dialog.locator('[name=current]').fill('home server');
  await dialog.locator('[name=password]').fill('Private example');
  await press(dialog,'Set up household');
  const code=(await dialog.locator('.hh-code').innerText()).trim();
  assert.ok((await described(dialog)).includes(code),'the recovery code is read when its dialog opens');
  await press(dialog,'I’ve saved it');

  const links={};
  for (const [name,role] of [['Robin','Member'],['Sam','Child']]) {
    await press(page,'Add member');
    await dialog.locator('[name=name]').fill(name);
    await dialog.locator('[name=role]').selectOption(role);
    await dialog.locator('[name=method]').selectOption('Invite a device');
    await press(dialog,'Continue');
    links[name]=await dialog.getByLabel('Private link').inputValue();
    await press(dialog,'Done');
    await dialog.waitFor({state:'detached'});
  }
  const rows=page.locator('#household [data-hh=manage]');
  await rows.nth(1).waitFor();
  assert.deepEqual(await Promise.all([0,1].map(i=>described(rows.nth(i)))),['Robin','Sam']);

  // Joining: the step has a title and its form a name.
  await kid.goto(links.Sam);
  await kid.locator('[name=password]').waitFor();
  assert.equal(await kid.title(),'Join this household · Vestigo');
  assert.equal(await kid.locator('form').evaluate(f=>document.getElementById(f.getAttribute('aria-labelledby')).textContent),'Join this household');
  await kid.locator('[name=password]').fill('Sam’s example');
  await press(kid,'Join household');
  await press(kid,'I’ve saved it');
  await kid.getByRole('heading',{name:'Sam’s games'}).waitFor();

  // The owner approves two games, which the child adds: each button says its game, and focus outlives the redraws.
  await page.evaluate(async ()=>{
    const st=await (await fetch('/api/v1/auth/status')).json();
    for (const title of ['Hades','Tunic']) {
      const r=await fetch('/api/v1/games',{method:'POST',headers:{'X-Vestigo-Device':st.household.device,'Content-Type':'application/json'},body:JSON.stringify({title})});
      if (!r.ok) throw new Error('Setup game failed');
    }
  });
  await page.reload();
  for (const title of ['Hades','Tunic']) {
    await press(page,'Share with household');
    await dialog.locator('select[name=game]').selectOption({label:title});
    await dialog.locator('select[name=recipient]').selectOption({label:'Sam · approve title only'});
    await press(dialog,'Share');
    await dialog.waitFor({state:'detached'});
  }
  await kid.reload();
  for (const left of [1,0]) {
    const add=kid.getByRole('button',{name:'Add game',exact:true});
    await add.first().waitFor();
    await add.first().focus();
    await kid.keyboard.press('Enter');
    await kid.waitForFunction(n=>document.querySelectorAll('#hh-games [data-hh=play]').length===2-n && document.querySelectorAll('[data-hh=save]').length===n,left);
  }
  const plays=kid.locator('#hh-games [data-hh=play]');
  assert.deepEqual((await Promise.all([0,1].map(i=>described(plays.nth(i))))).sort(),['Hades','Tunic']);
  assert.equal(await kid.locator('#hh-games[aria-live], #hh-games [role=status]').count(),0,'a list of games is not read out whole');
  const game=await described(plays.nth(1));
  await plays.nth(1).focus();
  await kid.keyboard.press('Enter');
  await kid.getByLabel('Minutes played').fill('20');
  await kid.keyboard.press('Enter');
  await kid.getByText('20 min',{exact:true}).waitFor();
  assert.equal(await described(kid.locator(':focus')),game,'back on the same game’s button, wherever it moved in the list');

  // A link that no longer works starts at its heading, so the reason is what is read next.
  await kid.goto('about:blank');
  await kid.goto(links.Sam);
  await kid.getByRole('heading',{name:'Invitation unavailable'}).waitFor();
  assert.equal(await at(kid),'Invitation unavailable');
  assert.equal(await kid.title(),'Invitation unavailable · Vestigo');
});
