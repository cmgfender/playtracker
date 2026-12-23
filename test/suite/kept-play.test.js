// What is worked out from play, or from unlocks, is kept until those change (services/stats.js playMemo,
// unlockMemo; db.js trackPlay), and big reads are summed in SQL. Two ways to be wrong: an answer that outlives the
// play it came from, and a sum that counts differently. So a library that has been changed in every
// way must answer exactly like the same file opened afresh, and the streak's rule is checked
// against the rule written out plainly.
process.env.TZ = 'America/New_York';

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../../src/server.js';
import { openDb } from '../../src/db.js';
import { playMemo, daysMemo, playRows, unlockMemo, sittingMemo, countedSittingMemo, dailyTotals, streakDays, computeStats, lifetime, longDays, countedKinds } from '../../src/services/stats.js';
import { playMonths, playMonthsTo, gameMonthsTo, gameYears, gameDays, copyDays } from '../../src/services/play-months.js';
import { unlockList } from '../../src/services/ach-totals.js';
import { mergeGames, splitEntry } from '../../src/services/library.js';
import { milestones } from '../../src/services/milestones.js';
import { facts } from '../../src/services/facts.js';
import { findings } from '../../src/services/findings.js';
import { launchProof } from '../../src/services/franchises/launch.js';
import { suggest } from '../../src/services/suggest.js';
import { punchcard, weekdayMinutes } from '../../src/services/insights.js';
import { membership, unitGame } from '../../src/services/legends/members.js';
import { yearRace, timeMachine } from '../../src/services/showcase.js';
import { rebuildRollups, flushRollups } from '../../src/services/rollup.js';
import { historyContext } from '../../src/services/histcontext.js';
import { clock, local } from './helpers/sessions-stats-harness.js';

const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kept-play-'));
before(() => clock.install(local(2026, 12, 22, 14, 0))); // one instant: two libraries asked a moment apart agree
after(() => { clock.uninstall(); fs.rmSync(dir, { recursive: true, force: true }); });

/** The same numbers every run. */
function seeded(seed) {
  let s = seed >>> 0;
  const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  return { next, int: (n) => Math.floor(next() * n), pick: (l) => l[Math.floor(next() * l.length)] };
}
async function serve(dbFile) {
  const { server, app, close } = createApp({ dbFile, password: '', log: quiet, scheduler: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    assert.ok(res.ok, `${method} ${p}: ${res.status} ${JSON.stringify(json)}`);
    return json;
  };
  return { db: app.db, close, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b), patch: (p, b) => call('PATCH', p, b), del: (p) => call('DELETE', p) };
}

/** 24 games on four platforms, 700 sittings of every kind, ending a day before now. */
async function fill(h, seed) {
  const r = seeded(seed); const now = Date.now();
  await h.post('/import', { games: Array.from({ length: 24 }, (_, i) => ({ title: `Kept ${i}`, platform: r.pick(['steam', 'xbox', 'psn', 'nintendo']), playtime_minutes: 200 + i * 40, last_played: new Date(now - r.int(700) * DAY).toISOString() })) });
  const entries = h.db.prepare('SELECT id FROM entries').all();
  const add = h.db.prepare(`INSERT INTO sessions(entry_id, minutes, window_start, window_end, started_at, ended_at, basis, kind, source, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'play', 'sync', ?)`);
  h.db.exec('BEGIN');
  for (let i = 0; i < 700; i++) {
    const m = 10 + r.int(300); const end = now - DAY - r.int(800 * 24 * 60) * MIN; const how = r.next();
    if (how < 0.4) add.run(r.pick(entries).id, m, end - m * MIN, end, end - m * MIN, end, null, end); // timed
    else if (how < 0.5) add.run(r.pick(entries).id, m, end - 5 * DAY, end, null, null, 'gap', end);
    else if (how < 0.75) { // about midnight, in a window that may only just hold it
      const night = new Date(end); night.setHours(0, 0, 0, 0);
      add.run(r.pick(entries).id, m, night - Math.round(m * MIN * r.next()), night.getTime() + Math.round(m * MIN * (0.5 + r.next())), null, null, null, end);
    } else add.run(r.pick(entries).id, m, end - Math.round((1 + r.next() * 4) * m * MIN), end, null, null, null, end);
  }
  h.db.exec('COMMIT');
  const unlock = h.db.prepare("INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, rarity, points, grade, first_seen_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1)");
  for (let i = 0; i < 900; i++) unlock.run(r.pick(entries).id, `a${i}`, `Unlock ${i}`, r.next() < 0.7 ? 1 : 0, r.next() < 0.9 ? now - DAY - r.int(800 * 24 * 60) * MIN : null, r.next() < 0.8 ? r.int(1000) / 10 : null, 5 * r.int(20), r.pick(['bronze', 'gold', 'platinum', null]));
  h.db.exec('UPDATE achievements SET unlocked_at = NULL WHERE unlocked = 0');
  rebuildRollups(h.db);
}

