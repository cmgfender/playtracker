// "Playing" means played lately. An import (GameTrack, Yamtrack, a CSV) often carries a "Playing"
// set years ago and never cleared; taken as it is, Home and the library show games you stopped
// long since as current. So:
//  - an imported "Playing" is refused when the last play known (the file's own last-played date or
//    what Vestigo knows) is older than PLAYING_DAYS; the game's status is then left as it was
//  - a game you have as "Playing" with no play for STILL_PLAYING_DAYS is asked about ("Still
//    playing?"), once: answering "yes" keeps it off the list until another STILL_PLAYING_DAYS pass
// Vestigo's own export is your library as you left it: its statuses are restored as they are.

import { prepared } from '../util.js';

const DAY = 86400000;
export const PLAYING_DAYS = 60;
export const STILL_PLAYING_DAYS = 90;
// the "yes, still playing" answers live beside the duplicate-page answers, so the undo journal
// (changes.js) already takes them back
const KEY = (gameId) => `still:${gameId}`;

/**
 * A new game starts with nothing answered about it. Its id may have been a deleted game's (SQLite hands the
 * highest one out again), and what you said about that one is kept by id: still playing, a status or a check
 * turned down, the day a status was set.
 */
export function forgetAnswers(db, gameId) {
  prepared(db, `DELETE FROM dismissed_duplicates WHERE key = ? OR (key >= ? AND key < ?) OR (key >= ? AND key < ?)
    OR (key >= 'check:' AND key < 'check;' AND (key LIKE ? OR key LIKE ?))`)
    .run(KEY(gameId), `suggest:${gameId}:`, `suggest:${gameId};`, `stamp:${gameId}:`, `stamp:${gameId};`, `check:%:${gameId}`, `check:gone:${gameId}:%`);
}

/**
 * The last time a game was really played: copies' last-played dates, logged or synced sessions and
 * play the app saw live (presence: watched before its minutes reach a sync), never Vestigo's own
 * date guesses.
 */
export function lastPlayOf(db, gameId, { counted = false, before = null } = {}) {
  // counted: only copies that count (a copy you set to not count says nothing of when you played)
  const ex = counted ? ' AND excluded = 0' : '';
  // before: only play that ended by then (what had happened at that moment)
  // (and only days known: the days a lump over a gap was spread on are Vestigo's guess, not when you played)
  const by = (t) => (before == null ? '' : ` AND ${t} <= ${Math.floor(Number(before))}${t === end ? " AND COALESCE(s.basis, '') NOT IN ('gap', 'spread')" : ''}`);
  const end = 'COALESCE(s.ended_at, s.started_at, s.window_end)';
  // (asked for many games in a row: compiled once, but for a moment, which is written into it)
  const r = (before == null ? prepared : (d, sql) => d.prepare(sql))(db, `SELECT MAX(t) t FROM (
      SELECT MAX(last_played_at) t FROM entries WHERE game_id = ? AND last_played_at > 0${ex}${by('last_played_at')}
      UNION ALL
      SELECT MAX(${end}) t FROM sessions s JOIN entries e ON e.id = s.entry_id
        WHERE e.game_id = ? AND s.source <> 'inferred' AND s.minutes > 0${counted ? ' AND e.excluded = 0' : ''}${by(end)}
      UNION ALL
      SELECT MAX(p.last_seen_at) t FROM presence p JOIN entries e ON e.account_id = p.account_id AND e.ext_id = p.ext_id
        WHERE e.game_id = ?${counted ? ' AND e.excluded = 0' : ''}${by('p.last_seen_at')})`).get(gameId, gameId, gameId);
  return r?.t || null;
}

/** The status an import may set: "playing" is refused (null: left as it is) when the last play known is older than PLAYING_DAYS. */
export function importedStatus(db, gameId, status, { now = Date.now(), lastPlayed = null } = {}) {
  if (status !== 'playing') return status;
  // (with no date at all there is nothing to say it is stale: taken, and asked about after 90 days)
  const last = Math.max(lastPlayed || 0, (gameId && lastPlayOf(db, gameId)) || 0);
  return !last || now - last <= PLAYING_DAYS * DAY ? 'playing' : null;
}

