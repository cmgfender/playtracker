import { simulateLegacyUndo } from './suite/helpers/legacy-transfer.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, renameSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as engine from '../src/embedded.js';
import { transferRepairs } from '../src/services/changes.js';
import { openDb } from '../src/db.js';

function start(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vestigo-review-'));
  const options = { dbFile: join(dir, 'sample.db'), scheduler: false, platforms: [] };
  t.after(() => { engine.stop(); rmSync(dir, {recursive: true, force: true}); });
  engine.start(options);
  return () => { engine.stop(); engine.start(options); };
}

async function call(method, path, body) {
  const response = await engine.handle({
    method, url: '/api/v1' + path,
    headers: { host: 'local', 'content-type': 'application/json' },
    body: body ? Buffer.from(JSON.stringify(body)).toString('base64') : null
  });
  const result = JSON.parse(Buffer.from(response.body).toString() || 'null');
  assert.ok(response.status >= 200 && response.status < 300, JSON.stringify(result));
  return result;
}

test('a corrected platform follows its minutes across restarts', async t => {
  const reopen = start(t);
  const game = await call('POST', '/games', {
    title: 'Clock', played_on: 'PS2',
    history: {minutes: 240, first_played_at: '2020-02-12', last_played_at: '2020-02-16'}
  });
  const platforms = async () => (await call('GET','/stats?range=year:2020&estimates=include')).platforms;
  const before = await platforms();
  assert.deepEqual(before, [{ platform: 'ps2', minutes: 240 }]);
  const corrected = await call('PATCH', '/entries/' + game.entries[0].id, {played_on:'PS3'});
  assert.equal(corrected.entries[0].platform, 'ps3');
  const immediately = await platforms();
  reopen();
  const afterRestart = await platforms();
  await call('POST', '/changes/' + corrected.change.id + '/undo');
  assert.deepEqual(await platforms(), before);
  const wanted = [{platform: 'ps3', minutes: 240}];
  assert.deepEqual([immediately, afterRestart], [wanted, wanted]);
});

test('new manual play counts even if an older copy is excluded', async t => {
  start(t);
  const game = await call('POST','/games',{title:'Clock'});
  const old = await call('POST','/sessions',{game_id: game.id, minutes:60});
  await call('PATCH','/entries/' + old.entry_id, {excluded:true});
  await call('POST','/sessions',{game_id: game.id, minutes:90});
  const included = await call('GET', '/sessions');
  const lifetime = await call('GET', '/stats/lifetime');
  assert.deepEqual([included.total, included.total_minutes, lifetime.total_minutes], [1, 90, 90]);
});

for (const separate of [false,true]) test('undoing Add Game restores an existing title after '+(separate?'a separate copy':'an automatic merge'),async t=>{
  start(t);
  const game = await call('POST','/games',{title:'Clock',status:'completed',played_on:'PC'});
  const add = await call('POST','/games',{
    title:'Clock',status:'playing',played_on:'Xbox',...(separate?{separate_system:true,merge:false}:{}),
    history:{minutes:180,first_played_at:'2023-07-01',last_played_at:'2023-07-08'}
  });
  assert.equal(add.id===game.id,!separate);
  if (separate) assert.equal((await call('GET','/games/'+game.id)).status,'completed');
  assert.equal(add.change.can_undo, true);
  await call('POST','/changes/' + add.change.id + '/undo');
  const after = await call('GET','/games/' + game.id);
  assert.equal(after.entries.length, game.entries.length);
  assert.equal(after.status, 'completed');
});

test('editing and deleting manual play recalculates last played across restart and undo', async t => {
  const reopen = start(t);
  const g = await call('POST', '/games', { title: 'Clock' });
  const last = async () => (await call('GET', '/games/' + g.id)).last_played_at;
  const post = ended_at => call('POST', '/sessions', { game_id: g.id, minutes: 60, ended_at });
  const a = await post('2023-05-01T13:00Z');
  const b = await post('2024-05-01T13:00Z');
  await call('PATCH', '/sessions/' + b.id, { started_at: '2022-05-01T12:00Z', ended_at: '2022-05-01T13:00Z' });
  assert.equal(await last(), a.ended_at);
  await call('DELETE', '/sessions/' + b.id);
  const del = await call('DELETE', '/sessions/' + a.id);
  reopen();
  assert.equal(await last(), null);
  await call('POST', '/changes/' + del.change.id + '/undo');
  assert.equal(await last(), a.ended_at);
});

