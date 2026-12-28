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

/**
 * achievementTotals(), each `total` as the platform reports it when that is more than the list read so
 * far: Xbox's are read a page at a time, and one half read must not look complete (as achievements.js
 * summaryOf). For an answer kept no longer than entries' ach_total stands.
 */
export function achievementLists(db) {
  const reported = new Map(db.prepare('SELECT id, ach_total FROM entries WHERE ach_total > 0').all().map((e) => [e.id, e.ach_total]));
  return achievementTotals(db).map((a) => (reported.get(a.entry_id) > a.total ? { ...a, total: reported.get(a.entry_id) } : a));
}

const counts = (db) => listMemo(db, 'ach-counts', () => db.prepare(`SELECT entry_id, COUNT(*) total, SUM(unlocked) unlocked, SUM(unlocked = 1) unlocked_n,
        SUM(unlocked = 1 AND grade = 'platinum') platinums, SUM(CASE WHEN unlocked = 1 THEN points END) points,
        MIN(CASE WHEN unlocked = 1 THEN unlocked_at END) first, MAX(unlocked_at) last,
        SUM(unlocked = 1 AND unlocked_at IS NULL) undated,
        MIN(CASE WHEN unlocked = 1 AND grade = 'platinum' THEN unlocked_at END) platinum_at
      FROM achievements GROUP BY entry_id ORDER BY entry_id`).all());

/** Every unlock at a known time, whatever copy it is in, as unlockList gives them but with the copy (entry) and no game. */
const unlockRows = (db) => listMemo(db, 'unlock-rows', () => {
  let cap = 1024; let length = 0;
  const cols = { t: new Float64Array(cap), id: new Float64Array(cap), entry: new Float64Array(cap), rarity: new Float64Array(cap), points: new Float64Array(cap) };
  for (const u of scanRows(db, `SELECT unlocked_at t, rarity, points, id, entry_id entry FROM achievements NOT INDEXED WHERE unlocked = 1 AND unlocked_at IS NOT NULL ORDER BY unlocked_at, id`)) {
    if (length === cap) { cap *= 2; for (const k of Object.keys(cols)) { const b = new cols[k].constructor(cap); b.set(cols[k]); cols[k] = b; } }
    cols.t[length] = u.t; cols.id[length] = u.id; cols.entry[length] = u.entry; cols.rarity[length] = u.rarity ?? NaN; cols.points[length] = u.points || 0; length++;
  }
  return { length, ...cols };
});

/**
 * Every unlock at a known time, in copies that count, in the order they came (then by id), as columns:
 * { length, t (when), id (of the achievement), game, rarity (NaN when unknown), points }
 */
export function unlockList(db) {
  return unlockMemo(db, 'unlock-list', () => {
    const all = unlockRows(db);
    const gameOf = new Map(db.prepare('SELECT id, game_id FROM entries WHERE excluded = 0').all().map((e) => [e.id, e.game_id]));
    const game = new Float64Array(all.length); let length = 0;
    for (let k = 0; k < all.length; k++) { const g = gameOf.get(all.entry[k]); if (g !== undefined) { game[k] = g; length++; } else game[k] = NaN; }
    if (length === all.length) return { length, t: all.t, id: all.id, game, rarity: all.rarity, points: all.points };
    // (a hidden copy's are left out)
    const some = (col) => { const out = new Float64Array(length); let n = 0; for (let k = 0; k < all.length; k++) if (!Number.isNaN(game[k])) out[n++] = col[k]; return out; };
    return { length, t: some(all.t), id: some(all.id), game: some(game), rarity: some(all.rarity), points: some(all.points) };
  });
}
