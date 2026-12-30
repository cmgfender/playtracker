import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, renameSync, utimesSync, rmSync, symlinkSync, readFileSync, realpathSync, statSync, copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Writable} from 'node:stream';
import {finished} from 'node:stream/promises';
import {createApp} from '../src/server.js';
import {captureCatalog, captureMatcher, parseCapture, besideCaptures} from '../src/services/capture-match.js';
import {byteRange} from '../src/api/routes/captures.js';
import {glance} from '../src/services/glance.js';

function app(t, root='', options={}, legacy='') {
  const {VESTIGO_CAPTURES_DIR, PLAYTRACKER_CAPTURES_DIR}=process.env;
  let inst;
  try {
    process.env.VESTIGO_CAPTURES_DIR=root;
    process.env.PLAYTRACKER_CAPTURES_DIR=legacy;
    inst=createApp({dbFile:':memory:',password:'',scheduler:false,...options});
  } finally {
    for (const [name,value] of Object.entries({VESTIGO_CAPTURES_DIR, PLAYTRACKER_CAPTURES_DIR})) {
      if (value===undefined) delete process.env[name];
      else process.env[name]=value;
    }
  }
  t.after(()=>inst.close());
  async function call(path,body,headers={}) {
    const req={url:'/api/v1'+path,method:body?'POST':'GET',socket:{remoteAddress:'127.0.0.1'},
      headers:{host:'localhost','content-type':'application/json',...headers},
      async *[Symbol.asyncIterator]() { if(body) yield Buffer.from(JSON.stringify(body)); }};
    let status;
    const chunks=[], out={};
    const res=new Writable({write(chunk,enc,cb){chunks.push(chunk);cb();}});
    res.setHeader=(k,v)=>{out[k.toLowerCase()]=v;};
    res.getHeader=k=>out[k.toLowerCase()];
    res.writeHead=(s,h={})=>{status=s; for (const [k,v] of Object.entries(h)) res.setHeader(k,v);};
    await inst.handler(req,res);
    await finished(res);
    const text=Buffer.concat(chunks).toString();
    let json;
    try { json=JSON.parse(text); } catch { json=text; }
    return {status,body:json,headers:out};
  }
  async function ok(path,body) {
    const r=await call(path,body);
    assert.ok(r.status>=200 && r.status<300,path+' '+r.status+' '+JSON.stringify(r.body));
    return r.body;
  }
  return {call,ok,handler:inst.handler,db:inst.app.db,add:async title=>(await ok('/games',{title,merge:false})).id};
}
function folder(t) {
  const base=realpathSync(mkdtempSync(join(tmpdir(),'vestigo-captures-')));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const root=join(base,'captures');
  mkdirSync(root);
  return root;
}
const games=[
  {id:1,title:'Risk of Rain',aliases:[],steamIDs:['632360']},
  {id:2,title:'Risk of Rain 2',aliases:[],steamIDs:['999']},
  {id:3,title:'Pokémon™',aliases:['Pocket Monsters'],steamIDs:[]},
];
const stamp='20250310140005_1.jpg', time=new Date(2025,2,10,14,0,5).getTime();
const session={game:2,kind:'play',source:'manual',start:time-60000,end:time+60000,minutes:2};
test('Xbox title, Steam folder, preserved ID, generic timestamp, aliases and a sequel',()=>{
  const match=captureMatcher({games,sessions:[]});
  assert.equal(match('Risk of Rain 2 2025-03-10 14-00-05.mp4').automatic,2);
  assert.equal(match('Risk of Rain 2 Deluxe.mp4').automatic,null);
  assert.equal(match('Risk of Rain.png').automatic,1);
  assert.equal(match('Pokemon.png').automatic,3);
  assert.equal(match('Pocket Monsters.jpg').automatic,3);
  assert.equal(match('remote/632360/screenshots/'+stamp).automatic,1);
  assert.equal(match('999_'+stamp).automatic,2);
  assert.equal(match('remote/632360/screenshots/999_'+stamp).automatic,null);
  assert.equal(match(stamp).automatic,null);
  assert.equal(parseCapture('20250230140005_1.jpg').time,null);
  assert.equal(match('IMG_2013.png',time).timeSource,'modified');
});
test('multiple releases, session conflicts, estimates and a daily record need confirmation; one tracked session does not',()=>{
  const duplicate=captureMatcher({games:[...games,{...games[0],id:45}],sessions:[]});
  assert.equal(duplicate('Risk of Rain.jpg').automatic,null);
  const match=captureMatcher({games,sessions:[session]});
  assert.equal(match('Risk of Rain.jpg',time).automatic,null);
  assert.equal(match('Risk of Rain 2.jpg',time).automatic,2);
  assert.equal(match(stamp).suggestions[0].reason,'session');
  assert.equal(match(stamp).automatic,2);
  const both=captureMatcher({games,sessions:[session,{...session,game:1}]});
  assert.equal(both(stamp).automatic,null);
  assert.equal(both(stamp).likely,null);
  // a modified time is when the file was copied: it suggests, and never decides
  assert.equal(match('IMG.jpg',time).suggestions[0].reason,'session');
  assert.equal(match('IMG.jpg',time).automatic,null);
  assert.equal(match('IMG.jpg',session.end).suggestions[0].reason,'near');
  for (const [kind,day,reason] of [['estimate',false,'estimate'],['play',true,'day']]) {
    const m=captureMatcher({games,sessions:[{...session,kind,day,start:null,end:null,from:time-100,to:time+100}]});
    assert.equal(m(stamp).automatic,null);
    assert.equal(m(stamp).suggestions[0].reason,reason);
  }
});
test('no folder required for matching an iPhone album', async t=>{
  const h=app(t);
  await h.add('Halo');
  assert.deepEqual(await h.ok('/captures'),{configured:false});
  const c=await h.ok('/captures/library');
  assert.equal(c.games[0].title,'Halo');
  assert.equal(c.sessions.length,0);
  assert.equal((await h.call('/captures/library',null,{'sec-fetch-site':'cross-site'})).status,403);
  assert.equal((await h.call('/captures/media/unknown')).status,404);
});
test('a phone is told whether there is a folder without the folder being read, and only when signed in',async t=>{
  assert.deepEqual(await app(t).ok('/captures/folder'),{configured:false});
  // (one that can't be read is still a folder somebody set up)
  assert.deepEqual(await app(t,folder(t)+'/missing').ok('/captures/folder'),{configured:true});
  assert.equal((await app(t,'',{password:'synthetic-test'}).call('/captures/folder')).status,401);
  assert.equal((await app(t).call('/captures/folder',null,{'sec-fetch-site':'cross-site'})).status,403);
});
test('the catalog is sent again only when something in it changed',async t=>{
  const h=app(t);
  const id=await h.add('Halo');
  await h.ok('/sessions',{game_id:id,started_at:time,minutes:45});
  const entry=h.db.prepare('SELECT id FROM entries WHERE game_id=?').get(id).id;
  const run=(sql,...args)=>h.db.prepare(sql).run(...args);
  const ask=since=>h.ok('/captures/library?since='+since);
  const first=await ask('');
  assert.equal(first.games[0].title,'Halo');
  let seen=first.revision;
  assert.deepEqual(await ask(seen),{unchanged:true,revision:seen});
  assert.deepEqual(await ask('another'),first);
  // what a match goes by, one thing at a time
  const changes={
    title:()=>run("UPDATE games SET title='Halo 2' WHERE id=?",id),
    created:()=>run('UPDATE games SET created_at=created_at+1 WHERE id=?',id),
    alias:()=>run("UPDATE entries SET title='Halo Two' WHERE id=?",entry),
    console:()=>run(`UPDATE entries SET meta='{"played_on":"Xbox"}' WHERE id=?`,entry),
    copy:()=>run("UPDATE entries SET platform='steam',ext_id='620' WHERE id=?",entry),
    minutes:()=>run('UPDATE sessions SET minutes=50'),
    times:()=>run('UPDATE sessions SET started_at=started_at-60000'),
    confidence:()=>run("UPDATE sessions SET confidence='pinned'"),
    achievement:()=>run("INSERT INTO achievements(entry_id,ach_id,name,unlocked,unlocked_at,first_seen_at,updated_at) VALUES(?,'a','A',1,?,1,1)",entry,time+1000),
    earned:()=>run('UPDATE achievements SET unlocked_at=unlocked_at+1000'),
    signs:()=>run('UPDATE entries SET hist=? WHERE id=?',JSON.stringify({anchors:[time+5000]}),entry),
    ignored:()=>run('UPDATE entries SET excluded=1 WHERE id=?',entry),
    counted:()=>run('UPDATE entries SET excluded=0 WHERE id=?',entry),
    hidden:()=>run('UPDATE games SET hidden=1 WHERE id=?',id),
    shown:()=>run('UPDATE games SET hidden=0 WHERE id=?',id),
    removed:()=>run('DELETE FROM sessions'),
  };
  for (const [name,change] of Object.entries(changes)) {
    change();
    const next=await ask(seen);
    assert.equal(next.unchanged,undefined,name);
    assert.ok(Array.isArray(next.games),name);
    seen=next.revision;
    assert.equal((await ask(seen)).unchanged,true,name);
  }
  // a note is no part of it
  run("UPDATE games SET notes='private' WHERE id=?",id);
  assert.equal((await ask(seen)).unchanged,true);
});
test('the shorter catalog says the same as the full one an earlier app gets',async t=>{
  const h=app(t);
  const id=await h.add('Halo');
  await h.ok('/sessions',{game_id:id,started_at:time,minutes:45});
  h.db.prepare("INSERT INTO sessions(entry_id,kind,source,minutes,window_start,window_end,created_at) SELECT id,'estimate','sync',30,?,?,1 FROM entries").run(time-9e6,time-5e6);
  const full=await h.ok('/captures/library'), {revision,...short}=await h.ok('/captures/library?since=');
  assert.equal('revision' in full,false);
  const said=c=>({...c,sessions:c.sessions.map(s=>{
    const exact=s.start!=null && s.end!=null;
    return [s.game,s.kind,s.source,s.confidence ?? null,s.start ?? null,s.end ?? null,exact ? null : s.from ?? null,exact ? null : s.to ?? null,s.minutes,s.day];
  })});
  assert.equal(short.sessions.length,2);
  assert.deepEqual(said(short),said(full));
});
test('the shorter catalog holds every shape of play, written by SQLite or not',async t=>{
  const h=app(t);
  assert.deepEqual((await h.ok('/captures/library?since=')).sessions,[]);
  const id=await h.add('Say “Halo”, \\ or "Halo"');
  await h.ok('/sessions',{game_id:id,started_at:time,minutes:45});
  const entry=h.db.prepare('SELECT id FROM entries WHERE game_id=?').get(id).id;
  const add=h.db.prepare('INSERT INTO sessions(entry_id,kind,source,minutes,started_at,ended_at,window_start,window_end,confidence,basis,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
  for (const row of [
    ['play','sync',30,null,null,time-9e6,time-5e6,'window',null],
    ['play','sync',30,time-9e6,null,time-9e6,time-5e6,null,'steam-day'],
    ['play','sync',31,0,null,time-9e6,time-5e6,null,'steam-day'],
    ['play','a "quoted" \\ source\n',32,time-9e6,time-8e6,time-9e6,time-5e6,'pinned','steam-day'],
    ['estimate','sync',33.4,null,null,null,time-5e6,null,null],
    ['estimate','sync',34,null,null,null,null,null,null],
  ]) add.run(entry,...row,time);
  const slim=c=>c.sessions.map(({game,kind,source,confidence,start,end,from,to,minutes,day})=>{
    const exact=start!=null && end!=null;
    return JSON.stringify({game,kind,source,minutes,day,confidence:confidence ?? undefined,start:start ?? undefined,end:end ?? undefined,...(exact ? {} : {from:from ?? undefined,to:to ?? undefined})});
  });
  const check=async()=>{
    const [full,short]=[await h.ok('/captures/library'),await h.ok('/captures/library?since=')];
    assert.equal(short.sessions.length,7);
    assert.deepEqual(short.sessions.map(s=>JSON.stringify(s)),slim(full));
    assert.deepEqual([short.games,short.moments,short.partial],[full.games,full.moments,full.partial]);
  };
  await check();
  // a time with a fraction is not SQLite's to write: the same from objects
  h.db.prepare('UPDATE sessions SET window_end=window_end+0.5 WHERE minutes=30').run();
  await check();
});
test('server-only folder route stays out of the on-device runtime',async t=>{
  const h=app(t,folder(t),{runtime:'ios'});
  assert.equal((await h.call('/captures')).status,404);
});
test('safe defaults for a missing mount and a signed-out visitor',async t=>{
  const root=folder(t);
  const h=app(t,root+'/missing');
  const failure=await h.call('/captures');
  assert.equal(failure.status,409);
  assert.equal(JSON.stringify(failure).includes(root),false);
  const locked=app(t,root,{password:'synthetic-test'});
  for(const path of ['/captures','/captures/library','/captures/media/nope']) {
    assert.equal((await locked.call(path)).status,401);
  }
});
test('legacy Unraid folders work with an empty Vestigo variable and a new setting replaces them',async t=>{
  const legacy=folder(t), current=folder(t);
  writeFileSync(join(legacy,'Legacy.png'),'old');
  writeFileSync(join(current,'Current.png'),'new');
  const old=await app(t,'',{},legacy).ok('/captures');
  assert.deepEqual(old.items.map(item=>item.name),['Legacy.png']);
  const updated=await app(t,current,{},legacy).ok('/captures');
  assert.deepEqual(updated.items.map(item=>item.name),['Current.png']);
});
test('folder ignores symlinks, dotfiles and thumbs, serves only indexed media and supports video seeking',async t=>{
  const root=folder(t);
  const file=join(root,'Halo.MP4');
  writeFileSync(file,'abcdefghij');
  writeFileSync(join(root,'.hidden.png'),'x');
  writeFileSync(join(root,'readme.txt'),'x');
  mkdirSync(join(root,'thumbnails'));
  writeFileSync(join(root,'thumbnails','duplicate.jpg'),'x');
  symlinkSync(file,join(root,'link.jpg'));
  const h=app(t,root);
  const page=await h.ok('/captures');
  assert.equal(page.items.length,1);
  assert.equal(JSON.stringify(page).includes(root),false);
  const media='/captures/media/'+page.items[0].id;
  const slice=await h.call(media,undefined,{range:'bytes=2-4'});
  assert.equal(slice.status,206);
  assert.equal(slice.body,'cde');
  assert.equal(slice.headers['cache-control'],'no-store');
  assert.equal(slice.headers['content-range'],'bytes 2-4/10');
  assert.equal((await h.call(media,undefined,{range:'bytes=50-'})).status,416);
  assert.equal((await h.ok(media)),'abcdefghij');
  rmSync(file);
  symlinkSync(join(root,'readme.txt'),file);
  assert.equal((await h.call(media)).status,404);
  assert.deepEqual((await h.ok('/captures?refresh=1')).items,[]);
});
test('range bounds',()=>{
  assert.deepEqual(byteRange('bytes=-3',20),{start:17,end:19});
  assert.deepEqual(byteRange('bytes=12-',20),{start:12,end:19});
  for(const x of ['bytes=','bytes=-0','bytes=2-1','bytes=1-2,5-6','bytes=9999999999999999-']) assert.equal(byteRange(x,20),null);
});
test('batch choice, stale game, unassign, reset and hidden game, no file or time edits', async t=>{
  const root=folder(t);
  for (const file of ['Halo.png','IMG_2345.jpg']) writeFileSync(join(root,file),'original');
  const h=app(t,root);
  const halo=await h.add('Halo'), other=await h.add('Forza');
  await h.ok('/sessions',{game_id:halo,minutes:34,started_at:time});
  const before=await h.ok('/sessions?kind=all');
  const page=await h.ok('/captures');
  const ids=page.items.map(f=>f.id), versions=page.items.map(f=>f.version);
  const game=page.games.find(g=>g.id===other);
  assert.equal(page.items.find(f=>f.name==='Halo.png').assigned,halo);
  assert.equal((await h.call('/captures/assign',{ids,versions,game:{...game,title:'stale'}})).status,409);
  assert.equal((await h.call('/captures/assign',{ids:[...ids,'0'.repeat(64)],game})).status,404);
  const assigned=await h.ok('/captures/assign',{ids,game,versions});
  assert.ok((await h.ok('/captures?refresh=1')).items.every(i=>i.assigned===other && i.manual));
  assert.equal((await h.ok('/settings')).capture_links_v1,undefined);
  h.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(other);
  assert.ok((await h.ok('/captures')).items.every(i=>i.assigned===null && !i.dismissed));
  // (both were given to it by hand: they are that game's, not captures that still need one)
  assert.ok((await h.ok('/captures')).items.every(i=>i.hidden && i.manual));
  assert.equal((await h.ok('/captures/library')).games.length,1);
  const removed=await h.ok('/captures/assign',{ids,game:null,versions:assigned.versions});
  assert.ok((await h.ok('/captures')).items.every(i=>!i.assigned && i.manual && i.dismissed));
  await h.ok('/captures/assign',{ids,reset:true,versions:removed.versions});
  assert.equal((await h.ok('/captures')).items.find(f=>f.name==='Halo.png').assigned,halo);
  assert.deepEqual(await h.ok('/sessions?kind=all'),before);
  assert.equal(readFileSync(join(root,'Halo.png'),'utf8'),'original');
});
test('a long number in a name does not hold up the server',()=>{
  const match=captureMatcher({games:[{id:1,title:'Halo',created:1,systems:[],aliases:[],steamIDs:[]}],sessions:[],moments:[]});
  const started=performance.now();
  for (const name of ['Screenshot_'+'1234567890'.repeat(20)+'_x.png','img '+'final 1 '.repeat(28)+'x.png','clip '+'e1'.repeat(100)+' x.mp4']) assert.equal(match(name,1).automatic,null);
  assert.ok(performance.now()-started<2000);
});
test('a phone gets whole minutes, whatever an old library holds',async t=>{
  const h=app(t);
  const game=await h.add('Astra');
  await h.ok('/sessions',{game_id:game,started_at:new Date(2022,2,10,12).getTime(),minutes:75});
  h.db.prepare('UPDATE sessions SET minutes=33.5').run();
  assert.equal((await h.ok('/captures/library')).sessions[0].minutes,34);
  assert.equal((await h.ok('/captures/library?since=')).sessions[0].minutes,34);
});
test('On this day uses an anniversary, does not reuse yesterday or surface a hidden game',async t=>{
  const h=app(t);
  const game=await h.add('Astra');
  await h.ok('/sessions',{game_id:game,started_at:new Date(2022,2,10,12).getTime(),minutes:75});
  const read=(d)=>glance(h.db,{now:new Date(2026,2,d,12).getTime()}).on_this_day;
  const mem=read(10);
  assert.equal(mem[0].game_id,game);
  assert.equal(mem[0].day,'2022-03-10');
  assert.equal(mem[0].event,'played');
  assert.equal(mem[0].minutes,75);
  await h.ok('/sessions',{game_id:game,started_at:new Date(2022,2,13,12).getTime(),minutes:60});
  assert.equal(read(10)[0].event,'started');
  assert.deepEqual(read(11),[]);
  h.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(game);
  assert.deepEqual(glance(h.db,{now:new Date(2027,2,10).getTime()}).on_this_day,[]);
});

test('the offline memory week crosses a year boundary, uses past years only and stops after seven days',async t=>{
  const h=app(t);
  const game=await h.add('Astra'), other=await h.add('Hidden');
  for (const [d,m,id] of [[1,90,game],[1,120,other],[2,10,game],[6,60,game],[7,45,game]]) {
    await h.ok('/sessions',{game_id:id,started_at:new Date(2023,0,d,12).getTime(),minutes:m});
  }
  h.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(other);
  const saved=glance(h.db,{now:new Date(2025,11,30,12).getTime()}).saved_memories;
  assert.deepEqual(Object.keys(saved).sort(),['2026-01-01','2026-01-06']);
  assert.equal(saved['2026-01-01'].game_id,game);
  assert.equal(saved['2026-01-01'].day,'2023-01-01');
  assert.equal(saved['2026-01-01'].event,'played');
});

test('a replaced file cancels the entire batch even before the folder index expires', async t=>{
  const root=folder(t);
  for(const f of ['one.png','two.png']) writeFileSync(join(root,f),'original');
  const h=app(t,root);
  await h.add('Orion');
  const {items,games}=await h.ok('/captures');
  writeFileSync(join(root,'two.png'),'different content');
  const result=await h.call('/captures/assign',{ids:items.map(f=>f.id),versions:items.map(f=>f.version),game:games[0]});
  assert.equal(result.status,404);
  assert.ok((await h.ok('/captures?refresh=1')).items.every(item=>!item.manual));
});

test('copy numbers require review even with only the sequel, while release years and explicit IDs survive',()=>{
  const match=captureMatcher({games:[...games,{id:4,title:'DOOM (2016)',aliases:[],steamIDs:[]}],sessions:[]});
  for (const name of ['Risk of Rain (2).mp4','Risk of Rain (2) 2025-03-10 14-00-00.mp4','Risk of Rain (1) (2).jpg']) {
    const item=match(name,time);
    assert.equal(item.automatic,null,name);
    assert.ok(item.suggestions.some(s=>s.id===1),name);
  }
  assert.deepEqual(match('Risk of Rain (2).mp4',time).suggestions.map(s=>s.id),[1,2]);
  assert.equal(captureMatcher({games:[games[1]],sessions:[]})('Risk of Rain (2).png',time).automatic,null);
  assert.equal(match('Risk of Rain 2 (1).png',time).suggestions[0].id,2);
  assert.equal(match('Risk of Rain 2.png',time).automatic,2);
  assert.equal(match('DOOM (2016).jpg',time).automatic,4);
  assert.equal(match('632360_20250310140005_1 (2).jpg',time).automatic,1);
});

test('two open folder reviews cannot overwrite a correction with an old batch',async t=>{
  const root=folder(t);
  for (const name of ['Item A.png','Item B.png']) writeFileSync(join(root,name),'fake');
  const h=app(t,root);
  await h.add('Halo');
  const {items,games:[game]}=await h.ok('/captures');
  const ids=items.map(i=>i.id), versions=items.map(i=>i.version);
  const result=await h.ok('/captures/assign',{ids:ids.slice(0,1),versions:versions.slice(0,1),game});
  const stale=await h.call('/captures/assign',{ids,versions,game:null});
  assert.equal(stale.status,409);
  const now=await h.ok('/captures');
  assert.equal(now.items.find(i=>i.id===ids[0]).assigned,game.id);
  assert.equal(now.items.find(i=>i.id===ids[1]).manual,false);
  assert.equal(result.versions[0],now.items.find(i=>i.id===ids[0]).version);
  await h.ok('/captures/assign',{ids:ids.slice(1),versions:versions.slice(1),game:null});
  await h.ok('/captures/assign',{ids:ids.slice(0,1),versions:result.versions,reset:true});
  const after=await h.ok('/captures');
  assert.equal(after.items.find(i=>i.id===ids[0]).manual,false);
  assert.equal(after.items.find(i=>i.id===ids[1]).dismissed,true);
});

test('two simultaneous changes to one folder item have a single winner',async t=>{
  const root=folder(t);
  writeFileSync(join(root,'Game.png'),'fake');
  const h=app(t,root);
  await h.add('Halo');
  const {items:[item],games:[game]}=await h.ok('/captures');
  const request={ids:[item.id],versions:[item.version]};
  const results=await Promise.all([game,null].map(value=>h.call('/captures/assign',{...request,game:value})));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const [latest]=(await h.ok('/captures')).items;
  assert.equal(latest.assigned,results[0].status===200?game.id:null);
  assert.equal((await h.call('/captures/assign',{ids:[item.id],reset:true})).status,409);
  assert.equal((await h.call('/captures/assign',{...request,reset:true})).status,409);
});

test('unresolved Steam folders and conflicting IDs stay in review',()=>{
  const match=captureMatcher({games,sessions:[]});
  for (const file of ['remote/555/screenshots/Risk of Rain.png',
    'remote/555/screenshots/632360_'+stamp,'remote/999/screenshots/777_'+stamp]) {
    const result=match(file);
    assert.equal(result.automatic,null,file);
    assert.equal(result.suggestions.length,1);
  }
  assert.equal(match('remote/632360/screenshots/632360_'+stamp).automatic,1);
  assert.equal(match('remote/632360/screenshots/Risk of Rain.png').automatic,1);
});

test('a long estimate is not evidence that a particular day was played',()=>{
  const match=captureMatcher({games,sessions:[{game:2,kind:'estimate',minutes:10,from:time-3600000,to:time+23*3600000}]});
  assert.equal(match(stamp).suggestions[0].reason,'estimate');
  assert.equal(match(stamp).automatic,null);
});

test('another picture with the same name, size and time cannot inherit a match',async t=>{
  const root=folder(t);
  const dest=join(root,'IMG_3456.png'), next=join(root,'next.tmp');
  writeFileSync(dest,'first');
  utimesSync(dest,1700000000,1700000000);
  const h=app(t,root);
  await h.add('Halo');
  const {items:[item],games:[game]}=await h.ok('/captures');
  await h.ok('/captures/assign',{ids:[item.id],versions:[item.version],game});
  assert.equal((await h.ok('/captures?refresh=1')).items[0].assigned,game.id);
  writeFileSync(next,'other');
  utimesSync(next,1700000000,1700000000);
  renameSync(next,dest);
  const fresh=(await h.ok('/captures?refresh=1')).items[0];
  assert.equal(fresh.manual,false);
  assert.equal(fresh.assigned,null);
  assert.equal((await h.ok('/captures')).items[0].manual,false,'and stays that way');
  await h.ok('/captures/assign',{ids:[fresh.id],versions:[fresh.version],game});
  assert.equal((await h.ok('/captures')).items[0].assigned,game.id,'the new picture can be matched itself');
  assert.equal((await h.call('/captures/media/'+fresh.id)).body,'other');
});

test('a title made of digits cannot silently take a Steam ID from a different game',()=>{
  const numeric={id:7,title:'2048',aliases:[],steamIDs:[]};
  const other={id:8,title:'Another Game',aliases:[],steamIDs:['2048']};
  const match=captureMatcher({games:[numeric,other],sessions:[]});
  const result=match('2048_'+stamp);
  assert.equal(result.automatic,null);
  assert.deepEqual(result.suggestions.map(g=>g.id).sort(),[7,8]);
  assert.equal(match('2048.png').automatic,7);
  assert.equal(match('Steam 2048 '+stamp).automatic,8);
  assert.equal(match('2048 2025-03-10 14-00-05.png').automatic,7);
});

test('voicing marks in Japanese game titles cannot match a different name',()=>{
  const one={id:5,title:'カメ',aliases:[],steamIDs:[]};
  const match=captureMatcher({games:[one],sessions:[]});
  assert.equal(match('ガメ.jpg').automatic,null);
  assert.equal(match('カメ.jpg').automatic,5);
  const correct=captureMatcher({games:[{...one,title:'ガメ'}],sessions:[]});
  assert.equal(correct('カ\u3099メ.jpg').automatic,5);
});

test('the maximum 500 selections round-trip with revisions and 501 are rejected atomically',async t=>{
  const root=folder(t);
  for (let i=0;i<501;i++) writeFileSync(join(root,'IMG_'+i+'.png'),'fixture');
  const h=app(t,root);
  await h.add('Halo');
  const {items,games:[game]}=await h.ok('/captures');
  assert.equal(items.length,501);
  const batch=rows=>({ids:rows.map(f=>f.id),versions:rows.map(f=>f.version),game});
  assert.equal((await h.call('/captures/assign',batch(items))).status,400);
  assert.ok((await h.ok('/captures')).items.every(f=>!f.manual));
  const first=batch(items.slice(0,500));
  const result=await h.ok('/captures/assign',first);
  assert.equal(result.versions.length,500);
  const assigned=(await h.ok('/captures')).items;
  assert.equal(assigned.filter(f=>f.assigned===game.id).length,500);
  await h.ok('/captures/assign',{ids:first.ids,versions:result.versions,reset:true});
  assert.ok((await h.ok('/captures')).items.every(f=>!f.manual));
});

test('large album catalogs keep the newest 50,000 sessions and leave game-only refreshes small',async t=>{
  const h=app(t);
  const id=await h.add('Orion');
  const entry=h.db.prepare('SELECT id FROM entries WHERE game_id=?').get(id).id;
  h.db.prepare(`WITH RECURSIVE times(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM times WHERE i<50000)
    INSERT INTO sessions(entry_id,source,kind,minutes,started_at,ended_at,created_at)
    SELECT ?, 'manual', 'play', 1, i*60000, (i+1)*60000, i*60000 FROM times`).run(entry);
  const exact=captureCatalog(h.db);
  assert.equal(exact.partial,false);
  assert.equal(exact.sessions.length,50000);
  assert.equal(exact.sessions.at(-1).start,60000);
  h.db.prepare(`INSERT INTO sessions(entry_id,source,kind,minutes,basis,window_start,window_end,created_at)
    VALUES (?, 'steam','estimate',30,'steam-day',?,?,?)`).run(entry,time-86400000,time,time);
  const recent=captureCatalog(h.db);
  assert.equal(recent.partial,true);
  assert.equal(recent.sessions.length,50000);
  assert.equal(recent.sessions[0].day,true);
  assert.equal(recent.sessions[1].day,false);
  assert.equal(recent.sessions.at(-1).start,120000);
  assert.equal('basis' in recent.sessions[0],false);
  const slim=captureCatalog(h.db,{identitiesOnly:true});
  assert.deepEqual(slim.sessions,[]);
  assert.equal(slim.partial,false);
  assert.equal(slim.games[0].id,id);
});

test('an album can validate visible releases without requesting play history, notes or private files',async t=>{
  const h=app(t);
  const id=await h.add('Game');
  const hidden=await h.add('Hidden');
  h.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(hidden);
  h.db.prepare('UPDATE games SET notes=? WHERE id=?').run('Personal note',id);
  h.db.prepare("UPDATE entries SET title='Internal alias',platform='steam',ext_id='632360' WHERE game_id=?").run(id);
  await h.ok('/sessions',{game_id:id,started_at:time,minutes:34});
  const full=await h.ok('/captures/library');
  const slim=await h.ok('/captures/library?scope=games');
  assert.equal(full.sessions.length,1);
  assert.deepEqual(slim.sessions,[]);
  assert.equal(slim.games.length,1);
  assert.deepEqual(slim.games,full.games.map(g=>({...g,aliases:[],steamIDs:[]})));
  assert.doesNotMatch(JSON.stringify(slim),/Hidden|Internal alias|Personal note/);
  assert.equal((await h.ok('/captures')).configured,false);
});
test('changed console rejects both files and keeps earlier corrections until the revised platform is selected',async t=>{
  const root=folder(t);
  writeFileSync(join(root,'a.jpg'),'first');
  writeFileSync(join(root,'b.mov'),'second');
  const h=app(t,root);
  const id=(await h.ok('/games',{title:'GoldenEye 007',played_on:'Nintendo 64',merge:false})).id;
  const prior=await h.add('Hades');
  const view=await h.ok('/captures');
  const old=view.games.find(g=>g.id===id);
  const ids=view.items.map(x=>x.id);
  const versions=view.items.map(x=>x.version);
  const begin=await h.ok('/captures/assign',{ids,versions,game:view.games.find(g=>g.id===prior)});
  const platform=h.db.prepare("UPDATE entries SET meta=json_set(COALESCE(meta,'{}'),'$.played_on',?) WHERE game_id=?");
  platform.run('Xbox',id);
  const submit=game=>h.call('/captures/assign',{ids,versions:begin.versions,game});
  for(const candidate of [old,{...old,systems:undefined},{...old,systems:['Xbox','Nintendo 64']}]){
    const result=await submit(candidate);
    assert.equal(result.status,409);
    assert.match(result.body.error,/platform changed/);
  }
  const fresh=await h.ok('/captures');
  assert.ok(fresh.items.every(i=>i.assigned===prior));
  assert.deepEqual(fresh.items.map(i=>i.version),begin.versions);
  const confirmed=await submit(fresh.games.find(g=>g.id===id));
  assert.equal(confirmed.status,200);
  assert.ok((await h.ok('/captures')).items.every(i=>i.assigned===id));
  platform.run('Nintendo 64',id);
  assert.ok((await h.ok('/captures')).items.every(i=>i.manual && !i.dismissed && i.assigned===null));
});
test('localized copy suffixes preserve sequel ambiguity, years and distinct Japanese sounds',()=>{
  const all=[...games,{id:4,title:'DOOM (1993)',aliases:[],steamIDs:[]},
    {id:5,title:'Straße',aliases:['ガメ'],steamIDs:[]},{id:6,title:'カメ',aliases:[],steamIDs:[]}];
  const match=captureMatcher({games:all,sessions:[]});
  for(const suffix of ['（2）','(２)','（２）','（２） (２)']){
    for (const ext of ['.jpg',' 2025-03-10 18-17-03.mp4']){
      const result=match('Risk of Rain '+suffix+ext);
      assert.equal(result.automatic,null);
      assert.ok(result.suggestions.some(s=>s.id===1));
    }
  }
  assert.equal(match('DOOM （１９９３）.png').automatic,4);
  assert.equal(match('STRASSE.JPG').automatic,5);
  assert.equal(match('ｶﾞﾒ.jpg').automatic,5);
  assert.equal(match('ｶﾒ.jpg').automatic,6);
  assert.equal(match('Risk of Rain ２.png').automatic,2);
});

test('reopening a disconnected folder never resurfaces its last filenames or blocks the private catalog',async t=>{
  const root=folder(t), away=root+'.offline';
  writeFileSync(join(root,'Orion.png'),'synthetic');
  const h=app(t,root);
  await h.add('Orion');
  const before=await h.ok('/captures');
  const item=before.items[0];
  await h.ok('/captures/assign',{ids:[item.id],versions:[item.version],game:null});
  renameSync(root,away);
  const lost=await h.call('/captures?refresh=1');
  assert.equal(lost.status,409);
  const reopened=await h.call('/captures');
  assert.equal(reopened.status,409);
  assert.ok(!JSON.stringify(reopened.body).includes('Orion.png'));
  for(const path of ['/captures/library','/captures/library?scope=games']) {
    const privateView=await h.ok(path);
    assert.equal(privateView.games[0].title,'Orion');
    assert.ok(!JSON.stringify(privateView).includes('Orion.png'));
  }
  renameSync(away,root);
  const restored=await h.ok('/captures');
  assert.equal(restored.items[0].dismissed,true);
  assert.equal(restored.items[0].id,item.id);
});

test('opening the shared folder again reflects removals and new files even inside nested albums',async t=>{
  const root=folder(t), inner=join(root,'screenshots');
  mkdirSync(inner);
  writeFileSync(join(inner,'removed.png'),'old');
  const h=app(t,root);
  const prior=await h.ok('/captures');
  rmSync(join(inner,'removed.png'));
  writeFileSync(join(inner,'latest.png'),'new');
  const fresh=await h.ok('/captures');
  assert.deepEqual(fresh.items.map(x=>x.name),['latest.png']);
  assert.equal((await h.call('/captures/media/'+prior.items[0].id)).status,404);
});

/** Give a file another inode and creation time, as Unraid's mover (and a restart of its user shares) does. */
function moved(file) {
  const {atimeMs,mtimeMs}=statSync(file);
  copyFileSync(file,file+'.part');
  utimesSync(file+'.part',atimeMs/1000,Math.floor(mtimeMs/1000)); // (some tools drop the fraction)
  renameSync(file+'.part',file);
}
test('a match survives the Unraid mover, a restart and another folder path',async t=>{
  const root=folder(t), big=join(root,'IMG_1.png'), clip=join(root,'nested','IMG_2.mp4');
  mkdirSync(join(root,'nested'));
  writeFileSync(big,Buffer.alloc(200000,7));
  writeFileSync(clip,'clip');
  const dir=mkdtempSync(join(tmpdir(),'vestigo-captures-db-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const dbFile=join(dir,'v.db');
  const h=app(t,root,{dbFile});
  await h.add('Halo');
  const {items,games:[game]}=await h.ok('/captures');
  const before=Object.fromEntries(items.map(i=>[i.name,i]));
  await h.ok('/captures/assign',{ids:[before['IMG_1.png'].id],versions:[before['IMG_1.png'].version],game});
  await h.ok('/captures/assign',{ids:[before['IMG_2.mp4'].id],versions:[before['IMG_2.mp4'].version],game:null});
  const inode=statSync(big).ino;
  moved(big); moved(clip);
  assert.notEqual(statSync(big).ino,inode);
  // a page left open still shows them, with no new listing
  assert.equal((await h.call('/captures/media/'+before['IMG_2.mp4'].id)).body,'clip');
  const check=async inst=>{
    const now=Object.fromEntries((await inst.ok('/captures')).items.map(i=>[i.name,i]));
    assert.equal(now['IMG_1.png'].assigned,game.id);
    assert.equal(now['IMG_1.png'].id,before['IMG_1.png'].id);
    assert.equal(now['IMG_2.mp4'].dismissed,true);
    return now;
  };
  const now=await check(h);
  // the moved file can be corrected and put back
  const id=now['IMG_1.png'].id;
  const cleared=await h.ok('/captures/assign',{ids:[id],versions:[now['IMG_1.png'].version],reset:true});
  await h.ok('/captures/assign',{ids:[id],versions:cleared.versions,game});
  moved(big);
  const elsewhere=join(root,'..','mounted elsewhere');
  renameSync(root,elsewhere);
  await check(app(t,elsewhere,{dbFile}));
});
test('a picture swapped behind the same name, size and time is refused by an open review',async t=>{
  const root=folder(t), file=join(root,'IMG_1.png'), next=join(root,'next.tmp');
  writeFileSync(file,'first'); utimesSync(file,1700000000,1700000000);
  const h=app(t,root);
  await h.add('Halo');
  const {items:[item],games:[game]}=await h.ok('/captures');
  writeFileSync(next,'other'); utimesSync(next,1700000000,1700000000); renameSync(next,file);
  assert.equal((await h.call('/captures/assign',{ids:[item.id],versions:[item.version],game})).status,404);
  assert.equal((await h.ok('/captures')).items[0].manual,false);
});
test('a folder named through a link opens, links inside it stay out',async t=>{
  const root=folder(t), link=join(root,'..','link');
  writeFileSync(join(root,'Halo.png'),'picture');
  symlinkSync(join(root,'Halo.png'),join(root,'inside.png'));
  symlinkSync(root,link);
  const h=app(t,link);
  const {items}=await h.ok('/captures');
  assert.deepEqual(items.map(i=>i.name),['Halo.png']);
  assert.equal((await h.call('/captures/media/'+items[0].id)).body,'picture');
});
test('matches follow a renamed game, one more platform, a merge and a rebuilt library',async t=>{
  const root=folder(t);
  writeFileSync(join(root,'IMG_1.png'),'x');
  const h=app(t,root);
  const a=await h.add('Halo'), b=await h.add('Halo Infinite');
  h.db.prepare("UPDATE entries SET platform='xbox',ext_id='219630713' WHERE game_id=?").run(b);
  const {items:[item],games}=await h.ok('/captures');
  await h.ok('/captures/assign',{ids:[item.id],versions:[item.version],game:games.find(g=>g.id===b)});
  const assigned=async()=>(await h.ok('/captures')).items[0];
  h.db.prepare("UPDATE games SET title='Halo: Infinite' WHERE id=?").run(b);
  assert.equal((await assigned()).assigned,b,'renamed');
  h.db.prepare("INSERT INTO entries(game_id,platform,ext_id,title,first_seen_at) VALUES(?,'steam','1240440','Halo Infinite',1)").run(b);
  assert.equal((await assigned()).assigned,b,'also on Steam');
  await h.ok('/games/'+a+'/merge',{source_ids:[b]});
  assert.equal((await assigned()).assigned,a,'merged into the other');
  const [undo]=(await h.ok('/changes')).items;
  await h.ok('/changes/'+undo.id+'/undo',{});
  assert.equal((await assigned()).assigned,b,'the merge undone');
  await h.ok('/games/'+a+'/merge',{source_ids:[b]});
  const c=h.db.prepare("INSERT INTO games(title,norm_title,created_at,updated_at) VALUES('Halo Infinite','halo infinite',5,5)").run().lastInsertRowid;
  h.db.prepare("UPDATE entries SET game_id=? WHERE platform='xbox'").run(c);
  assert.equal((await assigned()).assigned,Number(c),'found by its Xbox copy');
  h.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(c);
  const hidden=await assigned();
  assert.equal(hidden.assigned,null);
  assert.equal(hidden.manual,true);
});
test('the /captures/library reply for phones carries no copy keys',async t=>{
  const h=app(t);
  await h.add('Halo');
  assert.equal('copies' in (await h.ok('/captures/library')).games[0],false);
});
test('NVIDIA, Game Bar and Switch file names',()=>{
  const match=captureMatcher({games,sessions:[session]});
  for (const name of ['Risk of Rain 2 2025.03.10 - 14.00.05.03.DVR.mp4','Risk of Rain 2 Screenshot 2025.03.10 - 14.00.05.03.png',
    'Risk of Rain 2 3_10_2025 2_00_05 PM.png','Risk of Rain 2 3_10_2025 2_00_05\u202fPM.png','Risk of Rain 2_20250310140005.webm','Risk of Rain 2-2025_03_10-14_00_05.png']) {
    assert.equal(match(name,time).automatic,2,name);
  }
  assert.equal(parseCapture('Risk of Rain 2 2025.03.10 - 14.00.05.03.DVR.mp4').time,time);
  for (const name of ['2025031014000500-0123456789ABCDEF0123456789ABCDEF.jpg','2025031014000500_c.jpg','2025031014000500.mp4']) {
    const parsed=parseCapture(name);
    assert.equal(parsed.time,time,name);
    assert.equal(parsed.name,'',name);
    const found=match('Nintendo/Album/2025/03/10/'+name,1);
    assert.equal(found.automatic,2,name);
    assert.equal(found.suggestions[0].reason,'session',name);
  }
  assert.equal(parseCapture('2025023014000500_c.jpg').time,null);
});

test('a game page gets its own newest captures, and nothing for a hidden or unknown game',async t=>{
  const root=folder(t);
  for (let i=0;i<14;i++) {
    const file=join(root,`Halo 2026-03-${String(i+1).padStart(2,'0')} 20-00-00.png`);
    writeFileSync(file,'x'.repeat(i+1));
  }
  writeFileSync(join(root,'Halo 2026-04-01 20-00-00.mp4'),'clip');
  writeFileSync(join(root,'IMG_0001.png'),'loose');
  const h=app(t,root);
  const halo=await h.add('Halo'), forza=await h.add('Forza');
  const mine=await h.ok('/captures/game/'+halo);
  assert.equal(mine.configured,true);
  assert.equal(mine.total,15);
  assert.equal(mine.items.length,12);
  assert.deepEqual(Object.keys(mine.items[0]).sort(),['id','name','time','video']);
  assert.equal(mine.items[0].name,'Halo 2026-04-01 20-00-00.mp4');
  assert.equal(mine.items[0].video,true);
  assert.ok(mine.items.every((f,i,all)=>!i || all[i-1].time>=f.time),'newest first');
  assert.equal((await h.call('/captures/media/'+mine.items[1].id)).status,200);
  assert.deepEqual(await h.ok('/captures/game/'+forza),{configured:true,total:0,items:[]});
  // a choice made on the Captures page shows on the game's page at once
  const page=await h.ok('/captures');
  assert.equal(page.games.find(g=>g.id===halo).cover,null);
  const loose=page.items.find(f=>f.name==='IMG_0001.png');
  await h.ok('/captures/assign',{ids:[loose.id],versions:[loose.version],game:page.games.find(g=>g.id===forza)});
  assert.deepEqual((await h.ok('/captures/game/'+forza)).items.map(f=>f.name),['IMG_0001.png']);
  h.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(forza);
  assert.equal((await h.call('/captures/game/'+forza)).status,404);
  for (const bad of ['0','999999','abc','1.5','-1',String(2**60),'1e0','0x1','%201','01']) assert.equal((await h.call('/captures/game/'+bad)).status,404,bad);
});

test('a game page asks quietly when no folder is set or the folder has gone',async t=>{
  const none=app(t,'');
  const id=await none.add('Halo');
  assert.deepEqual(await none.ok('/captures/game/'+id),{configured:false});
  const root=folder(t);
  writeFileSync(join(root,'Halo.png'),'x');
  const h=app(t,root);
  const halo=await h.add('Halo');
  assert.equal((await h.ok('/captures/game/'+halo)).total,1);
  rmSync(root,{recursive:true,force:true});
  const gone=await h.call('/captures/game/'+halo);
  assert.equal(gone.status,200);
  assert.equal(gone.body.configured,true);
});

test('the compact history gives the same suggestions as the full one, play for play',async t=>{
  const h=app(t);
  let seed=7;
  const rnd=n=>{ seed=(seed*1103515245+12345)%2147483648; return seed%n; };
  const hourMs=3600000, base=Date.UTC(2025,0,1);
  const ids=[];
  for (let i=0;i<12;i++) ids.push(await h.add('Game '+i));
  const entry=h.db.prepare('SELECT id FROM entries WHERE game_id=? LIMIT 1');
  const put=h.db.prepare('INSERT INTO sessions (entry_id,kind,source,confidence,started_at,ended_at,window_start,window_end,minutes,basis,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,1)');
  for (let i=0;i<600;i++) {
    const start=base+rnd(24*60)*hourMs/6, long=[1,2,5,25,27,0][rnd(6)]*hourMs+rnd(3)*60000, end=start+long;
    const shape=rnd(5);
    put.run(entry.get(ids[rnd(ids.length)]).id,['play','play','estimate'][rnd(3)],['manual','sync','sync'][rnd(3)],['exact','window','pinned'][rnd(3)],
      shape<3 ? start : shape===3 ? null : 0, shape<3 ? end : null, shape<2 ? null : start, shape<2 ? null : end,
      [0,5,60][rnd(3)],['steam-day',null,'x'][rnd(3)]);
  }
  const full=captureCatalog(h.db,{copies:true}), compact=captureCatalog(h.db,{copies:true,spans:true});
  assert.equal(compact.sessions,undefined);
  assert.deepEqual(compact.games,full.games);
  assert.equal(compact.partial,full.partial);
  const a=captureMatcher(full), b=captureMatcher(compact);
  // (and against the plainest reading of the rule: every play that holds the moment)
  const plain=time=>full.sessions.filter(s=>{
    const precise=s.start!=null && s.end!=null, from=precise ? s.start : s.from, to=precise ? s.end : s.to;
    return Number.isSafeInteger(from) && Number.isSafeInteger(to) && from>0 && to>from && to-from<=26*hourMs && time>=from && time<to;
  }).map(s=>s.game);
  let seen=0;
  for (let i=0;i<3000;i++) {
    const time=base-2*hourMs+rnd(24*60+300)*hourMs/6+rnd(2);
    const one=a('IMG_'+i+'.png',time), two=b('IMG_'+i+'.png',time);
    assert.deepEqual(two,one);
    // (a game played near the moment but not at it comes besides, and says so)
    const held=new Set(plain(time)), given=new Set(one.suggestions.map(s=>s.id));
    for (const id of held) assert.ok(given.has(id));
    for (const s of one.suggestions) assert.ok(held.has(s.id) || s.reason==='near');
    seen+=one.suggestions.length;
  }
  assert.ok(seen>1000,'the moments fell inside plays: '+seen);
});

test('a name dated past tomorrow keeps its title and gives up its time',()=>{
  const match=captureMatcher({games,sessions:[]});
  const modified=Date.UTC(2026,0,5,12);
  const year=new Date().getFullYear()+2;
  const ahead=match(`Risk of Rain 2 ${year}-05-05 10-00-00.png`,modified);
  assert.equal(ahead.automatic,2);
  assert.equal(ahead.time,modified);
  assert.equal(ahead.timeSource,'modified');
  const soon=new Date(Date.now()+3600000), pad=n=>String(n).padStart(2,'0');
  const near=match(`Risk of Rain 2 ${soon.getFullYear()}-${pad(soon.getMonth()+1)}-${pad(soon.getDate())} ${pad(soon.getHours())}-${pad(soon.getMinutes())}-${pad(soon.getSeconds())}.png`,modified);
  assert.equal(near.timeSource,'filename'); // (a clock an hour ahead, or another time zone, is still believed)
});

test('a grid gets a PNG screenshot cut down by the server, and any other file as it is',async t=>{
  const root=folder(t);
  // a 1000 x 600 PNG of plain rows (filter 0), and files that are not PNGs whatever they say
  const w=1000,h=600,raw=Buffer.alloc(h*(w*3+1));
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) raw.set([x&255,y&255,(x+y)&255],y*(w*3+1)+1+x*3);
  const {deflateSync,crc32}=await import('node:zlib');
  const part=(type,data)=>{ const b=Buffer.alloc(data.length+12); b.writeUInt32BE(data.length,0); b.write(type,4,'latin1'); data.copy(b,8); b.writeUInt32BE(crc32(b.subarray(4,8+data.length)),8+data.length); return b; };
  const head=Buffer.alloc(13); head.writeUInt32BE(w,0); head.writeUInt32BE(h,4); head[8]=8; head[9]=2;
  const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),part('IHDR',head),part('IDAT',deflateSync(raw)),part('IEND',Buffer.alloc(0))]);
  writeFileSync(join(root,'Halo big.png'),png);
  writeFileSync(join(root,'Halo fake.png'),'this is not a picture at all');
  writeFileSync(join(root,'Halo photo.jpg'),'jpeg bytes');
  writeFileSync(join(root,'Halo clip.mp4'),'clip bytes');
  const h1=app(t,root);
  const {items}=await h1.ok('/captures');
  const of=name=>items.find(f=>f.name===name).id;
  const raw1=async(path,headers={})=>{
    const req={url:'/api/v1'+path,method:'GET',socket:{remoteAddress:'127.0.0.1'},headers:{host:'localhost',...headers},async *[Symbol.asyncIterator]() {}};
    let status; const chunks=[], out={};
    const res=new Writable({write(chunk,enc,cb){chunks.push(chunk);cb();}});
    res.setHeader=(k,v)=>{out[k.toLowerCase()]=v;}; res.getHeader=k=>out[k.toLowerCase()];
    res.writeHead=(s,hd={})=>{status=s; for (const [k,v] of Object.entries(hd)) res.setHeader(k,v);};
    await h1.handler(req,res); await finished(res);
    return {status,body:Buffer.concat(chunks),headers:out};
  };
  const small=await raw1('/captures/thumb/'+of('Halo big.png'));
  assert.equal(small.status,200);
  assert.equal(small.headers['content-type'],'image/png');
  assert.equal(small.headers['x-content-type-options'],'nosniff');
  assert.deepEqual([small.body.readUInt32BE(16),small.body.readUInt32BE(20)],[480,288]);
  assert.ok(small.body.length<png.length/2);
  assert.equal(Number(small.headers['content-length']),small.body.length);
  assert.ok(small.body.equals((await raw1('/captures/thumb/'+of('Halo big.png'))).body),'the same picture the second time');
  assert.ok(png.equals((await raw1('/captures/media/'+of('Halo big.png'))).body),'the viewer still gets the file');
  assert.equal((await raw1('/captures/thumb/'+of('Halo fake.png'))).body.toString(),'this is not a picture at all');
  assert.equal((await raw1('/captures/thumb/'+of('Halo photo.jpg'))).body.toString(),'jpeg bytes');
  assert.equal((await raw1('/captures/thumb/'+of('Halo photo.jpg'))).headers['content-type'],'image/jpeg');
  const clip=await raw1('/captures/thumb/'+of('Halo clip.mp4'),{range:'bytes=0-3'});
  assert.equal(clip.status,206);
  assert.equal(clip.body.toString(),'clip');
  assert.equal((await raw1('/captures/thumb/'+'0'.repeat(64))).status,404);
  assert.equal((await raw1('/captures/thumb/'+of('Halo big.png'),{'sec-fetch-site':'cross-site'})).status,403);
  // the file changes behind the list: no stale small picture of what was there
  writeFileSync(join(root,'Halo big.png'),Buffer.concat([png,Buffer.from('x')]));
  const h2=app(t,root);
  assert.ok((await h2.ok('/captures')).items.every(f=>f.id!==of('Halo big.png')));
  rmSync(join(root,'Halo big.png'));
  assert.equal((await raw1('/captures/thumb/'+of('Halo big.png'))).status,404,'gone with its file');
});