test('exact manual times must accommodate minutes on create and partial edits', async t => {
  start(t);
  const g = await call('POST', '/games', { title: 'Clock' });
  const session = { game_id: g.id, minutes: 90, ended_at: '2024-05-01T13:00Z' };
  const short = { started_at: '2024-05-01T12:55Z' };
  await assert.rejects(call('POST', '/sessions', { ...session, ...short }), /minutes do not fit/);
  const s = await call('POST', '/sessions', session);
  await assert.rejects(call('PATCH', '/sessions/' + s.id, short), /minutes do not fit/);
  assert.equal((await call('GET', '/sessions/' + s.id)).started_at, s.started_at);
});

test('upgrading a v24 library repairs both stale daily and hourly platform totals', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'vestigo-v24-'));
  const dbFile = join(dir, 'library.db');
  t.after(() => { engine.stop(); rmSync(dir, { recursive: true, force: true }); });
  engine.start({ dbFile, scheduler: false, platforms: [] });
  const game = await call('POST', '/games', { title: 'Clock' });
  await call('POST', '/sessions', { game_id: game.id, minutes: 90, ended_at: '2024-05-01T13:00Z' });
  await call('GET', '/stats?range=year:2024');
  engine.stop();
  const old = openDb(dbFile);
  old.exec(`DROP TRIGGER entries_platform_sync;
    UPDATE entries SET platform = 'ps3';
    PRAGMA user_version = 24;`);
  old.close();
  const db = openDb(dbFile);
  try {
    for (const table of ['play_days', 'play_hours']) {
      const rows = db.prepare(`SELECT DISTINCT platform FROM ${table}`).all();
      assert.deepEqual(rows.map(r => r.platform), ['ps3']);
    }
  } finally { db.close(); }
});

test('manual edits and bulk deletion preserve an independently reported play date', async t => {
  const restart = start(t);
  const g = await call('POST', '/games', { title: 'Clock' });
  const entry = g.entries[0].id;
  const last = async () => (await call('GET', '/games/' + g.id)).entries.find(e => e.id === entry).last_played_at;
  const reported = '2024-01-01T10:00:00Z';
  await call('POST', '/entries/' + entry + '/playtime', { playtime_minutes: 60, last_played_at: reported });
  const add = ended_at => call('POST', '/sessions', { game_id: g.id, minutes: 25, ended_at });
  const a = await add('2024-06-01T10:00:00Z');
  const b = await add('2024-07-01T10:00:00Z');
  const body = { ids: [b.id, a.id, b.id], action: 'delete' };
  await call('POST', '/sessions/bulk?dry_run=true', body);
  assert.equal(await last(), b.ended_at);
  const deleted = await call('POST', '/sessions/bulk', body);
  restart();
  assert.equal(await last(), Date.parse(reported));
  await call('POST', '/changes/' + deleted.change.id + '/undo');
  assert.equal(await last(), b.ended_at);
});

test('undoing a metadata-only merge restores the original status and console', async t => {
  start(t);
  const g = await call('POST', '/games', { title: 'Clock', status: 'completed', played_on: 'PS2' });
  const merged = await call('POST', '/games', { title: 'Clock', status: 'playing', played_on: 'PS3' });
  assert.equal(merged.change.can_undo, true);
  await call('POST', '/changes/' + merged.change.id + '/undo');
  const restored = await call('GET', '/games/' + g.id);
  assert.equal(restored.status, g.status);
  assert.deepEqual(restored.entries, g.entries);
});

test('a late total cannot hide newer manual play, even after restart and undo', async t => {
  const restart = start(t);
  const g = await call('POST', '/games', { title: 'Out of order' });
  const s = await call('POST', '/sessions', { game_id: g.id, minutes: 60, ended_at: '2025-03-10T12:00Z' });
  const last = async () => (await call('GET', '/games/' + g.id)).entries.find(e => e.id === s.entry_id).last_played_at;
  const reported = '2024-01-02T10:00Z';
  for (const total of [30, 60, 90]) {
    await call('POST', '/entries/' + s.entry_id + '/playtime', { playtime_minutes: total, last_played_at: reported });
    assert.equal(await last(), s.ended_at);
  }
  restart();
  const del = await call('DELETE', '/sessions/' + s.id);
  assert.equal(await last(), Date.parse(reported));
  await call('POST', '/changes/' + del.change.id + '/undo');
  assert.equal(await last(), s.ended_at);
});

