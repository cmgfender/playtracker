// Where a delta's minutes land when a sync and a session overlap in time: found by the adversarial
// simulation (stress-history.test.js), each pinned here with the smallest report sequence that shows it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { computeStats, dayKey } from '../src/services/stats.js';
import { steamDays, answerWhichDays } from '../src/services/gaps.js';

process.env.TZ = 'America/New_York';
const MIN = 60_000;
const at = (d, h, m = 0) => new Date(2026, 2, d, h, m).getTime(); // March 2026, local time

function account(platform) {
  const db = openDb(':memory:');
  const settings = new Settings(db);
  settings.set({ min_session_minutes: 1 });
  const id = Number(db.prepare('INSERT INTO accounts(platform, name, created_at) VALUES (?, ?, 0)').run(platform, platform).lastInsertRowid);
  const sync = (now, items) => {
    const a = parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
    applyItems(db, a, items, { settings: settings.all(), now, initial: !a.last_sync_at });
    db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now, id);
  };
  const plays = () => db.prepare("SELECT * FROM sessions WHERE kind = 'play' ORDER BY COALESCE(started_at, window_start)").all();
  const days = () => Object.fromEntries(db.prepare('SELECT day, ROUND(SUM(minutes)) m FROM play_days WHERE estimated = 0 GROUP BY day').all().map((r) => [r.day, r.m]));
  return { db, sync, plays, days };
}

test('a platform clock running fast never makes a session end in the future', () => {
  const { sync, plays } = account('xbox');
  sync(at(10, 12), [{ extId: '1', title: 'G', playtimeMin: 100, lastPlayedAt: at(9, 20) }]);
  sync(at(10, 13), [{ extId: '1', title: 'G', playtimeMin: 100, lastPlayedAt: at(9, 20) }]);
  // playing since 13:35: Xbox counts the minutes as they are played
  sync(at(10, 14), [{ extId: '1', title: 'G', playtimeMin: 125, lastPlayedAt: at(10, 14) }]);
  // still playing; Xbox's clock is 4 minutes ahead of ours
  sync(at(10, 15), [{ extId: '1', title: 'G', playtimeMin: 185, lastPlayedAt: at(10, 15, 4) }]);
  const s = plays();
  assert.equal(s.length, 1);
  assert.equal(s[0].minutes, 85);
  assert.ok(s[0].ended_at <= at(10, 15), `ends ${new Date(s[0].ended_at).toISOString()}, after the sync`);
});

test('Steam: a session still running at a sync starts at the launch that sync saw, not after it (no day lost at midnight)', () => {
  const { sync, plays, days } = account('steam');
  sync(at(30, 13), [{ extId: '1', title: 'G', playtimeMin: 1000, lastPlayedAt: at(20, 20) }]);
  sync(at(30, 19), [{ extId: '1', title: 'G', playtimeMin: 1000, lastPlayedAt: at(20, 20) }]);
  // 01:00: launched at 22:15 last night and still playing - Steam writes the total when it closes
  sync(at(31, 1), [{ extId: '1', title: 'G', playtimeMin: 1000, lastPlayedAt: at(30, 22, 15) }]);
  // 07:00: that session (172 min, to 01:07) and another from 02:45 (81 min)
  sync(at(31, 7), [{ extId: '1', title: 'G', playtimeMin: 1253, lastPlayedAt: at(31, 2, 45) }]);
  const s = plays();
  assert.equal(s.reduce((a, x) => a + x.minutes, 0), 253);
  assert.equal(s[0].started_at, at(30, 22, 15), 'the earlier part starts at the launch seen at 01:00');
  assert.equal(s[0].confidence, 'pinned');
  assert.ok(s[0].ended_at <= at(31, 2, 40), 'and ends before the next launch');
  assert.equal(s.at(-1).started_at, at(31, 2, 45));
  assert.ok(days()[dayKey(at(30, 23))] >= 100, `March 30 keeps its late-night play: ${JSON.stringify(days())}`);
});

test('Steam: a long delta with no time before its launch is one session from the launch, not split over an earlier one', () => {
  const { sync, plays } = account('steam');
  sync(at(9, 13), [{ extId: '1', title: 'G', playtimeMin: 1000, lastPlayedAt: at(1, 20) }]);
  sync(at(10, 1), [{ extId: '1', title: 'G', playtimeMin: 1185, lastPlayedAt: at(9, 21, 34) }]);
  // launched 01:36, a sync at 01:00 before it: 249 minutes can only be that one session
  sync(at(10, 7), [{ extId: '1', title: 'G', playtimeMin: 1434, lastPlayedAt: at(10, 1, 36) }]);
  const s = plays();
  assert.equal(s.length, 2);
  assert.deepEqual([s[1].minutes, s[1].started_at, s[1].confidence], [249, at(10, 1, 36), 'pinned']);
  assert.ok(s[1].window_start >= s[0].ended_at, 'it does not overlap the session before it');
});

