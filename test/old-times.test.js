// Times written under older rules, put right once per library (services/old-times.js): sessions that
// hold more minutes than their times, and playthroughs re-dated in one of the two places they keep dates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { fixOldTimes, fixRestoredTimes } from '../src/services/old-times.js';
import { flushRollups } from '../src/services/rollup.js';

const at = (day, h, m = 0) => new Date(2026, 10, day, h, m).getTime();

function library(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const ins = (table, row) => Number(db.prepare(`INSERT INTO ${table}(${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row)).lastInsertRowid);
  const account = ins('accounts', { platform: 'xbox', name: 'Xbox', created_at: 1 });
  const entry = (ext_id, more = {}) => {
    const game = ins('games', { title: ext_id, norm_title: ext_id, created_at: 1, updated_at: 1 });
    return ins('entries', { account_id: account, game_id: game, platform: 'xbox', ext_id, title: ext_id, first_seen_at: 1, ...more });
  };
  const sitting = (entry_id, from, to, minutes, { seen = true, ext = 'a', source = 'sync', saw = from } = {}) => {
    const id = ins('sessions', { entry_id, source, kind: 'play', minutes, started_at: from, ended_at: to, window_start: from, window_end: to, created_at: to });
    if (seen) ins('presence', { account_id: account, ext_id: ext, started_at: saw, last_seen_at: to, ended_at: to, session_id: id });
    return id;
  };
  const start = (id) => db.prepare('SELECT started_at FROM sessions WHERE id = ?').get(id).started_at;
  return { db, account, ins, entry, sitting, start };
}

test('a session seen late begins early enough to hold its minutes, and no earlier than there is room for', (t) => {
  const h = library(t);
  const a = h.entry('a'); const b = h.entry('b');
  const late = h.sitting(a, at(2, 9, 47), at(2, 10, 12), 34);
  h.sitting(a, at(3, 9, 0), at(3, 9, 44), 44);
  const after = h.sitting(a, at(3, 9, 47), at(3, 10, 12), 34);
  h.ins('presence', { account_id: h.account, ext_id: 'b', started_at: at(4, 9), last_seen_at: at(4, 9, 45), ended_at: at(4, 9, 45) });
  const other = h.sitting(a, at(4, 9, 47), at(4, 10, 12), 34);
  const night = h.sitting(b, at(6, 0, 5), at(6, 1, 0), 75, { ext: 'b' });
  const minutes = () => h.db.prepare('SELECT SUM(minutes) n FROM sessions').get().n;
  const total = minutes();
  flushRollups(h.db);
  assert.deepEqual(fixOldTimes(h.db), { sessions: 4, plays: 0 });
  assert.equal(h.start(late), at(2, 9, 38));
  assert.equal(h.start(after), at(3, 9, 44), 'not before the session before it ended');
  assert.equal(h.start(other), at(4, 9, 45), 'nor while another game was seen running');
  assert.equal(h.start(night), at(5, 23, 45));
  assert.equal(minutes(), total);
  assert.equal(h.db.prepare('SELECT SUM(minutes) n FROM play_days').get().n, total, 'the days still add up');
  assert.ok(h.db.prepare("SELECT 1 FROM play_days WHERE day = '2026-11-05'").get(), 'the part before midnight is on its own day');
});

test('sessions that fit, that a person timed or that nothing saw stay as they are', (t) => {
  const h = library(t);
  const a = h.entry('a');
  const ids = [
    h.sitting(a, at(2, 9), at(2, 10), 60),
    h.sitting(a, at(3, 9), at(3, 10), 50),
    h.sitting(a, at(4, 9, 30), at(4, 10), 60, { saw: at(4, 9) }), // moved since
    h.sitting(a, at(5, 9), at(5, 10), 90, { seen: false }),
    h.sitting(a, at(6, 9), at(6, 10), 90, { source: 'manual' }),
  ];
  const before = ids.map(h.start);
  assert.deepEqual(fixOldTimes(h.db), { sessions: 0, plays: 0 });
  assert.deepEqual(ids.map(h.start), before);
});

test('a reused session ID on another game or an explicitly moved play is no clock evidence', t => {
  const h = library(t);
  const e = h.entry('a');
  const from = at(2, 9, 47);
  const other = h.sitting(e, from, at(2, 10, 12), 34, { ext: 'b' });
  const moved = h.sitting(e, at(3, 9, 47), at(3, 10, 12), 34);
  h.db.prepare("UPDATE sessions SET basis = 'moved' WHERE id = ?").run(moved);
  const placed = h.sitting(e, at(4, 9, 47), at(4, 10, 12), 34);
  h.db.prepare("UPDATE sessions SET basis = 'moved:1:2' WHERE id = ?").run(placed);
  assert.deepEqual(fixRestoredTimes(h.db), { sessions: 0, plays: 0 });
  assert.equal(h.start(other), from);
  assert.equal(h.start(moved), at(3, 9, 47));
  assert.equal(h.start(placed), at(4, 9, 47));
});

test('a playthrough says it was first and last played when its hours are charted', (t) => {
  const h = library(t);
  const [from, to, old] = [at(1, 12), at(20, 12), new Date(2020, 0, 1, 12).getTime()];
  const play = (ext, hist, first = old, last = old) => h.entry(`playthrough:${ext}`, { account_id: null, platform: 'n64', hist: JSON.stringify(hist), first_played_at: first, last_played_at: last });
  const dates = (id) => { const e = h.db.prepare('SELECT first_played_at f, last_played_at l FROM entries WHERE id = ?').get(id); return [e.f, e.l]; };
  const wrong = play('1', { manual: { start: from, end: to } });
  const right = play('2', { manual: { start: from, end: to } }, from, to);
  const undated = play('3', {});
  const logged = play('4', { manual: { start: from, end: to } });
  h.sitting(logged, at(22, 9), at(22, 10), 60, { seen: false, source: 'manual' });
  assert.deepEqual(fixOldTimes(h.db), { sessions: 0, plays: 1 });
  assert.deepEqual(dates(wrong), [from, to]);
  assert.deepEqual(dates(right), [from, to]);
  assert.deepEqual(dates(undated), [old, old]);
  assert.deepEqual(dates(logged), [old, old], 'one with sessions of its own may have been played since');
});

test('it looks once, again after a restore, and keeps that to itself', (t) => {
  const h = library(t);
  const a = h.entry('a');
  assert.deepEqual(fixOldTimes(h.db), { sessions: 0, plays: 0 });
  const late = h.sitting(a, at(2, 9, 47), at(2, 10, 12), 34);
  assert.deepEqual(fixOldTimes(h.db), { sessions: 0, plays: 0 });
  assert.equal(h.start(late), at(2, 9, 47));
  assert.deepEqual(fixRestoredTimes(h.db), { sessions: 1, plays: 0 });
  assert.equal(h.start(late), at(2, 9, 38));
  assert.ok(!('old_times_fixed' in new Settings(h.db).public()));
});