// ---------------------------------------------------------------- the streak's rule, written out
function plainStreakDays(db, { gameId, platform } = {}) {
  const out = new Map();
  const add = (day, m) => out.set(day, (out.get(day) || 0) + m);
  const nextDay = (t) => { const d = new Date(t); d.setHours(24, 0, 0, 0); return d.getTime(); };
  const sittings = new Map();
  for (const p of db.prepare(`SELECT p.session_id, p.day, p.minutes, s.kind, s.basis, s.minutes total, s.started_at, s.ended_at, s.window_start a, s.window_end b
    FROM play_days p LEFT JOIN sessions s ON s.id = p.session_id
    WHERE p.excluded = 0 AND p.estimated = 0 AND (? IS NULL OR p.game_id = ?) AND (? IS NULL OR p.platform = ?) ORDER BY p.day`).all(gameId ?? null, gameId ?? null, platform ?? null, platform ?? null)) {
    if (!sittings.has(p.session_id)) sittings.set(p.session_id, []);
    sittings.get(p.session_id).push(p);
  }
  for (const days of sittings.values()) {
    const s = days[0]; const timed = s.started_at != null && s.ended_at != null;
    let spread = s.kind !== 'play' || s.basis === 'gap' || timed;
    if (!spread && s.a && s.b) {
      const long = s.total * MIN; const midnight = nextDay(s.a);
      spread = s.b - s.a >= long && s.b - s.a <= 2 * (long - MIN) && midnight < s.b && s.b <= nextDay(midnight) && long - Math.max(midnight - s.a, s.b - midnight) >= MIN;
    }
    if (spread) for (const d of days) add(d.day, d.minutes);
    else add(days.reduce((t, d) => (d.minutes > t.minutes ? d : t)).day, s.total);
  }
  return out;
}
/** The usual session length suggestions give each game, and what series pages take as proof of launch day. */
const lengths = (db) => { const seen = {}; for (const minutes of [30, 90, 240]) for (const x of suggest(db, { minutes, count: 10, seed: 3 }).picks) seen[x.game_id] = x.typical_session_minutes; return seen; };
const proof = (db) => [...launchProof(db, db.prepare('SELECT id FROM games ORDER BY id').all().map((g) => g.id))].map(([id, x]) => [id, x.igdb, x.store, x.unlock, x.tracked]);
const rounded = (m) => [...m].map(([d, v]) => [d, Math.round(v * 1000) / 1000]).filter(([, v]) => v > 0).sort();
/** The same days with the same minutes (sums in another order differ in the last digits), and the same of them count. */
function sameDays(got, want, msg = '') {
  const days = new Set([...got.keys(), ...want.keys()]);
  for (const d of days) assert.ok(Math.abs((got.get(d) || 0) - (want.get(d) || 0)) < 1e-6, `${msg} ${d}: ${got.get(d)}, expected ${want.get(d)}`);
}

const PAGES = ['/summary', '/stats/facts?limit=50', '/stats/milestones?limit=200', '/stats/records', '/stats/findings', '/stats/timeline?range=all', '/stats/punchcard',
  '/stats/years', '/legends', '/franchises', '/stats/trophy-case', '/showcase', '/suggest?mode=auto&count=3&seed=4', '/games/1', '/stats/lifetime', '/stats/style', '/stats/style?range=all', '/stats/style?range=all&platform=steam', '/history/review', '/history/summary', '/librarian', '/duplicates'];
const steady = (v) => JSON.stringify(v, (k, x) => (/^(generated_at|scanned_at|now|as_of|server_time)$/.test(k) ? undefined : x));

describe('streak days', () => {
  for (const seed of [11, 12, 13]) test(`agree with the plain rule (library ${seed})`, async () => {
    const h = await serve(path.join(dir, `streak-${seed}.db`));
    try {
      await fill(h, seed);
      sameDays(streakDays(h.db), plainStreakDays(h.db));
      for (const platform of ['steam', 'xbox', 'psn']) sameDays(streakDays(h.db, { platform }), plainStreakDays(h.db, { platform }), platform);
      for (const gameId of [1, 2, 3, 9]) sameDays(streakDays(h.db, { gameId }), plainStreakDays(h.db, { gameId }), `game ${gameId}`);
    } finally { await h.close(); }
  });
});

