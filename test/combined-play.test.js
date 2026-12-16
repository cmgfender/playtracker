// One Add play sentence in the server and iPhone request handler, with a
// disposable on-disk library. No HTTP listener or provider required.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as engine from '../src/embedded.js';

const row=i=>({minutes:i+1,date:'2025-05-01',note:'Session '+i});
const pair=[{...row(0),minutes:60},{...row(1),minutes:120,date:'2025-05-02'}];

async function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'combined-add-play-'));
  const dbFile=join(dir,'library.db');
  t.after(()=>{engine.stop();rmSync(dir,{recursive:true,force:true});});
  const open=()=>engine.start({dbFile,scheduler:false,platforms:[]});
  const restart=()=>{engine.stop();open();};
  open();
  async function call(path,body,status=200){
    const res=await engine.handle({method:body?'POST':'GET',url:'/api/v1'+path,
      headers:{'content-type':'application/json'},body:body?Buffer.from(JSON.stringify(body)).toString('base64'):null});
    const json=JSON.parse(Buffer.from(res.body).toString());
    assert.equal(res.status,status,JSON.stringify(json).slice(0,260));
    return json;
  }
  const game=await call('/games',{title:'Portal 2'});
  const path='/games/'+game.id;
  const add=(body,status,dry=false)=>call(path+'/add-play'+(dry?'?dry_run=true':''),body,status);
  const minutes=async()=>(await call(path)).minutes;
  const undo=change=>call('/changes/'+change.id+'/undo',{});
  const changes=async()=>(await call('/changes')).items.length;
  return {call,add,minutes,undo,changes,restart,dbFile,game};
}

for(const n of [2,3,10,40]){
  for(const mixed of [false,true]){
    test('One preview, commit and Undo for '+n+' parts, including old play = '+mixed,async t=>{
      const h=await setup(t);
      const body={sessions:Array.from({length:n-Number(mixed)},(_,i)=>row(i)),expected_game:{title:h.game.title}};
      if(mixed) body.plays=[{platform:'Xbox 360',year:2012,minutes:300,status:'beaten',kept_playing:true}];
      const total=(mixed?300:0)+body.sessions.reduce((sum,s)=>sum+s.minutes,0);
      const before=await h.changes();
      for(let i=0;i<2;i++){
        const preview=await h.add(body,200,true);
        assert.equal(preview.effect.total.after,total);
        assert.equal(await h.minutes(),0);
        assert.equal(await h.changes(),before);
      }
      const saved=await h.add(body);
      assert.equal(saved.session_ids.length,body.sessions.length);
      assert.equal(saved.playthrough_ids.length,Number(mixed));
      assert.equal(saved.change.can_undo,true);
      h.restart();
      assert.equal(await h.changes(),before+1);
      assert.equal(await h.minutes(),total);
      const undone=await h.undo(saved.change);
      h.restart();
      assert.equal(await h.minutes(),0);
      assert.equal((await h.call('/sessions')).total,0);
      await h.undo(undone.change);
      h.restart();
      assert.equal(await h.minutes(),total);
      assert.equal((await h.call('/sessions')).items.filter(s=>s.note?.startsWith('Session ')).length,body.sessions.length);
    });
  }
}

for(const [reason,body,status=400] of [
  ['missing rows',{}], ['empty',{sessions:[]}], ['another game',{sessions:[row(1),{...row(2),game_id:77}]}],
  ['malformed session',{sessions:[row(1),null]}], ['zero duration',{sessions:[row(1),{minutes:0}]}],
  ['future',{sessions:[row(1),{minutes:4,date:'2099-02-03'}]}],
  ['stale game',{expected_game:{title:'An older copy'},sessions:pair},409],
  ['stale second selection',{sessions:[row(2),{...row(3),expected_game:{title:'Portal'}}]},409],
  ['more than 40',{sessions:Array.from({length:41},(_,i)=>row(i))}],
  ['mixed limit',{sessions:Array.from({length:40},(_,i)=>row(i)),plays:[{year:2012,platform:'Xbox'}]}],
  ['invalid history',{sessions:pair,plays:[{platform:'Xbox',year:2099}]}]
]) test('Never commit a partial entry • '+reason,async t=>{
  const h=await setup(t);
  const before=await h.changes();
  for(const dry of [true,false]) await h.add(body,status,dry);
  h.restart();
  assert.equal(await h.minutes(),0);
  assert.equal(await h.changes(),before);
});

test('An interrupted second insert rolls back the first session, status and the remembered play',async t=>{
  const h=await setup(t);
  const before=await h.changes();
  const db=new DatabaseSync(h.dbFile);
  try{
    db.exec("CREATE TRIGGER stop_second BEFORE INSERT ON sessions WHEN NEW.note='Session 1' BEGIN SELECT RAISE(ABORT,'Test interruption'); END");
  }finally{db.close();}
  const body={sessions:pair,plays:[{platform:'Xbox 360',year:2012,minutes:300,status:'beaten'}]};
  await h.add(body,500);
  h.restart();
  assert.equal(await h.minutes(),0);
  assert.equal(await h.changes(),before);
  assert.equal((await h.call('/sessions')).total,0);
  assert.notEqual((await h.call('/games/'+h.game.id)).status,'beaten');
});

