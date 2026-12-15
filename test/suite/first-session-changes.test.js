import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, installFetchGuard } from './helpers/ui-e2e-harness.js';

async function library(t, runtime) {
  const guard = installFetchGuard();
  t.after(() => guard.restore());
  const app = await startApp({runtime});
  t.after(() => app.close());
  const post = (path, body = {}) => app.ok(path,{method:'POST', body});
  const add = (title, played_on = 'PS4') => post('/games',{title,status:'wishlist',played_on});
  const get = id => app.ok('/games/'+id);
  return {...app,add,post,get};
}
const selection = g => ({title:g.title,created_at:g.created_at});

for (const runtime of ['server','ios']) {
  test(runtime+' • a second client deletes and replaces the first game during Add play', async t => {
    const app = await library(t,runtime);
    const original = await app.add('First game');
    const expected_game = selection(original);
    const body = { game_id:original.id, expected_game, minutes:45, note:'This belongs only to First game' };
    await app.post('/sessions?dry_run=true',body);
    assert.equal((await app.ok('/sessions')).total,0);
    await app.ok('/games/'+original.id,{method:'DELETE'});
    const next = await app.add('Another game','PS2');
    assert.equal(next.id,original.id);
    for (const path of ['/sessions','/games/'+original.id+'/playthroughs']) {
      for (const suffix of ['?dry_run=true','']) {
        const r = await app.api(path+suffix,{method:'POST',body:{...body,platform:'ps4',year:2010}});
        assert.equal(r.status,409);
        assert.match(r.body.error,/pick it again/i);
      }
    }
    const untouched = await app.get(next.id);
    assert.equal(untouched.minutes,0);
    assert.equal(untouched.status,'wishlist');
    assert.equal(untouched.manual_system,'PlayStation 2');
    assert.equal((await app.ok('/sessions')).total,0);
    assert.equal((await app.post('/sessions',{...body,expected_game:selection(untouched),note:''})).minutes,45);
  });

  test(runtime+' • same title but a new record, a rename, and a client predating the guard', async t => {
    const app = await library(t,runtime);
    const game = await app.add('Twin');
    const save = expected_game => app.api('/sessions',{method:'POST',body:{game_id:game.id,minutes:20,expected_game}});
    assert.equal((await save({title:'Twin',created_at:game.created_at-1})).status,409);
    await app.ok('/games/'+game.id,{method:'PATCH',body:{title:'Twin Returns'}});
    assert.equal((await save(selection(game))).status,409);
    assert.equal((await app.get(game.id)).minutes,0);
    assert.ok((await save()).status<300);
    assert.equal((await app.get(game.id)).minutes,20);
  });

  test(runtime+' • first session leaves wishlist, Undo restores it, Redo does not duplicate play', async t => {
    const app = await library(t,runtime);
    const game = await app.add('First session','PS2');
    const body = {game_id:game.id,minutes:37,expected_game:selection(game),note:'🌙 First save'};
    const saved = await app.post('/sessions',body);
    assert.equal((await app.get(game.id)).minutes,37);
    assert.notEqual((await app.get(game.id)).status,'wishlist');
    const undo = change => app.post('/changes/'+change.id+'/undo');
    const reverted = await undo(saved.change);
    const fresh = await app.get(game.id);
    assert.equal(fresh.minutes,0);
    assert.equal(fresh.status,'wishlist');
    assert.equal(fresh.manual_system,'PlayStation 2');
    await undo(reverted.change);
    const sessions = await app.ok('/sessions');
    assert.equal(sessions.total,1);
    assert.equal(sessions.items[0].note,body.note);
    assert.equal(sessions.items[0].minutes,37);
  });
}