test('PlayStation: a report later than the usual lag puts the sitting where it ended, not in the window after it', () => {
  const { sync, plays, days } = account('psn');
  const it = (min, lp, count) => [{ extId: 'PPSA01_00', title: 'G', playtimeMin: min, lastPlayedAt: lp, playCount: count }];
  sync(at(16, 12), it(700, at(14, 22), 10));
  sync(at(16, 18), it(700, at(14, 22), 10));
  // played 22:38 - 00:01; the 01:00 report still showed nothing (a lagging or cached answer)
  sync(at(17, 1), it(700, at(14, 22), 10));
  sync(at(17, 7), it(783, at(17, 0, 1), 11));
  const s = plays();
  assert.equal(s.length, 1);
  assert.deepEqual([s[0].minutes, s[0].ended_at, s[0].started_at], [83, at(17, 0, 1), at(16, 22, 38)]);
  assert.ok(days()['2026-03-16'] >= 80, JSON.stringify(days()));
});

// A cached report can arrive after the only launch ended. A second
// clean read must give the same dates as an on-time counter.
for (const [kind, count, minutes, pin] of [
  ['cached', 11, 680, true],
  ['on time', 11, 680, true],
  ['daily', 11, 680, true],
  ['twelve hours', 11, 720, true],
  ['longer than the model allows', 11, 721, false],
  ['no count', null, 680, false],
  ['two launches', 12, 680, false],
  ['old finish', 11, 680, false],
  ['conflicting launch', 11, 680, false],
  ['previous finish', 11, 680, false],
  ['inconsistent first play', 11, 680, false],
  ['after a week', 11, 680, false],
]) {
  test('PlayStation overnight • '+kind, t => {
    const {db, sync, plays, days} = account('psn');
    t.after(() => db.close());
    const end = at(26,4,25);
    const start = end - minutes * MIN;
    const game = (total, finish, launches) => ({
      extId:'one', title:'One', playtimeMin:total, lastPlayedAt:finish, playCount:launches,
      firstPlayedAt:kind === 'inconsistent first play' ? at(25,18) : at(10,18)
    });
    const prior = game(700,kind === 'previous finish' ? at(25,20) : at(24,21),10);
    sync(at(25,13), [prior]);
    if (kind !== 'daily') {
      sync(at(26,1), [prior]);
      if (kind !== 'on time') sync(at(26,7), [prior]);
    }
    const now = kind === 'old finish' ? at(26,19) : kind === 'after a week' ? at(33,13) :
      kind === 'on time' ? at(26,7) : at(26,13);
    const report = [game(700 + minutes, end, count)];
    if (kind === 'conflicting launch') report.push({extId:'two', title:'Two', playtimeMin:0, lastPlayedAt:at(25,23)});
    sync(now, report);
    sync(now + 60 * MIN, report);
    const saved = plays();
    assert.equal(saved.reduce((n,s) => n+s.minutes,0), minutes);
    if (!pin) {
      assert.equal(saved.some(s => s.started_at === start && s.ended_at === end),false);
      return;
    }
    assert.deepEqual(saved.map(s=>[s.started_at,s.ended_at,s.confidence]), [[start,end,'pinned']]);
    assert.deepEqual(days(), {'2026-03-25':minutes-265,'2026-03-26':265});
    assert.equal(computeStats(db, {range:'all',now}).streaks.longest,2);
  });
}

for (const platform of ['steam','psn']) {
  test(platform + ' • a long sitting crosses an earlier report and keeps its first evening', t => {
    const {db,sync,plays,days}=account(platform);
    t.after(()=>db.close());
    const item=(playtimeMin,lastPlayedAt,playCount)=>[{extId:'one',title:'One',playtimeMin,lastPlayedAt,playCount}];
    const start=at(12,20);
    const second=at(13,7);
    sync(at(12,18),item(0,null,0));
    sync(at(13,5),item(0,platform==='steam'?start:null,0));
    sync(at(13,18),item(630,platform==='steam'?second:at(13,6,30),1));
    assert.equal(plays().length,1);
    assert.equal(plays()[0].started_at,start);
    assert.deepEqual(days(),{'2026-03-12':240,'2026-03-13':390});
    sync(at(14,0),item(1350,platform==='steam'?second:at(13,19),2));
    assert.deepEqual(days(),{'2026-03-12':240,'2026-03-13':1110});
  });
}

