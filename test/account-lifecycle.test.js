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
  engine.start({dbFile, scheduler: false, platforms: null});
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

import { providers } from '../src/providers/index.js';
const id='76561198000000001';
const creds={
  steam:{api_key:'a'.repeat(32),steam_id:id},xbox:{api_key:'fake-account-a'},
  nintendo:{session_token:'fixture-nintendo'},psn:{npsso:'fake-psn'},custom:{}
};
const link=(platform,config=creds[platform],status=200)=>call('/accounts',{platform,config,sync:false},status);
const remove=(a,status=200)=>call('/accounts/'+a.id,null,status,'DELETE');
const patch=(a,body,status=200)=>call('/accounts/'+a.id,body,status,'PATCH');
const report=(a,minutes,title='Old favourite',status=200)=>call('/accounts/'+a.id+'/report',{games:[{id:'same-id',title,playtime_minutes:minutes}]},status);
const sync=(a,status=200)=>call('/accounts/'+a.id+'/sync?wait=true',{},status);
const total=db=>db.prepare('SELECT COALESCE(sum(playtime_min),0) n FROM entries WHERE excluded=0').get().n;
const connected=()=>call('/accounts');
const provider=(t,p,fetchLibrary)=>{
  const original=providers[p];
  providers[p]={...original,fetchLibrary,resolveCovers:null,enrich:null,achievements:null};
  t.after(()=>{providers[p]=original;});
};
const result=(minutes,title='Only mine')=>({items:[{title,extId:'42',playtimeMin:minutes}]});

for (const platform of Object.keys(creds)) {
  for (const edit of ['none','notes','favorite','rating','status']) test(platform+' • unlink and relink three times with '+edit,async t=>{
    const db=library(t);
    provider(t,platform,async()=>{throw new Error('no network in a push test');});
    const changes={none:{},notes:{notes:'Played together'},favorite:{favorite:true},rating:{rating:8},status:{status:'beaten'}};
    const body=changes[edit];
    let a=await link(platform);
    for(let i=1;i<=3;i++){
      await report(a,60*i);
      await report(a,60*i);
      assert.equal(total(db),60*i);
      const games=(await call('/games')).items;
      assert.equal(games.length,1);
      if(edit!=='none' && i===1) await call('/games/'+games[0].id,body,200,'PATCH');
      const removed=await remove(a);
      assert.equal(removed.kept_games,i===1 && edit!=='none'?1:0);
      assert.equal(total(db),0);
      assert.deepEqual(await connected(),[]);
      for(const table of ['syncs','api_usage','sessions']) assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0,table);
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
      if(edit!=='none') {
        const saved=await call('/games/'+games[0].id);
        assert.equal(saved.minutes,0);
        assert.equal(saved[edit],body[edit]);
      } else assert.equal((await call('/games')).total,0);
      const prev=a;
      a=await link(platform);
      await remove(prev,404);
      await report(prev,600,'Late report',404);
      assert.equal((await connected()).length,1);
      assert.equal(total(db),0);
    }
  });
  test(platform+' • a manual copy and its result survive linking, syncing and removing another copy',async t=>{
    const db=library(t);
    provider(t,platform,async()=>result(99));
    const title='GoldenEye 007';
    const {game_ids:[gid]}=await call('/playthroughs/bulk',{remember:true,rows:[{title,platform:'n64',year:1997,minutes:67,status:'beaten'}]});
    const a=await link(platform);
    await report(a,40,title);
    assert.equal(total(db),107);
    if (platform!=='custom') {
      assert.equal((await call('/games/'+gid)).minutes,107,'one page holds the game on every console');
      assert.equal((await call('/games')).total,1);
    }
    await remove(a);
    assert.equal(total(db),67);
    const g=await call('/games/'+gid);
    assert.equal(g.status,'beaten');
    assert.equal(g.minutes,67);
    const b=await link(platform);
    await report(b,60,title);
    assert.equal(total(db),127);
    if (platform!=='custom') assert.equal((await call('/games/'+gid)).minutes,127);
    await remove(b);
    assert.equal(total(db),67);
    assert.equal(db.prepare('SELECT min(day) d FROM play_days').get().d>='1997-08-25',true);
  });
}

