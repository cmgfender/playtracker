// What a game itself counted about you (services/gamestats.js): Xbox's hero stats and Steam's stats, read when a
// page asks, kept, and read again only after play. The answers have the shapes the services send.
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { tx, openDb, libraryReplaced } from '../src/db.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { xboxStats, steamStats } from '../src/services/gamestats.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const ME = '2584878536129841';
const hero = (list, { id = 219630713, xuid = ME } = {}) => ({ content: { groups: [{ name: 'Hero', titleid: id, statlistscollection: [{ arrangebyfield: 'xuid', arrangebyfieldid: xuid,
  stats: list.map(([DisplayName, value, how = {}, type = 'Integer'], i) => ({ groupproperties: { Ordinal: String(i), SortOrder: 'Descending', DisplayName, DisplayFormat: 'Integer', DisplaySemantic: 'Cumulative', ...how }, xuid, name: `S${i}`, type, ...(value === undefined ? {} : { value }), properties: { DisplayName } })) }] }],
  statlistscollection: [{ arrangebyfield: 'xuid', arrangebyfieldid: xuid, stats: [{ groupproperties: [], xuid, titleid: id, name: 'MinutesPlayed', type: 'Integer', value: '10622', properties: [] }] }] }, code: 200 });
const HALO5 = [['Matchmaking Victories', '247'], ['Multiplayer Spartans Killed', 3073], ['Warzone Bosses Killed', '53']];
const short = (l) => l.map((s) => [s.label, s.value, s.format]);

