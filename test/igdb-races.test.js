import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFetchGuard, startApp } from './suite/helpers/ui-e2e-harness.js';

async function catalog(t, runtime) {
  const guard = installFetchGuard();
  t.after(() => guard.restore());
  const app = await startApp({runtime});
  t.after(() => app.close());
  const igdb = app.app.igdb;
  const add = title => app.ok('/games', {method:'POST', body:{title, played_on:'PS2'}});
  const game = await add('Twin');
  const path = '/games/' + game.id;
  const get = () => app.ok(path);
  const set = (id, version) => app.api(path + '/meta' + (version ? '?if_version=' + version : ''),
    {method:'PUT', body:{igdb_id:id}});
  const rec = {id:101, name:'Twin', genres:[{name:'Puzzle'}]};
  const newer = {id:102, name:'Twin Remastered', genres:[{name:'Sports'}]};
  const replace = async () => {
    await app.ok(path, {method:'DELETE'});
    assert.equal((await add('Different game')).id, game.id);
  };
  igdb.configured = () => true;
  igdb.kick = () => {};
  igdb.details = async () => new Map([[101,rec],[102,newer]]);
  return {...app, igdb, add, game, path, get, set, rec, newer, replace};
}

for (const runtime of ['server','ios']) {
  test(runtime + ' • a delayed IGDB match cannot attach to a replacement game', async t => {
    const {igdb, replace, get, set, rec} = await catalog(t, runtime);
    igdb.details = async () => { await replace(); return new Map([[101, rec]]); };
    const response = await set(101);
    assert.equal((await get()).meta, null);
    assert.equal(response.status, 409);
  });

  test(runtime + ' • Undo of a slow IGDB match preserves notes written while waiting', async t => {
    const {igdb, ok, path, get, set, rec} = await catalog(t, runtime);
    igdb.details = async () => {
      await ok(path, {method:'PATCH', body:{notes:'Checkpoint three', favorite:true}});
      return new Map([[101,rec]]);
    };
    const r = await set(101);
    assert.equal(r.status, 200);
    assert.equal((await get()).meta.igdb_id, 101);
    await ok('/changes/' + r.body.change.id + '/undo', {method:'POST', body:{}});
    const final = await get();
    assert.equal(final.notes, 'Checkpoint three');
    assert.equal(final.favorite, true);
    assert.equal(final.meta, null);
  });

  for (const stage of ['search miss', 'search hit', 'refresh', 'mismatch']) {
    test(runtime + ' • IGDB ' + stage + ' cannot clear a newer manual choice or its genres', async t => {
      const {igdb, db, get, game, rec, newer} = await catalog(t, runtime);
      const choose = () => igdb.store(game.id, newer, 'manual', {locked:true});
      if (stage === 'refresh' || stage === 'mismatch') {
        igdb.store(game.id, rec, 'title');
        db.prepare('UPDATE game_meta SET fetched_at = 0').run();
        if (stage === 'mismatch') db.prepare("UPDATE entries SET platform = 'steam' WHERE game_id = ?").run(game.id);
      }
      igdb.search = async () => {
        if (stage === 'search miss') { choose(); return new Map(); }
        return new Map([[game.id, [rec]]]);
      };
      igdb.details = async () => {
        choose();
        return new Map([[101, stage === 'mismatch' ? {...rec, platforms:[{id:16,name:'Amiga'}], first_release_date:567993600} : rec]]);
      };
      const report = await igdb.run();
      const final = await get();
      assert.equal(final.meta.igdb_id, 102);
      assert.equal(final.meta.locked, true);
      assert.deepEqual(final.meta.genres, ['Sports']);
      assert.equal(report.matched + report.none + report.refreshed + (report.dropped || 0), 0);
    });
  }
}

for (const runtime of ['server','ios']) {
  test(runtime + ' • a stale match chooser cannot replace or unlock a newer edition', async t => {
    const {game, api, path, get, set} = await catalog(t, runtime);
    const first = (await get()).meta_version;
    assert.match(first, /^[a-f0-9]{64}$/);
    assert.equal(game.meta_version, first);
    assert.equal((await set(101, first)).status, 200);
    const second = (await get()).meta_version;
    assert.notEqual(first, second);
    assert.equal((await set(102, second)).status, 200);
    for (const id of [101, null]) assert.equal((await set(id, second)).status, 409);
    for (const suffix of ['&dry_run=true','']) {
      const r = await api(path + '/meta?if_version=' + second + suffix, {method:'DELETE'});
      assert.equal(r.status, 409);
    }
    assert.equal((await get()).meta.igdb_id, 102);
    assert.equal((await api(path + '/meta?if_version=' + (await get()).meta_version, {method:'DELETE'})).status, 200);
    assert.equal((await get()).meta, null);
  });

  test(runtime + ' • a correction made while IGDB is slow wins over an earlier request', async t => {
    const {igdb, get, set, rec} = await catalog(t, runtime);
    const original = igdb.details;
    igdb.details = async () => {
      igdb.details = original;
      assert.equal((await set(102)).status, 200);
      return new Map([[101,rec]]);
    };
    assert.equal((await set(101)).status, 409);
    assert.equal((await get()).meta.igdb_id, 102);
  });

  test(runtime + ' • an automatic title lookup cannot follow an old copy into another edition', async t => {
    const {igdb, get, game, db, rec} = await catalog(t, runtime);
    igdb.search = async () => new Map([[game.id, [rec]]]);
    igdb.details = async () => {
      db.prepare("UPDATE entries SET meta = json_set(meta, '$.played_on', 'Xbox') WHERE game_id = ?").run(game.id);
      return new Map([[101,rec]]);
    };
    const result = await igdb.run();
    assert.equal(result.matched, 0);
    assert.equal((await get()).meta, null);
  });

  test(runtime + ' • a failed history write rolls back metadata, artwork and tags', async t => {
    const {db, get, rec, set} = await catalog(t, runtime);
    rec.cover = {image_id:'sample'};
    db.exec("CREATE TRIGGER fail_fix BEFORE INSERT ON changes BEGIN SELECT RAISE(ABORT, 'fixture write failed'); END");
    assert.ok((await set(101)).status >= 400);
    assert.equal((await get()).meta, null);
    assert.equal((await get()).cover_url, null);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM game_tags').get().n, 0);
  });
}
