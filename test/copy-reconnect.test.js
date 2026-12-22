import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, invariantViolations } from './suite/helpers/ui-e2e-harness.js';

const post = body => ({ method:'POST', body });
const patch = body => ({ method:'PATCH', body });
const gameRef = g => ({ title:g.title, created_at:g.created_at });

for (const runtime of ['server','ios']) {
  async function setup(t,upstairs=180) {
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const report=(id,playtime_minutes)=>s.ok('/accounts/'+id+'/report',post({games:[{id:'same',title:'Hades',playtime_minutes}]}));
    const link=async(name,minutes)=>{
      const account=await s.ok('/accounts',post({platform:'custom',name,sync:false}));
      await report(account.id,minutes);
      return account.id;
    };
    await link('Upstairs',upstairs);
    const dest=await s.ok('/games',post({title:'Hades II',merge:false}));
    const original=await link('Downstairs',600);
    const id=(await s.ok('/games')).items.find(i=>i.title==='Hades').id;
    const current=()=>s.ok('/games/'+id);
    const game=await current();
    assert.equal(game.minutes,upstairs+600);
    const copy=game.entries.find(e=>e.account_id===original);
    const replace=async()=>{
      await s.ok('/accounts/'+original,{method:'DELETE'});
      const replacement=await link('New tracker',600);
      const next=await current();
      const other=next.entries.find(e=>e.account_id===replacement);
      assert.notEqual(original,replacement);
      assert.equal(copy.id,other.id);
      assert.equal(next.minutes,upstairs+600);
      assert.deepEqual(gameRef(game),gameRef(next));
    };
    return {s,dest,original,game,copy,current,replace,report};
  }

  for (const task of ['exclude','split','move','history','hours']) test(runtime+' • a pending '+task+' cannot change a replacement account with the same title and time',async t=>{
    const {s,dest,game,copy,current,replace}=await setup(t);
    const guard={expected_game:gameRef(game),expected_copy:copy.copy_version};
    const entry='/entries/'+copy.id;
    const [path,req]={
      exclude:[entry,patch({...guard,excluded:true})],
      split:[entry+'/split',post(guard)],
      move:[entry+'/move',post({...guard,game_id:dest.id})],
      history:[entry+'/history',patch({...guard,mode:'undated'})],
      hours:[entry,patch({...guard,playtime_min:120})],
    }[task];
    const preview=await s.api(path+'?dry_run=true',req);
    assert.equal(preview.status,200,preview.body?.error);
    await replace();
    const old=await s.api(path,req);
    assert.equal(old.status,409,task+' on a new account');
    assert.equal((await current()).minutes,780);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
  test(runtime+' • an old correction cannot preview on a replacement with identical minutes',async t=>{
    const {s,game,copy,replace}=await setup(t);
    const action={type:'hours',entry:copy.id,game:game.id,expected:600,minutes:500,expected_game:gameRef(game),expected_copy:copy.copy_version};
    const preview=()=>s.api('/librarian/apply?dry_run=true',post({actions:[action]}));
    assert.equal((await preview()).status,200);
    await replace();
    assert.equal((await preview()).status,409);
  });

  test(runtime+' • a sync with changed minutes requires fresh approval, an unchanged one does not',async t=>{
    const {s,game,original,report,copy,current}=await setup(t);
    const path='/entries/'+copy.id;
    const req=patch({excluded:true,expected_copy:copy.copy_version});
    await report(original,600);
    assert.equal((await s.api(path+'?dry_run=true',req)).status,200);
    await report(original,615);
    assert.equal((await s.api(path,req)).status,409);
    assert.equal((await current()).minutes,795);
    const fresh=(await current()).entries.find(e=>e.id===copy.id);
    const saved=await s.ok(path,patch({excluded:true,expected_copy:fresh.copy_version}));
    assert.equal((await current()).minutes,180);
    await s.ok('/changes/'+saved.change.id+'/undo',post({}));
    assert.equal((await current()).minutes,795);
    assert.equal((await current()).id,game.id);
  });

  test(runtime+' • the dates list and detail screen guard the same account before a swap',async t=>{
    const {s,copy,replace}=await setup(t);
    const path='/entries/'+copy.id+'/history';
    const ctx=await s.ok(path+'/context');
    const list=(await s.ok('/history/review')).items.find(x=>x.entry_id===copy.id);
    assert.ok(list?.copy_version);
    assert.equal(ctx.copy_version,copy.copy_version);
    assert.equal(list.copy_version,copy.copy_version);
    await replace();
    assert.equal((await s.api(path,patch({expected_copy:list.copy_version,mode:'undated'}))).status,409);
  });

  const missing=async s=>(await s.ok('/librarian/checks/gone')).items;
  const dismiss=(s,items)=>s.api('/librarian/checks/gone/dismiss',post({
    game_ids:[...new Set(items.map(x=>x.game_id))],
    copies:items.map(({game_id,why})=>({game_id,entry_id:why.entry_id,copy_version:why.copy_version})),
  }));
  for (const choice of ['kept','later','both']) test(runtime+' • '+choice+' is about these two copies, not the next account in the same slot',async t=>{
    const {s,replace,report,original}=await setup(t,600);
    const pairs=async()=> (await s.ok('/duplicates')).double_counted;
    const issue=async()=> (await s.ok('/librarian')).issues.find(i=>i.action?.type==='exclude');
    const [row]=await pairs();
    const item=await issue();
    if(choice==='both') await s.ok('/duplicates/dismiss',post({key:row.key,review:{key:row.key,version:row.version}}));
    else await s.ok('/librarian/decision',post({id:item.id,state:choice,expected_state:item.state,review:item.review}));
    await report(original,601);
    assert.equal((await pairs()).length,0,'a routine sync keeps the answer');
    await replace();
    assert.equal((await pairs()).length,1,'a new account needs its own decision');
    assert.equal((await issue()).state,'open');
    assert.deepEqual(invariantViolations(s.db),[]);
  });

  test(runtime+' • unlink removes only answers tied to the outgoing account on older libraries', async t=>{
    const {s,copy,game,replace}=await setup(t,600);
    const [pair]=(await s.ok('/duplicates')).double_counted;
    const oldKey=pair.key.split(':').slice(0,3).join(':');
    const prefix='lib:'+game.created_at+':';
    const other=game.entries.find(e=>e.id!==copy.id);
    const keep=[prefix+'estimate:'+other.id,'check:finished-no-play:'+game.id,prefix+'double:101:102','still:'+game.id];
    const retired=[prefix+oldKey,oldKey,prefix+'date:'+copy.id,prefix+'typed:22:'+copy.id];
    const save=s.db.prepare('INSERT INTO dismissed_duplicates(key,created_at) VALUES (?,?)');
    for (const key of [...keep,...retired]) save.run(key,0);
    assert.equal((await s.ok('/duplicates')).double_counted.length,0);
    await replace();
    assert.deepEqual(s.db.prepare('SELECT key FROM dismissed_duplicates').all().map(x=>x.key).sort(),keep.sort());
    assert.equal((await s.ok('/duplicates')).double_counted.length,1);
    assert.deepEqual(invariantViolations(s.db),[]);
  });

  test(runtime+' • missing copies have only their own platform, even when the same game has other editions',async t=>{
    const {s,game,copy}=await setup(t);
    s.db.prepare('UPDATE entries SET missing_since=? WHERE game_id=?').run(Date.now()-86400000,game.id);
    s.db.prepare("UPDATE entries SET meta=json_set(COALESCE(meta,'{}'),'$.played_on','GameCube') WHERE id=?").run(copy.id);
    const rows=await missing(s);
    assert.deepEqual(rows.find(x=>x.why.entry_id===copy.id).systems,['GameCube']);
    assert.deepEqual(rows.find(x=>x.why.entry_id!==copy.id).systems,['Custom tracker']);
    s.db.prepare("UPDATE entries SET account_id=NULL WHERE game_id=? AND id<>?").run(game.id,copy.id);
    assert.deepEqual((await missing(s)).find(x=>x.why.entry_id!==copy.id).systems,['Import']);
  });
  test(runtime+' • a metadata refresh does not reopen the same absence',async t=>{
    const {s,copy}=await setup(t);
    const mark=s.db.prepare('UPDATE entries SET missing_since=? WHERE id=?');
    mark.run(Date.now()-86400000,copy.id);
    const items=await missing(s);
    assert.equal((await dismiss(s,items)).status,200);
    s.db.prepare("UPDATE entries SET meta=json_set(COALESCE(meta,'{}'),'$.cover_url','cover2') WHERE id=?").run(copy.id);
    assert.equal((await missing(s)).length,0);
    mark.run(null,copy.id);
    mark.run(Date.now()+1000,copy.id);
    assert.equal((await missing(s)).length,1);
  });

  test(runtime+' • a legacy decision about a missing game does not hide later disappearances',async t=>{
    const {s,game,copy}=await setup(t);
    const mark=s.db.prepare('UPDATE entries SET missing_since=? WHERE id=?');
    mark.run(Date.now()-86400000,copy.id);
    s.db.prepare('INSERT INTO dismissed_duplicates(key,created_at) VALUES(?,?)').run('check:gone:'+game.id,Date.now());
    assert.equal((await missing(s)).length,0);
    mark.run(null,copy.id);
    mark.run(Date.now()+1000,copy.id);
    assert.equal((await missing(s)).length,1);
  });

  test(runtime+' • a returned game cannot be excluded or dismissed from its old warning',async t=>{
    const {s,copy,current}=await setup(t);
    s.db.prepare('UPDATE entries SET missing_since=? WHERE id=?').run(Date.now()-86400000,copy.id);
    const [gone]=await missing(s);
    assert.ok(gone.why.copy_version);
    s.db.prepare('UPDATE entries SET missing_since=NULL WHERE id=?').run(copy.id);
    assert.equal((await s.api('/entries/'+copy.id,patch({expected_copy:gone.why.copy_version,excluded:true}))).status,409);
    assert.equal((await dismiss(s,[gone])).status,409);
    assert.equal((await current()).minutes,780);
  });

  test(runtime+' • two missing copies get separate decisions, including undo and later removals',async t=>{
    const {s,game,current}=await setup(t);
    const mark=s.db.prepare('UPDATE entries SET missing_since=? WHERE game_id=?');
    const now=Date.now();
    mark.run(now-86400000,game.id);
    const items=await missing(s);
    assert.equal(items.length,2);
    const check=await s.ok('/games/'+game.id+'/checkup');
    assert.equal(check.suggestions.findings.filter(x=>x.id==='gone').length,2);
    const first=await dismiss(s,[items[0]]);
    assert.equal(first.status,200);
    assert.deepEqual((await missing(s)).map(x=>x.why.entry_id),[items[1].why.entry_id]);
    await s.ok('/duplicates/dismissed',{method:'DELETE'});
    assert.equal((await missing(s)).length,1);
    await s.ok('/changes/'+first.body.change.id+'/undo',post({}));
    assert.equal((await missing(s)).length,2);
    assert.equal((await dismiss(s,items)).body.count,2);
    assert.equal((await missing(s)).length,0);
    mark.run(now,game.id);
    assert.equal((await missing(s)).length,2);
    assert.equal((await current()).minutes,780);
  });

  test(runtime+' • a stale batch leaves the remaining missing copy for review',async t=>{
    const {s,game,copy}=await setup(t);
    s.db.prepare('UPDATE entries SET missing_since=? WHERE game_id=?').run(Date.now()-86400000,game.id);
    const items=await missing(s);
    s.db.prepare('UPDATE entries SET missing_since=NULL WHERE id=?').run(copy.id);
    assert.equal((await dismiss(s,items)).status,409);
    assert.equal((await missing(s)).length,1);
  });

}
