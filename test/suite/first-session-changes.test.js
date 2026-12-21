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

// A save can outlive the popup in Recent fixes. Refuse a destructive reversal
// before removing data that someone edited after the original action.
async function protectedUndo(app, change) {
  const snapshot = () => ['games', 'entries', 'sessions', 'changes'].map(table =>
    app.db.prepare('SELECT * FROM ' + table + ' ORDER BY id').all());
  const before = snapshot();
  const r = await app.api('/changes/' + change.id + '/undo', { method: 'POST', body: {} });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /newer|edited|changed/i);
  assert.deepEqual(snapshot(), before);
}

for (const runtime of ['server', 'ios']) {
  for (const [key, value] of Object.entries({
    notes: 'A present from my brother', rating: 0, favorite: true, status: 'completed',
    completed_on: '2018', title: 'My title', hidden: true, merge_locked: true,
    cover_url: 'https://example.com/cover.jpg'
  })) {
    test(runtime + ' • Undo Add game preserves a later ' + key + ' edit', async t => {
      const app = await library(t, runtime);
      const game = await app.post('/games', { title: 'Favorite game', played_on: 'PS2' });
      await app.ok('/games/' + game.id, { method: 'PATCH', body: { [key]: value } });
      await protectedUndo(app, game.change);
    });
  }

  for (const patch of [{ minutes: 45 }, { note: 'First win' }, { kind: 'baseline' }]) {
    test(runtime + ' • Undo Log session protects a later ' + Object.keys(patch)[0] + ' edit', async t => {
      const app = await library(t, runtime);
      const game = await app.add('First game');
      const session = await app.post('/sessions', { game_id: game.id, minutes: 30 });
      await app.ok('/sessions/' + session.id, { method: 'PATCH', body: patch });
      await protectedUndo(app, session.change);
    });
  }

  for (const patch of [{ playtime_min: 300 }, { played_on: 'PS3' }, { excluded: true }]) {
    test(runtime + ' • Undo Add game preserves a later copy ' + Object.keys(patch)[0] + ' edit', async t => {
      const app = await library(t, runtime);
      const game = await app.post('/games', { title: 'Second console', played_on: 'PS2' });
      await app.ok('/entries/' + game.entries[0].id, { method: 'PATCH', body: patch });
      await protectedUndo(app, game.change);
    });
  }

  test(runtime + ' • an edit to one remembered game protects the whole batch, and reversing the edit permits Undo', async t => {
    const app = await library(t, runtime);
    const saved = await app.post('/playthroughs/bulk', { remember: true, rows: [
      { title: 'Super Mario 64', platform: 'n64', minutes: null, year: null, status: 'beaten' },
      { title: 'GoldenEye 007', platform: 'n64', minutes: 600, year: 1999, status: 'beaten' }
    ] });
    const path = '/games/' + saved.game_ids[1];
    const edit = await app.ok(path, { method: 'PATCH', body: { title: 'A favorite from school' } });
    await protectedUndo(app, saved.change);
    await app.post('/changes/' + edit.change.id + '/undo');
    const undone = await app.post('/changes/' + saved.change.id + '/undo');
    assert.equal((await app.ok('/games')).total, 0);
    await app.post('/changes/' + undone.change.id + '/undo');
    assert.equal((await app.ok('/games')).total, 2);
    assert.equal((await app.ok('/games')).total_minutes, 600);
  });
}