test('a choice made by hand follows its capture when the file is moved or renamed in the folder',async t=>{
  const root=folder(t);
  writeFileSync(join(root,'2025031014000500-0123456789ABCDEF0123456789ABCDEF.jpg'),'zelda picture');
  writeFileSync(join(root,'IMG_0001.jpg'),'other picture');
  writeFileSync(join(root,'IMG_0002.jpg'),'a third one!!'); // (the first picture's size, another picture)
  const h=app(t,root);
  const zelda=await h.add('Zelda'), mario=await h.add('Mario');
  let page=await h.ok('/captures');
  const at=name=>page.items.find(f=>f.name===name);
  const pick=async(name,id)=>h.ok('/captures/assign',{ids:[at(name).id],versions:[at(name).version],game:page.games.find(g=>g.id===id)});
  await pick('2025031014000500-0123456789ABCDEF0123456789ABCDEF.jpg',zelda);
  await pick('IMG_0001.jpg',mario);
  // into an album of its own, under another name
  mkdirSync(join(root,'Switch','2025'),{recursive:true});
  renameSync(join(root,'2025031014000500-0123456789ABCDEF0123456789ABCDEF.jpg'),join(root,'Switch','2025','hyrule.jpg'));
  page=await h.ok('/captures');
  assert.equal(at('hyrule.jpg').assigned,zelda);
  assert.equal(at('hyrule.jpg').manual,true);
  assert.equal(at('IMG_0001.jpg').assigned,mario);
  assert.equal(at('IMG_0002.jpg').manual,false); // (same size as the moved one, not its content)
  assert.equal(Object.keys(h.db.prepare("SELECT value FROM settings WHERE key='capture_links_v1'").get() ? JSON.parse(h.db.prepare("SELECT value FROM settings WHERE key='capture_links_v1'").get().value) : {}).length,2);
  // the moved file can be changed again, and reset, like any other
  const again=await h.ok('/captures/assign',{ids:[at('hyrule.jpg').id],versions:[at('hyrule.jpg').version],game:page.games.find(g=>g.id===mario)});
  await h.ok('/captures/assign',{ids:[at('hyrule.jpg').id],versions:again.versions,reset:true});
  // touched (a new date, the same picture): still Mario's
  const later=new Date(Date.now()-5000);
  utimesSync(join(root,'IMG_0001.jpg'),later,later);
  page=await h.ok('/captures');
  assert.equal(at('IMG_0001.jpg').assigned,mario);
});

