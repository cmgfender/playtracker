// Every copy's play by month, read once: Legends, the eras found in your play, the career's timeline
// and the TV's look back each want the days of play summed some way by month or year. Each summed the
// whole table for itself (40,000 rows and more on a big library); they add up from this one instead.

import { playMemo, daysMemo, sittingMemo, playParts } from './stats.js';
import { Columns } from './columns.js';
import { scanRows } from '../util.js';

// Nearly every day of play is read for the months before: one copy after another then, by the copies' index. SQLite
// would go by the index of days, and look each day up in the table in an order that jumps about in it.
const byEntry = (where) => (where.includes('>=') ? '' : 'INDEXED BY play_days_entry');

const MONTH = { entry_id: 'int', game_id: 'int', platform: 'text', ym: 'text', m: 'num', e: 'num', f: 'text', l: 'text', d: 'int' };

/** The months of before and those since, each by copy then month, as one list in that order (they meet at the first of a month: none is in both). */
function byCopy(past, recent) {
  const order = new Int32Array(past.length + recent.length); let k = 0;
  const pastEntry = past.field('entry_id'); const recentEntry = recent.field('entry_id');
  let n = 0;
  for (let i = 0; i < past.length; i++) {
    const id = pastEntry(i);
    while (n < recent.length && recentEntry(n) < id) order[k++] = ~n++;
    order[k++] = i;
  }
  while (n < recent.length) order[k++] = ~n++;
  return Columns.merged(past, recent, order);
}

/**
 * Each month of each copy with play that counts, by copy then month: { entry_id, game_id, platform,
 *   ym (YYYY-MM), m (minutes), e (of them estimated), f (first day), l (last day), d (days) }
 * As Columns: go through them, or ask for one by its place.
 */
export function playMonths(db) {
  return playMemo(db, 'play-months', () => {
    const read = (where) => new Columns(MONTH, scanRows(db, `SELECT entry_id, game_id, platform, substr(day, 1, 7) ym, SUM(minutes) m, SUM(minutes * estimated) e, MIN(day) f, MAX(day) l, COUNT(DISTINCT day) d
      FROM play_days ${byEntry(where('play_days'))} WHERE excluded = 0 AND ${where('play_days')} GROUP BY entry_id, ym ORDER BY entry_id, ym`));
    const parts = playParts(db, 'play-months', read);
    const rows = parts.length > 1 ? byCopy(...parts) : parts[0];
    let last = ''; const lastDay = rows.field('l');
    for (let n = 0; n < rows.length; n++) { const l = lastDay(n); if (l > last) last = l; }
    playMemo(db, 'play-last', () => last);
    return rows;
  });
}

/**
 * Each year of each game's play that counts: [[{ game_id, y (YYYY), m, e (of them estimated), f (first day),
 * l (last), d (days) }]], by game then year, in one or two such
 * lists: the play of before the last few months, not added up again for a day of play, then that since (the
 * year both have days of is in both).
 */
const YEAR = { game_id: 'int', y: 'text', m: 'num', e: 'num', f: 'text', l: 'text', d: 'int' };
export const gameYears = (db) => playMemo(db, 'game-years', () => playParts(db, 'game-years', (where) => new Columns(YEAR, scanRows(db, `SELECT game_id, substr(day, 1, 4) y, SUM(minutes) m, SUM(minutes * estimated) e, MIN(day) f, MAX(day) l, COUNT(DISTINCT day) d
  FROM play_days WHERE excluded = 0 AND ${where('play_days')} GROUP BY game_id, y ORDER BY game_id, y`))));

const TOTAL = { game_id: 'int', platform: 'text', m: 'num', e: 'num', n: 'int', x: 'int', f: 'text', l: 'text', ef: 'text', el: 'text' };
/**
 * What each game's play adds up to on each platform, all of it: a Map game id -> [{ platform, m (tracked minutes), e
 * (estimated), n (sittings of tracked play that ended), x (of estimated), f, l (first and last tracked day, or null),
 * ef, el (estimated) }].
 */
export const gameTotals = (db) => playMemo(db, 'game-totals', () => {
  const parts = playParts(db, 'game-totals', (where) => new Columns(TOTAL, scanRows(db, `SELECT game_id, platform, SUM(CASE WHEN estimated = 0 THEN minutes ELSE 0 END) m, SUM(CASE WHEN estimated = 1 THEN minutes ELSE 0 END) e,
      SUM(CASE WHEN estimated = 0 THEN ends ELSE 0 END) n, SUM(CASE WHEN estimated = 1 THEN ends ELSE 0 END) x, MIN(CASE WHEN estimated = 0 THEN day END) f, MAX(CASE WHEN estimated = 0 THEN day END) l,
      MIN(CASE WHEN estimated = 1 THEN day END) ef, MAX(CASE WHEN estimated = 1 THEN day END) el
    FROM play_days WHERE excluded = 0 AND ${where('play_days')} GROUP BY game_id, platform`)));
  const out = new Map();
  // (the parts come in order of time: the first says when it began, the last when it ended)
  for (const part of parts) for (const r of part) {
    if (!out.has(r.game_id)) out.set(r.game_id, []);
    const list = out.get(r.game_id); const a = list.find((o) => o.platform === r.platform);
    if (!a) { list.push(r); continue; }
    a.m += r.m; a.e += r.e; a.n += r.n; a.x += r.x;
    a.f ??= r.f; a.l = r.l ?? a.l; a.ef ??= r.ef; a.el = r.el ?? a.el;
  }
  return out;
});

