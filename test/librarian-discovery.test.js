import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/ui-e2e-harness.js';

const browse = '/librarian/discover?platform=ps2';
const bulk = '/playthroughs/bulk';
const date = (platform,y,region = 'North America') => ({ platform,y,release_region:{region} });
const game = (id,name,platform=8) => ({ id,name,release_dates:[date(platform,2001)] });
const choice = { title:'Night Race', platform:'ps2', year:2001, igdb_id:91, status:'beaten' };
const post = (...rows) => ({method:'POST',body:{remember:true,rows}});
async function fixture(t, runtime='server') {
  const s = await startApp({runtime});
  t.after(() => s.close());
  const calls = [];
  const igdb = s.app.igdb;
  igdb.configured = () => true;
  igdb.query = async (endpoint,body) => {
    calls.push([endpoint,body]);
    if (endpoint === 'game_time_to_beats') return [{game_id:91,hastily:37800},{game_id:95,hastily:99999999}];
    return [
      { ...game(91,choice.title), alternative_names:[{name:'Night Circuit'}], cover:{image_id:'co456'},
        release_dates:[date(7,1997),date(8,2000,'Japan'),date(8,2001)] },
      game(92,'Only on PS1',7), { ...game(93,'Future'), release_dates:[date(8,2200)] },
      { ...game(94,'Not released'),release_dates:[{...date(8,new Date().getFullYear()),date:Date.now()/1000+86400}] },
      { ...game(95,'Racers'),cover:{image_id:'../bad'} }, null, {id:96,name:3}, {id:97,name:'Unknown',release_dates:[null]},
    ];
  };
  return {s,calls,igdb};
}

for (const runtime of ['server','ios']) test('Librarian validates system releases, stores the matching IGDB game and undoes the batch on ' + runtime, async t => {
  const {s,calls} = await fixture(t,runtime);
  const {items} = await s.ok(browse);
  assert.deepEqual(items.map(x => x.title),['Night Race','Racers']);
  assert.equal(items[0].year,2001);
  assert.equal(items[0].hours,'10.5');
  assert.match(items[0].cover_url,/\/co456.jpg$/);
  assert.equal(items[1].hours,null);
  assert.equal(items[1].cover_url,null);
  assert.equal(calls.length,2);
  assert.match(calls[0][1],/platforms = \(8\)/);
  assert.match(calls[0][1],/sort total_rating_count desc/);
  const body = post(choice);
  const n = () => s.db.prepare('SELECT count(*) n FROM games').get().n;
  await s.ok(bulk+'?dry_run=true',body);
  assert.equal(n(),0);
  for (const invalid of [{igdb_id:95},{platform:'ps3'},{title:'Wrong title'},{year:1999}]) {
    const r = await s.api(bulk,post({...choice,...invalid}));
    assert.equal(r.status,invalid.year ? 400 : 409);
    assert.equal(n(),0);
  }
  const result = await s.ok(bulk,body);
  assert.equal(n(),1);
  assert.equal(s.db.prepare('SELECT playtime_min FROM entries').get().playtime_min,0);
  assert.equal(s.db.prepare('SELECT igdb_id FROM game_meta').get().igdb_id,91);
  assert.equal(s.db.prepare('SELECT ttb_main FROM game_meta').get().ttb_main,630);
  assert.equal((await s.ok(browse)).items.length,1);
  assert.equal((await s.api(bulk,body)).status,409);
  assert.equal(calls.length,2);
  await s.ok('/changes/'+result.change.id+'/undo',{method:'POST',body:{}});
  assert.equal(n(),0);
  assert.equal(s.db.prepare('SELECT count(*) n FROM game_meta').get().n,0);
  assert.equal((await s.ok(browse)).items.length,2);
});

test('Librarian filters cached proposals again after a sync, including aliases', async t => {
  const {s,calls} = await fixture(t);
  const path = browse + '&year=2001&q=' + encodeURIComponent('Night "race"');
  assert.equal((await s.ok(path)).items.length,2);
  assert.match(calls[0][1], /search "Night \\"race\\""/);
  assert.match(calls[0][1], /release_dates.y = 2001/);
  assert.deepEqual((await s.ok(browse+'&year=2000')).items,[]);
  await s.ok(bulk+'?dry_run=true',post(choice));
  await s.ok('/games',{method:'POST',body:{title:'Night Circuit (PS2)',merge:false}});
  assert.equal((await s.ok(path)).items.length,1);
  assert.equal((await s.api(bulk,post(choice))).status,409);
});