test('one minute across midnight is a day played', async () => {
  const h = await serve(path.join(dir, 'minute.db'));
  try {
    await h.post('/import', { games: [{ title: 'Minute', platform: 'steam', playtime_minutes: 60 }] });
    const add = h.db.prepare("INSERT INTO sessions(entry_id, minutes, window_start, window_end, kind, source, created_at) VALUES (1, 1, ?, ?, 'play', 'sync', ?)");
    for (let i = 1; i <= 60; i++) { const night = local(2026, 12, 22 - i); add.run(night - (i % 7 + 1) * 7_100, night + 55_000 + i * 977, night); }
    flushRollups(h.db);
    const days = streakDays(h.db);
    assert.equal(days.size, 60);
    for (const [d, m] of days) assert.equal(m, 1, d);
  } finally { await h.close(); }
});

describe('answers kept while play stays the same', () => {
  let h; const file = path.join(dir, 'kept.db');
  before(async () => { h = await serve(file); await fill(h, 5); });
  after(() => h.close());
  const kept = () => { let ran = 0; playMemo(h.db, 'probe', () => { ran++; return 1; }); return !ran; };
  const play = () => { kept(); assert.ok(kept(), 'kept at rest'); };

  test('a status, a note and a cover leave them; every kind of play change drops them', () => {
    const { db } = h;
    play();
    db.exec("UPDATE games SET status = 'playing' WHERE id = 2; UPDATE sessions SET note = 'late' WHERE id = 3; UPDATE games SET cover_url = NULL WHERE id = 1");
    assert.ok(kept(), 'nothing about play changed');
    const one = db.prepare("SELECT s.id FROM sessions s JOIN play_days p ON p.session_id = s.id WHERE s.kind = 'play' LIMIT 1").get().id;
    for (const [what, sql] of Object.entries({
      'minutes on a day': `UPDATE play_days SET minutes = minutes + 1 WHERE session_id = ${one}`,
      'a day taken away': `DELETE FROM play_days WHERE session_id = ${one}`,
      'every day taken away': 'DELETE FROM play_days',
      "a sitting's window": `UPDATE sessions SET window_start = window_start - 60000 WHERE id = ${one}`,
      'where a sitting came from': `UPDATE sessions SET source = 'import' WHERE id = ${one}`,
      'what a sitting rests on': `UPDATE sessions SET basis = 'gap' WHERE id = ${one}`,
    })) {
      play();
      db.exec('BEGIN'); db.exec(sql);
      assert.ok(!kept(), what);
      db.exec('ROLLBACK');
      // (what was worked out inside the change must not stand once the change is taken back)
      assert.ok(!kept(), `${what}, taken back`);
    }
    rebuildRollups(db);
    assert.ok(!kept(), 'days worked out again');
  });

  test('a rebuild, and thousands of days at once, are written without a token for each - and seen all the same', () => {
    const { db } = h;
    const triggers = () => db.prepare("SELECT name, sql FROM sqlite_temp_master WHERE type = 'trigger' ORDER BY name").all().map((t) => `${t.name} ${t.sql}`);
    const state = () => ({ ...db.prepare('SELECT * FROM temp.play_state').get() });
    const DAYS = ['play', 'past', 'days', 'pastdays', 'counted', 'pastcounted'];
    const changed = (a, b) => Object.keys(a).filter((k) => a[k] !== b[k]);
    const was = triggers(); const rows = () => db.prepare('SELECT session_id, entry_id, day, minutes, ends FROM play_days ORDER BY session_id, day').all();
    const before = rows(); let at = state();
    rebuildRollups(db);
    assert.deepEqual(rows(), before);
    assert.deepEqual(DAYS.filter((k) => !changed(at, state()).includes(k)), [], 'every token of the days is new');
    assert.deepEqual(triggers(), was, 'the triggers are back');
    // a first sync's worth of sittings, all of the past
    db.exec('SAVEPOINT many');
    const add = db.prepare("INSERT INTO sessions(entry_id, minutes, window_start, window_end, kind, source, created_at) VALUES (1, 30, ?, ?, 'play', 'sync', 1)");
    const noon = new Date(2024, 2, 1, 12).getTime();
    for (let i = 0; i < 1500; i++) add.run(noon + i * HOUR, noon + (i + 1) * HOUR);
    const sum = () => db.prepare('SELECT SUM(minutes) m FROM play_days WHERE entry_id = 1').get().m; const had = sum();
    at = state(); assert.equal(flushRollups(db), 1500);
    assert.ok(Math.abs(sum() - had - 1500 * 30) < 1e-6);
    assert.deepEqual(DAYS.filter((k) => !changed(at, state()).includes(k)), []);
    assert.deepEqual(triggers(), was);
    db.exec('ROLLBACK TO many; RELEASE many');
    assert.deepEqual(triggers(), was, 'and after the whole is taken back');
    assert.deepEqual(rows(), before);
    // one day changed after all that still moves its token
    play(); at = state();
    db.exec('SAVEPOINT one'); db.exec("UPDATE play_days SET minutes = minutes + 1 WHERE rowid = (SELECT rowid FROM play_days WHERE day < '2026-09-01' LIMIT 1)");
    assert.ok(changed(at, state()).includes('past') && !kept());
    db.exec('ROLLBACK TO one; RELEASE one');
  });

  test('unlocks, copies and play each drop only what reads them', () => {
    const { db } = h;
    const probe = (memo) => () => { let ran = 0; memo(db, 'probe', () => { ran++; return 1; }); return !ran; };
    const parts = { play: probe(playMemo), unlocks: probe(unlockMemo), sittings: probe(sittingMemo), days: probe(daysMemo), countedSittings: probe(countedSittingMemo) };
    const dropped = (sql) => {
      for (const p of Object.values(parts)) p();
      db.exec('SAVEPOINT s'); db.exec(sql);
      const out = Object.keys(parts).filter((k) => !parts[k]());
      db.exec('ROLLBACK TO s; RELEASE s');
      return out;
    };
    assert.deepEqual(dropped("UPDATE games SET status = 'beaten' WHERE id = 3"), []);
    assert.deepEqual(dropped("UPDATE achievements SET name = 'Renamed', icon_url = 'x' WHERE id = 4"), []);
    assert.deepEqual(dropped('UPDATE achievements SET unlocked = unlocked, rarity = rarity, unlocked_at = unlocked_at'), [], 'a list written as it was');
    for (const set of ['unlocked = 1 - unlocked', 'unlocked_at = 5', 'rarity = 101', 'points = points + 1', "grade = 'silver'"]) assert.deepEqual(dropped(`UPDATE achievements SET ${set} WHERE id = 4`), ['unlocks'], set);
    assert.deepEqual(dropped('DELETE FROM achievements WHERE id = 4'), ['unlocks']);
    assert.deepEqual(dropped("INSERT INTO achievements(entry_id, ach_id, unlocked, first_seen_at, updated_at) VALUES (1, 'new', 1, 1, 1)"), ['unlocks']);
    assert.deepEqual(dropped('UPDATE play_days SET minutes = minutes + 1 WHERE rowid = (SELECT MIN(rowid) FROM play_days)'), ['play', 'sittings', 'days', 'countedSittings']);
    const idle = db.prepare('SELECT id FROM entries WHERE id IN (SELECT entry_id FROM play_days) LIMIT 1').get().id;
    assert.deepEqual(dropped(`UPDATE entries SET excluded = 1 WHERE id = ${idle}`), ['play', 'unlocks', 'sittings', 'countedSittings'], "(a copy's days of play carry the flag too)");
    assert.deepEqual(dropped(`UPDATE entries SET game_id = 9 WHERE id = ${idle}`), ['play', 'unlocks', 'sittings'], 'what is of no one game stands when a copy moves');
    assert.deepEqual(dropped(`UPDATE entries SET playtime_min = playtime_min + 1, excluded = excluded WHERE id = ${idle}`), []);
  });

  test('a query that reads more than play is never kept', () => {
    const { db } = h;
    const joined = () => playRows(db, 'SELECT COUNT(*) n FROM play_days p JOIN games g ON g.id = p.game_id WHERE g.hidden = 0')[0].n;
    const was = joined();
    db.exec('SAVEPOINT s'); db.exec('UPDATE games SET hidden = 1');
    assert.ok(was > 0); assert.equal(joined(), 0);
    db.exec('ROLLBACK TO s; RELEASE s');
    assert.equal(joined(), was);
    const alone = () => playRows(db, 'SELECT SUM(minutes) m FROM play_days WHERE day > ?', '2000-01-01');
    assert.equal(alone(), alone(), 'one of play alone is');
    const byGame = () => playRows(db, 'SELECT game_id, entry_id, SUM(minutes) m FROM play_days GROUP BY game_id, entry_id');
    assert.equal(byGame(), byGame(), "its own game and copy columns are play's too");
  });

  test("another connection's play is seen", () => {
    play();
    const other = openDb(file);
    try { other.exec('UPDATE play_days SET minutes = minutes + 5 WHERE rowid = (SELECT MIN(rowid) FROM play_days)'); } finally { other.close(); }
    assert.ok(!kept());
    rebuildRollups(h.db);
  });

  test('a preview (dry run) leaves the numbers as they were', async () => {
    const was = rounded(dailyTotals(h.db)); const months = steady([...playMonths(h.db)]);
    h.db.exec('SAVEPOINT look'); h.db.exec('UPDATE play_days SET minutes = minutes * 3');
    assert.notDeepEqual(rounded(dailyTotals(h.db)), was);
    assert.notEqual(steady([...playMonths(h.db)]), months);
    h.db.exec('ROLLBACK TO look; RELEASE look');
    assert.deepEqual(rounded(dailyTotals(h.db)), was);
    assert.equal(steady([...playMonths(h.db)]), months);
  });

  test('after each change every page answers like the library opened afresh', async () => {
    const r = seeded(77); const { db } = h;
    const copies = db.prepare('SELECT id, game_id FROM entries').all();
    const changes = {
      'a sitting logged': () => h.post('/sessions', { game_id: 3, minutes: 95, started_at: new Date(Date.now() - 2 * DAY).toISOString() }),
      'a status set': () => h.patch('/games/4', { status: 'beaten' }),
      'a copy left out': () => h.patch(`/entries/${copies[5].id}`, { excluded: true }),
      'a sitting deleted': () => h.del(`/sessions/${db.prepare("SELECT MAX(id) id FROM sessions WHERE kind = 'play'").get().id}`),
      'a copy moved to another game': () => { db.prepare('UPDATE entries SET game_id = ? WHERE id = ?').run(copies[1].game_id, copies[8].id); flushRollups(db); },
      'a platform renamed': () => { db.prepare("UPDATE entries SET platform = 'gog' WHERE id = ?").run(copies[10].id); flushRollups(db); },
      'an achievement unlocked': () => db.prepare('UPDATE achievements SET unlocked = 1, unlocked_at = ?, rarity = 0.5 WHERE id = (SELECT MIN(id) FROM achievements WHERE unlocked = 0)').run(Date.now() - HOUR),
      'an unlock dated tomorrow': () => db.prepare('UPDATE achievements SET unlocked = 1, unlocked_at = ?, rarity = 2 WHERE id = (SELECT MAX(id) FROM achievements WHERE unlocked = 0)').run(Date.now() + DAY),
      'a copy with achievements left out': () => { db.prepare('UPDATE entries SET excluded = 1 WHERE id = (SELECT entry_id FROM achievements WHERE unlocked = 1 LIMIT 1)').run(); flushRollups(db); },
      'a game removed': () => h.del('/games/7'),
      'play dated tomorrow': () => { const t = Date.now() + DAY; db.prepare("INSERT INTO sessions(entry_id, minutes, started_at, ended_at, kind, source, created_at) VALUES (?, 60, ?, ?, 'play', 'manual', ?)").run(copies[r.int(9)].id, t, t + HOUR, t); flushRollups(db); },
    };
    for (const p of PAGES) await h.get(p); // everything kept
    for (const [what, change] of Object.entries(changes)) {
      await change();
      const warm = []; for (const p of PAGES) warm.push(await h.get(p));
      const copy = path.join(dir, `fresh-${what.replace(/\W/g, '')}.db`);
      db.exec(`VACUUM INTO '${copy}'`);
      const fresh = await serve(copy);
      try { for (const [i, p] of PAGES.entries()) assert.equal(steady(warm[i]), steady(await fresh.get(p)), `${p} after ${what}`); } finally { await fresh.close(); }
    }
  });
});

