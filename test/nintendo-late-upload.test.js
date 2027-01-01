import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePlayHistory } from '../src/providers/nintendo.js';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { applyItems, parseAccount } from '../src/services/sync.js';

const MIN = 60_000;
const at = (d, h = 0, m = 0) => new Date(2026, 4, d, h, m).getTime(); // May 2026, local time

function library(platform) {
  const db = openDb(':memory:');
  const settings = new Settings(db);
  const id = Number(db.prepare("INSERT INTO accounts(platform, name, created_at) VALUES (?, 'test', ?)").run(platform, at(1)).lastInsertRowid);
  const read = (now, items) => {
    const account = parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
    const syncId = Number(db.prepare('INSERT INTO syncs(account_id, started_at) VALUES (?, ?)').run(id, now).lastInsertRowid);
    applyItems(db, account, items, { settings: settings.all(), now, syncId, initial: !account.last_sync_at });
    db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now, id);
  };
  const plays = () => db.prepare("SELECT * FROM sessions WHERE kind = 'play' ORDER BY COALESCE(started_at, window_start), id").all();
  const undated = () => db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE kind = 'baseline' AND window_start IS NULL AND source = 'sync'").get().m;
  const day = (d) => Math.round(db.prepare('SELECT COALESCE(SUM(minutes), 0) m FROM play_days WHERE day = ? AND estimated = 0').get(`2026-05-${String(d).padStart(2, '0')}`).m);
  return { db, id, read, plays, undated, day };
}
/** A title as the store app lists it: the total, when it was last played, the minutes of each recent day. */
const game = (min, last, days = {}, extId = '0100000000010000') => ({ extId, title: `Game ${extId}`, playtimeMin: min, lastPlayedAt: last,
  recentByDay: Object.entries(days).map(([d, minutes]) => ({ day: `2026-05-${d.padStart(2, '0')}`, minutes })) });

test('a Switch that uploads three days at once: each day has its own play, not the day of the upload', () => {
  const lib = library('nintendo');
  lib.read(at(10, 4), [game(300, at(8, 20))]);
  for (const d of [11, 12, 13]) lib.read(at(d, 4), [game(300, at(8, 20))]);
  lib.read(at(14, 4), [game(300 + 120 + 45 + 200, at(13, 23), { 10: 120, 12: 45, 13: 200 })]);
  assert.deepEqual([10, 11, 12, 13, 14].map(lib.day), [120, 0, 45, 200, 0]);
  assert.equal(lib.undated(), 0);
  lib.read(at(15, 4), [game(665, at(13, 23), { 10: 120, 12: 45, 13: 200 })]);
  assert.equal(lib.plays().reduce((a, s) => a + s.minutes, 0), 365, 'counted once');
});

test('the last evening before the last read keeps its end time', () => {
  const lib = library('nintendo');
  lib.read(at(10, 4), [game(300, at(8, 20))]);
  for (const d of [11, 12, 13]) lib.read(at(d, 4), [game(300, at(8, 20))]);
  lib.read(at(14, 4), [game(410, at(11, 21), { 10: 60, 11: 50 })]);
  assert.deepEqual([lib.day(10), lib.day(11)], [60, 50]);
  assert.equal(lib.plays().find((s) => s.minutes === 50).ended_at, at(11, 21));
});

test('a later upload adds to a day already listed: only the new minutes go there', () => {
  const lib = library('nintendo');
  lib.read(at(10, 4), [game(300, at(8, 20))]);
  lib.read(at(11, 4), [game(360, at(10, 20), { 10: 60 })]);
  lib.read(at(12, 4), [game(360, at(10, 20), { 10: 60 })]);
  lib.read(at(13, 4), [game(360 + 30 + 80, at(12, 21), { 10: 90, 12: 80 })]);
  assert.deepEqual([10, 11, 12].map(lib.day), [90, 0, 80]);
});

test('an evening you moved to another day does not pull later play back', () => {
  const lib = library('nintendo');
  lib.read(at(10, 4), [game(300, at(8, 20))]);
  lib.read(at(11, 4), [game(360, at(10, 20), { 10: 60 })]);
  lib.db.prepare("UPDATE sessions SET started_at = ?, ended_at = ?, window_start = ?, window_end = ?, basis = 'moved' WHERE kind = 'play'").run(at(7, 19), at(7, 20), at(7, 19), at(7, 20));
  lib.read(at(12, 4), [game(420, at(11, 20), { 10: 60, 11: 60 })]);
  assert.deepEqual([7, 10, 11].map(lib.day), [60, 0, 60]);
});