test('Librarian handles disabled IGDB, invalid filters, a failed page and unavailable times', async t => {
  const {s,calls,igdb} = await fixture(t);
  for (const param of ['platform=__proto__','platform=ps2&page=-1','platform=ps3&year=1200','platform=ps1&q=a%0Ab']) {
    assert.equal((await s.api('/librarian/discover?'+param)).status,400);
  }
  igdb.configured = () => false;
  assert.equal((await s.api(browse)).status,409);
  assert.equal(calls.length,0);
  igdb.configured = () => true;
  igdb.query = async () => {throw new Error('provider offline');};
  assert.equal((await s.api(browse)).status,502);
  assert.ok((await s.ok('/librarian/classics')).items.some(g => g.platform === 'ps2'));
  igdb.query = async endpoint => {
    if (endpoint === 'games') return [game(91,choice.title)];
    throw new Error('no times');
  };
  assert.equal((await s.ok(browse)).items[0].hours,null);
});

test('Every built-in suggestion can be previewed on its own system without writing any game',async t => {
  const {s} = await fixture(t);
  const {items,systems} = await s.ok('/librarian/classics');
  for (const {key} of systems) {
    const rows = items.filter(g => g.platform === key).map(({title,platform,year}) => ({title,platform,year,status:'beaten'}));
    await s.ok(bulk+'?dry_run=true',post(...rows));
  }
  assert.equal((await s.ok('/librarian/overview')).checked,0);
  assert.equal(s.db.prepare('SELECT count(*) n FROM changes').get().n,0);
});

test('The same releases stay distinct in the series, the charts and the journal', async t => {
  const s = await startApp();
  t.after(() => s.close());
  const rows = [
    {title:'God of War',platform:'ps2',year:2005,minutes:360,status:'beaten'},
    {title:'God of War',platform:'ps4',year:2018,minutes:540,status:'beaten'},
  ];
  const change = await s.ok(bulk,post(...rows));
  for (const r of rows) {
    const graph = await s.ok('/stats?range=year:'+r.year+'&estimates=include');
    assert.deepEqual(graph.platforms,[{platform:r.platform,minutes:r.minutes}]);
    const series = await s.ok('/franchises/god-of-war');
    const edition = series.items.find(x=>x.title==='God of War ('+r.year+')');
    assert.equal(edition.game.minutes,r.minutes);
  }
  assert.equal((await s.ok('/stats/lifetime')).total_minutes,900);
  const undone = await s.ok('/changes/'+change.change.id+'/undo',{method:'POST',body:{}});
  assert.equal((await s.ok('/stats/lifetime')).total_minutes,0);
  await s.ok('/changes/'+undone.change.id+'/undo',{method:'POST',body:{}});
  assert.equal((await s.ok('/stats/lifetime')).total_minutes,900);
  assert.equal((await s.ok('/duplicates')).counts.suggestions,0);
});

test('Duplicates, Library review and suggested corrections respect locks and differing IGDB matches',async t => {
  const s = await startApp();
  t.after(() => s.close());
  const add = () => s.ok('/games',{method:'POST',body:{title:'Twin Releases',merge:false}});
  const a = await add(), b = await add();
  const count = async n => {
    assert.equal((await s.ok('/duplicates')).counts.suggestions,n);
    assert.equal((await s.ok('/librarian')).issues.filter(x=>x.group==='Matches').length,n);
    assert.equal((await s.ok('/librarian/overview')).duplicates,n);
  };
  await count(1);
  const actions = [{type:'merge',game:a.id,source:b.id,suggested:true}];
  const preview = await s.ok('/librarian/apply?dry_run=true',{method:'POST',body:{actions}});
  const lock = merge_locked => s.ok('/games/'+b.id,{method:'PATCH',body:{merge_locked}});
  await lock(true);
  await count(0);
  const attempt = () => s.api('/librarian/apply',{method:'POST',body:{actions,version:preview.version}});
  assert.equal((await attempt()).status,409);
  await lock(false);
  await count(1);
  s.app.igdb.store(a.id,game(91,a.title),'manual',{locked:true});
  s.app.igdb.store(b.id,game(92,b.title),'manual',{locked:true});
  await count(0);
  assert.equal((await attempt()).status,409);
  assert.equal(s.db.prepare('SELECT count(*) n FROM games').get().n,2);
});

