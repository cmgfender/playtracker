// Vestigo's own export read back (a new server, the phone's library): the hours before tracking keep the
// years their achievements were unlocked in, and two titles of one account are no double count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/server.js';
import { Settings } from '../src/services/settings.js';
import { importRows, exportChunks } from '../src/services/importer.js';
import { applyItems, parseAccount } from '../src/services/sync.js';
import { reinferPending, reinferMany, mergeEvidence } from '../src/services/inference.js';
import { flushRollups } from '../src/services/rollup.js';
import { readPlaythrough, insertPlaythrough } from '../src/services/playthroughs.js';
import { findDuplicates } from '../src/services/duplicates.js';

const unlock = (id, unlocked_at) => ({ id, name: `Unlock ${id}`, unlocked: true, unlocked_at });
const row = (more = {}) => ({ title: 'Harbor Lights', platform: 'xbox', account: 'Xbox', vestigo_title_id: '501', playtime_minutes: 1800, last_played: '2017-03-10T12:00:00.000Z',
  tracked_from: '2026-10-22T12:00:00.000Z', played_before: '2017-03-10T12:00:00.000Z', ...more });

function library(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const settings = new Settings(db).all();
  return { db, load: (rows, ownExport = true) => importRows(db, rows, { settings, ownExport }),
    years: () => Object.fromEntries(db.prepare("SELECT substr(day, 1, 4) y, ROUND(SUM(minutes)) m FROM play_days GROUP BY y").all().map((r) => [r.y, r.m])),
    total: () => db.prepare('SELECT SUM(playtime_min) n FROM entries').get().n };
}
const unlocks = ['2012-03-07', '2012-03-09', '2012-03-14', '2012-03-20', '2012-04-02', '2016-11-19', '2016-11-20', '2016-11-26'].map((d, i) => unlock(String(i), `${d}T20:00:00.000Z`));

test('hours before tracking come back in the years the achievements were unlocked', (t) => {
  const h = library(t);
  h.load([row({ achievements: [...unlocks, unlock('late', '2026-12-01T20:00:00.000Z'), { id: 'locked', name: 'Locked', unlocked: false }] })]);
  const y = h.years();
  assert.ok(y['2012'] > 300, JSON.stringify(y));
  assert.ok(y['2016'] > 0);
  assert.equal(y['2026'], undefined, 'an unlock after tracking began dates no older play');
  assert.equal(h.total(), 1800);
  // the same file again changes nothing
  const again = h.load([row({ achievements: unlocks })]);
  assert.equal(again.unchanged, 1);
  assert.deepEqual(h.years(), y);
});

test('a library restored without those dates takes them from the same file', (t) => {
  const h = library(t);
  h.load([row()]);
  assert.equal(h.years()['2012'], undefined);
  h.load([row({ achievements: unlocks })]);
  assert.ok(h.years()['2012'] > 300);
  assert.equal(h.total(), 1800);
});

test('dates a person set are not moved by unlock times', (t) => {
  const h = library(t);
  h.load([row({ history: { start: '2015-01-01', end: '2015-02-01' }, achievements: unlocks })]);
  assert.deepEqual(Object.keys(h.years()), ['2015']);
});

test('two titles of one account are not one play counted twice, two files are', (t) => {
  const h = library(t);
  h.load([row(), row({ copy: 2, vestigo_title_id: '502', playtime_minutes: 700 })]);
  assert.equal(h.db.prepare('SELECT COUNT(DISTINCT game_id) n FROM entries').get().n, 1);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM entries').get().n, 2);
  assert.equal(findDuplicates(h.db).counts.double_counted, 0);
  const near = library(t);
  near.load([row(), row({ copy: 2, vestigo_title_id: '502', playtime_minutes: 1799 })]);
  assert.equal(findDuplicates(near.db).counts.double_counted, 1, 'the same hours twice is still asked about');
  const files = library(t);
  files.load([row()]);
  files.load([{ title: 'Harbor Lights', platform: 'xbox', account: 'Spreadsheet', playtime_minutes: 700 }], false);
  assert.equal(findDuplicates(files.db).counts.double_counted, files.db.prepare('SELECT COUNT(*) n FROM entries').get().n === 2 ? 1 : 0);
});

