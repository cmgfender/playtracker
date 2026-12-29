// One platform that does not answer its presence check must not hold back the other accounts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

const log = { info() {}, warn() {}, error() {}, debug() {} };
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

test('a presence check that hangs delays no other account, and is not sent twice', async (t) => {
  const { app, close } = createApp({ dbFile: ':memory:', password: '', log, scheduler: false });
  const { db, sync } = app;
  t.after(() => close());
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 11, 1, 12) });
  const add = (name) => Number(db.prepare("INSERT INTO accounts(platform,name,enabled,created_at,last_sync_at,config,state) VALUES ('steam',?,1,0,?,?,?)")
    .run(name, Date.now(), JSON.stringify({ api_key: 'sample' }), JSON.stringify({ steamid64: name })).lastInsertRowid);
  const slow = add('111'); const quick = add('222');
  const asked = []; const answer = [];
  t.mock.method(globalThis, 'fetch', (url) => {
    const id = new URL(url).searchParams.get('steamids');
    asked.push(id);
    const reply = () => new Response(JSON.stringify({ response: { players: [{ steamid: id, communityvisibilitystate: 3, personastate: 1, gameid: '620', gameextrainfo: 'Portal 2' }] } }), { headers: { 'content-type': 'application/json' } });
    return id === '111' ? new Promise((resolve) => answer.push(() => resolve(reply()))) : Promise.resolve(reply());
  });
  const synced = [];
  sync.sync = async (id) => { synced.push(id); };
  sync.start();

  t.mock.timers.tick(5_000);
  await settle();
  assert.deepEqual(asked, ['111', '222'], 'both are asked in one round');
  assert.deepEqual(sync.nowPlaying().map((r) => r.account_id), [quick]);

  // later rounds: the quick one is asked again, the hanging one is left to answer; a sync that is due starts
  db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(Date.now() - 26 * 3_600_000, quick);
  t.mock.timers.tick(25_000);
  await settle();
  assert.deepEqual(synced, [quick]);
  assert.equal(asked.filter((x) => x === '111').length, 1);

  answer[0]();
  await settle();
  assert.deepEqual(sync.nowPlaying().map((r) => r.account_id).sort(), [slow, quick]);
});
