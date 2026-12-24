// A platform that turns requests away, or answers with nothing, says nothing about a game: its achievements
// stay due. One short block during the first import used to mark hundreds of games as having none, and their
// history was never dated by them.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { psn } from '../src/providers/psn.js';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService } from '../src/services/sync.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const realFetch = globalThis.fetch;
const realTimeout = globalThis.setTimeout;
const realNow = Date.now;
// (requests are spaced by seconds)
const quick = (fn, ms, ...a) => realTimeout(fn, ms >= 20_000 ? ms : ms / 500, ...a);
afterEach(() => { globalThis.fetch = realFetch; globalThis.setTimeout = realTimeout; Date.now = realNow; });

const UNLOCK = Date.UTC(2023, 10, 14);
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const BAD = {
  'its network turns requests away': () => new Response('<html><head><title>Access Denied</title></head><body>Access Denied</body></html>', { status: 403, headers: { 'content-type': 'text/html' } }),
  'it answers with nothing': () => json(200, {}),
  'it is down': () => json(503, {}),
  'it asks for a pause': () => json(429, {}),
};

function good(u) {
  if (/GetPlayerAchievements/.test(u)) return json(200, { playerstats: { success: true, achievements: [{ apiname: 'A', name: 'A', achieved: 1, unlocktime: UNLOCK / 1000 }] } });
  if (/trophyTitles/.test(u)) return json(200, { titles: new URL(u).searchParams.get('npTitleIds').split(',').map((id) => ({ npTitleId: id, trophyTitles: [{ npCommunicationId: `NP${id}`, npServiceName: 'trophy' }] })) });
  if (/trophies\?/.test(u)) return json(200, { trophies: [{ trophyId: 0, trophyName: 'A', trophyType: 'bronze', earned: true, earnedDateTime: new Date(UNLOCK).toISOString() }] });
  if (/GetGameInfoAndUserProgress/.test(u)) return json(200, { ID: Number(new URL(u).searchParams.get('g')), NumDistinctPlayers: 9, Achievements: { 1: { ID: 1, Title: 'A', DateEarned: '2023-11-14 00:00:00', NumAwarded: 3, BadgeName: '1', DisplayOrder: 1 } } });
  return json(200, {});
}

function library(platform, games = 4) {
  const db = openDb(':memory:');
  const svc = new SyncService({ db, settings: new Settings(db), log: quiet });
  const state = { steamid64: '76561198000000000', access_token: 'a', access_expires_at: Date.now() + 9e9, profile_at: Date.now() };
  const acc = Number(db.prepare('INSERT INTO accounts(platform, name, created_at, config, state, last_sync_at) VALUES (?, ?, 0, ?, ?, ?)')
    .run(platform, 'me', JSON.stringify({ api_key: 'key-of-mine', username: 'me' }), JSON.stringify(state), Date.now()).lastInsertRowid);
  for (let i = 1; i <= games; i++) {
    const g = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)').run(`Game ${i}`, `game ${i}`).lastInsertRowid);
    db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at, last_played_at) VALUES (?, ?, ?, ?, ?, 900, 900, ?, ?)')
      .run(acc, g, platform, String(1000 + i), `Game ${i}`, Date.now(), Date.UTC(2024, 5, 1));
  }
  const count = (where) => db.prepare(`SELECT COUNT(*) n FROM entries WHERE ${where}`).get().n;
  return {
    db, svc, given: () => count('enriched_at IS NOT NULL OR ach_v > 0'),
    dated: () => count("json_extract(hist, '$.anchors') IS NOT NULL"), read: () => db.prepare('SELECT COUNT(DISTINCT entry_id) n FROM achievements').get().n,
    run: () => svc.enrich(acc), stop: () => { svc.stopping = true; db.close(); },
  };
}

const GAME = /GetPlayerAchievements|trophies\?|GetGameInfoAndUserProgress/;

