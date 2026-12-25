import { playedOn } from './playedon.js';
import { prepared } from '../util.js';
import { normalizeTitle } from './titles.js';
import { fillDates, DATE_FIELDS } from './statusdates.js';
import { moveTimer } from './timer.js';
import { forgetAnswers, fulfilWishes, markPlayingNow } from './status.js';

// Helpers for games / entries shared by sync, import and the API.

export function mergeCandidate(db, title, accepts) {
  if (accepts) return prepared(db, 'SELECT * FROM games WHERE norm_title=? AND merge_locked=0 ORDER BY id').all(normalizeTitle(title)).find(accepts);
  return prepared(db, 'SELECT * FROM games WHERE norm_title = ? AND merge_locked = 0 ORDER BY id LIMIT 1').get(normalizeTitle(title));
}

export function findOrCreateGame(db, { title, coverUrl }, { autoMerge = true, now = Date.now(), accepts } = {}) {
  if (autoMerge) {
    const g = mergeCandidate(db, title, accepts);
    if (g) {
      if (!g.cover_url && coverUrl) prepared(db, 'UPDATE games SET cover_url = ? WHERE id = ?').run(coverUrl, g.id);
      return g.id;
    }
  }
  const r = prepared(db, 'INSERT INTO games(title, norm_title, cover_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(cleanTitle(title), normalizeTitle(title), coverUrl || null, now, now);
  forgetAnswers(db, Number(r.lastInsertRowid));
  return Number(r.lastInsertRowid);
}

export function cleanTitle(title) {
  return String(title || 'Untitled').replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();
}

/** The local "manual" entry of a game, used for hand-logged sessions. */
export function manualEntry(db, gameId, now = Date.now(), { system, session = false } = {}) {
  const extId = `game:${gameId}`;
  // a counted one first: new play must not land in an entry excluded as a double count
  const copies = db.prepare("SELECT * FROM entries WHERE account_id IS NULL AND platform = 'manual' AND game_id = ? AND excluded = 0 ORDER BY id").all(gameId);
  if (copies.length) {
    if (system) {
      // Adding the same system again must never relabel the first copy.
      const key = playedOn(system).platform;
      const match = copies.find(row => {
        const label = JSON.parse(row.meta || '{}')?.played_on;
        return label && playedOn(label).platform === key;
      });
      if (match) return match;
    } else if (session && copies.length > 1) {
      // A session entered against the grouped game has no console selected.
      // Reuse a neutral log instead of attributing it to the oldest copy.
      const neutral = copies.find(plainLog);
      if (neutral) return neutral;
    } else return copies[0];
  }
  const g = db.prepare('SELECT title FROM games WHERE id = ?').get(gameId);
  // (its id names the game and the moment: an earlier one made in the same millisecond and since moved
  // to another game still holds that name - a script adding and merging in a burst - so the next free one is taken)
  const taken = db.prepare("SELECT 1 FROM entries WHERE platform = 'manual' AND ext_id = ?");
  let ext = `${extId}:${now}`;
  for (let i = 2; taken.get(ext); i++) ext = `${extId}:${now}:${i}`;
  const r = db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, first_seen_at) VALUES (NULL, ?, 'manual', ?, ?, ?)")
    .run(gameId, ext, g?.title || 'Manual', now);
  return db.prepare('SELECT * FROM entries WHERE id = ?').get(r.lastInsertRowid);
}

/** Remove games that no longer have any entries. */
export function pruneEmptyGames(db) {
  db.prepare('DELETE FROM games WHERE id NOT IN (SELECT DISTINCT game_id FROM entries)').run();
}

// How far along a status says you are, for a merge of two copies of one game
const MERGE_RANK = { unset: 0, wishlist: 1, backlog: 2, paused: 3, playing: 4, dropped: 4, beaten: 5, completed: 6 };

// A console label, release selection, retained catalog ID or dated baseline
// belongs to its own copy, even when two copies share a library game.
function plainLog(row) {
  return !row.baseline_min && !row.first_played_at && !row.ach_at && !row.ach_total &&
    (!row.meta || row.meta === '{}') && (!row.hist || row.hist === '{}');
}