test('Steam • an unchanged launch can outlast multiple checks without losing its evening', t=>{
  const {db,sync,days}=account('steam');
  t.after(()=>db.close());
  const item=(minutes,when)=>[{extId:'one',title:'One',playtimeMin:minutes,lastPlayedAt:when}];
  const launch=at(17,17);
  sync(at(17,16),item(0,null));
  for(const hour of [18,24,30]) sync(at(17,hour),item(0,launch));
  sync(at(18,12),item(801,launch));
  assert.deepEqual(days(),{'2026-03-17':420,'2026-03-18':381});
});

for(const minutes of [270,420]){
  test('Steam • exit report arrives before the closing presence poll • '+minutes+' minutes',t=>{
    const {db,sync,plays,days}=account('steam');
    t.after(()=>db.close());
    const end=at(21,1), launch=end-minutes*MIN;
    const item=(playtimeMin,lastPlayedAt)=>[{extId:'s',title:'Evening',playtimeMin,lastPlayedAt}];
    sync(at(20,16),item(0,null));
    db.prepare("INSERT INTO presence(account_id,ext_id,started_at,last_seen_at) VALUES (1,'s',?,?)").run(launch+MIN,end-MIN);
    sync(end+2*MIN,item(minutes,launch));
    db.exec('UPDATE presence SET ended_at=last_seen_at+60000');
    sync(end+20*MIN,item(minutes,launch));
    assert.deepEqual(plays().map(s=>[s.started_at,s.ended_at,s.minutes]),[[launch,end,minutes]]);
    assert.deepEqual(days(),{'2026-03-20':minutes-60,'2026-03-21':60});
  });
}

for(const next of [false,true]){
  test('Xbox • missed closing polls • another game follows = '+next,t=>{
    const {db,sync,plays,days}=account('xbox');
    t.after(()=>db.close());
    const item=(playtimeMin,lastPlayedAt)=>[{extId:'x',title:'After midnight',playtimeMin,lastPlayedAt}];
    sync(at(22,0),item(0,null));
    db.prepare("INSERT INTO presence(account_id,ext_id,started_at,last_seen_at) VALUES(1,'x',?,?)").run(at(22,0,7),at(22,0,55));
    sync(at(22,1),item(40,at(22,1)));
    db.prepare("UPDATE presence SET ended_at=?,last_seen_at=? WHERE ext_id='x'").run(at(22,1,7),at(22,1,5));
    if(next)db.prepare("INSERT INTO presence(account_id,ext_id,started_at,last_seen_at) VALUES(1,'y',?,?)").run(at(22,1,9),at(22,1,30));
    sync(at(22,1,35),item(69,at(22,1,18)));
    sync(at(22,2),item(69,at(22,1,18)));
    assert.equal(plays().length,1);
    assert.equal(plays()[0].minutes,69);
    if(next)assert.ok(plays()[0].ended_at<=at(22,1,9));
    else assert.deepEqual(days(),{'2026-03-22':69});
  });
}

for (const previous of [0,90]) test('Steam • delayed report after two empty readings, prior minutes '+previous,t=>{
  const {db,sync,plays,days}=account('steam');
  t.after(()=>db.close());
  const start=at(2,23,3),end=at(3,2,41);
  const item=(playtimeMin,lastPlayedAt)=>[{extId:'s',title:'Late',playtimeMin,lastPlayedAt}];
  sync(at(2,18),item(previous,null));
  db.prepare("INSERT INTO presence(account_id,ext_id,started_at,last_seen_at,ended_at) VALUES(1,'s',?,?,?)")
    .run(start,end-MIN,end);
  for(const hour of [6,12])sync(at(3,hour),item(previous,start));
  assert.equal(plays().length,0);
  sync(at(3,18),item(previous+218,start));
  sync(at(3,20),item(previous+218,start));
  assert.deepEqual(plays().map(s=>[s.started_at,s.ended_at,s.minutes]),[[start,end,218]]);
  assert.deepEqual(days(),{'2026-03-02':57,'2026-03-03':161});
});

