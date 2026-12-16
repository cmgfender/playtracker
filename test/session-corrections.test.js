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

const m = 60000;
const start = new Date(2025, 4, 12, 9).getTime();
const launch = new Date(2001, 11, 3).getTime();
const patch = (id, body, status = 200, preview = false) =>
  call('/sessions/' + id + (preview ? '?dry_run=true' : ''), body, status, 'PATCH');

// Match the stored shape of an estimated session. Dates are local, as in the editor.
async function seed(t, { source = 'sync', confidence = 'pinned', gap = false } = {}) {
  const db = library(t);
  const g = await call('/games', { title: 'Super Smash Bros. Melee', played_on: 'GameCube' });
  const play = await call('/sessions', { game_id: g.id, minutes: 180, started_at: start });
  db.prepare('UPDATE sessions SET source=?,confidence=?,basis=?,window_start=?,window_end=? WHERE id=?')
    .run(source, confidence, gap ? 'gap' : null, start - 5 * 1440 * m, start + 240 * m, play.id);
  if (confidence === 'window') db.prepare('UPDATE sessions SET started_at=NULL, ended_at=NULL WHERE id=?').run(play.id);
  return { db, id: play.id, game: g.id };
}

for (const source of ['sync', 'import', 'api', 'manual']) {
  for (const [label, body] of [
    ['before the copy came out', { started_at: launch - m, ended_at: launch + 179 * m }],
    ['three hours in one minute', { started_at: start, ended_at: start + m }],
    ['only half a clock', { started_at: null, ended_at: start + 180 * m }],
  ]) {
    test(source + ' clock • ' + label, async t => {
      const { db, id } = await seed(t, { source });
      const before = db.prepare('SELECT * FROM sessions WHERE id=?').get(id);
      for (const preview of [true, false]) await patch(id, body, 400, preview);
      assert.deepEqual(db.prepare('SELECT * FROM sessions WHERE id=?').get(id), before);
    });
  }
}

for (const confidence of ['window', 'pinned', null]) {
  test('A correction survives the next day review • ' + String(confidence), async t => {
    const { db, id, game } = await seed(t, { confidence, gap: true });
    const question = async () => (await call('/which-days?all=1')).items;
    const before = await question();
    assert.equal(before.length, 1);
    const body = { started_at: launch, ended_at: launch + 180 * m, note: 'With Dad' };
    await patch(id, body, 200, true);
    assert.deepEqual(await question(), before);
    const saved = await patch(id, body);
    assert.equal(saved.confidence, 'exact');
    assert.deepEqual(await question(), []);
    await call('/which-days', { key: before[0].key, answer: 'keep' }, 404);
    const minutes = () => db.prepare('SELECT sum(minutes) AS n FROM play_days WHERE game_id=? AND day=?').get(game, '2001-12-03').n;
    assert.equal(minutes(), 180);
    const undo = await call('/changes/' + saved.change.id + '/undo', {});
    assert.deepEqual(await question(), before);
    await call('/changes/' + undo.change.id + '/undo', {});
    assert.deepEqual(await question(), []);
    assert.equal(minutes(), 180);
    assert.equal((await call('/sessions/' + id)).note, body.note);
    assert.equal((await call('/games/' + game)).minutes, 180);
  });
}

test('A personal note cannot be overwritten by a stale day review', async t => {
  const { id } = await seed(t, { gap: true });
  const [item] = (await call('/which-days?all=1')).items;
  const r = await patch(id, { note: 'First time we finished it' });
  assert.equal(r.confidence, 'pinned');
  await call('/which-days', { key: item.key, days: { '2025-05-11': 180 } }, 404);
  assert.equal((await call('/sessions/' + id)).note, r.note);
});

test('An older correction without a sync ID cannot dismiss a newer question', async t => {
  const { id, game, db } = await seed(t, { gap: true });
  const sync = db.prepare('INSERT INTO syncs(started_at) VALUES(?)').run(start).lastInsertRowid;
  const other = await call('/sessions', { game_id: game, minutes: 40, started_at: start + 360 * m });
  db.prepare("UPDATE sessions SET source='sync',sync_id=?,basis='gap',confidence='pinned' WHERE id=?").run(sync, other.id);
  const questions = async () => (await call('/which-days?all=1')).items;
  const initial = await questions();
  assert.equal(initial.length, 2);
  const old = initial.find(x => x.sync_id == null);
  await call('/which-days', { key: old.key, answer: 'keep' });
  assert.deepEqual(await questions(), initial.filter(x => x.sync_id === sync));
  assert.equal((await call('/sessions/' + id)).minutes, 180);
});

