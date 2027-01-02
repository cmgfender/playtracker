// What each add-on took: worked out from the trophy groups of a PlayStation list and the times of
// the unlocks. An estimate that changes no total; nothing is said where nothing is known.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './suite/helpers/library-harness.js';
import { providers } from '../src/providers/index.js';
import { gameExpansions, groupKey } from '../src/services/expansions.js';
import { psn } from '../src/providers/psn.js';

const H = 3_600_000; const DAY = 24 * H;
const T0 = Date.UTC(2026, 2, 1, 18); // tracked play, well in the past
let t;
before(async () => { t = await startApp(); });
after(() => t.close());

let seq = 0;
/** A game with one copy, its sittings ([day, minutes]) and its trophies ([group, day | null (locked), minutes into the sitting]). */
async function world(title, sittings, trophies, { set = 'NPWR1_00', names = null } = {}) {
  const g = await t.createGame(title);
  const entry = t.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(g.id).id;
  const sessions = [];
  for (const [day, minutes] of sittings) sessions.push((await t.logSession(g.id, minutes, T0 + day * DAY)).id ?? null);
  const ins = t.db.prepare(`INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, group_id, sort, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const [group, day, into = 10, from = set] of trophies) {
    const n = seq++;
    ins.run(entry, `${from}:${n}`, `Trophy ${n}`, day == null ? 0 : 1, day == null ? null : T0 + day * DAY + into * 60_000, group, n, T0, T0);
  }
  if (names) t.db.prepare('UPDATE entries SET meta = json_patch(meta, ?) WHERE id = ?').run(JSON.stringify({ trophy_groups: names }), entry);
  return { id: g.id, entry };
}
const ach = async (id) => (await t.get(`/games/${id}/achievements`)).data;

test('a game without add-on groups says nothing', async () => {
  const plain = await world('Exp Plain', [[0, 60]], [['default', 0], ['default', null]]);
  assert.deepEqual((await ach(plain.id)).expansions, []);
  const none = await world('Exp No Groups', [[0, 60]], [[null, 0]]);
  assert.deepEqual((await ach(none.id)).expansions, []);
  // an add-on with nothing unlocked is not a line
  const untouched = await world('Exp Untouched', [[0, 60]], [['default', 0], ['001', null]]);
  assert.deepEqual((await ach(untouched.id)).expansions, []);
});

test('the sittings between an add-on\'s first and last unlock are its hours; the base game keeps its own', async () => {
  // days 0-2 the game, 10-13 the add-on (day 11 earns nothing), day 20 back in the game
  const g = await world('Exp Split', [[0, 120], [1, 90], [2, 60], [10, 100], [11, 80], [12, 70], [13, 50], [20, 45]],
    [['default', 0], ['default', 1], ['default', 2], ['001', 10], ['001', 12], ['001', 13], ['default', 20]], { names: { 'NPWR1_00:001': 'The Old Hunters' } });
  const before = (await t.game(g.id)).minutes;
  const [x, ...rest] = (await ach(g.id)).expansions;
  assert.equal(rest.length, 0);
  assert.equal(x.name, 'The Old Hunters');
  assert.deepEqual([x.group_id, x.number, x.key], ['001', 1, groupKey('NPWR1_00:0', '001')]);
  assert.deepEqual(x.achievements, { unlocked: 3, total: 3 });
  assert.equal(x.minutes, 100 + 80 + 70 + 50, 'the sitting that earned nothing counts with its neighbours');
  assert.equal(x.sessions, 4);
  assert.equal(x.basis, 'tracked');
  assert.equal(x.first_unlock_at, T0 + 10 * DAY + 10 * 60_000);
  assert.equal(x.completed_at, x.last_unlock_at);
  assert.equal((await t.game(g.id)).minutes, before, 'no total changes');
});

test('a sitting inside a longer one does not cut the add-on short', async () => {
  // one long stretch of 10 hours with an unlock late in it, a short sitting inside it with one of its own, and a third later inside it that earned nothing
  const g = await world('Exp Inside A Longer One', [[10, 600], [10 + 1 / 24, 30], [10 + 5 / 24, 40]], [['001', 10, 400], ['001', 10 + 1 / 24, 5]]);
  const held = gameExpansions(t.db, g.id);
  assert.equal(held.length, 1);
  assert.deepEqual([held[0].minutes, held[0].sessions], [600 + 30 + 40, 3]);
});

test('a sitting that earns both goes to the group most of its unlocks are of; one between the two goes to the nearer', async () => {
  // day 10: two of the game's and one of the add-on's -> the game; day 11 and 13: the add-on; day 12 earns nothing
  const g = await world('Exp Mixed', [[10, 60], [11, 60], [12, 30], [13, 60], [13.5, 40], [14, 50]],
    [['default', 10, 5], ['default', 10, 6], ['001', 10, 7], ['001', 11], ['001', 13], ['default', 14], ['001', null]]);
  const [x] = (await ach(g.id)).expansions;
  assert.deepEqual(x.achievements, { unlocked: 3, total: 4 });
  assert.equal(x.completed_at, null);
  assert.equal(x.name, null, 'no name until the platform gives one');
  // day 10 belongs to the game, days 11, 12 and 13 to the add-on; day 13.5 and 14 come after its last unlock
  assert.equal(x.minutes, 60 + 30 + 60, 'the stretch ends with the sitting of the last unlock');
  assert.equal(x.sessions, 3);
});

test('equal gaps favour the earlier sitting, even when that choice falls outside its own add-on span', async () => {
  const g = await world('Exp Ties', [-2, 0, 2, 4, 6, 8, 10, 12, 14].map((day) => [day, 60]),
    [['001', 0], ['002', 4], ['001', 8], ['002', 12]]);
  // Day 2 goes to 001 and day 6 to 002. Day 10 is closest to 001 on the tie,
  // but its last unlock was day 8. Neither add-on gets the extra hour.
  const rows = (await ach(g.id)).expansions;
  assert.deepEqual(rows.map((x) => [x.group_id, x.minutes, x.sessions]), [['001', 180, 3], ['002', 180, 3]]);
});

test('a nested sitting keeps its own unlock while the enclosing one wins shared gaps', async () => {
  const g = await world('Exp Nested', [[0, 300], [1 / 24, 60], [3 / 24, 30], [1, 60], [2, 60]],
    [['001', 0], ['002', 1 / 24], ['002', 1], ['001', 2]]);
  // The 30 minutes are inside the first sitting, after the nested one ends.
  const rows = (await ach(g.id)).expansions;
  assert.deepEqual(rows.map((x) => [x.group_id, x.minutes, x.sessions]), [['001', 390, 3], ['002', 120, 2]]);
});

test('a base game sitting can be the nearest neighbour inside an add-on span', async () => {
  const g = await world('Exp Base', [[0, 60], [1, 40], [4, 60], [5, 90], [9, 60]],
    [['001', 0], ['default', 4], ['001', 9]]);
  const [addon] = (await ach(g.id)).expansions;
  assert.deepEqual([addon.minutes, addon.sessions], [160, 3]);
});

test('two add-ons, and two sets with the same group id, are told apart', async () => {
  const g = await world('Exp Two', [[0, 60], [5, 100], [9, 200]],
    [['default', 0], ['001', 5], ['002', 9], ['001', 9, 12, 'NPWR2_00']]);
  const xs = (await ach(g.id)).expansions;
  assert.deepEqual(xs.map((x) => [x.key, x.number, x.minutes]), [['NPWR1_00:001', 1, 100], ['NPWR1_00:002', 2, 200], ['NPWR2_00:001', 3, 0]]);
});

test('unlocks no sitting holds give dates and no hours', async () => {
  const g = await world('Exp Dates Only', [[0, 60]], [['default', 0], ['001', 40], ['001', 41]]);
  const [x] = (await ach(g.id)).expansions;
  assert.deepEqual([x.minutes, x.sessions, x.basis], [null, 0, null]);
  assert.equal(x.last_unlock_at - x.first_unlock_at, DAY);
});

test('a copy that does not count is left out, and ?entry_id keeps to its copy', async () => {
  const g = await world('Exp Excluded', [[0, 60], [3, 60]], [['default', 0], ['001', 3]]);
  assert.equal((await ach(g.id)).expansions.length, 1);
  assert.equal((await t.get(`/games/${g.id}/achievements?entry_id=${g.entry}`)).data.expansions.length, 1);
  t.db.prepare('UPDATE entries SET excluded = 1 WHERE id = ?').run(g.entry);
  assert.deepEqual(gameExpansions(t.db, g.id), []);
});

test('PlayStation is asked what a set\'s add-ons are called, once, and only when one has no name yet', async () => {
  const calls = [];
  const ctx = (answer) => ({ cache: new Map(), http: async (url) => { calls.push(url); if (answer instanceof Error) throw answer; return answer; } });
  ctx.cacheOf = (c) => ({ get: (k) => c.get(k), set: (k, v) => c.set(k, v) });
  const run = (e, items, answer, cache = new Map()) => {
    const c = ctx(answer); c.cache = ctx.cacheOf(cache);
    return psn.groupNames(e, 'NPWR9_00', 'trophy2', items, c, { headers: {}, gap: async () => {}, budget: { calls: 0, max: 5 } });
  };
  const items = [{ group: 'default', unlocked: true }, { group: '001', unlocked: true }, { group: '002', unlocked: true }, { group: '003', unlocked: false }];
  assert.equal(await run({ meta: '{}' }, [{ group: 'default', unlocked: true }, { group: null, unlocked: true }], {}), undefined);
  assert.equal(await run({ meta: '{}' }, [{ group: 'default', unlocked: true }, { group: '001', unlocked: false }], {}), undefined);
  assert.equal(calls.length, 0, 'no add-ons, or none with a trophy unlocked: not asked');
  const got = await run({ meta: '{}' }, items, { trophyGroups: [{ trophyGroupId: 'default', trophyGroupName: 'The Game' }, { trophyGroupId: '001', trophyGroupName: ' First ' }, { trophyGroupId: '002', trophyGroupName: 'Second' }, { trophyGroupId: '003' }] });
  assert.deepEqual(got, { 'NPWR9_00:001': 'First', 'NPWR9_00:002': 'Second' });
  assert.match(calls[0], /\/npCommunicationIds\/NPWR9_00\/trophyGroups\?npServiceName=trophy2$/);
  calls.length = 0;
  assert.equal(await run({ meta: JSON.stringify({ trophy_groups: got }) }, items, {}), undefined);
  assert.equal(calls.length, 0, 'all named: not asked');
  // a refusal never fails the read, and is not repeated the same day
  const cache = new Map();
  assert.equal(await run({ meta: '{}' }, items, Object.assign(new Error('no'), { status: 403 }), cache), undefined);
  assert.equal(await run({ meta: '{}' }, items, { trophyGroups: [] }, cache), undefined);
  assert.equal(calls.length, 1);
});

test('the names a read brings are kept with the copy, and the answer uses them', async () => {
  const g = await world('Exp Named Later', [[0, 60], [3, 60]], [['default', 0], ['001', 3]], { set: 'NPWR7_00' });
  assert.equal((await ach(g.id)).expansions[0].name, null);
  const sync = t.inst.app.sync;
  sync.readAchievements({ entryId: g.entry, groups: { 'NPWR7_00:001': '  Burial at Sea ', 'NPWR7_00:002': 7, 'NPWR7_00:003': '' } }, Date.now());
  assert.deepEqual(JSON.parse(t.db.prepare('SELECT meta FROM entries WHERE id = ?').get(g.entry).meta).trophy_groups, { 'NPWR7_00:001': 'Burial at Sea' });
  assert.equal((await ach(g.id)).expansions[0].name, 'Burial at Sea');
  // what else the copy keeps stays, and a later read adds to the names
  t.db.prepare("UPDATE entries SET meta = json_patch(meta, '{\"played_on\":\"PS5\"}') WHERE id = ?").run(g.entry);
  sync.readAchievements({ entryId: g.entry, groups: { 'NPWR7_00:002': 'Second' } }, Date.now());
  const meta = JSON.parse(t.db.prepare('SELECT meta FROM entries WHERE id = ?').get(g.entry).meta);
  assert.equal(meta.played_on, 'PS5');
  assert.deepEqual(meta.trophy_groups, { 'NPWR7_00:001': 'Burial at Sea', 'NPWR7_00:002': 'Second' });
});

test('reading the library again, played since or not, keeps the names', async () => {
  const psn = providers.psn; const { fetchLibrary, enrich, achievements } = psn;
  const now = Date.now(); const day = 86_400_000;
  const item = { extId: 'PPSA07777_00', title: 'Exp Kept Names', playtimeMin: 600, playCount: 4, firstPlayedAt: now - 90 * day, lastPlayedAt: now - 5 * day, meta: { concept: 7 } };
  psn.fetchLibrary = async () => ({ items: [item] });
  // (no trophies are read in between: the names have to outlast the library alone)
  psn.enrich = psn.achievements = async () => ({ updates: [] });
  try {
    const sync = t.inst.app.sync;
    const account = Number(t.db.prepare("INSERT INTO accounts(platform, name, config, created_at, enabled) VALUES ('psn', 'Names', '{}', ?, 1)").run(now).lastInsertRowid);
    const row = () => t.db.prepare('SELECT id, playtime_min, meta FROM entries WHERE account_id = ?').get(account);
    await sync.sync(account, 'manual');
    const names = { 'NPWR77_00:001': 'The Frozen Wilds' };
    sync.readAchievements({ entryId: row().id, groups: names }, now);
    await sync.sync(account, 'manual');
    assert.deepEqual(JSON.parse(row().meta), { concept: 7, trophy_groups: names }, 'nothing played');
    Object.assign(item, { playtimeMin: 660, playCount: 5, lastPlayedAt: now - 1000, meta: { concept: 8 } });
    await sync.sync(account, 'manual');
    assert.equal(row().playtime_min, 660);
    assert.deepEqual(JSON.parse(row().meta), { concept: 8, trophy_groups: names }, 'played, and what the library says is new');
  } finally { Object.assign(psn, { fetchLibrary, enrich, achievements }); }
});

test('many made-up games: no add-on gets more than was played, no sitting is counted twice, and nothing changes', async () => {
  // a small seeded generator, so a failure can be repeated
  let seed = 20261224;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const pick = (n) => Math.floor(rnd() * n);
  for (let round = 0; round < 60; round++) {
    const days = new Set();
    while (days.size < 1 + pick(12)) days.add(pick(40));
    const sittings = [...days].sort((a, b) => a - b).map((d) => [d, 20 + pick(300)]);
    const groups = ['default', '001', '002', '003'].slice(0, 1 + pick(4));
    const sets = ['NPWR1_00', 'NPWR2_00'].slice(0, 1 + pick(2));
    const trophies = [];
    for (let i = 0, n = pick(25); i < n; i++) {
      const kind = pick(10);
      // locked, in a sitting, at a time no sitting holds, or unlocked with no time at all
      const day = kind === 0 ? null : kind < 8 ? sittings[pick(sittings.length)][0] : 50 + pick(30);
      trophies.push([groups[pick(groups.length)], day, pick(20), sets[pick(sets.length)]]);
    }
    const w = await world(`Fuzz ${round}`, sittings, trophies);
    if (pick(4) === 0) t.db.prepare('UPDATE achievements SET unlocked_at = NULL WHERE entry_id = ? AND unlocked = 1 AND id % 3 = 0').run(w.entry);
    const before = JSON.stringify([t.db.prepare('SELECT playtime_min FROM entries WHERE id = ?').get(w.entry), t.db.prepare('SELECT id, minutes FROM sessions WHERE entry_id = ? ORDER BY id').all(w.entry)]);
    const total = sittings.reduce((n, s) => n + s[1], 0);
    const x = gameExpansions(t.db, w.id);
    const why = `round ${round}: ${JSON.stringify({ sittings, trophies })}`;
    assert.deepEqual(gameExpansions(t.db, w.id), x, why);
    assert.ok(x.reduce((n, a) => n + (a.minutes || 0), 0) <= total + 1e-6, why);
    assert.ok(x.reduce((n, a) => n + a.sessions, 0) <= sittings.length, why);
    for (const a of x) {
      assert.ok(a.achievements.unlocked >= 1 && a.achievements.unlocked <= a.achievements.total, why);
      assert.ok(a.minutes == null || a.minutes >= 0, why);
      assert.equal(a.minutes == null || a.minutes === 0, a.sessions === 0, why);
      assert.equal(a.basis == null, a.sessions === 0, why);
      assert.ok(a.first_unlock_at == null || a.first_unlock_at <= a.last_unlock_at, why);
      if (a.completed_at != null) assert.equal(a.achievements.unlocked, a.achievements.total, why);
      assert.notEqual(a.group_id, 'default', why);
    }
    assert.equal(new Set(x.map((a) => a.key)).size, x.length, why);
    assert.equal(JSON.stringify([t.db.prepare('SELECT playtime_min FROM entries WHERE id = ?').get(w.entry), t.db.prepare('SELECT id, minutes FROM sessions WHERE entry_id = ? ORDER BY id').all(w.entry)]), before, why);
    assert.equal((await t.get(`/games/${w.id}/achievements`)).status, 200, why);
  }
});