for (const platform of ['steam', 'psn', 'retroachievements']) {
  for (const [what, bad] of Object.entries(BAD)) {
    test(`${platform}: ${what} for a while, and every game is still read and dated after it`, async () => {
      globalThis.setTimeout = quick;
      const lib = library(platform);
      globalThis.fetch = async (u) => (GAME.test(String(u)) ? bad() : good(String(u)));
      for (let i = 0; i < 4; i++) await lib.run(); // (more often than the three attempts a game gets)
      assert.equal(lib.given(), 0, 'no game is taken to have none');
      lib.svc.quota.clear(); // (the pause it asked for is over)
      globalThis.fetch = async (u) => good(String(u));
      await lib.run();
      assert.deepEqual([lib.read(), lib.dated()], [4, 4]);
      lib.stop();
    });
  }
}

test('games that can never be read still come to an end', async () => {
  globalThis.setTimeout = quick;
  const lib = library('steam');
  globalThis.fetch = async (u) => (GAME.test(String(u)) ? json(500, {}) : good(String(u)));
  let shift = 0;
  Date.now = () => realNow() + shift;
  for (let i = 0; i < 3; i++) { await lib.run(); shift += 7 * 3_600_000; }
  assert.equal(lib.given(), 4);
  lib.stop();
});

test('one game that keeps failing among others that are read gets its three attempts, as before', async () => {
  globalThis.setTimeout = quick;
  const lib = library('steam');
  globalThis.fetch = async (u) => (/appid=1001&/.test(String(u)) ? json(500, {}) : good(String(u)));
  await lib.run();
  assert.equal(lib.given(), 3);
  await lib.run(); await lib.run();
  assert.equal(lib.given(), 4);
  lib.stop();
});

for (const [label, change] of [
  ['a missing title', titles => titles.shift()],
  ['no trophy list', titles => { delete titles[0].trophyTitles; }],
  ['a null list', titles => { titles[0].trophyTitles = null; }],
  ['a malformed list', titles => { titles[0].trophyTitles = {}; }],
  ['a set without an id', titles => { titles[0].trophyTitles = [{}]; }],
  ['a blank set id', titles => { titles[0].trophyTitles = [{ npCommunicationId: ' ' }]; }],
  ['a broken row', titles => { titles[0] = null; }],
]) {
  test('psn • retry only the game with ' + label + ' in a partial batch', async t => {
    globalThis.setTimeout = quick;
    const lib = library('psn', 2);
    t.after(() => lib.stop());
    const asked = [];
    globalThis.fetch = async url => {
      const u = String(url);
      if (u.includes('/trophyTitles?')) {
        const { titles } = await good(u).json();
        change(titles);
        return json(200, { titles });
      }
      if (u.includes('/users/me/npCommunicationIds/')) asked.push(u.split('/npCommunicationIds/')[1].split('/')[0]);
      return good(u);
    };
    await lib.run();
    assert.deepEqual(asked, ['NP1002']);
    assert.deepEqual([lib.given(), lib.read(), lib.dated()], [1, 1, 1]);
    const retry = [];
    globalThis.fetch = async url => {
      const u = String(url);
      if (u.includes('/trophyTitles?')) retry.push(new URL(u).searchParams.get('npTitleIds'));
      return good(u);
    };
    await lib.run();
    assert.deepEqual(retry, ['1001']);
    assert.deepEqual([lib.given(), lib.read(), lib.dated()], [2, 2, 2]);
    assert.equal(lib.db.prepare('SELECT SUM(playtime_min) n FROM entries').get().n, 1800);
  });
}

test('psn • an empty mapping stays due through an outage, an explicit empty set list finishes', async t => {
  globalThis.setTimeout = quick;
  const lib = library('psn', 2);
  t.after(() => lib.stop());
  globalThis.fetch = async () => json(200, { titles: [] });
  for (let i = 0; i < 4; i++) await lib.run();
  assert.equal(lib.given(), 0);
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('/trophyTitles?')) {
      const { titles } = await good(u).json();
      titles[0].trophyTitles = [];
      return json(200, { titles });
    }
    return good(u);
  };
  await lib.run();
  assert.deepEqual([lib.given(), lib.read(), lib.dated()], [2, 1, 1]);
});