test('Previously corrected times stay out of unanswered day suggestions', async t => {
  await seed(t, { confidence: 'exact', gap: true });
  assert.deepEqual((await call('/which-days?all=1')).items, []);
});

test('Suggest only dates on or after the release of this copy', async t => {
  const { id, db } = await seed(t, { gap: true });
  db.prepare('UPDATE sessions SET window_start=?, window_end=?, started_at=?, ended_at=? WHERE id=?')
    .run(launch - 1440 * m, launch + 360 * m, launch, launch + 180 * m, id);
  const [item] = (await call('/which-days?all=1')).items;
  assert.deepEqual(item.days.map(x => x.day), ['2001-12-03']);
  await call('/which-days', { key: item.key, days: { '2001-12-02': 180 } }, 400);
  await call('/which-days', { key: item.key, days: { '2001-12-03': 180 } });
  assert.equal(db.prepare('SELECT min(day) d FROM play_days').get().d, '2001-12-03');
});

for (const method of ['PATCH', 'DELETE']) for (const other of ['changed', 'reused']) {
  test(method + ' refuses a stale editor after a session ID was ' + other, async t => {
    const { id } = await seed(t, { source: 'manual' });
    const route = '/sessions/' + id;
    const first = await call(route);
    const previous = route + '?if_version=' + (first.version || 'old');
    if (other === 'reused') {
      await call(route, null, 200, 'DELETE');
      const replacement = await call('/games', { title: 'The second game' });
      const added = await call('/sessions', { game_id: replacement.id, minutes: 30, note: 'New play' });
      assert.equal(added.id, id, 'SQLite reused the previous session number');
    } else {
      await patch(id, { note: 'My other device' });
    }
    const updated = await call(route);
    const body = method === 'PATCH' ? { note: 'Stale change' } : null;
    for (const suffix of ['&dry_run=true', '']) await call(previous + suffix, body, 409, method);
    assert.deepEqual(await call(route), updated);
    assert.match(updated.version, /^[a-f0-9]{64}$/);
    assert.notEqual(updated.version, first.version);
    const fresh = route + '?if_version=' + updated.version;
    await call(fresh + '&dry_run=true', body, 200, method);
    await call(fresh, body, 200, method);
    if (method === 'DELETE') await call(route, null, 404, 'GET');
    else assert.equal((await call(route)).note, body.note);
  });
}

for (const action of ['baseline', 'play', 'delete']) {
  test('Bulk ' + action + ' leaves the whole selection alone after a change on another device', async t => {
    const { id, game, db } = await seed(t, { source: 'manual' });
    const add = await call('/sessions', { game_id: game, minutes: 45, note: 'Other' });
    const selection = async () => {
      const { items } = await call('/sessions?kind=all&versions=1');
      return { ids: [id, add.id], action, versions: Object.fromEntries(items.map(x => [x.id, x.version || 'old'])) };
    };
    if (action === 'play') await call('/sessions/bulk', { ids: [id, add.id], action: 'baseline' });
    const stale = await selection();
    await patch(add.id, { note: 'Another device' });
    const rows = () => db.prepare('SELECT * FROM sessions ORDER BY id').all();
    const before = rows();
    for (const suffix of ['?dry_run=true', '']) await call('/sessions/bulk' + suffix, stale, 409);
    assert.deepEqual(rows(), before);
    const fresh = await selection();
    await call('/sessions/bulk', { ...fresh, versions: {} }, 409);
    const result = await call('/sessions/bulk', fresh);
    assert.equal(result.count, 2);
    assert.deepEqual(rows().map(x => x.kind), action === 'delete' ? [] : [action, action]);
  });
}

for (const note of ['Kitchen couch', 'New game plus • 夕暮れ', 'Earlier sitting with Dad']) {
  test('Review protects a note saved before upgrading • ' + note, async t => {
    const { db, id } = await seed(t, { gap: true });
    const [q] = (await call('/which-days?all=1')).items;
    db.prepare('UPDATE sessions SET note=? WHERE id=?').run(note, id);
    await call('/which-days', { key: q.key, days: { '2025-05-11': 180 } }, 404);
    assert.equal((await call('/sessions/' + id)).note, note);
    assert.deepEqual((await call('/which-days?all=1')).items, []);
  });
}

