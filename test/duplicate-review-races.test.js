import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, invariantViolations } from './suite/helpers/ui-e2e-harness.js';

const post = body => ({ method:'POST', body });
const patch = body => ({ method:'PATCH', body });
const guard = row => ({ key:row.key, version:row.version });
const dismiss = (s,row) => s.api('/duplicates/dismiss',post({key:row.key,review:guard(row)}));
const decision = (s,issue,state) => s.api('/librarian/decision',post({
  id:issue.id, state, expected_state:issue.state, review:issue.review,
}));
const total = async s => (await s.ok('/games')).total_minutes;

for (const runtime of ['server','ios']) {
  async function setup(t) {
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const a=await s.ok('/accounts',post({platform:'custom',name:'Tracker',sync:false}));
    const report = playtime_minutes => s.ok('/accounts/'+a.id+'/report',post({games:[{id:'100',title:'Hades',playtime_minutes}]}));
    await report(600);
    await s.ok('/import',post({games:[{title:'Hades',platform:'steam',playtime_minutes:600}]}));
    const rows=async()=> (await s.ok('/duplicates')).double_counted;
    const [row]=await rows();
    const issue=(await s.ok('/librarian')).issues.find(i=>i.action?.type==='exclude');
    const exclude=(target=row.suggest_exclude)=>s.api('/entries/'+target,patch({excluded:true,review:guard(row)}));
    assert.equal(await total(s),1200);
    return {s,report,row,rows,issue,exclude};
  }

  for(const choice of ['kept','later','both']) test(runtime+' • a stale shortcut cannot override '+choice,async t=>{
    const {s,row,rows,issue,exclude}=await setup(t);
    const reply=choice==='both' ? await dismiss(s,row) : await decision(s,issue,choice);
    assert.equal(reply.status,200);
    assert.deepEqual(await rows(),[]);
    assert.equal((await exclude()).status,409);
    assert.equal(await total(s),1200);
    assert.deepEqual(invariantViolations(s.db),[]);
    await s.ok('/changes/'+reply.body.change.id+'/undo',post({}));
    assert.equal((await rows()).length,1);
  });

  test(runtime+' • changing the other copy invalidates the overlap before the first preview',async t=>{
    const {s,report,rows,issue}=await setup(t);
    await report(960);
    assert.deepEqual(await rows(),[]);
    const actions=[issue.action];
    assert.equal((await s.api('/librarian/apply?dry_run=true',post({actions}))).status,409);
    assert.equal(await total(s),1560);
  });

  for(const by of ['exclude','dismiss','keep']) test(runtime+' • a fresh report changes the evidence for '+by+' even if the pair still appears', async t=>{
    const {s,report,row,rows,issue,exclude}=await setup(t);
    await report(609);
    assert.equal((await rows())[0].key,row.key);
    const reply=await (by==='exclude'?exclude():by==='dismiss'?dismiss(s,row):decision(s,issue,'kept'));
    assert.equal(reply.status,409);
    assert.equal((await rows()).length,1);
    assert.equal(await total(s),1209);
  });

  test(runtime+' • two windows cannot silently change Keep into Later',async t=>{
    const {s,issue}=await setup(t);
    assert.equal((await decision(s,issue,'kept')).status,200);
    assert.equal((await decision(s,issue,'later')).status,409);
    assert.equal((await s.ok('/librarian')).issues.find(i=>i.id===issue.id).state,'kept');
  });

  test(runtime+' • hiding a game hides its overlap and blocks an old shortcut',async t=>{
    const {s,row,rows,exclude}=await setup(t);
    await s.ok('/games/'+row.game.id,patch({hidden:true}));
    assert.deepEqual(await rows(),[]);
    assert.equal((await exclude()).status,409);
    assert.equal(s.db.prepare('SELECT SUM(excluded) n FROM entries').get().n,0);
  });

  test(runtime+' • the shortcut is bound to the imported copy and can be undone',async t=>{
    const {s,row,exclude}=await setup(t);
    const live=row.entries.find(e=>!e.imported);
    assert.equal((await exclude(live.id)).status,409);
    // Editing something else should not require the user to start over.
    await s.ok('/games',post({title:'Unrelated'}));
    const saved=await exclude();
    assert.equal(saved.status,200);
    assert.equal(await total(s),600);
    assert.equal((await exclude()).status,409);
    await s.ok('/changes/'+saved.body.change.id+'/undo',post({}));
    assert.equal(await total(s),1200);
    assert.deepEqual(invariantViolations(s.db),[]);
  });

  for (const [original,other] of [
    ['Hades','Hades II'],['Risk of Rain','Risk of Rain 2'],['Hades','Hades Demo'],
    ['GoldenEye 007 (1997)','GoldenEye 007 (2010)'],['Ratchet & Clank','Ratchet & Clank: Rift Apart'],
  ]) test(runtime+' • equal time is no reason to subtract '+other+' from '+original, async t=>{
    const {s,row,rows}=await setup(t);
    s.db.prepare('UPDATE entries SET title=CASE WHEN id=? THEN ? ELSE ? END').run(row.suggest_exclude,other,original);
    assert.equal((await rows()).length,0);
    assert.equal(await total(s),1200);
  });

  test(runtime+' • the X in Xbox Series X|S is not another edition',async t=>{
    const {s,row}=await setup(t);
    s.db.prepare("UPDATE entries SET title='Hades Xbox Series X|S' WHERE id=?").run(row.suggest_exclude);
    const d=await s.ok('/duplicates');
    assert.equal(d.different_games.length,0);
    assert.equal(d.double_counted.length,1);
  });

  test(runtime+' • even a fresh unequal comparison must go through a choice and a preview', async t=>{
    const {s,report,rows}=await setup(t);
    await report(609);
    const [row]=await rows();
    assert.equal((await s.api('/entries/'+row.suggest_exclude,patch({excluded:true,review:guard(row)}))).status,409);
    const issue=(await s.ok('/librarian')).issues.find(i=>i.action?.type==='exclude');
    assert.equal((await s.api('/librarian/apply?dry_run=true',post({actions:[issue.action]}))).status,200);
    assert.equal(await total(s),1209);
  });

  for (const other of ['Hades Remastered','Hades HD']) test(runtime+' • '+other+' is never offered for subtracting hours from the original', async t=>{
    const {s,row,exclude}=await setup(t);
    s.db.prepare('UPDATE entries SET title=? WHERE id=?').run(other,row.suggest_exclude);
    const d=await s.ok('/duplicates');
    assert.equal(d.different_games.length,1);
    assert.equal(d.double_counted.length,0);
    assert.equal((await exclude()).status,409);
    assert.equal((await s.ok('/librarian')).issues.filter(i=>i.action?.type==='exclude').length,0);
    assert.equal(await total(s),1200);
  });

  test(runtime+' • a hidden edition comparison can be shown again without undoing other work',async t=>{
    const {s,row}=await setup(t);
    s.db.prepare('UPDATE entries SET title=? WHERE id=?').run('Hades Remastered',row.suggest_exclude);
    const [split]=(await s.ok('/duplicates')).different_games;
    assert.equal((await dismiss(s,split)).status,200);
    const hidden=await s.ok('/duplicates');
    assert.equal(hidden.different_games.length,0);
    assert.equal(hidden.ignored.different_games,1);
    await s.ok('/duplicates/dismissed',{method:'DELETE'});
    assert.equal((await s.ok('/duplicates')).different_games.length,1);
    assert.equal(await total(s),1200);
  });

  test(runtime+' • Show it again cannot undo another window’s newer dismissal',async t=>{
    const {s,row}=await setup(t);
    await s.ok('/games',post({title:'Hades (PC)',merge:false}));
    const [match]=(await s.ok('/duplicates')).suggestions;
    assert.equal((await dismiss(s,row)).status,200);
    const before=await s.ok('/duplicates');
    assert.equal((await dismiss(s,match)).status,200);
    const restore=d=>s.api('/duplicates/dismissed?review='+d.ignored_version,{method:'DELETE'});
    assert.equal((await restore(before)).status,409);
    const after=await s.ok('/duplicates');
    assert.equal(after.ignored.double_counted,1);
    assert.equal(after.ignored.suggestions,1);
    assert.equal((await restore(after)).status,200);
    const open=await s.ok('/duplicates');
    assert.equal(open.double_counted.length,1);
    assert.equal(open.suggestions.length,1);
    assert.equal(await total(s),1200);
  });

  test(runtime+' • reopening one visible pair preserves a decision on a hidden game',async t=>{
    const {s,row}=await setup(t);
    assert.equal((await dismiss(s,row)).status,200);
    await s.ok('/games/'+row.game.id,patch({hidden:true}));
    await s.ok('/games',post({title:'Celeste',merge:false}));
    await s.ok('/games',post({title:'Celeste (PC)',merge:false}));
    const [match]=(await s.ok('/duplicates')).suggestions;
    assert.equal((await dismiss(s,match)).status,200);
    const before=await s.ok('/duplicates');
    await s.ok('/duplicates/dismissed?review='+before.ignored_version,{method:'DELETE'});
    await s.ok('/games/'+row.game.id,patch({hidden:false}));
    const after=await s.ok('/duplicates');
    assert.equal(after.ignored.double_counted,1);
    assert.equal(after.suggestions.length,1);
    assert.equal(await total(s),1200);
  });

  test(runtime+' • a stale merge needs a new preview even if the titles still match',async t=>{
    const {s,report}=await setup(t);
    await s.ok('/games',post({title:'Hades (PC)',merge:false}));
    const [match]=(await s.ok('/duplicates')).suggestions;
    const issue=(await s.ok('/librarian')).issues.find(i=>i.group==='Matches');
    assert.ok(match && issue);
    await report(700);
    assert.equal((await s.api('/librarian/apply?dry_run=true',post({actions:[issue.action]}))).status,409);
    assert.equal((await dismiss(s,match)).status,409);
    assert.equal((await s.ok('/duplicates')).suggestions.length,1);
    assert.equal(await total(s),1300);
  });

  test(runtime+' • keeping two editions together cancels a pending split',async t=>{
    const {s,row}=await setup(t);
    s.db.prepare('UPDATE entries SET title=? WHERE id=?').run('Hades Remastered',row.suggest_exclude);
    const [split]=(await s.ok('/duplicates')).different_games;
    const path='/entries/'+split.copies[0].id+'/split';
    const req=post({review:guard(split)});
    await s.ok(path+'?dry_run=true',req);
    const issue=(await s.ok('/librarian')).issues.find(i=>i.group==='Editions');
    assert.equal((await decision(s,issue,'kept')).status,200);
    assert.equal((await s.api(path,req)).status,409);
    assert.equal((await s.ok('/games')).total,1);
    assert.equal(await total(s),1200);
  });
}
