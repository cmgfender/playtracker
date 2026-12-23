// Two PlayStation, three Xbox and two Steam accounts in one library. Each account's hours and sessions are
// what they would be if it were alone, a game's total is the sum, and what is asked, estimated and imported
// is about one account at a time.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { planAssumed } from '../src/services/assumed.js';
import { importRows } from '../src/services/importer.js';
import { importTrueAchievements } from '../src/services/trueachievements.js';
import { importGameTrack } from '../src/services/gametrack.js';
import { libraryGames } from '../src/reporting/library.js';
import { captureCatalog } from '../src/services/capture-match.js';
import { fileOwner } from '../src/services/fileowner.js';
import { makeTimeline, platforms, rng, DAY, HOUR } from './helpers/world.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const opened = [];
after(() => { for (const i of opened) { i.server.closeAllConnections?.(); i.close(); } });
async function library() {
  const inst = createApp({ dbFile: ':memory:', log: quiet, scheduler: false, password: '' });
  opened.push(inst);
  await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
  const { db, sync } = inst.app;
  const call = async (method, path, body) => {
    const r = await fetch(`http://127.0.0.1:${inst.server.address().port}/api/v1${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  const KEY = { psn: 'account_id', xbox: 'xuid', steam: 'steamid64', nintendo: 'nintendo_user' };
  const add = (platform, name, player = name) => Number(db.prepare('INSERT INTO accounts(platform, name, config, state, enabled, created_at) VALUES (?, ?, ?, ?, 1, 1)')
    .run(platform, name, JSON.stringify({ k: name }), JSON.stringify({ [KEY[platform]]: `id-${player}` })).lastInsertRowid);
  const apply = (id, items, at = Date.now(), more = {}) => {
    const a = parseAccount(db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
    applyItems(db, a, items, { settings: inst.app.settings.all(), now: at, syncId: null, initial: !a.last_sync_at, complete: true, source: 'sync', ...more });
    db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(at, id);
  };
  return { inst, db, sync, call, add, apply };
}

/** What an account holds: totals and tracked play, by title id (dates of history are the library's to work out). */
const holds = (db, id) => ({
  totals: db.prepare('SELECT ext_id, playtime_min, baseline_min FROM entries WHERE account_id = ? ORDER BY ext_id').all(id).map((r) => ({ ...r })),
  play: db.prepare(`SELECT e.ext_id, s.minutes, s.started_at, s.ended_at, s.window_start, s.window_end FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE e.account_id = ? AND s.kind = 'play' ORDER BY e.ext_id, s.window_end, s.started_at, s.minutes`).all(id).map((r) => ({ ...r })),
});

for (let seed = 1; seed <= 12; seed++) {
  test(`seven accounts side by side are each as if alone (seed ${seed})`, async () => {
    const r = rng(seed * 7919);
    const END = Date.UTC(2026, 10, 20, 9); const FROM = END - 200 * DAY; const LINKED = END - 40 * DAY;
    const who = [['psn', 'A'], ['psn', 'B'], ['xbox', 'A'], ['xbox', 'B'], ['xbox', 'C'], ['steam', 'A'], ['steam', 'B']]
      .map(([p, name], i) => ({ p, name, games: 3 + Math.floor(r() * 4), truth: null, every: (0.5 + r() * 2.5) * DAY, i }));
    // (B plays exactly what A plays, at the same moments: the hardest to tell apart)
    for (const w of who) w.truth = w.name === 'B' && r() < 0.5 ? who.find((x) => x.p === w.p && x.name === 'A').truth : makeTimeline({ seed: seed * 100 + w.i, from: FROM, to: END, games: w.games });
    const all = await library();
    const jobs = [];
    for (const w of who) {
      w.id = all.add(w.p, `${w.p} ${w.name}`);
      w.solo = await library();
      w.soloId = w.solo.add(w.p, `${w.p} ${w.name}`);
      for (let t = LINKED + r() * DAY; t < END; t += w.every * (0.6 + r() * 0.8)) jobs.push([Math.round(t), w]);
    }
    for (const [t, w] of jobs.sort((a, b) => a[0] - b[0])) {
      const items = () => platforms[w.p].report(w.truth, t, w.games);
      all.apply(w.id, items(), t); w.solo.apply(w.soloId, items(), t);
    }
    for (const w of who) assert.deepEqual(holds(all.db, w.id), holds(w.solo.db, w.soloId), `${w.p} ${w.name}`);
    const sum = (x) => x.db.prepare('SELECT COALESCE(SUM(playtime_min), 0) m FROM entries').get().m;
    assert.equal(sum(all), who.reduce((n, w) => n + sum(w.solo), 0));
    const life = (await all.call('GET', '/stats/lifetime')).data;
    assert.equal(life.total_minutes, sum(all));
    // one page a game: the two PlayStation accounts' copies of a game share it
    assert.equal(all.db.prepare("SELECT COUNT(DISTINCT game_id) n FROM entries WHERE title = 'PS Game 0'").get().n, 1);
    // no question about hours counted twice between people
    assert.deepEqual((await all.call('GET', '/duplicates')).data.double_counted, []);
    // unlinking one leaves the others exactly as they were
    const gone = who[Math.floor(r() * who.length)];
    await all.call('DELETE', `/accounts/${gone.id}`);
    for (const w of who) if (w !== gone) assert.deepEqual(holds(all.db, w.id), holds(w.solo.db, w.soloId), `${w.p} ${w.name} after unlinking ${gone.p} ${gone.name}`);
    for (const w of who) w.solo.inst.close();
  });
}

const NOW = Date.now();
const played = (extId, title, playtimeMin, more = {}) => ({ extId, title, playtimeMin, lastPlayedAt: NOW - 3 * DAY, ...more });
const unlock = (db, id, ext, n, at = NOW - 300 * DAY) => {
  const e = db.prepare('SELECT id FROM entries WHERE account_id = ? AND ext_id = ?').get(id, ext).id;
  for (let i = 0; i < n; i++) db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, rarity, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, 20, 1, 1)').run(e, `a${i}`, `Unlock ${i}`, at + i * HOUR);
  return e;
};

test('estimates: one Xbox account’s time says nothing of what the other played', async () => {
  const h = await library();
  const [a, b] = [h.add('xbox', 'A'), h.add('xbox', 'B')];
  const meta = { devices: ['XboxOne'] };
  h.apply(a, [played('1', 'Halo Test', 0, { meta }), played('2', 'Halo Test', 0, { meta })]);
  h.apply(b, [played('1', 'Halo Test', 900, { meta })]);
  const mine = unlock(h.db, a, '1', 12);
  assert.deepEqual(planAssumed(h.db).items.map((x) => x.source), [mine]);
  // (his own other build of the game with time does count it, as before)
  h.db.prepare("UPDATE entries SET playtime_min = 500 WHERE account_id = ? AND ext_id = '2'").run(a);
  assert.deepEqual(planAssumed(h.db).items, []);
});

test('two people with the same hours are no double count; one of them connected twice is', async () => {
  const h = await library();
  const same = [played('g1', 'Same Game', 1200)];
  h.apply(h.add('psn', 'A'), same); h.apply(h.add('psn', 'B'), same);
  assert.equal((await h.call('GET', '/duplicates')).data.double_counted.length, 0);
  h.db.prepare("UPDATE accounts SET state = '{}' WHERE name = 'B'").run(); // (not known whose it is)
  assert.equal((await h.call('GET', '/duplicates')).data.double_counted.length, 1);
});

test('live play of two people at the same moment both counts', async () => {
  const h = await library();
  const [a, b] = [h.add('xbox', 'A'), h.add('xbox', 'B')];
  h.apply(a, [played('1', 'Co-op', 600)], NOW - 5 * HOUR); h.apply(b, [played('1', 'Co-op', 0)], NOW - 5 * HOUR);
  h.db.prepare("UPDATE accounts SET state = json_set(state, '$.unmetered', json('{\"1\":1}')) WHERE id = ?").run(b);
  for (const id of [a, b]) h.db.prepare("INSERT INTO presence(account_id, ext_id, title, started_at, last_seen_at, ended_at) VALUES (?, '1', 'Co-op', ?, ?, ?)").run(id, NOW - 3 * HOUR, NOW - 2 * HOUR, NOW - 2 * HOUR);
  const e = h.db.prepare('SELECT id FROM entries WHERE account_id = ?').get(a).id;
  h.db.prepare(`INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, confidence, created_at) VALUES (?, 'sync', 'play', 60, ?, ?, ?, ?, 'exact', 1)`).run(e, NOW - 3 * HOUR, NOW - 2 * HOUR, NOW - 3 * HOUR, NOW - 2 * HOUR);
  h.sync.presenceSessions(b);
  assert.equal(h.db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.account_id = ? AND s.source = 'presence'").get(b).m, 60);
});

test('a file that names no account goes to the person whose hours it has', async () => {
  const h = await library();
  const [a, b] = [h.add('psn', 'A'), h.add('psn', 'B')];
  h.apply(a, [played('p1', 'Astro', 300), played('p2', 'Bloodborne', 2000), played('p3', 'Gravity Rush', 700)]);
  h.apply(b, [played('p1', 'Astro', 900), played('p2', 'Bloodborne', 60), played('p4', 'Journey', 200)]);
  const of = (id) => Object.fromEntries(h.db.prepare('SELECT title, playtime_min FROM entries WHERE account_id = ?').all(id).map((r) => [r.title, r.playtime_min]));
  importRows(h.db, [{ title: 'Astro', platform: 'PlayStation', playtime_minutes: 1200 }, { title: 'Bloodborne', platform: 'PlayStation', playtime_minutes: 60 }, { title: 'Journey', platform: 'PlayStation', playtime_hours: '3.3' }], { settings: h.inst.app.settings.all() });
  assert.deepEqual(of(a), { Astro: 300, Bloodborne: 2000, 'Gravity Rush': 700 });
  assert.equal(of(b).Astro, 1200);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM entries WHERE account_id IS NULL').get().n, 0);
});

test('TrueAchievements: the gamer’s own account, and hours missing there are not hidden by the other', async () => {
  const h = await library();
  const [a, b] = [h.add('xbox', 'A'), h.add('xbox', 'B')];
  const it = (id, title, min, won, gs) => played(id, title, min, { meta: { devices: ['XboxOne'], achievement: { currentAchievements: won, currentGamerscore: gs } } });
  h.apply(a, [it('1', 'Forza', 5000, 3, 30), it('2', 'Halo', 100, 1, 10)]);
  h.apply(b, [it('1', 'Forza', 0, 20, 400), it('2', 'Halo', 700, 9, 90), it('3', 'Gears', 640, 5, 75)]);
  const g = (title, minutes, won, gs) => ({ title, platform: 'Xbox One', minutes, achievements_won: won, achievements_total: 50, gamerscore_won: gs, gamerscore_total: 1000 });
  const doc = { source: 'trueachievements', format: 'trueachievements-collection', version: 1, games: [g('Forza', 4000, 20, 400), g('Halo', 700, 9, 90), g('Gears', 640, 5, 75)] };
  const res = importTrueAchievements(h.db, doc, { settings: h.inst.app.settings.all() });
  const min = (id, ext) => h.db.prepare('SELECT playtime_min m FROM entries WHERE account_id = ? AND ext_id = ?').get(id, ext).m;
  assert.deepEqual([min(a, '1'), min(a, '2')], [5000, 100]);
  assert.deepEqual([min(b, '1'), min(b, '2'), min(b, '3')], [4000, 700, 640], JSON.stringify(res));
});

test('GameTrack: only the copies of the account it was made from', async () => {
  const h = await library();
  const [a, b] = [h.add('psn', 'A'), h.add('psn', 'B')];
  h.apply(a, [played('CUSA1', 'Astro', 300), played('CUSA2', 'Ico', 2000)]);
  h.apply(b, [played('CUSA1', 'Astro', 900), played('CUSA2', 'Ico', 120)]);
  const at = new Date(NOW - 20 * DAY).toISOString();
  const row = (uuid, title_id, hours) => ({ uuid: `p${uuid}`, game_uuid: uuid, title_id, np_communication_id: `NP${uuid}`, title: uuid, play_duration: String(hours), first_played_at: at, last_played_at: at });
  importGameTrack(h.db, { games: [{ uuid: 'g1', title: 'Astro', status: 'playing' }, { uuid: 'g2', title: 'Ico', status: 'playing' }], playstation_games: [row('g1', 'CUSA1', 15), row('g2', 'CUSA2', 6)] }, { settings: h.inst.app.settings.all() });
  const m = (id) => h.db.prepare('SELECT playtime_min m FROM entries WHERE account_id = ? ORDER BY ext_id').all(id).map((r) => r.m);
  assert.deepEqual([m(a), m(b)], [[300, 2000], [900, 360]]);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM entries WHERE account_id IS NULL').get().n, 0);
});

test('whose file: no guess from one account, a tie or nothing in common', () => {
  const c = (account_id, id, minutes) => ({ account_id, id, norm: `t${id}`, minutes });
  assert.equal(fileOwner([c(1, 'x', 600)], [{ norm: 'tx', minutes: 600 }]), null);
  assert.equal(fileOwner([c(1, 'x', 600), c(2, 'x', 600)], [{ norm: 'tx', minutes: 600 }]), null);
  assert.equal(fileOwner([c(1, 'x', 600), c(2, 'x', 600)], [{ norm: 'other', minutes: 5 }]), null);
  assert.equal(fileOwner([c(1, 'x', 600), c(2, 'x', 90)], [{ norm: 'tx', minutes: 610 }]), 1);
  assert.equal(fileOwner([c(1, 'x', 600), c(2, 'y', 90)], [{ ids: ['Y'], norm: 'renamed', minutes: 0 }]), 2);
});

test('names: a second account gets its own, taken ones are refused, and rows say whose only where it matters', async () => {
  const h = await library();
  const make = async (body) => (await h.call('POST', '/accounts', { sync: false, ...body })).data;
  const one = await make({ platform: 'psn', config: { npsso: 'a'.repeat(64) } });
  h.apply(one.id, [played('p1', 'Astro', 60)], NOW - 2 * DAY); h.apply(one.id, [played('p1', 'Astro', 120, { lastPlayedAt: NOW - DAY })], NOW - DAY);
  const label = async () => (await h.call('GET', '/sessions?limit=5')).data.items[0].account_label;
  assert.equal(await label(), null);
  const two = await make({ platform: 'psn', config: { npsso: 'b'.repeat(64) } });
  assert.deepEqual([one.name, two.name], ['PlayStation', 'PlayStation (2)']);
  assert.equal(await label(), 'PlayStation');
  assert.equal((await make({ platform: 'xbox', name: 'PlayStation', config: { api_key: 'k' } })).name, 'PlayStation', 'another service’s name is free');
  const no = await h.call('PATCH', `/accounts/${two.id}`, { name: 'playstation' });
  assert.equal(no.status, 409); assert.match(no.data.error, /Choose a different name/);
  assert.equal((await h.call('PATCH', `/accounts/${two.id}`, { name: 'Ben' })).data.name, 'Ben');
});

test('two accounts that had one name before are told apart by their number', async () => {
  const h = await library();
  const ids = [h.add('psn', 'Family', 'A'), h.add('psn', 'family ', 'B'), h.add('psn', 'Cleo'), h.add('psn', ' ', 'D'), h.add('steam', 'Family', 'E')];
  for (const id of ids) { h.apply(id, [played('g', 'Shared Game', 60)], NOW - 2 * DAY); h.apply(id, [played('g', 'Shared Game', 120)], NOW - DAY); }
  const rows = (await h.call('GET', '/sessions')).data.items.filter((s) => s.kind === 'play');
  assert.deepEqual([...new Map(rows.map((s) => [s.account_id, s.account_label]))].sort((x, y) => x[0] - y[0]).map((x) => x[1]),
    ['Account 1 · Family', 'Account 2 · family', 'Cleo', 'Account 4', null]);
});

test('an export brought back keeps each person’s hours, once, and again changes nothing', async () => {
  const h = await library();
  const make = async (into) => { const ids = [into.add('psn', 'Anna'), into.add('psn', 'Ben'), into.add('xbox', 'Anna XL')]; return ids; };
  const ids = await make(h);
  const steps = [[600, 60, 30], [690, 95, 30], [690, 180, 75]];
  steps.forEach((mins, k) => ids.forEach((id, i) => h.apply(id, [played(`t${i > 1 ? 'x' : ''}`, 'Shared Game', mins[i])], NOW - (3 - k) * DAY)));
  const file = (await h.call('GET', '/export')).data;
  assert.deepEqual(file.games.map((g) => g.account).sort(), ['Anna', 'Anna XL', 'Ben']);
  const all = (l) => l.db.prepare(`SELECT COALESCE(a.name, e.platform) who, e.playtime_min m, (SELECT COALESCE(SUM(minutes), 0) FROM sessions s WHERE s.entry_id = e.id AND s.kind = 'play') play
    FROM entries e LEFT JOIN accounts a ON a.id = e.account_id ORDER BY who`).all().map((r) => ({ ...r }));
  const before = all(h);
  assert.equal(before.reduce((n, r) => n + r.m, 0), 690 + 180 + 75);
  assert.equal((await h.call('POST', '/import', file)).status, 200);
  assert.deepEqual(all(h), before, 'into the library it came from');
  // into a new library with the same people signed in, in another order, under other names
  const fresh = await library();
  const [ben, anna, xl] = [fresh.add('psn', 'PlayStation', 'Ben'), fresh.add('psn', 'PlayStation (2)', 'Anna'), fresh.add('xbox', 'Xbox', 'Anna XL')];
  [[ben, 180, 't'], [anna, 690, 't'], [xl, 75, 'tx']].forEach(([id, m, t]) => fresh.apply(id, [played(t, 'Shared Game', m)]));
  for (let n = 0; n < 2; n++) {
    assert.equal((await fresh.call('POST', '/import', file)).status, 200);
    const got = Object.fromEntries(all(fresh).map((r) => [r.who, r]));
    assert.deepEqual([got.PlayStation, got['PlayStation (2)'], got.Xbox].map((r) => [r.m, r.play]), [[180, 120], [690, 90], [75, 45]], `import ${n + 1}`);
    assert.equal(all(fresh).length, 3);
  }
});

test('reports and Captures see one game with everyone’s hours', async () => {
  const h = await library();
  const [a, b] = [h.add('psn', 'A'), h.add('psn', 'B')];
  for (const [id, first, then] of [[a, 600, 660], [b, 120, 210]]) { h.apply(id, [played('g', 'Shared Game', first)], NOW - 2 * DAY); h.apply(id, [played('g', 'Shared Game', then)], NOW - DAY); }
  const games = libraryGames(h.db);
  assert.deepEqual(games.map((g) => [g.title, g.hours, g.platforms]), [['Shared Game', 14.5, ['PlayStation']]]);
  const catalog = captureCatalog(h.db, { copies: true, spans: true });
  assert.equal(catalog.games.length, 1);
  assert.deepEqual(catalog.games[0].systems, ['psn']);
  assert.equal(catalog.spans.filter((s) => s.id === games[0].id && s.reason < 2).length >= 2, true, 'the days of both');
});

test('two people are never offered as one account, whatever was typed', async (t) => {
  const db = new (await import('node:sqlite')).DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE accounts(id INTEGER PRIMARY KEY, platform, name, config, state, created_at)');
  const { duplicateAccounts } = await import('../src/services/accountmerge.js');
  const groups = (...rows) => {
    db.exec('DELETE FROM accounts');
    rows.forEach(([platform, config, state], i) => db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)').run(i + 1, platform, `n${i + 1}`, JSON.stringify(config), JSON.stringify(state), i));
    return duplicateAccounts(db).map((g) => [g.keep, ...g.twins]);
  };
  const p = (npsso, id) => ['psn', { npsso, presence: 'on' }, id ? { account_id: id } : {}];
  const bare = (id) => ['xbox', { presence: 'on' }, id ? { xuid: id } : {}];
  assert.deepEqual(groups(p('t', '1'), p('t', '2')), [], 'the same token, two players');
  assert.deepEqual(groups(bare('1'), bare('2'), bare('2')), [[2, 3]], 'no sign-in at all: only the player counts');
  assert.deepEqual(groups(bare(), bare()), [], 'the same options are not the same account');
  assert.deepEqual(groups(p('t'), p('t')), [[1, 2]], 'typed twice, player not known yet');
  assert.deepEqual(groups(p('t', '1'), p('t')), [[1, 2]]);
  assert.deepEqual(groups(p('t'), p('t', '1'), p('t', '2')), [[1, 2]], 'an unknown one never links two people');
  assert.deepEqual(groups(p('t', '1'), p('t', '2'), p('t')).flat().sort().filter((n) => n !== 3).length, 1, 'nor when it comes last');
  assert.deepEqual(groups(p('x', '1'), p('y'), p('y', '1')), [[1, 2, 3]], 'one player through both');
  assert.deepEqual(groups(['psn', { npsso: 't' }, {}], ['xbox', { api_key: 't' }, {}]), [], 'platforms are apart');
});

test('joining an account connected twice counts every hour once, keeps the sign-in that works, and can be undone', async () => {
  const h = await library();
  const a = h.add('psn', 'Old', 'A'); const b = h.add('psn', 'New', 'A'); const c = h.add('psn', 'Ben', 'B');
  for (const id of [a, b, c]) h.apply(id, [played('p1', 'Astro', 600), ...(id === b ? [played('p2', 'Ico', 100)] : [])]);
  h.db.prepare("UPDATE accounts SET last_status = 'error', last_error = 'expired' WHERE id = ?").run(a);
  assert.deepEqual((await h.call('GET', '/accounts/duplicates')).data.groups, [{ keep: a, twins: [b], platform: 'psn', name: 'Old' }]);
  const dump = () => (// (estimates are worked out again, with new row ids)
    ['accounts', 'entries', "sessions WHERE source <> 'inferred'"].map((t) => h.db.prepare(`SELECT * FROM ${t} ORDER BY id`).all().map(({ hist: _, next_sync_at: _n, ...r }) => r)));
  const before = dump();
  const dry = (await h.call('POST', `/accounts/fold-duplicates?keep=${a}&dry_run=true`, {})).data.folds[0];
  assert.deepEqual(dry.effect.total, { before: 1900, after: 1300 });
  assert.deepEqual(dump(), before);
  const { change } = (await h.call('POST', `/accounts/fold-duplicates?keep=${a}`, {})).data.folds[0];
  const kept = h.db.prepare('SELECT * FROM accounts WHERE id = ?').get(a);
  assert.deepEqual([JSON.parse(kept.config).k, JSON.parse(kept.state).account_id, kept.last_status], ['New', 'id-A', null]);
  assert.equal(h.db.prepare('SELECT SUM(playtime_min) m FROM entries').get().m, 1300);
  assert.equal((await h.call('POST', `/changes/${change.id}/undo`, {})).status, 200);
  assert.deepEqual(dump(), before);
});
