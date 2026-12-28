// When you started, beat, completed (100%) and dropped a game (services/statusdates.js): dates you
// can set as a day, a month or a year, checked against each other, kept by every import, merge and
// export, undoable as any fix, and what Year in review counts finished games by.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, tx, SCHEMA_VERSION } from '../../src/db.js';
import { yearInReview } from '../../src/services/stats.js';
import { Settings } from '../../src/services/settings.js';
import { parseDate, checkDates, compareDates, stampStatusDate, fillDates, finishedIn, undatedFinished, gameDates, asDate, dayOf, STATUS_GUIDE } from '../../src/services/statusdates.js';
import { importRows, exportChunks } from '../../src/services/importer.js';
import { findOrCreateGame, mergeGames, manualEntry } from '../../src/services/library.js';
import { yamtrackGames } from '../../src/services/yamtrack.js';
import { importGameTrack } from '../../src/services/gametrack.js';
import { storeAchievements, ACH_VERSION } from '../../src/services/achievements.js';
import { parseCsv } from '../../src/services/importer.js';
import { startApp, addGame, logSession, clock, guardNetwork, restoreNetwork, local, DAY, HOUR } from './helpers/sessions-stats-harness.js';

const NOW = new Date(2026, 11, 10, 15).getTime(); // 10 Dec 2026, 3 pm local

