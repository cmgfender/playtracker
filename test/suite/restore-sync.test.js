import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, renameSync, copyFileSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, invariantViolations } from './helpers/ui-e2e-harness.js';
import { reinferPendingAsync } from '../../src/services/inference.js';
import { providers } from '../../src/providers/index.js';

async function setup(t, runtime, extra = []) {
  const dir = mkdtempSync(join(tmpdir(), 'restore-active-'));
  const old = providers.steam;
  const provider = providers.steam = { ...old, enrich: null, achievements: null, resolveCovers: null, presence: null };
  let h;
  t.after(async () => {
    providers.steam = old;
    await h?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  h = await startApp({ dbFile: join(dir, 'library.db'), runtime });
  const { db, app, ok } = h;
  const post = (path, body = {}) => ok(path, { method: 'POST', body });
  db.prepare("INSERT INTO accounts(id,platform,name,created_at,enabled) VALUES (1,'steam','Local',?,1)").run(Date.now() - 365 * 86400000);
  await post('/accounts/1/report', { games: [{ id: '42', title: 'Pines', playtime_minutes: 600 }, ...extra] });
  const path = '/backups/' + (await post('/backups')).name + '/restore';
  db.exec("UPDATE games SET notes='Newer edit'");
  const entry = () => db.prepare('SELECT * FROM entries WHERE account_id=1').get();
  const preview = () => post(path + '?dry_run=true');
  const restore = async () => {
    const { token } = await preview();
    assert.ok((await post(path, { token })).ok);
    assert.equal(db.prepare('SELECT notes FROM games').get().notes || '', '');
    assert.deepEqual(invariantViolations(db), []);
  };
  return { ...h, path, preview, restore, entry, provider, sync: app.sync };
}

const playing = { playing: [{ extId: '42', title: 'Pines' }] };
for (const runtime of ['server', 'ios']) {
  for (const kind of ['history', 'achievements', 'cover', 'presence']) {
    test(runtime + ' restore discards delayed ' + kind + ' even when the game ID matches', async t => {
      const { sync, db, provider, entry, restore } = await setup(t, runtime);
      const { promise, resolve } = Promise.withResolvers();
      let started = false;
      const wait = () => { started = true; return promise; };
      if (kind === 'achievements') db.exec('UPDATE entries SET enriched_at=1');
      const run = {
        history() { provider.enrich = wait; return sync.enrich(1); },
        achievements() { provider.achievements = wait; return sync.refreshAchievements(sync.account(1)); },
        cover() { provider.resolveCovers = wait; return sync.resolveCovers(1); },
        presence() { provider.presence = wait; return sync.pollPresence(sync.account(1)); },
      };
      const task = run[kind]();
      assert.ok(started);
      await restore();
      const original = entry();
      const state = sync.account(1).state;
      resolve(kind === 'presence' ? playing : kind === 'cover'
        ? { covers: { 42: 'https://example.invalid/old.jpg' }, checked: [42] }
        : { updates: [{ entryId: original.id, done: true, achievements: [] }], state: { oldReply: true } });
      await task;
      assert.deepEqual(entry(), original);
      assert.deepEqual(sync.account(1).state, state);
      assert.deepEqual(sync.nowPlaying(), []);
      assert.equal(sync.presenceInfo(1), null);
      assert.deepEqual(invariantViolations(db), []);
    });
  }
}

for (const runtime of ['server', 'ios']) {
  test(runtime + ' restore starts fresh reads without losing sign-ins or hourly limits', async t => {
    const { sync, entry, provider, restore } = await setup(t, runtime);
    const old = Promise.withResolvers();
    const fresh = Promise.withResolvers();
    let reads = 0;
    provider.enrich = () => ++reads === 1 ? old.promise : fresh.promise;
    const previous = sync.enrich(1);
    const ctx = sync.ctxFor(sync.account(1));
    const block = Date.now() + 60000;
    sync.achTries.set(entry().id, 2);
    sync.enrichTries.set(entry().id, 2);
    sync.quota.set(1, { blockedUntil: block });
    sync.achHour.set(1, { hour: 123, calls: 10 });
    await restore();
    assert.equal(sync.blockedUntil(1), block);
    assert.equal(sync.achHour.get(1).calls, 10);
    assert.ok(ctx.stopped());
    assert.equal(ctx.getEntry('42'), undefined);
    ctx.keepState({ refresh_token: 'renewed' });
    assert.equal(sync.account(1).state.refresh_token, 'renewed');
    assert.equal(sync.achTries.size + sync.enrichTries.size, 0);
    sync.quota.clear();
    const next = sync.enrich(1);
    assert.equal(reads, 2);
    old.resolve({ updates: [], state: { retired: true } });
    await previous;
    assert.equal(sync.enrich(1), next);
    fresh.resolve({ updates: [{ entryId: entry().id, done: true }] });
    await next;
    assert.ok(entry().enriched_at);
    assert.equal(sync.account(1).state.retired, undefined);
  });

  test(runtime + ' successful restore clears old presence, a new poll still works', async t => {
    const { sync, provider, restore } = await setup(t, runtime);
    provider.presence = async () => playing;
    const poll = () => sync.pollPresence(sync.account(1));
    await poll();
    assert.equal(sync.nowPlaying().length, 1);
    await restore();
    assert.deepEqual(sync.nowPlaying(), []);
    assert.equal(sync.presenceInfo(1), null);
    await poll();
    assert.equal(sync.nowPlaying().length, 1);
  });

  for (const outcome of ['preview', 'safety copy failed', 'edited since preview', 'rollback']) {
    test(runtime + ' keeps current work on ' + outcome, async t => {
      const { app, api, db, provider, sync, entry, preview, path } = await setup(t, runtime);
      const pending = Promise.withResolvers();
      provider.enrich = () => pending.promise;
      const task = sync.enrich(1);
      const { token } = await preview();
      if (outcome === 'safety copy failed') app.backups.beforeRestore = async () => { throw Error('Disk full'); };
      if (outcome === 'edited since preview') db.exec("UPDATE games SET notes='Edited again'");
      if (outcome === 'rollback') {
        const before = app.backups.beforeRestore.bind(app.backups);
        app.backups.beforeRestore = async () => {
          const saved = await before();
          db.exec("CREATE TEMP TRIGGER abort_replacement BEFORE INSERT ON games BEGIN SELECT RAISE(ABORT, 'test rollback'); END");
          return saved;
        };
      }
      if (outcome !== 'preview') {
        const response = await api(path, { method: 'POST', body: { token } });
        assert.equal(response.status, outcome === 'rollback' ? 500 : 409);
      }
      pending.resolve({ updates: [{ entryId: entry().id, done: true }] });
      await task;
      assert.ok(entry().enriched_at);
      assert.equal(db.prepare('SELECT notes FROM games').get().notes, outcome === 'edited since preview' ? 'Edited again' : 'Newer edit');
      assert.deepEqual(invariantViolations(db), []);
    });
  }
}

for (const mode of ['automatic', 'manual']) {
  test('restore retires a pending ' + mode + ' IGDB match for the same game', async t => {
    const { app, api, db, restore, entry } = await setup(t, 'server');
    const igdb = app.igdb;
    const ready = Promise.withResolvers();
    const pending = Promise.withResolvers();
    igdb.configured = () => true;
    igdb.bySteam = async () => new Map([['42', 77]]);
    igdb.details = () => { ready.resolve(); return pending.promise; };
    const task = mode === 'manual'
      ? api('/games/' + entry().game_id + '/meta', { method: 'PUT', body: { igdb_id: 77 } })
      : igdb.run();
    await ready.promise;
    await restore();
    pending.resolve(new Map([[77, { id: 77, name: 'Pines' }]]));
    const result = await task;
    if (mode === 'manual') assert.equal(result.status, 409);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM game_meta').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM changes').get().n, 0);
    assert.equal(igdb.state.running, false);
  });
}

