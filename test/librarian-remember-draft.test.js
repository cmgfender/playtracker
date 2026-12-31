import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, invariantViolations } from './suite/helpers/ui-e2e-harness.js';
import { draftPath, draftPick, draftRef, draftWriter } from '../public/memory-draft.js';
import { memoryRows } from '../public/memories.js';

const bulk='/playthroughs/bulk';
const post=body=>({method:'POST',body});
const answer=game=>({game,year:'2001',part:'gift-3',status:'beaten',hours:'22',rating:'8',open:true,
  routine:{open:true,times:'3',minutes:'45',length:'8',unit:'weeks'}});
const visit=pick=>({v:1,stage:'review',picks:[draftPick(pick)],maybes:['gba:Advance Wars'],skipped:['skipped'],
  route:{ids:['gba','n64'],positions:{gba:0,n64:2},active:'gba'},platform:'gba',touring:true,
  anchor:draftRef(pick.game),inset:8,scroll:700});
const count=(s,table)=>s.db.prepare('SELECT count(*) AS n FROM '+table).get().n;
const preview=(revision,pick)=>({remember:true,rows:memoryRows([pick]),draft_revision:revision});
async function fixture(t,runtime) {
  const dir=mkdtempSync(join(tmpdir(),'remember-'));
  const opts={runtime,dbFile:join(dir,'library.db')};
  let s=await startApp(opts);
  t.after(async()=>{await s.close();rmSync(dir,{recursive:true,force:true});});
  const catalog=await s.ok('/librarian/classics');
  const pick=answer(catalog.items.find(g=>g.platform==='gba' && g.title==='Golden Sun'));
  const restart=async()=>{await s.close();s=await startApp(opts);return s;};
  return {s,restart,pick,data:visit(pick),revision:catalog.draft.revision};
}

for (const runtime of ['server','ios']) {
  test('Remember draft • '+runtime+' • close, reopen, preview twice, commit once, keep Maybes and undo',async t=>{
    const {s,restart,pick,data,revision}=await fixture(t,runtime);
    const saved=await s.ok(draftPath,post({revision,data}));
    assert.equal(saved.picks,1);
    assert.equal(saved.maybes,1);
    assert.notEqual(revision,saved.revision);
    assert.deepEqual((await s.ok('/librarian/overview')).draft,saved);
    const first=await s.ok(draftPath);
    const next=await restart();
    assert.deepEqual(await next.ok(draftPath),first);
    assert.deepEqual(first.data.route,data.route);
    assert.equal(first.data.inset,8);
    assert.equal(first.data.picks[0].open,true);
    assert.deepEqual(first.data.picks[0].routine,pick.routine);
    const body=preview(saved.revision,{...first.data.picks[0],game:pick.game});
    for (let i=0;i<2;i++) {
      await next.ok(bulk+'?dry_run=true',post(body));
      assert.deepEqual(await next.ok(draftPath),first);
      for (const table of ['games','entries','changes','play_days']) assert.equal(count(next,table),0);
    }
    const result=await next.ok(bulk,post(body));
    const after=await next.ok(draftPath);
    assert.deepEqual(after.data.picks,[]);
    assert.deepEqual(after.data.maybes,data.maybes);
    assert.equal(after.data.stage,'browse');
    assert.equal((await next.api(bulk,post(body))).status,409);
    assert.equal((await next.api(draftPath,post({revision:saved.revision,data}))).status,409);
    assert.equal(count(next,'games'),1);
    assert.equal(next.db.prepare('SELECT playtime_min AS n FROM entries').get().n,1320);
    assert.deepEqual(invariantViolations(next.db),[]);
    await next.ok('/changes/'+result.change.id+'/undo',post({}));
    assert.deepEqual(await next.ok(draftPath),after);
    assert.equal(count(next,'games'),0);
  });

  test('Remember draft • '+runtime+' • lost response, stale tab, changed rows and clearing',async t=>{
    const {s,revision,data,pick}=await fixture(t,runtime);
    const saved=await s.ok(draftPath,post({revision,data}));
    assert.deepEqual(await s.ok(draftPath,post({revision,data})),saved);
    const conflict=async(rev,d)=>assert.equal((await s.api(draftPath,post({revision:rev,data:d}))).status,409);
    await conflict(revision,null);
    await conflict('foreign library',data);
    const body=preview(saved.revision,pick);
    const before=await s.ok(draftPath);
    body.rows[0].title='Advance Wars';
    assert.equal((await s.api(bulk,post(body))).status,409);
    assert.deepEqual(await s.ok(draftPath),before);
    const clear=await s.ok(draftPath,post({revision:saved.revision,data:null}));
    assert.equal(clear.saved_at,null);
    assert.equal((await s.ok(draftPath)).data,null);
    await conflict(saved.revision,data);
    await conflict(revision,data);
    await conflict('other library',null);
    assert.equal(count(s,'changes'),0);
  });

  test('Remember draft • '+runtime+' • unfinished answers stay editable, malformed requests leave the draft intact',async t=>{
    const {s,revision,data}=await fixture(t,runtime);
    const pick=data.picks[0];
    for (const bad of [{v:2},{picks:[{...pick,part:'whenever'}]},{picks:[{...pick,rating:20}]},
      {maybes:['gba:Golden Sun']},{maybes:['@gba:9999']},{maybes:['gba:Invented']},
      {maybes:['gba:Advance Wars','gba:Advance Wars']},{selector:'a'.repeat(1201),stage:'systems',choosing:[]},
      {route:{ids:['n64'],positions:{n64:-1}}},{pages:[['@gba:9999']]},{query:'a'.repeat(91)}]) {
      const r=await s.api(draftPath,post({revision,data:{...data,...bad}}));
      assert.ok([400,422].includes(r.status),JSON.stringify(bad)+' '+r.status);
      assert.equal((await s.ok(draftPath)).revision,revision);
    }
    const incomplete={...pick,year:'',invalid:true,hours:'-1'};
    await s.ok(draftPath,post({revision,data:{...data,picks:[incomplete],approved:true,upload:'private',token:'secret'}}));
    const restored=await s.ok(draftPath);
    assert.equal(restored.data.picks[0].invalid,true);
    assert.equal(restored.data.picks[0].hours,'-1');
    for (const field of ['approved','upload','token']) assert.equal(field in restored.data,false);
    assert.equal(count(s,'games'),0);
  });

  test('Remember draft • '+runtime+' • verified catalog releases survive provider cache loss',async t=>{
    const {s,revision,restart}=await fixture(t,runtime);
    s.app.igdb.configured=()=>true;
    s.app.igdb.browseReleases=async()=>[501,502].map(id=>({id,name:'Lake '+id,
      release_dates:[{platform:24,y:2002,release_region:{region:'North America'}}]}));
    const [game,other]=(await s.ok('/librarian/discover?platform=gba&page=0')).items;
    const pick={...answer(game),year:'2003'};
    const data={...visit(pick),maybes:[draftRef(other)],pages:[[draftRef(game),draftRef(other)]]};
    data.picks[0].game={...game,title:'Wrong game',year:1980};
    const save=await s.ok(draftPath,post({revision,data}));
    const next=await restart();
    next.app.igdb.configured=()=>false;
    next.app.igdb.browseReleases=async()=>assert.fail('Unexpected network call');
    const restored=await next.ok(draftPath);
    assert.deepEqual(restored.games.map(g=>g.title).sort(),['Lake 501','Lake 502']);
    assert.equal(restored.games[0].year,2002);
    assert.equal('game' in restored.data.picks[0],false);
    const body=preview(save.revision,pick);
    assert.equal((await next.api('/librarian/discover?platform=gba&page=0')).status,409);
    assert.equal((await next.api(bulk,post({remember:true,rows:body.rows}))).status,409);
    const wrong=structuredClone(body);
    wrong.rows[0].title='Wrong game';
    assert.equal((await next.api(bulk,post(wrong))).status,409);
    assert.deepEqual(await next.ok(draftPath),restored);
    await next.ok(bulk,post(body));
    assert.equal(next.db.prepare('SELECT title FROM games').get().title,game.title);
    assert.deepEqual((await next.ok(draftPath)).data.maybes,[draftRef(other)]);
  });
}

