import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, skipReason, startApp, openPage } from './helpers/ui-e2e-harness.js';

test('Household • switching to recovery preserves labels, clears secrets and accepts a pasted code', {skip:skipReason || false,timeout:45000}, async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vestigo-unlock-'));
  const server=await startApp({dbFile:path.join(dir,'library.db'),password:'home server'});
  t.after(()=>{ server.close(); fs.rmSync(dir,{recursive:true,force:true}); });
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const {page:owner}=await openPage(browser,server.origin);
  await owner.request.post(server.origin+'/api/v1/auth/login',{data:{password:'home server'}});
  const setup=await owner.request.post(server.origin+'/api/v1/household/setup',{
    headers:{'X-Vestigo-Household':'1'},data:{household:'Family',name:'Rae',current:'home server',password:'my owner pass'},
  });
  assert.equal(setup.status(),200);
  const {recovery}=await setup.json();
  const {page}=await openPage(browser,server.origin,{viewport:{width:360,height:800}});
  await page.goto(server.origin+'/');
  const field=name=>page.locator(`.hh-welcome [name=${name}]`);
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  assert.equal(await field('name').getAttribute('autocomplete'),'username');
  assert.equal(await field('password').getAttribute('autocomplete'),'current-password');
  await field('name').fill('Rae');
  await field('device').fill('Kitchen tablet');
  await field('password').fill('old example');
  await click('Forgot password?');
  assert.equal(await field('password').getAttribute('autocomplete'),'new-password');
  assert.equal(await field('password').inputValue(),'');
  await field('code').fill('discard me');
  await field('password').fill('also discard');
  await click('Use password');
  assert.equal(await field('password').inputValue(),'');
  assert.equal(await field('name').inputValue(),'Rae');
  assert.equal(await field('device').inputValue(),'Kitchen tablet');
  await click('Forgot password?');
  assert.equal(await field('code').inputValue(),'');
  await field('code').fill(' '+recovery+' ');
  await field('password').fill('a new password');
  await click('Reset password');
  await page.locator('dialog[open] .hh-code').waitFor();
  await click('I’ve saved it');
  await page.locator('.shell').waitFor();
});

test('Household • a phone joins, the tablet locks, each opens only their own games', {skip:skipReason || false, timeout:60000}, async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'vestigo-join-'));
  const server = await startApp({dbFile:path.join(dir,'library.db'),password:'home server'});
  t.after(()=>{server.close(); fs.rmSync(dir,{recursive:true,force:true});});
  const browser = await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const {page,rec} = await openPage(browser,server.origin, {serviceWorkers:'allow'});
  const {page:phone,rec:mobile,settle:phoneSettled} = await openPage(browser,server.origin, {viewport:{width:360,height:800}});
  const click = (host,name) => host.getByRole('button',{name,exact:true}).click();
  const dialog = page.locator('dialog[open]');
  const saved = 'I’ve saved it';
  const name = 'Alex';
  const personal = 'Private example';
  const title = 'Only Alex has this title';
  const show = async p => {
    p.setDefaultTimeout(7500);
    p.on('pageerror',e=>console.error('page exception',e.message));
  };
  await show(page);
  await show(phone);
  await page.goto(server.origin+'/settings#household');
  await page.locator('#login-password').fill('home server');
  await page.locator('#login-form button').click();
  await page.locator('#household').waitFor();
  // Household startup imports the access guide, even with no internet.
  await page.waitForFunction(async () => !('serviceWorker' in navigator) ||
    !!await caches.match('/household-access.js'));
  await page.evaluate(async title=>{
    const r=await fetch('/api/v1/games',{method:'POST',body:JSON.stringify({title}),headers:{'Content-Type':'application/json'}});
    if (!r.ok) throw new Error('Could not add solo game.');
  },title);
  await click(page,'Set up household');
  await dialog.getByLabel('Household name').fill('The Back Row');
  await dialog.locator('[name=name]').fill(name);
  assert.equal(await dialog.locator('[name=current]').getAttribute('maxlength'),'1024');
  await dialog.locator('[name=current]').fill('home server');
  await dialog.locator('[name=password]').fill(personal);
  await click(dialog,'Set up household');
  await click(dialog,saved);
  await click(page,'Add member');
  await dialog.locator('[name=name]').fill('Sam');
  await dialog.locator('[name=method]').selectOption({label:'Invite a device'});
  await click(dialog,'Continue');
  const link = await dialog.getByLabel('Private link').inputValue();
  assert.ok(link.startsWith(server.origin+'/#join='));
  await phone.route('**/auth/status',route=>route.abort(),{times:1});
  await phone.route('**/household/inspect',route=>route.abort(),{times:1});
  await phone.goto(link);
  await phone.getByText(/Server unavailable. Reconnect/).waitFor();
  await click(phone,'Try again');
  await phone.getByRole('heading',{name:'Server unavailable'}).waitFor();
  assert.equal(await phone.getByText(title).count(),0);
  await click(phone,'Try again');
  await phone.getByText(/The Back Row/).waitFor();
  await phone.locator('[name=password]').fill('Sam’s example');
  await click(phone,'Join household');
  await click(phone,saved);
  await phone.locator('.shell').waitFor();
  await phoneSettled();
  await phone.goto(server.origin+'/settings#household');
  await phone.locator('#household .hh-tabs').waitFor();
  await phone.locator('#household').getByText(/The Back Row · Connected to/).waitFor();
  assert.equal(await phone.getByRole('button',{name:'Add member'}).count(),0);
  assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await click(dialog,'Done');
  await click(page,'Switch member');
  await page.getByText('Who’s here?').waitFor();
  assert.equal(await page.getByText(title).count(),0);
  const began=Date.now();
  await click(page,'Sam, Ocean');
  assert.equal(await page.locator('.hh-welcome [name=password]').getAttribute('autocomplete'),'current-password');
  await page.locator('[name=password]').fill('Sam’s example');
  await click(page,'Unlock');
  await page.locator('.shell').waitFor();
  const games = p => p.evaluate(async ()=>(await (await fetch('/api/v1/games')).json()).items.map(g=>g.title));
  assert.deepEqual(await games(page),[]);
  t.diagnostic('Warm switch through personal library read '+(Date.now()-began)+' ms on loopback');
  await page.reload();
  await page.locator('.shell').waitFor();
  assert.equal(await page.getByText(title).count(),0);
  assert.deepEqual(await games(page),[]);
  await page.getByRole('button',{name:'Sam, account menu'}).first().click();
  await click(dialog,'Switch member');
  await click(page,'Alex, Violet');
  await page.locator('[name=password]').fill(personal);
  await click(page,'Unlock');
  await page.locator('.shell').waitFor();
  assert.deepEqual(await games(page),[title]);
  await page.goto(server.origin+'/settings#household');
  await click(page,'Devices');
  await click(page,'Revoke access');
  await phone.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await click(dialog,'Revoke access');
  await dialog.waitFor({state:'hidden'});
  await phone.evaluate(()=>{
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await phone.getByRole('heading',{name:'Unlock your library'}).waitFor();
  assert.deepEqual(rec.pageErrors,[]);
  assert.deepEqual(mobile.pageErrors,[]);
});

