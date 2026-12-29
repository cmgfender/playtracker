// @ts-check
// The sync history kept to what is worth keeping. An account checked every hour adds 8,760 rows a year,
// nearly all of them "found nothing new". Once such a row is half a year old it goes. A sync that
// changed anything, or that any play or reading came from, stays for good.

import { unmemoized } from '../stats.js';
import { INTERRUPTED } from '../sync.js';

const HOUR = 3600_000;
const DAY = 24 * HOUR;
export const QUIET_SYNC_DAYS = 180;
const NEWEST = 50; // of each account, whatever their age: the retry delay and the sign-in warning read these
const USAGE_DAYS = 30; // API calls by the hour: only the last day is ever shown
const BATCH = 500; // the server answers nothing meanwhile: a long history goes over several rounds

/** Remove one batch of old syncs that changed nothing, and old API call counts. Returns whether more may be left. */
export function trimSyncs(db, now = Date.now()) {
  let left = BATCH; let callsLeft = BATCH;
  const oldHour = Math.floor((now - USAGE_DAYS * DAY) / HOUR);
  for (const { id } of db.prepare('SELECT id FROM accounts').all()) {
    // As with syncs, share one allowance for hourly readings across the
    // entire library. A household with many accounts still gets a short turn.
    if (!left && !callsLeft) break;
    if (callsLeft) {
      const calls = unmemoized(db, db.prepare(`DELETE FROM api_usage WHERE account_id = ? AND hour IN
        (SELECT hour FROM api_usage WHERE account_id = ? AND hour < ? LIMIT ?)`).run(id, id, oldHour, callsLeft));
      callsLeft -= Number(calls.changes);
    }
    if (!left) continue;
    const newest = db.prepare('SELECT id FROM syncs WHERE account_id = ? AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 1 OFFSET ?').get(id, NEWEST - 1);
    if (!newest) continue;
    // signInProblem ignores interrupted starts. The last real answer may
    // be older than every row kept for the visible history.
    const answer = db.prepare(`SELECT id FROM syncs WHERE account_id = ? AND finished_at IS NOT NULL
      AND COALESCE(error, '') != ? ORDER BY id DESC LIMIT 1`).get(id, INTERRUPTED);
    // (the account's first sync says since when its play is tracked: sync/run.js)
    const first = db.prepare('SELECT MIN(started_at) t FROM syncs WHERE account_id = ?').get(id).t;
    left -= Number(unmemoized(db, db.prepare(`DELETE FROM syncs WHERE id IN (
      SELECT s.id FROM syncs s WHERE s.account_id = ? AND s.started_at > ? AND s.started_at < ? AND s.id < ? AND s.id IS NOT ?
        AND s.finished_at IS NOT NULL AND s.initial = 0 AND s.games_changed = 0 AND s.games_new = 0
        AND s.sessions_created = 0 AND s.minutes_added = 0 AND s.baseline_minutes = 0
        AND NOT EXISTS (SELECT 1 FROM sessions x WHERE x.sync_id = s.id)
        AND NOT EXISTS (SELECT 1 FROM snapshots x WHERE x.sync_id = s.id)
      LIMIT ?)`).run(id, first, now - QUIET_SYNC_DAYS * DAY, newest.id, answer?.id ?? null, left)).changes);
  }
  return !callsLeft || !left;
}