function lib() {
  const db = openDb(':memory:');
  return { db, settings: new Settings(db).all() };
}
const game = (db, title, extra = {}) => {
  const id = findOrCreateGame(db, { title }, { autoMerge: false, now: NOW });
  const cols = Object.keys(extra);
  if (cols.length) db.prepare(`UPDATE games SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(extra), id);
  return id;
};
const dates = (db, id) => ({ ...db.prepare('SELECT started_on, beaten_on, completed_on, dropped_on FROM games WHERE id = ?').get(id) });
/** A session by hand for a game, ending at `end`. */
function played(db, id, end, minutes = 60) {
  const e = manualEntry(db, id, NOW);
  db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at, confidence) VALUES (?, 'manual', 'play', ?, ?, ?, ?, ?, ?, 'exact')")
    .run(e.id, minutes, end - minutes * 60_000, end, end - minutes * 60_000, end, NOW);
  db.prepare('UPDATE entries SET playtime_min = playtime_min + ?, last_played_at = MAX(COALESCE(last_played_at, 0), ?) WHERE id = ?').run(minutes, end, e.id);
}

describe('a date: a day, a month or just a year', () => {
  test('written the one way, whatever the precision', () => {
    assert.equal(parseDate('2004', { now: NOW }), '2004');
    assert.equal(parseDate('2004-3', { now: NOW }), '2004-03');
    assert.equal(parseDate(' 2004-03-07 ', { now: NOW }), '2004-03-07');
    assert.equal(parseDate('2024-2-29', { now: NOW }), '2024-02-29');
    assert.equal(parseDate(null), null);
    assert.equal(parseDate(''), null);
  });
  test('a day that does not exist, a month 13, the future, before 1950 or not a date: refused with a sentence', () => {
    for (const bad of ['2025-02-29', '2024-13', '2024-00', '2024-04-31', '1949', '2027', '2026-12-11', 'last year', '07/03/2004', '2004-03-07T10:00', 2004, true, {}]) {
      assert.throws(() => parseDate(bad, { now: NOW }), (e) => e.status === 400 && /date|no |future|before/.test(e.message), String(bad));
    }
    // today and this month are fine
    assert.equal(parseDate('2026-12-10', { now: NOW }), '2026-12-10');
    assert.equal(parseDate('2026-12', { now: NOW }), '2026-12');
  });
  test('compared only as far as both are known: 2024 and 2024-03 agree', () => {
    assert.equal(compareDates('2024', '2024-03'), 0);
    assert.equal(compareDates('2024-03-07', '2024-03'), 0);
    assert.equal(compareDates('2023-12-31', '2024'), -1);
    assert.equal(compareDates('2024-04', '2024-03-31'), 1);
  });
  test('a file\'s date: a timestamp is its local day, a bare year a year', () => {
    assert.equal(asDate(2004), '2004');
    assert.equal(asDate('2004-3'), '2004-3');
    assert.equal(asDate(new Date(2010, 4, 6, 23, 30).toISOString()), '2010-05-06');
    assert.equal(asDate(new Date(2010, 4, 6, 1).getTime()), '2010-05-06');
    assert.equal(asDate('yes'), null);
    assert.equal(asDate(true), null);
  });
});

describe('the order dates keep', () => {
  const cur = { started_on: '2024-03-10', beaten_on: null, completed_on: null, dropped_on: null };
  test('beaten, completed or dropped before you started: refused', () => {
    for (const col of ['beaten_on', 'completed_on', 'dropped_on']) {
      assert.throws(() => checkDates(cur, { [col]: '2024-03-09' }, { now: NOW }), /before you started it/, col);
      assert.throws(() => checkDates(cur, { [col]: '2023' }, { now: NOW }), /before you started it/, col);
      assert.doesNotThrow(() => checkDates(cur, { [col]: '2024' }, { now: NOW }), `${col}: the same year agrees`);
      assert.doesNotThrow(() => checkDates(cur, { [col]: '2024-03-10' }, { now: NOW }), `${col}: the same day`);
    }
  });
  test('100% before beating it: refused (completed includes beaten)', () => {
    assert.throws(() => checkDates({ ...cur, beaten_on: '2024-06' }, { completed_on: '2024-05-31' }, { now: NOW }), /100% includes beating it/);
    assert.doesNotThrow(() => checkDates({ ...cur, beaten_on: '2024-06' }, { completed_on: '2024-06-02' }, { now: NOW }));
  });
  test('a start moved after the finish is refused too, and clearing a date always works', () => {
    assert.throws(() => checkDates({ ...cur, beaten_on: '2024-05' }, { started_on: '2024-06-01' }, { now: NOW }), /before you started it/);
    assert.deepEqual(checkDates({ ...cur, beaten_on: '2024-05' }, { started_on: null }, { now: NOW }).set, { started_on: null });
  });
  test('dates already out of order that a change does not touch do not block it', () => {
    const odd = { started_on: '2025', beaten_on: '2024', completed_on: null, dropped_on: null };
    assert.doesNotThrow(() => checkDates(odd, { dropped_on: '2026' }, { now: NOW }));
  });
});

describe('a status you set dates itself only when it can know the day', () => {
  test('Beaten right after playing: the day of that play; Playing never dates anything', () => {
    const { db } = lib();
    const id = game(db, 'Celeste');
    played(db, id, NOW - 2 * DAY);
    assert.equal(stampStatusDate(db, id, 'playing', { now: NOW }), null);
    assert.equal(stampStatusDate(db, id, 'beaten', { now: NOW }), 'beaten_on');
    assert.equal(dates(db, id).beaten_on, dayOf(NOW - 2 * DAY));
  });
  test('no play in the last 30 days, or none at all: nothing stored (the page asks)', () => {
    const { db } = lib();
    const old = game(db, 'Old one'); played(db, old, NOW - 45 * DAY);
    const none = game(db, 'Never played');
    for (const id of [old, none]) for (const st of ['beaten', 'completed', 'dropped']) assert.equal(stampStatusDate(db, id, st, { now: NOW }), null);
    assert.deepEqual(dates(db, old), { started_on: null, beaten_on: null, completed_on: null, dropped_on: null });
  });
  test('a date already there is never replaced, and a start after that play leaves it to you', () => {
    const { db } = lib();
    const id = game(db, 'Hades', { beaten_on: '2025-01' });
    played(db, id, NOW - DAY);
    assert.equal(stampStatusDate(db, id, 'beaten', { now: NOW }), null);
    assert.equal(dates(db, id).beaten_on, '2025-01');
    const late = game(db, 'Late start', { started_on: dayOf(NOW) });
    played(db, late, NOW - 3 * DAY);
    assert.equal(stampStatusDate(db, late, 'completed', { now: NOW }), null);
  });
});

describe('Year in review: finished games by their dates', () => {
  test('a year, a month or a day counts in its year; a game beaten and completed in one year is one finished game', () => {
    const { db } = lib();
    const a = game(db, 'A', { beaten_on: '2024', completed_on: '2024-11-02' });
    const b = game(db, 'B', { beaten_on: '2024-12' });
    game(db, 'C', { beaten_on: '2023-12-31', completed_on: '2025-01' });
    game(db, 'D', { dropped_on: '2024-05' }); // dropped is no finish
    const y = finishedIn(db, '2024-01-01', '2024-12-31');
    assert.deepEqual(y.map((x) => [x.title, x.kind, x.on]), [['A', 'beaten', '2024'], ['A', 'completed', '2024-11-02'], ['B', 'beaten', '2024-12']]);
    assert.equal(new Set(y.map((x) => x.game_id)).size, 2);
    assert.deepEqual(finishedIn(db, '2025-01-01', '2025-12-31').map((x) => [x.title, x.kind]), [['C', 'completed']]);
    void a; void b;
  });
  test('a date is history: the game counts in that year whatever its status is now', () => {
    const { db } = lib();
    game(db, 'Replay', { status: 'playing', beaten_on: '2019-06' });
    assert.equal(finishedIn(db, '2019-01-01', '2019-12-31').length, 1);
  });
  test('review years include every dated finish even when the display stops at 50 and hours are unknown', () => {
    const {db} = lib();
    try {
      const insert = db.prepare('INSERT INTO games(title,norm_title,status,beaten_on,completed_on,created_at,updated_at) VALUES(?,?,?,?,?,?,?)');
      tx(db, () => {
        for (let i = 0; i < 1200; i++) {
          const title = 'Past game '+i;
          insert.run(title, title.toLowerCase(), 'beaten', '2001', null, NOW, NOW);
        }
        insert.run('Earlier', 'earlier', 'completed', '1999-09', '2004-06-05', NOW, NOW);
        insert.run('Unknown', 'unknown', 'beaten', null, null, NOW, NOW);
      });
      for (const estimates of ['include','exclude']) {
        const w = yearInReview(db, 2001, {estimates});
        assert.deepEqual(w.finished_years, [2004, 2001, 1999]);
        assert.deepEqual([w.finished,w.finished_list.length,w.finished_undated],[1200,50,1]);
        assert.equal(w.total_minutes,0);
        assert.ok(w.finished_list.every(g => g.on === '2001'));
      }
      const empty = yearInReview(db, 1998);
      assert.equal(empty.finished,0);
      assert.deepEqual(empty.finished_years,[2004,2001,1999]);
    } finally { db.close(); }
  });

  test('marked Completed with every achievement and no date: the day the last one unlocked; never for Beaten, never by when it was edited', () => {
    const { db } = lib();
    const id = game(db, 'Platinum game', { status: 'completed', updated_at: new Date(2026, 5, 1).getTime() });
    const beat = game(db, 'Beaten only', { status: 'beaten', updated_at: new Date(2026, 5, 1).getTime() });
    for (const g of [id, beat]) {
      const e = manualEntry(db, g, NOW);
      db.prepare('UPDATE entries SET playtime_min = 600 WHERE id = ?').run(e.id);
      storeAchievements(db, e.id, [
        { id: 'a', name: 'A', unlocked: true, unlocked_at: new Date(2025, 2, 1).getTime() },
        { id: 'b', name: 'B', unlocked: true, unlocked_at: new Date(2025, 3, 9, 12).getTime() },
      ]);
      db.prepare('UPDATE entries SET ach_v = ?, ach_at = ? WHERE id = ?').run(ACH_VERSION, NOW, e.id);
    }
    assert.deepEqual(yearInReview(db, 2026).finished_years,[2025]);
    assert.deepEqual(finishedIn(db, '2025-01-01', '2025-12-31').map((x) => [x.title, x.kind, x.on, x.from]), [['Platinum game', 'completed', '2025-04-09', 'achievements']]);
    assert.equal(finishedIn(db, '2026-01-01', '2026-12-31').length, 0, 'never by updated_at');
    assert.equal(undatedFinished(db), 1, 'only the beaten game lacks a date: the platinum one has its last unlock');
    // kept until something it reads changes: a copy that no longer counts, an unlock taken back, another status
    const found = () => finishedIn(db, '2025-01-01', '2025-12-31').map((x) => x.title);
    const e = db.prepare('SELECT id FROM entries WHERE game_id = ?').get(id).id;
    for (const [change, back] of [
      ['UPDATE entries SET excluded = 1 WHERE id = ?', 'UPDATE entries SET excluded = 0 WHERE id = ?'],
      ["UPDATE achievements SET unlocked = 0 WHERE entry_id = ? AND ach_id = 'b'", "UPDATE achievements SET unlocked = 1 WHERE entry_id = ? AND ach_id = 'b'"],
      ["UPDATE games SET status = 'playing' WHERE id = (SELECT game_id FROM entries WHERE id = ?)", "UPDATE games SET status = 'completed' WHERE id = (SELECT game_id FROM entries WHERE id = ?)"],
    ]) {
      db.prepare(change).run(e);
      assert.deepEqual(found(), [], change);
      db.prepare(back).run(e);
      assert.deepEqual(found(), ['Platinum game'], back);
    }
    // a date you give wins over the achievements
    db.prepare("UPDATE games SET completed_on = '2025-05' WHERE id = ?").run(id);
    assert.deepEqual(finishedIn(db, '2025-01-01', '2025-12-31').map((x) => [x.on, x.from]), [['2025-05', 'set']]);
  });
});

describe('imports, merges and your own export keep the dates', () => {
  test('a file fills only dates the game has none of; a date out of order with yours is left out', () => {
    const { db, settings } = lib();
    importRows(db, [{ title: 'Celeste', platform: 'switch', playtime_hours: 10, beaten_on: '2019-02', started_on: '2019-01-20' }], { settings, now: NOW });
    const id = db.prepare("SELECT id FROM games WHERE title = 'Celeste'").get().id;
    assert.deepEqual(dates(db, id), { started_on: '2019-01-20', beaten_on: '2019-02', completed_on: null, dropped_on: null });
    importRows(db, [{ title: 'Celeste', platform: 'switch', playtime_hours: 10, beaten_on: '2021', completed_on: '2018', dropped: 2020 }], { settings, now: NOW });
    assert.deepEqual(dates(db, id), { started_on: '2019-01-20', beaten_on: '2019-02', completed_on: null, dropped_on: '2020' }, 'beaten kept; 100% before beating it left out; a bare year taken');
  });
  test('junk in a date column is no date', () => {
    const { db, settings } = lib();
    importRows(db, [{ title: 'Junk', platform: 'pc', playtime_hours: 1, completed: 'yes', beaten: 'TRUE', started: '0', dropped_on: '2099' }], { settings, now: NOW });
    const id = db.prepare("SELECT id FROM games WHERE title = 'Junk'").get().id;
    assert.deepEqual(dates(db, id), { started_on: null, beaten_on: null, completed_on: null, dropped_on: null });
  });
  test('your own export, JSON and CSV, carries them; a restore puts them back', () => {
    const { db, settings } = lib();
    const id = game(db, 'Okami', { status: 'completed', started_on: '2006', beaten_on: '2006-10', completed_on: '2007-01-03' });
    const e = manualEntry(db, id, NOW); db.prepare('UPDATE entries SET playtime_min = 3000 WHERE id = ?').run(e.id);
    const json = JSON.parse([...exportChunks(db, 'json')].join(''));
    const rec = json.games.find((g) => g.title === 'Okami');
    assert.deepEqual([rec.started_on, rec.beaten_on, rec.completed_on, rec.dropped_on], ['2006', '2006-10', '2007-01-03', undefined]);
    const csv = parseCsv([...exportChunks(db, 'csv')].join(''));
    assert.deepEqual([csv[0].started_on, csv[0].beaten_on, csv[0].completed_on, csv[0].dropped_on], ['2006', '2006-10', '2007-01-03', '']);
    const fresh = lib();
    importRows(fresh.db, json.games, { settings: fresh.settings, now: NOW, ownExport: true });
    const back = fresh.db.prepare("SELECT id FROM games WHERE title = 'Okami'").get().id;
    assert.deepEqual(dates(fresh.db, back), { started_on: '2006', beaten_on: '2006-10', completed_on: '2007-01-03', dropped_on: null });
    void settings;
  });
  test('a merge: the game kept keeps its dates, the other fills the gaps (never out of order)', () => {
    const { db } = lib();
    const keep = game(db, 'Persona 5', { beaten_on: '2017-08' });
    const other = game(db, 'Persona 5 Royal', { beaten_on: '2020-04', started_on: '2017-04', completed_on: '2017-01' });
    for (const g of [keep, other]) { const e = manualEntry(db, g, NOW); db.prepare('UPDATE entries SET playtime_min = 60 WHERE id = ?').run(e.id); }
    tx(db, () => mergeGames(db, keep, [other]));
    assert.deepEqual(dates(db, keep), { started_on: '2017-04', beaten_on: '2017-08', completed_on: null, dropped_on: null });
  });
  test('Yamtrack: start date is the start, a Completed or Dropped entry\'s end date that day', () => {
    const csv = ['media_id,source,media_type,title,image,season_number,episode_number,score,progress,status,start_date,end_date,notes,progressed_at',
      '1,igdb,game,Hollow Knight,,,,9,40h 00min,Completed,2019-01-05,2019-03-02,,',
      '1,igdb,game,Hollow Knight,,,,9,5h 00min,In progress,2024-02-01,,,',
      '2,igdb,game,Anthem,,,,3,10h 00min,Dropped,2019-02-22,2019-03-10,,'].join('\n');
    const { games } = yamtrackGames(csv);
    const hk = games.find((g) => g.title === 'Hollow Knight'); const an = games.find((g) => g.title === 'Anthem');
    assert.deepEqual([hk.started_on, hk.completed_on, hk.dropped_on], ['2019-01-05', '2019-03-02', '']);
    assert.deepEqual([an.started_on, an.completed_on, an.dropped_on], ['2019-02-22', '', '2019-03-10']);
  });
  test('GameTrack: its start and finish dates, the finish by its status; its bulk-stamped dates are no dates', () => {
    const { db, settings } = lib();
    const t = (rows) => parseCsv(rows.map((r) => r.join(',')).join('\n'), { commaOnly: true });
    const stamp = new Date(2021, 0, 1, 9).toISOString();
    const rows = [['uuid', 'title', 'status', 'hours_played', 'owned_platform', 'start_date', 'finish_date', 'added_date'],
      ['a', 'Bloodborne', 'Finished', '60', 'PS4', new Date(2018, 1, 3, 20).toISOString(), new Date(2018, 2, 9, 21).toISOString(), ''],
      ['b', 'Doom', 'Completed', '20', 'PC', '', new Date(2020, 6, 1, 12).toISOString(), ''],
      ['c', 'Anthem', 'Abandoned', '8', 'PC', '', new Date(2019, 3, 1, 12).toISOString(), '']];
    for (let i = 0; i < 6; i++) rows.push([`s${i}`, `Stamped ${i}`, 'Finished', '1', 'PC', stamp, stamp, '']);
    const r = importGameTrack(db, { games: t(rows) }, { settings, now: NOW });
    const of = (title) => dates(db, db.prepare('SELECT id FROM games WHERE title = ?').get(title).id);
    assert.deepEqual(of('Bloodborne'), { started_on: '2018-02-03', beaten_on: '2018-03-09', completed_on: null, dropped_on: null });
    assert.equal(of('Doom').completed_on, '2020-07-01');
    assert.equal(of('Anthem').dropped_on, '2019-04-01');
    assert.deepEqual(of('Stamped 0'), { started_on: null, beaten_on: null, completed_on: null, dropped_on: null });
    assert.ok(r.dates >= 4);
  });
});

test('the database gains the four columns once, and a replayed migration keeps what is there', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-dates-'));
  const file = path.join(dir, 'v.db');
  try {
    let db = openDb(file);
    const cols = db.prepare('PRAGMA table_info(games)').all().map((c) => c.name);
    for (const c of ['started_on', 'beaten_on', 'completed_on', 'dropped_on']) assert.ok(cols.includes(c), c);
    db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at, beaten_on) VALUES ('X', 'x', 1, 1, '2004')").run();
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION - 1}`);
    db.close();
    db = openDb(file);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    assert.equal(db.prepare("SELECT beaten_on FROM games WHERE title = 'X'").get().beaten_on, '2004');
    db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the words for each status are defined once, and Completed says it is 100%', () => {
  assert.deepEqual(STATUS_GUIDE.map((s) => s.id).sort(), ['backlog', 'beaten', 'completed', 'dropped', 'paused', 'playing', 'unset', 'wishlist']);
  assert.match(STATUS_GUIDE.find((s) => s.id === 'completed').label, /100%/);
  assert.equal(STATUS_GUIDE.find((s) => s.id === 'beaten').date, 'beaten_on');
});