async function dailyReport(t, parts=2) {
  const db=library(t);
  const g=await call('/games',{title:'After Hours'});
  const at=(d,h,m=0)=>new Date(2025,4,d,h,m).getTime();
  const from=at(12,4),to=at(13,4);
  const id=(await call('/sessions',{game_id:g.id,minutes:180,started_at:at(13,0,10),note:'My last race'})).id;
  db.prepare("UPDATE entries SET platform='steam' WHERE game_id=?").run(g.id);
  db.prepare(`UPDATE sessions SET source='sync',confidence='pinned',window_start=?,window_end=?,
    minutes=?,ended_at=?,created_at=? WHERE id=?`).run(from,to,180/parts,at(13,0,10+180/parts),to,id);
  if(parts===2) db.prepare(`INSERT INTO sessions(entry_id,source,kind,confidence,window_start,window_end,minutes,created_at)
    SELECT entry_id,'sync','play','window',?,?,90,? FROM sessions WHERE id=?`).run(at(12,19),at(12,23,55),to,id);
  const report=async()=>(await call('/sessions/'+id)).steam_days;
  const rows=()=>db.prepare('SELECT * FROM sessions ORDER BY id').all();
  return {db,id,report,rows};
}

for(const parts of [1,2]) for(const amount of [0,37,180]) {
  test('Steam daily • '+parts+' estimates • '+amount+' minutes yesterday, undo and redo',async t=>{
    const {db,report,rows}=await dailyReport(t,parts);
    const before=rows(), q=await report();
    assert.equal(q.parts,parts);
    assert.deepEqual(q.days.map(d=>[d.day,d.minutes,d.max]),[['2025-05-12',parts===1?0:90,1200],['2025-05-13',parts===1?180:90,240]]);
    const days={'2025-05-13':180-amount,'2025-05-12':amount};
    const body={key:q.key,days};
    await call('/which-days?dry_run=true',body);
    assert.deepEqual(rows(),before);
    const saved=await call('/which-days',body);
    const after=rows();
    assert.ok(after.every(s=>s.basis==='steam-day' && !s.started_at && !s.ended_at && s.confidence==='window'));
    assert.deepEqual(after.map(s=>s.note).filter(Boolean),['My last race']);
    assert.equal(new Date(after.find(s=>s.note).window_start).getDate(),amount===180?12:13);
    assert.equal(after.reduce((n,s)=>n+s.minutes,0),180);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM play_hours').get().n,0);
    const actual=Object.fromEntries(db.prepare('SELECT day,minutes FROM play_days').all().map(r=>[r.day,r.minutes]));
    assert.deepEqual(actual,Object.fromEntries(Object.entries(days).filter(([,v])=>v)));
    assert.equal(db.prepare('SELECT SUM(playtime_min) n FROM entries').get().n,180);
    await call('/which-days',body,409);
    const undo=await call('/changes/'+saved.change.id+'/undo',{});
    assert.deepEqual(rows(),before);
    await call('/changes/'+undo.change.id+'/undo',{});
    assert.deepEqual(rows(),after);
  });
}

for (const action of ['exact','note','observed','excluded','offline','different device','confirmed','gap','removed']) {
  test('Steam daily • reject stale group after '+action,async t=>{
    const {db,id,report,rows}=await dailyReport(t);
    const key=(await report()).key;
    const sql={
      exact:"UPDATE sessions SET confidence='exact' WHERE id="+id,
      note:"UPDATE sessions SET note='Other phone' WHERE id!="+id,
      observed:"INSERT INTO presence(account_id,ext_id,started_at,last_seen_at,session_id) VALUES (1,'1',1,2,"+id+")",
      excluded:'UPDATE entries SET excluded=1',
      offline:"UPDATE sessions SET note='Includes offline play reported on reconnect' WHERE id="+id,
      'different device':"UPDATE sessions SET device='deck' WHERE id="+id,
      confirmed:"UPDATE sessions SET note='The days you said' WHERE id="+id,
      gap:"UPDATE sessions SET basis='gap' WHERE id="+id,
      removed:'DELETE FROM sessions WHERE id!='+id
    };
    if(action==='observed') db.exec("INSERT INTO accounts(platform,name,created_at) VALUES ('steam','s',0)");
    db.exec(sql[action]);
    const before=rows();
    for(const suffix of ['?dry_run=true','']) await call('/which-days'+suffix,{key,days:{'2025-05-12':180}},409);
    assert.deepEqual(rows(),before);
  });
}

