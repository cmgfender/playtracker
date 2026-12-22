// What each copy's achievement list adds up to, counted once per data version: the library pages,
// Legends, milestones and the trophy case all need it, often within one request, and counting a big
// library's list (80,000 rows and more) once for each of them was a good part of what they took.

import { memo } from './stats.js';

/**
 * Every copy with an achievement list, by entry id order: [{ entry_id, game_id, platform, excluded,
 *   total, unlocked, unlocked_n (rows marked exactly unlocked), platinums, points (of the unlocked),
 *   first (the first unlock time), last, undated (unlocked at no known time), platinum_at }]
 */
export function achievementTotals(db) {
  return memo(db, 'ach-totals', () => db.prepare(`SELECT t.*, e.game_id, e.platform, e.excluded FROM (
      SELECT entry_id, COUNT(*) total, SUM(unlocked) unlocked, SUM(unlocked = 1) unlocked_n,
        SUM(unlocked = 1 AND grade = 'platinum') platinums, SUM(CASE WHEN unlocked = 1 THEN points END) points,
        MIN(CASE WHEN unlocked = 1 THEN unlocked_at END) first, MAX(unlocked_at) last,
        SUM(unlocked = 1 AND unlocked_at IS NULL) undated,
        MIN(CASE WHEN unlocked = 1 AND grade = 'platinum' THEN unlocked_at END) platinum_at
      FROM achievements GROUP BY entry_id) t JOIN entries e ON e.id = t.entry_id ORDER BY t.entry_id`).all());
}