test('most of a library written at once has the days it has a few at a time', () => {
  const db = openDb(':memory:');
  try {
    db.exec(`INSERT INTO games(id, title, norm_title, created_at, updated_at) VALUES (1, 'A', 'a', 1, 1), (2, 'B', 'b', 1, 1);
      INSERT INTO entries(id, game_id, platform, ext_id, title, excluded, first_seen_at) VALUES (1, 1, 'steam', 'x', 'A', 0, 1), (2, 2, 'xbox', 'y', 'B', 1, 1);`);
    const r = seeded(4); const t0 = new Date(2023, 0, 1).getTime();
    const add = db.prepare('INSERT INTO sessions(entry_id, minutes, window_start, window_end, started_at, ended_at, kind, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)');
    db.exec('BEGIN');
    for (let i = 0; i < 10_500; i++) {
      const a = t0 + r.int(900 * 24 * 60) * MIN; const m = r.int(400); const b = a + (m + r.int(2000)) * MIN; const timed = i % 3 === 0;
      add.run(1 + (i % 2), m, a, b, timed ? a : null, timed ? b : null, ['play', 'play', 'estimate', 'baseline'][i % 4], i % 5 ? 'sync' : 'import');
    }
    const rows = () => [db.prepare('SELECT * FROM play_days ORDER BY session_id, day').all(), db.prepare('SELECT * FROM play_hours ORDER BY session_id, day, hour').all(), db.prepare('SELECT id, last_session_at FROM entries ORDER BY id').all()];
    db.exec('SAVEPOINT s');
    assert.equal(flushRollups(db), 10_500);
    const whole = rows(); const indexes = () => db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name").all().length;
    const had = indexes();
    db.exec('ROLLBACK TO s; RELEASE s');
    assert.equal(indexes(), had);
    // (more sessions already there than waiting: written a session at a time)
    db.exec('CREATE TEMP TABLE waiting AS SELECT session_id FROM rollup_queue; DELETE FROM rollup_queue');
    for (let i = 0; i < 6; i++) { db.exec(`INSERT INTO rollup_queue SELECT session_id FROM temp.waiting WHERE session_id % 6 = ${i}`); flushRollups(db, { batch: 700 }); }
    assert.deepEqual(rows(), whole);
    db.exec('COMMIT');
  } finally { db.close(); }
});