test('a player in another time zone than the server: play since the last read keeps its time', () => {
  const lib = library('nintendo');
  lib.read(at(10, 4), [game(300, at(8, 20))]);
  lib.read(at(11, 2), [game(300, at(8, 20))]);
  // the evening of the 10th where the player lives is the small hours of the 11th here
  lib.read(at(11, 4), [game(340, at(11, 2, 50), { 10: 40 })]);
  const [s] = lib.plays();
  assert.deepEqual([s.minutes, s.ended_at], [40, at(11, 2, 50)]);
});

test('days that do not account for the new minutes are left alone', () => {
  const lib = library('nintendo');
  lib.read(at(10, 4), [game(300, at(8, 20))]);
  for (const d of [11, 12, 13]) lib.read(at(d, 4), [game(300, at(8, 20))]);
  lib.read(at(14, 4), [game(330, at(13, 20), { 10: 500, 13: 30 })]);
  assert.deepEqual([lib.day(10), lib.day(13)], [0, 30]);
});

for (const state of ['unreadable','partial','same total']) test('Nintendo days arrive before the lifetime total (' + state + ')', t => {
  const lib=library('nintendo');
  t.after(()=>lib.db.close());
  for (const d of [9,10,11,12,13]) lib.read(at(d,4),[game(300, at(8,20),{8:60})]);
  const days={8:60,10:60,11:50};
  const pending={...game(state==='unreadable'?null:300, at(11,21),days), incompletePlaytime:state==='partial'};
  lib.read(at(14,4),[pending]);
  lib.read(at(15,4),[pending]);
  assert.equal(lib.plays().length,0);
  const complete=game(410,at(11,21),days);
  lib.read(at(16,4),[complete]);
  lib.read(at(17,4),[complete]);
  assert.deepEqual([8,10,11,14,16].map(lib.day),[0,60,50,0,0]);
  assert.equal(lib.plays().reduce((s,p)=>s+p.minutes,0),110);
  assert.equal(lib.undated(),0);
});

test('an uncredited Nintendo report with no days keeps the earlier comparison date',t=>{
  const lib=library('nintendo');
  t.after(()=>lib.db.close());
  lib.read(at(13,4),[game(300,at(8,20))]);
  lib.read(at(14,4),[game(null,at(11,21))]);
  lib.read(at(15,4),[game(300,at(11,21))]);
  const days={8:60,10:60,11:50};
  lib.read(at(16,4),[game(410,at(11,21),days)]);
  assert.deepEqual([8,10,11].map(lib.day),[0,60,50]);
  lib.read(at(17,4),[game(470,at(11,22),{...days,11:110})]);
  assert.deepEqual([8,10,11].map(lib.day),[0,60,110]);
  assert.equal(lib.db.prepare('SELECT playtime_min FROM entries').get().playtime_min,470);
});

test('a revised Nintendo day with no new total does not consume future play on another day',t=>{
  const lib=library('nintendo');
  t.after(()=>lib.db.close());
  lib.read(at(13,4),[game(300,at(12,20),{12:30})]);
  lib.read(at(14,4),[game(300,at(12,20),{12:90})]);
  lib.read(at(15,4),[game(360,at(14,20),{12:90,14:60})]);
  assert.deepEqual([12,14].map(lib.day),[0,60]);
  assert.equal(lib.undated(),0);
});

for (const last of [null,at(9,20)]) test('a partial first Switch total is history when the other console catches up ('+(last?'old last play':'no last play')+')',t=>{
  const lib=library('nintendo');
  t.after(()=>lib.db.close());
  const first={...game(30,last),incompletePlaytime:true};
  lib.read(at(10,4),[first]);
  lib.read(at(11,4),[first]);
  lib.read(at(12,4),[game(330,last)]);
  lib.read(at(13,4),[game(330,last)]);
  assert.equal(lib.db.prepare('SELECT playtime_min FROM entries').get().playtime_min,330);
  assert.equal(lib.plays().length,0);
  lib.read(at(14,4),[game(375,at(13,20),{13:45})]);
  assert.equal(lib.day(13),45);
  assert.equal(lib.plays().reduce((a,s)=>a+s.minutes,0),45);
});