test('Steam can correct the launch time without rewriting a personal note', () => {
  const { db, sync, plays } = account('steam');
  try {
    const report = (playtimeMin, lastPlayedAt) => [{ extId: '7', title: 'Hades', playtimeMin, lastPlayedAt }];
    sync(at(24, 4), report(300, at(22, 20)));
    const launch = at(25, 1);
    sync(at(25, 4), report(360, launch));
    const [first] = plays();
    assert.equal(first.started_at, launch);
    db.prepare('UPDATE sessions SET note=? WHERE id=?').run('Cleared the third room', first.id);
    sync(at(26, 4), report(600, launch));
    const after = plays();
    assert.equal(after.reduce((n, s) => n + s.minutes, 0), 300);
    assert.equal(after.find(s => s.started_at === launch).minutes, 240);
    assert.equal(after.find(s => s.id === first.id).note, 'Cleared the third room');
  } finally { db.close(); }
});

// The closing poll interpolates an end between observations. A platform
// reading can narrow that interval even if the last minutes arrive late.
for (const platform of ['steam', 'psn', 'xbox']) {
  for (const extra of [0, 1, 8]) {
    test(platform + ' • last seen at midnight • continued for ' + extra + ' minutes', t => {
      const { db, sync, days, plays } = account(platform);
      t.after(() => db.close());
      const midnight = at(30, 0), start = midnight - 88 * MIN, end = midnight + extra * MIN;
      const title = 'One evening';
      const item = (n, stamp) => [{ extId: '1', title, playtimeMin: n, lastPlayedAt: stamp }];
      sync(at(29, 18), item(1000, at(25, 20)));
      const observed = start + (platform === 'steam' ? MIN : -MIN);
      db.prepare("INSERT INTO presence(account_id,ext_id,started_at,last_seen_at) VALUES(1,'1',?,?)")
        .run(observed, midnight - 5 * MIN);
      if (platform === 'xbox') sync(midnight, item(1075, midnight));
      const seen = extra >= 8 ? midnight + 7 * MIN : midnight;
      db.prepare('UPDATE presence SET last_seen_at=?, ended_at=?').run(seen, seen + 2 * MIN);
      const latest = item(1088 + extra, platform === 'steam' ? start : end);
      sync(at(30, 1), latest);
      sync(at(30, 2), latest);
      const [session] = plays();
      assert.equal(plays().length, 1);
      assert.equal(session.minutes, 88 + extra);
      assert.equal(session.ended_at, end);
      assert.deepEqual(days(), { '2026-03-29': 88, ...(extra ? { '2026-03-30': extra } : {}) });
    });
  }
}

for (const occupied of ['free', 'next game', 'already credited']) {
  test('Xbox • the first report after a missed poll ends after midnight • ' + occupied, t => {
    const { db, sync, plays, days } = account('xbox');
    t.after(() => db.close());
    const item = (playtimeMin, lastPlayedAt) => [{ extId: '1', title: 'Quick round', playtimeMin, lastPlayedAt }];
    sync(at(28, 23), item(924, at(26, 20)));
    const observe = db.prepare('INSERT INTO presence(account_id,ext_id,started_at,last_seen_at,ended_at) VALUES(1,?,?,?,?)');
    observe.run('1', at(28, 23, 47), at(28, 23, 55), at(28, 23, 57));
    if (occupied === 'next game') observe.run('2', at(28, 23, 58), at(29, 0, 10), at(29, 0, 11));
    if (occupied === 'already credited') {
      const entry = db.prepare('SELECT id FROM entries WHERE ext_id=?').get('1');
      db.prepare("INSERT INTO sessions(entry_id,source,kind,minutes,started_at,ended_at,created_at) VALUES(?,'manual','play',2,?,?,?)")
        .run(entry.id, at(28, 23, 58), at(29, 0), at(29, 0));
    }
    sync(at(29, 0, 15), item(940, at(29, 0, 1)));
    const play = plays().find(s => s.source === 'sync');
    assert.equal(play.minutes, 16);
    if (occupied === 'free') {
      assert.equal(play.ended_at, at(29, 0, 1));
      assert.deepEqual(days(), { '2026-03-28': 15, '2026-03-29': 1 });
    } else assert.ok(play.ended_at <= at(28, 23, 58));
  });
}