test('A Steam name, its URL and a rotated key cannot count one profile twice, even on edit',async t=>{
  library(t);
  const a=await link('steam');
  for (const steam_id of [id,'https://steamcommunity.com/profiles/'+id+'/?x=1']) {
    await link('steam',{steam_id,api_key:'b'.repeat(32)},409);
  }
  const b=await link('steam',{...creds.steam,steam_id:'SecondUser'});
  await link('steam',{...creds.steam,steam_id:'https://steamcommunity.com/id/seconduser/'},409);
  await patch(b,{config:{steam_id:id}},409);
  await patch(a,{config:{api_key:'c'.repeat(32)}});
  assert.equal((await connected()).length,2);
});

for (const platform of ['steam','psn','xbox','nintendo']) {
  test(platform+' • an old sync still in flight cannot swallow a replacement account’s first import',async t=>{
    const db=library(t);
    const gate=Promise.withResolvers(), started=Promise.withResolvers();
    let calls=0;
    provider(t,platform,async()=>{
      if (++calls===1) { started.resolve(); await gate.promise; return result(500,'Other person'); }
      return result(70);
    });
    const a=await link(platform);
    const old=sync(a,404);
    await started.promise;
    await remove(a);
    const b=await link(platform);
    const fresh=sync(b);
    gate.resolve();
    await Promise.all([old,fresh]);
    assert.equal(calls,2);
    assert.equal(total(db),70);
    assert.equal((await call('/games')).items[0].title,'Only mine');
  });
  test(platform+' • failure and retry, pause and resume, second sync has no new minutes',async t=>{
    const db=library(t);
    let calls=0;
    provider(t,platform,async()=>{
      if(++calls===2) throw new Error('Synthetic provider outage');
      return result(calls===1?30:45);
    });
    const a=await link(platform);
    await sync(a);
    await sync(a,502);
    assert.equal(total(db),30);
    await patch(a,{enabled:false});
    await patch(a,{enabled:true});
    await sync(a);
    await sync(a);
    assert.equal(total(db),45);
    assert.equal((await connected())[0].last_error,null);
  });
}

test('Upgrading a library, unlinking its last account, restarting and reconnecting never reuses the retired ID',async t=>{
  const db=library(t);
  const dbFile=db.prepare('PRAGMA database_list').get().file;
  const a=await link('custom');
  await report(a,47);
  db.prepare("DELETE FROM settings WHERE key='last_account_id'").run();
  engine.stop();
  engine.start({dbFile,scheduler:false});
  await remove(a);
  engine.stop();
  engine.start({dbFile,scheduler:false});
  const b=await link('custom');
  assert.ok(b.id>a.id);
  await report(b,91);
  await patch(a,{name:'old form'},404);
  await remove(a,404);
  await report(a,200,'Wrong player',404);
  assert.equal((await connected())[0].minutes,91);
  assert.equal(total(db),91);
  assert.equal(Object.hasOwn(await call('/settings'),'last_account_id'),false);
});