for (const when of ['before restore', 'during safety copy']) {
  test('restore waits for a Yamtrack send started ' + when, async t => {
    const { app, db, api, path, preview, restore } = await setup(t, 'server');
    const { yamtrack, backups } = app;
    const pending = Promise.withResolvers();
    let sending;
    yamtrack.configured = () => true;
    yamtrack.clientFor = () => ({ upload: () => pending.promise });
    const send = () => { sending = yamtrack.send({ all: true }); };
    const { token } = await preview();
    const before = backups.beforeRestore.bind(backups);
    if (when === 'before restore') send();
    else backups.beforeRestore = async () => { const copy = await before(); send(); return copy; };
    const result = await api(path, { method: 'POST', body: { token } });
    pending.resolve();
    assert.equal((await sending).sent, 1);
    assert.equal(result.status, 409);
    assert.equal(db.prepare('SELECT notes FROM games').get().notes, 'Newer edit');
    backups.beforeRestore = before;
    await restore();
  });
}

test('history recalculation stops between batches when a different library is restored', async t => {
  const { db, restore } = await setup(t, 'server', [{ id: '43', title: 'Valley', playtime_minutes: 300 }]);
  db.exec('UPDATE entries SET inferred_v=0');
  let resume;
  const defer = t.mock.method(globalThis, 'setImmediate', fn => { resume = fn; });
  const work = reinferPendingAsync(db, { sliceMs: 0 });
  defer.mock.restore();
  assert.ok(resume);
  await restore();
  resume();
  await assert.rejects(work, err => err.status === 409);
  assert.deepEqual(invariantViolations(db), []);
});