test('Household • settings search leads to your own password and recovery code, which can be changed', {skip:skipReason || false,timeout:60000}, async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vestigo-password-'));
  const server=await startApp({dbFile:path.join(dir,'library.db'),password:'home server'});
  const browser=await chromium.launch();
  t.after(async ()=>{await browser.close();server.close();fs.rmSync(dir,{recursive:true,force:true});});
  const {page,rec}=await openPage(browser,server.origin,{viewport:{width:320,height:640}});
  page.setDefaultTimeout(9000);
  const click=(host,name)=>host.getByRole('button',{name,exact:true}).click();
  const pop=page.locator('dialog[open]');
  await page.goto(server.origin+'/settings#household');
  await page.locator('#login-password').fill('home server');
  await page.locator('#login-form button').click();
  await click(page,'Set up household');
  for (const [name,value] of [['household','The Back Row'],['name','Alex'],['current','home server'],['password','Example personal']]) await pop.locator(`[name=${name}]`).fill(value);
  await click(pop,'Set up household');
  await click(pop,'I’ve saved it');
  await page.locator('#household .hh-tabs').waitFor();
  await page.goto(server.origin+'/settings');
  await page.locator('#set-q').fill('password');
  await page.locator('.set-hit',{hasText:'Your password and recovery code'}).click();
  await click(page,'Change password');
  await pop.locator('[name=current]').fill('Example personal');
  await pop.locator('[name=password]').fill('Another personal');
  await pop.locator('[name=again]').fill('Another persona');
  await click(pop,'Change password');
  await pop.getByText('The new passwords don’t match.').waitFor();
  await pop.locator('[name=again]').fill('Another personal');
  await pop.locator('[name=current]').fill('wrong one');
  await click(pop,'Change password');
  await pop.getByText('That isn’t your current personal password.').waitFor();
  await pop.locator('[name=current]').fill('Example personal');
  await click(pop,'Change password');
  await page.getByText('Password changed.').waitFor();
  await click(page,'New recovery code');
  await pop.locator('[name=current]').fill('Another personal');
  await click(pop,'Show new code');
  assert.match(await pop.locator('.hh-code').textContent(),/^[\w-]{24}$/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await click(pop,'I’ve saved it');
  await page.reload();
  await page.locator('#household .hh-tabs').waitFor();
  assert.deepEqual(rec.pageErrors,[]);
});

test('Household • on-device handoff, children see only approved games, and a second phone needs approval', {skip:skipReason || false,timeout:60000}, async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vestigo-child-'));
  const server=await startApp({dbFile:path.join(dir,'library.db'),password:'home server'});
  const browser=await chromium.launch();
  t.after(async ()=>{await browser.close();server.close();fs.rmSync(dir,{recursive:true,force:true});});
  const {page,rec}=await openPage(browser,server.origin,{viewport:{width:320,height:640}});
  const {page:phone,rec:other}=await openPage(browser,server.origin,{viewport:{width:390,height:844}});
  for (const p of [page,phone]) p.setDefaultTimeout(9000);
  const click=(host,name)=>host.getByRole('button',{name,exact:true}).click();
  const pop=page.locator('dialog[open]');
  await page.goto(server.origin+'/settings#household');
  await page.locator('#login-password').fill('home server');
  await page.locator('#login-form button').click();
  await click(page,'Set up household');
  await pop.getByLabel('Household name').fill('The Back Row');
  await pop.locator('[name=name]').fill('Alex');
  await pop.locator('[name=current]').fill('home server');
  await pop.locator('[name=password]').fill('Example personal');
  await click(pop,'Set up household');
  await click(pop,'I’ve saved it');
  await click(page,'Add member');
  await pop.locator('[name=name]').fill('Lee');
  await pop.locator('[name=role]').selectOption({label:'Child'});
  await click(pop,'Continue');
  await page.locator('.hh-welcome [name=password]').fill('Example child');
  await click(page,'Join household');
  await click(pop,'I’ve saved it');
  await page.getByRole('heading',{name:'Lee’s games'}).waitFor();
  assert.equal(await page.locator('#view,.side-nav').count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await click(page,'Switch member');
  await click(page,'Alex, Violet');
  await page.locator('.hh-welcome [name=password]').fill('Example personal');
  await click(page,'Unlock');
  await click(page,'Add your first game');
  await page.keyboard.press('Escape');
  await page.evaluate(async ()=>{
    const st = await (await fetch('/api/v1/auth/status')).json();
    for (const title of ['A family game','Adult private game']) {
      const response = await fetch('/api/v1/games',{method:'POST',headers:{'X-Vestigo-Device':st.household.device,'Content-Type':'application/json'},body:JSON.stringify({title})});
      if (!response.ok) throw new Error('Setup game failed');
    }
  });
  await page.goto(server.origin+'/settings#household');
  await click(page,'Share with household');
  await pop.locator('select[name=game]').selectOption({label:'A family game'});
  await pop.locator('select[name=recipient]').selectOption({label:'Lee · approve title only'});
  assert.equal(await pop.locator('.hh-preview-text').innerText(),'A family game');
  await click(pop,'Share');
  await click(page,'Manage');
  await click(pop,'Pair device');
  const link=await pop.getByLabel('Private link').inputValue();
  await click(pop,'Done');
  await phone.goto(link);
  await click(phone,'Pair device');
  const code=await phone.locator('.hh-code').innerText();
  await click(phone,'Check approval');
  await phone.getByText(/Waiting for approval/).waitFor();
  await click(page,'Invitations');
  await click(page,'Review');
  assert.equal(await pop.locator('.hh-code').innerText(),code);
  await click(pop,'Codes match');
  await pop.waitFor({state:'hidden'});
  await click(phone,'Check approval');
  await click(phone,'Add game');
  await click(phone,'Log play');
  await phone.getByLabel('Minutes played').fill('20');
  await click(phone,'Save play');
  await phone.getByText('20 min',{exact:true}).waitFor();
  await click(phone,'Privacy');
  await click(phone,'Request export');
  await phone.getByRole('button',{name:'Check approval'}).waitFor();
  await click(page,'Privacy');
  await click(page,'Approve export');
  await pop.locator('[name=current]').fill('Example personal');
  await click(pop,'Approve export');
  await pop.waitFor({state:'hidden'});
  await click(phone,'Check approval');
  const [download]=await Promise.all([phone.waitForEvent('download'),click(phone,'Download my library')]);
  const file=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
  assert.deepEqual(file.games.map(g=>g.title),['A family game']);
  assert.equal(JSON.stringify(file).includes('Adult private game'),false);
  await phone.getByRole('button',{name:'Request export'}).waitFor();
  await phone.goto(server.origin+'/accounts');
  await phone.getByRole('heading',{name:'Lee’s games'}).waitFor();
  assert.equal(await phone.getByText('Adult private game').count(),0);
  assert.equal(await phone.getByRole('button',{name:'Add member'}).count(),0);
  assert.deepEqual(rec.pageErrors,[]);
  assert.deepEqual(other.pageErrors,[]);
});

