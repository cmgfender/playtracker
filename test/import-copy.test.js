// Bug scan 4 (Dec 2026): proved first, kept fixed here.
process.env.TZ = 'America/New_York';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { clock, local, startApp, guardNetwork, restoreNetwork } from './suite/helpers/sessions-stats-harness.js';

test('importing a spreadsheet or your own export saves a copy of the library first, like the other imports', async () => {
  guardNetwork(); clock.install(local(2025, 3, 1, 12));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-imp-'));
  const h = await startApp({ dbFile: path.join(dir, 'vestigo.db') });
  try {
    await h.post('/games', { title: 'Hades', merge: false });
    const csv = 'title,platform,playtime_hours,status\nHades,Steam,9999,abandoned\nCeleste,Switch,12,beaten\n';
    const r = await h.call('POST', '/import', csv, { 'content-type': 'text/csv' });
    assert.equal(r.status, 200);
    const yam = await h.call('POST', '/import/yamtrack', 'media_id,source,media_type,title\n', { 'content-type': 'text/csv' });
    const files = fs.existsSync(path.join(dir, 'backups')) ? fs.readdirSync(path.join(dir, 'backups')) : [];
    assert.ok('backup' in r.body, 'the CSV import names the copy it saved (Yamtrack/GameTrack/TrueAchievements imports do)');
  } finally { await h.close(); clock.uninstall(); restoreNetwork(); fs.rmSync(dir, { recursive: true, force: true }); }
});

for (const action of ['import','restore']) {
  test('failed safety copy refuses ' + action + ' without exposing a path or changing records', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-copy-'));
    const h = await startApp({dbFile:path.join(dir, 'vestigo.db')});
    t.after(() => { h.close(); fs.rmSync(dir, {recursive:true, force:true}); });
    await h.post('/games', {title:'Winter'});
    const saved = await h.post('/backups');
    await h.post('/games', {title:'Lake'});
    const restore = action === 'restore';
    const route = restore ? '/backups/' + saved.name + '/restore' : '/import';
    const payload = async () => restore ? {token:(await h.post(route+'?dry_run=true')).token} :
      {games:[{title:'Island', playtime_minutes:65}]};
    const fault = t.mock.method(h.inst.app.backups, restore ? 'beforeRestore' : 'beforeImport', async () => {
      throw new Error('ENOSPC rename ' + path.join(dir, 'private.db'));
    });
    const r = await h.call('POST',route,await payload());
    assert.equal(r.status,409);
    assert.match(r.body.error,/safety copy/i);
    assert.match(r.body.error,/unchanged/i);
    assert.ok(!r.body.error.includes(dir));
    assert.equal((await h.get('/games')).total,2);
    fault.mock.restore();
    await h.post(route,await payload());
    assert.equal((await h.get('/games')).total,restore ? 1 : 3);
  });
}

test('The reviewed totals survive an actual safety copy and a restart invalidates an old preview',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vg-preview-'));
  const dbFile=path.join(dir,'vestigo.db');
  let h=await startApp({dbFile});
  t.after(async()=>{await h.close();fs.rmSync(dir,{recursive:true,force:true});});
  await h.post('/games',{title:'Together',history:{minutes:77}});
  const data={games:[{title:'Past',minutes:675},{title:'Spare',minutes:333,excluded:true}]};
  const first=await h.post('/import?dry_run=true',data);
  assert.ok(first.preview_id);
  assert.deepEqual(first.library.before,{games:1,minutes:77,excluded_minutes:0});
  assert.deepEqual(first.library.after,{games:3,minutes:752,excluded_minutes:333});
  await h.close();
  h=await startApp({dbFile});
  const send=id=>h.call('POST','/import?if_preview='+encodeURIComponent(id),data);
  assert.equal((await send(first.preview_id)).status,412);
  assert.equal((await h.get('/games')).total,1);
  const second=await h.post('/import?dry_run=true',data);
  const receipt=await send(second.preview_id);
  assert.equal(receipt.status,200,JSON.stringify(receipt.body));
  assert.ok(fs.existsSync(path.join(dir,'backups',receipt.body.backup)));
  assert.deepEqual(receipt.body.library,second.library);
  const life=await h.get('/stats/lifetime');
  assert.deepEqual([life.games,life.total_minutes,life.excluded_minutes],[3,752,333]);
});
