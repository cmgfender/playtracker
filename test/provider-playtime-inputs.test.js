import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlayHistory } from '../src/providers/nintendo.js';
import { parseDuration, psn } from '../src/providers/psn.js';
import { steam } from '../src/providers/steam.js';
import { xbox, batchMinutes, findMinutesPlayed } from '../src/providers/xbox.js';
import { listedDays } from '../src/services/sync/late-days.js';

test('Nintendo daily rows may repeat, but both console generations count',()=>{
  const game={titleId:'ABC',totalPlayedMinutes:90};
  const day=(platform,totalPlayedMinutes)=>({playedDate:'2025-02-22',dailyPlayHistories:[{...game,platform,totalPlayedMinutes}]});
  const rows=[day('HAC',20),day('HAC',20),day('HAC',25),day('BEE',5)];
  for (const recentPlayHistories of [rows,rows.slice().reverse()]) {
    const [it]=parsePlayHistory({playHistories:[game],recentPlayHistories});
    assert.equal(it.playtimeMin,90);
    assert.equal(it.recentMin,30);
    assert.deepEqual(it.recentByDay,[{day:'2025-02-22',minutes:30}]);
    assert.deepEqual(listedDays(it),{'2025-02-22':30});
  }
});

test('Nintendo invalid days and missing minutes do not create evidence of play',()=>{
  const game={titleId:'A',totalPlayedMinutes:100};
  const day=(playedDate,totalPlayedMinutes)=>({playedDate,dailyPlayHistories:[{...game,totalPlayedMinutes}]});
  const [it]=parsePlayHistory({playHistories:[game],recentPlayHistories:[
    day('2025-02-29',8),day('2025-02-21',-2),day('2025-02-24',true),day('2025-02-25','30')]});
  assert.equal(it.recentMin,30);
  assert.deepEqual(listedDays(it),{'2025-02-25':30});
});

test('PlayStation distinguishes broken durations from an explicit zero and accepts fractional seconds',()=>{
  for(const bad of ['PT1.2.3S','PT.S','P1DT','PT9999999999999999999999999H', ['PT30M']])
    assert.equal(parseDuration(bad,null),null);
  for(const [value,n] of [['PT0S',0],['PT59.9S',0],['PT1M30.5S',1],['P1DT2H',1560],['PT228H56M33S',13736]])
    assert.equal(parseDuration(value,null),n);
});

test('Steam ignores invalid optional counters without dropping valid lifetime minutes',async()=>{
  const account={config:{api_key:'example',steam_id:'42'},state:{profile_at:Date.now(),steamid64:'42',steam_id_input:'42',shared_at:Date.now()}};
  const games=[{appid:7,name:'Example',playtime_forever:212,playtime_2weeks:-10,playtime_windows_forever:'n/a',playtime_deck_forever:'31',playtime_linux_forever:true,rtime_last_played:'Infinity'}];
  const {items:[it]}=await steam.fetchLibrary(account,{http:async()=>({response:{games}})});
  assert.equal(it.playtimeMin,212);
  assert.equal(it.recentMin,null, 'a malformed counter cannot put all play before the last two weeks');
  assert.equal(it.lastPlayedAt,null);
  assert.deepEqual(it.devices,{windows:0,linux:0,deck:31,mac:0,offline:0});
});

test('Xbox reads nested minutes for their title only and rechecks contradictory groups separately',()=>{
  const stat=(value,titleid)=>({name:'MinutesPlayed',value,titleid});
  const group=(titleid,stats)=>({name:'Hero',titleid,stats});
  const r=[group('101',[stat(38)]),group('102',[stat(79,'103')]),group('104',[stat(13,'104')])];
  const found=batchMinutes(r,['101','102','103','104']);
  assert.equal(found.get('101'),38);
  assert.equal(found.get('104'),13);
  assert.equal(found.has('102'),false);
  assert.equal(found.has('103'),false);
  assert.equal(findMinutesPlayed(r[0],null,'101'),38);
  assert.equal(batchMinutes([group('101',[stat(0),stat(3)]),r[2]],['101','104']).has('101'),false);
});

test('Steam distinguishes an omitted zero from an unreadable counter for splitting a long gap',async()=>{
  const account={config:{api_key:'example',steam_id:'42'},state:{profile_at:Date.now(),steamid64:'42',steam_id_input:'42',shared_at:Date.now()}};
  const games=[undefined,0,'0',true,'broken',null,15].map((n,i)=>({appid:i+10,name:'Game '+i,playtime_forever:165,...(n===undefined?{}:{playtime_2weeks:n})}));
  const {items}=await steam.fetchLibrary(account,{http:async()=>({response:{games}})});
  assert.deepEqual(items.map(it=>it.recentMin),[0,0,0,null,null,null,15]);
});

test('a repeated PlayStation title with one missing duration still yields one complete reading',async()=>{
  const account={state:{access_token:'fixture',access_expires_at:Date.now()+600000}};
  const game=(titleId,playDuration)=>({titleId,playDuration,name:titleId});
  const provider={...psn,olderGames:async()=>[]};
  for(const durations of [[undefined,'PT2H'],['PT2H','bad'],['PT2H','PT2H']]) {
    const pages=[{titles:[game('ONE','PT1H'),game('TWO',durations[0])],totalItemCount:3,nextOffset:2},
      {titles:[game('TWO',durations[1]),game('THREE','PT3H')],totalItemCount:3}];
    const {items}=await provider.fetchLibrary(account,{http:async()=>pages.shift()});
    assert.deepEqual(items.map(it=>it.playtimeMin),[60,120,180]);
  }
});

