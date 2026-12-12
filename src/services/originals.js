// "I played the original": a remake, remaster or re-release in your library whose original you
// played back then (Metal Gear Solid 4 on PS3 in 2008, its 2026 Master Collection version on Steam).
// That play is a play of the game you have, on its page (one game, many plays, the way Backloggd
// keeps editions): a playthrough that says which release it was (meta.release). The series data
// still counts the original as played, as it does for any version you played.

import { gameFranchise } from './franchises.js';

/** The kinds of release whose original you may have played first. (A collection holds several; a spin-off is its own game.) */
export const VERSION_KINDS = new Set(['remake', 'remaster', 'rerelease']);

/**
 * The original of a game, when the game is a version of exactly one: { title, year, game_id (yours, or
 * null), version: { game_id, title, kind, year } }; null for an original, a collection, or a game the
 * series data does not know.
 */
export function originalOf(db, gameId, { now = Date.now() } = {}) {
  const fr = gameFranchise(db, gameId, { now });
  if (!fr || !VERSION_KINDS.has(fr.kind) || fr.version_of?.length !== 1 || fr.partial) return null;
  const o = fr.version_of[0];
  return { title: o.title, year: o.year || null, game_id: o.game_id ?? null, via: o.via?.game_id ?? null, version: { game_id: gameId, title: fr.title, kind: fr.kind, year: fr.year || null } };
}

/**
 * The year a game came out: the series data's, else its release date's (IGDB); for a version neither
 * knows (a store's "Master Collection Version"), the year an account first saw it (played, or owned): it was out by then.
 */
export const versionYear = (db, gameId, o = null) => {
  if (o?.version?.year) return o.version.year;
  if (!o) { const fy = gameFranchise(db, gameId)?.year; if (fy) return fy; }
  const rel = db.prepare('SELECT release_date FROM game_meta WHERE game_id = ?').get(gameId)?.release_date;
  if (rel) return new Date(rel).getUTCFullYear();
  if (!o) return null;
  const t = db.prepare('SELECT MIN(COALESCE(first_played_at, last_played_at, first_seen_at)) t FROM entries WHERE game_id = ? AND account_id IS NOT NULL').get(gameId)?.t;
  return t ? new Date(t).getFullYear() : null;
};
/** The original, only when it came out before this version (a remaster the same year is, to a player, the same release). */
export function originalBefore(db, gameId, { now = Date.now() } = {}) {
  const o = originalOf(db, gameId, { now });
  const vy = versionYear(db, gameId, o);
  return o && o.year && vy && o.year < vy ? { ...o, version: { ...o.version, year: vy } } : null;
}