test('Steam daily • guard bad minutes, dates, metadata and impossible allocations',async t=>{
  const {db,report,rows}=await dailyReport(t,1);
  const key=(await report()).key,before=rows();
  for (const days of [{'2025-05-11':180},{'2025-05-12':-1},{'2025-05-13':181},{'2025-05-12':1.5},
    {'2025-05-12':'180'},{'2025-05-12':179},{'2025-05-12':null,'2025-05-13':180}])
    await call('/which-days',{key,days},400);
  await call('/which-days',{key,answer:'keep'},400);
  assert.deepEqual(rows(),before);
  db.prepare('UPDATE entries SET hist=?').run(JSON.stringify({release_at:Date.UTC(2025,4,13)}));
  assert.equal(await report(),undefined);
  await call('/which-days',{key,days:{'2025-05-12':180}},409);
});

test('Archived gaps • same game, two reports with pruned sync IDs stay separate',async t=>{
  const {db,id}=await seed(t,{gap:true,confidence:'window'});
  const shift=14*1440*m;
  db.prepare(`INSERT INTO sessions(entry_id,source,kind,minutes,window_start,window_end,confidence,basis,created_at)
    SELECT entry_id,source,kind,75,window_start+?,window_end+?,confidence,basis,created_at+?
    FROM sessions WHERE id=?`).run(shift,shift,shift,id);
  const questions=async()=>(await call('/which-days?all=1')).items;
  const both=await questions();
  assert.deepEqual(both.map(x=>x.minutes),[75,180]);
  assert.notEqual(both[0].key,both[1].key);
  await call('/which-days',{key:both[0].key,answer:'keep'});
  assert.deepEqual(await questions(),[both[1]]);
  await call('/which-days',{key:both[1].key,days:{'2025-05-11':180}});
  assert.deepEqual(await questions(),[]);
  assert.deepEqual(db.prepare('SELECT minutes FROM sessions ORDER BY minutes').all().map(r=>r.minutes),[75,180]);
});

test('Archived gaps • apply the release for this Steam copy before suggesting dates',async t=>{
  const {db}=await seed(t,{gap:true,confidence:'window'});
  db.prepare("UPDATE entries SET platform='steam',title='Last lap',meta='{}',hist=?").run(JSON.stringify({release_at:Date.UTC(2025,4,10)}));
  const [q]=(await call('/which-days?all=1')).items;
  assert.equal(q.days[0].day,'2025-05-10');
  await call('/which-days',{key:q.key,days:{'2025-05-09':180}},400);
  db.prepare('UPDATE entries SET meta=?').run(JSON.stringify({release:'original'}));
  assert.equal((await call('/which-days?all=1')).items[0].days[0].day,'2025-05-07');
});

test('Archived gaps • a stale correction cannot replace the same minutes on a different copy',async t=>{
  const {db}=await seed(t,{gap:true,confidence:'window'});
  const [q]=(await call('/which-days?all=1')).items;
  const body={key:q.key,days:{'2025-05-11':180}};
  await call('/which-days?dry_run=true',body);
  db.prepare("UPDATE entries SET title='Different copy'").run();
  await call('/which-days',body,409);
  await call('/which-days',{key:q.key,answer:'keep'},409);
  assert.equal((await call('/which-days?all=1')).items.length,1);
});

test('Archived gaps • invalid input cannot be silently converted to zero or rounded',async t=>{
  await seed(t,{gap:true,confidence:'window'});
  const [q]=(await call('/which-days?all=1')).items;
  for (const value of ['',false,null,-1,0.1,'0',[]]) {
    const body={key:q.key,days:{'2025-05-10':value,'2025-05-11':180}};
    for(const suffix of ['?dry_run=true','']) await call('/which-days'+suffix,body,400);
  }
  assert.deepEqual((await call('/which-days?all=1')).items,[q]);
});

for (const action of ['excluded','legacy','conflicting','changed due to note','changed time','exact time']) {
  test('Archived gaps • guard both preview and save after '+action,async t=>{
    const {db,id}=await seed(t,{gap:true,confidence:'window'});
    db.prepare(`INSERT INTO sessions(entry_id,source,kind,minutes,window_start,window_end,confidence,basis,created_at)
      SELECT entry_id,source,kind,20,window_start,window_end,confidence,basis,created_at FROM sessions WHERE id=?`).run(id);
    const [q]=(await call('/which-days?all=1')).items;
    assert.equal(q.minutes,200);
    const body={key:q.key,days:{'2025-05-11':200}};
    let status=409;
    if (action==='excluded') { db.exec('UPDATE entries SET excluded=1'); status=404; }
    if (action==='legacy') body.key=q.entry_id+':';
    if (action==='conflicting') { body.answer='keep'; status=400; }
    if (action==='changed due to note') db.prepare("UPDATE sessions SET note='Personal' WHERE id=?").run(id);
    if (action==='changed time') db.prepare('UPDATE sessions SET window_start=window_start+? WHERE id=?').run(m,id);
    if (action==='exact time') db.prepare("UPDATE sessions SET confidence='exact' WHERE id=?").run(id);
    const rows=()=>db.prepare('SELECT * FROM sessions ORDER BY id').all();
    const before=rows();
    for(const suffix of ['?dry_run=true','']) await call('/which-days'+suffix,body,status);
    assert.deepEqual(rows(),before);
  });
}