test('clearing a manual session boundary cannot move its minutes to the creation date', async t => {
  start(t);
  const g = await call('POST', '/games', { title: 'Missing time' });
  const s = await call('POST', '/sessions', { game_id: g.id, minutes: 40, ended_at: '2022-02-15T12:00Z' });
  for (const patch of [{ ended_at: null }, { started_at: '' }, { started_at: null, ended_at: null }]) {
    await assert.rejects(call('PATCH', '/sessions/' + s.id, patch), /manual session needs/);
  }
  assert.equal((await call('GET', '/sessions/' + s.id)).ended_at, s.ended_at);
});

test('undoing Add Game must not cascade-delete a later session', async t => {
  const restart = start(t);
  const game = await call('POST', '/games', { title: 'Later play' });
  const play = await call('POST', '/sessions', { game_id: game.id, minutes: 45 });
  const undo = await call('POST', '/changes/' + game.change.id + '/undo');
  restart();
  assert.equal((await call('GET', '/sessions/' + play.id)).minutes, 45);
  assert.equal((await call('GET', '/stats/lifetime')).total_minutes, 45);
  assert.ok(undo.kept > 0);
});

test('undoing a first counted play keeps later play on its new copy', async t => {
  start(t);
  const game = await call('POST', '/games', { title: 'Two sessions' });
  await call('PATCH', '/entries/' + game.entries[0].id, { excluded: true });
  const add = minutes => call('POST', '/sessions', { game_id: game.id, minutes });
  const first = await add(20);
  const second = await add(50);
  const undo = await call('POST', '/changes/' + first.change.id + '/undo');
  assert.equal((await call('GET', '/sessions/' + second.id)).minutes, 50);
  assert.equal((await call('GET', '/stats/lifetime')).total_minutes, 50);
  await call('POST', '/changes/' + undo.change.id + '/undo');
  assert.equal((await call('GET', '/stats/lifetime')).total_minutes, 70);
});

test('undoing the newest manual session keeps a backdated session logged later', async t => {
  start(t);
  const game = await call('POST', '/games', { title: 'Backdated' });
  const add = ended_at => call('POST', '/sessions', { game_id: game.id, minutes: 30, ended_at });
  const first = await add('2025-06-12T10:00Z');
  const earlier = await add('2025-03-01T10:00Z');
  await call('POST', '/changes/' + first.change.id + '/undo');
  const after = await call('GET', '/games/' + game.id);
  assert.equal(after.last_played_at, earlier.ended_at);
  assert.equal(after.entries[0].last_played_at, earlier.ended_at);
});

test('Librarian preserves the signed correction across restarts and new account reports', async t => {
  const reopen = start(t);
  const acc = await call('POST','/accounts',{platform:'custom',name:'Meter',config:{}});
  const report = mins => call('POST','/accounts/'+acc.id+'/report',{games:[{id:'a',title:'Clock',playtime_minutes:mins}]});
  await report(9000);
  const game = (await call('GET','/games')).items[0];
  const entry = async () => (await call('GET','/games/'+game.id)).entries[0];
  const actions = [{type:'hours',game:game.id,entry:(await entry()).id,expected:9000,minutes:7200}];
  const preview = await call('POST','/librarian/apply?dry_run=true',{actions});
  assert.equal((await entry()).playtime_min,9000);
  await call('POST','/librarian/apply',{actions,version:preview.version});
  reopen();
  await report(9000);
  assert.equal((await entry()).playtime_min,7200);
  await report(9300);
  assert.equal((await entry()).playtime_min,7500);
  await assert.rejects(call('POST','/librarian/apply',{actions,version:preview.version}),/library changed/i);
});

