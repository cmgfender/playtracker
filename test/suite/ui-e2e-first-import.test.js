import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, invariantViolations, skipReason } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false, timeout: 90000 };
const password = 'import-fixture-only';

async function open(t, protectedServer = false) {
  const guard = installFetchGuard();
  const server = await startApp();
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
    guard.restore();
  });
  if (protectedServer) await server.ok('/auth/password', { method: 'PUT', body: {password} });
  const h = await openPage(browser,server.origin,{viewport:{width:375,height:667},reducedMotion:'reduce'});
  const {page} = h;
  page.setDefaultTimeout(12000);
  await page.addInitScript(() => {
    window.vestigoApp = { mode:'server', haptic() {}, nav() {}, openSettings() {} };
  });
  await page.goto(server.origin + '/settings#import');
  const login = async () => {
    await page.locator('#login-password').fill(password);
    await page.locator('#login-form button').click();
  };
  if (protectedServer) await login();
  await waitView(page);
  const text = page.locator('#imp-text');
  const paste = async csv => {
    if (!(await text.isVisible())) await page.locator('#imp-paste summary').click();
    await text.fill(csv);
    await page.locator('#imp-go').click();
    await page.locator('#imp-apply').waitFor();
  };
  const titles = () => server.db.prepare('SELECT title,playtime_min FROM entries ORDER BY id').all().map(r => [r.title,r.playtime_min]);
  return {...h, login, paste, titles, server, text};
}

test('First import • edit a paste, preview again and open the correct games on a phone', UI, async t => {
  const {page,rec,paste,titles,server,text} = await open(t);
  await paste('title,playtime_hours\nWrong file,500');
  const corrected = 'title,playtime_hours\nLake,1h 30m\nFog,0:99\n,33';
  await text.fill(corrected);
  assert.equal(await page.locator('#imp-apply').count(),0);
  await paste(corrected);
  const preview = await page.locator('#imp-r').innerText();
  assert.match(preview,/1 row skipped/);
  assert.match(preview,/1 playtime total/);
  assert.match(preview,/Fog/);
  assert.doesNotMatch(preview,/dated from the file/);
  assert.deepEqual(titles(),[]);
  await page.locator('#imp-apply').click();
  await page.locator('#imp-r a[href="/library"]').click();
  await page.locator('#lib-items .tile .t').filter({hasText:/^Lake$/}).waitFor();
  assert.deepEqual(titles(),[['Lake',90],['Fog',0]]);
  assert.deepEqual(invariantViolations(server.db),[]);
  assert.deepEqual(rec.pageErrors,[]);
});

test('First import • session ends between preview and confirmation with no automatic write after login', UI, async t => {
  const {page,ctx,rec,login,paste,titles} = await open(t,true);
  const data = 'title,playtime_hours\nLighthouse,6h';
  await paste(data);
  await ctx.clearCookies();
  await page.locator('#imp-apply').click();
  await page.locator('#login-password').waitFor();
  assert.deepEqual(titles(),[]);
  await login();
  await waitView(page);
  await page.locator('#imp-paste').waitFor();
  assert.equal(await page.locator('#imp-apply').count(),0);
  assert.deepEqual(titles(),[]);
  await paste(data);
  await page.locator('#imp-apply').click();
  await page.locator('#imp-r a[href="/library"]').waitFor();
  assert.deepEqual(titles(),[['Lighthouse',360]]);
  assert.deepEqual(rec.pageErrors,[]);
});

test('First import • a lost confirmation after commit never triggers another write', UI, async t => {
  const {page,paste,titles,rec} = await open(t);
  let writes = 0;
  await page.route('**/api/v1/import',async route => {
    writes++;
    const response = await route.fetch();
    assert.equal(response.status(),200);
    await route.fulfill({status:200,contentType:'text/html',body:'<p>Temporarily unavailable</p>'});
  });
  await paste('title,playtime_minutes\nOrchard,42');
  await page.locator('#imp-apply').click();
  await page.locator('#imp-r').getByText(/check your library/i).waitFor();
  assert.doesNotMatch(await page.locator('#imp-r').innerText(),/✓ Imported/);
  assert.equal(writes,1);
  assert.deepEqual(titles(),[['Orchard',42]]);
  assert.deepEqual(rec.pageErrors,[]);
});

test('Import • a correction in a file needs its own review before replacing existing hours', UI, async t => {
  const {page,rec,paste,titles,server} = await open(t);
  await server.ok('/import', { method:'POST', body:{ games:[{ title:'Lighthouse', platform:'PC', playtime_minutes:3000 }] } });
  await paste('title,platform,playtime_minutes,vestigo_source_minutes\nLighthouse,PC,2399,3000');
  const result = page.locator('#imp-r');
  assert.match(await result.innerText(), /50h.*39h 59m/);
  assert.equal(await page.locator('#imp-review-0').count(), 0);
  await page.locator('#imp-apply').click();
  await page.locator('#imp-review-0').click();
  assert.deepEqual(titles(), [['Lighthouse',3000]]);
  await page.locator('#fx-go').click();
  await page.locator('#imp-review-0').filter({hasText:'Saved'}).waitFor();
  assert.deepEqual(titles(), [['Lighthouse',2399]]);
  assert.deepEqual(invariantViolations(server.db), []);
  assert.deepEqual(rec.pageErrors, []);
});