test('the first full Switch report separates a new evening from previously missing history',t=>{
  const lib=library('nintendo');
  t.after(()=>lib.db.close());
  lib.read(at(10,4),[{...game(30,at(9,21),{9:30}),incompletePlaytime:true}]);
  lib.read(at(11,4),[{...game(30,at(10,20),{9:30,10:45}),incompletePlaytime:true}]);
  lib.read(at(12,4),[game(375,at(10,20),{9:30,10:45})]);
  assert.equal(lib.db.prepare('SELECT baseline_min FROM entries').get().baseline_min,330);
  assert.equal(lib.day(10),45);
  assert.equal(lib.plays().reduce((a,s)=>a+s.minutes,0),45);
  lib.read(at(13,4),[game(405,at(12,20),{9:30,10:45,12:30})]);
  assert.deepEqual([10,12].map(lib.day),[45,30]);
});

test('an unchanged full Switch report confirms the starting total exactly once',t=>{
  const lib=library('nintendo');
  t.after(()=>lib.db.close());
  lib.read(at(10,4),[{...game(30,null),incompletePlaytime:true}]);
  lib.read(at(11,4),[game(30,null)]);
  lib.read(at(12,4),[game(80,at(11,20))]);
  assert.equal(lib.day(11),50);
  assert.equal(lib.db.prepare('SELECT baseline_min FROM entries').get().baseline_min,30);
});

test('a total with no earlier launch timestamp still keeps new days that arrived ahead of the total',t=>{
  const lib=library('nintendo');
  t.after(()=>lib.db.close());
  lib.read(at(9,4),[game(300,null)]);
  lib.read(at(14,4),[game(300,at(11,21),{10:60,11:50})]);
  lib.read(at(15,4),[game(410,at(11,21),{10:60,11:50})]);
  assert.deepEqual([10,11].map(lib.day),[60,50]);
});

test('a recovered Switch total does not invent a last play stamp from the first sync time',t=>{
  const lib=library('nintendo');
  t.after(()=>lib.db.close());
  lib.read(at(9,4),[{...game(0,null),incompletePlaytime:true}]);
  lib.read(at(11,4),[game(360,null)]);
  const e=lib.db.prepare('SELECT hist, baseline_min, last_played_at FROM entries').get();
  assert.equal(e.baseline_min,360);
  assert.equal(e.last_played_at,null);
  assert.equal(JSON.parse(e.hist).last_played_at ?? null,null);
  assert.equal(lib.plays().length,0);
});

for (const [a,b] of [[10,13],[4,4],[12,17],[20,10],[5,60]]) test('two short Switch evenings keep their own dates ('+a+' + '+b+')',t=>{
  const lib=library('nintendo');
  t.after(()=>lib.db.close());
  lib.read(at(9,4),[game(300,at(8,21))]);
  const total=game(300+a+b,at(11,21),{10:a,11:b});
  lib.read(at(15,4),[total]);
  lib.read(at(16,4),[total]);
  assert.deepEqual([10,11].map(lib.day),[a,b]);
  assert.equal(lib.plays().reduce((s,p)=>s+p.minutes,0),a+b);
  assert.equal(lib.plays().find(p=>p.ended_at)?.ended_at,at(11,21));
});

test('a short Switch report spanning midnight respects the previous subtotal',t=>{
  const lib=library('nintendo');
  t.after(()=>lib.db.close());
  lib.read(at(10,21),[game(300,at(10,20),{10:40})]);
  lib.read(at(11,6),[game(319,at(11,1),{10:46,11:13})]);
  assert.deepEqual([10,11].map(lib.day),[6,13]);
});

test('both Switch generations catch up with two short evenings and five old hours', t => {
  const lib = library('nintendo');
  t.after(() => lib.db.close());
  const row = (platform, totalPlayedMinutes) => ({ titleId: 'A1', titleName: 'Example', platform, totalPlayedMinutes });
  const days = [
    { playedDate: '2026-05-10', dailyPlayHistories: [row('HAC', 10)] },
    { playedDate: '2026-05-11', dailyPlayHistories: [row('BEE', 13)] },
  ];
  const sync = (day, x, y, listed) => {
    const now = at(day, 4);
    const playHistories = [row('HAC', x), row('BEE', y)];
    if (listed) playHistories[1].lastPlayedAt = new Date(at(11, 21)).toISOString();
    lib.read(now, parsePlayHistory({ playHistories, recentPlayHistories: listed ? days : [] }, now));
  };
  sync(9, 30, null, false);
  sync(13, 30, null, true);
  sync(14, 30, null, true);
  sync(15, 40, 283, true);
  sync(16, 40, 283, true);
  const e = lib.db.prepare('SELECT playtime_min, baseline_min FROM entries').get();
  assert.deepEqual([e.playtime_min, e.baseline_min, lib.day(10), lib.day(11)], [323, 300, 10, 13]);
});