test('Librarian moves earlier hours between releases as a single reversible change', async t => {
  start(t);
  const add = title => call('POST','/games',{title,played_on:'PS2',history:{minutes:240,year:2020}});
  const a = await add('First');
  const b = await add('Second');
  const totals = () => Promise.all([a,b].map(async g => (await call('GET','/games/'+g.id)).entries.reduce((n,e)=>n+e.playtime_min,0)));
  const actions = [{type:'transfer',game:a.id,target:b.id,entry:a.entries[0].id,minutes:90,platform:'PS3',year:2021}];
  const {version} = await call('POST','/librarian/apply?dry_run=true',{actions});
  assert.deepEqual(await totals(),[240,240]);
  const r = await call('POST','/librarian/apply',{actions,version});
  assert.deepEqual(await totals(),[150,330]);
  const u = await call('POST','/changes/'+r.change.id+'/undo');
  assert.deepEqual(await totals(),[240,240]);
  await call('POST','/changes/'+u.change.id+'/undo');
  assert.deepEqual(await totals(),[150,330]);
});

test('a batch cannot partially apply, change after preview or undo just one member', async t => {
  start(t);
  const add = title => call('POST','/games',{title,history:{minutes:60,year:2020}});
  const games = [await add('Clock A'),await add('Clock B')];
  const actions = games.map(g => ({type:'hours',game:g.id,entry:g.entries[0].id,minutes:45}));
  const total = async () => (await call('GET','/stats/lifetime')).total_minutes;
  const preview = body => call('POST','/librarian/apply?dry_run=true',{actions:body});
  await assert.rejects(preview([actions[0],{...actions[1],minutes:-1}]),/valid total/);
  await assert.rejects(preview([actions[0],actions[0]]),/one at a time/);
  assert.equal(await total(),120);
  const {version} = await preview(actions);
  await assert.rejects(call('POST','/librarian/apply',{actions}),/Preview/);
  await assert.rejects(call('POST','/librarian/apply',{actions:actions.slice(0,1),version}),/library changed/i);
  const saved = await call('POST','/librarian/apply',{actions,version});
  assert.equal(await total(),90);
  await call('POST','/changes/'+saved.change.id+'/undo');
  assert.equal(await total(),120);
});

test('Librarian decisions survive reopening and can be undone without losing time', async t => {
  const reopen = start(t);
  await call('POST','/games',{title:'Missing cover'});
  const issue = async () => (await call('GET','/librarian')).issues.find(x => x.group === 'Details');
  const {id} = await issue();
  const decide = state => call('POST','/librarian/decision',{id,state});
  await decide('later');
  reopen();
  assert.equal((await issue()).state,'later');
  const kept = await decide('kept');
  assert.equal((await issue()).state,'kept');
  await call('POST','/changes/'+kept.change.id+'/undo');
  assert.equal((await issue()).state,'later');
  await decide('open');
  assert.equal((await issue()).state,'open');
});

test('heatmaps follow the platform filter including estimated history, with independent caches', async t => {
  start(t);
  for (const [played_on, minutes] of [['PS2',120],['PS3',60]]) {
    await call('POST','/games',{title:'Console ' + played_on,played_on,history:{minutes,first_played_at:'2020-04-14',last_played_at:'2020-04-14'}});
  }
  const heat = async filter => Object.values((await call('GET','/stats/heatmap?year=2020&estimates=include' + filter)).days).reduce((a,b) => a+b,0);
  assert.equal(await heat(''),180);
  assert.equal(await heat('&platform=ps2'),120);
  assert.equal(await heat('&platform=ps3'),60);
  assert.equal(await heat('&platform=steam'),0);
  assert.equal(await heat(''),180);
});

test('all time starts on the actual first day and counts calendar days through DST', async t => {
  const tz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  t.after(() => { if (tz == null) delete process.env.TZ; else process.env.TZ = tz; });
  start(t);
  const g = await call('POST','/games',{title:'Spring forward'});
  await call('POST','/sessions',{game_id:g.id,minutes:120,ended_at:'2025-03-09T17:00:00-04:00'});
  const s = await call('GET','/stats?range=all&group=day');
  assert.equal(s.series[0].key,'2025-03-09');
  const {computeStats} = await import('../src/services/stats.js');
  const db = openDb(':memory:');
  try {
    for (const date of ['2025-03-10T00:15:00','2025-11-03T23:45:00']) {
      const week = computeStats(db,{range:'7d',now:Date.parse(date)});
      assert.deepEqual(week.weekday_counts,[1,1,1,1,1,1,1]);
    }
  } finally { db.close(); }
});

