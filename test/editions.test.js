import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, invariantViolations } from './suite/helpers/ui-e2e-harness.js';
import { libraryWithCopies } from './suite/helpers/first-day.js';
import { editions } from './suite/helpers/editions.js';

const post=body=>({method:'POST',body});
const review=body=>post({merge:false,if_exists:'review',separate_system:true,...body});
for(const runtime of ['server','ios']) {
  const check=(name,run)=>test(runtime+' • '+name,async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const ids=await editions(s);
    await run(s,ids);
    assert.deepEqual(invariantViolations(s.db),[]);
  });

  check('a title-only repeat from an older Add game form keeps the status and every copy',async(s,ids)=>{
    const before=await s.ok('/games/'+ids.original);
    const log=await s.ok('/changes');
    const opened=await s.ok('/games',post({title:'echo point',separate_system:true,status:'unset',cover_url:''}));
    assert.equal(opened.id,ids.original);
    assert.equal(opened.status,'beaten');
    assert.deepEqual(await s.ok('/games/'+ids.original),before);
    assert.deepEqual(await s.ok('/changes'),log);
  });
  check('a repeated title with new hours stays a proposal, including on hidden games',async(s,ids)=>{
    await s.ok('/games/'+ids.original,{method:'PATCH',body:{hidden:true}});
    const before=await s.ok('/games/'+ids.original);
    const log=await s.ok('/changes');
    const draft=review({title:'Echo Point',status:'playing',played_on:'GameCube',history:{minutes:40}});
    const res=await s.ok('/games',draft);
    assert.deepEqual(res.matches.map(g=>g.id),[ids.original]);
    assert.equal(res.matches[0].hidden,true);
    assert.equal(res.matches[0].minutes,451);
    assert.equal(res.matches[0].status,'beaten');
    assert.deepEqual(await s.ok('/changes'),log);
    assert.deepEqual(await s.ok('/games/'+ids.original),before);
  });
  check('same title and platform show two release years and never silently pick a target',async(s,ids)=>{
    const list=await s.ok('/games?q=island&sort=match&identify=true');
    assert.deepEqual(list.items.map(g=>g.edition.years),[[1998],[2018]]);
    assert.equal((await s.ok('/games/'+ids.newer)).edition.years[0],2018);
    const both=await s.ok('/games',review({title:'Island Redux',played_on:'PC'}));
    assert.deepEqual(both.matches.map(g=>g.id),[ids.older,ids.newer]);
    const accurate=await s.ok('/games',review({title:'Island Redux',played_on:'PC',igdb_id:411}));
    assert.deepEqual(accurate.matches.map(g=>g.id),[ids.newer]);
    assert.equal((await s.ok('/games?q=island')).total,2);
  });
  check('original release evidence takes precedence over a later catalogue date, including unknown years',async(s,ids)=>{
    const release=s.db.prepare("UPDATE entries SET meta=json_set(meta,'$.release',json(?)) WHERE game_id=?");
    const entry=async()=> (await s.ok('/games?q=island&sort=match&identify=true')).items.find(x=>x.id===ids.newer);
    release.run(JSON.stringify({title:'Island Redux',year:1998}),ids.newer);
    assert.deepEqual((await entry()).edition.years,[1998]);
    assert.equal((await entry()).edition.catalog,false);
    release.run(JSON.stringify('original'),ids.newer);
    assert.deepEqual((await entry()).edition.years,[]);
    assert.deepEqual((await s.ok('/games/'+ids.newer)).edition.years,[]);
  });
  check('source-scoped search only labels the selected account',async s=>{
    await libraryWithCopies(s);
    const games=await s.ok('/games?q=Hades&scope=source&platform=xbox&identify=true');
    assert.equal(games.items.length,1);
    assert.deepEqual(games.items[0].edition.accounts,['Family Xbox']);
    assert.equal(games.items[0].minutes,90);
  });
  check('choosing a third release without a system never attaches it to either known edition',async(s,ids)=>{
    const saved=await s.ok('/games',review({title:'Island Redux',igdb_id:412}));
    assert.ok(saved.id && saved.id!==ids.newer && saved.id!==ids.older);
    assert.equal(saved.merge_locked,true);
    assert.equal(saved.title,'Island Redux');
    assert.equal(saved.minutes,0);
    for(const id of [ids.older,ids.newer]) assert.equal((await s.ok('/games/'+id)).minutes,754);
    await s.ok('/changes/'+saved.change.id+'/undo',post({}));
    assert.equal((await s.ok('/games?q=island')).total,2);
  });
  check('a guessed catalogue match can never rule out an existing game',async(s,ids)=>{
    s.db.prepare('UPDATE game_meta SET locked=0 WHERE game_id=?').run(ids.older);
    const proposal=await s.ok('/games',review({title:'Island Redux',igdb_id:412}));
    assert.deepEqual(proposal.matches.map(x=>x.id),[ids.older]);
    assert.deepEqual(proposal.matches[0].edition.years,[]);
    assert.equal((await s.ok('/games?q=island')).total,2);
  });
  check('a remaster cannot set the forecast, backlog, Checkup or personal pace of the original',async(s,ids)=>{
    const id=ids.newer;
    const path='/games/'+id;
    const patch=body=>s.ok(path,{method:'PATCH',body});
    const set=s.db.prepare("UPDATE entries SET meta=json_set(meta,'$.release',json(?)) WHERE game_id=?");
    s.db.prepare('UPDATE game_meta SET ttb_main=1800 WHERE game_id=?').run(id);
    await patch({status:'backlog'});
    assert.equal((await s.ok(path+'/forecast')).available,true);
    assert.equal((await s.ok('/stats/backlog')).with_typical_time,1);
    set.run(JSON.stringify({title:'Island Redux',year:1998}),id);
    assert.equal((await s.ok(path+'/forecast')).available,false);
    const check=await s.ok(path+'/checkup');
    assert.equal(check.typical_minutes,null);
    assert.equal(check.release,null);
    assert.ok(!check.marks.some(m=>m.key==='released'));
    const backlog=await s.ok('/stats/backlog');
    assert.equal(backlog.games,1);
    assert.equal(backlog.with_typical_time,0);
    await patch({status:'beaten'});
    assert.equal((await s.ok('/stats/pace')).games,0);
    set.run(JSON.stringify({title:'Island Redux',year:2018}),id);
    assert.equal((await s.ok('/stats/pace')).games,1);
    assert.equal((await s.ok(path+'/checkup')).typical_minutes.main,1800);
    assert.equal((await s.ok(path)).minutes,754);
  });
  check('an undated original never gets a too-long warning from a different edition',async s=>{
    const {id}=await s.ok('/games',post({title:'Long summer',merge:false,played_on:'PC',history:{minutes:1500}}));
    s.app.igdb.store(id,{id:480,name:'Long summer',first_release_date:Date.UTC(2021,0,1)/1000,ttb:{hastily:90*60}},'manual',{locked:true});
    assert.equal((await s.ok('/librarian/checks/too-long')).total,1);
    s.db.prepare("UPDATE entries SET meta=json_set(meta,'$.release','original') WHERE game_id=?").run(id);
    assert.equal((await s.ok('/librarian/checks/too-long')).total,0);
    assert.equal((await s.ok('/games/'+id+'/forecast')).available,false);
  });
  check('finish recommendations stop using the remaster duration after an original is identified',async(s,ids)=>{
    const id=ids.newer;
    const suggested=async()=> (await s.ok('/suggest?mode=finish&minutes=long&count=10&seed=1')).picks
      .some(p=>p.game_id===id && p.reasons.some(x=>x.id==='time_to_beat'));
    s.db.prepare('UPDATE game_meta SET ttb_main=800 WHERE game_id=?').run(id);
    assert.equal(await suggested(),true);
    s.db.prepare("UPDATE entries SET meta=json_set(meta,'$.release','original') WHERE game_id=?").run(id);
    assert.equal(await suggested(),false);
  });
  check('an excluded original does not suppress a valid forecast for a counted remake',async(s,ids)=>{
    const old=await s.ok('/games/'+ids.older);
    s.db.prepare("UPDATE entries SET meta=json_set(meta,'$.release','original') WHERE game_id=?").run(ids.older);
    s.db.prepare('UPDATE game_meta SET ttb_main=2000 WHERE game_id=?').run(ids.newer);
    const path='/games/'+ids.newer;
    await s.ok(path+'/merge',post({source_ids:[ids.older]}));
    assert.equal((await s.ok(path+'/forecast')).available,false);
    await s.ok('/entries/'+old.entries[0].id,{method:'PATCH',body:{excluded:true}});
    const forecast=await s.ok(path+'/forecast');
    assert.equal(forecast.available,true);
    assert.equal(forecast.played_minutes,754);
  });
  check('adding a different system goes on the page of the game, with undo',async(s,ids)=>{
    const before=await s.ok('/games/'+ids.original);
    const body=review({title:'Echo Point',status:'playing',played_on:'Xbox',history:{minutes:62}});
    const result=await s.ok('/games',body);
    assert.equal(result.id,ids.original);
    assert.equal(result.minutes,before.minutes+62);
    const repeat=await s.ok('/games',body);
    assert.deepEqual(repeat.matches.map(x=>x.id),[result.id]);
    await s.ok('/changes/'+result.change.id+'/undo',post({}));
    assert.deepEqual(await s.ok('/games/'+ids.original),before);
    assert.equal((await s.ok('/games')).total,12);
  });
}