// A library synced here, exported and read into an empty one.
function moved(t, platform, items, { edit } = {}) {
  const from = openDb(':memory:'); const to = openDb(':memory:');
  t.after(() => { from.close(); to.close(); });
  const settings = new Settings(from);
  const now = Date.UTC(2026, 9, 22, 12);
  from.prepare("INSERT INTO accounts(platform, name, created_at) VALUES (?, 'Mine', ?)").run(platform, now);
  applyItems(from, parseAccount(from.prepare('SELECT * FROM accounts').get()), items, { settings: settings.all(), now, initial: true });
  reinferPending(from, { settings });
  edit?.(from);
  flushRollups(from);
  const file = JSON.parse([...exportChunks(from)].join(''));
  importRows(to, file.games, { settings: new Settings(to).all(), ownExport: true, now: now + 60_000 });
  flushRollups(to);
  const days = (db) => db.prepare('SELECT day, ROUND(SUM(minutes)) m FROM play_days GROUP BY day ORDER BY day').all().map((r) => `${r.day}:${r.m}`);
  const hist = (db) => JSON.parse(db.prepare('SELECT hist FROM entries ORDER BY id').get().hist);
  const last = openDb(':memory:');
  t.after(() => last.close());
  const twice = JSON.parse([...exportChunks(to)].join(''));
  importRows(last, twice.games, { settings: new Settings(last).all(), ownExport: true, now: now + 120_000 });
  flushRollups(last);
  for (const field of ['activity', 'play_count', 'recent_minutes', 'recent_days']) {
    assert.deepEqual(twice.games[0][field], file.games[0][field], field + ' survives exporting an imported game');
  }
  assert.deepEqual(days(last), days(to), 'daily totals still match after the second move');
  return { file, from: { days: days(from), hist: hist(from) }, to: { days: days(to), hist: hist(to) } };
}
const at = (day, hour = 20) => Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00.000Z`);

test('days a platform saw a game played, with no achievement to say so, move with the library', (t) => {
  const days = ['2020-03-20', '2020-03-21', '2020-03-22', '2020-04-04', '2020-04-05', '2021-01-01', '2024-07-13'];
  const m = moved(t, 'nintendo', [{ extId: 'isle', title: 'Quiet Isle', playtimeMin: 6000, firstPlayedAt: at('2020-03-20'), lastPlayedAt: at('2024-07-13') }], { edit: (db) => {
    // (as a sync's second pass stores them)
    const id = db.prepare('SELECT id FROM entries').get().id;
    mergeEvidence(db, id, { anchors: days.map((d) => at(d)) });
    reinferMany(db, [id]);
  } });
  assert.equal(m.from.hist.anchors.length, 7);
  assert.deepEqual(m.file.games[0].activity, days.map((d) => `${d}T20:00:00.000Z`));
  assert.deepEqual(m.to.hist.anchors, m.from.hist.anchors);
  assert.deepEqual(m.to.days, m.from.days, 'the same minutes on the same days');
});

test('launches and the play of the last weeks before tracking move with the library', (t) => {
  const m = moved(t, 'psn', [{ extId: 'np1', title: 'Night Drive', playtimeMin: 300, firstPlayedAt: at('2025-02-01'), lastPlayedAt: at('2025-02-09'), playCount: 3 }]);
  assert.equal(m.from.hist.play_count, 3);
  assert.equal(m.file.games[0].play_count, 3);
  assert.equal(m.to.hist.play_count, 3);
  assert.deepEqual(m.to.days, m.from.days);
  const s = moved(t, 'steam', [{ extId: '77', title: 'Lantern', playtimeMin: 900, recentMin: 240, lastPlayedAt: at('2026-10-20') }]);
  assert.equal(s.from.hist.recent_min, 240);
  assert.deepEqual([s.file.games[0].recent_minutes, s.to.hist.recent_min], [240, 240]);
  assert.deepEqual(s.to.days, s.from.days);
});

test('dates you said are right are not asked about again after a move', (t) => {
  const m = moved(t, 'steam', [{ extId: '78', title: 'Old Mill', playtimeMin: 900, lastPlayedAt: at('2019-05-01') }], { edit: (db) => {
    const e = db.prepare('SELECT id, hist FROM entries').get();
    const h = JSON.parse(e.hist);
    h.manual = { start: at('2019-01-01'), end: at('2019-05-01'), ack: true };
    db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(h), e.id);
    reinferMany(db, [e.id]);
  } });
  assert.equal(m.file.games[0].history.acknowledged, true);
  assert.equal(m.to.hist.manual.ack, true);
  assert.deepEqual(m.to.days, m.from.days);
});

test('a copy from a TrueAchievements collection is that copy again after a move', (t) => {
  const from = openDb(':memory:'); const to = openDb(':memory:');
  t.after(() => { from.close(); to.close(); });
  importRows(from, [{ title: 'Stone Keep', platform: 'xbox', account: 'TrueAchievements 360', playtime_minutes: 0, last_played: '2009-11-30', achievements: [unlock('1', '2009-11-24T20:00:00.000Z')] },
    { title: 'Stone Keep West', platform: 'xbox', account: 'TrueAchievements', playtime_minutes: 0 }, { title: 'Typed In', platform: 'xbox', account: 'My sheet', playtime_minutes: 30 }], { settings: new Settings(from).all() });
  const ids = (db) => db.prepare('SELECT ext_id FROM entries ORDER BY title').all().map((r) => r.ext_id);
  assert.deepEqual(ids(from), ['import:trueachievements 360:stone keep', 'import:trueachievements:stone keep west', 'import:my sheet:typed in']);
  const file = JSON.parse([...exportChunks(from)].join(''));
  assert.deepEqual(file.games.map((g) => g.account), ['TrueAchievements 360', 'TrueAchievements', null]);
  importRows(to, file.games, { settings: new Settings(to).all(), ownExport: true });
  assert.deepEqual(ids(to).slice(0, 2), ids(from).slice(0, 2));
});

test('the game IGDB knows it as moves with the library, and one you picked stays picked', (t) => {
  const from = openDb(':memory:'); const to = openDb(':memory:');
  t.after(() => { from.close(); to.close(); });
  importRows(from, [{ title: 'Harbor Lights', platform: 'xbox', playtime_minutes: 60 }, { title: 'Night Drive', platform: 'psn', playtime_minutes: 60 }, { title: 'Lantern', platform: 'steam', playtime_minutes: 60 }], { settings: new Settings(from).all() });
  const game = (db, title) => db.prepare('SELECT id FROM games WHERE title = ?').get(title).id;
  const match = from.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, name, fetched_at) VALUES (?, ?, ?, ?, 'x', 5)");
  match.run(game(from, 'Harbor Lights'), 4101, 'manual', 1);
  match.run(game(from, 'Night Drive'), 4102, 'title', 0);
  const file = JSON.parse([...exportChunks(from)].join(''));
  assert.deepEqual(file.games.map((g) => [g.title, g.igdb_id, g.igdb_chosen]), [['Harbor Lights', 4101, true], ['Lantern', undefined, undefined], ['Night Drive', 4102, undefined]]);
  // a match this library already has is its own
  to.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Night Drive', 'night drive', 1, 1)").run();
  to.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, fetched_at) VALUES (?, 9, 'manual', 1, 5)").run(game(to, 'Night Drive'));
  importRows(to, file.games, { settings: new Settings(to).all(), ownExport: true });
  const meta = (title) => { const m = to.prepare('SELECT igdb_id, matched_by, locked, fetched_at FROM game_meta WHERE game_id = ?').get(game(to, title)); return m && [m.igdb_id, m.matched_by, m.locked, m.fetched_at]; };
  assert.deepEqual(meta('Harbor Lights'), [4101, 'manual', 1, 0], 'looked up again, never matched again');
  assert.deepEqual(meta('Night Drive'), [9, 'manual', 1, 5]);
  assert.equal(meta('Lantern'), undefined);
  // only our own export says it
  const other = openDb(':memory:'); t.after(() => other.close());
  importRows(other, [{ title: 'Harbor Lights', platform: 'xbox', playtime_minutes: 60, igdb_id: 4101 }], { settings: new Settings(other).all() });
  assert.equal(other.prepare('SELECT COUNT(*) n FROM game_meta').get().n, 0);
});

test('an empty library takes the settings its numbers rest on from the export, another keeps its own', async (t) => {
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const server = async () => {
    const inst = createApp({ dbFile: ':memory:', log: quiet, scheduler: false, password: '' });
    t.after(() => { inst.server.closeAllConnections?.(); inst.close(); });
    await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${inst.server.address().port}/api/v1`;
    return { db: inst.app.db, call: async (p, method = 'GET', body) => (await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json() };
  };
  const old = await server();
  await old.call('/import', 'POST', [{ title: 'Stone Keep', platform: 'xbox', account: 'TrueAchievements 360', playtime_minutes: 0, last_played: '2009-11-30',
    achievements: ['2009-11-24', '2009-11-25', '2009-11-26', '2009-11-29', '2009-11-30'].map((d, i) => unlock(String(i), `${d}T20:00:00.000Z`)) }]);
  await old.call('/settings', 'PUT', { assumed_hours: true, history_max_day_minutes: 600, theme: 'dark' });
  const hours = (s) => s.db.prepare("SELECT COALESCE(SUM(playtime_min), 0) m FROM entries WHERE ext_id LIKE 'assumed:%'").get().m;
  assert.ok(hours(old) > 0, 'the game with achievements and no time has assumed hours');
  const file = await old.call('/export');
  assert.deepEqual(file.settings, { assumed_hours: true, history_max_day_minutes: 600 }, 'only what counts, only where it is not the default');

  const fresh = await server();
  const preview = await fresh.call('/import?dry_run=true', 'POST', file);
  assert.deepEqual(preview.settings, ['assumed_hours', 'history_max_day_minutes']);
  assert.equal((await fresh.call('/settings')).assumed_hours, false, 'a preview changes nothing');
  const done = await fresh.call('/import', 'POST', file);
  assert.deepEqual(done.settings, ['assumed_hours', 'history_max_day_minutes']);
  const s = await fresh.call('/settings');
  assert.deepEqual([s.assumed_hours, s.history_max_day_minutes, s.theme], [true, 600, 'auto']);
  assert.equal(hours(fresh), hours(old), 'the same assumed hours, at once');

  const mine = await server();
  await mine.call('/import', 'POST', [{ title: 'Typed In', platform: 'xbox', playtime_minutes: 30 }]);
  const kept = await mine.call('/import', 'POST', file);
  assert.equal(kept.settings, undefined);
  assert.equal((await mine.call('/settings')).assumed_hours, false);
  // a setting chosen here before the first game stays too
  const chosen = await server();
  await chosen.call('/settings', 'PUT', { history_max_day_minutes: 300 });
  await chosen.call('/import', 'POST', { ...file, settings: { ...file.settings, week_starts_on: 99, theme: 'black' } });
  const c = await chosen.call('/settings');
  assert.deepEqual([c.history_max_day_minutes, c.assumed_hours, c.week_starts_on, c.theme], [300, false, 1, 'auto'], 'a value that cannot be is no setting, and none of it is taken then');
});

