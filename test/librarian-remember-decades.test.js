import test from 'node:test';
import assert from 'node:assert/strict';
import {classics} from '../src/services/release-catalog.js';
import {systems} from '../src/services/classics.js';
import {consoleResults,memoryKey,memorySearch,memoryShelf,memorySpelling,memoryGroups,memoryPage,memoryRows,memorySlot} from '../public/memories.js';
import {startApp,invariantViolations} from './suite/helpers/ui-e2e-harness.js';

const items=classics();
const names=new Set(items.map(g=>memoryKey(g.title)));
const find=query=>{
  const match=memorySearch(query,systems,names);
  return memoryShelf({items,owned:[],match,platform:match.platform || 'all',query}).choices;
};
for (const [term,key] of [
  ['Sony PS2','ps2'],['Nintendo GBA SP','gba'],['The Original Xbox','xbox_og'],['Original Game Boy','gb'],
  ['my PlayStation 2','ps2'],['Original PlayStation','ps1'],['Nintendo Wii','wii'],['Microsoft Xbox 360','x360'],
  ['NES','nes'],['Super NES','snes'],['N 64','n64'],['PS one','ps1'],['PS 2','ps2'],['PS2 slim','ps2'],
  ['PlayStation 3 Slim','ps3'],['Xbox 360 S','x360'],['GBA SP','gba'],['New Nintendo 3DS XL','3ds'],
  ['Nintendo DSi XL','nds'],['Game Boy Colour','gbc'],['Nintendo Switch OLED','switch'],['Series S','xsx'],
  ['Mega Drive','genesis'],['Sega CD','segacd'],['Nintendo 3DS XL','3ds'],['PS Vita','vita'],['Game Boy Pocket','gb'],
]) test('Hardware name • '+term,()=>{
  assert.deepEqual(consoleResults(systems,term).matches.map(s=>s.key),[key]);
});
test('Multiple system names keep order, flag ambiguity, and never add another generation by accident',()=>{
  const r=consoleResults(systems,'N64, NES, PS 2, Xbox, N64; GBA SP; I forgot, Nintendo DSi XL');
  assert.deepEqual(r.exact,['n64','nes','ps2','gba','nds']);
  assert.deepEqual(r.unresolved,['Xbox','I forgot']);
  assert.deepEqual(consoleResults(systems,'Game Boy').matches.map(s=>s.key),['gb','gbc','gba']);
  assert.deepEqual(consoleResults(systems,'').matches,systems);
  const mixed=consoleResults(systems,'Sony PS2\nNintendo GBA SP\nSony PlayStation\nMicrosoft Xbox\nSony NES\nMy Game Boy');
  assert.deepEqual(mixed.exact,['ps2','gba']);
  assert.deepEqual(mixed.unresolved,['Sony PlayStation','Microsoft Xbox','Sony NES','My Game Boy']);
});
test('Typing every full game name opens its own release even when it contains a console name',()=>{
  for (const g of items) assert.ok(find(g.title).some(hit=>memorySlot(hit)===memorySlot(g)),g.title);
});
for (const [query,title] of [
  ['halo one','Halo: Combat Evolved'],['Halo 1','Halo: Combat Evolved'],['zelda 1','The Legend of Zelda'],
  ['Sonic One','Sonic the Hedgehog'],['FF1','Final Fantasy'],['MGS 1','Metal Gear Solid'],['Metroid I','Metroid'],
  ['star wars arcade','Star Wars Arcade'],['Atari collection 1','Atari Collection 1'],
  ['mario kart sixty four','Mario Kart 64'],['super mario brothers three','Super Mario Bros. 3'],
  ['sonic two','Sonic the Hedgehog 2'],['Zelda windwaker','The Legend of Zelda: The Wind Waker'],
  ['Golden Sun GBA SP','Golden Sun'],['GBA SP the lost age','Golden Sun: The Lost Age'],
]) test('A remembered title • '+query,()=>assert.ok(find(query).some(g=>g.title===title)));
test('Paired games give the player separate editions to choose from',()=>{
  for (const [q,expected] of [
    ['Pokémon Red and Blue',['Pokémon Blue Version','Pokémon Red Version']],
    ['Pokemon silver & gold',['Pokémon Gold Version','Pokémon Silver Version']],
    ['Pokemon Ruby/Sapphire',['Pokémon Ruby Version','Pokémon Sapphire Version']],
    ['Pokemon X or Y',['Pokémon X','Pokémon Y']],
  ]) assert.deepEqual(find(q).map(g=>g.title).sort(),expected,q);
  assert.equal(find('Pokémon Red and Blue GBA').length,0);
  assert.equal(find('Halo 1 PS2').length,0);
  assert.ok(find('Halo 1').every(g=>g.title==='Halo: Combat Evolved'));
  for (const q of ['Halo 11','Metroid 9','Pikmin 11','Crash Bandicoot 10','Golden Sun 23']) assert.equal(find(q).length,0,q);
});
test('A typo is a prompt only, never a new title, edition or sequel match',()=>{
  for (const [query,title] of [['Golen Sun','Golden Sun'],['Mario Cart 64','Mario Kart 64'],
    ['Golden Sun Lost Ages','Golden Sun: The Lost Age'],['metroid fussion','Metroid Fusion'],['Godeln Sun','Golden Sun']]) {
    assert.equal(find(query).length,0);
    assert.ok(memorySpelling(query,items).includes(title),query);
  }
  for (const query of ['Golden Sun 4','Mario Cart 65','Halo 20','X','']) assert.deepEqual(memorySpelling(query,items),[]);
  assert.deepEqual(memorySpelling('Golen Sun',[{title:'Golden Sun',hidden:true}]),[]);
});
for (const sys of systems) test('Return to '+sys.label+' with different saved groups',()=>{
  const available=items.filter(g=>g.platform===sys.key);
  const pages=memoryGroups(sys.key,available,[]);
  // Empty, every combination of fully saved groups, partly saved and full.
  for(let mask=0;mask<(1<<pages.length);mask++) {
    const saved=new Set(pages.flatMap((page,i)=>mask & (1<<i) ? page.games : []));
    const missing=available.filter(g=>!saved.has(g));
    const groups=memoryGroups(sys.key,missing,[...saved]);
    const expected=groups.flatMap((group,i)=>group.games.length?[i]:[]);
    const seen=[];
    let at=memoryPage(groups,0);
    assert.equal(at,expected[0] ?? 0);
    for(let step=0;step<=groups.length && at>=0;step++){
      seen.push(...groups[at].games);
      const next=memoryPage(groups,at,1);
      if(next>=0) assert.equal(memoryPage(groups,next,-1),at);
      at=next;
    }
    assert.equal(at,-1);
    assert.equal(seen.length,missing.length);
    assert.deepEqual(new Set(seen),new Set(missing));
    for(const index of [0,1,999,-1,NaN]){
      const found=memoryPage(groups,index);
      assert.ok(expected.length?expected.includes(found):found===0);
    }
  }
  const partial=memoryGroups(sys.key,available.slice(1),available.slice(0,1));
  assert.equal(partial.flatMap(p=>p.games).length,available.length-1);
});
for(const runtime of ['server','ios']) test('Thirty memories from 15 systems • '+runtime,async t=>{
  const s=await startApp({runtime});
  t.after(()=>s.close());
  const catalog=await s.ok('/librarian/classics');
  const ids=['nes','snes','n64','ps1','ps2','gamecube','gba','nds','x360','ps3','wii','ps4','switch','xsx','ps5'];
  const selections=ids.flatMap(id=>memoryGroups(id,catalog.items,[])[0].games.slice(0,2));
  const picks=selections.map((game,i)=>({game,status:i%2 ? null : 'beaten',year:'',hours:''}));
  Object.assign(picks[12],{part:'gift',year:'2001',hours:'22'});
  picks[29].hours='52';
  const send={method:'POST',body:{remember:true,rows:memoryRows(picks)}};
  await s.ok('/playthroughs/bulk?dry_run=true',send);
  const count=()=>s.db.prepare('SELECT count(*) n FROM games').get().n;
  assert.equal(count(),0);
  const result=await s.ok('/playthroughs/bulk',send);
  assert.equal(count(),30);
  assert.equal(s.db.prepare('SELECT sum(playtime_min) n FROM entries').get().n,74*60);
  assert.equal(s.db.prepare('SELECT count(*) n FROM play_days').get().n,0);
  assert.equal(s.db.prepare("SELECT count(*) n FROM games WHERE status='beaten' AND beaten_on IS NULL").get().n,15);
  const after=await s.ok('/librarian/classics');
  assert.deepEqual(new Set(after.owned.map(memorySlot)),new Set(selections.map(memorySlot)));
  assert.deepEqual(invariantViolations(s.db),[]);
  await s.ok('/changes/'+result.change.id+'/undo',{method:'POST',body:{}});
  assert.equal(count(),0);
  assert.deepEqual(invariantViolations(s.db),[]);
});

test('A connected title takes priority over a clue on another console, including after a draft reload',()=>{
  const match=memorySearch('Lake',systems,names);
  const clue={platform:'ps1',title:'A short walk',cue:'Row across the lake',year:1999};
  const direct={platform:'gba',title:'Lake 1',year:2002,igdb_id:123};
  const shelf=(game,year='')=>memoryShelf({items:[clue],owned:[],match,query:'Lake',platform:'gba',year,remote:[game]});
  assert.deepEqual(shelf(direct).choices,[]);
  assert.equal(shelf(direct).elsewhere,false);
  assert.deepEqual(shelf({...direct,title:'Unrelated result'}).choices,[clue]);
  assert.deepEqual(shelf({...direct,platform:'n64'}).choices,[clue]);
  assert.equal(shelf(direct,'1999').choices.length,0);
});
