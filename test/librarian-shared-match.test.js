import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/ui-e2e-harness.js';

const post = body => ({ method: 'POST', body });
const unsafe = [
  ['Fallout 76', 'Fallout 76 Public Test Server'],
  ['The Witcher 3: Wild Hunt — Remastered', 'The Witcher 3: Wild Hunt'],
  ['Saints Row', 'Saints Row (2006)'],
  ['STAR WARS Battlefront II', 'Star Wars: Battlefront 2 (Classic, 2005)'],
  ['Lords of the Fallen', 'Lords of the Fallen (2014)'],
  ['NEED FOR SPEED MOST WANTED', 'NFS Most Wanted'],
  ['God of War', 'God of War'],
  ['Anthem Demo', 'Anthem'],
  ['My Quest', 'My Quest Soundtrack'],
  ['Risk of Rain', 'Risk of Rain 2'],
  ['Portal HD Remaster', 'Portal'],
  ['Hades', 'Hades II'],
  ['Gears of War','Gears of War: Ultimate Edition'],
  ['Devil May Cry 4 Special Edition','Devil May Cry 4'],
  ['Death Stranding',"Death Stranding Director's Cut"],
  ['Knight (2001)', 'Knight (2020)'],
];

for (const runtime of ['server', 'ios']) {
  async function fixture(t) {
    const s = await startApp({runtime});
    t.after(() => s.close());
    const add = async (title, id, played_on) => {
      const g = await s.ok('/games', post({title, merge:false, played_on}));
      s.db.prepare("INSERT OR REPLACE INTO game_meta(game_id,igdb_id,matched_by,release_date,fetched_at) VALUES (?,?,'title',?,1)")
        .run(g.id, id, Date.UTC(2006, 0, 1));
      return g.id;
    };
    return { ...s, add };
  }
  test(runtime + ' • a shared lookup does not override a conflicting release in review or bulk regroup', async t => {
    const s = await fixture(t);
    for (const [i, pair] of unsafe.entries()) for (const name of pair) await s.add(name, i + 1);
    const matches = (await s.ok('/librarian')).issues.filter(i => i.group === 'Matches');
    assert.deepEqual(matches.map(i => [i.title, i.other]), []);
    assert.equal((await s.ok('/librarian/overview')).duplicates, 0);
    for (const suffix of ['?dry_run=true', '']) assert.equal((await s.ok('/igdb/regroup' + suffix, post({}))).count, 0);
    assert.equal((await s.ok('/games')).total, unsafe.length * 2);
  });
  test(runtime + ' • a previously suggested unsafe merge cannot bypass review by reusing the action', async t => {
    const s = await fixture(t);
    for (const [i, [a,b]] of unsafe.entries()) {
      const game = await s.add(a, 1000+i), source = await s.add(b, 1000+i);
      const actions = [{type:'merge',game,source,suggested:true}];
      const attempt = await s.api('/librarian/apply?dry_run=true',post({actions}));
      assert.equal(attempt.status,409,a+' / '+b);
    }
  });
  test(runtime + ' • an alias counted in review appears under Duplicates and respects Ignore',async t=>{
    const s=await fixture(t);
    const a=await s.add('Grand Theft Auto V (Xbox One)',8);
    const b=await s.add('GTA V',8);
    const check=async n=>{
      assert.equal((await s.ok('/duplicates')).counts.suggestions,n);
      assert.equal((await s.ok('/librarian/overview')).duplicates,n);
      assert.equal((await s.ok('/librarian')).issues.filter(i=>i.group==='Matches').length,n);
    };
    await check(1);
    assert.ok((await s.ok('/duplicates')).suggestions[0].score<0.95);
    assert.equal((await s.ok('/duplicates?threshold=0.95')).counts.suggestions,0);
    const actions=[{type:'merge',game:b,source:a,suggested:true}];
    const preview=await s.ok('/librarian/apply?dry_run=true',post({actions}));
    s.db.prepare("INSERT INTO dismissed_duplicates(key,created_at) VALUES (?,1)").run('merge:'+a+':'+b);
    await check(0);
    assert.equal((await s.api('/librarian/apply',post({actions,version:preview.version}))).status,409);
    assert.equal((await s.ok('/igdb/regroup',post({}))).count,0);
  });
  test(runtime + ' • compatible releases after a test build can still be reviewed, grouped and undone', async t => {
    const s = await fixture(t);
    const skip = await s.add('Fallout 76 Public Test Server',11);
    const game = await s.add('Fallout 76',11);
    const source = await s.add('Fallout 76 (PC)',11);
    await s.ok('/sessions',post({game_id:game,minutes:24,ended_at:'2024-04-01T16:00:00Z'}));
    await s.ok('/sessions',post({game_id:source,minutes:12,ended_at:'2024-04-02T16:00:00Z'}));
    const matches = (await s.ok('/librarian')).issues.filter(i => i.group === 'Matches');
    assert.deepEqual(matches.map(i=>[i.action.game,i.action.source]),[[game,source]]);
    assert.equal(matches[0].evidence,'Possible match');
    assert.equal((await s.ok('/librarian/overview')).duplicates,1);
    const done = await s.ok('/igdb/regroup',post({}));
    assert.equal((await s.ok('/games/'+skip)).entry_count,1);
    assert.equal((await s.ok('/games/'+game)).minutes,36);
    assert.equal((await s.ok('/games')).total,2);
    await s.ok('/changes/'+done.change.id+'/undo',post({}));
    assert.equal((await s.ok('/games')).total,3);
    assert.equal((await s.ok('/games/'+game)).minutes,24);
    assert.equal((await s.ok('/games/'+source)).minutes,12);
  });
  for (const state of ['kept','later']) test(runtime+' • '+state+' prevents a stale merge and automatic regroup until reopened',async t=>{
    const s=await fixture(t);
    await s.add('Fallout 76',11);
    await s.add('Fallout 76 (PC)',11);
    const issue=(await s.ok('/librarian')).issues.find(i=>i.group==='Matches');
    const actions=[issue.action];
    const preview=await s.ok('/librarian/apply?dry_run=true',post({actions}));
    await s.ok('/librarian/decision',post({id:issue.id,state}));
    const result=await s.api('/librarian/apply',post({actions,version:preview.version}));
    assert.equal(result.status,409);
    assert.equal((await s.ok('/duplicates')).counts.suggestions,0);
    assert.equal((await s.ok('/librarian/overview')).duplicates,0);
    assert.equal((await s.ok('/igdb/regroup',post({}))).count,0);
    assert.equal((await s.ok('/games')).total,2);
    assert.equal((await s.ok('/librarian')).issues.find(i=>i.id===issue.id).state,state);
    await s.ok('/librarian/decision',post({id:issue.id,state:'open'}));
    assert.equal((await s.ok('/duplicates')).counts.suggestions,1);
    await s.ok('/igdb/regroup',post({}));
    assert.equal((await s.ok('/games')).total,1);
  });
  test(runtime+' • deferral survives a new catalog match and expires on the seventh day without a sync',async t=>{
    const s=await fixture(t);
    const a=await s.add('Fallout 76',11);
    const b=await s.add('Fallout 76 (PC)',11);
    s.db.prepare('DELETE FROM game_meta WHERE game_id=?').run(b);
    const m=async()=> (await s.ok('/librarian')).issues.find(i=>i.group==='Matches');
    const issue=await m();
    assert.ok(issue.id.includes(':merge:'));
    await s.ok('/librarian/decision',post({id:issue.id,state:'later'}));
    s.db.prepare("INSERT INTO game_meta(game_id,igdb_id,matched_by,release_date,fetched_at) VALUES (?,11,'title',?,1)")
      .run(b,Date.UTC(2006,0,1));
    const until=s.db.prepare('SELECT created_at FROM dismissed_duplicates WHERE key=?').get(issue.id).created_at;
    const clock=t.mock.method(Date,'now',()=>until-1000);
    assert.equal((await m()).state,'later');
    assert.equal((await s.ok('/duplicates')).counts.suggestions,0);
    const actions=[{type:'merge',game:b,source:a,suggested:true}];
    assert.equal((await s.api('/librarian/apply?dry_run=true',post({actions}))).status,409);
    clock.mock.mockImplementation(()=>until);
    assert.equal((await m()).state,'open');
    assert.equal((await s.ok('/duplicates')).counts.suggestions,1);
    clock.mock.mockImplementation(()=>until-1);
    assert.equal((await m()).state,'later');
    assert.equal((await s.ok('/duplicates')).counts.suggestions,0);
  });
  test(runtime+' • keeping both copies counted cancels a stale exclusion without losing time',async t=>{
    const s=await fixture(t);
    await s.ok('/import',post({games:['steam','switch'].map(platform=>({title:'Hades',platform,playtime_minutes:3840}))}));
    const issue=(await s.ok('/librarian')).issues.find(i=>i.action?.type==='exclude');
    const actions=[issue.action];
    const preview=await s.ok('/librarian/apply?dry_run=true',post({actions}));
    await s.ok('/librarian/decision',post({id:issue.id,state:'kept'}));
    assert.equal((await s.api('/librarian/apply',post({actions,version:preview.version}))).status,409);
    assert.equal((await s.ok('/duplicates')).counts.double_counted,0);
    assert.equal((await s.ok('/games')).total_minutes,7680);
    await s.ok('/librarian/decision',post({id:issue.id,state:'open'}));
    assert.equal((await s.ok('/duplicates')).counts.double_counted,1);
  });
  test(runtime+' • a hidden copy cannot enter review or a suggested bulk correction', async t=>{
    const s=await fixture(t);
    const game=await s.add('Fallout 76',11);
    const source=await s.add('Fallout 76 (PC)',11);
    s.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(source);
    assert.equal((await s.ok('/duplicates')).counts.suggestions,0);
    const actions=[{type:'merge',game,source,suggested:true}];
    assert.equal((await s.api('/librarian/apply?dry_run=true',post({actions}))).status,409);
  });
  test(runtime+' • matching the same listing by hand cannot override an explicit sequel number',async t=>{
    const s=await fixture(t);
    const pairs=[['Risk of Rain','Risk of Rain 2'],['Portal','Portal 2'],['The Last of Us Part I','The Last of Us Part II'],['Halo 2','Halo 3']];
    for (const [i,pair] of pairs.entries()) for (const title of pair) await s.add(title,i+1);
    s.db.exec("UPDATE game_meta SET matched_by='manual'");
    assert.deepEqual((await s.ok('/duplicates')).suggestions.map(p=>p.games.map(g=>g.title)),[]);
    assert.equal((await s.ok('/igdb/regroup',post({}))).count,0);
    assert.equal((await s.ok('/games')).total,2*pairs.length);
  });
}
