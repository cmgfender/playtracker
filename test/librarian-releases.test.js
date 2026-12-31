import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as engine from '../src/embedded.js';
import { openDb } from '../src/db.js';

function library(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vestigo-memories-'));
  const dbFile = join(dir, 'memory.db');
  engine.start({dbFile, scheduler: false, platforms: []});
  const db = openDb(dbFile);
  t.after(() => { db.close(); engine.stop(); rmSync(dir, {recursive: true, force: true}); });
  return db;
}

async function call(path, body, status = 200, method = body ? 'POST' : 'GET') {
  const response = await engine.handle({
    method, url: '/api/v1' + path,
    headers: { host: 'local', 'content-type': 'application/json' },
    body: body ? Buffer.from(JSON.stringify(body)).toString('base64') : null
  });
  const result = JSON.parse(Buffer.from(response.body).toString() || 'null');
  assert.equal(response.status, status, JSON.stringify(result).slice(0, 210));
  return result;
}

const list = async () => (await call('/librarian/classics')).items;
const path = '/playthroughs/bulk';
const bond = 'GoldenEye 007', smash = 'Super Smash Bros. Melee';
const add = (title,played_on,extra) => call('/games',{title,played_on,...extra});
const snapshot = db => ['games','entries','sessions','play_days'].map(t=>db.prepare('SELECT * FROM '+t).all());

test('Changing consoles when adding by hand never moves a session or overwrites a result',async t=>{
  const db=library(t);
  const x=await add(bond,'Xbox',{status:'beaten'});
  await call('/sessions',{game_id:x.id,minutes:66});
  const before=snapshot(db);
  const n=await add(bond,'N64',{status:'playing'});
  assert.equal(n.id,x.id);
  assert.equal((await call('/games/'+x.id)).minutes,66);
  assert.equal((await call('/games/'+x.id)).status,'beaten');
  assert.equal((await add(bond,'Nintendo 64')).id,n.id);
  assert.equal((await add(bond,'Xbox')).id,x.id);
  assert.equal(db.prepare('SELECT count(*) n FROM games').get().n,1);
  assert.equal(JSON.parse(db.prepare('SELECT meta FROM entries WHERE game_id=? ORDER BY id').get(x.id).meta).played_on,'Xbox');
  assert.deepEqual(snapshot(db).slice(2),before.slice(2));
});

test('A hand-entered list handles same-name releases and replays independently, including Undo',async t=>{
  const db=library(t);
  const title='God of War';
  const a=await add(title,'PS2');
  const before=snapshot(db);
  const rows=[{title,platform:'PS4',year:2019,minutes:100},{title,platform:'PS2',year:2006,minutes:45},{title,platform:'PlayStation 4',year:2020,minutes:25}];
  const preview=await call(path+'?dry_run=true',{rows});
  assert.deepEqual(snapshot(db),before);
  const r=await call(path,{rows});
  assert.equal(r.game_ids.length,2);
  assert.equal(r.items[1].game_id,a.id);
  assert.equal(r.items[0].game_id,r.items[2].game_id);
  assert.equal((await call('/games/'+a.id)).minutes,45);
  assert.equal((await call('/games/'+r.items[0].game_id)).minutes,125);
  assert.equal(preview.effect.total.after,170);
  await call('/changes/'+r.change.id+'/undo',{});
  assert.deepEqual(snapshot(db),before);
});

test('No manual history, logged session, edit or duration change can move known play before launch',async t=>{
  const db=library(t);
  const bad={title:smash,played_on:'GameCube',history:{first_played_at:'2001-01-01',last_played_at:'2001-12-31',minutes:600,coarse:true}};
  for (const suffix of ['?dry_run=true','']) await call('/games'+suffix,bad,400);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM games').get().n,0);
  const r=await call(path,{remember:true,rows:[{title:bond,platform:'n64',year:1997,minutes:60}]});
  const game_id=r.game_ids[0];
  const early={game_id,date:'1997-08-24',minutes:20};
  await call('/sessions',early,400);
  const start=new Date(1997,7,25,0,0).getTime();
  const a=await call('/sessions',{game_id,started_at:start,minutes:30});
  const before=snapshot(db);
  for (const suffix of ['?dry_run=true','']) {
    await call('/sessions'+suffix,early,400);
    await call('/sessions/'+a.id+suffix,{started_at:start-60000,ended_at:start+29*60000},400,'PATCH');
    await call('/sessions/'+a.id+suffix,{minutes:31},400,'PATCH');
  }
  assert.deepEqual(snapshot(db),before);
  await call('/sessions/'+a.id,{note:'On launch day'},200,'PATCH');
  assert.equal(db.prepare('SELECT MIN(day) d FROM play_days').get().d,'1997-08-25');
});