for (const variant of ['one minute','two minutes','five minutes','fractional stamp','previous date','another game','separate session','other launch','unrelated minutes']) {
  test('Steam • delayed credit after stale readings • '+variant, t=>{
    const {db,sync,plays,days}=account('steam');
    t.after(()=>db.close());
    const start=variant==='previous date'?at(16,23,59):at(16,19,22);
    const end=start+53*MIN;
    const lag=variant==='one minute'?1:variant==='five minutes'?5:2;
    const item=(n,stamp)=>[{extId:'1',title:'Late credit',playtimeMin:n,lastPlayedAt:stamp}];
    const stale=item(1855,at(15,17));
    sync(at(16,18),stale);
    const observe=db.prepare('INSERT INTO presence(account_id,ext_id,started_at,last_seen_at,ended_at) VALUES(1,?,?,?,?)');
    observe.run('1',start+lag*MIN,end-MIN,end);
    if (variant==='another game') observe.run('2',start-MIN,start+MIN,start+MIN);
    if (variant==='separate session') {
      const entry=db.prepare("SELECT id FROM entries WHERE ext_id='1'").get();
      db.prepare("INSERT INTO sessions(entry_id,source,kind,minutes,started_at,ended_at,created_at) VALUES(?,'manual','play',2,?,?,?)")
        .run(entry.id,start-MIN,start+MIN,start+MIN);
    }
    sync(at(17,2),stale);
    sync(at(17,7),stale);
    sync(at(17,13),stale);
    const stamp=variant==='fractional stamp'?start+18690:start;
    const latest=item(1908,variant==='other launch'?at(17,16):variant==='unrelated minutes'?start-2*MIN:stamp);
    sync(at(17,19),latest);
    sync(at(17,20),latest);
    const rows=plays().filter(r=>r.source==='sync');
    assert.equal(rows.reduce((n,s)=>n+s.minutes,0),53);
    if (['another game','separate session','other launch','unrelated minutes'].includes(variant)) {
      assert.equal(rows[0].started_at,start+lag*MIN);
      assert.equal(rows[0].minutes,53-lag);
    } else {
      assert.equal(rows.length,1);
      assert.equal(rows[0].started_at,start);
      assert.equal(rows[0].ended_at,end);
      assert.deepEqual(days(),variant==='previous date'?{'2026-03-16':1,'2026-03-17':52}:{'2026-03-16':53});
    }
  });
}

test('Daily Steam • a regular 5-hour session starting after midnight stays on that day', t=>{
  const {db,sync,days}=account('steam');
  t.after(()=>db.close());
  sync(at(10,8),steamItem(0,null));
  for(let i=1;i<=4;i++) sync(at(10+i,8),steamItem(i*45,at(10+i,0,15)));
  sync(at(15,8),steamItem(480,at(15,0,15)));
  assert.equal(days()['2026-03-15'],300);
  assert.equal(days()['2026-03-14'],45);
});

const steamItem = (playtimeMin,lastPlayedAt) => [{extId:'1',title:'After hours',playtimeMin,lastPlayedAt}];

for (const day of [8,12]) test('Daily Steam • first overnight report on March ' + day,t => {
  const {db,sync,plays,days} = account('steam');
  t.after(() => db.close());
  sync(at(day-1,4),steamItem(0,null));
  const lp = at(day,0,10);
  sync(at(day,4),steamItem(213,lp));
  sync(at(day,6),steamItem(213,lp));
  assert.deepEqual(plays().map(s=>[s.minutes,s.started_at,s.confidence]),[[106,null,'window'],[107,lp,'pinned']]);
  assert.deepEqual(days(),{[dayKey(at(day-1,20))]:106,[dayKey(lp)]:107});
});

test('Daily Steam • a launch still running at the check survives a missed day', t => {
  const {db,sync,plays,days} = account('steam');
  t.after(() => db.close());
  sync(at(20,4),steamItem(0,null));
  const lp = at(21,2,17);
  sync(at(21,4),steamItem(171,lp));
  sync(at(23,0),steamItem(379,lp));
  assert.deepEqual(plays().filter(s=>s.started_at).map(s=>[s.started_at,s.minutes]),[[lp,208]]);
  assert.equal(plays().reduce((n,s)=>n+s.minutes,0),379);
  assert.equal(days()['2026-03-22'],undefined);
  assert.equal(plays().some(s=>s.basis==='gap'),false);
});

for (const late of [false,true]) test('Daily Steam • same launch, usually plays ' + (late?'after midnight':'in the evening'),t=>{
  const {db,sync,plays} = account('steam');
  t.after(()=>db.close());
  sync(at(10,4),steamItem(0,null));
  for(let i=1;i<=4;i++) sync(at(10+i,4),steamItem(i*45,late?at(10+i,0,5):at(9+i,19)));
  const lp=at(15,0,15);
  sync(at(15,4),steamItem(375,lp));
  assert.equal(plays().length,late?5:6);
  assert.equal(plays().at(-1).minutes,late?195:98);
  assert.equal(plays().at(-1).started_at,lp);
});