for (const reason of ['restore', 'different game']) {
  test('Add a play refuses earlier edition choices after ' + reason, async t => {
    const { app, api, db, restore, entry } = await setup(t, 'server');
    const ready = Promise.withResolvers();
    const pending = Promise.withResolvers();
    app.igdb.configured = () => true;
    app.igdb.lookup = () => { ready.resolve(); return pending.promise; };
    const task = api('/games/' + entry().game_id + '/play-options');
    await ready.promise;
    if (reason === 'restore') await restore();
    else db.exec("UPDATE games SET title='Valley'");
    pending.resolve([{ id: 77, name: 'Pines', year: 2000, platforms: ['N64'] }]);
    assert.equal((await task).status, 409);
  });
}

for (const runtime of ['server','ios']) {
  for (const when of ['after preview','during safety copy']) test(runtime+' refuses replacement by an identical file '+when, async t=>{
    const {db,app,ok,preview,api,path}=await setup(t,runtime);
    const {name}=(await ok('/backups')).files[0];
    const file=join(app.backups.dir,name);
    const at=new Date(1700000000000);
    utimesSync(file,at,at);
    const {token}=await preview();
    const swap=()=>{
      renameSync(file,file+'.old');
      copyFileSync(file+'.old',file);
      utimesSync(file,at,at);
      assert.equal(statSync(file).mtimeMs,statSync(file+'.old').mtimeMs);
    };
    const before=app.backups.beforeRestore.bind(app.backups);
    if (when==='after preview') swap();
    else app.backups.beforeRestore=async()=>{const safety=await before(); swap(); return safety;};
    const result=await api(path,{method:'POST',body:{token}});
    assert.equal(result.status,409);
    assert.equal(db.prepare('SELECT notes FROM games').get().notes,'Newer edit');
    assert.deepEqual(invariantViolations(db),[]);
  });
}

for (const runtime of ['server', 'ios']) {
  for (const outcome of ['preview', 'failure', 'rollback', 'restored']) {
    test(runtime + ' • import confirmation after a backup ' + outcome, async t => {
      const { db, app, ok, api, path, preview } = await setup(t, runtime);
      const file = { method: 'POST', body: { games: [{ title: 'From file', minutes: 120 }] } };
      const review = await ok('/import?dry_run=true', file);
      const { token } = await preview();
      if (outcome === 'failure') {
        t.mock.method(app.backups, 'beforeRestore', async () => { throw new Error('disk full'); });
      }
      if (outcome === 'rollback') {
        db.exec("CREATE TEMP TRIGGER fail_restore BEFORE INSERT ON games BEGIN SELECT RAISE(ABORT, 'restore interrupted'); END");
      }
      if (outcome !== 'preview') {
        const response = await api(path, { method: 'POST', body: { token } });
        assert.equal(response.status, { failure: 409, rollback: 500, restored: 200 }[outcome]);
      }
      if (outcome === 'rollback') db.exec('DROP TRIGGER fail_restore');
      const saves = t.mock.method(app.backups, 'beforeImport');
      const confirm = () => api('/import?if_preview=' + review.preview_id, file);
      const result = await confirm();
      const replaced = outcome === 'restored';
      assert.equal(result.status, replaced ? 412 : 200);
      assert.equal(saves.mock.calls.length, replaced ? 0 : 1);
      assert.equal((await confirm()).status, 412);
      assert.equal((await ok('/stats/lifetime')).total_minutes, replaced ? 600 : 720);
      assert.deepEqual(invariantViolations(db), []);
    });
  }
}
