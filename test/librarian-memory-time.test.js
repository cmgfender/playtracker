import test from 'node:test';
import assert from 'node:assert/strict';
import { systemArt } from '../public/console-art.js';
import { MEMORY_PARTS, validPart } from '../public/memory-periods.js';
import { memoryGuides, memoryWindow, memoryRows, routineMinutes } from '../public/memories.js';
import { systems, dateMemory } from '../src/services/classics.js';
import { classics } from '../src/services/release-catalog.js';
import { exportChunks } from '../src/services/importer.js';
import { startApp, invariantViolations } from './suite/helpers/ui-e2e-harness.js';

const games=classics();
const sun=games.find(g=>g.title==='Golden Sun');
const lost=games.find(g=>g.title==='Golden Sun: The Lost Age');
const melee=games.find(g=>g.title==='Super Smash Bros. Melee');
const pick=(game,part,year,opts={})=>({game,part,year,hours:'22',status:'beaten',...opts});
const rows=(...picks)=>memoryRows(new Map(picks.entries()));
const send=body=>({method:'POST',body});
const save=(...list)=>send({remember:true,rows:list});
const bulk='/playthroughs/bulk';
const day=t=>new Date(t).toLocaleDateString('sv-SE');

test('System illustrations are local, distinct and independent of list position',()=>{
  const all=new Set([systemArt('all')]);
  for (const {key} of systems) {
    const svg=systemArt(key);
    assert.match(svg,/^<svg aria-hidden="true"/);
    assert.doesNotMatch(svg,/href|script|foreignObject|undefined|NaN|url\(/i);
    assert.ok(!all.has(svg),key);
    all.add(svg);
  }
  assert.equal(systemArt('<bad>'),systemArt('all'));
});
test('A suggestion never writes itself into a memory, including a half-hour or a range',()=>{
  assert.equal(memoryGuides(sun).main,1320);
  assert.equal(memoryGuides(lost).main,1920);
  assert.equal(memoryGuides({hours:'10.5'}).main,630);
  assert.equal(memoryGuides({hours:'10–15'}).main,750);
  assert.deepEqual(memoryGuides({story_minutes:1244,extra_minutes:1571,complete_minutes:1973}),{main:1244,extra:1571,complete:1973});
  for (const hours of ['-3','9–2','0','9000','9 / 2','3 hours',Infinity,null]) assert.equal(memoryGuides({hours}).main,null);
  for (const g of games) assert.equal(rows(pick(g,'','',{hours:''}))[0].minutes,null);
  const routine={times:'3',minutes:'45',length:'8',unit:'weeks'};
  assert.equal(routineMinutes(routine),1080);
  assert.equal(routineMinutes({...routine,unit:'months',length:'3'}),1761);
  for (const bad of [{times:'0'},{times:'1000'},{minutes:'-40'},{minutes:'1.1'},{length:''},{unit:'years'},{minutes:1600},{times:'1e1'}]) assert.equal(routineMinutes({...routine,...bad}),null);
});
test('Preview matches the engine across the full shelf for every supported calendar choice',()=>{
  const now=new Date(2030,11,31);
  let checked=0;
  for (const g of games) for (const year of [g.year,g.year+1]) for (const part of Object.keys(MEMORY_PARTS)) {
    if (year>2029 || !validPart(part,year,g.release_on,+now) || part==='gift') continue;
    const p={minutes:120,start:+new Date(year,0,1)};
    dateMemory(p,g,{year,part},+now);
    const w=memoryWindow(g,year,p.minutes,now,null,part);
    assert.equal(+w.start,p.start,g.title+' '+part);
    assert.equal(+w.end,p.end,g.title+' '+part);
    assert.ok(p.start<=p.end && p.end<=now);
    assert.ok(!g.release_on || p.start>=+new Date(g.release_on+'T00:00:00'));
    checked++;
  }
  assert.ok(checked>20000);
});
test('The calendar never offers impossible dates, including a gift before release',()=>{
  assert.equal(validPart('gift',2001,'2001-12-26'),false);
  assert.equal(validPart('aug',2001,sun.release_on),false);
  assert.equal(validPart('dec-feb',2026,null,+new Date(2026,7,1)),false);
  assert.equal(validPart('launch-3',2001,null),false);
  assert.equal(validPart('aug','',null),true);
  for (const part of [['aug'],'__proto__','constructor','spring','launch-99']) assert.equal(validPart(part,2002,null),false);
  const jan={year:2000,release_on:'2000-01-31'};
  assert.equal(day(memoryWindow(jan,2000,30,new Date(),null,'launch-1').end),'2000-02-29');
});

for (const runtime of ['server','ios']) {
  async function setup(t) {
    const s=await startApp({runtime});
    t.after(()=>s.close());
    return s;
  }
  test(runtime+' • a Christmas gift is not a finish, a play on Christmas Day or a whole year of play',async t=>{
    const s=await setup(t);
    const before=()=>s.db.prepare('SELECT COUNT(*) n FROM games').get().n;
    for (const [part,year,from,to] of [
      ['gift',2001],['gift',''],['aug',''],['gift-1',2001,'2001-12-25','2002-01-24'],
      ['gift-3',2001,'2001-12-25','2002-03-24'],['christmas',2001,'2001-12-25','2001-12-31'],
      ['holidays',2001,'2001-12-25','2002-01-06'],['dec-feb',2003,'2003-12-01','2004-02-29'],
      ['sep-nov',2001,'2001-11-11','2001-11-30'],['aug',2002,'2002-08-01','2002-08-31'],
      ['launch-3',2001,'2001-11-11','2002-02-10'],
    ]) {
      const body=save(...rows(pick(sun,part,year)));
      assert.ok(!body.body.rows[0].status_year);
      await s.ok(bulk+'?dry_run=true',body);
      assert.equal(before(),0);
      const receipt=await s.ok(bulk,body);
      const saved=s.db.prepare('SELECT * FROM entries').get();
      const g=s.db.prepare('SELECT * FROM games').get();
      const m=JSON.parse(saved.meta).memory;
      assert.equal(saved.playtime_min,1320);
      assert.equal(m.part,part);
      assert.equal(g.beaten_on,null);
      assert.equal(g.status,'beaten');
      const days=s.db.prepare('SELECT min(day) a,max(day) b,sum(minutes) n,count(*) count FROM play_days').get();
      if (from) {
        assert.equal(day(saved.first_played_at),from);
        assert.equal(day(saved.last_played_at),to);
        assert.ok(days.a>=from && days.b<=to && days.count>1,part+JSON.stringify(days));
        assert.equal(days.n,1320);
      } else {
        assert.equal(saved.first_played_at,null);
        assert.equal(saved.last_played_at,null);
        assert.equal(days.count,0);
        assert.equal(m.year,null);
        if (part==='gift') assert.equal(m.gift_year,year || null);
      }
      assert.deepEqual(invariantViolations(s.db),[]);
      await s.ok('/changes/'+receipt.change.id+'/undo',send({}));
      assert.equal(before(),0);
    }
  });
  test(runtime+' • a gift and a later play year survive edits independently',async t=>{
    const s=await setup(t);
    const [later]=rows(pick(sun,'gift','2001',{playYear:'2003'}));
    assert.equal(later.year,2003);
    assert.equal(later.gift_year,2001);
    assert.equal(later.status_year,null);
    for (const bad of [2000,2003,'2001',2050]) assert.equal((await s.api(bulk,save({...later,gift_year:bad}))).status,400);
    const {items:[{game_id,playthrough_id}]}=await s.ok(bulk,save(later));
    const entry=async()=> (await s.ok('/games/'+game_id)).entries[0];
    const change=async year=>{
      const e=await entry();
      await s.ok('/entries/'+playthrough_id+'/history',{method:'PATCH',body:{
        memory_year:year,expected_year:e.year_options.year,expected_copy:e.copy_version,expected_game:game_id,
        expected_entry:e.ext_id,expected_minutes:e.playtime_min,expected_platform:e.year_options.platform}});
      return entry();
    };
    assert.equal(day((await entry()).first_played_at),'2003-01-01');
    const cleared=await change(null);
    assert.equal(cleared.meta.memory.gift_year,2001);
    assert.equal(cleared.meta.memory.year,null);
    assert.equal(cleared.first_played_at,null);
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM play_days').get().n,0);
    const same=await change(2001);
    assert.equal(day(same.first_played_at),'2001-12-25');
    assert.equal(day(same.last_played_at),'2001-12-31');
    const restored=await change(2004);
    assert.equal(restored.meta.memory.gift_year,2001);
    assert.equal(restored.meta.memory.year,2004);
    assert.equal(restored.playtime_min,1320);
    assert.equal((await s.ok('/games/'+game_id)).dates.beaten.on,null);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
  test(runtime+' • mixed invalid dates refuse the entire batch before any game changes',async t=>{
    const s=await setup(t);
    const [a,b]=rows(pick(sun,'gift',2001),pick(melee,'gift-2',2001));
    for (const bad of [{part:'nov'},{part:'early'},{part:'constructor'},{part:['gift']},{part:'christmas',minutes:10100},
      {part:'launch-1',year:2004},{part:'gift',status_year:2001},{until:2004},{status_year:2003},{part:'aug',year:2000}]) {
      for (const url of [bulk+'?dry_run=true',bulk]) {
        const r=await s.api(url,save(a,{...b,...bad}));
        assert.equal(r.status,400,JSON.stringify(bad));
        assert.equal(s.db.prepare('SELECT count(*) n FROM games').get().n,0);
      }
    }
  });
  test(runtime+' • one release cannot donate its story length to a later namesake',async t=>{
    const s=await setup(t);
    s.app.igdb.configured=()=>true;
    const record=(id,y)=>({id,name:sun.title,release_dates:[{y,platform:24}]});
    s.app.igdb.browseReleases=async()=>[record(91,2014),{...record(92,2001),ttb:{hastily:37800,normally:54000,completely:72000}}];
    const x=await s.ok('/librarian/discover?platform=gba&q=Golden');
    const newer=x.items.find(g=>g.igdb_id===91);
    assert.equal(newer.hours,null);
    assert.equal(newer.release_on,null);
    assert.notEqual(newer.cue,sun.cue);
    assert.deepEqual(memoryGuides(x.items.find(g=>g.igdb_id===92)),{main:630,extra:900,complete:1200});
  });
  for (const format of ['json','csv']) test(runtime+' • holiday and month memories survive '+format+' export and reimport without guessing the ending',async t=>{
    const s=await setup(t);
    const picks=[pick(sun,'gift',2001),pick(lost,'gift-3',2003,{kept:true,hours:'35.5'}),pick(melee,'aug','',{hours:''}),
      pick(games.find(g=>g.title==='Wave Race 64'),'dec-feb',1999),pick(games.find(g=>g.title==='Super Mario 64'),'gift',1996,{playYear:1999})];
    const query=()=>s.db.prepare('SELECT title,first_played_at a,last_played_at b,playtime_min n,meta FROM entries ORDER BY title').all().map(({meta,...r})=>{
      const m=JSON.parse(meta).memory;
      return {...r,part:m?.part,year:m?.year,gift:m?.gift_year};
    });
    const result=await s.ok(bulk,save(...rows(...picks)));
    const expected=query();
    const file=[...exportChunks(s.db,format)].join('');
    await s.ok('/changes/'+result.change.id+'/undo',send({}));
    const restore=()=>s.ok('/import',send(format==='csv' ? {csv:file} : JSON.parse(file)));
    await restore();await restore();
    assert.deepEqual(query(),expected);
    assert.equal(s.db.prepare('SELECT count(*) n FROM games WHERE beaten_on IS NOT NULL').get().n,0);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
}
