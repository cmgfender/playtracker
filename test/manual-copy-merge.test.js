import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';

let h;
beforeEach(async () => {
  guardNetwork();
  clock.install(local(2026, 3, 18, 15));
  h = await startApp();
});
afterEach(async () => {
  try { await h?.close(); } finally { clock.uninstall(); restoreNetwork(); }
});

async function edition(title, system, first) {
  const {id} = await h.post('/games', {title, played_on:system, merge:false});
  await logSession(h,id,first,235);
  return id;
}

function manualCopies(id) {
  return h.db.prepare("SELECT id, meta, playtime_min minutes FROM entries WHERE game_id=? AND platform='manual' ORDER BY id").all(id)
    .map(e => [e.id, JSON.parse(e.meta).played_on || null, e.minutes]);
}

test('console identities survive merge preview, merge, undo, redo, re-add and unspecific sessions', async () => {
  const old = await edition('God of War','PlayStation 2',local(2006,3,1,9));
  const next = await edition('God of War','PlayStation 4',local(2019,5,1,9));
  const both = [...manualCopies(old), ...manualCopies(next)];
  const route = '/games/'+next+'/merge';
  await h.post(route+'?dry_run=true',{source_ids:[old]});
  assert.deepEqual([...manualCopies(old), ...manualCopies(next)],both);
  const merged = await h.post(route,{source_ids:[old]});
  assert.deepEqual(manualCopies(next),both);
  const undone = await h.post('/changes/'+merged.change.id+'/undo');
  assert.deepEqual([...manualCopies(old), ...manualCopies(next)],both);
  await h.post('/changes/'+undone.change.id+'/undo');
  assert.deepEqual(manualCopies(next),both);
  const added = await h.post('/games',{title:'God of War',played_on:'PlayStation 4'});
  assert.equal(added.id,next);
  assert.deepEqual(manualCopies(next),both);
  await logSession(h,next,local(2024,4,20,9),45);
  await logSession(h,next,local(2024,4,21,9),15);
  const final = manualCopies(next);
  assert.deepEqual(final.slice(0,2),both);
  assert.equal(final.length,3);
  assert.deepEqual(final[2].slice(1),[null,60]);
  assert.equal((await h.get('/games/'+next)).minutes,530);
});

test('the PS4 entry being first cannot block a PS2-era session for a grouped game', async () => {
  const newer = await edition('God of War', 'PlayStation 4', local(2020,4,1,8));
  const original = await edition('God of War', 'PlayStation 2', local(2006,3,1,8));
  await h.post('/games/'+newer+'/merge',{source_ids:[original]});
  const post = year => h.call('POST','/sessions',{game_id:newer, started_at:local(year,6,1,11), minutes:60});
  assert.equal((await post(2000)).status,400);
  assert.equal((await post(2007)).status,200);
  assert.equal((await post(1999)).status,400);
  assert.deepEqual(manualCopies(newer).map(x=>x.slice(1)),[['PlayStation 4',235],['PlayStation 2',235],[null,60]]);
});

test('consolidating two plain logs preserves the most recent play and the combined time', async () => {
  const a = await addGame(h,'Orbit');
  const b = await addGame(h,'Orbit');
  await logSession(h,a,local(2026,3,1,9),40);
  await logSession(h,b,local(2026,3,14,9),60);
  await h.post('/games/'+a+'/merge',{source_ids:[b]});
  const rows = h.db.prepare('SELECT playtime_min, last_played_at FROM entries WHERE game_id=?').all(a);
  assert.equal(rows.length,1);
  assert.equal(rows[0].playtime_min,100);
  assert.equal(rows[0].last_played_at,local(2026,3,14,10));
});