// A game synced from an account, with a playthrough of it on the console it first came out for.
function withPlaythrough(t) {
  const now = Date.UTC(2026, 9, 22, 12);
  const items = [{ extId: '900', title: 'Bear Quest', playtimeMin: 300, lastPlayedAt: Date.UTC(2020, 1, 1) }];
  const signedIn = () => {
    const db = openDb(':memory:'); t.after(() => db.close());
    db.prepare("INSERT INTO accounts(platform, name, state, created_at) VALUES ('xbox', 'Xbox', ?, ?)").run(JSON.stringify({ xuid: '77' }), now);
    applyItems(db, parseAccount(db.prepare('SELECT * FROM accounts').get()), items, { settings: new Settings(db).all(), now, initial: true });
    return db;
  };
  const from = signedIn();
  const game = from.prepare('SELECT id FROM games').get().id;
  insertPlaythrough(from, game, readPlaythrough(from, null, { platform: 'n64', first_played_at: '1998-07', last_played_at: '1998-10', coarse: true, minutes: 1200 }, { now }), { now, settings: new Settings(from).all() });
  const file = JSON.parse([...exportChunks(from)].join(''));
  const shape = (db) => db.prepare('SELECT game_id, platform, playtime_min, account_id IS NOT NULL synced FROM entries ORDER BY platform').all().map((e) => Object.values(e).join('|'));
  return { file, signedIn, shape, now };
}