for (const reason of ['release','Steam store','offline','another game','short visit','presence','short read','regular morning']) {
  test('Daily Steam • no speculative earlier visit with ' + reason,t=>{
    const {db,sync,plays} = account('steam');
    t.after(()=>db.close());
    const lp=at(11,reason==='regular morning'?6:0,10);
    const n=reason==='short visit'?48:195;
    const input=(n,time)=>steamItem(n,time).map(row=>({...row,devices:{windows:n,offline:reason==='offline'?n:0}}));
    sync(at(10,reason==='short read'?20:4),input(0,null));
    if(reason==='release') db.prepare('UPDATE entries SET meta=?').run(JSON.stringify({memory:{platform:'steam',release_on:'2026-03-11'}}));
    if(reason==='Steam store') db.prepare('UPDATE entries SET hist=?').run(JSON.stringify({release_at:Date.UTC(2026,2,11)}));
    if(reason==='presence') db.prepare("INSERT INTO presence(account_id,ext_id,started_at,last_seen_at,ended_at) VALUES(1,'1',?,?,?)").run(lp,lp+(n-1)*MIN,lp+n*MIN);
    const items=input(n,lp);
    if(reason==='another game') items.push({extId:'two',title:'Other',playtimeMin:0,lastPlayedAt:at(10,20)});
    sync(at(11,reason==='regular morning'?10:4),items);
    assert.deepEqual(plays().map(s=>[s.started_at,s.minutes]),[[lp,n]]);
  });
}

test('Steam daily • a 442-minute report across two launches keeps both starts and respects the previous read',t=>{
  const {db,sync,plays,days}=account('steam');
  t.after(()=>db.close());
  const first=at(11,0,34), last=at(11,23,53);
  sync(at(10,4),steamItem(0,null));
  sync(at(11,4),steamItem(0,first));
  sync(at(12,4),steamItem(442,last));
  const rows=plays();
  assert.deepEqual(rows.map(s=>s.started_at),[first,last]);
  assert.ok(rows[0].ended_at>=at(11,4));
  assert.ok(rows[1].ended_at<=at(12,4));
  assert.ok(rows.every(s=>s.confidence==='pinned'));
  assert.equal(rows[0].minutes+rows[1].minutes,442);
  assert.ok(days()['2026-03-12']>=180);
});

test('Daily Steam • a morning launch does not move hours to yesterday', t=>{
  const {db,sync,days}=account('steam');
  t.after(()=>db.close());
  sync(at(12,12),steamItem(0,null));
  sync(at(13,12),steamItem(300,at(13,6,30)));
  assert.deepEqual(days(),{'2026-03-13':300});
});

test('Daily Steam • a repeated midnight launch already informs the second read',t=>{
  const {db,sync,plays}=account('steam');
  t.after(()=>db.close());
  sync(at(10,4),steamItem(0,null));
  sync(at(11,4),steamItem(180,at(11,0,5)));
  sync(at(12,4),steamItem(360,at(12,0,10)));
  const current=plays().filter(s=>s.created_at===at(12,4));
  assert.deepEqual(current.map(s=>[s.started_at,s.minutes]),[[at(12,0,10),180]]);
});

for(const extra of [300,442]) for(const first of [0,60,213]) {
  test('Steam • confirmed days keep the old launch accounted for • '+first+' earlier, '+extra+' new',t=>{
    const {db,sync,plays}=account('steam');
    t.after(()=>db.close());
    sync(at(10,4),steamItem(0,null));
    sync(at(11,4),steamItem(213,at(11,0,10)));
    const {lump}=steamDays(db,plays()[0].id);
    answerWhichDays(db,lump.key,{days:{'2026-03-10':first,'2026-03-11':213-first}});
    const corrected=plays();
    sync(at(12,4),steamItem(213+extra,at(11,23,30)));
    const added=plays().filter(s=>s.basis!=='steam-day');
    assert.deepEqual(plays().filter(s=>s.basis==='steam-day'),corrected);
    assert.equal(added.reduce((n,s)=>n+s.minutes,0),extra);
    assert.ok(added.every(s=>(s.started_at ?? s.window_start)>=at(11,3,59)));
    assert.ok(added.some(s=>s.started_at===at(11,23,30)));
  });
}

