import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, labelViolations, skipReason } from './helpers/ui-e2e-harness.js';

const ui = { skip: skipReason || false };
let browser;
before(async () => { if (!skipReason) browser = await chromium.launch(); });
after(async () => browser?.close());

async function open(t, width, runtime = 'server') {
  const guard = installFetchGuard();
  t.after(() => guard.restore());
  const app = await startApp({runtime});
  t.after(() => app.close());
  const h = await openPage(browser, app.origin, {
    viewport:{width,height:800}, colorScheme:width < 600 ? 'light' : 'dark', reducedMotion:'reduce',
  });
  t.after(() => h.close());
  const { page } = h;
  page.setDefaultTimeout(6000);
  async function visit(path) {
    await page.goto(app.origin + path);
    await waitView(page);
  }
  const panel = page.locator('.server-notes');
  const version = (await app.ok('/system')).version;
  return { app, panel, page, version, visit, check:panel.getByRole('button',{name:'Check for updates'}), guard, rec:h.rec };
}

for (const width of [360,1280]) test('Settings opens installed server notes without any external request · '+width,ui,async t=>{
  const {visit,page,panel,version,guard,rec}=await open(t,width);
  await visit('/settings#help');
  await page.getByRole('link',{name:'Release notes',exact:true}).click();
  await panel.locator('h2').waitFor();
  assert.equal(await panel.locator('h2').textContent(),'Installed · '+version);
  assert.ok(await panel.locator('li').count());
  assert.deepEqual(await labelViolations(page),[]);
  const header = await panel.locator('summary').first().boundingBox();
  assert.ok(header.y >= 0 && header.y < 300, 'Settings brings the notes into view');
  assert.ok(await panel.evaluate(el=>el.open && el.scrollWidth <= el.clientWidth + 1));
  assert.deepEqual(guard.external,[]);
  assert.deepEqual(rec.external,[]);
  assert.deepEqual(rec.pageErrors,[]);
  await page.goBack();
  await page.getByRole('link',{name:'Release notes',exact:true}).waitFor();
});

test('a GitHub outage leaves the installed notes and System usable',ui,async t=>{
  const {visit,panel,check,guard,page,rec}=await open(t,390);
  await visit('/system');
  assert.equal(await panel.evaluate(el=>el.open),false);
  await panel.locator('summary').press('Enter');
  const installed=await panel.locator('.release-copy').innerText();
  await check.click();
  await panel.getByRole('status').filter({hasText:'Couldn’t check GitHub'}).waitFor();
  assert.equal(await panel.locator('.release-copy').innerText(),installed);
  assert.ok(await check.isEnabled());
  assert.equal(guard.external.length,1);
  assert.ok(await page.locator('#sys-dl').isEnabled());
  assert.deepEqual(rec.pageErrors,[]);
});

test('a newer version shows separate notes, and remote markup stays text',ui,async t=>{
  const {visit,panel,check,guard,page,rec,version}=await open(t,360);
  const text='## Vestigo 99.0.0\n### Fixed\n- Maps work offline\n- <img src=x onerror="alert(1)">\n- [Follow](javascript:alert)\n- '+ 'x'.repeat(300);
  globalThis.fetch=async (url,options)=>String(url).startsWith('https://api.github.com/')
    ? Response.json({tag_name:'v99.0.0',body:text}) : guard.real(url,options);
  await visit('/system?release-notes');
  await check.click();
  await panel.getByRole('heading',{name:'Latest release · 99.0.0'}).waitFor();
  assert.equal(await panel.locator('.release-copy img, .release-copy > :not(details) a').count(),0);
  assert.equal(await panel.getByRole('heading',{name:'Fixed',exact:true}).count(),1);
  assert.equal(await panel.getByText('Maps work offline').count(),1);
  assert.ok(await panel.evaluate(el=>el.scrollWidth <= el.clientWidth + 1));
  await panel.getByText('Installed · '+version,{exact:true}).click();
  assert.ok(await panel.locator('details li').first().isVisible());
  await page.reload();
  await panel.getByRole('heading',{name:'Latest release · 99.0.0'}).waitFor();
  assert.deepEqual(rec.external,[]);
  assert.deepEqual(rec.pageErrors,[]);
});