for (const runtime of ['server', 'ios']) {
  for (const [label, request] of [
    ['delete game', g => ['DELETE', '/games/' + g.id + 'x']],
    ['undo correction', g => ['POST', '/changes/' + g.change.id + '.2/undo', {}]],
    ['log session', g => ['POST', '/sessions', { game_id: g.id + '.5', minutes: 20 }]],
    ['move copy', (g, h) => ['POST', '/entries/' + h.entries[0].id + '/move', { game_id: g.id + 'x' }]],
    ['merge games', (g, h) => ['POST', '/games/' + h.id + '/merge', { source_ids: [true] }]],
    ['bulk delete sessions', (g, h, s) => ['POST', '/sessions/bulk', { ids: [s.id, 'unknown'], action: 'delete' }]],
    ['still playing', (g, h) => ['POST', '/still-playing', { game_ids: [h.id, null], answer: 'dropped' }]]
  ]) {
    test(runtime + ' • invalid record identifiers cannot partially apply ' + label, async t => {
      const app = await library(t, runtime);
      const g = await app.add('First');
      const h = await app.add('Second');
      const s = await app.post('/sessions', { game_id: h.id, minutes: 25 });
      const snapshot = () => ['games', 'entries', 'sessions', 'changes'].map(table =>
        app.db.prepare('SELECT * FROM ' + table + ' ORDER BY id').all());
      const before = snapshot();
      const [method, path, body] = request(g, h, s);
      const response = await app.api(path, { method, body });
      assert.ok([400, 404].includes(response.status), 'Unexpected response ' + response.status);
      assert.deepEqual(snapshot(), before);
    });
  }
}

for (const runtime of ['server', 'ios']) {
  for (const [label, request] of [
    ['edit notes', g => ['PATCH', '/games/' + g.id, { notes: 'For the old game' }]],
    ['set dates', g => ['PATCH', '/games/' + g.id + '/dates', { beaten_on: '2019' }]],
    ['delete game', g => ['DELETE', '/games/' + g.id, {}]],
    ['merge into replacement', (g, h) => ['POST', '/games/' + g.id + '/merge', { source_ids: [h.id] }]],
    ['merge replacement into another', (g, h) => ['POST', '/games/' + h.id + '/merge',
      { source_ids: [g.id], expected_game: selection(h), expected_sources: [selection(g)] }]],
    ['move to replacement', (g, h) => ['POST', '/entries/' + h.entries[0].id + '/move',
      { game_id: g.id, expected_game: selection(h), expected_target: selection(g) }]],
    ['move from replacement', (g, h) => ['POST', '/entries/' + g.entries[0].id + '/move', { game_id: h.id }]],
    ['hide copy', g => ['PATCH', '/entries/' + g.entries[0].id, { excluded: true }]],
    ['change history', g => ['PATCH', '/entries/' + g.entries[0].id + '/history', { mode: 'undated' }]],
    ['split copy', g => ['POST', '/entries/' + g.entries[0].id + '/split', {}]],
  ]) {
    test(runtime + ' • stale game detail cannot ' + label + ' after a second client replaced the game', async t => {
      const app = await library(t, runtime);
      const other = await app.add('A different game');
      const old = await app.add('First game');
      const [method, path, data] = request(old, other);
      const body = { expected_game: selection(old), ...data };
      const version = (await app.get(old.id)).delete_version;
      const deletion = '/games/' + old.id + '?if_version=' + version;
      await app.ok(deletion, { method: 'DELETE' });
      const replacement = await app.add('Replacement', 'N64');
      assert.equal(replacement.id, old.id);
      assert.equal(replacement.entries[0].id, old.entries[0].id);
      const snapshot = () => ['games', 'entries', 'sessions', 'changes'].map(table =>
        app.db.prepare('SELECT * FROM ' + table + ' ORDER BY id').all());
      const before = snapshot();
      for (const suffix of ['', '?dry_run=true']) {
        const r = method === 'DELETE'
          ? await app.api(deletion + (suffix ? '&dry_run=true' : ''), { method })
          : await app.api(path + suffix, { method, body });
        assert.equal(r.status, 409, JSON.stringify(r.body).slice(0, 120));
        assert.match(r.body.error, /pick it again/i);
        assert.deepEqual(snapshot(), before);
      }
    });
  }
}

