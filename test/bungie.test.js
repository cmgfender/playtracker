// Destiny's own numbers from Bungie (providers/bungie.js): an account with no games and no hours, whose
// numbers show on Destiny 2's page wherever it was played. The answers have the shapes Bungie sends.
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { tx } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { bungie, destinyStats } from '../src/providers/bungie.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const basic = (o) => Object.fromEntries(Object.entries(o).map(([statId, value]) => [statId, { statId, basic: { value, displayValue: String(value) } }]));
const PVE = { activitiesCleared: 2564, activitiesEntered: 7123, kills: 515407, deaths: 15799, secondsPlayed: 6638794, precisionKills: 102053, heroicPublicEventsCompleted: 1489, adventuresCompleted: 275, weaponKillsHandCannon: 78951,
  weaponKillsTraceRifle: 4582, weaponKillsSuper: 990000, weaponBestType: 7, longestKillSpree: 1274, orbsDropped: 59928, publicEventsCompleted: 2765, resurrectionsPerformed: 3612, highestLightLevel: 1955, allParticipantsCount: 57748 };
const PVP = { activitiesEntered: 2206, activitiesWon: 1074, kills: 20619, deaths: 21320, secondsPlayed: 1247470, bestSingleGameKills: 26, longestKillSpree: 13, highestLightLevel: 1810, weaponKillsHandCannon: 1014 };
const history = (pve = PVE, pvp = PVP) => ({ mergedDeletedCharacters: { results: {}, merged: {} }, mergedAllCharacters: { results: { allPvE: pve ? { allTime: basic(pve) } : {}, allPvP: pvp ? { allTime: basic(pvp) } : {} }, merged: {} }, characters: [] });
const ok = (Response) => ({ Response, ErrorCode: 1, ThrottleSeconds: 0, ErrorStatus: 'Success', Message: 'Ok', MessageData: {} });
const no = (ErrorCode, ErrorStatus, status = 500, more = {}) => ({ status, body: { ErrorCode, ThrottleSeconds: 0, ErrorStatus, Message: `It is ${ErrorStatus}.`, MessageData: {}, ...more } });
const card = (membershipType, membershipId, crossSaveOverride = 0) => ({ iconPath: '/x.png', crossSaveOverride, applicableMembershipTypes: [membershipType], isPublic: true, membershipType, membershipId, displayName: 'Guardian', bungieGlobalDisplayName: 'Guardian', bungieGlobalDisplayNameCode: 42 });
const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const by = (stats) => Object.fromEntries(stats.map((s) => [s.label, s.value]));

test('the numbers: the game’s own, nothing that is zero, the weapon with the most kills', () => {
  const s = destinyStats(history());
  assert.deepEqual(s.slice(0, 6).map((x) => [x.label, x.value]), [['Activities finished', 2564], ['Enemies defeated', 515407], ['PvP matches won', 1074], ['Guardians defeated', 20619], ['Most used weapon', 'Hand cannon'], ['Highest Power', 1955]]);
  assert.equal(by(s)['PvP matches won, share'], 48.7); assert.equal(by(s)['PvP kills per death'], 0.97);
  assert.equal(new Set(s.map((x) => x.label)).size, s.length);
  assert.ok(!destinyStats(history(PVE, null)).some((x) => /PvP|Guardians/.test(x.label)));
  for (const bad of [null, [], 'x', {}, { mergedAllCharacters: null }, history(null, null), { mergedAllCharacters: { results: { allPvE: { allTime: { kills: null, deaths: { basic: null }, activitiesCleared: { basic: { value: '9' } }, orbsDropped: { basic: { value: -4 } }, precisionKills: { basic: { value: Infinity } } } }, allPvP: 7 } } }]) assert.deepEqual(destinyStats(bad), []);
});

test('a Bungie name as people type it', () => {
  for (const [typed, want] of [['Guardian#1234', 'Guardian#1234'], [' Guardian # 42 ', 'Guardian#0042'], ['Два Слова＃0007', 'Два Слова#0007']]) {
    const c = bungie.cleanConfig({ username: typed }); assert.equal(c.username, want); assert.equal(bungie.checkConfig(c), null);
  }
  for (const bad of ['Guardian', 'Guardian#', '#1234', 'Guardian#12345', '', 'a#b#1']) assert.equal(bungie.checkConfig(bungie.cleanConfig({ username: bad })).field, 'username', bad);
});

