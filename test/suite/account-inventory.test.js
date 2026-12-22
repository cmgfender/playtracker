// Check the account summary independently against the raw copies. A single title
// may have multiple imports on one account and separate copies elsewhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, installFetchGuard } from './helpers/ui-e2e-harness.js';

const post=body=>({method:'POST',body});
const patch=body=>({method:'PATCH',body});
const add=(s,name)=>s.ok('/accounts',post({platform:'custom',name,sync:false}));
const report=(s,a,games)=>s.ok('/accounts/'+a.id+'/report',post({games}));
const sum=items=>items.reduce((n,e)=>n+e.playtime_min,0);
const titles=items=>new Set(items.map(e=>e.game_id));
async function setup(t,runtime){
  const guard=installFetchGuard();
  t.after(()=>{guard.restore();assert.deepEqual(guard.external,[]);});
  const s=await startApp({runtime});
  t.after(()=>s.close());
  return s;
}

async function verify(s) {
  const accounts=await s.ok('/accounts');
  const rows=s.db.prepare('SELECT e.*,g.hidden FROM entries e JOIN games g ON e.game_id=g.id').all();
  for(const a of accounts){
    const mine=rows.filter(e=>e.account_id===a.id);
    assert.equal(a.games,mine.length,'unlink snapshot still counts copies');
    assert.equal(a.title_count,titles(mine).size);
    assert.equal(a.hidden_games,titles(mine.filter(e=>e.hidden)).size);
    assert.equal(a.excluded_minutes,sum(mine.filter(e=>e.excluded)));
    assert.equal(a.minutes,sum(mine.filter(e=>!e.excluded)));
    const list=visibility=>s.ok('/games?limit=5000&scope=source&account_id='+a.id+'&hidden='+visibility);
    for(const visibility of ['','only','all']){
      const api=await list(visibility);
      const want=mine.filter(e=>visibility==='all'||!!e.hidden===(visibility==='only'));
      const ids=titles(want);
      assert.equal(api.scope,'source');
      assert.equal(api.total,ids.size);
      assert.deepEqual(new Set(api.items.map(g=>g.id)),ids);
      assert.equal(api.total_minutes,sum(want.filter(e=>!e.excluded)));
      assert.equal(api.items.reduce((v,g)=>v+(g.excluded_minutes??0),0),sum(want.filter(e=>e.excluded)));
    }
  }
  return accounts;
}

for(const runtime of ['server','ios']){
  test(runtime+' • grouping two copies under one title preserves the counted and excluded amounts',async t=>{
    const s=await setup(t,runtime);
    const a=await add(s,'Office');
    await report(s,a,[{id:'a',title:'First name',playtime_minutes:770},{id:'b',title:'Second name',playtime_minutes:27}]);
    const rows=s.db.prepare('SELECT id,game_id FROM entries ORDER BY id').all();
    await verify(s);
    await s.ok('/entries/'+rows[1].id,patch({excluded:true}));
    await s.ok('/games/'+rows[0].game_id+'/merge',post({source_ids:[rows[1].game_id]}));
    await s.ok('/games/'+rows[0].game_id,patch({hidden:true}));
    const [card]=await verify(s);
    assert.deepEqual([card.games,card.title_count,card.hidden_games,card.minutes,card.excluded_minutes],[2,1,1,770,27]);
  });
  test(runtime+' • warm account totals follow a new report, pause, unlink and fresh connection',async t=>{
    const s=await setup(t,runtime);
    const a=await add(s,'Office');
    await verify(s);
    const send=(account,n)=>report(s,account,[{id:'one',title:'Racer',playtime_minutes:n}]);
    await send(a,0);
    await verify(s);
    await send(a,49);
    const [v]=await verify(s);
    assert.equal(v.minutes,49);
    await s.ok('/accounts/'+a.id,patch({enabled:false}));
    const [paused]=await verify(s);
    assert.equal(paused.enabled,false);
    assert.notEqual(v.removal_version,paused.removal_version);
    await s.ok('/accounts/'+a.id+'?if_removal='+paused.removal_version,{method:'DELETE'});
    assert.deepEqual(await verify(s),[]);
    const b=await add(s,'Office');
    assert.notEqual(b.id,a.id);
    assert.equal((await verify(s))[0].minutes,0);
    await send(b,51);
    assert.equal((await verify(s))[0].minutes,51);
  });
  test(runtime+' • overlapping libraries never borrow hours across accounts, even with identical display names',async t=>{
    const s=await setup(t,runtime);
    const accounts=[];
    for(let i=0;i<5;i++){
      const a=await add(s,i<2?'Family':'Tracker '+i);
      accounts.push(a);
      const games=Array.from({length:51+i},(_,n)=>({
        id:'copy'+n, title:n<31?'Shared '+n:'Shelf '+i+' game '+n,
        playtime_minutes:(n+i)%5===0?0:(i+1)*(n+1)*3,
      }));
      await report(s,a,games);
    }
    await verify(s);
    const shared=s.db.prepare("SELECT id FROM games WHERE title='Shared 3'").get().id;
    await s.ok('/games/'+shared,patch({hidden:true}));
    const copies=s.db.prepare('SELECT * FROM entries WHERE game_id=? ORDER BY account_id').all(shared);
    assert.equal(copies.length,5);
    for(const e of copies.slice(0,2))await s.ok('/entries/'+e.id,patch({excluded:true}));
    const cards=await verify(s);
    assert.deepEqual(cards.map(a=>a.hidden_games),[1,1,1,1,1]);
    assert.notEqual(cards[0].minutes,cards[1].minutes);
    await s.ok('/accounts/'+accounts[0].id,{method:'DELETE'});
    const remaining=await verify(s);
    assert.equal(remaining.length,4);
    assert.deepEqual(remaining.map(a=>a.minutes),cards.slice(1).map(a=>a.minutes));
  });
}