test('undo older of two hour fixes',async t=>{
 start(t);
 const acc=await call('POST','/accounts',{platform:'custom',name:'Meter',config:{}});
 const report=mins=>call('POST','/accounts/'+acc.id+'/report',{games:[{id:'a',title:'Clock',playtime_minutes:mins}]});
 await report(9000);
 const id=(await call('GET','/games')).items[0].id;
 const read=async()=> (await call('GET','/games/'+id)).entries[0];
 const fix=async minutes=>{
 const e=await read();
 const actions=[{type:'hours',game:id,entry:e.id,expected:e.playtime_min,minutes}];
 const {version}=await call('POST','/librarian/apply?dry_run=true',{actions});
 return call('POST','/librarian/apply',{actions,version});
 };
 const a=await fix(7200);
 await fix(6900);
 await assert.rejects(call('POST','/changes/'+a.change.id+'/undo'), /newer hours correction/);
 const e=await read();
 assert.equal(e.playtime_min,6900); assert.equal(e.playtime_min,9000+e.adjustment_min);
 await report(9300);assert.equal((await read()).playtime_min,7200);
});
test('stale preview when other library game changes',async t=>{
 start(t);
 const g=await call('POST','/games',{title:'Source',history:{year:2020,minutes:150}});
 const actions=[{type:'hours',game:g.id,entry:g.entries[0].id,minutes:120}];
 const {version,effect}=await call('POST','/librarian/apply?dry_run=true',{actions});
 await call('POST','/games',{title:'New',history:{year:2020,minutes:100}});
 await assert.rejects(call('POST','/librarian/apply',{actions,version}),/library changed/i);
 assert.equal(effect.total.after,120); assert.equal((await call('GET','/stats/lifetime')).total_minutes,250);
});

test('restore checks the preview, preserves settings, rebuilds charts and keeps a fresh recovery copy', async t => {
  const reopen = start(t);
  const add = title => call('POST','/games',{title,history:{minutes:60,first_played_at:'2020-03-02',last_played_at:'2020-03-02'}});
  await add('Saved');
  const point = await call('POST','/backups',{});
  const route = '/backups/'+point.name+'/restore';
  const preview = () => call('POST',route+'?dry_run=true',{});
  const apply = p => call('POST',route,{token:p.token});
  const total = async () => (await call('GET','/stats/lifetime')).total_minutes;
  const first = await preview();
  await add('Later');
  await assert.rejects(apply(first),/changed/);
  assert.equal(await total(),120);
  await call('PUT','/settings',{fixes_keep:300});
  const current = await preview();
  assert.equal(current.before.minutes,120);
  assert.equal(current.after.minutes,60);
  assert.equal(current.games.removed,1);
  assert.equal(current.games.examples[0].before.title,'Later');
  assert.equal(await total(),120);
  const result = await apply(current);
  assert.ok((await call('GET','/backups')).files.some(x => x.name === result.safety));
  await assert.rejects(apply(current),/changed/);
  reopen();
  assert.equal(await total(),60);
  assert.equal((await call('GET','/settings')).fixes_keep,300);
  assert.equal((await call('GET','/stats?range=year:2020')).total_minutes,60);
  const original = await call('POST','/backups/'+result.safety+'/restore?dry_run=true',{});
  assert.equal(original.after.minutes,120);
  await call('POST','/accounts',{platform:'custom',name:'Other',config:{}});
  await assert.rejects(preview(),/different linked accounts/);
});

test('Librarian explains chart totals by game, date setting and excluded copy', async t => {
  start(t);
  const a = await call('POST','/games',{title:'Dated',history:{first_played_at:'2020-03-01',last_played_at:'2020-03-02',minutes:120}});
  const b = await call('POST','/games',{title:'Hidden copy',history:{year:2021,minutes:90}});
  await call('PATCH','/entries/'+b.entries[0].id,{excluded:true});
  const report = async () => (await call('GET','/librarian')).ledger;
  const expected = {total:120,recorded:0,dated:120,undated:0,excluded:90,charted:120,include:true,difference:0,chart_difference:0};
  assert.deepEqual(await report(),expected);
  assert.deepEqual(await call('GET','/librarian/hours/'+a.id),{...expected,excluded:0});
  await call('PUT','/settings',{stats_estimates:'exclude'});
  assert.deepEqual(await report(),{...expected,include:false,charted:0});
  await assert.rejects(call('GET','/librarian/hours/9999'),/Game not found/);
});

