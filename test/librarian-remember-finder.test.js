import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryFinish, memoryRows, memorySearch, memoryShelf, memoryYearHints, memoryWindow, retroClues } from '../public/memories.js';
import { systems } from '../src/services/classics.js';
import { classics } from '../src/services/release-catalog.js';
import { invariantViolations, startApp } from './suite/helpers/ui-e2e-harness.js';

const items = classics();
const search = (query,opts={})=>memoryShelf({items,owned:[],match:memorySearch(query,systems),platform:'n64',query,...opts});
const first='Golden Sun', next='Golden Sun: The Lost Age', third='Golden Sun: Dark Dawn';
const original=items.find(g=>g.title===first);
const sequel=items.find(g=>g.title===next);
const pick=(game,status,hours)=>({game,status,year:String(game.year),hours});

for (const [phrase,expected] of [
  ['golden sun',[first,next,third]],['Golden Sun 1',[first]],['golden sun 2',[next]],
  ['Golden Sun II',[next]],['golden sun and the lost age',[next]],['lost age',[next]],
  ['golden sun: the lost age',[next]],['Golden Sun on GBA',[first,next]],
  ['Game Boy Advance golden sun',[first,next]],['golden sun ds',[third]],
  ['dark dawn',[third]],['Djinn',[first]],['paintings',[ 'Super Mario 64' ]],
]) test('Remember • from another system • '+phrase,()=>{
  assert.deepEqual(search(phrase).choices.map(g=>g.title),expected);
});

test('Remember • scoped release searches, late play and all-system browsing',()=>{
  const titles=opts=>search('Golden Sun',{platform:'all',...opts}).choices.map(g=>g.title);
  assert.deepEqual(titles({year:'2003'}),[next]);
  assert.deepEqual(titles({year:'2003',by:true}),[first,next]);
  assert.deepEqual(titles({year:'2002',by:true}),[first]);
  assert.deepEqual(titles({year:'2000',by:true}),[]);
  assert.deepEqual(titles({platform:'gba',year:'2020',by:true}),[first,next]);
  assert.deepEqual(titles({platform:'n64',year:'2001'}),[]);
  const all=search('',{platform:'all'}).choices;
  assert.equal(all.length,items.length);
  assert.equal(new Set(all).size,items.length);
  assert.equal(new Set(all.slice(0,24).map(g=>g.platform)).size,24);
  const past=search('',{platform:'all',year:1997,by:true}).choices;
  assert.ok(past.length && past.every((g,i)=>g.year<=1997 && (!i || past[i-1].year>=g.year)));
  assert.deepEqual(search(first,{platform:'gba',focused:true}).choices,[original]);
  assert.deepEqual(search(first,{focused:true}).choices,[]);
});

test('Remember • clues suggest cards only, never a library identity or achievement',()=>{
  assert.ok(search('split screen').choices.some(g=>g.title==='GoldenEye 007'));
  assert.ok(search('split screen').fromClues);
  assert.equal(search('djinn',{items:[],owned:[original]}).found.length,0);
  for (const [needle,title] of [['Adventure II','Adventure III'],['Fantasy VII','Fantasy VIII'],['Quest XI','Quest XII']]) {
    assert.equal(memorySearch(needle).test({title}),false);
  }
  assert.equal(search('golden sun 4').choices.length,0);
  const record=Title=>({Title,ConsoleName:'GBA',HighestAwardKind:'beaten'});
  const clues=name=>retroClues([record(name)],[original,sequel],{gba:'Game Boy Advance'});
  assert.equal(clues('Golden Sun | Golden Sun 2').size,0);
  assert.equal(clues('Golden Sun 2 | Golden Sun').size,0);
  assert.equal(clues('Golden Sun | Golden Sun 1').size,1);
  assert.equal(clues('Golden Sun II').get('gba:'+next),'Beaten on RetroAchievements');
  assert.equal(clues('Djinn').size,0);
});

test('Remember • the play estimate is separate from the finish date',()=>{
  const p=pick(original,'beaten','36');
  assert.deepEqual(memoryFinish(p),{choose:true,years:[2001,2002],value:null});
  for (const [finish,value] of [['2001',2001],['2002',2002],['',null]]) {
    assert.equal(memoryRows([{...p,finish}])[0].status_year,value);
  }
  assert.equal(memoryWindow(original,2001,2160,new Date(),null,null,2001).end.getFullYear(),2001);
  assert.equal(memoryFinish({...p,until:'2004'}).value,2004);
  assert.equal(memoryFinish({...p,kept:true,until:'2004'}).value,null);
  assert.equal(memoryFinish({...p,year:''}),null);
});

const post=body=>({method:'POST',body});
for (const runtime of ['server','ios']) {
  for (const kept of [true,false]) test(runtime+' • distinct handheld releases, review, save, find and undo • kept '+kept,async t=>{
    const s=await startApp({runtime});
    t.after(()=>s.close());
    const rows=memoryRows([{...pick(original,'beaten','36'),kept,finish:kept?'2001':undefined},pick(sequel,'completed','50')]);
    const save=post({remember:true,rows});
    const list=async()=>search(first,await s.ok('/librarian/classics'));
    const preview=await s.ok('/playthroughs/bulk?dry_run=true',save);
    assert.equal(preview.effect.total.after-preview.effect.total.before,86*60);
    assert.equal((await list()).found.length,0);
    const result=await s.ok('/playthroughs/bulk',save);
    assert.equal(new Set(result.items.map(r=>r.game_id)).size,2);
    const data=s.db.prepare('SELECT g.status,g.beaten_on,g.completed_on,e.playtime_min,e.first_played_at,e.last_played_at FROM games g JOIN entries e ON e.game_id=g.id WHERE g.id=?');
    for (const [i,game] of [original,sequel].entries()) {
      const gid=result.items[i].game_id;
      const item=data.get(gid);
      assert.equal(item.status,rows[i].status);
      assert.equal(item.playtime_min,rows[i].minutes);
      assert.equal(new Date(item.first_played_at).toLocaleDateString('sv-SE'),game.release_on);
      if (!i) {
        assert.equal(item.beaten_on,kept?'2001':null);
        assert.equal(new Date(item.last_played_at).getFullYear(),2002);
      } else assert.equal(item.completed_on,'2003');
    }
    const after=await list();
    assert.deepEqual(after.choices.map(g=>g.title),[third]);
    assert.deepEqual(after.found.map(g=>g.title).sort(),[first,next]);
    assert.equal((await s.api('/playthroughs/bulk',save)).status,409);
    assert.deepEqual(invariantViolations(s.db),[]);
    await s.ok('/changes/'+result.change.id+'/undo',post({}));
    assert.equal((await list()).found.length,0);
    assert.deepEqual(invariantViolations(s.db),[]);
  });
}

test('Remember • year picker distinguishes other releases from personal play',()=>{
  const hints = memoryYearHints(original,items,[]);
  assert.equal(hints.get(2002),'Metroid Fusion came out');
  assert.equal(hints.get(2003),next+' came out');
  const saved=[{...sequel,played_year:2004},{title:'Hidden',platform:'gba',year:2002,played_year:2004,hidden:true},
    {title:'Other system',platform:'nds',year:2004,played_year:2004}];
  assert.equal(memoryYearHints(original,items,saved).get(2004),'You played '+next);
  assert.ok(!memoryYearHints(original,items,[{...sequel,played_year:1998}]).has(1998));
  assert.ok(!memoryYearHints(sequel,items,[{...original,played_year:2003}]).has(2003));
});
