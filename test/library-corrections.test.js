import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as engine from '../src/embedded.js';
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

test('undoing Add Game restores an existing title after an automatic merge', async t => {
  start(t);
  const game = await call('POST','/games',{title:'Clock',status:'completed',played_on:'PC'});
  const add = await call('POST','/games',{
    title:'Clock',status:'playing',played_on:'Xbox',
    history:{minutes:180,first_played_at:'2023-07-01',last_played_at:'2023-07-08'}
  });
  assert.equal(add.id, game.id);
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