test('signed in before the import: a playthrough stays in the game its synced copy is in, whichever the file lists first', (t) => {
  const m = withPlaythrough(t);
  for (const rows of [m.file.games, [...m.file.games].reverse()]) {
    const to = m.signedIn();
    const res = importRows(to, rows, { settings: new Settings(to).all(), ownExport: true, now: m.now + 60_000 });
    assert.deepEqual(m.shape(to), ['1|n64|1200|0', '1|xbox|300|1'], 'one game, the hours of both, the account copy counted once');
    assert.equal(res.merged_synced, 1);
    assert.equal(importRows(to, rows, { settings: new Settings(to).all(), ownExport: true, now: m.now + 120_000 }).unchanged, 2, 'the same file again changes nothing');
  }
  // imported first, it was one game already
  const empty = openDb(':memory:'); t.after(() => empty.close());
  importRows(empty, m.file.games, { settings: new Settings(empty).all(), ownExport: true, now: m.now + 60_000 });
  assert.equal(empty.prepare('SELECT COUNT(*) n FROM games').get().n, 1);
});

test('signed in before the import: a file that is not our export never moves a playthrough onto another console\'s game', (t) => {
  const m = withPlaythrough(t);
  const to = m.signedIn();
  importRows(to, m.file.games.map(({ vestigo_title_id, vestigo_account, ...row }) => row), { settings: new Settings(to).all(), now: m.now + 60_000 });
  assert.equal(to.prepare("SELECT COUNT(DISTINCT game_id) n FROM entries WHERE platform IN ('n64', 'xbox') AND (account_id IS NOT NULL OR platform = 'n64')").get().n, 2);
});