test('a failure inserting restored games rolls back deletions, including recent changes and chart data', async t => {
  const dir = mkdtempSync(join(tmpdir(),'vestigo-rollback-'));
  const dbFile = join(dir,'library.db');
  t.after(() => { engine.stop(); rmSync(dir,{force:true,recursive:true}); });
  engine.start({dbFile,scheduler:false,platforms:[]});
  const add = title => call('POST','/games',{title,history:{year:2020,minutes:120}});
  await add('Saved');
  const point = await call('POST','/backups',{});
  await add('More');
  const setup = openDb(dbFile);
  setup.exec("CREATE TRIGGER simulated_failure BEFORE INSERT ON games BEGIN SELECT RAISE(ABORT,'Simulated disk error'); END;");
  const snapshot = () => ['games','entries','sessions','changes','play_days','play_hours'].map(table =>
    setup.prepare('SELECT * FROM '+table).all());
  try {
    const before = snapshot();
    const route = '/backups/'+point.name+'/restore';
    const {token} = await call('POST',route+'?dry_run=true',{});
    await assert.rejects(call('POST',route,{token}),/Simulated disk error|Internal server error/i);
    assert.deepEqual(snapshot(),before);
    assert.equal((await call('GET','/stats/lifetime')).total_minutes,240);
  } finally { setup.close(); }
});

test('a chained transfer requires reverse order, including after restart', async t => {
  const restart = start(t);
  const add = title => call('POST','/games',{title,history:{minutes:240,year:2020}});
  const a = await add('First'), b = await add('Second'), c = await add('Third');
  const move = async (from,to,entry,minutes) => {
    const actions = [{type:'transfer',game:from.id,target:to.id,entry,minutes,platform:'PS3',year:2021}];
    const {version} = await call('POST','/librarian/apply?dry_run=true',{actions});
    return call('POST','/librarian/apply',{actions,version});
  };
  const undo = r => call('POST','/changes/'+r.change.id+'/undo');
  const first = await move(a,b,a.entries[0].id,90);
  const dest = (await call('GET','/games/'+b.id)).entries.find(e => e.playtime_min === 90);
  const second = await move(b,c,dest.id,60);
  restart();
  await assert.rejects(undo(first),/newer correction/);
  const total = async () => (await call('GET','/stats/lifetime')).total_minutes;
  assert.equal(await total(),720);
  await undo(second);
  await undo(first);
  restart();
  assert.equal(await total(),720);
  for (const g of [a,b,c]) assert.equal((await call('GET','/games/'+g.id)).entries[0].playtime_min,240);
});

test('same second imports keep distinct, readable snapshots', async t => {
  start(t);
  const now = Date.now();
  t.mock.method(Date,'now',()=>now);
  const a = await call('POST','/games',{title:'One',history:{minutes:80,year:2020}});
  const b = await call('POST','/games',{title:'Two',history:{minutes:80,year:2020}});
  for (const minutes of [70,60]) {
    const actions = [a,b].map(g=>({type:'hours',game:g.id,entry:g.entries[0].id,minutes}));
    const {version} = await call('POST','/librarian/apply?dry_run=true',{actions});
    await call('POST','/librarian/apply',{actions,version});
  }
  const files = (await call('GET','/backups')).files.filter(f=>f.kind==='before-import');
  assert.equal(files.length,2);
  const totals = [];
  for (const f of files) totals.push((await call('POST','/backups/'+f.name+'/restore?dry_run=true',{})).after.minutes);
  assert.deepEqual(totals.sort(),[140,160]);
});

test('restore reveals note and session changes without leaking text', async t => {
  start(t);
  const a = await call('POST','/games',{title:'First'});
  const play = await call('POST','/sessions',{game_id:a.id,minutes:30});
  const point = await call('POST','/backups',{});
  await call('PATCH','/games/'+a.id,{notes:'Personal note',rating:5,status:'playing'});
  await call('PATCH','/sessions/'+play.id,{note:'Private session'});
  const p = await call('POST','/backups/'+point.name+'/restore?dry_run=true',{});
  assert.equal(p.games.modified,1);
  assert.ok(p.games.examples[0].fields.includes('notes'));
  assert.equal(p.games.recordsChanged.sessions,1);
  assert.doesNotMatch(JSON.stringify(p),/Personal note|Private session/);
});

