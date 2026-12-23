import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SyncService } from '../src/services/sync.js';
import { createApp } from '../src/server.js';

const log = { info() {}, warn() {}, error() {}, debug() {} };
const hour = 3600000;

function world(t) {
  const instance = createApp({ dbFile: ':memory:', password: '', log, scheduler: false });
  t.after(() => instance.close());
  const { db, sync, settings } = instance.app;
  const id = Number(db.prepare("INSERT INTO accounts(platform,name,enabled,created_at,last_sync_at) VALUES ('steam','Test',1,0,?)").run(Date.now() - 2 * hour).lastInsertRowid);
  const calls = [];
  for (const fn of ['sync', 'enrich', 'resolveCovers', 'pollPresence']) {
    sync[fn] = async (...args) => { calls.push([fn, args[0]?.id ?? args[0]]); };
  }
  return { db, sync, settings, id, calls, server: instance.server };
}

for (const scope of ['default', 'account']) {
  test('Manual only on the server stops queued imports, live polls and automatic maintenance for the ' + scope + ' schedule', async t => {
    const { db, sync, settings, id, calls } = world(t);
    const now = Date.now();
    db.prepare("UPDATE accounts SET state = ? WHERE id = ?").run(JSON.stringify({ deferred_titles: ['1'] }), id);
    db.prepare("INSERT INTO presence(account_id, ext_id, title, started_at, last_seen_at) VALUES (?, '1', 'Test', ?, ?)").run(id, now - 5000, now);
    sync.soon.set(id, now - 1);
    sync.start();
    if (scope === 'default') settings.set({ schedule_mode: 'off' });
    else db.prepare('UPDATE accounts SET schedule = ? WHERE id = ?').run('{"schedule_mode":"off"}', id);
    sync.refreshNext(id);
    await sync.tickOnce();
    sync.maintenance();
    assert.deepEqual(calls, []);
    assert.equal(sync.soon.has(id), false);
    assert.equal(sync.account(id).next_sync_at, null);
    assert.equal(sync.presenceEnabled(sync.account(id)), false);
    assert.deepEqual(sync.nowPlaying(), []);
    assert.deepEqual(sync.account(id).state.deferred_titles, ['1']);
    db.prepare('UPDATE accounts SET schedule = ? WHERE id = ?').run('{"schedule_mode":"hourly"}', id);
    sync.refreshNext(id);
    await sync.tickOnce();
    assert.deepEqual(calls, [['sync', id], ['pollPresence', id]]);
  });
}

test('An account created paused waits to import, and Sync now works in manual mode', async t => {
  const { server, calls } = world(t);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const post = async (method, path, body) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/accounts' + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.ok(response.ok, JSON.stringify(result));
    return result;
  };
  const a = await post('POST', '', { platform: 'steam', config: { steam_id: '76561198000000000', api_key: 'sample' }, enabled: false });
  assert.deepEqual(calls, []);
  await post('PATCH', '/' + a.id, { enabled: true, schedule: { schedule_mode: 'off' } });
  await post('POST', '/' + a.id + '/sync', {});
  assert.deepEqual(calls, [['sync', a.id]]);
});

test('A corrected clock does not postpone automatic checks for months or override the API budget', async t => {
  const { db, sync, settings, id, calls } = world(t);
  const now = Date.now();
  const future = now + 90 * 24 * hour;
  db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(future, id);
  db.prepare("INSERT INTO syncs(account_id, trigger, status, started_at, finished_at) VALUES (?, 'schedule', 'error', ?, ?)").run(id, future, future);
  sync.start();
  const a = sync.account(id);
  for (const schedule_mode of ['hourly', 'hours', 'daily', 'days', 'weekly', 'monthly']) {
    settings.set({ schedule_mode });
    assert.equal(sync.computeNext(a, now), now, schedule_mode);
  }
  sync.quota.set(id, { blockedUntil: now + hour });
  assert.equal(sync.computeNext(a, now), now + hour);
  await sync.tickOnce();
  assert.deepEqual(calls, []);
  sync.quota.clear();
  settings.set({ schedule_mode: 'off' });
  assert.equal(sync.computeNext(a, now), null);
  settings.set({ schedule_mode: 'hourly' });
  await sync.tickOnce();
  assert.ok(calls.some(([what]) => what === 'sync'));
  calls.length = 0;
  db.prepare("INSERT INTO syncs(account_id, trigger, status, started_at, finished_at) VALUES (?, 'schedule', 'error', ?, ?)").run(id, now - 1000, now);
  await sync.tickOnce();
  assert.ok(!calls.some(([what]) => what === 'sync'), 'a real failure after the correction still backs off');
  db.prepare('UPDATE syncs SET started_at = ? WHERE id = (SELECT MAX(id) FROM syncs)').run(now - 31 * 60000);
  await sync.tickOnce();
  assert.ok(calls.some(([what]) => what === 'sync'), 'failures under the previous clock do not double the first retry delay');
});

test('A clock correction resumes live polling without showing a future or negative sitting', async t => {
  const { db, sync, id, calls } = world(t);
  sync.start();
  const a = sync.account(id);
  const now = Date.now();
  const ahead = now + 90 * 24 * hour;
  const game = [{ extId: '1', title: 'Game' }];
  sync.applyPresence(a, game, { now: ahead });
  sync.presenceState.set(id, { lastPoll: ahead });
  sync.soon.set(id, ahead);
  assert.deepEqual(sync.nowPlaying(), []);
  assert.equal(sync.soonFor(a, now), now);
  await sync.tickOnce();
  assert.ok(calls.some(([what]) => what === 'pollPresence'));
  sync.applyPresence(a, game, { now });
  assert.deepEqual(sync.nowPlaying().map(p => [p.started_at, p.minutes]), [[now, 0]]);
  sync.applyPresence(a, [], { now: now + 60000 });
  sync.applyPresence(a, game, { now: now + 120000 });
  const open = db.prepare('SELECT * FROM presence WHERE ended_at IS NULL').all();
  assert.equal(open.length, 1);
  assert.ok(open[0].started_at <= open[0].last_seen_at);
  assert.equal(db.prepare('SELECT count(*) n FROM presence WHERE ended_at < started_at').get().n, 0);
});

test('A stale rate limit after a clock correction still waits one full budget window, even across restart', t => {
  const { db, sync, id, settings } = world(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const now = Date.now();
  const future = now + 90 * 24 * hour;
  db.prepare("UPDATE accounts SET state = json_object('rate_limited_until', ?, 'deferred_titles', json_array('1')) WHERE id = ?").run(future, id);
  sync.quota.set(id, { at: future - hour, remaining: 0, resetAt: future, blockedUntil: future });
  const until = now + hour + 60000;
  assert.equal(sync.blockedUntil(id), until);
  assert.equal(sync.account(id).state.rate_limited_until, until);
  assert.deepEqual(sync.account(id).state.deferred_titles, ['1']);
  t.mock.timers.tick(hour);
  const restarted = new SyncService({ db, settings, log });
  assert.equal(restarted.blockedUntil(id), until);
  const ctx = sync.ctxFor(sync.account(id));
  assert.equal(ctx.remainingBudget(100), 0);
  t.mock.timers.tick(60001);
  assert.equal(ctx.remainingBudget(100), 100);
  assert.ok(restarted.blockedUntil(id) < Date.now());
});