test('the years before stand while recent play changes: 120 changes on either side of the line, each like the library read afresh', async () => {
  const h = await serve(path.join(dir, 'parts.db'));
  try {
    await fill(h, 31);
    const { db } = h; const r = seeded(9); const now = Date.now();
    const { since } = db.prepare('SELECT since FROM temp.play_state').get();
    assert.equal(since, '2026-10-01');
    const line = new Date(2026, 9, 1).getTime();
    const past = () => db.prepare('SELECT past FROM temp.play_state').get().past;
    const days = (d) => [rounded(streakDays(d)), rounded(streakDays(d, { platform: 'steam' })), rounded(dailyTotals(d)), [...playMonths(d)].map((x) => ({ ...x, m: Math.round(x.m * 1000), e: Math.round(x.e * 1000) }))];
    // (and what the pages make of them, every third change: they have more to add up)
    const pages = (d) => [
      years(d), [...gameDays(d)].sort((x, y) => x[0] - y[0]).map(([id, x]) => [id, x.first, x.last]), to3(milestones(d, { all: true, limit: 1000 })), to3(facts(d, { limit: 50 })),
      to3(punchcard(d, { range: 'all' })), to3(punchcard(d, { range: '365d' })), to3(weekdayMinutes(d, { fromDay: '2025-03-01', toDay: '2026-12-22' })), to3(weekdayMinutes(d, { fromDay: '2025-03-01', toDay: '2026-08-31' })),
      to3(findings(d, { range: '365d', limit: 50 })), to3(findings(d, { range: 'all', limit: 50 })), to3(findings(d, { range: '180d', platform: 'steam', limit: 50 })), to3(findings(d, { range: 'year:2026', estimates: 'exclude', limit: 50 })), lengths(d), proof(d), to3(computeStats(d, { range: 'all', group: 'month' }).hours), to3(yearRace(d)), to3(timeMachine(d, { minMinutes: 1 })), legendary(d)];
    const legendary = (d) => { const m = membership(d); return to3([m.genUnits, m.placeUnits, m.places, m.genEnds, m.sets.generation, m.sets.place].map((x) => [...x].map(([k, v]) => [k, v instanceof Map ? [...v] : v?.u ? { ...unitGame(v), plat: [...v.u.plat], consoles: [...(v.u.consoles || [])] } : v]))); };
    const read = (d, i = 0) => JSON.stringify(i % 3 ? days(d) : [...days(d), ...pages(d)]);
    const to3 = (v) => JSON.stringify(v, (k, x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x));
    const years = (d) => { const by = {}; for (const part of gameYears(d)) for (const x of part) { const y = (by[`${x.game_id} ${x.y}`] ??= { m: 0, d: 0, f: x.f }); y.m += x.m; y.d += x.d; y.l = x.l; } return to3(by); };
    const add = db.prepare("INSERT INTO sessions(entry_id, minutes, window_start, window_end, started_at, ended_at, kind, source, created_at) VALUES (?, ?, ?, ?, ?, ?, 'play', 'sync', ?)");
    const kept = { recent: 0, all: 0 };
    read(db);
    for (let i = 0; i < 120; i++) {
      const near = r.next(); // recent, long ago, or across the line itself
      const end = near < 0.5 ? now - r.int(20 * 24 * 60) * MIN : near < 0.7 ? line - r.int(500 * 24 * 60) * MIN : line + Math.round((r.next() - 0.3) * 6 * HOUR);
      const m = 5 + r.int(400); const timed = r.next() < 0.4; const how = r.next(); const was = past();
      const some = db.prepare("SELECT id, window_start a, window_end b FROM sessions WHERE kind = 'play' ORDER BY ABS(COALESCE(ended_at, window_end) - ?) LIMIT 1").get(end);
      if (how < 0.5) add.run(1 + r.int(24), m, end - Math.round(m * MIN * (timed ? 1 : 1 + r.next() * 2)), end, timed ? end - m * MIN : null, timed ? end : null, end);
      else if (how < 0.7) db.prepare('UPDATE sessions SET minutes = ? WHERE id = ?').run(m, some.id);
      else if (how < 0.85) db.prepare('UPDATE sessions SET window_start = window_start - ?, window_end = window_end - ?, started_at = started_at - ?, ended_at = ended_at - ? WHERE id = ?').run(...Array(4).fill(Math.round((r.next() - 0.5) * 3 * DAY)), some.id);
      else db.prepare('DELETE FROM sessions WHERE id = ?').run(some.id);
      // (and a mark on a game, wishes and copies never played among them: what only play is behind stands)
      if (i % 3 === 2) db.prepare('UPDATE games SET status = ? WHERE id = ?').run(r.pick(['wishlist', 'beaten', 'playing', 'unset']), 1 + r.int(24));
      if (i === 30 || i === 60) db.prepare('UPDATE entries SET playtime_min = 0, last_played_at = NULL WHERE id = ?').run(i / 30);
      flushRollups(db);
      if (near < 0.5) { kept.all++; if (past() === was) kept.recent++; }
      const got = read(db, i);
      const fresh = openDb(file31(db, i));
      try { assert.equal(got, read(fresh, i), `change ${i}`); } finally { fresh.close(); }
    }
    assert.ok(kept.recent > kept.all * 0.9, `recent play leaves the past alone: ${JSON.stringify(kept)}`);
  } finally { await h.close(); }
});