test('psn • every distinct trophy set counts, including the third', async t => {
  globalThis.setTimeout = quick;
  const lib = library('psn', 1);
  t.after(() => lib.stop());
  const reads = [];
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('/trophyTitles?')) return json(200, { titles: [{
      npTitleId: '1001', trophyTitles: ['A', 'B', 'B', 'C'].map(id => ({ npCommunicationId: id }))
    }] });
    if (u.includes('/users/me/npCommunicationIds/')) reads.push(u.split('/npCommunicationIds/')[1].split('/')[0]);
    return good(u);
  };
  await lib.run();
  assert.deepEqual(reads, ['A', 'B', 'C']);
  const saved = lib.db.prepare('SELECT ach_id FROM achievements ORDER BY ach_id').all();
  assert.deepEqual(saved.map(r => r.ach_id), ['A:0', 'B:0', 'C:0']);
});

test('psn • a bad lookup is never cached as no trophies, and a call limit leaves work pending', async () => {
  globalThis.setTimeout = quick;
  const account = { id: 3, state: { access_token: 'a', access_expires_at: Date.now() + 9e9 } };
  const game = { id: 7, ext_id: '1001' };
  const cache = new Map();
  const calls = [];
  let sets = null;
  const ctx = {
    cache: { get: key => cache.get(key), set: (key, value) => cache.set(key, { value }) },
    knownAchievements: () => ['A', 'B', 'C'].map(id => ({ ach_id: id + ':0', named: true })),
    http: async u => {
      calls.push(u);
      if (u.includes('/trophyTitles?')) return { titles: [{ npTitleId: game.ext_id, trophyTitles: sets }] };
      return good(u).json();
    },
  };
  const read = async maxCalls => (await psn.achievements(account, [game], ctx, { maxCalls })).updates[0];
  assert.equal((await read(4)).done, false);
  assert.equal(cache.has('psn:sets:3:1001'), false);
  sets = ['A', 'B', 'C'].map(npCommunicationId => ({ npCommunicationId }));
  calls.length = 0;
  const short = await read(3);
  assert.equal(calls.length, 3);
  assert.equal(short.done, false);
  assert.deepEqual(short.achievements.map(x => x.id), ['A:0', 'B:0']);
  calls.length = 0;
  const next = await read(3);
  assert.equal(next.done, true);
  assert.deepEqual(next.achievements.map(x => x.id), ['A:0', 'B:0', 'C:0']);
  assert.equal(calls.filter(u => u.includes('/trophyTitles?')).length, 0);
});

test('psn • one player with no trophy set for a game does not answer for another player', async () => {
  globalThis.setTimeout = quick;
  const cache = new Map();
  const asked = [];
  const ctx = {
    cache: { get: key => cache.get(key), set: (key, value) => cache.set(key, { value }) },
    knownAchievements: () => [{ ach_id: 'A:0', named: true }],
    http: async (u, { headers }) => {
      const ann = headers.Authorization === 'Bearer ann';
      if (u.includes('/trophyTitles?')) {
        asked.push(ann ? 'ann' : 'ben');
        return { titles: [{ npTitleId: '1001', trophyTitles: ann ? [] : [{ npCommunicationId: 'A' }] }] };
      }
      return good(u).json();
    },
  };
  const read = async (id, token) => (await psn.achievements({ id, state: { access_token: token, access_expires_at: Date.now() + 9e9 } },
    [{ id, ext_id: '1001' }], ctx, { maxCalls: 9 })).updates[0];
  await read(1, 'ann');
  const ben = await read(2, 'ben');
  assert.deepEqual(asked, ['ann', 'ben']);
  assert.deepEqual(ben.achievements.map(x => x.id), ['A:0']);
  await read(2, 'ben');
  assert.deepEqual(asked, ['ann', 'ben'], 'their own answer is still used again');
});
