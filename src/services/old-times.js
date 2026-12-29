// @ts-check
import { flushRollups } from './rollup.js';

const MIN = 60_000;
/** The setting that says it was done. */
export const OLD_TIMES = 'old_times_fixed';

// A restored library intentionally has no live presence. Check the saved
// evidence while it is available and only copy a current backup if needed.
const lateSessions = `SELECT DISTINCT s.id, s.entry_id, s.minutes, s.started_at, s.ended_at, e.account_id
      FROM presence p JOIN sessions s ON s.id = p.session_id AND s.started_at = p.started_at JOIN entries e ON e.id = s.entry_id
      WHERE p.account_id = e.account_id AND p.ext_id = e.ext_id AND (s.basis IS NULL OR s.basis NOT LIKE 'moved%')
      AND s.kind = 'play' AND s.source = 'sync' AND e.account_id IS NOT NULL AND s.ended_at - s.minutes * ${MIN} < s.started_at - ${MIN}`;
const playthroughs = `SELECT id, first_played_at, last_played_at, hist FROM entries e
      WHERE account_id IS NULL AND ext_id LIKE 'playthrough:%' AND json_valid(hist) AND json_type(hist, '$.manual') = 'object'
        AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.entry_id = e.id AND s.source <> 'inferred')`;

export function needsTimeRepair(db) {
  return !!db.prepare(lateSessions + ' LIMIT 1').get() || !!db.prepare(playthroughs + `
    AND (json_extract(hist, '$.manual.start') IS NOT first_played_at
      OR COALESCE(json_extract(hist, '$.manual.end'), json_extract(hist, '$.manual.start')) IS NOT last_played_at)
    LIMIT 1`).get();
}

/**
 * Once per library: times written under older rules are put as the same thing is written today.
 *
 *  - A session that live presence saw late, saved before syncs began it earlier (sync/run.js fitStart),
 *    held more minutes than its times ("9:47 - 10:12 AM, 34m"). It begins that much earlier, never before
 *    the account's previous session ended. Only one that still begins where presence saw it begin: times
 *    a person set stay as they are.
 *  - A playthrough whose dates were changed before a change wrote them to the copy as well: it charted one
 *    set of years and said it was first and last played in others. (One with sessions of its own is left be:
 *    those may have moved its last play.)
 *
 * No minutes change. Returns { sessions, plays }, how many of each were put right.
 */
export function fixOldTimes(db) {
  const done = { sessions: 0, plays: 0 };
  if (db.prepare('SELECT 1 FROM settings WHERE key = ?').get(OLD_TIMES)) return done;
  db.exec('BEGIN IMMEDIATE');
  try {
    const late = db.prepare(lateSessions + ' ORDER BY s.started_at').all();
    const before = db.prepare(`SELECT MAX(s.ended_at) t FROM sessions s JOIN entries e ON e.id = s.entry_id
      WHERE e.account_id = ? AND s.id != ? AND s.kind = 'play' AND s.ended_at <= ?`);
    // (or another game seen running before it)
    const seen = db.prepare(`SELECT MAX(COALESCE(p.ended_at, p.last_seen_at)) t FROM presence p
      WHERE p.account_id = ? AND p.session_id IS NOT 0 AND p.ext_id != (SELECT ext_id FROM entries WHERE id = ?) AND COALESCE(p.ended_at, p.last_seen_at) <= ?`);
    const move = db.prepare('UPDATE sessions SET started_at = ?, window_start = MIN(COALESCE(window_start, ?), ?) WHERE id = ?');
    for (const s of late) {
      const floor = Math.max(before.get(s.account_id, s.id, s.started_at)?.t ?? 0, seen.get(s.account_id, s.entry_id, s.started_at)?.t ?? 0);
      const start = Math.max(s.ended_at - s.minutes * MIN, floor);
      if (start >= s.started_at) continue;
      move.run(start, start, start, s.id);
      done.sessions++;
    }
    const put = db.prepare('UPDATE entries SET first_played_at = ?, last_played_at = ? WHERE id = ?');
    for (const e of db.prepare(playthroughs).all()) {
      const m = JSON.parse(e.hist).manual;
      const start = m.start ?? null;
      const end = m.end ?? start;
      if (!end || (start === e.first_played_at && end === e.last_played_at)) continue;
      put.run(start, end, e.id);
      done.plays++;
    }
    db.prepare("INSERT INTO settings(key, value) VALUES (?, 'true') ON CONFLICT(key) DO NOTHING").run(OLD_TIMES);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  if (done.sessions) flushRollups(db);
  return done;
}

/** After a restore: the library came as it was then, so it is looked through again. */
export function fixRestoredTimes(db) {
  db.prepare('DELETE FROM settings WHERE key = ?').run(OLD_TIMES);
  return fixOldTimes(db);
}