test('a copy of a matched capture, or two files with its content, takes no choice by itself',async t=>{
  const root=folder(t);
  writeFileSync(join(root,'IMG_0001.jpg'),'one picture');
  const h=app(t,root);
  const mario=await h.add('Mario');
  let page=await h.ok('/captures');
  await h.ok('/captures/assign',{ids:[page.items[0].id],versions:[page.items[0].version],game:page.games.find(g=>g.id===mario)});
  copyFileSync(join(root,'IMG_0001.jpg'),join(root,'copy.jpg'));
  page=await h.ok('/captures');
  assert.equal(page.items.find(f=>f.name==='IMG_0001.jpg').assigned,mario);
  assert.equal(page.items.find(f=>f.name==='copy.jpg').manual,false);
  // the original goes, two files with its content stay: nobody can say which one was meant
  copyFileSync(join(root,'IMG_0001.jpg'),join(root,'copy 2.jpg'));
  rmSync(join(root,'IMG_0001.jpg'));
  page=await h.ok('/captures');
  assert.ok(page.items.every(f=>!f.manual));
});

test('files no browser shows are counted by kind, and a hard-linked file is reported as skipped',async t=>{
  const root=folder(t);
  for (const name of ['Replay 2025-03-10 14-00-05.mkv','b.MKV','Halo.jxr','notes.txt','Halo.avif','Halo.gif','Halo.png']) writeFileSync(join(root,name),'x');
  const {linkSync}=await import('node:fs');
  linkSync(join(root,'Halo.png'),join(root,'twin.png'));
  const h=app(t,root);
  const page=await h.ok('/captures');
  assert.deepEqual(page.unsupported,[{ext:'.mkv',count:2},{ext:'.jxr',count:1}]);
  assert.deepEqual(page.items.map(f=>f.name).sort(),['Halo.avif','Halo.gif']);
  assert.equal(page.skipped,2); // (both names of the linked picture)
});