test('An unidentified game is never reported as owning both generations',async t=>{
  library(t);
  const game=await add('Demon’s Souls');
  const c=await call('/librarian/classics');
  assert.equal(c.owned.filter(g=>g.id===game.id).length,0);
  const choices=c.items.filter(g=>g.title===game.title);
  assert.deepEqual(choices.map(g=>g.platform).sort(),['ps3','ps5']);
  assert.ok(choices.every(g=>g.possible?.[0].id===game.id));
  const row={title:game.title,platform:'ps3',minutes:60};
  await call(path,{remember:true,rows:[row]},409);
  const r=await call(path,{remember:true,rows:[{...row,confirm_separate:[game.id]}]});
  assert.notEqual(r.game_ids[0],game.id);
  assert.equal((await call('/games/'+game.id)).minutes,0);
});

import { missingClassics, systems } from '../src/services/classics.js';
import { dayOf } from '../src/services/statusdates.js';
const source = openDb(':memory:');
const shelf = missingClassics(source);
source.close();
const pairs = shelf.flatMap(a=>shelf.filter(b=>a.platform!==b.platform && a.title===b.title).map(b=>[a,b]));
// One page holds a game on every console. These share a name and are different games: a page each.
const apart = new Set(['Ninja Gaiden','God of War','Demon’s Souls','Aladdin','Haunted House']);
const oneGame = a => !apart.has(a.title);
const rowFor = (g,minutes) => ({title:g.title,platform:g.platform,year:g.year,minutes});

for (const [a,b] of pairs) for (const route of ['add','list','remember']) {
  test([route,a.title,a.platform,'then',b.platform].join(' '),async t=>{
    const db=library(t);
    const save=async (g,min)=>{
      if (route==='add') return (await add(g.title,g.platform,{history:{minutes:min}})).id;
      return (await call(path,{remember:route==='remember',rows:[rowFor(g,min)]})).game_ids[0];
    };
    const one=await save(a,31);
    const two=await save(b,71);
    const shared=oneGame(a);
    assert.equal(one===two,shared);
    const after=await call('/librarian/classics');
    for (const [g,id] of [[a,one],[b,two]]) {
      assert.equal(after.owned.find(x=>x.title===g.title && x.platform===g.platform)?.id,id);
      assert.equal(after.items.some(x=>x.title===g.title && x.platform===g.platform),false);
    }
    if (route!=='remember') assert.equal(await save(a,11),one);
    else await call(path,{remember:true,rows:[rowFor(a,11)]},409);
    const first=route==='remember'?31:42;
    assert.equal((await call('/games/'+one)).minutes,first+(shared?71:0));
    assert.equal((await call('/games/'+two)).minutes,71+(shared?first:0));
    assert.equal(db.prepare('SELECT count(*) n FROM games').get().n,shared?1:2);
  });
}

for (const system of systems) test(system.label+' • every offline game rejects early play and preserves unknown dates and hours',async t=>{
  const db=library(t);
  const games=shelf.filter(g=>g.platform===system.key);
  assert.ok(games.length);
  for (const g of games) {
    const row=rowFor(g,90);
    const early={...row,year:g.year-1};
    for (const remember of [false,true]) await call(path,{remember,rows:[early]},400);
    // Some time zones skipped an entire calendar day (e.g. 1994 in Kiribati).
    const yesterday=new Date((g.release_on || g.year+'-01-01')+'T12:00:00').getTime()-86400000;
    const first_played_at=dayOf(yesterday);
    await call('/games',{title:g.title,played_on:system.label,history:{minutes:90,first_played_at}},400);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM games').get().n,0);
    const added=await add(g.title,system.label);
    await call('/sessions',{game_id:added.id,date:first_played_at,minutes:15},400);
    await call('/games/'+added.id+'/dates',{started_on:first_played_at},400,'PATCH');
    await call('/changes/'+added.change.id+'/undo',{});
  }
  const rows=games.map(g=>({...rowFor(g,null),year:null,status:'beaten',kept_playing:true}));
  const r=await call(path,{remember:true,rows});
  assert.equal(r.game_ids.length,games.length);
  assert.equal(db.prepare('SELECT count(*) n FROM play_days').get().n,0);
  for (const e of db.prepare('SELECT * FROM entries').all()) {
    assert.equal(e.playtime_min,0);
    assert.equal(e.first_played_at,null);
    assert.equal(e.last_played_at,null);
    assert.equal(JSON.parse(e.meta).kept_playing,true);
  }
  await call('/changes/'+r.change.id+'/undo',{});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM games').get().n,0);
  const launched=await call(path,{remember:true,rows:games.map(g=>rowFor(g,90))});
  for (const [i,g] of games.entries()) {
    const days=db.prepare('SELECT min(day) d, sum(minutes) m FROM play_days WHERE game_id=?').get(launched.items[i].game_id);
    if (g.release_on) {
      assert.ok(days.d>=g.release_on && days.d<=g.year+'-12-31',JSON.stringify([g.title,days]));
      assert.equal(days.m,90);
    } else {
      // no launch day known: the whole launch year
      assert.ok(days.d>=g.year+'-01-01' && days.d<=g.year+'-12-31',JSON.stringify([g.title,days]));
      assert.equal(days.m,90);
    }
  }
});

