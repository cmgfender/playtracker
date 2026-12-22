// Every copy's play by month, read once: Legends, the eras found in your play, the career's timeline
// and the TV's look back each want the days of play summed some way by month or year. Each summed the
// whole table for itself (40,000 rows and more on a big library); they add up from this one instead.

import { playMemo, playParts } from './stats.js';
import { Columns } from './columns.js';
import { scanRows } from '../util.js';

const MONTH = { entry_id: 'int', game_id: 'int', platform: 'text', ym: 'text', m: 'num', e: 'num', f: 'text', l: 'text', d: 'int' };

/** The months of before and those since, each by copy then month, as one list in that order (they meet at the first of a month: none is in both). */
function* byCopy(past, recent) {
  let n = 0;
  for (let i = 0; i < past.length; i++) {
    const id = past.get(i, 'entry_id');
    while (n < recent.length && recent.get(n, 'entry_id') < id) yield recent.at(n++);
    yield past.at(i);
  }
  while (n < recent.length) yield recent.at(n++);
}

/**
 * Each month of each copy with play that counts, by copy then month: { entry_id, game_id, platform,
 *   ym (YYYY-MM), m (minutes), e (of them estimated), f (first day), l (last day), d (days) }
 * As Columns: go through them, or ask for one by its place.
 */
export function playMonths(db) {
  return playMemo(db, 'play-months', () => {
    const read = (where) => new Columns(MONTH, scanRows(db, `SELECT entry_id, game_id, platform, substr(day, 1, 7) ym, SUM(minutes) m, SUM(minutes * estimated) e, MIN(day) f, MAX(day) l, COUNT(DISTINCT day) d
      FROM play_days WHERE excluded = 0 AND ${where('play_days')} GROUP BY entry_id, ym ORDER BY entry_id, ym`));
    const parts = playParts(db, 'play-months', read);
    const rows = parts.length > 1 ? new Columns(MONTH, byCopy(...parts)) : parts[0];
    let last = '';
    for (let n = 0; n < rows.length; n++) { const l = rows.get(n, 'l'); if (l > last) last = l; }
    playMemo(db, 'play-last', () => last);
    return rows;
  });
}

/** playMonths, when nothing is dated after `today` (a clock set back, a platform's future date): else null. */
export const playMonthsTo = (db, today) => { const rows = playMonths(db); return playMemo(db, 'play-last', () => '') > today ? null : rows; };

/** The places of playMonths' rows by game, then month, then copy. */
const byGame = (db, rows) => playMemo(db, 'play-months-by-game', () => {
  const game = new Int32Array(rows.length); const month = new Int32Array(rows.length);
  let n = 0;
  for (const r of rows) { game[n] = r.game_id; month[n++] = Number(r.ym.slice(0, 4)) * 12 + Number(r.ym.slice(5, 7)); }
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
  let x = null;
  for (const n of order) {
    const r = rows.at(n);
    if (x && x.game_id === r.game_id && x.k === r.ym) {
      x.m += r.m; x.e += r.e;
      if (r.f < x.first) x.first = r.f;
      if (r.l > x.last) x.last = r.l;
      continue;
    }
    if (x) yield x;
    x = { game_id: r.game_id, k: r.ym, m: r.m, e: r.e, first: r.f, last: r.l };
  }
  if (x) yield x;
}
