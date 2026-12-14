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
    const sheet = page.locator('.modal.memories');
    const game = title => sheet.getByRole('article', {name:title, exact:true});
    const mario = game('Super Mario 64');
    await mario.waitFor();
    assert.equal(await game('Mario Kart 64').count(), 0);
    assert.equal(await sheet.evaluate(m => m.scrollWidth <= m.clientWidth + 1), true);
    await sheet.locator('.mem-retro summary').click();
    await sheet.locator('input[type=file]').setInputFiles({
      name:'progress.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify({Results:[
        {Title:'Super Mario 64', ConsoleName:'Nintendo 64', NumAwarded:3, HighestAwardKind:'beaten-hardcore'}
      ]}))
    });
    await mario.getByText('Beaten on RetroAchievements').waitFor();
    assert.equal(await sheet.locator('[data-go]').isDisabled(), true);
    await mario.getByText('Beat it',{exact:true}).click();
    await mario.locator('select').selectOption('1996');
    await sheet.getByText('GameCube',{exact:true}).click();
    await sheet.locator('#mem-era').selectOption('2002');
    const prime = game('Metroid Prime');
    await prime.getByText('Played',{exact:true}).click();
    await prime.locator('[data-hours]').fill('13.5');
    await prime.locator('[data-when]').selectOption('2004');
    await sheet.getByText('Review 2 games').click();
    await sheet.getByText('Check your memories').waitFor();
    assert.match(await sheet.locator('.mem-review').innerText(), /Beaten · 1996 · No hours added/);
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