describe('reading what Xbox and Steam say', () => {
  test('Halo 5’s hero stats, in the game’s order', () => {
    const want = [['Matchmaking Victories', 247, 'number'], ['Multiplayer Spartans Killed', 3073, 'number'], ['Warzone Bosses Killed', 53, 'number']];
    assert.deepEqual(short(xboxStats(hero(HALO5), '219630713', ME)), want);
    assert.deepEqual(short(xboxStats(hero(HALO5).content, '219630713', ME)), want, 'without the envelope too');
    const mixed = hero(HALO5); mixed.content.groups[0].statlistscollection[0].stats.reverse();
    assert.deepEqual(short(xboxStats(mixed, '219630713', ME)), want);
  });
  test('percentages, times, tiers and what was never recorded', () => {
    assert.deepEqual(short(xboxStats(hero([['Win Rate', '0.523', { DisplayFormat: 'Percentage' }, 'Double'], ['Done', '100', { DisplayFormat: 'Percentage' }], ['Longest Life', '5400', { DisplayFormat: 'LongTimeSpan', DisplayUnit: 'Seconds' }],
      ['Best Lap', '7200000', { DisplayFormat: 'ShortTimeSpan', DisplayUnit: 'Milliseconds' }], ['Rank', 'Onyx', { DisplayFormat: 'String' }, 'String'], ['K/D', '1.23456', { DisplayFormat: 'Decimal' }, 'Double'], ['Never', undefined], ['Nothing', '0'], ['', '5']]), '219630713', ME)),
    [['Win Rate', 52.3, 'percent'], ['Done', 100, 'percent'], ['Longest Life', 90, 'minutes'], ['Best Lap', 120, 'minutes'], ['Rank', 'Onyx', 'text'], ['K/D', 1.23, 'number']]);
  });
  test('another player’s, another game’s and broken answers give nothing', () => {
    assert.deepEqual(xboxStats(hero(HALO5, { xuid: '1' }), '219630713', ME), []);
    assert.deepEqual(xboxStats(hero(HALO5, { id: 5 }), '219630713', ME), []);
    for (const bad of [null, '', [], 7, {}, { groups: {} }, { groups: [null, { name: 'Hero' }, { name: 'Hero', statlistscollection: [null, { stats: [null, 3, {}] }] }] }]) {
      assert.deepEqual(xboxStats(bad, '1', ME), []); assert.deepEqual(steamStats(bad, bad, '1'), []);
    }
  });
  for (const [where, wrong] of [
    ['reply', { XUID: '2' }], ['group', { titleId: '2' }], ['list', { Xuid: '2' }],
    ['list', { titleid: '2' }], ['stat', { TitleId: '2' }], ['stat', { XUID: '2' }],
  ]) {
    test(`a conflicting ${Object.keys(wrong)[0]} on the Xbox ${where} cannot supply your numbers`, () => {
      const reply = hero(HALO5);
      const group = reply.content.groups[0], list = group.statlistscollection[0];
      const part = { reply: reply.content, group, list, stat: list.stats[0] }[where];
      Object.assign(part, wrong);
      const got = xboxStats(reply, '219630713', ME);
      assert.deepEqual(got, where === 'stat' ? xboxStats(hero(HALO5.slice(1)), '219630713', ME) : []);
    });
  }

  test('Steam: names people can read; no raw ids, no unit-less times, one of each', () => {
    const say = (o, names, app = '105600') => short(steamStats({ playerstats: { stats: Object.entries(o).map(([name, value]) => ({ name, value })) } }, names.map(([name, displayName]) => ({ name, displayName })), app));
    assert.deepEqual(say({ A: 12, B: 40, C: 40, D: 900, E: 3, F: 1, G: 0, H: 77, STAT_9: 4 },
      [['A', 'Mechanical bosses slain'], ['B', 'Angler quests completed'], ['C', 'Angler quests completed'], ['D', 'Distance traveled'], ['E', 'm_iKills'], ['F', 'Deaths'], ['G', 'Fish caught'], ['H', 'km Travelled'], ['STAT_9', 'STAT_9'], ['Z', 'Not mine']]),
    [['Mechanical bosses slain', 12, 'number'], ['Angler quests completed', 40, 'number'], ['Deaths', 1, 'number'], ['km Travelled', 77, 'number']]);
    const cs = say({ total_kills: 26678, total_deaths: 29405, total_shots_fired: 1000, total_shots_hit: 205, total_wins: 14794, total_time_played: 1772435, GI_lesson: 16 }, [], '730');
    assert.deepEqual(cs, [['Kills', 26678, 'number'], ['Deaths', 29405, 'number'], ['Kills per death', 0.91, 'number'], ['Shots that hit', 20.5, 'percent'], ['Rounds won', 14794, 'number']]);
    assert.deepEqual(say({ 'Scout.accum.iNumberOfKills': 10, 'Spy.accum.iNumberOfKills': 5, 'Spy.accum.iPlayTime': 900, 'Scout.accum.iPlayTime': 300, 'Spy.max.iNumberOfKills': 4 }, [], '440'), [['Kills', 15, 'number'], ['Most played class', 'Spy', 'text']]);
  });
});

