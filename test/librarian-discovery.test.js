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
