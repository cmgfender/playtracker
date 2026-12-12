// "I played the original": a remake, remaster or re-release in your library whose original you
// played back then (Metal Gear Solid 4 on PS3 in 2008, its 2026 Master Collection version on Steam).
// The original is a game of its own (versions are separate games, linked by the series data), so
// saying you played it adds that game, with a time you played it: one fix, one Undo.
//
// Library-wide, the versions whose original is not in your library are listed for "Fix my library",
// each asked once: "No" is kept (dismissed_duplicates key original:<game id>).

import { franchiseIndex, gameFranchise } from './franchises.js';
import { normalizeTitle } from './titles.js';
import { cleanTitle } from './library.js';
import { yearless } from './franchises/catalog.js';
import { HttpError } from '../util.js';

/** The kinds of release whose original you may have played first. (A collection holds several; a spin-off is its own game.) */
export const VERSION_KINDS = new Set(['remake', 'remaster', 'rerelease']);
export const ORIGINAL_KEY = (gameId) => `original:${gameId}`;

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
 * Versions in your library whose original is not: "Played any of these the first time round?".
 * Newest version first; the ones you answered No for are left out.
 */
export function originalsToAdd(db, { now = Date.now() } = {}) {
  const no = new Set(db.prepare("SELECT key FROM dismissed_duplicates WHERE key LIKE 'original:%'").all().map((r) => r.key));
  const out = [];
  const seen = new Set();
  for (const r of franchiseIndex(db, { now }).values()) {
    for (const it of r.items) {
      const g = it.game;
      if (!g || !VERSION_KINDS.has(it.kind) || it.of?.length !== 1 || it.partial || seen.has(g.id) || no.has(ORIGINAL_KEY(g.id))) continue;
      const o = r.items.find((x) => x.key === it.of[0].key);
      // the original is yours already (or comes with another version of yours, a collection): nothing to add
      if (!o || o.game || (o.via && o.via.game_id !== g.id)) continue;
      // (a version that came out the same year as its original is not one played "back then")
      if (it.year && o.year && it.year <= o.year) continue;
      seen.add(g.id);
      out.push({ game_id: g.id, title: g.title, cover_url: g.cover_url || null, kind: it.kind, year: it.year || null, minutes: g.minutes || 0, series: r.name,
        original: { title: o.title, year: o.year || null } });
    }
  }
  return out.sort((a, b) => (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title));
}

/**
 * The game that holds the original: yours, or a new one with its name (and its year, where the bare
 * name is the version's too: "Resident Evil 2 (1998)" beside the 2019 "Resident Evil 2").
 */
export function originalGame(db, o, { now = Date.now() } = {}) {
  if (o.game_id) return { id: o.game_id, made: false };
  const bare = (t) => normalizeTitle(yearless(String(t)));
  const sameName = bare(o.title) === bare(o.version.title);
  const title = cleanTitle(sameName && o.year ? `${o.title} (${o.year})` : o.title);
  const norm = normalizeTitle(title);
  // a game of yours already named so (added by hand, not matched to the series yet), never the version itself
  const had = db.prepare('SELECT id FROM games WHERE norm_title = ? AND id != ? AND merge_locked = 0 ORDER BY id LIMIT 1').get(norm, o.version.game_id);
  if (had) return { id: had.id, made: false };
  const id = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(title, norm, now, now).lastInsertRowid);
  return { id, made: true };
}

/** The original, or a 404/400 saying why there is none. */
export function needOriginal(db, gameId, { now = Date.now() } = {}) {
  if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(gameId)) throw new HttpError(404, 'Game not found');
  const o = originalOf(db, gameId, { now });
  if (!o) throw new HttpError(400, 'Vestigo doesn’t know this game as a remake, remaster or re-release of one original. Add the game you played as its own game instead');
  return o;
}