describe('GET /game-stats', () => {
  let app; let db; let base; let asked; let answers; const real = globalThis.fetch;
  beforeEach(async () => {
    asked = []; answers = {};
    globalThis.fetch = async (url, opts = {}) => {
      const u = new URL(url); if (u.hostname === '127.0.0.1') return real(url, opts);
      const name = u.hostname === 'xbl.io' ? `xbox:${u.pathname.split('/').at(-1)}` : `${u.pathname.split('/')[2]}:${u.searchParams.get('appid')}`;
      asked.push(name);
      const a = answers[name] ?? { status: 404, body: {} };
      if (a === 'down') throw new TypeError('fetch failed');
      return new Response(JSON.stringify(a.body ?? a), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
    };
    app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false }); db = app.app.db;
    app.app.gameStats.gap = async () => {};
    await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
  });
  afterEach(() => { globalThis.fetch = real; app.close(); });
  const get = async (path) => { const r = await fetch(`${base}${path}`); return { status: r.status, body: await r.json() }; };
  const account = (platform, items, state) => {
    db.prepare('INSERT INTO accounts(platform, name, config, state, enabled, created_at) VALUES (?, ?, ?, ?, 1, 0)').run(platform, 'Me', JSON.stringify({ api_key: '0'.repeat(32) }), JSON.stringify(state));
    const acc = parseAccount(db.prepare('SELECT * FROM accounts ORDER BY id DESC').get());
    tx(db, () => applyItems(db, acc, items, { settings: app.app.settings.all(), now: Date.now(), initial: true }));
    return acc.id;
  };
  const idOf = (title) => db.prepare('SELECT id FROM games WHERE title = ?').get(title).id;
  const halo = (more = {}) => account('xbox', [{ extId: '219630713', title: 'Halo 5: Guardians', playtimeMin: 600, lastPlayedAt: Date.now() - 86_400_000, ...more }], { xuid: ME });
  const h5 = () => `/game-stats?games=${idOf('Halo 5: Guardians')}`;

  test('nothing is asked until a page wants it fresh; then once, until the game is played again', async () => {
    halo(); answers['xbox:219630713'] = hero(HALO5);
    let r = await get(h5());
    assert.deepEqual([r.body.games, r.body.waiting, asked], [[], 1, []]);
    r = await get(`${h5()}&fresh=true`);
    assert.deepEqual([r.body.waiting, short(r.body.games[0].copies[0].stats)[1]], [0, ['Multiplayer Spartans Killed', 3073, 'number']]);
    await get(`${h5()}&fresh=true`);
    assert.deepEqual(asked, ['xbox:219630713']);
    db.prepare('UPDATE entries SET last_played_at = ?').run(Date.now());
    db.prepare('UPDATE game_stats SET read_at = read_at - 7200000, tried_at = tried_at - 7200000').run();
    answers['xbox:219630713'] = hero([['Matchmaking Victories', 250]]);
    r = await get(`${h5()}&fresh=true`);
    assert.equal(r.body.games[0].copies[0].stats[0].value, 250);
  });
  test('an empty answer keeps what was read; an outage is tried again in an hour, a refusal is an answer', async () => {
    halo(); const age = () => db.prepare('UPDATE game_stats SET tried_at = tried_at - 7200000, read_at = read_at - 172800000').run();
    answers['xbox:219630713'] = 'down';
    let r = await get(`${h5()}&fresh=true`); assert.deepEqual([r.body.games, r.body.waiting], [[], 0]);
    age(); assert.equal((await get(h5())).body.waiting, 1);
    answers['xbox:219630713'] = hero(HALO5); r = await get(`${h5()}&fresh=true`); assert.equal(r.body.games[0].copies[0].stats.length, 3);
    age(); answers['xbox:219630713'] = hero([]); r = await get(`${h5()}&fresh=true`); assert.equal(r.body.games[0].copies[0].stats.length, 3);
    account('xbox', [{ extId: '9', title: 'Other', playtimeMin: 5 }], { xuid: ME });
    r = await get(`/game-stats?games=${idOf('Other')}&fresh=true`); assert.deepEqual([r.body.games, r.body.waiting], [[], 0]);
  });
  test('Xbox’s hour is for hours first: with half of it spent nothing is asked', async () => {
    const id = halo(); answers['xbox:219630713'] = hero(HALO5);
    db.prepare('INSERT INTO api_usage(account_id, hour, calls) VALUES (?, ?, 80)').run(id, Math.floor(Date.now() / 3_600_000));
    const r = await get(`${h5()}&fresh=true`);
    assert.deepEqual([asked, r.body.waiting], [[], 1]);
  });
  test('Steam: your counts, the names, and how many play now; games with no stats are not asked twice', async () => {
    account('steam', [{ extId: '105600', title: 'Terraria', playtimeMin: 90 }], { steamid64: '76561190000000000' });
    Object.assign(answers, { 'GetUserStatsForGame:105600': { playerstats: { steamID: '76561190000000000', gameName: 'Terraria', stats: [{ name: 'A', value: 3 }] } },
      'GetSchemaForGame:105600': { game: { availableGameStats: { stats: [{ name: 'A', defaultvalue: 0, displayName: 'Mechanical bosses slain' }] } } }, 'GetNumberOfCurrentPlayers:105600': { response: { player_count: 31234, result: 1 } } });
    const id = idOf('Terraria');
    const r = await get(`/game-stats?games=${id}&fresh=true`);
    assert.deepEqual([short(r.body.games[0].copies[0].stats), r.body.playing], [[['Mechanical bosses slain', 3, 'number']], { [id]: 31234 }]);
    const n = asked.length; await get(`/game-stats?games=${id}&fresh=true`); assert.equal(asked.length, n);
  });
  test('a paused Steam account’s games are not asked about, not even how many play them now', async () => {
    account('steam', [{ extId: '105600', title: 'Terraria', playtimeMin: 90 }], { steamid64: '76561190000000000' });
    db.exec('UPDATE accounts SET enabled = 0');
    const r = await get(`/game-stats?games=${idOf('Terraria')}&fresh=true`);
    assert.deepEqual([asked, r.body.playing], [[], {}]);
  });
  test('a reply for a different Steam player leaves the last good numbers and their date intact', async () => {
    const id = account('steam', [{ extId: '730', title: 'Counter-Strike 2', playtimeMin: 60 }], { steamid64: '76561190000000000' });
    const path = `/game-stats?games=${idOf('Counter-Strike 2')}&fresh=true`;
    const counts = (steamID, value) => ({ playerstats: { steamID, stats: [{ name: 'total_kills', value }] } });
    answers['GetUserStatsForGame:730'] = counts('76561190000000000', 55);
    await get(path);
    db.exec('UPDATE game_stats SET tried_at = 1, read_at = 1');
    answers['GetUserStatsForGame:730'] = counts('76561190000000001', 88);
    const after = await get(path);
    assert.equal(after.body.games[0].copies[0].stats[0].value, 55);
    assert.equal(db.prepare('SELECT read_at FROM game_stats WHERE account_id = ?').get(id).read_at, 1);
    db.exec('UPDATE game_stats SET tried_at = 1');
    answers['GetUserStatsForGame:730'] = counts('76561190000000000', 56);
    assert.equal((await get(path)).body.games[0].copies[0].stats[0].value, 56);
  });

  test('a conflicting Xbox owner is retryable without another play', async () => {
    halo();
    answers['xbox:219630713'] = hero(HALO5, { xuid: '2' });
    const empty = await get(`${h5()}&fresh=true`);
    assert.deepEqual(empty.body.games, []);
    assert.equal(db.prepare('SELECT read_at FROM game_stats').get().read_at, null);
    db.exec('UPDATE game_stats SET tried_at = 1');
    answers['xbox:219630713'] = hero(HALO5);
    assert.equal((await get(`${h5()}&fresh=true`)).body.games[0].copies[0].stats[0].value, 247);
  });

  for (const [change, sql] of [
    ['paused', 'UPDATE accounts SET enabled = 0'],
    ['excluded', 'UPDATE entries SET excluded = 1'],
    ['removed', 'DELETE FROM entries'],
  ]) {
    test(`a copy ${change} while waiting never starts its queued Xbox request`, async () => {
      halo();
      app.app.gameStats.gap = async () => { db.exec(sql); };
      answers['xbox:219630713'] = hero(HALO5);
      const result = await get(`${h5()}&fresh=true`);
      assert.equal(result.status, 200);
      assert.deepEqual(asked, []);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM game_stats').get().n, 0);
    });
  }

  test('the Xbox reserve still belongs to playtime if the budget changes while queued', async () => {
    const id = halo();
    app.app.gameStats.gap = async () => {
      db.prepare('INSERT INTO api_usage(account_id, hour, calls) VALUES (?, ?, 80)').run(id, Math.floor(Date.now() / 3_600_000));
    };
    await get(`${h5()}&fresh=true`);
    assert.deepEqual(asked, []);
  });

  test('pausing during an Xbox read discards the late answer', async () => {
    halo();
    const stats = app.app.gameStats, read = stats.xbox.bind(stats);
    answers['xbox:219630713'] = hero(HALO5);
    stats.xbox = async (...args) => {
      const reply = await read(...args);
      db.exec('UPDATE accounts SET enabled = 0');
      return reply;
    };
    const r = await get(`${h5()}&fresh=true`);
    assert.equal(r.status, 200);
    assert.deepEqual(asked, ['xbox:219630713']);
    assert.deepEqual(r.body.games, []);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM game_stats').get().n, 0);
  });

  test('a Steam game mismatch cannot start another request for its stat names', async () => {
    account('steam', [{ extId: '105600', title: 'Terraria', playtimeMin: 90 }], { steamid64: '76561190000000000' });
    answers['GetUserStatsForGame:105600'] = { playerstats: { steamID: '76561190000000000', appid: 730, stats: [{ name: 'A', value: 3 }] } };
    await get(`/game-stats?games=${idOf('Terraria')}&fresh=true`);
    assert.ok(asked.includes('GetUserStatsForGame:105600'));
    assert.ok(!asked.some((key) => key.startsWith('GetSchemaForGame:')));
  });

  for (const change of ['reconnect', 'restore']) {
    test(`a fresh page after a ${change} never waits on an obsolete read for the same IDs`, async () => {
      const accountId = halo();
      const id = idOf('Halo 5: Guardians'), stats = app.app.gameStats;
      const waiting = Promise.withResolvers();
      let starts = 0;
      stats.gap = () => ++starts === 1 ? waiting.promise : Promise.resolve();
      answers['xbox:219630713'] = hero(HALO5);
      const old = stats.read([id]);
      if (change === 'restore') libraryReplaced(db);
      else app.app.sync.credentialsChanged(accountId, 'xbox');
      const fresh = stats.read([id]);
      waiting.resolve();
      assert.deepEqual(await Promise.all([old, fresh]), [0, 1]);
      assert.deepEqual(asked, ['xbox:219630713']);
      assert.equal(stats.running.size, 0);
    });
  }

  test('restoring during the first account read cancels the rest of that old page', async () => {
    halo();
    account('xbox', [{ extId: '9', title: 'Other', playtimeMin: 5 }], { xuid: '2' });
    const stats = app.app.gameStats;
    let started = 0;
    stats.gap = async () => { if (++started === 1) libraryReplaced(db); };
    await stats.read([idOf('Halo 5: Guardians'), idOf('Other')]);
    assert.deepEqual(asked, []);
    assert.equal(started, 1);
  });

  test('two pages at once ask once; the counts go with the account; no other answer is made afresh', async () => {
    const acc = halo(); answers['xbox:219630713'] = hero(HALO5);
    await Promise.all([get(`${h5()}&fresh=true`), get(`${h5()}&fresh=true`)]);
    assert.equal(asked.length, 1);
    db.prepare('DELETE FROM accounts WHERE id = ?').run(acc);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM game_stats').get().n, 0);
  });
  test('a copy that does not count, a switched off account and odd ids are left alone', async () => {
    halo(); db.exec('UPDATE accounts SET enabled = 0');
    assert.equal((await get(h5())).body.waiting, 0);
    account('steam', [{ extId: '620', title: 'Portal 2', playtimeMin: 5 }], { steamid64: '76561190000000000' }); db.exec('UPDATE accounts SET enabled = 0');
    assert.deepEqual([(await get(`/game-stats?games=${idOf('Portal 2')}&fresh=true`)).body.playing, asked], [{}, []]);
    db.exec('UPDATE accounts SET enabled = 1; UPDATE entries SET excluded = 1');
    assert.equal((await get(h5())).body.waiting, 0);
    for (const bad of ['', '?games=', '?games=a,-1,1.5']) assert.equal((await get(`/game-stats${bad}`)).status, 400);
    assert.deepEqual((await get('/game-stats?games=99999')).body.games, []);
  });
  test('an older library gets the table when it is opened, with no new version', () => {
    const d = openDb(':memory:'); const v = d.prepare('PRAGMA user_version').get().user_version;
    assert.ok(d.prepare("SELECT 1 FROM sqlite_master WHERE name = 'game_stats'").get()); assert.equal(v, 29); d.close();
  });
});