test('regroup merges three releases with one exact ID, preview and undo included',async t=>{
  const dir = mkdtempSync(join(tmpdir(),'regroup-'));
  const options = {dbFile:join(dir,'group.db'),scheduler:false,platforms:[]};
  t.after(()=>{engine.stop();rmSync(dir,{recursive:true,force:true});});
  engine.start(options);
  for (const title of ['Red','Blue','Yellow']) await call('POST','/games',{title});
  engine.stop();
  const db = openDb(options.dbFile);
  db.exec("INSERT OR REPLACE INTO game_meta(game_id,igdb_id,matched_by,fetched_at) SELECT id,11,'manual',1 FROM games");
  db.close();
  engine.start(options);
  await call('POST','/igdb/regroup?dry_run=true',{});
  assert.equal((await call('GET','/games')).total,3);
  const result = await call('POST','/igdb/regroup',{});
  assert.equal((await call('GET','/games')).total,1);
  await call('POST','/changes/'+result.change.id+'/undo');
  assert.equal((await call('GET','/games')).total,3);
});

test('undo of a transfer refuses to erase a later correction on the destination', async t => {
  start(t);
  const add = title => call('POST','/games',{title,history:{minutes:240,year:2020}});
  const a = await add('One'), b = await add('Two');
  const apply = async action => {
    const actions = [action];
    const {version} = await call('POST','/librarian/apply?dry_run=true',{actions});
    return call('POST','/librarian/apply',{actions,version});
  };
  const transfer = await apply({type:'transfer',game:a.id,target:b.id,entry:a.entries[0].id,minutes:90,platform:'PS3',year:2021});
  const copy = (await call('GET','/games/'+b.id)).entries.find(e => e.playtime_min === 90);
  await apply({type:'hours',game:b.id,entry:copy.id,minutes:150});
  await assert.rejects(call('POST','/changes/'+transfer.change.id+'/undo'),/newer correction/);
  assert.equal((await call('GET','/stats/lifetime')).total_minutes,540);
});

test('legacy transfer repair requires a current preview, preserves a separate backup and cannot replay the bug', async t => {
  const dir = mkdtempSync(join(tmpdir(),'legacy-transfer-'));
  const options = {dbFile:join(dir,'fixture.db'),scheduler:false,platforms:[]};
  t.after(()=>{ engine.stop(); rmSync(dir,{recursive:true,force:true}); });
  engine.start(options);
  const add = title => call('POST','/games',{title,history:{minutes:240,year:2020}});
  const a = await add('One'), b = await add('Two');
  const actions = [{type:'transfer',game:a.id,target:b.id,entry:a.entries[0].id,minutes:90,platform:'PS3',year:2021}];
  const {version} = await call('POST','/librarian/apply?dry_run=true',{actions});
  const move = await call('POST','/librarian/apply',{actions,version});
  const undo = await call('POST','/changes/'+move.change.id+'/undo');
  const id = undo.change.id;
  assert.equal((await call('GET','/librarian')).repairs,0);
  engine.stop();
  const db = openDb(options.dbFile);
  simulateLegacyUndo(db,id,b.id);
  // A subsequent edit of either title must block the repair.
  db.exec('SAVEPOINT edited');
  db.prepare('UPDATE entries SET playtime_min=playtime_min+1 WHERE id=?').run(a.entries[0].id);
  assert.equal(transferRepairs(db,id)[0].blocked,true);
  db.exec('ROLLBACK TO edited; RELEASE edited');
  db.close();
  engine.start(options);
  const path = '/changes/'+id+'/undo';
  const preview = () => call('POST',path+'?dry_run=true',{});
  const total = async () => (await call('GET','/stats/lifetime')).total_minutes;
  assert.equal((await call('GET','/librarian')).repairs,1);
  const first = await preview();
  assert.deepEqual([first.before,first.after],[480,420]);
  await assert.rejects(call('POST',path,{}),/Preview/);
  await call('PATCH','/games/'+b.id,{notes:'Preserve this note'});
  await assert.rejects(call('POST',path,{repair:first.version}),/Preview/);
  assert.equal(await total(),480);
  const backups = join(dir,'backups');
  renameSync(backups,join(dir,'saved'));
  writeFileSync(backups,'blocked');
  const unavailable = await preview();
  await assert.rejects(call('POST',path,{repair:unavailable.version}),/recovery copy/);
  assert.equal(await total(),480);
  unlinkSync(backups);
  const current = await preview();
  const result = await call('POST',path,{repair:current.version});
  assert.equal(await total(),420);
  assert.equal((await call('GET','/games/'+b.id)).notes,'Preserve this note');
  assert.equal((await call('GET','/librarian')).repairs,0);
  assert.equal((await call('POST','/backups/'+result.safety+'/restore?dry_run=true',{})).after.minutes,480);
  await assert.rejects(call('POST','/changes/'+result.change.id+'/undo'),/recovery copy/);
  await assert.rejects(call('POST',path,{repair:current.version}),/Preview|Refresh/);
  engine.stop();
  engine.start(options);
  assert.equal(await total(),420);
});