test('notes link to a feature request, and to nowhere outside the repository',ui,async t=>{
  const {visit,panel,check,guard,version}=await open(t,360);
  const own='https://github.com/cmgfender/playtracker/issues/new?template=feature_request.yml';
  await visit('/system?release-notes');
  assert.equal(await panel.locator('.release-copy').getByRole('link',{name:'Open a feature request'}).getAttribute('href'),own);
  const bad=['https://example.com/','https://github.com/cmgfender/playtracker.evil/','https://github.com.evil/cmgfender/playtracker/','https://github.com/cmgfender/playtracker/"onclick="alert(1)','http://github.com/cmgfender/playtracker/'];
  globalThis.fetch=async (url,options)=>String(url).startsWith('https://api.github.com/')
    ? Response.json({tag_name:'v'+version,body:`Before **[Ask](${own})** after\n`+bad.map(x=>`- [Bad](${x})`).join('\n')+`\n- ![Picture](${own})`}) : guard.real(url,options);
  await check.click();
  const links=panel.locator('.release-copy a');
  await links.filter({hasText:'Ask'}).waitFor();
  assert.equal(await links.count(),1);
  assert.equal(await panel.locator('.release-copy p').innerText(),'Before Ask after');
  assert.equal(await panel.locator('.release-copy img').count(),0);
});

test('an on-device iPhone library does not offer server updates',ui,async t=>{
  const {visit,panel,page,guard}=await open(t,390,'ios');
  await visit('/system?release-notes');
  assert.equal(await panel.count(),0);
  await visit('/settings#help');
  assert.equal(await page.getByRole('link',{name:'Release notes'}).count(),0);
  assert.deepEqual(guard.external,[]);
});

test('search takes me directly to server release notes',ui,async t=>{
  const {visit,page,panel}=await open(t,1280);
  await visit('/');
  await page.getByRole('button',{name:/^Search/}).first().click();
  await page.getByRole('combobox',{name:/Search games/}).fill('release notes');
  await page.getByRole('option').filter({hasText:'Release notes'}).first().click();
  await panel.locator('h2').waitFor();
  assert.ok(await panel.evaluate(el=>el.open));
});

for (const current of [true,false]) test('published copy is labelled when '+(current?'current':'behind the installed build'),ui,async t=>{
  const {visit,page,panel,check,guard,version}=await open(t,390);
  const remote=current ? version : '0.0.1';
  const text='## Vestigo '+remote+'\n\n### Fixed\n- Published note';
  let finish;
  const release=new Promise(resolve=>{finish=resolve;});
  let calls=0;
  globalThis.fetch=async (url,options)=>{
    if (!String(url).startsWith('https://api.github.com/')) return guard.real(url,options);
    calls++;
    await release;
    return Response.json({tag_name:'v'+remote,body:text});
  };
  await visit('/system?release-notes');
  await check.press('Enter');
  try {
    await panel.getByText('Checking GitHub…').waitFor();
    await check.press('Enter');
    assert.ok(await check.isDisabled());
  } finally { finish(); }
  await panel.getByRole('status').filter({hasText:current?'Up to date as of':'ahead'}).waitFor();
  assert.equal(calls,1);
  assert.equal(await page.evaluate(()=>document.activeElement.textContent),'Check for updates');
  assert.equal(await panel.locator('h2').innerText(),'Installed · '+version);
  assert.equal(await panel.locator('.release-copy details').count(),current?0:1);
  if (!current) await panel.locator('.release-copy summary').click();
  assert.ok(await panel.getByText('Published note').isVisible());
  assert.equal(await panel.getByText('Vestigo '+remote,{exact:true}).count(),0);
});

for (const problem of ['sync','backup']) test('System shows a current '+problem+' failure even after the log is clear',ui,async t=>{
  const {app,page,visit,rec,panel}=await open(t,320);
  const {db}=app;
  await app.ok('/accounts',{method:'POST',body:{name:'My games',platform:'custom',sync:false}});
  if (problem==='sync') db.exec("UPDATE accounts SET last_status='error',last_error='Try again later'");
  else app.app.backups.lastError={at:Date.now(),message:'Out of space'};
  db.exec('DELETE FROM logs');
  await visit('/system');
  const screen=page.locator('#view');
  assert.doesNotMatch(await screen.innerText(),/Healthy/);
  const fix=page.locator('.system-attention a');
  assert.equal(await fix.getAttribute('href'),problem==='sync'?'/accounts':'/settings#backups');
  assert.ok(await fix.isVisible());
  assert.ok(await panel.evaluate(el=>el.getBoundingClientRect().top<innerHeight));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  if(problem==='sync') db.exec('UPDATE accounts SET enabled=0');
  else app.app.backups.lastError=null;
  await visit('/system');
  assert.equal(await fix.count(),0);
  assert.match(await screen.innerText(),/Healthy/);
  assert.deepEqual(rec.pageErrors,[]);
});
