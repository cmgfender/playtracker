// Restore from the shipped migration steps. The saved file must stay
// byte-identical, and a preview must never replace a game or a sign-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { sweepPartials } from '../src/services/backup.js';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { MIGRATIONS, SCHEMA_VERSION } from '../src/db.js';
import * as engine from '../src/embedded.js';

function fixture(t, version, scenario='') {
  const root=mkdtempSync(join(tmpdir(),'vestigo-restore-schema-'));
  t.after(()=>{engine.stop();rmSync(root,{force:true,recursive:true});});
  const dbFile=join(root,'phone.db');
  const open=()=>engine.start({dbFile,scheduler:false,platforms:[]});
  open();
  const dir=join(root,'backups');
  mkdirSync(dir,{recursive:true});
  const name=scenario==='iCloud'?'vestigo-from-icloud-2026-12-07-140001_4427.db':'vestigo-2026-12-07-140001.db';
  const file=join(dir,name);
  const original=new DatabaseSync(file);
  try{
    for(const step of MIGRATIONS.slice(0,version)){
      if(typeof step==='string')original.exec(step);
      else step(original);
    }
    original.exec('PRAGMA user_version='+version);
    if(version) original.exec("INSERT INTO games(title,norm_title,created_at,updated_at,favorite,notes) VALUES('Older','older',1,1,1,'A private note')");
    if(version) original.exec("INSERT INTO entries(game_id,platform,ext_id,title,first_seen_at) VALUES(1,'manual','manual:1','Older',1)");
    if(scenario==='changed accounts')original.exec("INSERT INTO accounts(platform,name,config,created_at) VALUES('steam','Another account','{}',4)");
    if(scenario==='missing table')original.exec('DROP TABLE game_meta');
    if(scenario==='unreadable session evidence')original.exec('DROP TABLE presence');
  } finally{original.close();}
  if(scenario==='broken copy')writeFileSync(file,'This is not SQLite');
  const digest=()=>createHash('sha256').update(readFileSync(file)).digest('hex');
  const before=digest();
  function clean(){
    assert.equal(digest(),before,'backup bytes changed');
    assert.deepEqual(readdirSync(dir).filter(name=>name.includes('.partial')),[]);
  }
  async function call(path,body,status=200){
    const r=await engine.handle({url:'/api/v1'+path,method:body?'POST':'GET',
      headers:{'content-type':'application/json'},body:body?Buffer.from(JSON.stringify(body)).toString('base64'):null});
    const result=JSON.parse(Buffer.from(r.body).toString());
    assert.equal(r.status,status,JSON.stringify(result).slice(0,180));
    return result;
  }
  const route='/backups/'+name+'/restore';
  return {call,clean,dir,restart:()=>{engine.stop();open();},preview:status=>call(route+'?dry_run=true',{},status),
    restore:(token,status)=>call(route,{token},status)};
}

for(let version=1;version<=SCHEMA_VERSION;version++) {
  test('Restore a saved library • schema '+version,async t=>{
    const h=fixture(t,version);
    await h.call('/games',{title:'Current'});
    const preview=await h.preview();
    assert.equal(Boolean(preview.upgraded),version<SCHEMA_VERSION);
    assert.equal(preview.after.games,1);
    assert.ok(!JSON.stringify(preview).includes('A private note'));
    h.clean();
    const titles=async()=> (await h.call('/games')).items.map(g=>g.title);
    assert.deepEqual(await titles(),['Current']);
    await h.call('/games',{title:'Late change'});
    await h.restore(preview.token,409);
    h.clean();
    const fresh=await h.preview();
    assert.equal(fresh.before.games,2);
    const applied=await h.restore(fresh.token);
    assert.ok(applied.safety);
    await h.restore(fresh.token,409);
    h.restart();
    assert.deepEqual(await titles(),['Older']);
    const saved=await h.call('/games/1');
    assert.equal(saved.notes,'A private note');
    assert.ok(saved.favorite);
    h.clean();
  });
}

for (const version of [SCHEMA_VERSION - 1, SCHEMA_VERSION]) {
  test('Restore repairs a late start from the saved sighting without reviving presence, schema ' + version, async t => {
    const h = fixture(t, version);
    const file = join(h.dir, 'vestigo-2026-12-07-140001.db');
    const live = new DatabaseSync(join(h.dir, '..', 'phone.db'));
    const saved = new DatabaseSync(file);
    t.after(() => live.close());
    const at = Date.UTC(2026, 9, 15, 12);
    const minute = 60_000;
    try {
      const account = "INSERT INTO accounts(id, platform, name, created_at) VALUES (1, 'xbox', 'One', 1)";
      live.exec(account);
      saved.exec(account);
      saved.exec(`UPDATE entries SET account_id=1, platform='xbox', ext_id='a', playtime_min=34 WHERE id=1;
        INSERT INTO sessions(id, entry_id, source, kind, started_at, ended_at, window_start, window_end, minutes, created_at)
          VALUES (1, 1, 'sync', 'play', ${at}, ${at + 25 * minute}, ${at}, ${at + 25 * minute}, 34, ${at});
        INSERT INTO presence(account_id, ext_id, started_at, last_seen_at, ended_at, session_id)
          VALUES (1, 'a', ${at}, ${at + 25 * minute}, ${at + 25 * minute}, 1);
        INSERT INTO presence(account_id, ext_id, started_at, last_seen_at, ended_at)
          VALUES (1, 'b', ${at - 40 * minute}, ${at - 4 * minute}, ${at - 4 * minute})`);
    } finally { saved.close(); }
    const original = readFileSync(file);
    const preview = await h.preview();
    assert.equal(live.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0);
    await h.restore(preview.token);
    assert.equal(live.prepare('SELECT COUNT(*) n FROM presence').get().n, 0);
    const row = live.prepare('SELECT started_at, minutes FROM sessions WHERE id=1').get();
    assert.deepEqual({ ...row }, { started_at: at - 4 * minute, minutes: 34 });
    assert.deepEqual(readFileSync(file), original);
    assert.equal((await h.preview()).games.modified, 0);
    assert.ok(!readdirSync(h.dir).some(f => f.includes('.partial')));
  });
}

