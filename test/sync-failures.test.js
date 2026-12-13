// What happens when an account keeps failing in the real world: a PlayStation sign-in that expired
// (NPSSO tokens last about two months), a Steam key revoked, a platform down for a day. The
// scheduler must not hammer the platform every 30 minutes for weeks, must not post the same
// failure to your webhook 48 times a day, and must come back on its own once the problem is gone.
// A sync a restart cut off (a container update) is no failure of the account.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService, retryDelay } from '../src/services/sync.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const quiet = { info() {}, warn() {}, error() {}, scoped() { return quiet; } };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

test('retryDelay: 30 minutes after one failure, doubling with each failure in a row, never more than 6 hours', () => {
  assert.equal(retryDelay(0), 0);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 20, 500].map((n) => retryDelay(n) / MIN), [30, 60, 120, 240, 360, 360, 360, 360]);
});

/** A Steam account whose key the platform refuses, a webhook that records what it is sent. */
function world() {
  const db = openDb(':memory:');
  const settings = new Settings(db);
  settings.set({ webhook_url: 'https://hooks.example.test/vestigo', webhook_on: 'all' });
  const id = Number(db.prepare(`INSERT INTO accounts(platform, name, created_at, enabled, config, state, last_sync_at)
    VALUES ('steam', 'me', 0, 1, '{"api_key":"k","steam_id":"76561198000000000"}', '{"steamid64":"76561198000000000","steam_id_input":"76561198000000000","profile_at":${Date.now()}}', ?)`).run(Date.now() - 30 * HOUR).lastInsertRowid);
  const hooks = [];
  let steam = { status: 403, body: '{"error":"Forbidden"}' };
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(String(url));
    if (u.hostname === 'hooks.example.test') { hooks.push(JSON.parse(opts.body)); return new Response('ok'); }
    return new Response(steam.body, { status: steam.status, headers: { 'content-type': 'application/json' } });
  };
  const svc = new SyncService({ db, settings, log: quiet });
  return { db, svc, id, hooks, setSteam: (s) => { steam = s; } };
}
const flush = () => new Promise((r) => setTimeout(r, 20));

test('the same failure again and again is posted to the webhook once; a different one, and the first after a success, are posted', async () => {
  const w = world();
  for (let i = 0; i < 4; i++) await w.svc.sync(w.id).catch(() => {});
  await flush();
  assert.equal(w.hooks.filter((h) => h.event === 'sync.failed').length, 1, 'one message for a failure that repeats');
  w.setSteam({ status: 500, body: '{"error":"Steam is down"}' });
  await w.svc.sync(w.id).catch(() => {});
  await flush();
  assert.equal(w.hooks.filter((h) => h.event === 'sync.failed').length, 2, 'a new kind of failure is news');
  w.setSteam({ status: 200, body: '{"response":{"game_count":1,"games":[{"appid":10,"name":"Counter-Strike","playtime_forever":60}]}}' });
  await w.svc.sync(w.id);
  w.setSteam({ status: 500, body: '{"error":"Steam is down"}' });
  await w.svc.sync(w.id).catch(() => {});
  await flush();
  assert.equal(w.hooks.filter((h) => h.event === 'sync.failed').length, 3, 'failing again after it worked is news again');
});