import { memorySearch, memoryRows } from '../public/memories.js';
import { Igdb } from '../src/services/igdb.js';

test('Everything on the shelf can be found by title, by system and by common partial names',()=>{
  for(const game of shelf) {
    const label=systems.find(s=>s.key===game.platform).label;
    for (const name of [game.title,...game.aliases]) {
      assert.ok(memorySearch(name,systems).test(game),name);
      // ("Quest" and "Odyssey" begin and end titles: only their full names are taken for the console)
      const typed=['quest','odyssey','odyssey2','pico','lynx','jaguar'].includes(game.platform) ? label : game.platform;
      for(const query of [typed+' '+name,name+' '+label]) {
        const found=shelf.filter(memorySearch(query,systems).test);
        assert.ok(found.includes(game),query);
        assert.ok(found.every(g=>g.platform===game.platform),query);
      }
    }
  }
  for (const [q,title] of [['Smash Melee',smash],['Super Smash Brothers Melee',smash],['007 Goldeneye',bond],['Goldeneye N64',bond],
    ['n64 mario','Super Mario 64'],['Zelda Ocarina','The Legend of Zelda: Ocarina of Time'],['MGS2','Metal Gear Solid 2: Sons of Liberty'],
    ['FF7','Final Fantasy VII'],['GTA 3','Grand Theft Auto III'],['ssx ps2','SSX'],['ocarina time','The Legend of Zelda: Ocarina of Time']]) {
    assert.ok(shelf.filter(memorySearch(q,systems).test).some(g=>g.title===title),q);
  }
  assert.equal(memorySearch('Halo 2',systems).test({title:'Halo 20'}),false);
  assert.equal(memorySearch('Mario 64',systems).platform,'');
  assert.equal(memorySearch('PS2',systems).test({title:'Gran Turismo',platform:'ps1'}),false);
});

test('Same title, same system, different releases • IDs, dates, choices, charts and Undo stay independent',async t=>{
  const db=library(t);
  t.mock.method(Igdb.prototype,'configured',()=>true);
  const title='Return to the Island';
  const record=(id,y)=>({id,name:title,first_release_date:Date.UTC(y,1,12)/1000,
    release_dates:[{platform:6,y,date:Date.UTC(y,9,18)/1000,date_format:{format:'YYYYMMMMDD'}}]});
  const records=[record(401,1998),record(402,2018),record(402,2018)];
  t.mock.method(Igdb.prototype,'browseReleases',async()=>records);
  const url='/librarian/discover?platform=pc';
  const {items}=await call(url);
  assert.deepEqual(items.map(x=>x.igdb_id),[401,402]);
  const picks=new Map(items.map((game,i)=>[i,{game,year:String(game.year),hours:String(i+1),status:'beaten'}]));
  const rows=memoryRows(picks);
  await call(path,{remember:true,rows:[rows[0],rows[0]]},409);
  await call(path,{remember:true,rows:[rows[0],{...rows[1],year:1998}]},400);
  const r=await call(path,{remember:true,rows});
  assert.equal(r.game_ids.length,2);
  assert.equal((await call(url)).items.length,0);
  for (const [i,id] of r.game_ids.entries()) {
    const g=items[i];
    assert.equal(db.prepare('SELECT igdb_id n FROM game_meta WHERE game_id=?').get(id).n,g.igdb_id);
    const {d,m}=db.prepare('SELECT min(day) d,sum(minutes) m FROM play_days WHERE game_id=?').get(id);
    assert.ok(d>=g.release_on && d<=g.year+'-12-31');
    assert.equal(m,60*(i+1));
  }
  await call('/changes/'+r.change.id+'/undo',{});
  const first=await call(path,{remember:true,rows:[rows[0]]});
  const remaining=(await call(url)).items;
  assert.deepEqual(remaining.map(g=>g.igdb_id),[402]);
  await call('/changes/'+first.change.id+'/undo',{});
  assert.equal((await call(url)).items.length,2);
});