describe('through the API: the game page\'s dates, a fix you can preview and undo', () => {
  let h;
  const T0 = local(2026, 12, 10, 15);
  before(async () => { guardNetwork(); clock.install(T0); h = await startApp(); });
  after(() => { h?.close(); clock.uninstall(); restoreNetwork(); });

  test('a game\'s dates come with clues where there is none: the first day you played', async () => {
    const id = await addGame(h, 'Clues');
    await logSession(h, id, local(2026, 11, 2, 20), 90);
    const g = await h.get(`/games/${id}`);
    assert.deepEqual(g.dates.started, { on: null, clue: { on: '2026-11-02', from: 'first_play' } });
    assert.deepEqual(g.dates.beaten.clue, { on: '2026-11-02', from: 'last_play' });
  });

  test('dry_run previews the dates and changes nothing; the fix is kept, labelled, and undone exactly', async () => {
    const id = await addGame(h, 'Okami');
    const dry = await h.patch(`/games/${id}/dates?dry_run=true`, { started_on: '2006', beaten_on: '2006-10' });
    assert.equal(dry.dry_run, true);
    assert.deepEqual(dry.dates.after, { started_on: '2006', beaten_on: '2006-10', completed_on: null, dropped_on: null });
    assert.deepEqual(dates(h.db, id), { started_on: null, beaten_on: null, completed_on: null, dropped_on: null }, 'nothing written');
    const made = await h.patch(`/games/${id}/dates`, { started_on: '2006', beaten_on: '2006-10' });
    assert.equal(made.change.kind, 'dates');
    assert.match(made.change.label, /Okami: started in 2006, beaten in October 2006/);
    assert.equal(made.change.can_undo, true);
    assert.equal(made.dates.beaten.on, '2006-10');
    assert.equal(made.change.effect.total.before, made.change.effect.total.after, 'dates move no hours');
    const fixes = await h.get('/changes');
    assert.equal(fixes.items[0].id, made.change.id);
    await h.post(`/changes/${made.change.id}/undo`);
    assert.deepEqual(dates(h.db, id), { started_on: null, beaten_on: null, completed_on: null, dropped_on: null });
  });

  test('an undo keeps a date you changed again since', async () => {
    const id = await addGame(h, 'Twice');
    const first = await h.patch(`/games/${id}/dates`, { beaten_on: '2024' });
    await h.patch(`/games/${id}/dates`, { beaten_on: '2023-05' });
    const u = await h.post(`/changes/${first.change.id}/undo`);
    assert.ok(u.kept >= 1);
    assert.equal(dates(h.db, id).beaten_on, '2023-05');
  });

  test('refused with a plain reason: nothing to set, a bad date, out of order, no such game', async () => {
    const id = await addGame(h, 'Refusals');
    assert.equal((await h.call('PATCH', `/games/${id}/dates`, {})).status, 400);
    const bad = await h.call('PATCH', `/games/${id}/dates`, { beaten_on: '2025-02-30' });
    assert.equal(bad.status, 400); assert.match(bad.body.error, /no 2025-02-30/);
    const words = await h.call('PATCH', `/games/${id}/dates?dry_run=true`, { started_on: '2024-06-10', beaten_on: '2024-05' });
    assert.match(words.body.error, /You beat it in May 2024, before you started it \(Jun 10, 2024\)/);
    await h.patch(`/games/${id}/dates`, { started_on: '2024-06' });
    const order = await h.call('PATCH', `/games/${id}/dates`, { beaten_on: '2024-05' });
    assert.equal(order.status, 400); assert.match(order.body.error, /before you started it/);
    assert.equal((await h.call('PATCH', '/games/999999/dates', { beaten_on: '2024' })).status, 404);
    // the plain status PATCH checks dates the same way
    assert.equal((await h.call('PATCH', `/games/${id}`, { status: 'beaten', beaten_on: '2031' })).status, 400);
    assert.equal(dates(h.db, id).beaten_on, null);
  });

  test('marking it Beaten right after playing dates it to that play; the status Undo takes the date back', async () => {
    const id = await addGame(h, 'Stamp');
    await logSession(h, id, T0 - 26 * HOUR, 60);
    const g = await h.patch(`/games/${id}`, { status: 'beaten' });
    assert.equal(g.stamped, 'beaten_on');
    assert.equal(g.dates.beaten.on, dayOf(T0 - 25 * HOUR));
    // the toast's Undo: the old status, and the date it gave cleared
    const back = await h.patch(`/games/${id}`, { status: 'unset', beaten_on: null });
    assert.equal(back.stamped, null);
    assert.equal(dates(h.db, id).beaten_on, null);
    // the same status again stamps nothing; a status set with its own date takes that date
    const own = await h.patch(`/games/${id}`, { status: 'completed', completed_on: '2026-11' });
    assert.equal(own.stamped, null);
    assert.equal(dates(h.db, id).completed_on, '2026-11');
  });

  test('"Beat it" with a session logged: that session dates it', async () => {
    const id = await addGame(h, 'Logged finish');
    await h.post('/sessions', { game_id: id, minutes: 45, started_at: T0 - 3 * HOUR, status: 'beaten' });
    assert.equal(dates(h.db, id).beaten_on, dayOf(T0 - 3 * HOUR));
  });

  test('a time you played it, "beaten in 2004": the year, never a made-up day', async () => {
    const id = await addGame(h, 'Old play');
    await h.post(`/games/${id}/playthroughs`, { platform: 'PS2', year: 2004, minutes: 1200, status: 'beaten' });
    assert.equal(dates(h.db, id).beaten_on, '2004');
    const id2 = await addGame(h, 'Exact play');
    await h.post(`/games/${id2}/playthroughs`, { platform: 'PS2', first_played_at: local(2005, 3, 1, 12), last_played_at: local(2005, 3, 20, 12), minutes: 600, status: 'completed' });
    assert.equal(dates(h.db, id2).completed_on, '2005-03-20');
  });

  test('Year in review counts by these dates and says how many finished games have none', async () => {
    const id = await addGame(h, 'Finished in 2025');
    await h.patch(`/games/${id}`, { status: 'beaten' });
    const y0 = await h.get('/stats/year/2025');
    await h.patch(`/games/${id}/dates`, { beaten_on: '2025-08-14' });
    const y1 = await h.get('/stats/year/2025');
    assert.equal(y1.beaten, y0.beaten + 1);
    assert.equal(y1.finished, y0.finished + 1);
    assert.equal(y1.finished_undated, y0.finished_undated - 1);
    assert.ok(y1.finished_list.some((x) => x.game_id === id && x.kind === 'beaten' && x.on === '2025-08-14'));
  });

  test('GET /statuses defines every status and the dates each keeps', async () => {
    const s = await h.get('/statuses');
    assert.equal(s.statuses.length, 8);
    assert.ok(s.notes.some((n) => n.id === 'achievements'));
    assert.deepEqual(s.dates, { started: 'started_on', beaten: 'beaten_on', completed: 'completed_on', dropped: 'dropped_on' });
  });
});

test('gameDates for a game with no copies is all empty, never an error', () => {
  const { db } = lib();
  const id = game(db, 'Wish');
  const d = gameDates(db, id, { summary: null });
  assert.deepEqual(Object.keys(d), ['started', 'beaten', 'completed', 'dropped']);
  assert.ok(Object.values(d).every((x) => x.on === null && x.clue === null));
});

test('fillDates never overwrites, and a whole import of dates is idempotent', () => {
  const { db } = lib();
  const id = game(db, 'Idem');
  assert.equal(fillDates(db, id, { beaten_on: '2010-05-06' }, { now: NOW }), 1);
  assert.equal(fillDates(db, id, { beaten_on: '2011' }, { now: NOW }), 0);
  assert.equal(dates(db, id).beaten_on, '2010-05-06');
});