/** Games marked Playing that have not been played in STILL_PLAYING_DAYS, oldest play first. */
export function stillPlaying(db, { now = Date.now(), gameId = null } = {}) {
  const asked = new Map(db.prepare("SELECT key, created_at FROM dismissed_duplicates WHERE key LIKE 'still:%'").all().map((r) => [r.key, r.created_at]));
  const out = [];
  const games = gameId ? db.prepare("SELECT id, title, cover_url, updated_at FROM games WHERE status = 'playing' AND id = ?").all(gameId)
    : db.prepare("SELECT id, title, cover_url, updated_at FROM games WHERE status = 'playing' AND hidden = 0").all();
  for (const g of games) {
    const last = lastPlayOf(db, g.id);
    // (never played: asked once the status itself is that old)
    const since = Math.max(last || g.updated_at, asked.get(KEY(g.id)) || 0);
    if (now - since < STILL_PLAYING_DAYS * DAY) continue;
    out.push({ game_id: g.id, title: g.title, cover_url: g.cover_url, last_played_at: last, days_idle: last ? Math.floor((now - last) / DAY) : null });
  }
  return out.sort((a, b) => (a.last_played_at || 0) - (b.last_played_at || 0));
}

/** Has the game play on record (minutes on a copy that counts)? A game that has is never a wish. */
export const hasPlay = (db, gameId) => !!db.prepare('SELECT 1 FROM entries WHERE game_id = ? AND excluded = 0 AND playtime_min > 0 LIMIT 1').get(gameId);

/**
 * Play has reached games on your wish list (you bought one and played it, a sync found it, you logged
 * it): they are no wish any more. Playing when that play is recent (PLAYING_DAYS), else no status.
 * Returns the ids changed.
 */
export function fulfilWishes(db, { now = Date.now(), gameIds = null } = {}) {
  if (gameIds && !gameIds.length) return [];
  const only = gameIds ? ` AND g.id IN (${gameIds.map(() => '?').join(',')})` : '';
  const ids = db.prepare(`SELECT DISTINCT g.id FROM games g JOIN entries e ON e.game_id = g.id
    WHERE g.status = 'wishlist' AND e.excluded = 0 AND e.playtime_min > 0${only}`).all(...(gameIds || []).map(Number)).map((r) => r.id);
  const set = db.prepare("UPDATE games SET status = ?, updated_at = ? WHERE id = ? AND status = 'wishlist'");
  for (const id of ids) {
    const st = importedStatus(db, id, 'playing', { now }) || 'unset';
    set.run(st, now, id);
    if (st === 'playing') markPlayingNow(db, id, now);
  }
  return ids;
}

/** You set a game to Playing just now: "Still playing?" counts its days from here, as after a "yes". */
export function markPlayingNow(db, gameId, now = Date.now()) {
  db.prepare('INSERT INTO dismissed_duplicates(key, created_at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET created_at = excluded.created_at').run(KEY(gameId), now);
}

export const STILL_ANSWERS = { playing: 'playing', paused: 'paused', beaten: 'beaten', completed: 'completed', dropped: 'dropped', unset: 'unset' };

/** Answer "Still playing?" for some games: "playing" keeps them and stops asking; any other sets that status. */
export function answerStillPlaying(db, gameIds, answer, { now = Date.now() } = {}) {
  const status = STILL_ANSWERS[answer];
  if (!status) throw new Error(`answer must be one of ${Object.keys(STILL_ANSWERS).join(', ')}`);
  const set = db.prepare('UPDATE games SET status = ?, updated_at = ? WHERE id = ?');
  const keep = db.prepare('INSERT INTO dismissed_duplicates(key, created_at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET created_at = excluded.created_at');
  const drop = db.prepare('DELETE FROM dismissed_duplicates WHERE key = ?');
  for (const id of gameIds) {
    if (status === 'playing') keep.run(KEY(id), now);
    else { set.run(status, now, id); drop.run(KEY(id)); }
  }
  return { game_ids: gameIds, answer };
}
