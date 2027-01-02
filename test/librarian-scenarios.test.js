import test from 'node:test';
import assert from 'node:assert/strict';
import { splitSystem } from '../src/services/franchises/parts.js';
import { exportChunks } from '../src/services/importer.js';
import { dateTypedPlay, systems } from '../src/services/classics.js';
import { playedOn, PLAYED_ON } from '../src/services/playedon.js';
import { startApp, invariantViolations } from './suite/helpers/ui-e2e-harness.js';
import { memoryFinish, memoryRows, memorySpan, memoryWindow } from '../public/memories.js';
import { respreadMemories, spreadOldMemories } from '../src/services/memory-spread.js';
import { localDay } from '../src/services/release-evidence.js';

const post = body => ({ method:'POST', body });
const bulk = '/playthroughs/bulk';
const save = (...rows) => post({ remember:true, rows });
const smash = { title:'Super Smash Bros. Melee', platform:'gamecube', year:2001, status:'beaten', minutes:600 };
const melee = { year:2001, release_on:'2001-12-03' };
const bond = { title:'GoldenEye 007', platform:'n64', year:1997, minutes:120 };
const checks = '/librarian/checks/before-release';
const iso = n => new Date(n).toLocaleDateString('sv-SE');
async function setup(t,runtime) {
  const s = await startApp({runtime});
  t.after(() => s.close());
  return s;
}
for (const runtime of ['server','ios']) {
  test(runtime+' • Melee at launch is a December memory, never January play', async t => {
    const s = await setup(t,runtime);
    const bad = save({...smash,year:null,first_played_at:'2001-12-02'});
    const preview = await s.ok(bulk+'?dry_run=true', save(smash));
    assert.equal(preview.dry_run,true);
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM games').get().n,0);
    const result = await s.ok(bulk,save(smash));
    const e = s.db.prepare('SELECT * FROM entries').get();
    assert.equal(iso(e.first_played_at),'2001-12-03');
    assert.equal(s.db.prepare('SELECT beaten_on FROM games').get().beaten_on,'2001');
    assert.equal((await s.ok('/librarian/checks/start-dates')).items[0].value,'2001');
    const days = s.db.prepare('SELECT min(day) first, sum(minutes) minutes FROM play_days').get();
    assert.ok(days.first >= '2001-12-03',JSON.stringify(days));
    assert.equal(days.minutes,600);
    const details=await s.ok('/games/'+result.game_ids[0]+'/checkup');
    assert.equal(details.last_played_on,'2001');
    assert.equal(details.marks.find(x=>x.key==='first_yours').on,'2001');
    assert.deepEqual(invariantViolations(s.db),[]);
    await s.ok('/changes/'+result.change.id+'/undo',post({}));
    for (const url of [bulk+'?dry_run=true',bulk]) assert.equal((await s.api(url,bad)).status,400);
  });
  test(runtime+' • many hours of a late launch run on into the next year instead of piling up', async t => {
    const s = await setup(t,runtime);
    const span = () => s.db.prepare('SELECT min(day) first, max(day) last, sum(minutes) minutes, max(minutes) most FROM play_days').get();
    // 80 hours of a game out on December 3: two days for each hour, from launch day
    const big = await s.ok(bulk,save({...smash,minutes:80*60,status_year:2002}));
    const e = s.db.prepare('SELECT * FROM entries').get();
    assert.equal(iso(e.first_played_at),'2001-12-03');
    assert.equal(iso(e.last_played_at),'2002-05-11');
    assert.equal(memoryWindow({year:2001,release_on:'2001-12-03'},2001,80*60).end.getTime(),e.last_played_at);
    const days = span();
    assert.equal(days.minutes,80*60);
    assert.ok(days.first >= '2001-12-03' && days.last > '2002-04-01' && days.last <= '2002-05-11',JSON.stringify(days));
    assert.ok(days.most <= 60,JSON.stringify(days));
    // The explicit 2002 finish above is honored. The UI cannot infer it from the hours.
    assert.equal(s.db.prepare('SELECT beaten_on FROM games').get().beaten_on,'2002');
    assert.deepEqual(memoryFinish({game:melee,status:'beaten',year:'2001',hours:'80'}),{years:[2001,2002],choose:true,value:null});
    assert.equal(JSON.parse(e.meta).memory.year,2001);
    assert.deepEqual(invariantViolations(s.db),[]);
    await s.ok('/changes/'+big.change.id+'/undo',post({}));
    // what I say holds the play: "no later than 2001", or a finish in 2001 with no play after it
    for (const said of [{until:2001},{status_year:2001},{until:2001,status_year:2001}]) {
      const r = await s.ok(bulk,save({...smash,minutes:80*60,...said}));
      const row = s.db.prepare('SELECT e.first_played_at a, e.last_played_at b, g.beaten_on FROM entries e JOIN games g ON g.id=e.game_id').get();
      assert.deepEqual([iso(row.a),iso(row.b),row.beaten_on],['2001-12-03','2001-12-31','2001'],JSON.stringify(said));
      assert.equal(span().last <= '2001-12-31',true);
      await s.ok('/changes/'+r.change.id+'/undo',post({}));
    }
    assert.equal(memorySpan(memoryWindow({year:2001,release_on:'2001-12-03'},2001,80*60,new Date(),2001),2001),'in Dec 2001');
    assert.equal(memorySpan(memoryWindow({year:2001,release_on:'2001-03-05'},2001,900*60,new Date(),2001),2001),'from Mar 2001 to the end of 2001');
    // beat it and kept playing: the play runs on, and which year the ending came in is mine to say
    assert.deepEqual(memoryFinish({game:melee,status:'beaten',kept:true,year:'2001',hours:'80'}),{years:[2001,2002],choose:true,value:null});
    assert.deepEqual(memoryFinish({game:melee,status:'beaten',kept:true,year:'2001',hours:'80',finish:'2001'}).value,2001);
    assert.deepEqual(memoryFinish({game:melee,status:'beaten',year:'2001',until:'2004',hours:'80'}),{years:[2001,2002,2003,2004],choose:true,value:2004});
    assert.equal(memoryFinish({game:melee,status:'beaten',year:'2001',hours:'10',finish:''}).value,null);
    assert.equal(memoryFinish({game:melee,status:'playing',year:'2001',hours:'10'}),null);
    const kept = await s.ok(bulk,save({...smash,minutes:80*60,status_year:2001,kept_playing:true}));
    assert.equal(iso(s.db.prepare('SELECT last_played_at d FROM entries').get().d),'2002-05-11');
    assert.equal(s.db.prepare('SELECT beaten_on FROM games').get().beaten_on,'2001');
    await s.ok('/changes/'+kept.change.id+'/undo',post({}));
    // a few hours fit in what is left of the year, and another year is spread over that year alone
    await s.ok(bulk,save({...smash,minutes:10*60}));
    assert.equal(iso(s.db.prepare('SELECT last_played_at d FROM entries').get().d),'2001-12-31');
    assert.equal(memorySpan(memoryWindow({year:2001,release_on:'2001-12-03'},2003,80*60),2003),'across 2003');
    assert.equal(memorySpan(memoryWindow({year:2001,release_on:'2001-12-03'},2001,80*60),2001),'from Dec 2001 to May 2002');
    assert.equal(memorySpan(memoryWindow({year:2001,release_on:null},2001,80*60),2001),'across 2001');
    // the game page's own "add a play" follows the same rule, and its finish is dated where the play ends
    const g = await s.ok('/games',post({title:smash.title,merge:false}));
    await s.ok('/games/'+g.id+'/playthroughs',post({platform:'GameCube',year:2001,minutes:80*60,status:'beaten'}));
    const halo = s.db.prepare('SELECT e.first_played_at a, e.last_played_at b, g.beaten_on FROM entries e JOIN games g ON g.id=e.game_id WHERE g.id=? AND e.playtime_min=4800').get(g.id);
    assert.equal(iso(halo.a),'2001-12-03');
    assert.equal(iso(halo.b),'2002-05-11');
    assert.equal(halo.beaten_on,'2002');
  });
  test(runtime+' • a part of the year, and playing on for years, put the hours where I said', async t => {
    const s = await setup(t,runtime);
    const wave = {title:'Wave Race 64',platform:'n64',year:1996,minutes:600};
    const span = () => ({...s.db.prepare('SELECT min(day) first, max(day) last, sum(minutes) minutes FROM play_days').get()});
    const tryIt = async (row,check) => {
      const r = await s.ok(bulk,save(row));
      const e = s.db.prepare('SELECT * FROM entries').get();
      check(span(),JSON.parse(e.meta).memory,e);
      assert.deepEqual(invariantViolations(s.db),[]);
      await s.ok('/changes/'+r.change.id+'/undo',post({}));
    };
    // the whole year unless I say a part; the page says the same dates
    await tryIt(wave,(d,m,e) => {
      assert.ok(d.first>='1996-01-01' && d.last<='1996-12-31' && d.minutes===600,JSON.stringify(d));
      assert.equal(m.part,undefined);
      assert.equal(memoryWindow({year:1996,release_on:null},1996,600).end.getTime(),e.last_played_at);
    });
    await tryIt({...wave,part:'late'},(d,m,e) => {
      assert.ok(d.first>='1996-09-01' && d.last<='1996-12-31' && d.minutes===600,JSON.stringify(d));
      assert.equal(m.part,'late');
      const w = memoryWindow({year:1996,release_on:null},1996,600,new Date(),null,'late');
      assert.deepEqual([w.start.getTime(),w.end.getTime()],[e.first_played_at,e.last_played_at]);
      assert.equal(memorySpan(w,1996),'from Sep 1996 to Dec 1996');
    });
    await tryIt({...wave,part:'early'},d => assert.ok(d.first>='1996-01-01' && d.last<='1996-04-30',JSON.stringify(d)));
    // a part I chose keeps all its hours, however many: only a launch day lets them run on
    await tryIt({...wave,part:'late',minutes:200*60},(d,m,e) => {
      assert.ok(d.first>='1996-09-01' && d.last<='1996-12-31' && d.minutes===200*60,JSON.stringify(d));
      assert.equal(iso(e.last_played_at),'1996-12-31');
      assert.equal(memoryWindow({year:1996,release_on:null},1996,200*60,new Date(),null,'late').end.getTime(),e.last_played_at);
    });
    // played until 1998 and beat it in 1996: both are mine to say
    await tryIt({...wave,until:1998,status:'beaten',status_year:1996},(d,m,e) => {
      assert.equal(iso(e.last_played_at),'1998-12-31');
      assert.equal(s.db.prepare('SELECT beaten_on FROM games').get().beaten_on,'1996');
    });
    // played for years: from launch day (known for Melee) to the end of the last year
    await tryIt({...smash,minutes:300*60,until:2004,status_year:2004},(d,m,e) => {
      assert.ok(d.first>='2001-12-03' && d.last>'2004-06-01' && d.last<='2004-12-31' && d.minutes===300*60,JSON.stringify(d));
      assert.deepEqual([m.year,m.until],[2001,2004]);
      assert.equal(s.db.prepare('SELECT beaten_on FROM games').get().beaten_on,'2004');
      const w = memoryWindow({year:2001,release_on:'2001-12-03'},2001,300*60,new Date(),2004);
      assert.equal(w.end.getTime(),e.last_played_at);
      assert.equal(memorySpan(w,2001),'from Dec 2001 to 2004');
    });
    await tryIt({...wave,until:1998},(d,m) => {
      assert.ok(d.first>='1996-01-01' && d.last>'1998-01-01' && d.last<='1998-12-31',JSON.stringify(d));
      assert.equal(memorySpan(memoryWindow({year:1996,release_on:null},1996,600,new Date(),1998),1996),'from 1996 to 1998');
    });
    // an export and import (the move between this iPhone and a server) keeps the part, the last year and the dates
    for (const format of ['json','csv']) {
      const made = await s.ok(bulk,save({...wave,part:'late',until:1998},{...smash,minutes:80*60,status_year:2002},{title:'Pilotwings 64',platform:'n64',year:1996,minutes:300,until:1996}));
      const was = s.db.prepare("SELECT title, first_played_at a, last_played_at b, json_extract(meta,'$.memory.part') part, json_extract(meta,'$.memory.until') until FROM entries ORDER BY title").all();
      const file = [...exportChunks(s.db,format)].join('');
      await s.ok('/changes/'+made.change.id+'/undo',post({}));
      assert.equal(s.db.prepare('SELECT count(*) n FROM entries').get().n,0);
      await s.ok('/import',post(format==='csv' ? {csv:file} : JSON.parse(file)));
      const now = s.db.prepare("SELECT title, first_played_at a, last_played_at b, json_extract(meta,'$.memory.part') part, json_extract(meta,'$.memory.until') until FROM entries ORDER BY title").all();
      assert.deepEqual(now.map(x=>({...x})),was.map(x=>({...x})),format);
      assert.deepEqual(now.map(x=>[x.part,x.until,iso(x.b)]),[[null,null,'1996-12-31'],[null,null,'2002-05-11'],['late',1998,'1998-12-31']],format);
      s.db.exec('DELETE FROM sessions; DELETE FROM entries; DELETE FROM games; DELETE FROM play_days');
    }
    // what cannot be meant is refused, and nothing is saved
    for (const bad of [{until:1995},{until:2999},{part:'spring'},{until:1998,status:'beaten',status_year:1999},{status:'beaten',status_year:1995},{status:'beaten',status_year:1997}]) {
      assert.equal((await s.api(bulk,save({...wave,...bad}))).status,400,JSON.stringify(bad));
    }
    assert.equal((await s.api(bulk,post({rows:[{...wave,platform:'Nintendo 64',part:'late'}]}))).status,400);
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM games').get().n,0);
  });
  test(runtime+' • plays saved under the old rules are spread again once, and only those', async t => {
    const s = await setup(t,runtime);
    const day = d => localDay(d);
    await s.ok(bulk,save({...smash,minutes:80*60},{title:'Wave Race 64',platform:'n64',year:1996,minutes:600},
      {title:'GoldenEye 007',platform:'n64',year:1999,minutes:50*60},{title:'Pilotwings 64',platform:'n64',year:1996,minutes:300,part:'late'}));
    const entry = title => s.db.prepare('SELECT * FROM entries WHERE title LIKE ?').get(title+'%');
    const put = (title,manual,mode) => {
      const e = entry(title), h = JSON.parse(e.hist);
      if (manual) h.manual = manual; else delete h.manual;
      h.mode = mode;
      s.db.prepare('UPDATE entries SET hist=?, first_played_at=?, last_played_at=? WHERE id=?').run(JSON.stringify(h),manual?.start ?? null,manual?.end ?? null,e.id);
    };
    // as the old rules left them: launch day to December 31, and no dates where the day is unknown
    put('Super Smash',{start:day('2001-12-03'),end:day('2002-01-01')-1,coarse:true,year_only:true},'auto');
    put('Wave Race',null,'undated');
    const before = name => { const e = entry(name); return [e.first_played_at,e.last_played_at,e.hist]; };
    const kept = [before('GoldenEye'),before('Pilotwings')];
    s.db.prepare("DELETE FROM settings WHERE key='memories_spread'").run();
    assert.equal(spreadOldMemories(s.db),2);
    assert.equal(respreadMemories(s.db),0);
    assert.deepEqual([iso(entry('Super Smash').first_played_at),iso(entry('Super Smash').last_played_at)],['2001-12-03','2002-05-11']);
    assert.deepEqual([iso(entry('Wave Race').first_played_at),iso(entry('Wave Race').last_played_at)],['1996-01-01','1996-12-31']);
    assert.deepEqual([before('GoldenEye'),before('Pilotwings')],kept);
    const days = id => ({...s.db.prepare('SELECT min(day) first, max(day) last, sum(minutes) n FROM play_days WHERE game_id=?').get(id)});
    const melee = days(entry('Super Smash').game_id), wave = days(entry('Wave Race').game_id);
    assert.ok(melee.n===80*60 && melee.last>'2002-04-01',JSON.stringify(melee));
    assert.ok(wave.n===600 && wave.first>='1996-01-01' && wave.last<='1996-12-31',JSON.stringify(wave));
    assert.equal(s.db.prepare('SELECT sum(playtime_min) n FROM entries').get().n,80*60+600+50*60+300);
    assert.deepEqual(invariantViolations(s.db),[]);
    // a game I said I finished in its launch year stays in that year: its play does not run past its finish
    put('Super Smash',{start:day('2001-12-03'),end:day('2002-01-01')-1,coarse:true,year_only:true},'auto');
    s.db.prepare("UPDATE games SET beaten_on='2001' WHERE id=?").run(entry('Super Smash').game_id);
    s.db.prepare("DELETE FROM settings WHERE key='memories_spread'").run();
    assert.equal(respreadMemories(s.db),0);
    assert.equal(iso(entry('Super Smash').last_played_at),'2001-12-31');
  });
  test(runtime+' • a rating given with a memory is saved with the game, and Undo takes it back', async t => {
    const s = await setup(t,runtime);
    const rows = memoryRows(new Map([['a',{game:{title:smash.title,platform:'gamecube',year:2001,release_on:'2001-12-03'},status:'beaten',year:'2001',hours:'10',rating:'8'}],
      ['b',{game:{title:'Wave Race 64',platform:'n64',year:1996},status:null,year:'',hours:'',rating:''}]]));
    assert.deepEqual(rows.map(r=>r.rating),[8,undefined]);
    const r = await s.ok(bulk,post({remember:true,rows}));
    const games = () => s.db.prepare('SELECT g.title, g.rating, d.rated_at FROM games g LEFT JOIN rating_dates d ON d.game_id=g.id ORDER BY g.title').all().map(x=>({...x}));
    assert.deepEqual(games().map(g=>[g.title.slice(0,5),g.rating,g.rated_at!=null]),[['Super',8,true],['Wave ',null,false]]);
    assert.equal((await s.ok('/games/'+r.game_ids[0])).rating,8);
    await s.ok('/changes/'+r.change.id+'/undo',post({}));
    assert.deepEqual(games(),[]);
    assert.equal(s.db.prepare('SELECT count(*) n FROM rating_dates').get().n,0);
    for (const rating of [11,-1,'8','x',true]) assert.equal((await s.api(bulk,save({...smash,rating}))).status,400,String(rating));
    assert.equal(s.db.prepare('SELECT count(*) n FROM games').get().n,0);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
  test(runtime+' • changing the year of a play keeps what I said about it, and never runs past its finish', async t => {
    const s = await setup(t,runtime);
    const patch = body => ({method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    const game = async id => s.ok('/games/'+id);
    const change = async (id,year) => {
      const g = await game(id), e = g.entries[0];
      await s.ok('/entries/'+e.id+'/history',patch({memory_year:year,expected_copy:e.copy_version,expected_year:e.year_options.year,expected_game:g.id,expected_entry:e.ext_id,expected_minutes:e.playtime_min,expected_platform:e.year_options.platform}));
      const now = (await game(id)).entries[0];
      return [iso(now.first_played_at),iso(now.last_played_at),now.meta.memory.part ?? null,now.meta.memory.until ?? null];
    };
    // "late 1996, until 1998" moved to 1997 is still late, and still until 1998; moved past 1998 it ends that year
    const wave = await s.ok(bulk,save({title:'Wave Race 64',platform:'n64',year:1996,minutes:600,part:'late',until:1998}));
    assert.deepEqual(await change(wave.game_ids[0],1997),['1997-09-01','1998-12-31','late',1998]);
    assert.deepEqual(await change(wave.game_ids[0],1999),['1999-09-01','1999-12-31','late',null]);
    // beaten in 2001 and not played on: moved to the launch year, 80 hours stay in 2001
    const done = await s.ok(bulk,save({...smash,year:2003,minutes:80*60,status_year:2003}));
    s.db.prepare("UPDATE games SET beaten_on='2001' WHERE id=?").run(done.game_ids[0]);
    assert.deepEqual((await change(done.game_ids[0],2001)).slice(0,2),['2001-12-03','2001-12-31']);
    // with no finish dated, the same change runs on
    s.db.prepare('UPDATE games SET beaten_on=NULL WHERE id=?').run(done.game_ids[0]);
    await change(done.game_ids[0],2003);
    assert.deepEqual((await change(done.game_ids[0],2001)).slice(0,2),['2001-12-03','2002-05-11']);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
  test(runtime+' • GoldenEye on N64 joins the page of an Xbox import', async t => {
    const s = await setup(t,runtime);
    const xbox = await s.ok('/games',post({title:bond.title,played_on:'Xbox',merge:false}));
    const shelf = async () => (await s.ok('/librarian/classics')).items.find(g=>g.title===bond.title && g.platform==='n64');
    assert.deepEqual((await shelf())?.also_on,['Xbox']);
    const res = await s.ok(bulk,save(bond));
    assert.equal(res.game_ids[0],xbox.id);
    assert.equal(await shelf(),undefined);
    const existing=(await s.ok('/librarian/classics')).owned.find(x=>x.title===bond.title);
    assert.equal(existing.id,res.game_ids[0]);
    assert.equal((await s.api(bulk,save(bond))).status,409);
    assert.equal((await s.ok('/duplicates')).counts.suggestions,0);
    assert.equal((await s.ok('/games/'+xbox.id)).minutes,120);
    await s.ok('/changes/'+res.change.id+'/undo',post({}));
    assert.equal((await s.ok('/games/'+xbox.id)).minutes,0);
    assert.deepEqual((await shelf()).also_on,['Xbox']);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
  test(runtime+' • saved original objects never become false remaster warnings or start dates', async t => {
    const s = await setup(t,runtime);
    const res = await s.ok(bulk,post({rows:[{title:'The Last of Us Remastered',platform:'ps3',first_played_at:'2013-08-01',minutes:90}]}));
    s.db.prepare('UPDATE entries SET meta=json_set(meta,\'$.release\',json(?))').run(JSON.stringify({title:'The Last of Us',year:2013}));
    s.db.prepare("INSERT INTO game_meta(game_id,igdb_id,matched_by,name,release_date,fetched_at) VALUES (?, 33,'manual',?,?,1)").run(res.game_ids[0],'The Last of Us Remastered',Date.UTC(2014,6,29));
    assert.equal((await s.ok(checks)).total,0);
    assert.equal((await s.ok('/librarian/checks/start-dates')).total,0);
    assert.equal((await s.ok('/librarian')).issues.filter(i=>i.key?.startsWith('date:')).length,0);
  });
}

for (const runtime of ['server','ios']) {
  test(runtime+' • repair an old full-year estimate with preview, stale protection and Undo', async t=>{
    const s=await setup(t,runtime);
    // Seed the shape written by the previous release, before date guards.
    const res=await s.ok(bulk,post({rows:[{...smash,title:'Legacy full year'}]}));
    s.db.prepare('UPDATE games SET title=?').run(smash.title);
    s.db.prepare('UPDATE entries SET title=?').run(smash.title);
    const endpoint='/librarian/repair-launch';
    const item=(await s.ok(checks)).items[0];
    assert.equal(item.game_id,res.game_ids[0]);
    assert.equal((await s.ok('/librarian/overview')).launches,1);
    assert.equal(item.why.released,'2001-12-03');
    const input={game_id:item.game_id,...item.why};
    const first=()=>s.db.prepare('SELECT min(day) onset,sum(minutes) minutes FROM play_days').get();
    const old=first();
    assert.ok(old.onset<'2001-12-03');
    assert.equal((await s.api(endpoint,post({...input,minutes:555}))).status,409);
    await s.ok(endpoint+'?dry_run=true',post(input));
    assert.deepEqual(first(),old);
    const fixed=await s.ok(endpoint,post(input));
    assert.ok(first().onset>='2001-12-03');
    assert.equal(first().minutes,600);
    assert.equal((await s.ok('/librarian/overview')).launches,0);
    assert.equal((await s.ok(checks)).total,0);
    assert.equal((await s.api(endpoint,post(input))).status,409);
    await s.ok('/changes/'+fixed.change.id+'/undo',post({}));
    assert.deepEqual(first(),old);
    assert.equal((await s.ok(checks)).total,1);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
  test(runtime+' • the IGDB date is scoped to hardware and region, even in a mixed batch', async t=>{
    const s=await setup(t,runtime);
    const row = {title:'Port Demo',platform:'ps2',igdb_id:123,year:2004,minutes:360};
    const igdb=s.app.igdb;
    igdb.configured=()=>true;
    igdb.browseReleases=async()=>[{id:123,name:row.title,first_release_date:Date.UTC(2000,0,1)/1000,
      release_dates:[[7,2000,1,'North America'],[8,2004,4,'Japan'],[8,2004,11,'North America'],[8,2004,10,'North America']]
        .map(([platform,y,m,region])=>({platform,y,date:Date.UTC(y,m-1,15)/1000,date_format:{format:'YYYYMMMMDD'},release_region:{region}}))}];
    const r=await s.ok('/librarian/discover?platform=ps2');
    assert.equal(r.items[0].release_on,'2004-10-15');
    const formats=['YYYYMMMMDD','YYYY-MM-DD','YYYYMMMM','YYYYQ4','YYYY','TBD',null];
    igdb.browseReleases=async()=>formats.map((format,i)=>({id:200+i,name:'Precision '+i,
      release_dates:[{platform:8,y:2004,date:Date.UTC(2004,9,15)/1000,date_format:format?{format}:null}]}));
    const mixed=await s.ok('/librarian/discover?platform=ps2&q=precision');
    assert.deepEqual(mixed.items.map(g=>g.release_on),['2004-10-15','2004-10-15',null,null,null,null,null]);
    for (const bad of [{year:2003},{year:null,last_played_at:'2004-10-14'},{first_played_at:'2004-01-01'}]) {
      assert.equal((await s.api(bulk,save(smash,{...row,...bad}))).status,400);
      assert.equal(s.db.prepare('SELECT COUNT(*) n FROM games').get().n,0);
    }
    await s.ok(bulk,save(row));
    assert.equal(iso(s.db.prepare('SELECT first_played_at t FROM entries').get().t),'2004-10-15');
    assert.ok(s.db.prepare('SELECT min(day) onset FROM play_days').get().onset>='2004-10-15');
    assert.deepEqual(invariantViolations(s.db),[]);
  });
  test(runtime+' • a launch year with no known launch day is spread over that year and keeps the year', async t=>{
    const s=await setup(t,runtime);
    const row={title:'Wave Race 64',platform:'n64',year:1996,status:'beaten',minutes:144};
    const saved=await s.ok(bulk,save(row));
    const k=await s.ok('/games/'+saved.game_ids[0]+'/checkup');
    assert.equal(k.first_play.sure.on,'1996');
    assert.equal(s.db.prepare('SELECT sum(playtime_min) n FROM entries').get().n,144);
    assert.deepEqual({...s.db.prepare("SELECT sum(minutes) n, min(day)>='1996-01-01' a, max(day)<='1996-12-31' b FROM play_days").get()},{n:144,a:1,b:1});
    assert.equal(s.db.prepare('SELECT beaten_on FROM games').get().beaten_on,'1996');
    assert.equal((await s.ok('/librarian/checks/finished-no-play')).total,0);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
  test(runtime+' • Checkup can filter platform evidence and operate on just the reviewed subset', async t=>{
    const s=await setup(t,runtime);
    await s.ok(bulk,post({rows:Array.from({length:201},(_,i)=>({title:'Archive '+i,year:2008+i%4,platform:i%2?'ps3':'x360',minutes:12}))}));
    const url='/librarian/checks/start-dates';
    const grid=await s.ok(url);
    assert.equal(grid.total,201);
    const items=grid.items.filter(x=>x.systems.includes('PlayStation 3') && x.value==='2009').slice(0,12);
    assert.equal(items.length,12);
    const action=await s.ok(url+'/apply',post({items}));
    assert.equal((await s.ok(url)).total,189);
    assert.equal(s.db.prepare("SELECT COUNT(*) n FROM games g JOIN entries e ON e.game_id=g.id WHERE g.started_on IS NOT NULL AND e.platform='x360'").get().n,0);
    await s.ok('/changes/'+action.change.id+'/undo',post({}));
    assert.equal((await s.ok(url)).total,201);
    for (const id of ['statuses','still']) assert.ok(Array.isArray((await s.ok('/librarian/checks/'+id)).items));
    assert.deepEqual(invariantViolations(s.db),[]);
  });
}

for (const runtime of ['server','ios']) {
  test(runtime+' • optional date, valid local launch day, invalid calendar input and excessive hours', async t=>{
    const s=await setup(t,runtime);
    const row = {...smash,year:null,status:null};
    const resolve=async r=>s.ok(bulk,save(r));
    const revert=async r=>s.ok('/changes/'+r.change.id+'/undo',post({}));
    for (const input of ['2001-12-02','2001-02-30','2001-12-32','2001-12-03T00:00:00+14:00']) {
      const bad = await s.api(bulk,save({...row,first_played_at:input}));
      if (input.includes('+14') && new Date(input).getDate()===3) {
        await revert(bad.data || bad.body);
      } else assert.equal(bad.status,400, input);
    }
    const unknown=await resolve(row);
    assert.equal(s.db.prepare('SELECT count(*) n FROM play_days').get().n,0);
    await revert(unknown);
    const valid=await resolve({...row,first_played_at:'2001-12-03'});
    assert.equal(iso(s.db.prepare('SELECT first_played_at d FROM entries').get().d),'2001-12-03');
    await revert(valid);
    assert.equal((await s.api(bulk,save({...smash,minutes:20000*60}))).status,400);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
  test(runtime+' • the real original-play route keeps PS3 history off the remaster warning', async t=>{
    const s=await setup(t,runtime);
    const name='METAL GEAR SOLID 4: Guns of the Patriots - Master Collection Version';
    const g=await s.ok('/games',post({title:name,played_on:'Steam'}));
    s.db.prepare("INSERT INTO game_meta(game_id,igdb_id,matched_by,name,release_date,fetched_at) VALUES (?,52,'manual',?,?,1)").run(g.id,name,Date.UTC(2026,7,1));
    await s.ok('/games/'+g.id+'/playthroughs',post({platform:'PS3',release:'original',at_release:true,minutes:2400}));
    assert.equal((await s.ok(checks)).total,0);
    assert.equal((await s.ok('/librarian/checks/start-dates')).total,0);
    assert.equal((await s.ok('/librarian')).issues.filter(i=>i.group==='Dates').length,0);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
}

test('Every label used for a separate copy can be read back, including nested parentheses',()=>{
  for(const system of Object.values(PLAYED_ON)) {
    assert.deepEqual(splitSystem('Title (1997) ('+system+')'),{name:'Title (1997)',system});
  }
});

for (const runtime of ['server','ios']) {
  test(runtime+' • remember the entire offline catalog, reopen it and undo the batch', async t=>{
    const s=await setup(t,runtime);
    const catalog=()=>s.ok('/librarian/classics');
    const {items}=await catalog();
    const rows=items.map(({title,platform,year,release_on})=>({title,platform,year,release_on,minutes:120,status:'beaten'}));
    await s.ok(bulk+'?dry_run=true',save(...rows));
    assert.equal((await catalog()).items.length,items.length);
    const saved=await s.ok(bulk,save(...rows));
    const pages=new Set(items.map(g=>g.title+(['Ninja Gaiden','God of War','Demon’s Souls','Aladdin','Haunted House'].includes(g.title) ? g.platform : ''))).size;
    assert.equal(new Set(saved.game_ids).size,pages);
    assert.deepEqual((await catalog()).items.map(x=>[x.title,x.platform]),[]);
    assert.equal((await s.ok(checks)).total,0);
    assert.equal((await s.ok('/duplicates')).counts.suggestions,0);
    assert.equal((await s.ok('/librarian/checks/start-dates')).total,pages);
    const days=s.db.prepare('SELECT min(day) first,max(day) last,sum(minutes) minutes FROM play_days WHERE game_id=?');
    for (const [i,g] of rows.entries()) {
      // (the days of a page that holds this one console alone)
      const page=saved.items[i].game_id;
      if (saved.items.filter(x=>x.game_id===page).length>1) continue;
      const d=days.get(page);
      if (!g.release_on) assert.ok(d.first>=g.year+'-01-01' && d.last<=g.year+'-12-31',g.title);
      else {
        assert.ok(d.first>=g.release_on && d.last<=g.year+'-12-31',g.title);
        assert.equal(d.minutes,g.minutes);
      }
    }
    assert.deepEqual(invariantViolations(s.db),[]);
    await s.ok('/changes/'+saved.change.id+'/undo',post({}));
    assert.deepEqual((await catalog()).items,items);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
}

for (const runtime of ['server','ios']) {
  test(runtime+' • PSN categories and Nintendo device codes identify modern copies without hiding a classic',async t=>{
    const old={title:'Super Mario 64',platform:'n64'};
    const original={title:'Metal Gear Solid',platform:'ps1'};
    const rows=[
      [old,'nintendo',{device:'HAC'},'Switch'],
      [old,'nintendo',{device:'BEE'},'Switch 2'],
      [old,'nintendo',{device:'HAC+BEE'},'Nintendo Switch family'],
      [original,'psn',{category:'ps4_game'},'PlayStation 4'],
      [original,'psn',{category:'ps5_native_game'},'PlayStation 5'],
      [original,'psn',{},'PlayStation Network'],
      [original,'psn',{category:'pspc_game'},'PC'],
      [old,'xbox',{devices:['Xbox360']},'Xbox 360'],
      [old,'xbox',{devices:['XboxOne','XboxSeries']},'Xbox'],
    ];
    for(const [game,platform,meta,label] of rows) {
      const s=await setup(t,runtime);
      const saved=await s.ok(bulk,post({rows:[{title:game.title,platform:'other',year:2022,minutes:60}]}));
      s.db.prepare('UPDATE entries SET platform=?,meta=? WHERE game_id=?').run(platform,JSON.stringify(meta),saved.game_ids[0]);
      const candidate=(await s.ok('/librarian/classics')).items.find(x=>x.title===game.title && x.platform===game.platform);
      assert.deepEqual(candidate?.also_on,[label],label);
      const checks=await s.ok('/librarian/checks/start-dates');
      assert.deepEqual(checks.items[0].systems,[label]);
    }
  });
}

for (const runtime of ['server','ios']) {
  test(runtime+' • a typed title and a game-page play obey the same release limits as the shelf', async t=>{
    const s = await setup(t,runtime);
    const typed = {...smash,title:'Super Smash Brothers Melee',platform:'GameCube'};
    const body = row=>post({rows:[{title:'Elsewhere',platform:'ps1',year:2000,minutes:12},row]});
    for (const attempt of [{...smash,year:2000},{...smash,year:null,first_played_at:'2001-12-02'},{...smash,minutes:20000*60},{...typed,year:1999}]) {
      for (const url of [bulk+'?dry_run=true',bulk]) {
        const r=await s.api(url,body(attempt));
        assert.equal(r.status,400,JSON.stringify(attempt));
        assert.equal(s.db.prepare('SELECT COUNT(*) n FROM games').get().n,0);
      }
    }
    const g=await s.ok('/games',post({title:smash.title,merge:false}));
    const path='/games/'+g.id+'/playthroughs';
    for (const payload of [{year:1999},{year:2001,minutes:20000*60},{first_played_at:'2001-12-02'}]) {
      assert.equal((await s.api(path,post({platform:'GameCube',...payload}))).status,400);
    }
    await s.ok(path,post({platform:'GameCube',year:2001,minutes:144}));
    assert.ok(s.db.prepare('SELECT min(day) d FROM play_days').get().d>='2001-12-03');
    assert.deepEqual(invariantViolations(s.db),[]);
  });
  test(runtime+' • a launch year typed by hand with no known launch day is spread over that year',async t=>{
    const s=await setup(t,runtime);
    const metroid={title:'Metroid Prime',platform:'GameCube',year:2002,minutes:330,status:'beaten'};
    await s.ok(bulk,post({rows:[metroid]}));
    const row=s.db.prepare('SELECT beaten_on,playtime_min,first_played_at FROM games JOIN entries ON games.id=entries.game_id').get();
    assert.equal(iso(row.first_played_at),'2002-01-01');
    assert.equal(row.beaten_on,'2002');
    assert.equal(row.playtime_min,330);
    assert.deepEqual({...s.db.prepare("SELECT sum(minutes) n, min(day)>='2002-01-01' a, max(day)<='2002-12-31' b FROM play_days").get()},{n:330,a:1,b:1});
    assert.deepEqual(invariantViolations(s.db),[]);
  });
  test(runtime+' • someone else added the second game after review, the first stays unsaved',async t=>{
    const s=await setup(t,runtime);
    const payload=save(smash,bond);
    await s.ok(bulk+'?dry_run=true',payload);
    await s.ok(bulk,save(bond));
    const r=await s.api(bulk,payload);
    assert.equal(r.status,409);
    const data=r.data || r.body;
    assert.match(data.error,/GoldenEye 007 is already in your library/);
    assert.equal(data.details.pickIndex,1);
    assert.deepEqual(s.db.prepare('SELECT title FROM games').all().map(x=>x.title),[bond.title]);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
}

for (const runtime of ['server','ios']) {
  test(runtime+' • the progress editor never turns a year into an exact start or finish',async t=>{
    // The current year needs room for a two-hour memory, even on New Year's Day.
    t.mock.timers.enable({ apis:['Date'], now:new Date(2027,0,1,12).getTime() });
    const s=await setup(t,runtime);
    const batch=await s.ok(bulk,save({...smash,status:null}));
    const id=batch.game_ids[0];
    const game=await s.ok('/games/'+id);
    for (const kind of ['started','beaten','completed','dropped']) {
      assert.equal(game.dates[kind].clue?.on,'2001',kind);
      assert.equal(game.dates[kind].on,null);
    }
    const withYear=await s.ok('/games/'+id+'/dates',{method:'PATCH',body:{started_on:game.dates.started.clue.on}});
    assert.equal((await s.ok('/games/'+id)).dates.started.on,'2001');
    await s.ok('/changes/'+withYear.change.id+'/undo',post({}));
    assert.equal((await s.ok('/games/'+id)).dates.started.on,null);
    const recent=await s.ok(bulk,save({...bond,year:new Date().getFullYear()}));
    const path='/games/'+recent.game_ids[0];
    await s.ok(path,{method:'PATCH',body:{status:'beaten'}});
    assert.equal((await s.ok(path)).dates.beaten.on,null,'the chart end is not a finish date');
  });
  test(runtime+' • real dates on another game stay exact and original plays cannot date a remaster',async t=>{
    const s=await setup(t,runtime);
    const rec=await s.ok(bulk,post({rows:[{title:'Precise',platform:'ps3',first_played_at:'2016-07-10',last_played_at:'2016-07-21',minutes:270}]}));
    const path='/games/'+rec.game_ids[0];
    const g=await s.ok(path);
    assert.equal(g.dates.beaten.clue.on,'2016-07-21');
    s.db.prepare(`UPDATE entries SET meta=json_set(meta,'$.release',json(?))`).run(JSON.stringify({title:'Original',year:2016}));
    const a=await s.ok(path);
    assert.equal(a.dates.started.clue,null);
    assert.equal(a.dates.beaten.clue,null);
  });
}

for (const runtime of ['server','ios']) test(runtime+' • editing progress, a single interval or split hours cannot reintroduce pre-launch days',async t=>{
  const s=await setup(t,runtime);
  const batch=await s.ok(bulk,save(smash));
  const game='/games/'+batch.game_ids[0];
  const entry='/entries/'+batch.items[0].playthrough_id+'/history';
  const patch=body=>({method:'PATCH',body});
  const part=(a,b)=>({first_played_at:a+'T12:00:00',last_played_at:b+'T20:00:00'});
  for (const when of ['1997','2001-11','2001-12-02']) {
    for (const url of [game,game+'/dates?dry_run=true',game+'/dates']) {
      const r=await s.api(url,patch({started_on:when}));
      assert.equal(r.status,400,when+' '+url);
      assert.match(r.body.error,/2001-12-03/);
    }
  }
  for (const body of [part('2001-11-01','2001-12-30'),{...part('2000-01-01','2000-12-31'),coarse:true},
    {stretches:[{...part('2001-09-01','2001-10-01'),minutes:300},part('2001-12-03','2001-12-29')]}]) {
    for(const suffix of ['?dry_run=true','']) assert.equal((await s.api(entry+suffix,patch(body))).status,400);
  }
  assert.equal((await s.ok(game)).dates.started.on,null);
  await s.ok(game+'/dates',patch({started_on:'2001-12'}));
  assert.equal((await s.ok(game)).dates.started.on,'2001-12');
  await s.ok(entry,patch(part('2001-12-07','2001-12-29')));
  const changed=await s.ok(game);
  assert.equal(changed.dates.completed.clue.on,'2001-12-29','an explicit correction supersedes the old estimate');
  assert.equal(s.db.prepare('SELECT sum(minutes) n FROM play_days').get().n,600);
  assert.deepEqual(invariantViolations(s.db),[]);
});

test('Every displayed console and every title spelling enforce the same first year',async t=>{
  const s=await setup(t,'server');
  const labels=new Map(systems.map(x=>[x.key,x.label]));
  for (const [k,v] of [...Object.entries(PLAYED_ON),...labels]) {
    assert.equal(playedOn(v).platform,k,v);
    assert.equal(playedOn(v.toUpperCase()).platform,k,v);
  }
  for (const game of (await s.ok('/librarian/classics')).items) {
    const year=game.year-1;
    for(const title of [game.title,...game.aliases]) {
      for(const name of [game.platform,labels.get(game.platform)]) {
        const p={...playedOn(name),year_only:true,start:new Date(year,0,1,12).getTime()};
        assert.throws(()=>dateTypedPlay(p,title,{year},Date.now()),e=>e.status===400,title+' on '+name);
      }
    }
  }
});

for (const runtime of ['server','ios']) {
  test(runtime+' • the dates in my file keep their precision through Checkup, export, Apply and Undo', async t => {
    const s = await setup(t,runtime);
    const games = [
      { title:smash.title,platform:smash.platform,first_played:'2001',last_played:'2001',playtime_minutes:600 },
      { title:'Exact',platform:'steam',first_played:'2001-01-01',last_played:'2001-02-02',playtime_minutes:180 },
      { title:'Month',platform:'steam',first_played:'2005-04',last_played:'2006',playtime_minutes:120 },
      { title:'No start',platform:'steam',date_added:'2002',last_played:'2011',playtime_minutes:90 }
    ];
    await s.ok('/import',post({games}));
    const start='/librarian/checks/start-dates';
    const {items}=await s.ok(start);
    assert.deepEqual(Object.fromEntries(items.map(x=>[x.title,x.value])),{[smash.title]:'2001',Month:'2005-04',Exact:'2001-01-01'});
    assert.ok(items.every(x=>x.from==='file'));
    const pick=items.find(x=>x.title===smash.title);
    const days=s.db.prepare('SELECT min(day) first,sum(minutes) n FROM play_days WHERE game_id=?').get(pick.game_id);
    assert.ok(days.first>='2001-12-03');
    assert.equal(days.n,600);
    const file=JSON.parse([...exportChunks(s.db)].join(''));
    assert.equal(file.games.find(x=>x.title===smash.title).first_played,'2001');
    assert.equal(file.games.find(x=>x.title==='Month').first_played,'2005-04');
    const apply=await s.ok(start+'/apply',post({items:[pick]}));
    assert.equal(s.db.prepare('SELECT started_on FROM games WHERE id=?').get(pick.game_id).started_on,'2001');
    await s.ok('/changes/'+apply.change.id+'/undo',post({}));
    assert.equal((await s.ok(start)).total,3);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
  test(runtime+' • an impossible file date is evidence to review, never a start date or invented early chart', async t => {
    const s=await setup(t,runtime);
    await s.ok('/import',post({games:[
      {title:bond.title,platform:'n64',first_played:'1995-03-20',last_played:'1995-05-12',playtime_minutes:45},
      {title:'Super Mario 64',platform:'n64',first_played:'1996-08',last_played:'1996-11-17',playtime_minutes:60},
      {title:'Wrong order',platform:'steam',first_played:'2020',last_played:'2019',playtime_minutes:3}
    ]}));
    const rows=(await s.ok(checks)).items;
    assert.deepEqual(Object.fromEntries(rows.map(x=>[x.title,x.why.first_play])),{[bond.title]:'1995-03-20','Super Mario 64':'1996-08'});
    assert.equal((await s.ok('/librarian/checks/start-dates')).total,0);
    assert.equal(s.db.prepare('SELECT sum(playtime_min) n FROM entries').get().n,108);
    const days=s.db.prepare('SELECT min(day) first,sum(minutes) n FROM play_days').get();
    assert.ok(days.first>='1996-09-26');
    assert.equal(days.n,60);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
}

test('5,000 games • the last copy is found, takes the play and survives Undo', async t => {
  const s=await setup(t,'server');
  s.db.exec(`
    WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<5000)
    INSERT INTO games(id,title,norm_title,created_at,updated_at)
      SELECT n,'Archive '||n,'archive '||n,0,0 FROM seq;
    UPDATE games SET title='GoldenEye 007',norm_title='goldeneye 007' WHERE id=5000;
    INSERT INTO entries(game_id,platform,ext_id,title,first_seen_at)
      SELECT id,'xbox','import:'||id,title,0 FROM games;
  `);
  const shelf=await s.ok('/librarian/classics');
  assert.deepEqual(shelf.items.find(x=>x.title===bond.title && x.platform==='n64').also_on,['Xbox']);
  const result=await s.ok(bulk,save(bond));
  assert.equal(result.game_ids[0],5000);
  assert.equal((await s.ok('/games?q=GoldenEye')).total,1);
  await s.ok('/changes/'+result.change.id+'/undo',post({}));
  assert.equal((await s.ok('/games?q=GoldenEye')).items[0].id,5000);
  assert.equal(s.db.prepare('SELECT count(*) n FROM games').get().n,5000);
  assert.deepEqual(invariantViolations(s.db),[]);
});

for (const runtime of ['server','ios']) {
  test(runtime+' • day before launch, launch day and a one-day memory keep the right calendar day',async t=>{
    const s=await setup(t,runtime);
    const exact=(await s.ok('/librarian/classics')).items.filter(x=>x.release_on);
    assert.ok(exact.some(x=>x.title==='Super Mario 64'));
    for (const {title,platform,release_on} of exact) {
      const date = n => new Date(Date.parse(release_on+'T00:00:00Z') + n*86400000).toISOString().slice(0,10);
      for (const remember of [true,false]) {
        for (const offset of [-1,0,1]) {
          const first=date(offset);
          const payload=post({remember,rows:[{title,platform,minutes:30,first_played_at:first,last_played_at:first}]});
          const preview=await s.api(bulk+'?dry_run=true',payload);
          assert.equal(preview.status,offset<0?400:200,title+' '+first);
          assert.equal(s.db.prepare('SELECT count(*) n FROM games').get().n,0);
          const result=await s.api(bulk,payload);
          assert.equal(result.status,preview.status,title+' '+first);
          if (offset>=0) {
            const days=s.db.prepare('SELECT day,minutes FROM play_days').all();
            assert.deepEqual(days.map(x=>[x.day,x.minutes]),[[first,30]],title);
            await s.ok('/changes/'+result.body.change.id+'/undo',post({}));
          }
          assert.equal(s.db.prepare('SELECT count(*) n FROM games').get().n,0);
        }
      }
    }
    assert.deepEqual(invariantViolations(s.db),[]);
  });
  test(runtime+' • date-only end includes a daylight saving change and stops at today',async t=>{
    const s=await setup(t,runtime);
    for(const day of ['2024-03-10','2024-11-03']) {
      const result=await s.ok(bulk,post({rows:[{title:'One day',platform:'pc',minutes:45,first_played_at:day,last_played_at:day}]}));
      const dates=s.db.prepare('SELECT first_played_at a,last_played_at b FROM entries').get();
      assert.equal(iso(dates.a),day);
      assert.equal(iso(dates.b),day);
      assert.equal(new Date(dates.b+1).getHours(),0);
      assert.equal(new Date(dates.b).getHours(),23);
      const hours=s.db.prepare('SELECT day,minutes FROM play_days').get();
      assert.equal(hours.day,day);
      assert.equal(hours.minutes,45);
      await s.ok('/changes/'+result.change.id+'/undo',post({}));
    }
    const tomorrow=new Date();
    tomorrow.setDate(tomorrow.getDate()+1);
    const request=day=>post({rows:[{title:'Recent play',platform:'pc',last_played_at:day,minutes:5}]});
    assert.equal((await s.api(bulk,request(iso(tomorrow)))).status,400);
    await s.ok(bulk,request(iso(Date.now())));
    assert.ok(s.db.prepare('SELECT last_played_at b FROM entries').get().b<=Date.now());
  });
}