test('One session before GoldenEye launched rejects both days and names the second one',async t=>{
  const h=await setup(t);
  const game=await h.call('/playthroughs/bulk',{remember:true,rows:[{title:'GoldenEye 007',platform:'n64',year:1997,minutes:60}]});
  const path='/games/'+game.game_ids[0];
  const body={sessions:[{date:'1997-08-25',minutes:75},{date:'1997-08-24',minutes:30}]};
  for(const suffix of ['?dry_run=true','']){
    const rejected=await h.call(path+'/add-play'+suffix,body,400);
    assert.match(rejected.error,/Session 2.*1997-08-25/);
  }
  h.restart();
  assert.equal((await h.call(path)).minutes,60);
});

test('A play of the original and a later session on the remaster stay separate through one Undo and Redo',async t=>{
  const h=await setup(t);
  const title='The Elder Scrolls IV: Oblivion';
  const old=await h.call('/games',{title,merge:false});
  const current=await h.call('/games',{title:title+' Remastered',merge:false});
  const path='/games/'+current.id;
  const body={plays:[{platform:'Xbox 360',year:2006,release:'original',minutes:300}],sessions:[{minutes:45,date:'2026-01-02'}]};
  const totals=async()=>[(await h.call('/games/'+old.id)).minutes,(await h.call(path)).minutes];
  const preview=await h.call(path+'/add-play?dry_run=true',body);
  assert.deepEqual(await totals(),[0,0]);
  assert.equal(preview.effect.games.length,2);
  const saved=await h.call(path+'/add-play',body);
  h.restart();
  assert.deepEqual(await totals(),[300,45]);
  const undone=await h.undo(saved.change);
  assert.deepEqual(await totals(),[0,0]);
  await h.undo(undone.change);
  assert.deepEqual(await totals(),[300,45]);
  assert.match(saved.change.label,/across 2 games/);
  const history=await h.call(path+'/playthroughs?dry_run=true',{plays:body.plays});
  assert.ok(history.label.includes(title));
  assert.ok(!history.label.includes('Remastered'), history.label);
  const both=await h.call(path+'/playthroughs?dry_run=true',{plays:[...body.plays,{platform:'Xbox Series X',year:2026,minutes:20,release:'this'}]});
  assert.match(both.label,/across 2 games/);
});

test('Remembered detail • ten consecutive reversals stay in step with Recent fixes',async t=>{
  const h=await setup(t);
  const saved=await h.call('/playthroughs/bulk',{remember:true,rows:[{title:'Super Smash Bros. Melee',platform:'gamecube',status:'beaten',minutes:90}]});
  const game=await h.call('/games/'+saved.game_ids[0]);
  const id=game.entries[0].id;
  const response=await engine.handle({method:'PATCH',url:'/api/v1/entries/'+id,
    headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify({kept_playing:true})).toString('base64')});
  assert.equal(response.status,200);
  let {change}=JSON.parse(Buffer.from(response.body).toString());
  for(let n=1;n<=10;n++){
    ({change}=await h.undo(change));
    if(n%2===0) h.restart();
    const stored=await h.call('/games/'+game.id);
    assert.equal(stored.minutes,90);
    assert.equal(stored.entries.length,1);
    assert.equal(!!stored.entries[0].meta.kept_playing,n%2===0);
    const recent=(await h.call('/changes')).items[0];
    assert.equal(recent.id,change.id);
    assert.equal(recent.redo,n%2===1);
    assert.equal(change.redo,recent.redo);
  }
});

test('After a server error only an absent manual play permits another save',async t=>{
  const {call,restart,game}=await setup(t);
  const script=readFileSync(new URL('../public/pages/shared.js',import.meta.url),'utf8');
  const body=script.slice(script.indexOf('async function absentAfterError('),script.indexOf('function localInput('));
  const check=new Function('api',body+'\nreturn absentAfterError;');
  const read=check((path,options)=>{
    assert.equal(options.live,true);
    return call(path);
  });
  const end=Date.parse('2025-12-02T01:15:00Z');
  const busy={status:500,data:{error:'Database unavailable'}};
  const tryAgain=(fn,note='Level 4',error=busy)=>fn(error,game,end,60,note);
  assert.equal(await tryAgain(read),true);
  await call('/sessions',{game_id:game.id,minutes:60,ended_at:end,note:'First try'});
  assert.equal(await tryAgain(read),true);
  assert.equal(await tryAgain(read,'First try'),false);
  await call('/sessions',{game_id:game.id,minutes:60,ended_at:end,note:'Level 4'});
  restart();
  assert.equal(await tryAgain(read),false);
  assert.equal(await tryAgain(read,'  Level 4 '),false);
  assert.equal(await tryAgain(read,'Another',{status:502}),false);
  assert.equal(await tryAgain(read,'Another',{}),false);
  for(const partial of [null,{}, {total:1,items:[]},{total:1,items:[{}]}]){
    assert.equal(await tryAgain(check(async()=>partial)),false);
  }
  assert.equal(await tryAgain(check(async()=>{throw Error('Offline');})),false);
  assert.equal((await call('/sessions')).total,2);
});