test('a history-only edit invalidates a Librarian preview even with unchanged minutes', async t => {
  const dir = mkdtempSync(join(tmpdir(),'review-version-'));
  const dbFile = join(dir,'fixture.db');
  t.after(() => { engine.stop(); rmSync(dir,{recursive:true,force:true}); });
  engine.start({dbFile,scheduler:false,platforms:[]});
  const g = await call('POST','/games',{title:'Clock',history:{minutes:180,year:2021}});
  const actions = [{type:'hours',game:g.id,entry:g.entries[0].id,minutes:150}];
  const {version} = await call('POST','/librarian/apply?dry_run=true',{actions});
  const other = openDb(dbFile);
  other.prepare("UPDATE entries SET hist=json_set(hist,'$.manual.ack',1) WHERE id=?").run(g.entries[0].id);
  other.close();
  await assert.rejects(call('POST','/librarian/apply',{actions,version}),/library changed/i);
  assert.equal((await call('GET','/games/'+g.id)).entries[0].playtime_min,180);
});

test('startup rejects a failed SQLite quick check before migrations or title updates', t => {
  const dir = mkdtempSync(join(tmpdir(),'startup-check-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'test.db');
  const db = openDb(file);
  db.exec('CREATE TABLE sample(n INTEGER CHECK(n>=0)); PRAGMA ignore_check_constraints=ON; INSERT INTO sample VALUES(-1)');
  db.close();
  assert.throws(() => openDb(file), /integrity check/);
});

test('restore compares changed metadata, tags and per-copy history without sharing their text', async t => {
  const dir = mkdtempSync(join(tmpdir(),'metadata-review-'));
  const options = {dbFile:join(dir,'fixture.db'),scheduler:false,platforms:[]};
  t.after(()=>{engine.stop();rmSync(dir,{recursive:true,force:true});});
  engine.start(options);
  const g = await call('POST','/games',{title:'First',history:{minutes:30,year:2020}});
  const point = await call('POST','/backups',{});
  engine.stop();
  const db = openDb(options.dbFile);
  db.prepare("INSERT OR REPLACE INTO game_meta(game_id,igdb_id,matched_by,fetched_at,summary) VALUES(?,11,'manual',1,'private description')").run(g.id);
  db.prepare("INSERT INTO game_tags(game_id,kind,name) VALUES(?,'genre','private tag')").run(g.id);
  db.prepare("UPDATE entries SET hist=json_set(hist,'$.manual.ack',1) WHERE game_id=?").run(g.id);
  db.close();
  engine.start(options);
  const p = await call('POST','/backups/'+point.name+'/restore?dry_run=true',{});
  assert.equal(p.before.minutes,p.after.minutes);
  assert.equal(p.games.modified,1);
  for (const name of ['game_meta','game_tags','entries']) assert.ok(p.games.examples[0].fields.includes(name),name);
  assert.doesNotMatch(JSON.stringify(p),/private description|private tag/);
});

test('restoring twice never lets stale Undo requests target a newer change, even after restart', async t => {
  const restart = start(t);
  const add = title => call('POST', '/games', { title });
  const first = await add('Baseline');
  const point = await call('POST', '/backups', {});
  const restore = '/backups/' + point.name + '/restore';
  const stale = [first.change.id];
  for (const title of ['After restore', 'After another restore']) {
    const preview = await call('POST', restore + '?dry_run=true', {});
    await call('POST', restore, { token: preview.token });
    restart();
    assert.deepEqual((await call('GET','/changes')).items, []);
    const next = await add(title);
    for (const id of stale) {
      await assert.rejects(call('POST', '/changes/' + id + '/undo'), /no longer on record/);
    }
    assert.equal((await call('GET', '/games/' + next.id)).title, title);
    assert.ok(next.change.id > Math.max(...stale));
    stale.push(next.change.id);
  }
});