for (const edition of ['Steam release','specific copy','original game']) for (const lp of [null,at(15,21)]) {
  test('Long gap • respect '+edition+' with '+(lp?'a last launch':'no launch'),t=>{
    const {db,sync,days}=account('steam');
    t.after(()=>db.close());
    sync(at(9,4),steamItem(0,null));
    const meta=edition==='specific copy'?{memory:{platform:'steam',release_on:'2026-03-14'}}:
      edition==='original game'?{release:'original'}:{};
    db.prepare('UPDATE entries SET meta=?,hist=?').run(JSON.stringify(meta),JSON.stringify({release_at:Date.UTC(2026,2,13)}));
    sync(at(16,4),steamItem(510,lp));
    const dates=days();
    assert.equal(Object.values(dates).reduce((n,v)=>n+v,0),510);
    const first=Object.keys(dates).sort()[0];
    if(edition==='original game') assert.ok(first<'2026-03-13',JSON.stringify(dates));
    else assert.ok(first>=(edition==='specific copy'?'2026-03-14':'2026-03-13'),JSON.stringify(dates));
  });
}

for (const mode of ['remembered','no earlier reading','release later','already occupied','different launch']) {
  test('Cached Steam credits • two readings named the same launch • '+mode,t=>{
    const {db,sync,plays,days}=account('steam');
    t.after(()=>db.close());
    const early=at(10,23,29),late=at(11,4,6);
    sync(at(10,12),steamItem(0,null));
    if(mode!=='no earlier reading') sync(at(11,0),steamItem(0,early));
    sync(at(11,6),steamItem(0,late));
    sync(at(11,12),steamItem(199,late));
    const [old]=plays();
    db.prepare("UPDATE sessions SET note='First victory' WHERE id=?").run(old.id);
    if(mode==='release later') db.prepare('UPDATE entries SET hist=json_set(hist,?,?)')
      .run('$.release_at',Date.UTC(2026,2,11));
    if(mode==='already occupied') db.prepare("INSERT INTO presence(account_id,ext_id,started_at,last_seen_at,ended_at) VALUES (1,'other',?,?,?)")
      .run(early,early+20*MIN,early+21*MIN);
    if(mode==='different launch') db.prepare("UPDATE entries SET hist=json_set(hist,'$.steam_launch_pair[1]',?)").run(late+MIN);
    sync(at(11,18),steamItem(410,late));
    const saved=plays();
    assert.deepEqual(saved.map(r=>r.minutes),[199,211]);
    assert.equal(saved[0].note,'First victory');
    assert.equal(saved[1].started_at,late);
    assert.equal(saved[1].ended_at,late+211*MIN);
    assert.ok(saved.every(r=>r.window_end-r.window_start>=r.minutes*MIN));
    if(mode==='remembered'){
      assert.equal(saved[0].started_at,early);
      assert.equal(saved[0].ended_at,early+199*MIN);
      assert.deepEqual(days(),{'2026-03-10':31,'2026-03-11':379});
    } else {
      assert.equal(saved[0].started_at,null);
      assert.equal(saved[0].ended_at,null);
      assert.equal(saved[0].confidence,'window');
      assert.ok(saved[0].window_end<=late);
    }
    sync(at(11,19),steamItem(410,late));
    assert.deepEqual(plays(),saved);
  });
}

for (const [extra,offset] of [[1,0],[2,1],[3,2],[15,0],[2,10]]) {
  test('PSN idle launch • extra minutes '+extra+' • finish offset '+offset,t=>{
    const {db,sync,plays,days}=account('psn');
    t.after(()=>db.close());
    const item=(playtimeMin,lastPlayedAt,playCount)=>[{extId:'PPSA01_00',title:'Track',playtimeMin,lastPlayedAt,playCount}];
    sync(at(9,19),item(0,null,0));
    const first=at(10,0,13),last=at(10,0,28);
    db.prepare("INSERT INTO presence(account_id,ext_id,started_at,last_seen_at,ended_at) VALUES(1,'PPSA01_00',?,?,?)")
      .run(first,last,last);
    sync(at(10,1),item(15+extra,last+offset*MIN,2));
    const rows=plays();
    assert.equal(rows.reduce((n,r)=>n+r.minutes,0),15+extra);
    if(extra<=3 && offset<=3) {
      assert.equal(rows.length,1);
      assert.equal(rows[0].confidence,'exact');
      assert.deepEqual(days(),{'2026-03-10':15+extra});
    } else {
      assert.equal(rows.find(r=>r.confidence==='exact').minutes,15);
      assert.ok(rows.length>1);
    }
  });
}