describe('a Bungie account', () => {
  let app; let db; let base; let asked; let search; let stats; let first; let linked; const real = globalThis.fetch;
  beforeEach(async () => {
    asked = []; first = {}; linked = ok({ profiles: [], profilesWithErrors: [] }); search = ok([card(3, '4611686018467284386')]); stats = { '4611686018467284386': ok(history()) };
    globalThis.fetch = async (url, opts = {}) => {
      const u = new URL(url); if (u.hostname === '127.0.0.1') return real(url, opts);
      assert.equal(u.origin, 'https://www.bungie.net'); assert.equal(opts.headers['X-API-Key'], KEY); assert.ok(u.pathname.endsWith('/')); assert.ok(!url.includes(KEY));
      asked.push(u.pathname.replace('/Platform/Destiny2/', ''));
      let a;
      if (u.pathname.includes('SearchDestinyPlayerByBungieName')) { assert.deepEqual(JSON.parse(opts.body), { displayName: 'Guardian', displayNameCode: 42 }); a = search; } else if (u.pathname.startsWith('/d1/Platform/')) a = first[u.pathname.split('/').at(-2)] ?? no(1601, 'DestinyAccountNotFound'); else if (u.pathname.includes('LinkedProfiles')) { assert.equal(u.search, '?getAllMemberships=true'); a = linked; } else a = stats[u.pathname.split('/').at(-3)];
      if (a === 'down') throw new TypeError('fetch failed');
      if (typeof a?.body === 'string') return new Response(a.body, { status: a.status, headers: { 'content-type': 'text/html' } });
      return Response.json(a?.status ? a.body : a, { status: a?.status ?? 200 });
    };
    app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false }); db = app.app.db;
    await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
  });
  afterEach(() => { globalThis.fetch = real; app.close(); });
  const call = async (method, path, body) => { const r = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const config = { username: 'Guardian#42', api_key: KEY };
  const connect = async (more = {}) => { const r = await call('POST', '/accounts', { platform: 'bungie', config: { ...config, ...more }, sync: false }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.id; };
  const play = (platform, item) => {
    const id = Number(db.prepare("INSERT INTO accounts(platform, name, config, state, enabled, created_at) VALUES (?, ?, '{}', '{}', 1, 0)").run(platform, platform).lastInsertRowid);
    tx(db, () => applyItems(db, parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id)), [item], { settings: app.app.settings.all(), now: Date.now(), initial: true }));
    return db.prepare('SELECT game_id FROM entries WHERE account_id = ?').get(id).game_id;
  };
  const minutes = () => db.prepare('SELECT COALESCE(SUM(playtime_min), 0) m, COUNT(*) n FROM entries').get();

  test('its numbers show on Destiny 2, from any platform; no game and no hour is added', async () => {
    const psn = play('psn', { extId: 'CUSA1', title: 'Destiny 2', playtimeMin: 6000, lastPlayedAt: Date.now() - 86_400_000 });
    const other = play('steam', { extId: '620', title: 'Portal 2', playtimeMin: 60, lastPlayedAt: Date.now() - 86_400_000 });
    const first = play('xbox', { extId: '5', title: 'Destiny', playtimeMin: 900, lastPlayedAt: Date.now() - 86_400_000 });
    const before = { ...minutes() };
    const t = await call('POST', '/accounts/test', { platform: 'bungie', config });
    assert.deepEqual([t.status, t.body.stats, t.body.games], [200, 19, 0]);
    const id = await connect(); await app.app.sync.sync(id);
    assert.deepEqual({ ...minutes() }, before); assert.equal(db.prepare('SELECT COUNT(*) n FROM games').get().n, 3);
    const r = await call('GET', `/game-stats?games=${psn},${other},${first}`);
    assert.deepEqual(r.body.games.map((g) => g.game_id), [psn]);
    const [c] = r.body.games[0].copies;
    assert.deepEqual([c.platform, c.stats[1].label, c.stats[1].value], ['bungie', 'Enemies defeated', 515407]); assert.ok(Date.now() - c.read_at < 60_000);
    const row = (await call('GET', '/accounts')).body.find((a) => a.id === id);
    assert.equal(row.last_status, 'ok'); assert.ok(!JSON.stringify(row).includes(KEY));
    // Steam's copy may have a longer name
    db.prepare("UPDATE games SET title = 'Destiny 2: The Final Shape', norm_title = 'destiny 2 the final shape' WHERE id = ?").run(psn);
    assert.equal((await call('GET', `/game-stats?games=${psn}`)).body.games.length, 0);
    db.prepare("UPDATE entries SET platform = 'steam', ext_id = '1085660' WHERE game_id = ?").run(psn);
    assert.equal((await call('GET', `/game-stats?games=${psn}`)).body.games.length, 1);
    assert.equal((await call('DELETE', `/accounts/${id}`)).status, 200);
    assert.equal((await call('GET', `/game-stats?games=${psn}`)).body.games.length, 0); assert.deepEqual({ ...minutes() }, before);
  });

  test('cross save asks once; without it, the platform played most counts and a private one is passed over', async () => {
    const [a, b, c] = ['4611686018400000001', '4611686018400000002', '4611686018400000003'];
    search = ok([card(1, a, 2), card(2, b, 2), card(3, c, 2)]); stats = { [b]: ok(history()) };
    const id = await connect(); await app.app.sync.sync(id);
    assert.deepEqual(asked.filter((x) => /^\d\/Account/.test(x)), ['2/Account/4611686018400000002/Stats/']);
    search = ok([card(1, a), card(2, b), card(3, c)]);
    stats = { [a]: ok(history({ ...PVE, kills: 5, secondsPlayed: 60 }, null)), [b]: ok(history()), [c]: no(1665, 'DestinyPrivacyRestriction') };
    await app.app.sync.sync(id);
    assert.equal(by(app.app.sync.account(id).state.stats)['Enemies defeated'], 515407);
    // one that could not be asked says nothing about the others
    stats[b] = 'down'; await app.app.sync.sync(id).catch(() => {});
    assert.equal(by(app.app.sync.account(id).state.stats)['Enemies defeated'], 515407); assert.equal(app.app.sync.account(id).last_status, 'error');
  });

  test('the first Destiny too: from the console played most, also one cross save left behind; it never holds up Destiny 2', async () => {
    const d1 = play('xbox', { extId: '247546985', title: 'Destiny', playtimeMin: 9000, lastPlayedAt: Date.now() - 86_400_000 });
    const d2 = play('xbox', { extId: '144389848', title: 'Destiny 2', playtimeMin: 900, lastPlayedAt: Date.now() - 86_400_000 });
    const [xbox, psn, steam] = ['4611686018430000001', '4611686018430000002', '4611686018430000003'];
    search = ok([card(3, steam, 3)]); stats = { [steam]: ok(history()) };
    linked = ok({ profiles: [card(3, steam, 3), card(1, xbox, 3)], profilesWithErrors: [{ errorCode: 1601, infoCard: card(2, psn, 3) }, {}, null] });
    first = { [xbox]: ok(history({ ...PVE, kills: 147688, highestLightLevel: 312, secondsPlayed: 2947859, weaponKillsHandCannon: 0, weaponKillsMachinegun: 900000 }, null)), [psn]: ok(history({ kills: 3, secondsPlayed: 9 }, null)) };
    const id = await connect(); await app.app.sync.sync(id);
    const games = async () => Object.fromEntries((await call('GET', `/game-stats?games=${d1},${d2}`)).body.games.map((g) => [g.game_id, by(g.copies[0].stats)]));
    let g = await games();
    assert.deepEqual([g[d1]['Enemies defeated'], g[d1]['Highest Light'], g[d1]['Most used weapon'], g[d2]['Enemies defeated'], g[d2]['Highest Power']], [147688, 312, 'Machine gun', 515407, 1955]);
    for (const bad of ['down', { status: 503, body: '<html>x</html>' }, no(5, 'SystemDisabled', 503), ok(null)]) {
      first = { [xbox]: bad, [psn]: bad }; await app.app.sync.sync(id);
      assert.equal(app.app.sync.account(id).last_status, 'ok'); g = await games(); assert.equal(g[d1]['Enemies defeated'], 147688);
    }
    // only the first one was ever played
    stats = {}; stats[steam] = no(1601, 'DestinyAccountNotFound'); first = { [xbox]: ok(history(PVE, null)) };
    await app.app.sync.sync(id); assert.equal(app.app.sync.account(id).last_status, 'ok');
  });

  test('what goes wrong is said in words, at the field, and keeps the numbers', async () => {
    const id = await connect(); await app.app.sync.sync(id); const kept = app.app.sync.account(id).state.stats;
    const one = (a) => ({ search: ok([card(3, '4611686018467284386')]), stats: { '4611686018467284386': a } });
    const cases = [
      [{ search: no(2101, 'ApiInvalidOrExpiredKey', 401) }, 422, /turned down the API key/, 'api_key'],
      [{ search: no(2102, 'ApiKeyMissingFromRequest', 200) }, 422, /turned down the API key/, 'api_key'],
      [{ search: no(2107, 'OriginHeaderDoesNotMatchKey') }, 422, /Origin Header/, 'api_key'],
      [{ search: ok([]) }, 422, /knows no Destiny 2 player called Guardian#0042/, 'username'],
      [one(no(1601, 'DestinyAccountNotFound')), 422, /no Destiny 2 character/, 'username'],
      [one(no(1665, 'DestinyPrivacyRestriction')), 502, /private/],
      [{ search: no(5, 'SystemDisabled', 503) }, 502, /maintenance/],
      [{ search: { status: 503, body: '<html><title>Maintenance</title></html>' } }, 502, /not answering/],
      [{ search: { status: 200, body: '<html>hello</html>' } }, 502, /not answering/],
      [{ search: no(36, 'ThrottleLimitExceededMomentarily', 503, { ThrottleSeconds: 5 }) }, 502, /pause/],
      [{ search: no(1, 'x', 200, { Response: { a: 1 } }) }, 502, /incomplete/],
      [one(ok({})), 502, /incomplete/],
      [one(no(7, 'ParameterParseFailure', 400)), 502, /It said: It is ParameterParseFailure/],
      [{ search: 'down' }, 502, /Network error/],
    ];
    for (const [answers, status, message, field] of cases) {
      ({ search, stats } = { search, stats, ...answers });
      const r = await call('POST', '/accounts/test', { platform: 'bungie', config });
      assert.equal(r.status, status, `${message}: ${JSON.stringify(r.body)}`); assert.match(JSON.stringify(r.body), message); if (field) assert.match(JSON.stringify(r.body), new RegExp(`"field":"${field}"`));
      assert.ok(!JSON.stringify(r.body).includes(KEY));
      await app.app.sync.sync(id).catch(() => {});
      assert.deepEqual(app.app.sync.account(id).state.stats, kept, String(message));
      db.prepare("UPDATE accounts SET state = json_remove(state, '$.rate_limited_until') WHERE id = ?").run(id);
    }
    // a player without any play, after one with: a service that forgot
    ({ search, stats } = one(ok(history(null, null)))); await app.app.sync.sync(id);
    assert.equal(app.app.sync.account(id).last_status, 'warning'); assert.deepEqual(app.app.sync.account(id).state.stats, kept);
  });

  test('another name starts over; one key may serve two people, one name connects once', async () => {
    const id = await connect(); await app.app.sync.sync(id);
    assert.equal((await call('POST', '/accounts', { platform: 'bungie', config: { ...config, username: 'guardian#0042' }, sync: false })).status, 409);
    assert.ok(await connect({ username: 'Friend#1' }));
    const r = await call('PATCH', `/accounts/${id}`, { config: { username: 'Someone#7' } });
    assert.equal(r.status, 200); assert.equal(app.app.sync.account(id).state.stats, undefined);
  });

  test('damaged answers never break a sync or a page', async () => {
    const id = await connect(); let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const junk = [null, 0, -1, 1e300, '', 'x', [], {}, true, [[]], { basic: 3 }];
    const spoil = (v, depth = 0) => {
      if (rnd(12) === 0) return junk[rnd(junk.length)];
      if (Array.isArray(v)) return v.map((x) => spoil(x, depth + 1));
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(() => rnd(25)).map(([k, x]) => [k, depth < 1 && k === 'ErrorCode' && rnd(3) ? x : spoil(x, depth + 1)]));
      return v;
    };
    const known = /Bungie|Sync|quota/i;
    for (let i = 0; i < 1500; i++) {
      search = spoil(ok([card(3, '4611686018467284386'), card(1, '4611686018467284387', 3)])); const s = spoil(ok(history())); stats = new Proxy({}, { get: () => s }); first = stats; linked = spoil(ok({ profiles: [card(1, '4611686018467284389', 3)], profilesWithErrors: [] }));
      const ctx = { http: async (url, opts) => fetch(url, opts), warn() {} };
      let r; try { r = await bungie.fetchLibrary({ config: { username: 'Guardian#0042', api_key: KEY }, state: {} }, ctx); } catch (e) { assert.equal(e.name, 'ProviderError', e.stack); assert.match(e.message, known); continue; }
      assert.deepEqual(r.items, []); for (const x of [...(r.state.stats || []), ...(r.state.first_stats || [])]) assert.ok(x.label && (typeof x.value === 'string' || (x.value > 0 && Number.isFinite(x.value))));
    }
    assert.ok(id);
  });
});