test('Household • a scanned pairing opens code review and a cancelled request clears the code', {skip:skipReason || false,timeout:35000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vestigo-review-pair-'));
  const server=await startApp({dbFile:path.join(dir,'library.db'),password:'solo example'});
  const browser=await chromium.launch();
  t.after(async ()=>{await browser.close();server.close();fs.rmSync(dir,{recursive:true,force:true});});
  const {page,rec}=await openPage(browser,server.origin,{viewport:{width:375,height:750}});
  const {page:phone,rec:other}=await openPage(browser,server.origin,{viewport:{width:320,height:640}});
  for (const p of [page,phone]) p.setDefaultTimeout(7000);
  const click=(p,name)=>p.getByRole('button',{name,exact:true}).click();
  const dialog=page.locator('dialog[open]');
  await page.request.post(server.origin+'/api/v1/auth/login',{data:{password:'solo example'}});
  const setup=await page.request.post(server.origin+'/api/v1/household/setup',{
    headers:{'X-Vestigo-Household':'1'},data:{household:'Game night',name:'Alex',current:'solo example',password:'my owner pass'},
  });
  assert.equal(setup.status(),200);
  await page.goto(server.origin+'/settings#household');
  await click(page,'Devices');
  await click(page,'Pair device');
  await phone.goto(await dialog.getByLabel('Private link').inputValue());
  await phone.locator('[name=device]').fill('Kitchen tablet');
  await click(phone,'Pair device');
  const code=await phone.locator('.hh-code').innerText();
  await dialog.getByRole('heading',{name:'Pair Kitchen tablet with Alex?'}).waitFor();
  assert.equal(await dialog.locator('.hh-code').innerText(),code);
  assert.equal(await dialog.getByLabel('Private link').count(),0);
  await click(phone,'Check approval');
  await phone.getByText(/Waiting for approval/).waitFor();
  await click(dialog,'Cancel');
  const row=page.locator('#household .hh-line').filter({hasText:'Kitchen tablet'});
  await click(row,'Cancel');
  await row.waitFor({state:'hidden'});
  await click(phone,'Check approval');
  await phone.getByRole('heading',{name:'Pairing ended'}).waitFor();
  assert.equal(await phone.locator('.hh-code').count(),0);
  assert.equal((await phone.request.get(server.origin+'/api/v1/games')).status(),401);
  await click(page,'Devices');
  await click(page,'Pair device');
  const {page:tablet,rec:last}=await openPage(browser,server.origin,{viewport:{width:320,height:640}});
  tablet.setDefaultTimeout(7000);
  await tablet.goto(await dialog.getByLabel('Private link').inputValue());
  await click(tablet,'Pair device');
  assert.equal(await tablet.locator('.hh-code').innerText(),await dialog.locator('.hh-code').innerText());
  await click(dialog,'Codes match');
  await dialog.waitFor({state:'hidden'});
  await click(tablet,'Check approval');
  await tablet.locator('.shell').waitFor();
  assert.deepEqual([...rec.pageErrors,...other.pageErrors,...last.pageErrors],[]);
});