test('copies hidden, moved, merged and split among changes of play: 120 of them, each like the library read afresh', async () => {
  const h = await serve(path.join(dir, 'copies-moved.db'));
  try {
    await fill(h, 41);
    const { db } = h; const r = seeded(14); const now = Date.now();
    const to3 = (v) => JSON.stringify(v, (k, x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x));
    const read = (d) => { const { length, ...cols } = unlockList(d); return to3([
      rounded(streakDays(d)), rounded(streakDays(d, { platform: 'steam' })), rounded(dailyTotals(d)), rounded(dailyTotals(d, { platform: 'xbox' })), rounded(dailyTotals(d, { gameId: 3 })), longDays(d), lengths(d), proof(d), findings(d, { range: '180d', limit: 50 }), findings(d, { range: '365d', platform: 'xbox', limit: 50 }),
      [...copyDays(d)].sort((a, b) => a[0] - b[0]), [...gameDays(d)], length, Object.values(cols).map((c) => [...c]), lifetime(d), countedKinds(d), milestones(d, { all: true, limit: 1000 })]); };
    const add = db.prepare("INSERT INTO sessions(entry_id, minutes, window_start, window_end, started_at, ended_at, kind, source, created_at) VALUES (?, ?, ?, ?, ?, ?, 'play', 'sync', ?)");
    const did = {};
    read(db);
    for (let i = 0; i < 120; i++) {
      const copy = r.pick(db.prepare('SELECT id, game_id FROM entries').all()); const games = db.prepare('SELECT id FROM games').all().map((g) => g.id);
      const what = r.pick(['hide', 'hide', 'move', 'merge', 'split', 'platform', 'play', 'long', 'gone', 'sitting moved', 'relock']); did[what] = (did[what] || 0) + 1;
      const end = now - r.int(700 * 24 * 60) * MIN; const m = 5 + r.int(400);
      if (what === 'hide') db.prepare('UPDATE entries SET excluded = 1 - excluded WHERE id = ?').run(copy.id);
      else if (what === 'move') db.prepare('UPDATE entries SET game_id = ? WHERE id = ?').run(r.pick(games), copy.id);
      else if (what === 'merge' && games.length > 12) { const [a, b] = [r.pick(games), r.pick(games)]; if (a !== b) mergeGames(db, a, [b]); }
      else if (what === 'split') { if (db.prepare('SELECT COUNT(*) n FROM entries WHERE game_id = ?').get(copy.game_id).n > 1) splitEntry(db, copy.id); }
      else if (what === 'platform') db.prepare('UPDATE entries SET platform = ? WHERE id = ?').run(r.pick(['steam', 'xbox', 'psn']), copy.id);
      else if (what === 'play') add.run(copy.id, m, end - 2 * m * MIN, end, null, null, end);
      else if (what === 'long') for (let k = 0; k < 4; k++) add.run(copy.id, 700, end - 700 * MIN, end, end - 700 * MIN, end, end);
      else if (what === 'gone') db.exec(`DELETE FROM sessions WHERE id = (SELECT id FROM sessions WHERE kind = 'play' ORDER BY ABS(id - ${r.int(700)}) LIMIT 1)`);
      else if (what === 'sitting moved') db.prepare("UPDATE sessions SET entry_id = ? WHERE id = (SELECT id FROM sessions WHERE kind = 'play' ORDER BY ABS(id - ?) LIMIT 1)").run(copy.id, r.int(700));
      else db.prepare('UPDATE achievements SET unlocked = 1 - unlocked, unlocked_at = CASE unlocked WHEN 0 THEN ? END WHERE id = ?').run(end, 1 + r.int(900));
      flushRollups(db);
      const got = read(db);
      const list = unlockList(db);
      assert.deepEqual(Array.from({ length: list.length }, (_, k) => ({ id: list.id[k], t: list.t[k], game: list.game[k], points: list.points[k] })),
        db.prepare('SELECT a.id, a.unlocked_at t, e.game_id game, COALESCE(a.points, 0) points FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE a.unlocked = 1 AND a.unlocked_at IS NOT NULL AND e.excluded = 0 ORDER BY t, a.id').all().map((x) => ({ ...x })), `unlocks after change ${i}: ${what}`);
      const fresh = openDb(file31(db, `c${i}`));
      try { assert.equal(got, read(fresh), `change ${i}: ${what}`); } finally { fresh.close(); }
    }
    assert.ok(Object.keys(did).length === 10, JSON.stringify(did));
  } finally { await h.close(); }
});
const file31 = (db, i) => { const f = path.join(dir, `parts-${i}.db`); db.exec(`VACUUM INTO '${f}'`); return f; };