for(const runtime of ['server','ios']){
  test(runtime+' • a paused custom tracker accepts no new totals, entries or live updates, then catches up once',async t=>{
    const s=await setup(t,runtime);
    const a=await add(s,'Bedroom'), b=await add(s,'Family');
    const path='/accounts/'+a.id;
    const data=n=>[{id:'game',title:'Moon',playtime_minutes:n}];
    await report(s,a,data(20));
    const row=s.db.prepare('SELECT * FROM entries WHERE account_id=?').get(a.id);
    await s.ok(path,patch({enabled:false}));
    const snapshot=()=>['accounts','entries','games','sessions','presence','syncs'].map(table=>s.db.prepare('SELECT * FROM '+table).all());
    const before=snapshot();
    for(const [endpoint,body] of [
      [path+'/report',{games:data(80)}],
      [path+'/report',{items:[{id:'other',title:'Sun',playtime_hours:9}]}],
      [path+'/presence',{playing:[{id:'game',title:'Moon'}]}],
      ['/entries/'+row.id+'/playtime',{playtime_minutes:80}],
      ['/entries/'+row.id+'/playtime',{playtime_minutes:80,as_platform:true}],
    ]){
      const response=await s.api(endpoint,post(body));
      assert.equal(response.status,409,endpoint);
      assert.match(JSON.stringify(response.body),/paused.*resume/i);
      assert.deepEqual(snapshot(),before,endpoint);
    }
    await report(s,b,[{id:'game',title:'Sun',playtime_minutes:5}]);
    assert.deepEqual((await verify(s)).map(c=>c.minutes),[20,5]);
    await s.ok(path,patch({enabled:true}));
    await report(s,a,data(80));
    const seen=s.db.prepare('SELECT * FROM sessions WHERE entry_id=?').all(row.id);
    await report(s,a,data(80));
    assert.deepEqual(s.db.prepare('SELECT * FROM sessions WHERE entry_id=?').all(row.id),seen);
    assert.deepEqual((await verify(s)).map(c=>c.minutes),[80,5]);
  });
  test(runtime+' • pausing mid-game closes only this tracker and resuming never brings back stale play',async t=>{
    const s=await setup(t,runtime);
    const a=await add(s,'Left'), b=await add(s,'Right');
    const playing=account=>s.ok('/accounts/'+account.id+'/presence',post({playing:[{id:'current',title:account.name}]}));
    await playing(a);
    await playing(b);
    const open=()=>s.db.prepare('SELECT account_id FROM presence WHERE ended_at IS NULL ORDER BY account_id').all().map(x=>x.account_id);
    assert.deepEqual(open(),[a.id,b.id]);
    await s.ok('/accounts/'+a.id,patch({enabled:false}));
    assert.deepEqual(open(),[b.id]);
    await s.ok('/accounts/'+a.id,patch({enabled:true}));
    assert.deepEqual(open(),[b.id]);
    await playing(a);
    assert.deepEqual(open(),[a.id,b.id]);
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM presence WHERE account_id=?').get(a.id).n,2);
  });
}