/** Move all source entries into the target. Combine only plain manual logs. */
export function mergeGames(db, targetId, sourceIds) {
  const now = Date.now();
  const target = db.prepare('SELECT * FROM games WHERE id = ?').get(targetId);
  if (!target) throw Object.assign(new Error('Target game not found'), { status: 404 });
  for (const sid of sourceIds) {
    if (sid === targetId) continue;
    const src = db.prepare('SELECT * FROM games WHERE id = ?').get(sid);
    if (!src) continue;
    db.prepare('UPDATE entries SET game_id = ? WHERE game_id = ?').run(targetId, sid);
    // keep the richest metadata
    db.prepare(`UPDATE games SET
      cover_url = COALESCE(cover_url, ?), rating = COALESCE(rating, ?),
      notes = CASE WHEN COALESCE(notes,'') = '' THEN ? WHEN COALESCE(?, '') = '' THEN notes ELSE notes || char(10) || ? END,
      favorite = MAX(favorite, ?),
      have_via = CASE WHEN have IS NULL THEN ? ELSE have_via END, have = COALESCE(have, ?),
      paid = CASE WHEN paid IS NULL AND ? IS NULL THEN NULL ELSE COALESCE(paid, 0) + COALESCE(?, 0) END, updated_at = ?
      WHERE id = ?`).run(src.cover_url, src.rating, src.notes, src.notes, src.notes, src.favorite, src.have_via, src.have, src.paid, src.paid, now, targetId);
    // the status: the target's, unless it says less than the other's - no status, a wish, or a
    // backlog the other copy shows you played (a Completed duplicate merged into a Backlog one is
    // Completed). A wish never comes in over play (fulfilWishes runs at the end)
    const cur = db.prepare('SELECT status FROM games WHERE id = ?').get(targetId).status;
    if (MERGE_RANK[src.status] > MERGE_RANK[cur] && (cur === 'unset' || cur === 'wishlist' || (cur === 'backlog' && MERGE_RANK[src.status] > MERGE_RANK.backlog))) {
      db.prepare('UPDATE games SET status = ? WHERE id = ?').run(src.status, targetId);
    }
    // "Still playing?" counts from the later of the two copies' "yes, playing" (the other's play
    // comes in with the merge, and must not make a game you just set Playing look forgotten)
    const still = db.prepare('SELECT MAX(created_at) t FROM dismissed_duplicates WHERE key IN (?, ?)').get(`still:${targetId}`, `still:${sid}`).t;
    if (still) markPlayingNow(db, targetId, still);
    // when you started, beat, completed or dropped it: the target's own dates win, the other's fill gaps
    fillDates(db, targetId, Object.fromEntries(DATE_FIELDS.map((f) => [f, src[f]])), { now });
    // "Not now" / "Never suggest" follow the game into the merge (the target's own choice wins)
    db.prepare('UPDATE OR IGNORE suggest_feedback SET game_id = ? WHERE game_id = ?').run(targetId, sid);
    // so do the day you rated it and the forecast first shown for it
    db.prepare('UPDATE OR IGNORE rating_dates SET game_id = ? WHERE game_id = ?').run(targetId, sid);
    db.prepare('UPDATE OR IGNORE game_forecasts SET game_id = ? WHERE game_id = ?').run(targetId, sid);
    // IGDB metadata too, when the target has none of its own
    if (!db.prepare('SELECT 1 FROM game_meta WHERE game_id = ?').get(targetId) && db.prepare('SELECT 1 FROM game_meta WHERE game_id = ?').get(sid)) {
      db.prepare('UPDATE game_meta SET game_id = ? WHERE game_id = ?').run(targetId, sid);
      db.prepare('UPDATE game_tags SET game_id = ? WHERE game_id = ?').run(targetId, sid);
    }
    moveTimer(db, src, target);
    db.prepare('DELETE FROM games WHERE id = ?').run(sid);
  }
  // Keep counted and excluded sessions apart. Never fold a distinguished copy.
  const manuals = db.prepare("SELECT * FROM entries WHERE account_id IS NULL AND platform = 'manual' AND game_id = ? ORDER BY id").all(targetId);
  const keep = {};
  for (const m of manuals) {
    if (!plainLog(m)) continue;
    const k = keep[m.excluded];
    if (!k) { keep[m.excluded] = m; continue; }
    db.prepare('UPDATE sessions SET entry_id = ? WHERE entry_id = ?').run(k.id, m.id);
    db.prepare(`UPDATE entries SET playtime_min = playtime_min + ?,
      last_played_at = NULLIF(MAX(COALESCE(last_played_at,0), COALESCE(?,0)),0),
      last_synced_at = NULLIF(MAX(COALESCE(last_synced_at,0), COALESCE(?,0)),0)
      WHERE id = ?`).run(m.playtime_min, m.last_played_at, m.last_synced_at, k.id);
    db.prepare('DELETE FROM entries WHERE id = ?').run(m.id);
  }
  // a wish merged into a game with play (or a target on the wish list given the other's play)
  fulfilWishes(db, { now, gameIds: [targetId] });
}

/** Detach an entry into its own game. */
export function splitEntry(db, entryId) {
  const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(entryId);
  if (!e) throw Object.assign(new Error('Entry not found'), { status: 404 });
  const count = db.prepare('SELECT COUNT(*) n FROM entries WHERE game_id = ?').get(e.game_id).n;
  if (count < 2) return e.game_id;
  const now = Date.now();
  const r = db.prepare('INSERT INTO games(title, norm_title, cover_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(cleanTitle(e.title), normalizeTitle(e.title), e.cover_url, now, now);
  const gid = Number(r.lastInsertRowid);
  forgetAnswers(db, gid);
  db.prepare('UPDATE entries SET game_id = ? WHERE id = ?').run(gid, entryId);
  return gid;
}
