import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import { appFiles } from '../src/services/launchers.js';

function lutris(t, games) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-lutris-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const file = path.join(dir, 'pga.db');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE games (id INTEGER PRIMARY KEY, name TEXT, runner TEXT, platform TEXT, service TEXT, service_id TEXT, playtime REAL, lastplayed INTEGER, directory TEXT)');
  const put = db.prepare("INSERT INTO games (name,runner,platform,service,service_id,playtime,lastplayed,directory) VALUES (?, 'wine','Windows',?,?,?,?, '/not-for-import')");
  for (const row of games) put.run(...row);
  db.close();
  return {name:'pga.db',data:fs.readFileSync(file)};
}
const time = Date.parse('2024-04-02T15:48:20Z')/1000;
const played = ['Hades','gog','101',2.25,time];
const other = ['Portal','steam','202',11,time];
const heroic = (n=135) => [
  {name:'store/timestamp.json',text:JSON.stringify({101:{totalPlayed:n,lastPlayed:'2024-04-02T15:48:20Z'},202:{totalPlayed:150}})},
  {name:'store_cache/gog_library.json',text:JSON.stringify({games:[{app_name:'101',title:'Hades',runner:'gog'}]})},
  {name:'store_cache/legendary_library.json',text:JSON.stringify({library:[{app_name:'202',title:'Portal',runner:'legendary'}]})},
];
const scoped = files => appFiles(files,{store:'gog'});
const games = res => res.rows.map(r=>[r.title,r.platform,r.playtime_minutes]);

test('Lutris reads fractional hours, Unix seconds and store identity from its games table',t=>{
  const file=lutris(t,[played,other,['Owned','gog','303',0,0],['On Linux','egs','404',1,time]]);
  const all=appFiles([file]);
  assert.equal(all.source_app,'Lutris');
  assert.deepEqual(games(all),[['Hades','gog',135],['Portal','steam',660],['On Linux','epic',60]]);
  assert.equal(Date.parse(all.rows[0].last_played),time*1000);
  assert.deepEqual(games(scoped([file])),[['Hades','gog',135]]);
  assert.doesNotMatch(JSON.stringify(scoped([file])),/not-for-import|Portal/);
});

test('Lutris repeated installations of one product do not double its total',t=>{
  const file=lutris(t,[played,['Hades','gog','101',1,time+60],['Unknown','',null,1,time]]);
  const r=scoped([file]);
  assert.deepEqual(games(r),[['Hades','gog',135]]);
  assert.equal(Date.parse(r.rows[0].last_played),(time+60)*1000);
});

test('Heroic can import GOG alone without attributing other stores or lost cache rows to GOG',()=>{
  assert.deepEqual(games(appFiles(heroic())),[['Hades','gog',135],['Portal','epic',150]]);
  assert.deepEqual(games(scoped(heroic())),[['Hades','gog',135]]);
  assert.throws(()=>scoped(heroic().slice(1,2)),/timestamp/i);
  assert.throws(()=>scoped(heroic().slice(0,1)),/gog_library/i);
  assert.throws(()=>scoped([...heroic(),...heroic()]),/one|single/i);
});

test('a GOG import cannot guess from the title of a different store or a Lutris JSON export',t=>{
  assert.throws(()=>scoped([lutris(t,[other])]),/no .*GOG|no GOG/i);
  const list=[{name:'Hades',slug:'hades',runner:'wine',platform:'Windows',playtime:'2:15:00',lastplayed:null}];
  assert.throws(()=>scoped([{name:'lutris.json',text:JSON.stringify(list)}]),/pga\.db/);
});

async function library(t) {
  const quiet={info(){},error(){},warn(){},debug(){}};
  const app=createApp({dbFile:':memory:',password:'',scheduler:false,log:quiet});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  t.after(()=>app.close());
  const post=async(files,query='',store='gog')=>{
    const body=JSON.stringify({store,files:files.map(f=>f.data?{name:f.name,base64:f.data.toString('base64')}:f)});
    const res=await fetch('http://127.0.0.1:'+app.server.address().port+'/api/v1/import/apps'+query,{method:'POST',body,headers:{'content-type':'application/json'}});
    return {status:res.status,...await res.json()};
  };
  const rows=()=>app.app.db.prepare('SELECT title,platform,playtime_min FROM entries ORDER BY platform').all().map(r=>Object.values(r));
  return {post,rows};
}

test('GOG preview and confirmation are bound to the source, the file and the selected store',async t=>{
  const {post,rows}=await library(t);
  const p=await post(heroic(),'?dry_run=true');
  assert.equal(p.status,200);
  assert.equal(p.store,'gog');
  assert.equal(p.games,1);
  assert.equal(p.library.after.minutes,135);
  assert.deepEqual(rows(),[]);
  const ticket='?if_preview='+p.preview_id;
  assert.equal((await post(heroic(),ticket,null)).status,412);
  assert.deepEqual(rows(),[]);
  assert.equal((await post(heroic(),ticket)).status,200);
  assert.deepEqual(rows(),[['Hades','gog',135]]);
});

test('a GOG game can move between launchers without duplicating its hours',async t=>{
  const {post,rows}=await library(t);
  const file=lutris(t,[played,other]);
  for(const source of [[file],[file],heroic(),heroic(90),heroic(180)]) {
    const p=await post(source,'?dry_run=true');
    assert.equal(p.status,200,p.error);
    const r=await post(source,'?if_preview='+p.preview_id);
    assert.equal(r.status,200,r.error);
    assert.equal(r.games,1);
  }
  assert.deepEqual(rows(),[['Hades','gog',180]]);
});

test('two stores can own the same title, even after another import', async t => {
  const {post,rows} = await library(t);
  const steam = lutris(t,[['Hades','steam','202',1.5,time]]);
  assert.equal((await post([steam],'',null)).status,200);
  for (let i = 0; i < 2; i++) assert.equal((await post(heroic())).status,200);
  assert.deepEqual(rows(),[['Hades','gog',135],['Hades','steam',90]]);
});

test('Galaxy CSV totals shared by several stores cannot become GOG hours',()=>{
  const csv = {name:'gameDB.csv',text:'title,gameMins,platformList\nMixed,420,"GOG\tSteam"\nMine,75,GOG\nOther,100,Steam'};
  assert.deepEqual(games(scoped([csv])),[['Mine','gog',75]]);
  assert.match(scoped([csv]).notes.join(' '),/combined total.*galaxy-2\.0\.db/);
  assert.throws(()=>scoped([{...csv,text:'title,gameMins,platformList\nMixed,420,GOG / Steam'}]),/combined total/);
  assert.throws(()=>scoped([csv,...heroic()]),/one/i);
  assert.throws(()=>scoped([csv,csv]),/one/i);
  assert.throws(()=>appFiles([csv],{store:'unknown'}),/Choose GOG/);
});