test('a differently cased player group cannot donate Xbox minutes to a household member',()=>{
  const row={titleId:17,name:'Hero',stats:[{name:'MinutesPlayed',value:65}]};
  for (const other of [{arrangeByField:'Xuid',arrangeByFieldId:'22'},{arrangebyfield:'xuid',arrangebyfieldid:'22'},{XUID:'22'},{xuid:'11',XUID:'22'}]) {
    const envelope={...other,groups:[row]};
    assert.equal(batchMinutes(envelope,['17'],'11'),null);
    assert.throws(()=>findMinutesPlayed(envelope,'11','17'),/different player or game/);
  }
  assert.equal(batchMinutes({arrangeByField:'Xuid',arrangeByFieldId:'11',groups:[row]},['17'],'11').get('17'),65);
});

test('Steam presence and profile use the requested player even if another player comes first',async()=>{
  const account={config:{api_key:'fixture'},state:{steamid64:'101'}};
  const person=(steamid,gameid)=>({steamid,gameid,communityvisibilitystate:3});
  const ctx=(...players)=>({http:async()=>({response:{players}})});
  const me=person('101','9'), other=person('202','10');
  for(const players of [[other,me],[me,other]]) {
    assert.equal((await steam.presence(account,ctx(...players))).playing[0].extId,'9');
  }
  for(const players of [[other],[me,person('101','11')],[person(undefined,'1'),other]]) {
    assert.equal(await steam.presence(account,ctx(...players)),null);
    assert.equal(await steam.summary(account,ctx(...players),'101'),null);
  }
  assert.equal((await steam.presence(account,ctx(person(undefined,'2')))).playing[0].extId,'2');
});

test('Xbox title history refuses a conflicting or ambiguous owner before reading games',async()=>{
  const account={config:{api_key:'fixture'},state:{xuid:'11'}};
  for(const ids of [{Xuid:'22'},{XUID:'22'},{xuid:'11',XUID:'22'},{people:[{xuid:'11'},{xuid:'22'}]},
    {xuid:'11',people:[{XUID:'22'}]}]) {
    let calls=0;
    const ctx={http:async()=>{calls++;return {content:{...ids,titles:[]},code:200};},remainingBudget:()=>0};
    await assert.rejects(()=>xbox.fetchLibrary(account,ctx),/different Xbox profile|identify one player/);
    assert.equal(calls,1);
  }
});

test('Xbox selects a single confirmed household member and refuses contradictory presence',async()=>{
  const account={config:{api_key:'fixture'},state:{xuid:'11'}};
  const person=(who,id)=>({...who,devices:[{type:'XboxOne',titles:[{id,name:'Example',placement:'Full'}]}]});
  const ctx=(...people)=>({http:async()=>({people}),remainingBudget:()=>10});
  const me=person({XUID:'11'},'19'), other=person({xuid:'22'},'20');
  const poll=(...people)=>xbox.presence(account,ctx(...people));
  assert.deepEqual((await poll(other,me)).playing.map(it=>it.extId),['19']);
  assert.equal(await xbox.owner(account,ctx(me).http),'11');
  const conflict=person({xuid:'11',Xuid:'22'},'21');
  for(const people of [[conflict],[person({xuid:'11'},'1'),me],[other]]) {
    assert.equal((await poll(...people)).unverified,true);
  }
  await assert.rejects(()=>xbox.owner(account,ctx(conflict).http),/identify one player/);
});

test('PlayStation ignores presence explicitly belonging to another account',async()=>{
  const account={state:{access_token:'fixture',access_expires_at:Date.now()+600000,account_id:'11'}};
  const basicPresence={gameTitleInfoList:[{npTitleId:'A',titleName:'Game'}]};
  const poll=data=>psn.presence(account,{http:async()=>data});
  for(const data of [{accountId:'22',basicPresence},{basicPresence:{...basicPresence,accountId:'22'}}]) {
    assert.equal((await poll(data)).unverified,true);
  }
  assert.equal((await poll({accountId:'11',basicPresence})).playing[0].extId,'A');
  assert.equal((await poll({basicPresence})).playing[0].extId,'A');
});

test('a complete Nintendo row repairs a repeated incomplete row only on its own console',()=>{
  const item=(platform,totalPlayedMinutes)=>({titleId:'A',platform,totalPlayedMinutes});
  const one=item('HAC',40), two=item('BEE',30), missing=item('HAC',null);
  for(const playHistories of [[one,missing,two],[missing,one,two],[two,missing,one]]) {
    const [it]=parsePlayHistory({playHistories});
    assert.equal(it.playtimeMin,70);
    assert.ok(!it.incompletePlaytime);
  }
  const [partial]=parsePlayHistory({playHistories:[two,missing]});
  assert.equal(partial.incompletePlaytime,true);
  assert.equal(partial.playtimeMin,30);
});
