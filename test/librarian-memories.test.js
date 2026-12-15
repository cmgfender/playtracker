import test from 'node:test';
import assert from 'node:assert/strict';
import {startApp,invariantViolations} from './suite/helpers/ui-e2e-harness.js';
import {memoryRows} from '../public/memories.js';
import {exportChunks} from '../src/services/importer.js';

const post=body=>({method:'POST',body});
const patch=body=>({method:'PATCH',body});
const bulk='/playthroughs/bulk';
const melee={title:'Super Smash Bros. Melee',platform:'gamecube',status:'beaten',year:null,minutes:null,kept_playing:true};
const after={remember:true,rows:[melee]};
const setups=async(t,runtime)=>{
  const s=await startApp({runtime});
  t.after(()=>s.close());
  return s;
};
const undo=(s,change)=>s.ok('/changes/'+change.id+'/undo',post({}));
const read=(s,id)=>s.ok('/games/'+id);
const empty=s=>assert.equal(s.db.prepare('SELECT count(*) n FROM games').get().n,0);
const days=s=>s.db.prepare('SELECT count(*) n FROM play_days').get().n;
const summary=s=>s.db.prepare('SELECT g.status,g.started_on,g.beaten_on,g.completed_on,e.playtime_min,e.first_played_at,e.last_played_at,e.meta FROM games g JOIN entries e ON e.game_id=g.id').get();

for(const runtime of ['server','ios']) {
  for(const status of [null,'playing','paused','dropped','beaten','completed']){
    for(const more of (['beaten','completed'].includes(status) ? [true,false] : [false])) {
      test(runtime+' • '+(status||'played')+(more?' and kept playing':'')+' • optional year and time are independent',async t=>{
        const s=await setups(t,runtime);
        for(const year of [null,2001,2006]){
          for(const minutes of [null,30,1530]){
            const picks=new Map([[melee.title,{game:melee,year:year?String(year):'',hours:minutes?String(minutes/60):'',status,kept:more}]]);
            const rows=memoryRows(picks);
            const payload=post({remember:true,rows});
            const preview=await s.ok(bulk+'?dry_run=true',payload);
            assert.equal(preview.effect.total.after-preview.effect.total.before,minutes || 0);
            empty(s);
            const result=await s.ok(bulk,payload);
            const row=summary(s);
            assert.equal(row.status,status||'unset');
            assert.equal(row.playtime_min,minutes||0);
            assert.equal(!!JSON.parse(row.meta).kept_playing,more);
            assert.equal(row.beaten_on,!more && status==='beaten' && year ? String(year):null);
            assert.equal(row.completed_on,!more && status==='completed' && year ? String(year):null);
            if (!year) {
              for (const d of ['started_on','beaten_on','completed_on','first_played_at','last_played_at']) assert.equal(row[d],null,d);
            }
            if (!minutes || !year) assert.equal(days(s),0);
            else {
              const totals=s.db.prepare('SELECT min(day) first,sum(minutes) n FROM play_days').get();
              assert.equal(totals.n,minutes);
              assert.ok(totals.first>=(year===2001?'2001-12-03':'2006-01-01'));
            }
            const game=await read(s,result.game_ids[0]);
            assert.equal(game.played,true);
            if(more) assert.equal(game.dates.beaten.clue,null,'playing after the ending cannot date a win');
            assert.equal(!!game.entries[0].meta.kept_playing,more);
            assert.equal((await s.ok('/librarian/checks/finished-no-play')).total,0);
            await undo(s,result.change);
            empty(s);
            assert.equal(days(s),0);
          }
        }
        assert.deepEqual(invariantViolations(s.db),[]);
      });
    }
  }

  test(runtime+' • correcting “kept playing” edits just one memory with preview, Undo and no added hours',async t=>{
    const s=await setups(t,runtime);
    const saved=await s.ok(bulk,post({remember:true,rows:[{...melee,minutes:1530}]}));
    const row=saved.items[0];
    const url='/entries/'+row.playthrough_id;
    const kept=async()=>!!(await read(s,row.game_id)).entries[0].meta.kept_playing;
    const change=patch({kept_playing:false});
    await s.ok(url+'?dry_run=true',change);
    assert.equal(await kept(),true);
    const changed=await s.ok(url,change);
    assert.equal(await kept(),false);
    assert.equal(summary(s).status,'beaten');
    assert.equal(summary(s).playtime_min,1530);
    assert.equal(days(s),0);
    await undo(s,changed.change);
    assert.equal(await kept(),true);
    assert.equal((await s.api(url,patch({kept_playing:true,playtime_min:80}))).status,400);
    assert.equal(summary(s).playtime_min,1530);
    assert.equal((await s.ok('/games')).total,1);
    assert.deepEqual(invariantViolations(s.db),[]);
  });

  for (const format of ['csv','json']) test(runtime+' • '+format+' round trip keeps a victory without inventing a time or a date',async t=>{
    const s=await setups(t,runtime);
    await s.ok(bulk,post({remember:true,rows:[melee,{title:'Super Mario 64',platform:'n64',status:'beaten',minutes:1530,kept_playing:true}]}));
    const content=[...exportChunks(s.db,format)].join('');
    const target=await setups(t,runtime);
    const request=post(format==='csv'?{csv:content}:JSON.parse(content));
    await target.ok('/import',request);
    await target.ok('/import',request);
    const rows=target.db.prepare('SELECT g.status,g.beaten_on,e.meta,e.playtime_min FROM entries e JOIN games g ON g.id=e.game_id ORDER BY playtime_min').all();
    assert.deepEqual(rows.map(x=>[x.status,x.beaten_on,x.playtime_min,JSON.parse(x.meta).kept_playing]),[['beaten',null,0,true],['beaten',null,1530,true]]);
    assert.equal(days(target),0);
    assert.deepEqual(invariantViolations(target.db),[]);
  });

  test(runtime+' • an invalid finish choice cannot slip into a batch at preview or save',async t=>{
    const s=await setups(t,runtime);
    for(const bad of [{status:null},{status:'paused'},{kept_playing:'false'}]){
      for(const path of [bulk+'?dry_run=true',bulk]){
        const r=await s.api(path,post({remember:true,rows:[{title:'Super Mario 64',platform:'n64',minutes:10},{...melee,...bad}]}));
        assert.equal(r.status,400);
        empty(s);
      }
    }
    await s.ok(bulk,post(after));
    assert.equal((await s.api(bulk,post(after))).status,409);
  });
}