test('a capture named for a hidden game is not asked about, and is asked about again once the game is shown',async t=>{
  const root=folder(t);
  writeFileSync(join(root,'Zelda 2025-03-10 14-00-05.png'),'zelda picture');
  writeFileSync(join(root,'Mario 2025-03-10 14-00-05.png'),'mario picture!');
  writeFileSync(join(root,'IMG_0001.png'),'nobody knows');
  const h=app(t,root);
  const zelda=await h.add('Zelda'), mario=await h.add('Mario');
  h.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(zelda);
  let page=await h.ok('/captures?refresh=1');
  const at=name=>page.items.find(f=>f.name===name);
  // (the hidden game is offered nowhere: not as the match, not as a suggestion, not in the list of games)
  assert.deepEqual([at('Zelda 2025-03-10 14-00-05.png').assigned,at('Zelda 2025-03-10 14-00-05.png').hidden,at('Zelda 2025-03-10 14-00-05.png').suggestions],[null,true,[]]);
  assert.deepEqual(page.games.map(g=>g.id),[mario]);
  assert.deepEqual([at('Mario 2025-03-10 14-00-05.png').assigned,at('Mario 2025-03-10 14-00-05.png').hidden],[mario,false]);
  assert.equal(at('IMG_0001.png').hidden,false); // (a name that says nothing still needs a look)
  // it can still be given to a game that is shown, and is then that game's
  await h.ok('/captures/assign',{ids:[at('Zelda 2025-03-10 14-00-05.png').id],versions:[at('Zelda 2025-03-10 14-00-05.png').version],game:page.games[0]});
  page=await h.ok('/captures');
  assert.deepEqual([at('Zelda 2025-03-10 14-00-05.png').assigned,at('Zelda 2025-03-10 14-00-05.png').hidden],[mario,false]);
  await h.ok('/captures/assign',{ids:[at('Zelda 2025-03-10 14-00-05.png').id],versions:[at('Zelda 2025-03-10 14-00-05.png').version],reset:true});
  h.db.prepare('UPDATE games SET hidden=0 WHERE id=?').run(zelda);
  page=await h.ok('/captures?refresh=1');
  assert.deepEqual([at('Zelda 2025-03-10 14-00-05.png').assigned,at('Zelda 2025-03-10 14-00-05.png').hidden],[zelda,false]);
});

