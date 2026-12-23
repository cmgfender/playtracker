// Every copy's play by month, read once: Legends, the eras found in your play, the career's timeline
// and the TV's look back each want the days of play summed some way by month or year. Each summed the
// whole table for itself (40,000 rows and more on a big library); they add up from this one instead.

import { playMemo, daysMemo, sittingMemo, playParts } from './stats.js';

/**
 * Each month of each copy with play that counts, by copy then month: [{ entry_id, game_id, platform,
 *   ym (YYYY-MM), m (minutes), e (of them estimated), f (first day), l (last day), d (days) }]
 */
export function playMonths(db) {
  return playMemo(db, 'play-months', () => {
    const read = (where) => db.prepare(`SELECT entry_id, game_id, platform, substr(day, 1, 7) ym, SUM(minutes) m, SUM(minutes * estimated) e, MIN(day) f, MAX(day) l, COUNT(DISTINCT day) d
      FROM play_days WHERE excluded = 0 AND ${where('play_days')} GROUP BY entry_id, ym ORDER BY entry_id, ym`).all();
    // (the parts meet at the first of a month: no month is in both)
    const parts = playParts(db, 'play-months', read);
    const rows = parts.length > 1 ? parts.flat().sort((a, b) => a.entry_id - b.entry_id || (a.ym < b.ym ? -1 : 1)) : parts[0];
    playMemo(db, 'play-last', () => rows.reduce((t, r) => (r.l > t ? r.l : t), ''));
    return rows;
  });
}

/**
 * Each year of each game's play that counts: [[{ game_id, y (YYYY), m, e (of them estimated), f (first day),
 * l (last), d (days) }]], by game then year, in one or two such
 * lists: the play of before the last few months, not added up again for a day of play, then that since (the
 * year both have days of is in both).
 */
export const gameYears = (db) => playMemo(db, 'game-years', () => playParts(db, 'game-years', (where) => db.prepare(`SELECT game_id, substr(day, 1, 4) y, SUM(minutes) m, SUM(minutes * estimated) e, MIN(day) f, MAX(day) l, COUNT(DISTINCT day) d
  FROM play_days WHERE excluded = 0 AND ${where('play_days')} GROUP BY game_id, y ORDER BY game_id, y`).all()));

/** Each copy's first and last day of play, and its first tracked one, whether it counts or not: Map entry id -> { f, l, tf }. */
export const copyDays = (db) => daysMemo(db, 'copy-days', () => {
  const out = new Map();
  const parts = playParts(db, 'copy-days', (where) => db.prepare(`SELECT entry_id, MIN(day) f, MAX(day) l, MIN(CASE WHEN estimated = 0 THEN day END) tf
    FROM play_days WHERE excluded IN (0, 1) AND ${where('play_days')} GROUP BY entry_id`).all(), 'pastdays');
  // (the parts come in order of time: the first says when it began, the last when it ended)
  for (const r of parts.flat()) { const x = out.get(r.entry_id); out.set(r.entry_id, x ? { f: x.f, l: r.l, tf: x.tf ?? r.tf } : { f: r.f, l: r.l, tf: r.tf }); }
  return out;
});

/** Each game's first and last day of play that counts: Map game id -> { first, last }. */
export const gameDays = (db) => sittingMemo(db, 'game-days', () => {
  const days = copyDays(db); const out = new Map();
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

/**
 * Each month of each game: [{ game_id, k (YYYY-MM), m, e, first, last }], by game then month; null
 * when something is dated after `today`. ifRead: only from months already read (null otherwise),
 * for an answer that needs nothing else of them and is quicker asking for its own.
 */
export function gameMonthsTo(db, today, { ifRead = false } = {}) {
  if (ifRead && !playMemo.has(db, 'play-months')) return null;
  const rows = playMonthsTo(db, today);
  return rows && playMemo(db, 'game-months', () => {
    const by = new Map();
    for (const r of rows) {
      let g = by.get(r.game_id); if (!g) by.set(r.game_id, g = new Map());
      const x = g.get(r.ym);
      if (!x) { g.set(r.ym, { game_id: r.game_id, k: r.ym, m: r.m, e: r.e, first: r.f, last: r.l }); continue; }
      x.m += r.m; x.e += r.e;
      if (r.f < x.first) x.first = r.f;
      if (r.l > x.last) x.last = r.l;
    }
    return [...by.keys()].sort((a, b) => a - b).flatMap((id) => [...by.get(id).values()].sort((a, b) => (a.k < b.k ? -1 : 1)));
  });
}
