import {startApp,invariantViolations} from './suite/helpers/ui-e2e-harness.js';
import {memoryExtras,memoryGroups,memoryRows,memorySlot,memorySystems,consoleMatches,memoryArtwork,memoryConnections} from '../public/memories.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import {classics} from '../src/services/release-catalog.js';
import {memorySeries,systems} from '../src/services/classics.js';

for(const runtime of ['server','ios']) test('My systems • every release survives a full trip with no dates or hours • '+runtime,async()=>{
 const s=await startApp({runtime});
 try {
 const c=await s.ok('/librarian/classics'),groups=c.systems.flatMap(sys=>memoryGroups(sys.key,c.items,c.owned));
 const picks=new Map(groups.flatMap(gr=>gr.games).map((game,i)=>[memorySlot(game),{game,status:i%2?'beaten':null,year:'',hours:'',kept:i%5===1}]));
 assert.equal(picks.size,c.items.length);
 const post=(rows)=>({method:'POST',body:{remember:true,rows}});
 const rows=memoryRows(picks);
 const before=await s.ok('/playthroughs/bulk?dry_run=true',post(rows));
 assert.equal(before.effect.total.before,before.effect.total.after);assert.equal(s.db.prepare('select count(*) n from games').get().n,0);
 const saved=await s.ok('/playthroughs/bulk',post(rows));
 assert.equal(saved.items.length,rows.length);
 // (a game picked on two consoles is one page)
 const names=new Set(c.items.map(g=>g.title+(['Ninja Gaiden','God of War','Demon’s Souls','Aladdin','Haunted House'].includes(g.title) ? g.platform : '')));
 assert.equal(saved.game_ids.length,names.size);
 const after=await s.ok('/librarian/classics');
 assert.equal(new Set(after.owned.map(memorySlot)).size,rows.length);
 assert.deepEqual(new Set(after.owned.map(memorySlot)),new Set(picks.keys()));
 const won=new Set(saved.items.filter((x,i)=>rows[i].status==='beaten').map(x=>x.game_id));
 assert.equal(s.db.prepare('select count(*) n from games where status=?').get('beaten').n,won.size);
 assert.equal(s.db.prepare('select sum(playtime_min) n from entries').get().n,0);
 assert.equal(s.db.prepare('select count(*) n from play_days').get().n,0);
 assert.equal(s.db.prepare('select count(*) n from games where beaten_on is not null').get().n,0);
 assert.deepEqual(invariantViolations(s.db),[]);
 assert.equal((await s.api('/playthroughs/bulk',post(rows))).status,409);
 await s.ok('/changes/'+saved.change.id+'/undo',{method:'POST',body:{}});
 assert.equal((await s.ok('/librarian/classics')).items.length,rows.length);
 assert.equal(s.db.prepare('select count(*) n from games').get().n,0);
 assert.equal(after.items.length,0);assert.equal(after.owned.length,rows.length);
 } finally {await s.close()}
});

const items=classics().map(memorySeries);
const game=title=>items.find(g=>g.title===title);
const first=game('Golden Sun'), sequel=game('Golden Sun: The Lost Age'),third=game('Golden Sun: Dark Dawn');
const gba=memoryGroups('gba',items,[]);

for (const [term,id] of [['Super Nintendo','snes'],['N64','n64'],['Nintendo GameCube','gamecube'],['game boy','gb'],['GameBoy Advance SP','gba'],['GBA SP','gba'],['PSX','ps1'],['PS2','ps2'],['360','x360'],['mega drive','genesis'],['DS Lite','nds'],['Commodore 64','c64']]) {
  test('My systems • find '+term,()=>{
    assert.ok(consoleMatches(systems.find(s=>s.key===id),term));
  });
}

test('My systems • every system is discoverable by its own label, key and alternate names',()=>{
  for(const system of systems) for(const term of [system.key,system.label,...system.aliases])
    assert.ok(consoleMatches(system,term),system.key+' '+term);
});

test('My systems • a bookmark cannot bring back games, picks or a removed system',()=>{
  assert.deepEqual(memorySystems(systems,{ids:['ps2','n64','n64','wrong','__proto__',null],
    active:'ps1',positions:{n64:'4',ps2:1,gba:3},picks:[first],year:1999}),
  {ids:['ps2','n64'],active:'ps2',positions:{n64:0,ps2:1}});
  for (const positions of [{n64:-1},{n64:1.5},{n64:Infinity},{n64:99999},null])
    assert.equal(memorySystems(systems,{ids:['n64'],positions}).positions.n64,0);
  for (const v of [null,undefined,[],{},true,{ids:'gba'}]) assert.deepEqual(memorySystems(systems,v).ids,[]);
});