test('Review the streak across a year boundary within one platform',async t=>{
  const db=library(t);
  const g=await call('/games',{title:'Portal 2'});
  const ids=[];
  for(const day of [29,31,32,33]){
    const r=await call('/sessions',{game_id:g.id,minutes:45,started_at:new Date(2025,11,day,18).getTime()});
    ids.push(r.id);
  }
  db.prepare("UPDATE entries SET platform='steam' WHERE game_id=?").run(g.id);
  db.exec("UPDATE sessions SET source='sync',minutes=minutes");
  const s=await call('/stats?range=all&platform=steam');
  assert.equal(s.streaks.longest,3);
  assert.equal(s.streaks.longest_end,'2026-01-02');
  const page=await call('/sessions?from=2025-12-31&to=2026-01-02&platform=steam');
  assert.deepEqual(page.items.map(r=>r.id).sort((a,b)=>a-b),ids.slice(1));
});

async function shortSteam(t,{startM=2,windowH=6,endM=0,minutes=137}={}) {
  const api=await dailyReport(t,1);
  const end=new Date(2025,4,13,1,endM).getTime();
  const start=new Date(2025,4,12,22,startM).getTime();
  api.db.prepare(`UPDATE sessions SET window_start=?,window_end=?,created_at=?,started_at=?,
    ended_at=?,minutes=? WHERE id=?`).run(end-windowH*60*m,end,end,start,start+minutes*m,minutes,api.id);
  api.db.prepare('UPDATE entries SET playtime_min=?').run(minutes);
  return api;
}

for (const choice of [137,103,77]) {
  test('Steam overnight • six-hour check • '+choice+' minutes before midnight',async t=>{
    const {report,rows,db}=await shortSteam(t);
    const q=await report(),original=rows();
    assert.deepEqual(q?.days.map(d=>[d.minutes,d.max]),[[118,300],[19,60]]);
    const answer={key:q.key,days:{'2025-05-12':choice,'2025-05-13':137-choice}};
    await call('/which-days?dry_run=true',answer);
    assert.deepEqual(rows(),original);
    const saved=await call('/which-days',answer);
    const after=rows();
    assert.ok(after.every(s=>!s.started_at && !s.ended_at && s.basis==='steam-day'));
    assert.deepEqual(after.map(s=>s.note).filter(Boolean),['My last race']);
    assert.deepEqual(db.prepare('SELECT day,minutes FROM play_days ORDER BY day').all()
      .map(s=>[s.day,s.minutes]),Object.entries(answer.days).filter(([,v])=>v));
    assert.equal(await report(),undefined);
    await call('/which-days',answer,409);
    await call('/changes/'+saved.change.id+'/undo',{});
    assert.deepEqual(rows(),original);
  });
}

for(const reason of ['fits today','no room','protected time','old key','archived','boundaries']) {
  test('Steam overnight • '+reason,async t=>{
    const {db,report,rows}=await shortSteam(t);
    if(reason==='archived') {
      db.exec("UPDATE sessions SET sync_id=NULL");
      assert.equal((await report())?.minutes,137);
      return;
    }
    const before=await report();
    if(reason==='old key' || reason==='boundaries') {
      assert.ok(before);
      if(reason==='old key') db.exec("UPDATE sessions SET note='Another edit'");
      const original=rows();
      await call('/which-days',{key:before.key,days:{'2025-05-12':76,'2025-05-13':61}},reason==='old key'?409:400);
      assert.deepEqual(rows(),original);
      return;
    }
    db.exec({
      'fits today':'UPDATE sessions SET started_at=started_at-3600000,ended_at=ended_at-3600000',
      'no room':'UPDATE sessions SET window_start=started_at,window_end=ended_at',
      'protected time':"UPDATE sessions SET confidence='exact'"
    }[reason]);
    assert.equal(await report(),undefined);
  });
}