test('the shared months add up to the days, and stand aside when play is dated ahead', async () => {
  const h = await serve(path.join(dir, 'months.db'));
  try {
    await fill(h, 21);
    const total = h.db.prepare('SELECT SUM(minutes) m FROM play_days WHERE excluded = 0').get().m;
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-3, `${a} = ${b}`);
    near([...playMonths(h.db)].reduce((t, r) => t + r.m, 0), total);
    near([...gameMonthsTo(h.db, '9999-12-31')].reduce((t, r) => t + r.m, 0), total);
    const last = h.db.prepare('SELECT MAX(day) d FROM play_days WHERE excluded = 0').get().d;
    assert.ok(playMonthsTo(h.db, last));
    assert.equal(playMonthsTo(h.db, '2020-01-01'), null);
    assert.equal(gameMonthsTo(h.db, '2020-01-01'), null);
  } finally { await h.close(); }
});

test('a game with many copies: reading them together says the same of each copy', async () => {
  const h = await serve(path.join(dir, 'copies.db'));
  try {
    await h.post('/import', { games: Array.from({ length: 40 }, (_, i) => ({ title: 'Demo', platform: `plat${i}`, playtime_minutes: 30 + i, last_played: new Date(Date.now() - i * 9 * DAY).toISOString() })) });
    const ids = h.db.prepare('SELECT id FROM entries').all().map((e) => e.id);
    assert.equal(h.db.prepare('SELECT COUNT(DISTINCT game_id) n FROM entries').get().n, 1);
    const shared = {}; let seen = 0;
    for (const id of ids) {
      const alone = historyContext(h.db, id); const together = historyContext(h.db, id, { shared });
      if (!alone) { assert.equal(together, null); continue; }
      seen++;
      const { others, ...rest } = alone; const { others: left, ...same } = together;
      assert.equal(others.length, ids.length - 1); assert.equal(left, undefined);
      assert.equal(steady(same), steady(rest));
    }
    assert.ok(seen > 30);
  } finally { await h.close(); }
});