for (const runtime of ['server', 'ios']) {
  for (const type of ['merge', 'transfer', 'hours']) {
    test(runtime + ' • Librarian rejects a stale ' + type + ' selection before the preview', async t => {
      const app = await library(t, runtime);
      const kept = await app.add('Game to keep');
      const old = await app.add('First release');
      await app.ok('/games/' + old.id, { method: 'DELETE' });
      const fresh = await app.add('New release');
      assert.equal(fresh.id, old.id);
      const action = type === 'merge' ? { game: kept.id, source: old.id, expected_source: selection(old) }
        : type === 'transfer' ? { game: kept.id, entry: kept.entries[0].id, target: old.id, expected_target: selection(old) }
          : { game: old.id, entry: old.entries[0].id, expected_game: selection(old) };
      const response = await app.api('/librarian/apply?dry_run=true', {
        method: 'POST', body: { actions: [{ type, ...action }] }
      });
      assert.equal(response.status, 409);
      assert.match(response.body.error, /pick it again/i);
      assert.equal((await app.get(fresh.id)).title, fresh.title);
    });
  }
}

for (const runtime of ['server', 'ios']) {
  test(runtime + ' • a competing notes edit never overwrites new text, even in a combined edit', async t => {
    const app = await library(t, runtime);
    const g = await app.add('Double save');
    const save = (body, suffix = '') => app.api('/games/' + g.id + suffix,
      { method: 'PATCH', body: { expected_game: selection(g), ...body } });
    const text = 'Defeated the boss 🎮';
    assert.equal((await save({notes: text, expected_notes: null})).status, 200);
    for (const suffix of ['?dry_run=true', '']) {
      const stale = await save({notes: 'Earlier', favorite: true, expected_notes: ''}, suffix);
      assert.equal(stale.status, 409);
      assert.equal(stale.body.details.code, 'notes_changed');
      assert.ok(!JSON.stringify(stale.body).includes(text));
    }
    assert.equal((await app.get(g.id)).favorite, false);
    assert.equal((await app.get(g.id)).notes, text);
    assert.equal((await save({notes: text, expected_notes: null})).status, 200, 'retry a lost response');
    assert.equal((await save({notes: 'wrong type', expected_notes: 5})).status, 400);
    await save({favorite: true});
    assert.equal((await save({notes: '', expected_notes: text})).status, 200);
    assert.equal((await app.get(g.id)).notes, null);
    assert.equal((await save({notes: 'Legacy save'})).status, 200);
    assert.equal((await app.get(g.id)).notes, 'Legacy save');
  });

  test(runtime + ' • a long review is never silently cut off in the middle of an emoji', async t => {
    const app = await library(t, runtime);
    const g = await app.add('Review');
    const save = notes => app.api('/games/' + g.id, { method: 'PATCH', body: {notes} });
    const limit = 'a'.repeat(9998) + '🎮';
    assert.equal((await save(limit)).status, 200);
    assert.equal((await save('x' + limit)).status, 400);
    assert.equal((await app.get(g.id)).notes, limit);
  });

  test(runtime + ' • a new session note after a delete preview protects the whole game', async t => {
    const app = await library(t, runtime);
    const g = await app.add('Keep my log');
    const s = await app.post('/sessions', {game_id: g.id, minutes: 25});
    const version = (await app.get(g.id)).delete_version;
    const path = '/games/' + g.id + '?if_version=' + version;
    await app.ok(path + '&dry_run=true', {method: 'DELETE'});
    await app.ok('/sessions/' + s.id, {method: 'PATCH', body: {note: 'New save point'}});
    assert.equal((await app.api(path, {method: 'DELETE'})).status, 409);
    assert.equal((await app.get(g.id)).sessions[0].note, 'New save point');
  });
}

test('Renewing a delete preview only follows edits made on the same version', async t => {
  const app = await library(t, 'server');
  const g = await app.add('My notes');
  const path = '/games/' + g.id;
  const save = body => app.ok(path, {method:'PATCH', body});
  const before = (await app.get(g.id)).delete_version;
  const own = await save({notes:'On the bus', delete_version:before});
  assert.notEqual(own.delete_version, before);
  assert.equal(own.delete_version, (await app.get(g.id)).delete_version);
  await save({rating:9});
  const stale = await save({favorite:true, delete_version:own.delete_version});
  assert.equal(stale.delete_version, undefined);
  assert.equal((await app.api(path + '?if_version=' + own.delete_version, {method:'DELETE'})).status, 409);
  assert.equal((await app.get(g.id)).rating, 9);
});
