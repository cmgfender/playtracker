import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlayHistory } from '../src/providers/nintendo.js';
import { parseDuration, psn } from '../src/providers/psn.js';
import { steam } from '../src/providers/steam.js';
import { batchMinutes, findMinutesPlayed } from '../src/providers/xbox.js';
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