test('RetroArch, Ubisoft Connect and AMD file names give their title and their time',()=>{
  const list=[...games,{id:4,title:'DOOM (2016)',aliases:[],steamIDs:[]},{id:5,title:'DOOM',aliases:[],steamIDs:[]},{id:6,title:'Anno 1800',aliases:[],steamIDs:[]},{id:7,title:'2048',aliases:[],steamIDs:[]}];
  const match=captureMatcher({games:list,sessions:[]});
  const minute=new Date(2025,2,10,14,0,0).getTime();
  for (const [name,game,at] of [
    ['Risk of Rain 2 (USA, Europe)-250310-140005.png',2,time], ['Risk of Rain 2-250310-140005.png',2,time], ['Risk of Rain 2 (USA) (Rev 1) [!]-250310-140005.png',2,time],
    // (a year in brackets is part of a title, a cartridge's tag is not)
    ['DOOM (2016) (Europe)-250310-140005.png',4,time], ['DOOM (USA)-250310-140005.png',5,time],
    ['Risk of Rain 22025-3-10-14-0-5.jpg',2,time], ['Pokémon™2025-3-10-14-0-5.jpg',3,time], ['Anno 18002025-3-10-14-0-5.jpg',6,time], ['20482025-3-10-14-0-5.jpg',7,time],
    ['Risk of Rain 2_2025.03.10-14.00.mp4',2,minute], ['Risk of Rain 2_2025.03.10-14.00_1.mp4',2,minute], ['Risk of Rain 2_2025.03.10-14.00.05.png',2,time],
  ]) {
    const found=match(name,1);
    assert.equal(found.automatic,game,name);
    assert.equal(found.time,at,name);
    assert.equal(found.timeSource,'filename',name);
  }
  // a date that is none leaves the name as it is: no title is cut out of it, and the file's own time counts
  for (const name of ['Risk of Rain 2-251310-140005.png','Risk of Rain 22025-13-10-14-0-5.jpg','Risk of Rain 2_2025.03.10-25.00.mp4']) {
    const found=match(name,7);
    assert.equal(found.automatic,null,name);
    assert.equal(found.time,7,name);
  }
  // a copy of one still asks, as any copy does
  assert.equal(match('Risk of Rain 2 (USA)-250310-140005 (1).png',1).automatic,2);
  assert.equal(match('Risk of Rain (2)-250310-140005.png',1).automatic,null);
});