for (const platform of Object.keys(creds)) test(platform+' • separate users, same catalog ID, different totals and retries',async t=>{
  const db=library(t);
  provider(t,platform,async()=>result(31));
  const a=await link(platform);
  const config=Object.fromEntries(Object.entries(creds[platform]).map(([k,v])=>[k,k==='steam_id'?'76561198000000002':v+'2']));
  const b=await link(platform,config);
  await report(a,30);
  await report(b,100);
  await report(a,30);
  assert.equal(total(db),130);
  assert.deepEqual((await connected()).map(x=>x.minutes),[30,100]);
  await remove(a);
  const c=await link(platform);
  await report(c,31);
  assert.equal(total(db),131);
  await report(a,15,'Stale',404);
  await patch(a,{enabled:false},404);
  await sync(a,404);
  assert.deepEqual((await connected()).map(x=>x.minutes),[100,31]);
  await remove(c);
  assert.equal(total(db),100);
  await remove(b);
  assert.equal(total(db),0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('Changing Steam sign-in details cannot turn a populated library into a different person’s account',async t=>{
  const db=library(t);
  provider(t,'steam',async()=>result(157));
  const a=await link('steam');
  await sync(a);
  await patch(a,{config:{steam_id:'76561198000000003'}},409);
  await patch(a,{config:{steam_id:'https://steamcommunity.com/profiles/'+id+'/'}});
  await patch(a,{config:{api_key:'b'.repeat(32)}});
  await sync(a);
  assert.equal(total(db),157);
  assert.equal((await connected()).length,1);
});

test('A deleted account’s settings, usage and log never leak to a fresh connection',async t=>{
  const db=library(t);
  const a=await link('custom');
  await report(a,50);
  await patch(a,{name:'Old device',enabled:false});
  await report(a,90,'Late update',409);
  assert.equal(total(db),50);
  assert.equal(db.prepare('SELECT count(*) n FROM syncs').get().n,1);
  db.prepare('INSERT INTO api_usage(account_id,hour,calls,errors,rate_limited) VALUES (?,0,14,1,1)').run(a.id);
  await remove(a);
  const b=await link('custom');
  assert.notEqual(b.name,'Old device');
  assert.equal(b.enabled,true);
  assert.equal((await connected()).find(x=>x.id===b.id).minutes,0);
  assert.equal(db.prepare('SELECT count(*) n FROM api_usage').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM syncs').get().n,0);
});

for (const platform of ['steam','xbox','psn','nintendo']) {
  for (const edit of ['rename','rename and favorite','IGDB match','same name, different release']) {
    test(platform+' • relink with '+edit+' on this iPhone', async t=>{
      const db=library(t);
      provider(t,platform,async()=>result(90));
      const title='My game';
      const send=(a,id,min)=>call('/accounts/'+a.id+'/report',{games:[{id,title,playtime_minutes:min}]});
      const first=await link(platform);
      await send(first,'101',45);
      const {id}= (await call('/games')).items[0];
      if (edit.startsWith('rename')) await call('/games/'+id,{title:'This one with Dad',favorite:edit.endsWith('favorite')},200,'PATCH');
      else if (edit==='IGDB match') db.prepare("INSERT INTO game_meta(game_id,igdb_id,matched_by,locked,fetched_at) VALUES(?,731,'manual',1,?)").run(id,Date.now());
      else await call('/games/'+id,{notes:'The original'},200,'PATCH');
      await remove(first);
      assert.equal((await call('/games')).total,1,'My edits must outlive the connection');
      const second=await link(platform);
      if(edit.startsWith('same')) {
        await send(second,'202',20);
        assert.equal((await call('/games/'+id)).minutes,0,'Another release took over the saved copy');
      }
      await send(second,'101',60);
      await send(second,'101',60);
      const saved=await call('/games/'+id);
      assert.equal(saved.minutes,60);
      assert.equal(saved.title,edit.startsWith('rename')?'This one with Dad':title);
      assert.equal((await call('/games')).total,edit.startsWith('same')?2:1);
      if (edit==='IGDB match') assert.equal(db.prepare('SELECT igdb_id FROM game_meta WHERE game_id=?').get(id).igdb_id,731);
      await remove(second);
      const third=await link(platform);
      await send(third,'101',75);
      assert.equal((await call('/games/'+id)).minutes,75);
      assert.equal(total(db),75);
    });
  }
}

for (const platform of ['steam','xbox','psn','nintendo']) {
  test(platform+' • offline session plus custom title survives reconnect as one game',async t=>{
    const db=library(t);
    provider(t,platform,async()=>result(85));
    const first=await link(platform);
    await report(first,45);
    const {id}=(await call('/games')).items[0];
    await call('/games/'+id,{title:'Played with Dad'},200,'PATCH');
    await call('/sessions',{game_id:id,minutes:13,note:'On the train'});
    await remove(first);
    assert.equal(total(db),13);
    const next=await link(platform);
    await report(next,85);
    assert.equal((await call('/games')).total,1);
    assert.equal((await call('/games/'+id)).minutes,98);
    assert.equal(db.prepare("SELECT count(*) n FROM sessions WHERE note='On the train'").get().n,1);
  });
}
test('Correcting a disconnected Xbox game to N64 wins over a stale catalog link',async t=>{
  const db=library(t);
  provider(t,'xbox',async()=>result(90));
  const first=await link('xbox');
  await report(first,45,'GoldenEye 007');
  const {id}=(await call('/games')).items[0];
  await call('/games/'+id,{notes:'The original cartridge'},200,'PATCH');
  await remove(first);
  const entry=db.prepare('SELECT id FROM entries WHERE game_id=?').get(id);
  await call('/entries/'+entry.id,{played_on:'N64'},200,'PATCH');
  const next=await link('xbox');
  await report(next,90,'GoldenEye 007');
  assert.equal((await call('/games')).total,1);
  assert.equal((await call('/games/'+id)).minutes,90);
  assert.equal(JSON.parse(db.prepare('SELECT meta FROM entries WHERE id=?').get(entry.id).meta).played_on,'Nintendo 64');
});

for (const platform of ['steam','xbox','psn','nintendo']) {
  test(platform+' • same store title, distinct product IDs on first import, no group specified',async t=>{
    const db=library(t);
    provider(t,platform,async()=>result(90));
    const first=await link(platform);
    const games=[{id:'201',title:'The Adventure',playtime_minutes:120},{id:'406',title:'The Adventure',playtime_minutes:30}];
    await call('/accounts/'+first.id+'/report',{games});
    await call('/accounts/'+first.id+'/report',{games:[...games].reverse()});
    const list=await call('/games');
    assert.equal(list.total,1,'Two listings alone do not prove a different release');
    assert.equal(list.items[0].minutes,150);
    assert.equal(list.items[0].entry_count,2,'Keep both independently tracked copies');
    assert.deepEqual(db.prepare('SELECT playtime_min FROM entries ORDER BY ext_id').all().map(r=>r.playtime_min),[120,30]);
  });
}

for (const distinct of [false,true]) {
  test('PSN concept IDs • '+(distinct?'different releases sharing a name':'same edition on two generations'),async t=>{
    library(t);
    const items=[
      {extId:'CUSA00201',title:'The Adventure',playtimeMin:120,groupKey:'psn-concept:1'},
      {extId:'PPSA00406',title:'The Adventure',playtimeMin:30,groupKey:distinct?'psn-concept:2':'psn-concept:1'}
    ];
    provider(t,'psn',async()=>({items}));
    const a=await link('psn');
    await sync(a);
    items.reverse();
    await sync(a);
    const games=await call('/games');
    assert.deepEqual(games.items.map(g=>g.minutes).sort((a,b)=>a-b),distinct?[30,120]:[150]);
  });
}

for (const action of ['pause','turn off tracking','background','disconnect','change key','ordinary update']) {
  test('Current game • '+action+' after a live report',async t=>{
    const db=library(t);
    provider(t,'steam',async()=>result(90));
    const a=await link('steam');
    await report(a,90);
    const push=()=>call('/accounts/'+a.id+'/presence',{playing:[{id:'same-id',title:'Old favourite'}]});
    const current=()=>call('/now-playing');
    engine.setForeground(true);
    await push();
    assert.equal((await current()).length,1);
    switch(action) {
      case 'pause': await patch(a,{enabled:false});break;
      case 'turn off tracking': await patch(a,{config:{presence:'off'}});break;
      case 'background': engine.setForeground(false);engine.setForeground(true);break;
      case 'disconnect': await remove(a);break;
      case 'change key': await patch(a,{config:{api_key:'b'.repeat(32)}});break;
      case 'ordinary update': await patch(a,{name:'Personal'});engine.setForeground(true);break;
    }
    assert.equal((await current()).length,action==='ordinary update'?1:0);
    assert.equal(total(db),action==='disconnect'?0:90);
    if(action==='background'){
      await push();
      assert.equal((await current()).length,1);
    }
  });
}

import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';

for (const shutdown of [false,true]) {
  test('Poll already in flight • '+(shutdown?'discard on shutdown':'keep when only enrichment pauses'),async t=>{
    const db=openDb(':memory:');
    const service=new SyncService({db,settings:new Settings(db),log:{info(){},warn(){},error(){}}});
    t.after(()=>{service.stop();db.close();});
    const id=Number(db.prepare("INSERT INTO accounts(platform,name,created_at) VALUES ('steam','Me',0)").run().lastInsertRowid);
    let release;
    const pending=new Promise(resolve=>{release=resolve;});
    provider(t,'steam',async()=>result(0));
    providers.steam.presence=()=>pending;
    const poll=service.pollPresence(service.account(id));
    if (shutdown) service.stop();
    else service.stopping=true; // disable optional enrichment as the Steam suite does
    release({playing:[{extId:'620',title:'Portal 2'}]});
    await poll;
    assert.equal(service.nowPlaying().length,shutdown?0:1);
    assert.equal(db.prepare('SELECT count(*) n FROM presence').get().n,shutdown?0:1);
    assert.equal(service.presencePolls.size,0);
  });
}

for(const onDevice of [true,false]) for(const delay of [1,37,1300]){
  test('First scheduled import • '+(onDevice?'iPhone':'server')+' • clock advances '+delay+' ms while loading accounts',async t=>{
    const db=openDb(':memory:');
    const service=new SyncService({db,settings:new Settings(db),onDevice,log:{info(){},warn(){},error(){}}});
    t.after(()=>{service.stop();db.close();});
    for(let i=0;i<3;i++){
      db.prepare("INSERT INTO accounts(platform,name,created_at) VALUES ('steam',?,0)").run('Player '+i);
    }
    const calls=[];
    service.sync=async (id,trigger)=>{calls.push([id,trigger]);};
    service.start();
    service.presencePaused=onDevice;
    let now=Date.now();
    const clock=t.mock.method(Date,'now',()=>{now+=delay;return now;});
    try{await service.syncDue();}finally{clock.mock.restore();}
    assert.deepEqual(calls,[[1,'schedule'],[2,'schedule'],[3,'schedule']]);
  });
}

for (const platform of ['steam','xbox','psn','nintendo']) {
  const key=platform==='psn'?'npsso':platform==='nintendo'?'session_token':'api_key';
  for (const scenario of ['blank','partial mask','unchanged','replacement','saved placeholder']) {
    test(platform+' • repair sign-in • '+scenario, async t=>{
      const db=library(t);
      const a=await link(platform);
      const saved=()=>JSON.parse(db.prepare('SELECT config FROM accounts WHERE id=?').get(a.id).config)[key];
      const initial=saved();
      const masked=a.config[key];
      assert.ok(masked.startsWith('••••••'));
      if (scenario==='saved placeholder') {
        await remove(a);
        await link(platform,{...creds[platform],[key]:masked},400);
        assert.equal((await connected()).length,0);
        return;
      }
      const value={ blank:'   ', 'partial mask':masked+'replacement', unchanged:masked, replacement:'new-value' }[scenario];
      const invalid=scenario==='blank'||scenario==='partial mask';
      const reply=await patch(a,{name:'My account',config:{[key]:value}},invalid?400:200);
      assert.equal(saved(),scenario==='replacement'?value:initial);
      assert.equal((await connected())[0].name,invalid?a.name:'My account');
      assert.ok(!JSON.stringify(reply).includes('new-value'));
    });
  }
}

for (const direction of ['link to token','token to link','both at once','unchanged link']) {
  test('Nintendo • change sign-in method • '+direction,async t=>{
    const db=library(t);
    const oldLink='npf5c38e31cd085304b://auth#session_token_code=first&state=old';
    const newLink='npf5c38e31cd085304b://auth#session_token_code=second&state=new';
    const original=direction==='link to token'||direction==='unchanged link'?{sign_in_link:oldLink}:creds.nintendo;
    const a=await link('nintendo',original);
    db.prepare('UPDATE accounts SET state=? WHERE id=?').run(JSON.stringify({session_token:'cached'}),a.id);
    const next=direction==='both at once'?{session_token:'another',sign_in_link:newLink}
      :direction==='link to token'?{session_token:'another'}
        :direction==='unchanged link'?{}:{sign_in_link:newLink};
    await patch(a,{config:{...a.config,...next}},direction==='both at once'?400:200);
    const row=db.prepare('SELECT config,state FROM accounts WHERE id=?').get(a.id);
    const changed=direction==='link to token'||direction==='token to link';
    assert.deepEqual(JSON.parse(row.config),changed?next:original);
    assert.deepEqual(JSON.parse(row.state),changed?{}:{session_token:'cached'});
  });
}


// Opening Accounts is a snapshot. Another tab can finish a re-link or a report.
for (const platform of Object.keys(creds)) for (const action of ['save','pause','delete','new hours','ordinary sync']) {
  test(platform+' • open account sheet • '+action,async t=>{
    const db=library(t);
    provider(t,platform,async()=>{throw new Error('no network in a push test');});
    const a=await link(platform);
    await report(a,60);
    const [seen]=await connected();
    const path='/accounts/'+a.id;
    if (action==='new hours'||action==='ordinary sync') await report(a,120);
    else await patch(a,{name:'Updated elsewhere'});
    const unlink=action==='new hours'||action==='delete';
    const url=path+'?if_version='+seen.version+(unlink?'&if_removal='+seen.removal_version:'');
    const accepted=action==='ordinary sync';
    const response=await call(url,unlink?null:action==='pause'?{enabled:false}:{name:'New name'},accepted?200:409,unlink?'DELETE':'PATCH');
    const [kept]=await connected();
    assert.equal(kept.name,accepted?'New name':action==='new hours'?a.name:'Updated elsewhere');
    assert.equal(kept.enabled,true);
    assert.equal(total(db),accepted||action==='new hours'?120:60);
    assert.match(seen.version,/^[0-9a-f]{64}$/);
    assert.match(seen.removal_version,/^[0-9a-f]{64}$/);
    if (accepted) assert.equal(response.version,kept.version);
    await call(path+'?if_version='+kept.version+'&if_removal='+kept.removal_version,null,200,'DELETE');
    assert.deepEqual(await connected(),[]);
  });
}

test('Open account sheet • same masked ending, different saved key',async t=>{
  library(t);
  const a=await link('xbox',{api_key:'first-1234'});
  const change=await patch(a,{config:{api_key:'second-1234'}});
  assert.equal(a.config.api_key,change.config.api_key);
  await call('/accounts/'+a.id+'?if_version='+a.version,{config:{api_key:'third-1234'}},409,'PATCH');
  assert.notEqual(change.version,a.version);
});

for (const platform of ['xbox', 'steam', 'psn', 'custom']) {
  test(platform + ' • unlink confirmation expires when another device annotates a session without changing hours', async t => {
    const db = library(t);
    provider(t, platform, async () => { throw new Error('no network in a push test'); });
    t.mock.timers.enable({apis:['Date'], now:Date.UTC(2026, 4, 4, 12)});
    const account = await link(platform);
    await report(account, 40);
    t.mock.timers.tick(45 * 60000);
    await report(account, 75);
    const [seen] = await connected();
    const unlink = a => '/accounts/' + a.id + '?if_version=' + a.version + '&if_removal=' + a.removal_version;
    const row = db.prepare("SELECT id FROM sessions WHERE kind='play' ORDER BY id DESC").get();
    assert.ok(row, JSON.stringify(db.prepare('SELECT source, kind, minutes FROM sessions').all()));
    await call('/sessions/' + row.id, {note:'Our last co-op game'}, 200, 'PATCH');
    const [updated] = await connected();
    assert.equal(updated.minutes, seen.minutes);
    assert.equal(updated.games, seen.games);
    await call(unlink(seen), null, 409, 'DELETE');
    assert.equal(db.prepare('SELECT note FROM sessions WHERE id=?').get(row.id).note, 'Our last co-op game');
    await call(unlink(updated), null, 200, 'DELETE');
    assert.deepEqual(await connected(), []);
  });
}

test('A game note or another account’s update does not expire an unrelated unlink', async t => {
  provider(t, 'steam', async () => { throw new Error('No network in a push test'); });
  const db = library(t);
  const a = await link('custom');
  await report(a, 20);
  const [seen] = await connected();
  const gid = db.prepare('SELECT game_id FROM entries WHERE account_id=?').get(a.id).game_id;
  await call('/games/' + gid, {notes:'Keep this game'}, 200, 'PATCH');
  const b = await link('steam');
  await report(b, 45, 'Another game');
  const current = (await connected()).find(x => x.id === a.id);
  assert.equal(current.removal_version, seen.removal_version);
  await call('/accounts/' + a.id + '?if_version=' + seen.version + '&if_removal=' + seen.removal_version, null, 200, 'DELETE');
  assert.equal((await call('/games/' + gid)).notes, 'Keep this game');
  assert.deepEqual((await connected()).map(x => x.id), [b.id]);
});

test('Unlink checks notes beyond the first page of copies, including edits of equal length', async t => {
  const db = library(t);
  const a = await link('custom');
  const title = db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 1, 1)');
  const entry = db.prepare("INSERT INTO entries(game_id, account_id, title, ext_id, platform, playtime_min, first_seen_at) VALUES (?, ?, ?, ?, 'custom', 15, 1)");
  const session = db.prepare("INSERT INTO sessions(entry_id, source, minutes, created_at, note) VALUES (?, 'api', 15, 1, 'Start')");
  db.exec('BEGIN');
  let last;
  for (let i = 0; i < 257; i++) {
    const name = 'Game ' + i;
    const g = title.run(name, name.toLowerCase()).lastInsertRowid;
    const e = entry.run(g, a.id, name, String(i)).lastInsertRowid;
    last = session.run(e).lastInsertRowid;
  }
  db.exec('COMMIT');
  const [seen] = await connected();
  db.prepare("UPDATE sessions SET note='Final' WHERE id=?").run(last);
  const [changed] = await connected();
  assert.notEqual(changed.removal_version, seen.removal_version);
  await call('/accounts/' + a.id + '?if_removal=' + seen.removal_version, null, 409, 'DELETE');
  assert.equal(total(db), 257 * 15);
});

for (const work of ['library', 'covers', 'history', 'achievements']) {
  for (const close of [false, true]) {
    test('Stopping sync retires an in-flight ' + work + ' reply ' + (close ? 'after close' : 'before closing SQLite'), async t => {
      const db = openDb(':memory:');
      const errors = [];
      const service = new SyncService({ db, settings: new Settings(db), log: {
        info() {}, warn(m) { errors.push(m); }, error(m) { errors.push(m); },
      } });
      t.after(() => { service.stop(); if (db.isOpen) db.close(); });
      db.exec(`INSERT INTO accounts(id,platform,name,created_at) VALUES (1,'steam','Shared',1);
        INSERT INTO games(id,title,norm_title,created_at,updated_at) VALUES (1,'Pines','pines',1,1);
        INSERT INTO entries(id,account_id,game_id,platform,ext_id,title,playtime_min,baseline_min,first_seen_at)
          VALUES (1,1,1,'steam','42','Pines',600,600,1)`);
      if (work === 'achievements') db.exec('UPDATE entries SET enriched_at=1');
      const { promise, resolve } = Promise.withResolvers();
      let started = false;
      const delayed = async value => { started = true; await promise; return value; };
      provider(t, 'steam', () => delayed(result(900,'Pines')));
      providers.steam.enrich = () => delayed({ updates: [], state: { history: true } });
      providers.steam.achievements = () => delayed({ updates: [], state: { achievements: true } });
      providers.steam.resolveCovers = () => delayed({ covers: {}, checked: [42] });
      const task = work === 'library' ? service.sync(1) : work === 'covers' ? service.resolveCovers(1)
        : work === 'history' ? service.enrich(1) : service.refreshAchievements(service.account(1));
      assert.ok(started, 'the reply must really be in flight');
      const context = service.ctxFor(service.account(1));
      service.stop();
      if (close) db.close();
      resolve();
      if (work === 'library') await assert.rejects(task, err => err.status === 503 && err.superseded);
      else assert.equal(await task, null);
      assert.equal(context.remainingBudget(100), 0);
      assert.equal(context.getEntry('42'), undefined);
      assert.deepEqual(context.knownAchievements(1), []);
      assert.equal(context.onSteam('Pines'), false);
      context.keepState({ retired: true });
      if (!close) {
        assert.deepEqual(service.account(1).state, {});
        assert.equal(db.prepare('SELECT playtime_min FROM entries').get().playtime_min, 600);
      }
      assert.deepEqual(errors, []);
    });
  }
}

for (const reason of ['shutdown', 'changed account']) {
  test('A delayed cover retry is cancelled on ' + reason, async t => {
    const db = openDb(':memory:');
    const service = new SyncService({ db, settings: new Settings(db), log:{info(){},warn(){},error(){}} });
    t.after(() => { service.stop(); db.close(); });
    t.mock.timers.enable({apis:['setTimeout']});
    db.exec(`INSERT INTO accounts(id,platform,name,created_at) VALUES (1,'steam','My Steam',1);
      INSERT INTO games(id,title,norm_title,created_at,updated_at) VALUES (1,'Pines','pines',1,1);
      INSERT INTO entries(account_id,game_id,platform,ext_id,title,first_seen_at)
        VALUES (1,1,'steam','42','Pines',1), (1,1,'steam','43','Pines',2)`);
    let requests = 0;
    provider(t, 'steam', async () => result(0));
    providers.steam.resolveCovers = async () => { requests++; return { covers: {}, checked: [42] }; };
    assert.equal((await service.resolveCovers(1)).remaining, 1);
    if (reason === 'shutdown') service.stop();
    else service.credentialsChanged(1, 'steam');
    t.mock.timers.tick(60001);
    await Promise.resolve();
    assert.equal(requests, 1);
  });
}

test('a game kept when its service is unlinked says where it was played by name, not by a key', async (t) => {
  const db = library(t); const now = Date.now(); let n = 0;
  const names = { gamevault: 'GameVault', guildwars2: 'Guild Wars 2', chesscom: 'Chess.com', tetrio: 'TETR.IO', custom: null };
  const keep = async (platform, config = {}) => {
    const account = Number(db.prepare('INSERT INTO accounts(platform, name, enabled, config, created_at) VALUES (?, ?, 0, ?, ?)').run(platform, platform, JSON.stringify(config), now).lastInsertRowid);
    const game = Number(db.prepare('INSERT INTO games(title, norm_title, rating, created_at, updated_at) VALUES (?, ?, 8, ?, ?)').run(`Kept ${++n}`, `kept ${n}`, now, now).lastInsertRowid);
    db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at) VALUES (?, ?, ?, ?, ?, 60, ?)').run(account, game, platform, `x${n}`, `Kept ${n}`, now);
    assert.equal((await remove({ id: account })).kept_games, 1);
    return (await call(`/games/${game}`)).entries[0].played_on;
  };
  for (const [platform, name] of Object.entries(names)) assert.equal(await keep(platform), name, platform);
  assert.equal(await keep('custom', { platform_label: 'Epic' }), 'Epic');
});