test('Remember draft • serialize saves, retry the newest edit, refuse stale writers',async()=>{
  const calls=[];
  let finish;
  const api=async(path,{body})=>{
    assert.equal(path,draftPath);
    calls.push(body);
    if (calls.length===1) await new Promise(r=>{finish=r;});
    if (calls.length===2) throw new Error('Offline');
    if (calls.length===5) throw Object.assign(Error('Newer draft'),{status:409});
    return {revision:String(calls.length)};
  };
  const w=draftWriter(api,'0',()=>true);
  const pending=[w.flush(1),w.flush(2),w.flush(3)];
  assert.ok(w.pending);
  finish();
  const results=await Promise.allSettled(pending);
  assert.ok(results.every(r=>r.status==='rejected'));
  assert.deepEqual(calls,[{revision:'0',data:1},{revision:'1',data:3}]);
  assert.equal(w.error.message,'Offline');
  assert.equal(await w.flush(4),'4');
  assert.deepEqual(calls.slice(-2),[{revision:'1',data:3},{revision:'3',data:4}]);
  assert.equal(w.pending,false);
  await assert.rejects(w.flush(5),/Newer/);
  await assert.rejects(w.flush(6),/Newer/);
  assert.equal(calls.length,5);
});

test('Remember draft • retain the last removal for Undo and the view behind review, then forget both on save',async t=>{
  const {s,restart,revision,pick,data}=await fixture(t,'server');
  const sequel=(await s.ok('/librarian/classics')).items.find(g=>g.title==='Golden Sun: The Lost Age');
  const removed={index:1,pick:draftPick({...answer(sequel),year:'2003',hours:'37'})};
  const summary=await s.ok(draftPath,post({revision,data:{...data,removed,fromPicks:true,filter:'GBA SP',browseY:153}}));
  assert.equal(summary.picks,1);
  const next=await restart();
  const draft=await next.ok(draftPath);
  assert.ok(draft.catalog.some(g=>g.title===sequel.title));
  assert.equal(draft.data.removed.pick.hours,'37');
  assert.equal(draft.data.fromPicks,true);
  assert.equal(draft.data.filter,'GBA SP');
  assert.equal(draft.data.browseY,153);
  const body=preview(summary.revision,pick);
  await next.ok(bulk+'?dry_run=true',post(body));
  assert.deepEqual(await next.ok(draftPath),draft);
  await next.ok(bulk,post(body));
  const after=await next.ok(draftPath);
  assert.equal(after.data.removed,undefined);
  assert.equal(after.data.fromPicks,false);
  assert.equal(after.data.filter,'');
  assert.equal(count(next,'games'),1);
});