const at=(iso)=>new Date(iso).getTime();
const named=ms=>{ const d=new Date(ms), n=x=>String(x).padStart(2,'0');
  return `${d.getFullYear()}${n(d.getMonth()+1)}${n(d.getDate())}${n(d.getHours())}${n(d.getMinutes())}${n(d.getSeconds())}_1.png`; };
test('an achievement earned within five minutes names a capture without a name, unless another game was near',()=>{
  const t=at('2024-05-04T20:11:07');
  const one=captureMatcher({games,sessions:[],moments:[{game:2,at:String(t)},{game:1,at:String(t-9*3600000)}]});
  assert.equal(one(named(t+4*60000)).automatic,2);
  assert.equal(one(named(t+6*60000)).automatic,null);
  assert.equal(one(named(t+6*60000)).likely,2);
  assert.equal(one(named(t+4*3600000)).likely,null);
  assert.deepEqual(one(named(t+4*3600000)).suggestions.map(s=>[s.id,s.reason]),[[2,'near']]);
  assert.equal(one(named(t+13*3600000)).suggestions.length,0);
  assert.equal(one('IMG_1.png',t).automatic,null);
  assert.equal(one('IMG_1.png',t).likely,null);
  const two=captureMatcher({games,sessions:[],moments:[{game:2,at:String(t)},{game:1,at:String(t+50*60000)}]});
  assert.equal(two(named(t+60000)).automatic,null);
  assert.equal(two(named(t+60000)).likely,2);
  // a sign of play that may be only when an app looked suggests, and never decides
  const loose=captureMatcher({games,sessions:[],moments:[{game:2,about:String(t)}]});
  assert.equal(loose(named(t)).automatic,null);
  assert.equal(loose(named(t)).likely,2);
  // a date without a time is no moment
  const noon=at('2024-05-04T12:00:00');
  assert.equal(captureMatcher({games,sessions:[],moments:[{game:2,at:String(noon)}]})(named(noon)).suggestions.length,0);
});
test('the time settles a title two games share, and an edition the library names more simply',()=>{
  const t=at('2024-05-04T20:11:07'), twin={...games[0],id:45,title:'Risk of Rain'};
  const file=name=>name+' '+named(t+60000).replace('_1','');
  const match=captureMatcher({games:[...games,twin],sessions:[],moments:[{game:45,at:String(t)}]});
  assert.equal(match(file('Risk of Rain')).automatic,45);
  assert.equal(match('Risk of Rain.png',t).automatic,null);
  const deluxe=match(file('Risk of Rain 2 Deluxe Edition'));
  assert.equal(deluxe.automatic,null);
  assert.deepEqual(deluxe.suggestions.map(s=>[s.id,s.reason]),[[45,'near'],[2,'similar']]);
  const right=captureMatcher({games,sessions:[],moments:[{game:2,at:String(t)}]});
  assert.equal(right(file('Risk of Rain 2 Deluxe Edition')).automatic,2);
  assert.equal(right('Risk of Rain 2 Deluxe Edition.png',1).automatic,null);
  assert.equal(right('Risk of Rain 2 Deluxe Edition.png',1).likely,2);
  assert.equal(right('Some Other Game '+named(t)).automatic,null);
});
test('achievement times and dated captures reach the matcher, without excluded copies or hidden games',async t=>{
  const h=app(t), seen=await h.add('Halo'), hidden=await h.add('Secret');
  const entry=id=>h.db.prepare('SELECT id FROM entries WHERE game_id=?').get(id).id;
  const put=h.db.prepare("INSERT INTO achievements(entry_id,ach_id,name,unlocked,unlocked_at,first_seen_at,updated_at) VALUES(?,?,'x',1,?,1,1)");
  put.run(entry(seen),'a',1700000001000); put.run(entry(seen),'b',1700000001000); put.run(entry(hidden),'a',1700000002000);
  h.db.prepare("UPDATE entries SET hist=? WHERE id=?").run(JSON.stringify({anchors:[1700000001000,1700000003000]}),entry(seen));
  h.db.prepare('UPDATE games SET hidden=1 WHERE id=?').run(hidden);
  const all=(await h.ok('/captures/library')).moments;
  assert.deepEqual(all,[{game:seen,at:'1700000001000'},{game:seen,about:'1700000003000'}]);
  assert.equal((await h.ok('/captures/library?scope=games')).moments,undefined);
  assert.deepEqual(captureCatalog(h.db,{spans:true}).moments,all);
});
// a row of captures as the folder's list holds them: [minutes, name, the game it was given by hand]
function row(match,t,list) {
  const items=list.map(([min,name,game])=>{ const file=name===null ? named(t+min*60000) : name+' '+named(t+min*60000).replace('_1',''), p=match(file,1);
    return {...p,assigned:game===undefined ? p.automatic : game,manual:game!==undefined,dismissed:game===null}; });
  besideCaptures(items);
  return items.map(f=>f.assigned ?? (f.likely ? 'maybe '+f.likely : null));
}
test('conflicting games at a neighboring time cannot choose a capture by file order',()=>{
  const t=at('2024-05-04T20:11:07');
  const none=captureMatcher({games,sessions:[],moments:[]});
  for(const time of [-1,0,1]) {
    for(const order of [[1,2],[2,1],[1,2,1]]) {
      const conflict=order.map(id=>[time,null,id]);
      for(const extra of [[],[[-time,null,1]]]) {
        assert.equal(row(none,t,[...conflict,...extra,[0,null]]).at(-1),null);
      }
    }
    assert.equal(row(none,t,[[time,null,1],[time,null,1],[-time,null,1],[0,null]]).at(-1),1);
  }
  assert.equal(row(none,t,[[-121,null,1],[-121,null,2],[0,null],[1,null,1]])[2],'maybe 1');
});
test('a capture between two others of one game is of that game, and beside one it probably is',()=>{
  const t=at('2024-05-04T20:11:07'), hades={id:7,title:'Hades',aliases:[],steamIDs:[]}, all=[...games,hades];
  const none=captureMatcher({games:all,sessions:[],moments:[]});
  assert.deepEqual(row(none,t,[[0,'Hades'],[20,null],[45,'Hades']]),[7,7,7]);
  assert.deepEqual(row(none,t,[[0,'Hades'],[31,null],[45,'Hades']]),[7,'maybe 7',7]);
  assert.deepEqual(row(none,t,[[0,'Hades'],[119,null],[122,null]]),[7,'maybe 7',null]);
  assert.deepEqual(row(none,t,[[-30,null],[0,'Hades']]),['maybe 7',7]);
  // between two games it says nothing
  assert.deepEqual(row(none,t,[[0,'Hades'],[5,null],[10,'Risk of Rain 2']]),[7,null,2]);
  // your own choice counts, a capture you left without a game does not, and neither is changed
  assert.deepEqual(row(none,t,[[0,null,7],[5,null],[9,null,null],[10,null,7]]),[7,7,null,7]);
  assert.deepEqual(row(none,t,[[0,null,null],[5,null]]),[null,null]);
  // in the same second: with it when all agree, not when two differ
  assert.deepEqual(row(none,t,[[0,'Hades'],[0,null]]),[7,7]);
  assert.deepEqual(row(none,t,[[0,'Hades'],[0,null],[0,'Risk of Rain 2']]),[7,null,2]);
  // a name that fits two games is settled by its neighbours, one that says another title is not
  const twins=captureMatcher({games:[...all,{...hades,id:8}],sessions:[],moments:[]});
  assert.deepEqual(row(twins,t,[[0,null,8],[5,'Hades'],[10,null,8]]),[8,8,8]);
  assert.deepEqual(row(none,t,[[0,'Hades'],[5,'Some Other Game'],[10,'Hades']]),[7,null,7]);
  assert.deepEqual(row(none,t,[[0,'Hades'],[5,'Risk of Rain 2 (1)'],[10,'Hades']]),[7,null,7]);
  // a game touched in between, or tracked then, speaks against it
  const other=captureMatcher({games:all,sessions:[],moments:[{game:2,at:String(t+8*60000)}]});
  assert.deepEqual(row(other,t,[[0,null,7],[2,null],[10,null,7]]),[7,'maybe 7',7]);
  const tracked=captureMatcher({games:all,moments:[],sessions:[{game:2,kind:'play',confidence:'exact',start:t-60000,end:t+3600000,minutes:60}]});
  assert.deepEqual(row(tracked,t,[[0,null,7],[5,null],[10,null,7]]),[7,2,7]);
  // a modified time is when a file was copied: it neither helps nor is helped
  const items=[{...none('Hades.png',t),assigned:7},{...none('IMG_1.png',t+60000),assigned:null},{...none(named(t+60000),1),assigned:null}];
  besideCaptures(items);
  assert.deepEqual(items.map(f=>f.assigned ?? f.likely),[7,null,null]);
});
test('two people playing at once: no game is named when two fit equally, and the close one is only suggested',()=>{
  const t=at('2024-05-04T20:11:07');
  const match=captureMatcher({games,sessions:[],moments:[{game:1,at:String(t-50*60000)},{game:2,at:String(t+55*60000)}]});
  const torn=match(named(t));
  assert.deepEqual([torn.automatic,torn.likely,torn.suggestions.map(s=>s.id)],[null,null,[1,2]]);
  const session=(game)=>({game,kind:'play',confidence:'exact',start:t-600000,end:t+3600000,minutes:70});
  const both=captureMatcher({games,moments:[],sessions:[session(1),session(2)]})(named(t));
  assert.deepEqual([both.automatic,both.likely,both.suggestions.map(s=>s.reason)],[null,null,['session','session']]);
  // the same game on two accounts is one game
  assert.equal(captureMatcher({games,moments:[],sessions:[session(1),session(1)]})(named(t)).automatic,1);
});
test('an answer settles the captures around it the next time the folder is listed',async t=>{
  const root=folder(t), h=app(t,root), hades=await h.add('Hades');
  const start=at('2024-05-04T20:11:07'), files=[0,10,20,100].map(m=>named(start+m*60000));
  files.forEach((name,i)=>writeFileSync(join(root,name),'x'.repeat(i+1)));
  const list=async()=>(await h.ok('/captures?again=1')).items.sort((a,b)=>a.time-b.time);
  const first=await h.ok('/captures'), game=first.games.find(g=>g.id===hades), pick=[first.items.find(f=>f.name===files[0]),first.items.find(f=>f.name===files[2])];
  assert.equal(first.items.some(f=>f.assigned || 'open' in f),false);
  await h.ok('/captures/assign',{ids:pick.map(f=>f.id),versions:pick.map(f=>f.version),game});
  let now=await list();
  assert.deepEqual(now.map(f=>[f.assigned,f.likely,f.manual]),[[hades,null,true],[hades,null,false],[hades,null,true],[null,hades,false]]);
  assert.equal((await h.ok('/captures/game/'+hades)).total,3);
  // taking one answer back takes back what followed from it
  await h.ok('/captures/assign',{ids:[now[2].id],versions:[now[2].version],reset:true});
  now=await list();
  assert.deepEqual(now.map(f=>[f.assigned,f.likely]),[[hades,null],[null,hades],[null,hades],[null,hades]]);
});