test('Cached Steam credits • no made-up play on the eve of a release',t=>{
  const {db,sync,plays,days}=account('steam');
  t.after(()=>db.close());
  const late=at(11,0,30);
  sync(at(10,18),steamItem(0,null));
  db.prepare('UPDATE entries SET hist=?').run(JSON.stringify({release_at:Date.UTC(2026,2,11)}));
  sync(at(11,1),steamItem(0,late));
  sync(at(11,7),steamItem(199,late));
  sync(at(11,13),steamItem(410,late));
  assert.deepEqual(days(),{'2026-03-11':410});
  assert.equal(plays().length,2);
  for(const row of plays()) {
    assert.ok(row.window_start>=at(11,0));
    assert.ok(row.window_end-row.window_start>=row.minutes*MIN);
  }
});

for(const skew of [0,1,2,5,8]) for(const seen of [30,31]) {
  test('Steam midnight • launch clock +'+skew+' • last sighting at minute '+seen,t=>{
    const {db,sync,plays,days}=account('steam');
    t.after(()=>db.close());
    const first=at(21,23,59),stop=first+31*MIN;
    sync(at(21,19),steamItem(0,null));
    db.prepare("INSERT INTO presence(account_id,ext_id,started_at,last_seen_at,ended_at) VALUES(1,'1',?,?,?)")
      .run(first,first+seen*MIN,first+(seen+1)*MIN);
    sync(at(22,1),steamItem(31,first+skew*MIN));
    const [r]=plays();
    assert.equal(r.started_at,first);
    assert.equal(r.confidence,'exact');
    assert.equal(r.minutes,31);
    assert.ok(r.ended_at>=first+seen*MIN);
    if(skew<=5) {
      assert.equal(r.ended_at,stop);
      assert.deepEqual(days(),{'2026-03-21':1,'2026-03-22':30});
      assert.equal(db.prepare("SELECT minutes FROM play_days WHERE day='2026-03-21'").get().minutes,1);
    }
    sync(at(22,7),steamItem(31,first));
    assert.deepEqual(plays(),[r]);
  });
}

for(const mode of ['zero','two zeroes','no glitch','other game','observed overlap','release','short credit','already counted']) {
  test('Overnight launch • '+mode,t=>{
    const {db,sync,plays,days}=account('steam');
    t.after(()=>db.close());
    const early=at(17,23,8),late=at(18,2,13);
    const n=mode==='short credit'?106:254;
    sync(at(17,13),steamItem(501,at(15,19)));
    sync(at(18,1),steamItem(501,early));
    if(mode!=='no glitch') sync(at(18,7),steamItem(0,late));
    if(mode==='two zeroes') sync(at(18,8),steamItem(0,late));
    if(mode==='release') db.prepare("UPDATE entries SET hist=json_set(COALESCE(hist,'{}'),'$.release_at',?)")
      .run(Date.UTC(2026,2,18));
    if(mode==='already counted') db.prepare(`INSERT INTO sessions(entry_id,source,kind,minutes,started_at,ended_at,confidence,created_at)
      VALUES(1,'manual','play',10,?,?,'exact',?)`).run(early,early+10*MIN,at(18,9));
    if(mode==='observed overlap') db.prepare("INSERT INTO presence(account_id,ext_id,started_at,last_seen_at,ended_at) VALUES(1,'other',?,?,?)")
      .run(early,early+10*MIN,early+12*MIN);
    const next=steamItem(501+n,late);
    if(mode==='other game') next.push({extId:'other',title:'Second game',playtimeMin:0,lastPlayedAt:early+10*MIN});
    sync(at(18,13),next);
    const saved=plays().filter(r=>r.source==='sync');
    assert.equal(saved.reduce((sum,r)=>sum+r.minutes,0),n);
    if(['zero','two zeroes','no glitch'].includes(mode)) {
      assert.deepEqual(saved.map(r=>r.started_at),[early,late]);
      assert.ok(saved[0].ended_at<=late && saved[0].ended_at>=at(18,1));
      assert.deepEqual(days(),{'2026-03-17':52,'2026-03-18':202});
    } else assert.ok(!saved.some(r=>r.started_at===early));
    sync(at(18,14),next);
    assert.deepEqual(plays().filter(r=>r.source==='sync'),saved);
  });
}