test('signed in before the import: two sessions of the file that touch or overlap both come back, as into an empty library', (t) => {
  const now = Date.UTC(2026, 9, 22, 12);
  const s = (from, to, minutes) => ({ started_at: from, ended_at: to, minutes, source: 'sync' });
  const sessions = [s('2026-09-11T14:29:25.000Z', '2026-09-11T14:59:25.000Z', 30), s('2026-09-11T14:59:23.000Z', '2026-09-11T15:11:23.000Z', 12), s('2026-09-12T10:00:00.000Z', '2026-09-12T11:00:00.000Z', 60), s('2026-09-12T10:10:00.000Z', '2026-09-12T10:30:00.000Z', 20)];
  const file = [{ title: 'Lantern', platform: 'steam', account: 'Steam', vestigo_title_id: '77', playtime_minutes: 500, last_played: '2026-09-12T11:00:00.000Z', tracked_from: '2026-09-01T12:00:00.000Z', sessions }];
  const plays = (db) => db.prepare("SELECT minutes FROM sessions WHERE kind = 'play' ORDER BY COALESCE(started_at, window_start)").all().map((r) => r.minutes);
  const empty = openDb(':memory:'); const to = openDb(':memory:');
  t.after(() => { empty.close(); to.close(); });
  importRows(empty, file, { settings: new Settings(empty).all(), ownExport: true, now });
  to.prepare("INSERT INTO accounts(platform, name, created_at) VALUES ('steam', 'Steam', ?)").run(now);
  applyItems(to, parseAccount(to.prepare('SELECT * FROM accounts').get()), [{ extId: '77', title: 'Lantern', playtimeMin: 500, lastPlayedAt: Date.parse('2026-09-12T11:00:00.000Z') }], { settings: new Settings(to).all(), now, initial: true });
  importRows(to, file, { settings: new Settings(to).all(), ownExport: true, now: now + 60_000 });
  assert.deepEqual(plays(empty), [30, 12, 60, 20]);
  assert.deepEqual(plays(to), plays(empty));
  assert.equal(to.prepare('SELECT playtime_min FROM entries').get().playtime_min, 500, 'and the total stays what the account says');
  // the same file again adds none of them twice, and another file's session over play already here is still left out
  importRows(to, file, { settings: new Settings(to).all(), ownExport: true, now: now + 120_000 });
  importRows(to, [{ ...file[0], vestigo_title_id: undefined, tracked_from: undefined, sessions: [s('2026-09-12T10:40:00.000Z', '2026-09-12T10:50:00.000Z', 10)] }], { settings: new Settings(to).all(), now: now + 180_000 });
  assert.deepEqual(plays(to), plays(empty));
});

for (const count of [499, 500, 1000]) test('restore with ' + count + ' later achievements', t => {
  const h = library(t);
  const later = Array.from({ length: count }, (_, i) => unlock('later' + i, new Date(Date.UTC(2026, 10, 1) + i * 60000).toISOString()));
  const data = row({ achievements: [...unlocks, ...later] });
  h.load([data]);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM achievements').get().n, count + unlocks.length);
  assert.equal(h.total(), 1800);
  assert.ok(h.years()['2012'] > 300, JSON.stringify(h.years()));
  assert.ok(h.years()['2016'] > 0);
  assert.equal(h.years()['2026'], undefined);
  const years = h.years();
  assert.equal(h.load([data]).unchanged, 1);
  assert.deepEqual(h.years(), years);
});

for (const count of [499, 500, 1000]) test('restore with ' + count + ' later activity dates', t => {
  const h = library(t);
  const activity = Array.from({ length: count }, (_, i) => new Date(Date.UTC(2021, 10, 1) + i * 60000).toISOString());
  activity.push('2013-08-16T19:00:00.000Z');
  const data = row({ tracked_from: '2020-01-01T00:00:00.000Z', achievements: unlocks, activity });
  h.load([data]);
  const years = h.years();
  const { anchors } = JSON.parse(h.db.prepare('SELECT hist FROM entries').get().hist);
  assert.ok(anchors.includes(Date.parse('2013-08-16T19:00:00.000Z')));
  assert.equal(anchors.length, unlocks.length + 1);
  assert.ok(years['2012'] > 300, JSON.stringify(years));
  assert.ok(years['2016'] > 0, JSON.stringify(years));
  assert.equal(h.total(), 1800);
  assert.equal(h.load([data]).unchanged, 1);
  assert.deepEqual(h.years(), years);
});