test('My systems • no shifting the next six under a player who saved one game',()=>{
  for(const {key} of systems) {
    const sets=memoryGroups(key,items,[]);
    const releases=items.filter(g=>g.platform===key);
    assert.ok(sets.length && sets.every(p=>p.games.length>0 && p.games.length<=6));
    assert.deepEqual(new Set(sets.flatMap(p=>p.games)),new Set(releases));
    const sorted=sets.flatMap(p=>p.games.map(g=>g.year).sort((a,b)=>a-b));
    assert.deepEqual(sorted,[...sorted].sort((a,b)=>a-b));
    const already=sets[0].games[0];
    const after=memoryGroups(key,items.filter(x=>x!==already),[{...already,id:1}]);
    assert.deepEqual(after.slice(1),sets.slice(1));
    assert.deepEqual(after[0].games,sets[0].games.slice(1));
  }
  assert.equal(memoryGroups('n64',items,[])[0].games[0].title,'Super Mario 64');
  assert.deepEqual(gba[0].games.slice(0,2),[first,sequel]);
  assert.equal(memoryGroups('gba',[{...first,possible:[{id:1}]},{...sequel,hidden:true}],[]).length,0);
  assert.deepEqual(memoryGroups('gba',[first],[first])[0].games,[]);
});

test('My systems • late artwork cannot change an answer or cross a release',()=>{
  const art={...first,cover_url:'fixture',hours:'50',igdb_id:9};
  assert.deepEqual(memoryArtwork(first,[art]),{...first,cover_url:'fixture'});
  for(const conflict of [{platform:'nds'},{title:sequel.title},{year:2020},{release_on:'2001-12-10'},{possible:[{id:3}]}])
    assert.equal(memoryArtwork(first,[{...art,...conflict}]),first);
  assert.equal(memoryArtwork(first,[art,{...art,igdb_id:10}]),first);
});

test('My systems • suggest a related game only on another chosen page and with a confirmed series',()=>{
  const linked=(overrides={})=>memoryConnections({ids:['gba','nds'],items,owned:[],selected:[first],
    visible:gba[0].games,later:new Set(),skipped:new Set(),...overrides});
  assert.ok(gba[0].games.includes(first) && gba[0].games.includes(sequel));
  assert.deepEqual(linked().games,[third]);
  assert.deepEqual(linked({selected:[],owned:[first]}).games,[third]);
  assert.equal(linked({ids:['gba']}),null);
  assert.equal(linked({later:new Set([memorySlot(third)])}),null);
  assert.equal(linked({skipped:new Set([memorySlot(third)])}),null);
  assert.equal(linked({owned:[third]}),null);
  assert.equal(linked({selected:[],owned:[{...first,hidden:true}]}),null);
  assert.equal(linked({items:[first,{...third,possible:[{id:4}]}]}),null);
  assert.equal(linked({items:[first,{...third,hidden:true}]}),null);
  assert.equal(linked({selected:[{...first,title:'Golden Sunflower'}]}),null);
  assert.equal(memorySeries({title:'Golden Sunflower'}).series,undefined);
  assert.deepEqual(linked({ids:['gba','n64','gamecube'],selected:[game('Mario Kart: Super Circuit')]}).games.map(g=>g.title).sort(),
    ['Mario Kart 64','Mario Kart: Double Dash!!']);
});

test('My systems • discovery never puts newly fetched games on the page just left',()=>{
  const extras=Array.from({length:15},(_,i)=>({title:'Lake '+i,platform:'gba',year:2002,igdb_id:100+i,aliases:[]}));
  const holes=[{...first,igdb_id:240},{...sequel,title:'Golden Sun II',igdb_id:52},
    {...third,igdb_id:4},{...first,title:'Blocked',possible:[{id:1}],igdb_id:5},
    {...first,title:'Hidden',hidden:true,igdb_id:6}];
  const a=[...holes,...extras.slice(0,7)];
  const b=[...extras.slice(5)];
  const groups=memoryExtras('gba',items,[a,[],b]);
  assert.deepEqual(groups.map(g=>g.games.length),[6,1,6,2]);
  assert.deepEqual(groups.slice(0,2),memoryExtras('gba',items,[a]));
  assert.deepEqual(groups.flatMap(g=>g.games),extras);
});

test('My systems • a precise day and story time are kept with the actual remote record',()=>{
  const local=game('Metroid Fusion');
  const detail={...local,igdb_id:123,release_on:'2002-11-18',hours:'5'};
  const offered=memoryArtwork(local,[detail]);
  assert.equal(offered.igdb_id,123);
  assert.equal(offered.release_on,detail.release_on);
  assert.equal(offered.hours,'5');
  const [row]=memoryRows(new Map([[1,{game:offered,status:'beaten',year:'',hours:''}]]));
  assert.equal(row.igdb_id,123);
  assert.equal(row.year,null);
  assert.equal(row.minutes,null);
  assert.equal(memoryArtwork(local,[{...detail,platform:'nds'}]),local);
  assert.equal(memoryArtwork(local,[{...detail,year:2010}]),local);
});

test('My systems • saving earlier catalog choices never moves the first game on the next page',()=>{
  const games=Array.from({length:13},(_,i)=>({title:'Lake '+i,platform:'gba',year:2002,igdb_id:i+1}));
  for(let mask=0;mask<64;mask++) {
    const batch=games.map((g,i)=>({...g,unavailable:i<6 && !!(mask & (1<<i))}));
    const sets=memoryExtras('gba',[],[batch]);
    assert.deepEqual(sets[0].games,batch.slice(0,6).filter(g=>!g.unavailable));
    assert.deepEqual(sets[1].games,batch.slice(6,12));
    assert.deepEqual(sets[2].games,batch.slice(12));
  }
});