test('Changing the console cannot give an older play to a later release, including in a preview',async t=>{
  const db=library(t);
  const game=await call(path,{remember:true,rows:[{title:'God of War',platform:'ps2',year:2005,minutes:200}]});
  const e=game.items[0].playthrough_id;
  const before=snapshot(db);
  for (const suffix of ['?dry_run=true','']) await call('/entries/'+e+suffix,{played_on:'PS4'},400,'PATCH');
  assert.deepEqual(snapshot(db),before);
  const ps5=await add('Demon’s Souls','PS5');
  await call('/sessions',{game_id:ps5.id,minutes:60,date:'2010-10-01'},400);
  await call('/sessions',{game_id:ps5.id,minutes:60,date:'2021-10-01'});
  await call('/games/'+ps5.id+'/dates',{started_on:'2010'},400,'PATCH');
});

test('Changing an undated memory updates its release evidence and Undo puts it back',async t=>{
  const db=library(t);
  const r=await call(path,{remember:true,rows:[{title:'Tetris',platform:'nes',minutes:100}]});
  const id=r.items[0].playthrough_id;
  const persisted=()=>{
    const rows=snapshot(db);
    // Undo reruns inference. Only its run timestamp and the creation time
    // of its regenerated rows are expected to change.
    for (const row of rows[1]) {
      const h=JSON.parse(row.hist);
      if (h.inference) delete h.inference.at;
      row.hist=h;
    }
    for (const row of rows[2]) if (row.source==='inferred') delete row.created_at;
    return rows;
  };
  const before=persisted();
  const edited=await call('/entries/'+id,{played_on:'Game Boy'},200,'PATCH');
  const memory=JSON.parse(db.prepare('SELECT meta FROM entries WHERE id=?').get(id).meta).memory;
  assert.equal(memory.platform,'gb');
  assert.equal(memory.year,null);
  assert.equal(db.prepare('SELECT count(*) n FROM play_days').get().n,0);
  await call('/changes/'+edited.change.id+'/undo',{});
  assert.deepEqual(persisted(),before);
});

test('Add a Game starts a launch year on launch day, and spreads it over the year where the day is unknown',async t=>{
  const db=library(t);
  const a=await add(smash,'GameCube',{history:{minutes:600,year:2001}});
  const b=await add('Demon’s Souls','PS5',{history:{minutes:900,year:2020}});
  const days=id=>db.prepare('SELECT min(day) d FROM play_days WHERE game_id=?').get(id).d;
  assert.ok(days(a.id)>='2001-12-03');
  assert.ok(days(b.id)>='2020-01-01' && days(b.id)<='2020-12-31');
  assert.equal((await call('/games/'+b.id)).minutes,900);
});

// Separate databases catch lookups that accidentally depend on a different
// release already being present. Exercise the ordinary form, then Remember.
for (const g of shelf) test('Add a Game • '+g.platform+' • '+g.title+' • '+g.year,async t=>{
  const db=library(t);
  const played_on=systems.find(s=>s.key===g.platform).label;
  const history={year:g.year,minutes:95};
  const form={title:g.title,played_on,history};
  const preview=await call('/games?dry_run=true',form);
  assert.equal(preview.effect.total.after,95);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM games').get().n,0);
  const saved=await call('/games',form);
  const day=db.prepare('SELECT min(day) d,max(day) last,sum(minutes) m FROM play_days WHERE game_id=?').get(saved.id);
  if (g.release_on) {
    assert.ok(day.d>=g.release_on && day.last<=g.year+'-12-31',JSON.stringify(day));
    assert.equal(day.m,95);
  } else {
    assert.ok(day.d>=g.year+'-01-01' && day.last<=g.year+'-12-31',JSON.stringify(day));
    assert.equal(day.m,95);
  }
  const e=db.prepare('SELECT * FROM entries WHERE game_id=?').get(saved.id);
  assert.equal(e.platform,g.platform);
  assert.equal(e.playtime_min,95);
  assert.equal(JSON.parse(e.meta).memory.year,g.year);
  const c=await call('/librarian/classics');
  assert.ok(c.owned.some(x=>x.id===saved.id && x.platform===g.platform && x.title===g.title));
  await call(path,{remember:true,rows:[rowFor(g,95)]},409);
  assert.equal((await call('/games/'+saved.id)).minutes,95);
  await call('/changes/'+saved.change.id+'/undo',{});
  assert.equal(db.prepare('SELECT count(*) n FROM games').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM play_days').get().n,0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