/** Each copy's first and last day of play, and its first tracked one, whether it counts or not: Map entry id -> { f, l, tf }. */
export const copyDays = (db) => daysMemo(db, 'copy-days', () => {
  const parts = playParts(db, 'copy-days', (where) => readDays(db, where('play_days')), 'pastdays');
  return joinDays(parts);
});

/** Only games with multiple counted copies need individual dates here. Never store a
 * partial list under the full copy-days key. Other pages also need excluded copies. */
export function editionDays(db, entries) {
  if (!entries.length) return new Map();
  if (daysMemo.has(db, 'copy-days')) return copyDays(db);
  const ids = JSON.stringify(entries.map((e) => e.id));
  // (what is kept of the months before is every copy's, the same copyDays keeps: a list of its own would be held for each change of these)
  return joinDays(playParts(db, 'copy-days', (where, _of, all) => readDays(db, where('play_days'), all ? null : ids), 'pastdays'));
}
const readDays = (db, where, ids = null) => db.prepare(`SELECT entry_id, MIN(day) f, MAX(day) l, MIN(CASE WHEN estimated = 0 THEN day END) tf
  FROM play_days ${ids ? '' : byEntry(where)} WHERE excluded IN (0, 1) AND ${where} ${ids ? 'AND entry_id IN (SELECT value FROM json_each(?))' : ''} GROUP BY entry_id`).all(...(ids ? [ids] : []));
/** Each copy's days of two such parts as one: the parts come in order of time, so the first says when it began, the last when it ended. */
function joinDays(parts) {
  const out = new Map();
  for (const part of parts) for (const r of part) { const x = out.get(r.entry_id); out.set(r.entry_id, x ? { f: x.f, l: r.l, tf: x.tf ?? r.tf } : { f: r.f, l: r.l, tf: r.tf }); }
  return out;
}

/** Each game's first and last day of play that counts: Map game id -> { first, last }. */
export const gameDays = (db) => sittingMemo(db, 'game-days', () => {
  const out = new Map();
  // The yearly totals already cover every counted day, in chronological parts.
  // A game can have several years in each part, including the year they share.
  if (playMemo.has(db, 'game-years')) {
    for (const part of gameYears(db)) {
      const game = part.field('game_id'); const first = part.field('f'); const last = part.field('l');
      for (let i = 0; i < part.length; i++) {
        const id = game(i); const x = out.get(id);
        if (x) x.last = last(i);
        else out.set(id, { first: first(i), last: last(i) });
      }
    }
    return out;
  }
  const days = copyDays(db);
  for (const e of db.prepare('SELECT id, game_id FROM entries WHERE excluded = 0 ORDER BY game_id').all()) {
    const d = days.get(e.id); const x = out.get(e.game_id);
    if (!d) continue;
    if (!x) out.set(e.game_id, { first: d.f, last: d.l });
    else { if (d.f < x.first) x.first = d.f; if (d.l > x.last) x.last = d.l; }
  }
  return out;
});

/** playMonths, when nothing is dated after `today` (a clock set back, a platform's future date): else null. */
export const playMonthsTo = (db, today) => { const rows = playMonths(db); return playMemo(db, 'play-last', () => '') > today ? null : rows; };

/** The places of playMonths' rows by game, then month, then copy. */
const byGame = (db, rows) => playMemo(db, 'play-months-by-game', () => {
  const game = new Float64Array(rows.length); const month = new Int32Array(rows.length);
  const gameAt = rows.field('game_id'); const ymAt = rows.field('ym');
  for (let n = 0; n < rows.length; n++) { const ym = ymAt(n); game[n] = gameAt(n); month[n] = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)); }
  return Uint32Array.from(game.keys()).sort((a, b) => game[a] - game[b] || month[a] - month[b] || a - b);
});

/**
 * Each month of each game: { game_id, k (YYYY-MM), m, e, first, last }, by game then month, to go
 * through once; null when something is dated after `today`. ifRead: only from months already read
 * (null otherwise), for an answer that needs nothing else of them and is quicker asking for its own.
 */
export function gameMonthsTo(db, today, { ifRead = false } = {}) {
  if (ifRead && !playMemo.has(db, 'play-months')) return null;
  const rows = playMonthsTo(db, today);
  return rows && gameMonths(rows, byGame(db, rows));
}
function* gameMonths(rows, order) {
  const [gameAt, ymAt, minutesAt, estimatedAt, firstAt, lastAt] = ['game_id', 'ym', 'm', 'e', 'f', 'l'].map((k) => rows.field(k));
  let x = null;
  for (const n of order) {
    const id = gameAt(n); const k = ymAt(n); const f = firstAt(n); const l = lastAt(n);
    if (x && x.game_id === id && x.k === k) {
      x.m += minutesAt(n); x.e += estimatedAt(n);
      if (f < x.first) x.first = f;
      if (l > x.last) x.last = l;
      continue;
    }
    if (x) yield x;
    x = { game_id: id, k, m: minutesAt(n), e: estimatedAt(n), first: f, last: l };
  }
  if (x) yield x;
}
