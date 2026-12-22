// What each copy's achievement list adds up to, counted once until a list or a copy changes: the library pages,
// Legends, milestones and the trophy case all need it, often within one request, and counting a big
// library's list (80,000 rows and more) once for each of them was a good part of what they took.

import { unlockMemo, listMemo } from './stats.js';
import { scanRows } from '../util.js';

/**
 * Every copy with an achievement list, by entry id order: [{ entry_id, game_id, platform, excluded,
 *   total, unlocked, unlocked_n (rows marked exactly unlocked), platinums, points (of the unlocked),
 *   first (the first unlock time), last, undated (unlocked at no known time), platinum_at }]
 */
export function achievementTotals(db) {
  return unlockMemo(db, 'ach-totals', () => {
    const copies = new Map(db.prepare('SELECT id, game_id, platform, excluded FROM entries').all().map((e) => [e.id, e]));
    return counts(db).filter((t) => copies.has(t.entry_id)).map((t) => { const { game_id, platform, excluded } = copies.get(t.entry_id); return { ...t, game_id, platform, excluded }; });
  });
}
const counts = (db) => listMemo(db, 'ach-counts', () => db.prepare(`SELECT entry_id, COUNT(*) total, SUM(unlocked) unlocked, SUM(unlocked = 1) unlocked_n,
        SUM(unlocked = 1 AND grade = 'platinum') platinums, SUM(CASE WHEN unlocked = 1 THEN points END) points,
        MIN(CASE WHEN unlocked = 1 THEN unlocked_at END) first, MAX(unlocked_at) last,
        SUM(unlocked = 1 AND unlocked_at IS NULL) undated,
        MIN(CASE WHEN unlocked = 1 AND grade = 'platinum' THEN unlocked_at END) platinum_at
      FROM achievements GROUP BY entry_id ORDER BY entry_id`).all());

/**
 * Every unlock at a known time, in copies that count, in the order they came (then by id), as columns:
 * { length, t (when), id (of the achievement), game, rarity (NaN when unknown), points }
 */
export function unlockList(db) {
  return unlockMemo(db, 'unlock-list', () => {
    let cap = 1024; let length = 0;
    const cols = { t: new Float64Array(cap), id: new Float64Array(cap), game: new Float64Array(cap), rarity: new Float64Array(cap), points: new Float64Array(cap) };
    for (const u of scanRows(db, `SELECT a.unlocked_at t, a.rarity, a.points, a.id, e.game_id game FROM achievements a JOIN entries e ON e.id = a.entry_id
        WHERE a.unlocked = 1 AND a.unlocked_at IS NOT NULL AND e.excluded = 0 ORDER BY a.unlocked_at, a.id`)) {
      if (length === cap) { cap *= 2; for (const k of Object.keys(cols)) { const b = new cols[k].constructor(cap); b.set(cols[k]); cols[k] = b; } }
      cols.t[length] = u.t; cols.id[length] = u.id; cols.game[length] = u.game; cols.rarity[length] = u.rarity ?? NaN; cols.points[length] = u.points || 0; length++;
    }
    return { length, ...cols };
  });
}