test('the scheduler waits longer after each failure in a row, and a restart that cut a sync off is no failure', async () => {
  const w = world();
  const ins = w.db.prepare("INSERT INTO syncs(account_id, trigger, started_at, finished_at, status, error) VALUES (?, 'schedule', ?, ?, ?, ?)");
  const now = Date.now();
  const due = async () => {
    const before = w.db.prepare('SELECT COUNT(*) n FROM syncs').get().n;
    await w.svc.syncDue();
    return w.db.prepare('SELECT COUNT(*) n FROM syncs').get().n > before;
  };
  w.svc.start();
  try {
    // three failures in a row, the last 90 minutes ago: the next try waits 2 hours
    for (const ago of [5, 3.5, 1.5]) ins.run(w.id, now - ago * HOUR, now - ago * HOUR, 'error', 'Forbidden');
    assert.equal(await due(), false, 'three failures in a row: no retry 90 minutes later');
    w.db.prepare('UPDATE syncs SET started_at = started_at - ? WHERE account_id = ?').run(45 * MIN, w.id);
    assert.equal(await due(), true, '2h15 later it tries again');
    // a restart cut the latest sync off: the one failure before it counts, the cut-off one does not
    w.db.prepare('DELETE FROM syncs').run();
    ins.run(w.id, now - 3 * HOUR, now - 3 * HOUR, 'ok', null);
    ins.run(w.id, now - 2 * MIN, now - 2 * MIN, 'error', 'Interrupted by a restart');
    assert.equal(await due(), true, 'a sync a restart cut off is run again right away');
  } finally { w.svc.stop(); }
});

test('PlayStation: tokens renewed at the start of a sync are kept even when the rest of the sync fails', async () => {
  // Sony hands out a new refresh token with each renewal. A sync that renewed it and then failed
  // (the game list answering 500) used to drop the new one; once the NPSSO has also expired, the
  // account could no longer sign in at all.
  const db = openDb(':memory:');
  const settings = new Settings(db);
  const old = { access_token: 'A1', access_expires_at: Date.now() - MIN, refresh_token: 'R1', refresh_expires_at: Date.now() + 30 * 24 * HOUR, account_id: '42' };
  const id = Number(db.prepare(`INSERT INTO accounts(platform, name, created_at, enabled, config, state, last_sync_at)
    VALUES ('psn', 'me', 0, 1, '{"npsso":"expired"}', ?, ?)`).run(JSON.stringify(old), Date.now() - 30 * HOUR).lastInsertRowid);
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    if (u.pathname.endsWith('/oauth/token')) return Response.json({ access_token: 'A2', expires_in: 3600, refresh_token: 'R2', refresh_token_expires_in: 5_184_000 });
    return new Response('{"error":"Service Unavailable"}', { status: 503, headers: { 'content-type': 'application/json', 'retry-after': '0' } });
  };
  const svc = new SyncService({ db, settings, log: quiet });
  await assert.rejects(svc.sync(id));
  const state = JSON.parse(db.prepare('SELECT state FROM accounts WHERE id = ?').get(id).state);
  assert.equal(state.refresh_token, 'R2', 'the renewed refresh token is stored');
  assert.equal(state.access_token, 'A2');
  assert.equal(state.account_id, '42', 'the rest of the state stays');
});

test('a capped response cannot clear missing flags if applying the library fails', async t => {
  const { providers } = await import('../src/providers/index.js');
  const w = world();
  t.after(() => w.db.close());
  const original = providers.steam.fetchLibrary;
  t.after(() => { providers.steam.fetchLibrary = original; });
  w.db.exec("INSERT INTO games(id,title,norm_title,created_at,updated_at) VALUES(1,'Old','old',1,1)");
  w.db.prepare("INSERT INTO entries(account_id,game_id,platform,ext_id,title,first_seen_at,missing_since) VALUES(?,1,'steam','1','Old',1,123)").run(w.id);
  providers.steam.fetchLibrary = async () => ({ capped:true, complete:false, items:[] });
  w.db.exec("CREATE TRIGGER abortSync BEFORE UPDATE OF games_seen ON syncs BEGIN SELECT RAISE(ABORT,'interrupt test'); END");
  await assert.rejects(w.svc.sync(w.id),/interrupt test/);
  assert.equal(w.db.prepare('SELECT missing_since FROM entries').get().missing_since,123);
  w.db.exec('DROP TRIGGER abortSync');
  await w.svc.sync(w.id);
  assert.equal(w.db.prepare('SELECT missing_since FROM entries').get().missing_since,null);
});