for(const [scenario,version] of [['newer version',SCHEMA_VERSION+1],['unversioned',0],['changed accounts',21],['broken copy',21],['missing table',21],['unreadable session evidence',SCHEMA_VERSION]]) {
  test('Refuse an unsafe recovery • '+scenario,async t=>{
    const h=fixture(t,version,scenario);
    await h.call('/games',{title:'Current'});
    const result=await h.preview(409);
    if(scenario==='newer version') assert.match(result.error,/newer version/);
    if(scenario==='unreadable session evidence'||scenario==='broken copy') {
      assert.match(result.error,/integrity check/);
      assert.doesNotMatch(result.error,/free space|no such table|SQLite/i);
    }
    assert.equal(result.token,undefined);
    h.clean();
    h.restart();
    assert.deepEqual((await h.call('/games')).items.map(g=>g.title),['Current']);
  });
}

test('Cleanup denial cannot hide a committed restore or leave an old iCloud working copy forever',async t=>{
  const h=fixture(t,21,'iCloud');
  await h.call('/games',{title:'Current'});
  const preview=await h.preview();
  const unlink=fs.unlinkSync;
  let denied=0;
  const mocked=t.mock.method(fs,'unlinkSync',function(file){
    if(file.startsWith(h.dir) && file.endsWith('.partial')){
      denied++;
      throw Object.assign(new Error('Denied'),{code:'EACCES'});
    }
    return unlink(file);
  });
  try {
    const result=await h.restore(preview.token);
    assert.equal(result.ok,true);
    assert.ok(result.safety);
  } finally { mocked.mock.restore(); }
  assert.equal(denied,1);
  assert.deepEqual(sweepPartials(h.dir),[]);
  assert.equal(sweepPartials(h.dir, Date.now()+7200000).length,1);
  h.clean();
  h.restart();
  assert.deepEqual((await h.call('/games')).items.map(g=>g.title),['Older']);
});

test('a file reviewed before a restore cannot write to a different one-game library', async t => {
  const h = fixture(t, SCHEMA_VERSION);
  await h.call('/games', { title: 'Current' });
  const file = { games: [{ title: 'From file', minutes: 120 }] };
  const review = await h.call('/import?dry_run=true', file);
  const backup = await h.preview();
  assert.deepEqual(backup.before, backup.after);
  await h.restore(backup.token);
  const before = readdirSync(h.dir).sort();
  await h.call('/import?if_preview=' + review.preview_id, file, 412);
  assert.deepEqual(readdirSync(h.dir).sort(), before, 'an expired review must not rotate a backup');
  assert.deepEqual((await h.call('/games')).items.map(g => g.title), ['Older']);
  const fresh = await h.call('/import?dry_run=true', file);
  await h.call('/import?if_preview=' + fresh.preview_id, file);
  assert.deepEqual((await h.call('/games')).items.map(g => g.title).sort(), ['From file', 'Older']);
});

test('Restore brings back when games were rated and the forecasts they had', async t=>{
  const h=fixture(t,SCHEMA_VERSION);
  const file=join(h.dir,'vestigo-2026-12-07-140001.db');
  const saved=new DatabaseSync(file);
  saved.exec('UPDATE games SET rating=9; INSERT INTO rating_dates VALUES(1,1700000000000); INSERT INTO game_forecasts VALUES(1,8.5,7,1690000000000)');
  saved.close();
  await h.call('/games',{title:'Current'});
  const forecasts=async()=> (await h.call('/suggest/feedback')).forecasts;
  assert.equal((await forecasts()).graded,0);
  const preview=await h.preview();
  assert.ok(!('rating_dates' in preview.games.recordsChanged) && !('game_forecasts' in preview.games.recordsChanged));
  await h.restore(preview.token);
  assert.deepEqual(await forecasts(),{saved:1,graded:1,error:0.5,usual_error:2});
  // the copy just restored is what the library holds: another look finds nothing to change
  const again=await h.preview();
  assert.deepEqual([again.games.added,again.games.removed,again.games.modified],[0,0,0]);
});

test('A copy from before consoles had one name takes the names of this version', async t=>{
  const h=fixture(t,25);
  const saved=new DatabaseSync(join(h.dir,'vestigo-2026-12-07-140001.db'));
  saved.exec("INSERT INTO entries(game_id,platform,ext_id,title,first_seen_at) VALUES(1,'super-nintendo-entertainment-sys','import:older','Older',1)");
  saved.close();
  const {token}=await h.preview();
  await h.restore(token);
  const {entries}=await h.call('/games/1');
  assert.deepEqual(entries.map(e=>e.platform).sort(),['manual','snes']);
});

test('A replacement library clears the active draft and rejects a delayed save from the old library',async t=>{
  const h=fixture(t,SCHEMA_VERSION);
  const path='/librarian/remember-draft';
  const {revision}=await h.call(path);
  const data={v:1,platform:'gba',touring:true,route:{ids:['gba']},picks:[],maybes:['gba:Golden Sun']};
  const saved=await h.call(path,{revision,data});
  h.restart();
  const preview=await h.preview();
  assert.deepEqual((await h.call(path)).data.maybes,data.maybes);
  await h.restore(preview.token);
  await h.call(path,{revision:saved.revision,data},409);
  assert.equal((await h.call(path)).data,null);
  h.clean();
});