test('Household • namesakes get distinct choices on a shared screen and private co-op invitations', {skip:skipReason || false,timeout:45000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vestigo-names-'));
  const server=await startApp({dbFile:path.join(dir,'library.db'),password:'solo example'});
  const browser=await chromium.launch();
  t.after(async ()=>{await browser.close();server.close();fs.rmSync(dir,{recursive:true,force:true});});
  const {page,rec}=await openPage(browser,server.origin,{viewport:{width:320,height:640}});
  page.setDefaultTimeout(5500);
  const devices=new Map();
  const call=async (client,route,data)=>{
    const res=await client.request.post(server.origin+'/api/v1/'+route,{
      data,headers:{'X-Vestigo-Household':'1',...devices.get(client)},
    });
    assert.equal(res.status(),200,route);
    const out=await res.json();
    if (out.device) devices.set(client,{'X-Vestigo-Device':out.device});
    return out;
  };
  const owner=(route,data)=>call(page,route,data);
  await owner('auth/login',{password:'solo example'});
  await owner('household/setup',{household:'Friday games',name:'Alex',current:'solo example',password:'my owner pass'});
  async function invite(password) {
    const other=await browser.newPage();
    const {token}=await owner('household/add',{name:'Sam',role:'Member',color:1});
    const {me}=await call(other,'household/accept',{token,password,device:'Phone'});
    return {other,me};
  }
  const ocean=await invite('first member pass');
  const violet=await invite('second member pass');
  const game=await owner('games',{title:'Bridge Club'});
  for (const minutes of [20,45]) await owner('sessions',{game_id:game.id,minutes,note:'Private play note'});
  await page.goto(server.origin+'/settings#household');
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('Share with household');
  const dialog=page.locator('dialog[open]');
  const recipients=dialog.locator('[name=recipient]');
  await recipients.waitFor();
  assert.deepEqual((await recipients.locator('option').allTextContents()).slice(1),['Sam · Ocean','Sam · Violet']);
  const submit=dialog.getByRole('button',{name:'Share',exact:true});
  await page.route('**/api/v1/sessions?game_id=*',route=>route.abort(),{times:1});
  await recipients.selectOption(ocean.me.id);
  await dialog.getByText(/Couldn’t load sessions/).waitFor();
  assert.equal(await submit.isDisabled(),true);
  await click('Try again');
  const sessions=dialog.locator('[name=session]');
  await sessions.waitFor();
  await recipients.selectOption(violet.me.id);
  await sessions.waitFor();
  const preview=dialog.locator('.hh-share-summary');
  for (const minutes of [20,45]) {
    const option=sessions.locator('option').filter({hasText:minutes+' min'});
    await sessions.selectOption(await option.getAttribute('value'));
    const summary=await preview.innerText();
    assert.ok(summary.includes('Sam · Violet') && summary.includes(minutes+' min'));
    assert.doesNotMatch(summary,/Private play note|Sam · Ocean/);
  }
  await click('Share');
  await dialog.waitFor({state:'hidden'});
  const offers=async p=>(await call(p,'household/view',{})).sharedGames;
  assert.deepEqual(await offers(ocean.other),[]);
  const [offer]=await offers(violet.other);
  assert.equal(offer.minutes,45);
  assert.doesNotMatch(JSON.stringify(offer),/Private play note/);
  await call(violet.other,'household/save',{offer:offer.id});
  await click('Switch member');
  await page.getByRole('heading',{name:'Who’s here?'}).waitFor();
  await page.addStyleTag({content:'html { font-size: 150% !important; }'});
  for (const color of ['Ocean','Violet']) {
    const tile=page.getByRole('button',{name:'Sam, '+color,exact:true});
    assert.ok((await tile.innerText()).includes(color));
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.doesNotMatch(await page.locator('body').innerText(),/Bridge Club|Private play note/);
  await page.getByRole('button',{name:'Sam, Violet'}).press('Enter');
  await page.getByText('Sam · Violet',{exact:true}).waitFor();
  await page.locator('[name=password]').fill('second member pass');
  await click('Unlock');
  await page.locator('.shell').waitFor();
  const minutes=async p=>(await (await p.request.get(server.origin+'/api/v1/games')).json()).total_minutes;
  assert.equal(await minutes(page),45);
  assert.equal(await minutes(ocean.other),0);
  assert.deepEqual(rec.pageErrors,[]);
});

test('Household • two phones assign console play, confirm it privately, then lock the shared screen', {skip:skipReason || false, timeout:60000}, async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vestigo-console-'));
  const server=await startApp({dbFile:path.join(dir,'library.db'),password:'solo example'});
  const browser=await chromium.launch();
  t.after(async ()=>{await browser.close();server.close();fs.rmSync(dir,{recursive:true,force:true});});
  const {page:a,rec}=await openPage(browser,server.origin,{viewport:{width:360,height:800}});
  const {page:b,rec:other}=await openPage(browser,server.origin,{viewport:{width:320,height:640}});
  const click=(page,name)=>page.getByRole('button',{name,exact:true}).click();
  const dialog=page=>page.locator('dialog[open]');
  const headers=new Map();
  async function post(page,path,data) {
    const res=await page.request.post(server.origin+'/api/v1/'+path,{
      data,headers:{'X-Vestigo-Household':'1',...headers.get(page)},
    });
    assert.equal(res.status(),200,path);
    const out=await res.json();
    if (out.device) headers.set(page,{'X-Vestigo-Device':out.device});
    return out;
  }
  await post(a,'auth/login',{password:'solo example'});
  await post(a,'household/setup',{household:'Test club',name:'Alex',current:'solo example',password:'my owner pass'});
  const {token}=await post(a,'household/add',{name:'Sam',role:'Member',color:1});
  await post(b,'household/accept',{token,password:'my member pass'});
  await post(b,'games',{title:'Sam’s private choice'});
  const now=Date.now();
  for (const [state,minutes] of [['on',50],['off',5]]) {
    await post(a,'homeassistant/device',{state,at:now-minutes*60000,device:'plug',name:'Den console'});
  }
  for (const page of [a,b]) {
    page.setDefaultTimeout(7500);
    await page.goto(server.origin+'/settings#household');
    await page.locator('#household .hh-tabs').waitFor();
    await page.evaluate(()=>{document.documentElement.style.fontSize='20px';});
  }
  await click(a,'Review console play');
  await click(a,'Who played?');
  await dialog(a).getByLabel('Player').selectOption({label:'Sam · Ocean'});
  await click(dialog(a),'Send for review');
  await a.getByText('Sent for review.').waitFor();
  await click(a,'Change player');
  await dialog(a).getByLabel('Player').selectOption({label:'Sam · Ocean'});
  await click(dialog(a),'Save assignment');
  await a.getByText('Waiting for Sam').waitFor();
  await click(b,'Devices');
  assert.equal(await b.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await click(b,'Accept');
  await click(dialog(b),'Accept console');
  await b.getByText('For Sam',{exact:true}).waitFor();
  await click(b,'Choose game');
  await dialog(b).getByRole('combobox',{name:'Game',exact:true}).selectOption({label:'Sam’s private choice'});
  await click(dialog(b),'Confirm play');
  await b.getByText('Play saved.').waitFor();
  await click(a,'Devices');
  assert.equal(await a.getByText('Sam’s private choice').count(),0);
  for (const [who,minutes] of [[a,0],[b,45]]) {
    const result=await who.request.get(server.origin+'/api/v1/games');
    assert.equal((await result.json()).total_minutes,minutes);
  }
  await click(b,'Privacy');
  await click(b,'Use shared picker');
  await b.getByRole('button',{name:'Make this device personal'}).waitFor();
  await b.evaluate(()=>{
    const now=Date.now;
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    if (document.body.style.visibility!=='hidden') throw new Error('Background screen still visible');
    Date.now=()=>now()+65000;
    Object.defineProperty(document,'hidden',{configurable:true,value:false});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await b.getByText('Who’s here?').waitFor();
  await b.reload();
  await b.getByText('Who’s here?').waitFor();
  assert.equal(await b.getByText('Sam’s private choice').count(),0);
  assert.deepEqual(rec.pageErrors,[]);
  assert.deepEqual(other.pageErrors,[]);
});

async function phoneFixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vestigo-return-'));
  const server=await startApp({dbFile:path.join(dir,'library.db'),password:'solo example'});
  const browser=await chromium.launch();
  t.after(async ()=>{await browser.close();server.close();fs.rmSync(dir,{recursive:true,force:true});});
  const owner=await browser.newPage();
  const {page:phone,rec,settle}=await openPage(browser,server.origin,{viewport:{width:360,height:680}});
  phone.setDefaultTimeout(6000);
  const devices=new Map();
  async function post(page,path,data) {
    const r=await page.request.post(server.origin+'/api/v1/'+path,{
      data,headers:{'X-Vestigo-Household':'1',...devices.get(page)},
    });
    assert.equal(r.status(),200,path);
    const result=await r.json();
    if (result.device) devices.set(page,{'X-Vestigo-Device':result.device});
    return result;
  }
  await post(owner,'auth/login',{password:'solo example'});
  await post(owner,'household/setup',{household:'Home',name:'Alex',current:'solo example',password:'my owner pass'});
  const {token}=await post(owner,'household/add',{name:'Sam',color:1,role:'Member'});
  const background=hidden=>phone.evaluate(value=>{
    if (value) Object.defineProperty(document,'hidden',{configurable:true,value:true});
    else delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  },hidden);
  const revoke=device=>post(owner,'household/revoke',{device});
  return {phone,rec,token,origin:server.origin,post:(path,data)=>post(phone,path,data),background,revoke,settle};
}

test('Household • upgrade clears the old offline session and refuses a late solo cache reply', {skip:skipReason || false,timeout:30000},async t=>{
  const {phone,origin,token,post,rec,settle}=await phoneFixture(t);
  await post('household/accept',{token,password:'member example',device:'Phone'});
  // The previous worker can still control the first page after an upgrade.
  // Seed its saved session without relying on how fast the new worker installs.
  // Install the three entries in the very same document before delivering
  // status. Ephemeral WebKit storage can disappear on a full navigation.
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  await phone.route('**/api/v1/auth/status',async route=>{
    await pending;
    await route.continue();
  },{times:1});
  await phone.goto(origin+'/library',{waitUntil:'domcontentloaded'});
  const saved=await phone.evaluate(async()=>{
    const cache=await caches.open('vestigo-v2');
    await cache.put('/.vestigo-offline-session',Response.json({label:'previous',authEnabled:true}));
    await cache.put('/api/v1/games?offset=0',Response.json({items:[{title:'Only visible to the old owner'}]}));
    await cache.put('/app.css',new Response('kept'));
    return (await cache.keys()).length;
  });
  release();
  assert.equal(saved,3);
  await phone.locator('.shell').waitFor();
  await settle();
  const entries=await phone.evaluate(async()=>(await (await caches.open('vestigo-v2')).keys()).map(r=>new URL(r.url).pathname));
  assert.deepEqual(entries,['/app.css']);
  // A previous worker could finish saving a stale response after the cleanup.
  await phone.route('**/api/v1/auth/status',r=>r.fulfill({
    headers:{'X-Vestigo-Offline':String(Date.now())},json:{authenticated:true,auth_enabled:true},
  }),{times:1});
  await phone.reload();
  await phone.locator('#retry-sign-in').waitFor();
  assert.equal(await phone.locator('.shell').count(),0);
  await phone.getByRole('button',{name:'Try again'}).click();
  await phone.locator('.shell').waitFor();
  assert.deepEqual(rec.pageErrors,[]);
});

test('Household • a recovery code stays hidden on return until this phone is verified', {skip:skipReason || false,timeout:30000},async t=>{
  const {phone,rec,token,origin,background,revoke}=await phoneFixture(t);
  await phone.goto(origin+'/#join='+token);
  await phone.locator('[name=password]').fill('member example');
  await phone.getByRole('button',{name:'Join household'}).click();
  const code=phone.locator('.hh-code');
  await code.waitFor();
  const status=await (await phone.request.get(origin+'/api/v1/auth/status')).json();
  await background(true);
  assert.equal(await code.isVisible(),false);
  await phone.route('**/api/v1/auth/status',r=>r.abort(),{times:1});
  await background(false);
  await phone.getByRole('heading',{name:'Server unavailable'}).waitFor();
  assert.equal(await code.isVisible(),false);
  await phone.getByRole('button',{name:'Try again'}).click();
  await code.waitFor();
  await background(true);
  await revoke(status.household.device);
  await background(false);
  await phone.getByRole('heading',{name:'Unlock your library'}).waitFor();
  assert.equal(await code.count(),0);
  assert.deepEqual(rec.pageErrors,[]);
});

test('Household • a status reply from an earlier visit cannot uncover a revoked library', {skip:skipReason || false,timeout:30000},async t=>{
  const {phone,rec,token,origin,post,background,revoke,settle}=await phoneFixture(t);
  const {device}=await post('household/accept',{token,password:'member example',device:'Phone'});
  const title='Sam’s private game';
  const game=await post('games',{title});
  await phone.goto(origin+'/game/'+game.id);
  await phone.waitForFunction(name=>document.title.includes(name),title);
  await settle();
  // Keep unrelated refreshes offline so only the status response can reveal the screen.
  await phone.route('**/api/v1/**',route=>route.request().url().endsWith('/auth/status')?route.continue():route.abort());
  const status='**/api/v1/auth/status';
  let release;
  const waiting=new Promise(resolve=>{release=resolve;});
  let ready;
  const held=new Promise(resolve=>{ready=resolve;});
  await phone.route(status,async route=>{
    const reply=await route.fetch();
    ready();
    await waiting;
    await route.fulfill({response:reply});
  },{times:1});
  await background(true);
  await background(false);
  await held;
  // The first check has a real, still valid answer. Leave a second time before delivery.
  await background(true);
  const hiddenTitle=await phone.title();
  await revoke(device);
  await phone.route(status,route=>route.abort(),{times:1});
  await background(false);
  release();
  await phone.waitForFunction(()=>document.querySelector('#hh-retry') || !document.body.classList.contains('hh-covered'));
  assert.equal(await phone.locator('.shell').isVisible(),false);
  assert.equal(await phone.locator('#hh-retry').count(),1);
  assert.equal(hiddenTitle,'Vestigo');
  await phone.getByRole('button',{name:'Try again'}).click();
  await phone.getByRole('heading',{name:'Unlock your library'}).waitFor();
  assert.doesNotMatch(await phone.locator('body').innerText(),/Sam’s private game/);
  assert.deepEqual(rec.pageErrors,[]);
});

test('Household • a stalled lock hides both tabs, survives reload and finishes only for the outgoing device', {skip:skipReason || false, timeout:45000}, async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vestigo-stalled-switch-'));
  const server=await startApp({dbFile:path.join(dir,'library.db'),password:'solo example'});
  const browser=await chromium.launch();
  t.after(async ()=>{await browser.close();server.close();fs.rmSync(dir,{recursive:true,force:true});});
  const {page,rec}=await openPage(browser,server.origin,{viewport:{width:360,height:800}});
  const other=await page.context().newPage();
  const title='Personal game on a shared tablet';
  let device;
  async function post(route,data) {
    const res=await page.request.post(server.origin+'/api/v1/'+route,{
      data,headers:{'X-Vestigo-Household':'1',...(device?{'X-Vestigo-Device':device}:{})},
    });
    assert.equal(res.status(),200,route);
    const out=await res.json();
    if (out.device) device=out.device;
  }
  await post('auth/login',{password:'solo example'});
  await post('household/setup',{household:'Home',name:'Alex',current:'solo example',password:'my owner pass'});
  await post('games',{title});
  await post('household/privacy',{shared:true});
  for (const tab of [page,other]) {
    tab.setDefaultTimeout(6000);
    await tab.goto(server.origin+'/library');
    await tab.getByText(title,{exact:true}).filter({visible:true}).first().waitFor();
  }
  const click=name=>page.getByRole('button',{name,exact:true}).first().click();
  const lock='**/api/v1/household/lock';
  let intercepted;
  const stalled=new Promise(resolve=>{intercepted=resolve;});
  await page.route(lock,route=>intercepted(route),{times:1});
  await click('Alex, account menu');
  await click('Lock');
  const blocked=await stalled;
  try {
    for (const tab of [page,other]) {
      await tab.getByText('Locking your library…').waitFor({timeout:2500});
      assert.equal(await tab.getByText(title,{exact:true}).count(),0);
      assert.equal(await tab.title(),'Vestigo');
    }
  } finally { await blocked.abort(); }
  await page.getByRole('button',{name:'Try again'}).waitFor();
  await page.route(lock,route=>route.abort(),{times:1});
  await page.reload();
  await page.getByRole('button',{name:'Try again'}).waitFor();
  assert.equal(await page.getByText(title,{exact:true}).count(),0);
  await click('Try again');
  for (const tab of [page,other]) {
    await tab.getByText('Who’s here?').waitFor();
    assert.equal(await tab.getByText(title,{exact:true}).count(),0);
  }
  assert.equal((await page.request.get(server.origin+'/api/v1/games')).status(),401);
  await click('Alex, Violet');
  await page.locator('[name=password]').fill('my owner pass');
  await click('Unlock');
  await page.locator('.shell').waitFor();
  // The lock was reloaded mid-request above. This second reload verifies
  // the completed unlock. Let WebKit finish the new member's initial reads.
  await page.waitForLoadState('networkidle');
  await page.reload();
  await page.locator('.shell').waitFor();
  await page.getByRole('button',{name:'Alex, account menu'}).first().waitFor();
  assert.equal((await page.request.get(server.origin+'/api/v1/games')).status(),200);
  assert.deepEqual(rec.pageErrors,[]);
});

test('Household • a replacement invitation retires the old link and a blocked clipboard still lets the owner copy', {skip:skipReason || false,timeout:45000}, async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vestigo-link-'));
  const server=await startApp({dbFile:path.join(dir,'library.db'),password:'home server'});
  const browser=await chromium.launch();
  t.after(async ()=>{await browser.close();server.close();fs.rmSync(dir,{recursive:true,force:true});});
  const {page,rec}=await openPage(browser,server.origin,{viewport:{width:360,height:640}});
  page.setDefaultTimeout(8000);
  const url=server.origin+'/settings#household';
  const click=(host,name)=>host.getByRole('button',{name,exact:true}).click();
  const dialog=page.locator('dialog[open]');
  // A phone an hour ahead must use the server's lifetime for both the
  // invitation list and the replacement QR.
  await page.clock.install({time:new Date(Date.now()+3600000)});
  await page.goto(url);
  await page.locator('#login-password').fill('home server');
  await page.locator('#login-form button').click();
  await click(page,'Set up household');
  await dialog.getByLabel('Household name').fill('The Back Row');
  await dialog.locator('[name=name]').fill('Alex');
  await dialog.locator('[name=current]').fill('home server');
  await dialog.locator('[name=password]').fill('Example personal');
  await click(dialog,'Set up household');
  await click(dialog,'I’ve saved it');
  await click(page,'Add member');
  await dialog.locator('[name=name]').fill('Sam');
  await dialog.locator('[name=method]').selectOption({label:'Invite a device'});
  await click(dialog,'Continue');
  const first=await dialog.getByLabel('Private link').inputValue();
  const second=await page.context().newPage();
  second.setDefaultTimeout(8000);
  await second.goto(url);
  await click(second,'Invitations');
  await second.getByRole('button',{name:'Invitations',pressed:true}).waitFor();
  assert.match(await second.locator('.hh-line').filter({hasText:'Sam'}).innerText(),/Invitation · Ends/);
  await click(second,'Members');
  await click(second,'Invitation');
  await click(second,'Create new invitation');
  const replacement=second.locator('dialog[open]');
  const fresh=replacement.getByLabel('Private link');
  assert.notEqual(await fresh.inputValue(),first);
  await page.bringToFront();
  await page.getByRole('dialog',{name:'Link replaced'}).waitFor();
  assert.equal(await dialog.locator('.hh-qr, input').count(),0);
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'Done');
  await click(dialog,'Done');
  await second.bringToFront();
  await second.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{
    writeText:async ()=>{throw new DOMException('Clipboard blocked','NotAllowedError');},
  }}));
  await click(replacement,'Copy link');
  await replacement.getByRole('status').filter({hasText:/copy/i}).waitFor();
  assert.equal(await fresh.evaluate(el=>el.selectionStart===0 && el.selectionEnd===el.value.length),true);
  assert.equal(await replacement.locator('.hh-error').innerText(),'');
  // A disconnected phone must clear the QR even when the next status poll fails.
  await second.route('**/household/view',r=>r.abort());
  const offline=second.waitForEvent('requestfailed',r=>r.url().endsWith('/household/view'));
  await second.clock.fastForward(5000);
  await offline;
  assert.equal(await fresh.isVisible(),true);
  await second.clock.fastForward(596000);
  await second.getByRole('dialog',{name:'Link expired'}).waitFor();
  assert.equal(await replacement.locator('.hh-qr, input').count(),0);
  assert.deepEqual(rec.pageErrors,[]);
});