for (const runtime of ['server','ios']) test('Existing imports use the same release evidence at scan, preview and save on '+runtime, async t => {
  const s = await startApp({runtime});
  t.after(() => s.close());
  const title = 'God of War';
  const add = played_on => s.ok('/games',{method:'POST',body:{title,played_on,merge:false}});
  const a = await add('PS2');
  const remaining = async () => (await s.ok('/librarian/classics')).items.filter(g => g.title === title).map(g=>g.platform);
  assert.deepEqual(await remaining(),['ps4']);
  const b = await add('PlayStation 2');
  const count = async n => {
    assert.equal((await s.ok('/duplicates')).counts.suggestions,n);
    assert.equal((await s.ok('/librarian')).issues.filter(x=>x.group==='Matches').length,n);
    assert.equal((await s.ok('/librarian/overview')).duplicates,n);
  };
  await count(1);
  const actions = [{type:'merge',game:a.id,source:b.id,suggested:true}];
  const preview = () => s.api('/librarian/apply?dry_run=true',{method:'POST',body:{actions}});
  const {version} = await s.ok('/librarian/apply?dry_run=true',{method:'POST',body:{actions}});
  const entry = s.db.prepare('SELECT id FROM entries WHERE game_id=?').get(b.id);
  await s.ok('/entries/'+entry.id,{method:'PATCH',body:{played_on:'ps4'}});
  await count(0);
  assert.deepEqual(await remaining(),[]);
  assert.equal((await preview()).status,409);
  assert.equal((await s.api('/librarian/apply',{method:'POST',body:{actions,version}})).status,409);
  assert.equal(s.db.prepare('SELECT count(*) n FROM games').get().n,2);
});

test('Remember reads a hardware suffix on an imported title before dropping it',async t => {
  const s = await startApp();
  t.after(() => s.close());
  await s.ok('/games',{method:'POST',body:{title:'Demon’s Souls (PS3)',merge:false}});
  const list = (await s.ok('/librarian/classics')).items;
  assert.deepEqual(list.filter(x => x.title==='Demon’s Souls').map(g=>g.platform),['ps5']);
});

for (const runtime of ['server','ios']) {
  test(runtime+' • one title search finds the actual systems and dates without searching every console',async t=>{
    const {s,calls}=await fixture(t,runtime);
    const get='/librarian/discover?platform=all&q=Night%20Race';
    assert.equal((await s.api('/librarian/discover?platform=all')).status,400);
    const found=await s.ok(get);
    const copies=found.items.filter(g=>g.igdb_id===91);
    assert.deepEqual(copies.map(g=>g.platform+':'+g.year).sort(),['ps1:1997','ps2:2001']);
    assert.equal(calls.filter(([endpoint])=>endpoint==='games').length,1);
    assert.ok(copies.every(g=>g.title===choice.title && g.cover_url));
    const version=g=>({title:g.title,platform:g.platform,igdb_id:g.igdb_id,year:g.year,release_year:g.year});
    const ps1=version(copies.find(g=>g.platform==='ps1'));
    assert.equal((await s.api(bulk,post({...ps1,platform:'gba'}))).status,409);
    await s.ok(bulk,post(ps1));
    const refreshed=await s.ok(get);
    assert.deepEqual(refreshed.items.filter(g=>g.igdb_id===91).map(g=>g.platform),['ps2']);
    assert.equal(calls.filter(([endpoint])=>endpoint==='games').length,1);
    await s.ok(bulk,post(choice));
    assert.equal((await s.ok(get)).items.filter(g=>g.igdb_id===91).length,0);
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM games').get().n,2);
  });
  test(runtime+' • a reminder comes from a remembered year on that copy only',async t=>{
    const {s}=await fixture(t,runtime);
    const a={title:'Super Mario 64',platform:'n64',year:2000};
    const b={title:'GoldenEye 007',platform:'n64',year:null};
    const saved=await s.ok(bulk,post(a,b));
    const owned=async()=> (await s.ok('/librarian/classics')).owned;
    assert.equal((await owned()).find(g=>g.title===a.title).played_year,2000);
    assert.ok(!(await owned()).find(g=>g.title===b.title).played_year);
    const id=saved.items[0].game_id;
    s.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(id);
    assert.ok(!(await owned()).some(g=>g.id===id));
  });
}
