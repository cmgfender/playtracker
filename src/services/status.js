// "Playing" means played lately. An import (GameTrack, Yamtrack, a CSV) often carries a "Playing"
// set years ago and never cleared; taken as it is, Home and the library show games you stopped
// long since as current. So:
//  - an imported "Playing" is refused when the last play known (the file's own last-played date or
//    what Vestigo knows) is older than PLAYING_DAYS; the game's status is then left as it was
//  - a game you have as "Playing" with no play for STILL_PLAYING_DAYS is asked about ("Still
//    playing?"), once: answering "yes" keeps it off the list until another STILL_PLAYING_DAYS pass
// Vestigo's own export is your library as you left it: its statuses are restored as they are.

const DAY = 86400000;
export const PLAYING_DAYS = 60;
export const STILL_PLAYING_DAYS = 90;
// the "yes, still playing" answers live beside the duplicate-page answers, so the undo journal
// (changes.js) already takes them back
const KEY = (gameId) => `still:${gameId}`;

/** The last time a game was really played: copies' last-played dates and logged or synced sessions (never Vestigo's own date guesses). */
export function lastPlayOf(db, gameId, { counted = false } = {}) {
  // counted: only copies that count (a copy you set to not count says nothing of when you played)
  const ex = counted ? ' AND excluded = 0' : '';
  const r = db.prepare(`SELECT MAX(t) t FROM (
      SELECT MAX(last_played_at) t FROM entries WHERE game_id = ? AND last_played_at > 0${ex}
      UNION ALL
      SELECT MAX(COALESCE(s.ended_at, s.started_at, s.window_end)) t FROM sessions s JOIN entries e ON e.id = s.entry_id
        WHERE e.game_id = ? AND s.source <> 'inferred' AND s.minutes > 0${counted ? ' AND e.excluded = 0' : ''})`).get(gameId, gameId);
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