test('Household • an owner checks a phone route, chooses it for one invite and forgets it', {skip:skipReason || false,timeout:45000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vestigo-access-'));
  const server=await startApp({dbFile:path.join(dir,'library.db'),password:'home server'});
  const browser=await chromium.launch();
  t.after(async ()=>{await browser.close();server.close();fs.rmSync(dir,{recursive:true,force:true});});
  const {page,rec}=await openPage(browser,server.origin,{viewport:{width:360,height:640}});
  const {page:phone,rec:mobile}=await openPage(browser,server.origin,{viewport:{width:320,height:568}});
  page.setDefaultTimeout(8500);
  phone.setDefaultTimeout(8500);
  const click=(host,name)=>host.getByRole('button',{name,exact:true}).click();
  const dialog=page.locator('dialog[open]');
  const url=server.origin+'/settings#household';
  await page.goto(url);
  await page.locator('#login-password').fill('home server');
  await page.locator('#login-form button').click();
  await click(page,'Set up household');
  await dialog.getByLabel('Household name').fill('The Back Row');
  await dialog.locator('[name=name]').fill('Alex');
  await dialog.locator('[name=current]').fill('home server');
  await dialog.locator('[name=password]').fill('Example personal');
  await click(dialog,'Set up household');
  await click(dialog,'I’ve saved it');
  await click(page,'Get a link');
  const address='https://games.example.org';
  const way=dialog.getByLabel('Set up with');
  const target=dialog.getByLabel('Server and port');
  for (const value of ['tower:0','tower:65536','host:7720/path','user@tower:7720','localhost:7720']) {
    await target.fill(value);
    assert.equal(await target.getAttribute('aria-invalid'),'true');
    assert.equal(await dialog.getByRole('button',{name:'Copy Target port'}).count(),0);
  }
  await target.fill('http://192.168.1.70:18772/');
  assert.equal(await target.getAttribute('aria-invalid'),'false');
  const checked=new Set();
  for (const group of ['Browser only','Private network','My proxy']) {
    await click(dialog,group);
    for (const key of await way.locator('option').evaluateAll(opts=>opts.map(o=>o.value))) {
      await way.selectOption(key);
      checked.add(key);
      const snippet=await dialog.locator('.hh-snippet code').first().textContent();
      if (key==='serve') assert.equal(snippet,'tailscale serve --bg 18772');
      if (key==='cloudflare') assert.equal(snippet,'http://192.168.1.70:18772');
      if (key==='npm') assert.equal(snippet,'192.168.1.70');
      if (key==='tailscale' || key==='traefik') assert.match(snippet,/7720$/);
      if (key==='nginx') assert.match(snippet,/192\.168\.1\.70:18772/);
      assert.equal(await dialog.locator('.hh-recipe li').count(),3);
      assert.ok((await dialog.locator('.hh-recipe a').getAttribute('href')).startsWith('https://'));
      await dialog.getByText('Server and container settings').click();
      await dialog.getByText('VESTIGO_SECURE_COOKIE=true').waitFor();
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),key);
    }
  }
  assert.equal(checked.size,14);
  await click(dialog,'Private network');
  await way.selectOption('serve');
  await dialog.getByRole('button',{name:'Copy On the server'}).click();
  await dialog.getByRole('status').filter({hasText:/Copied|Selected/}).waitFor();
  await click(dialog,'I already have an address');
  assert.equal(await way.isVisible(),false);
  await click(dialog,'Show setup options');
  assert.equal(await way.inputValue(),'serve');
  await click(dialog,'I already have an address');
  await dialog.getByLabel('Address to check').fill(address);
  await click(dialog,'Check on phone');
  const probe=await dialog.getByLabel('Test link').inputValue();
  await click(dialog,'Copy test link');
  await dialog.getByRole('status').filter({hasText:/copied|selected/i}).waitFor();
  assert.equal(new URL(probe).origin,address);
  assert.match(new URL(probe).hash,/^#check-household=[\w-]{24}$/);
  // Emulate an existing HTTPS proxy entirely on loopback. Only the phone
  // visits this origin. Preserve Host and Origin in the forwarded request.
  await phone.route(address+'/**',async route=>{
    const req=route.request(), target=new URL(req.url());
    const forwarded=await phone.request.fetch(server.origin+target.pathname+target.search,{
      headers:{host:target.host,...(req.method()==='POST'?{origin:address,'x-vestigo-household':'1','content-type':'application/json'}:{})},
      method:req.method(),data:req.postData() || undefined,maxRedirects:0,
    });
    await route.fulfill({response:forwarded});
  });
  // A gateway may answer successfully without ever reaching the household.
  const replies=[{json:{code:'123456'}},{headers:{'X-Vestigo-Household':'1'},json:{ok:true}}];
  for (const [index,response] of replies.entries()) {
    await phone.route(address+'/api/v1/household/answer-check',route=>route.fulfill(response),{times:1});
    if (index===0) await phone.goto(probe);
    else await click(phone,'Try again');
    await phone.locator('h1').filter({hasNotText:/Checking/}).waitFor();
    assert.equal(await phone.locator('h1').innerText(),'Couldn’t confirm this address');
    assert.equal(await phone.locator('.hh-code').count(),0);
  }
  await click(phone,'Try again');
  const code=await phone.locator('.hh-code').innerText();
  assert.match(code,/^\d{6}$/);
  assert.equal(new URL(phone.url()).hash,'');
  assert.doesNotMatch(await phone.locator('body').innerText(),/Alex|The Back Row/);
  await dialog.getByLabel('Code from phone').fill('000000');
  await click(dialog,'Confirm address');
  await dialog.getByRole('alert').filter({hasText:/six digits/}).waitFor();
  await dialog.getByLabel('Code from phone').fill(code);
  await click(dialog,'Confirm address');
  await page.getByRole('dialog',{name:'Phone connected'}).waitFor();
  await click(dialog,'Invite someone');
  await dialog.locator('[name=name]').fill('Sam');
  assert.equal(await dialog.locator('[name=method]').inputValue(),'Invite a device');
  await click(dialog,'Continue');
  const link=dialog.getByLabel('Private link');
  assert.equal(new URL(await link.inputValue()).origin,address);
  await dialog.getByLabel('Invitation address').selectOption('current');
  const local=await link.inputValue();
  assert.equal(new URL(local).origin,server.origin);
  const qr=await dialog.locator('.hh-qr').innerHTML();
  await dialog.getByLabel('Invitation address').selectOption('checked');
  assert.equal(await link.inputValue(),address+'/'+new URL(local).hash);
  assert.notEqual(await dialog.locator('.hh-qr').innerHTML(),qr);
  await phone.goto(await link.inputValue());
  await phone.getByRole('heading',{name:'Join this household'}).waitFor();
  await phone.getByText('Sam',{exact:true}).waitFor();
  await click(dialog,'Done');
  await click(page,'Get a link');
  await click(dialog,'Forget address');
  await page.getByText('Links use ',{exact:false}).waitFor();
  await click(page,'Invitation');
  await click(dialog,'Create new invitation');
  assert.equal(new URL(await link.inputValue()).origin,server.origin);
  assert.equal(await dialog.getByLabel('Invitation address').count(),0);
  assert.deepEqual([...rec.pageErrors,...mobile.pageErrors,...rec.external,...mobile.external],[]);
});

test('Household • a gateway interruption never spends the invitation or sends a password to the sign-in page', {skip:skipReason || false,timeout:45000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vestigo-gateway-'));
  const server=await startApp({dbFile:path.join(dir,'library.db'),password:'solo example'});
  const browser=await chromium.launch();
  t.after(async ()=>{await browser.close();server.close();fs.rmSync(dir,{recursive:true,force:true});});
  const {page:owner}=await openPage(browser,server.origin);
  const {page:phone,rec}=await openPage(browser,server.origin,{viewport:{width:320,height:568}});
  phone.setDefaultTimeout(5000);
  const headers={'X-Vestigo-Household':'1'};
  async function post(path,data) {
    const res=await owner.request.post(server.origin+'/api/v1/'+path,{data,headers});
    assert.equal(res.status(),200,path);
    const out=await res.json();
    if (out.device) headers['X-Vestigo-Device']=out.device;
    return out;
  }
  await post('auth/login',{password:'solo example'});
  await post('household/setup',{household:'My home',name:'Alex',current:'solo example',password:'my owner pass'});
  const {token}=await post('household/add',{name:'Sam',role:'Member',color:1});
  const link=server.origin+'/#join='+token;
  const click=name=>phone.getByRole('button',{name,exact:true}).click();
  // Emit a real redirect and count requests at the destination. Browser
  // network events can report a redirect even when it wasn't followed.
  const signIn=phone.getByRole('link',{name:'Open sign-in'});
  const redirected=[];
  const http=server.inst.server;
  const [serve]=http.listeners('request');
  let blocked;
  function interrupt(path,status) {
    blocked={url:'/api/v1/'+path,status};
  }
  http.off('request',serve).on('request',(req,res)=>{
    if (req.url==='/gateway-login') {
      redirected.push(req.method);
      req.resume();
      return res.end('Unexpected redirect');
    }
    if (req.url!==blocked?.url) return serve(req,res);
    const {status}=blocked;
    blocked=null;
    req.resume();
    if (status===307) res.setHeader('Location','/gateway-login');
    const html=status===403;
    res.writeHead(status,{'Content-Type':html?'text/html':'application/json'});
    res.end(html?'Sign in':JSON.stringify({error:'gateway refused'}));
  });
  interrupt('auth/status',401);
  await phone.goto(link);
  await signIn.waitFor();
  assert.equal(new URL(phone.url()).hash,'');
  assert.equal(await signIn.getAttribute('href'),'/');
  assert.equal(await signIn.getAttribute('target'),'_blank');
  assert.match(await signIn.getAttribute('rel'),/noreferrer/);
  interrupt('household/inspect',503);
  await click('Try again');
  await phone.getByRole('heading',{name:'Server unavailable'}).waitFor();
  interrupt('household/inspect',403);
  await click('Try again');
  await signIn.waitFor();
  assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.doesNotMatch(await phone.locator('body').innerText(),/Sam|Alex|My home|gateway refused/);
  await click('Try again');
  await phone.getByText(/My home/).waitFor();
  await phone.locator('[name=password]').fill('my member pass');
  interrupt('household/accept',307);
  await click('Join household');
  await signIn.waitFor();
  assert.deepEqual(redirected,[]);
  assert.equal(await phone.locator('[name=password]').inputValue(),'my member pass');
  await click('Join household');
  await click('I’ve saved it');
  await phone.locator('.shell').waitFor();
  // Returning to a phone with a sheet open must leave the retry controls usable.
  await phone.getByRole('button',{name:'Sam, account menu'}).first().click();
  const menu=phone.locator('dialog[open]').first();
  await menu.waitFor();
  interrupt('auth/status',401);
  await phone.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await phone.locator('#hh-retry').waitFor();
  assert.equal(await menu.isVisible(),false);
  await signIn.waitFor();
  interrupt('auth/status',503);
  await click('Try again');
  await phone.getByRole('heading',{name:'Server unavailable'}).waitFor();
  assert.equal(await menu.isVisible(),false);
  await click('Try again');
  await menu.waitFor();
  assert.equal(await phone.locator('#hh-retry').count(),0);
  // A response from Vestigo rejecting the spent invitation is final.
  const {page:other,rec:attempt}=await openPage(browser,server.origin);
  await other.goto(link);
  await other.getByRole('heading',{name:'Invitation unavailable'}).waitFor({timeout:5000});
  assert.equal(await other.getByRole('button',{name:'Try again'}).count(),0);
  assert.deepEqual(attempt.pageErrors,[]);
  assert.deepEqual(redirected,[]);
  assert.deepEqual(rec.pageErrors,[]);
});

test('Household • an unlock the browser did not keep explains the next step and supports a normal retry', {skip:skipReason || false,timeout:30000},async t=>{
  const {phone,origin,rec}=await phoneFixture(t);
  await phone.goto(origin+'/');
  const unlock=async()=>{
    await phone.locator('.hh-welcome [name=name]').fill('Alex');
    await phone.locator('.hh-welcome [name=password]').fill('my owner pass');
    await phone.getByRole('button',{name:'Unlock',exact:true}).click();
  };
  // Simulate a successful receipt followed by an empty cookie jar.
  await phone.route('**/household/unlock',route=>route.fulfill({
    headers:{'X-Vestigo-Household':'1'},json:{me:{id:'sample'},device:'fresh'},
  }),{times:1});
  await unlock();
  await phone.getByText(/cookies are allowed/).waitFor();
  assert.equal(await phone.locator('.shell').count(),0);
  await unlock();
  await phone.locator('.shell').waitFor();
  assert.deepEqual(rec.pageErrors,[]);
});
