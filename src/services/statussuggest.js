// Suggested statuses: a new library has none set, so Playing, the backlog and what you finished all
// look empty. These are suggestions from what the platforms already say, shown for you to accept:
// nothing is stored until you do (and then as one fix, undoable from Recent fixes).
//
//   completed  every achievement unlocked on a platform (a Platinum, 100%)
//   playing    played in the last PLAYING_DAYS days (tracked or logged play, or the platform's
//              last-played date: estimated and assumed history never makes a game Playing)
//   backlog    owned on a platform and never played
//
// Only games with no status, not hidden, with at least one counted copy from a platform, are
// suggested. A game that fits more than one takes the first above (a 100% game you still play
// is Completed: the status guide says Completed is "everything done").
import { entrySummaries, combineSummaries } from './achievements.js';

export const PLAYING_DAYS = 21;
/** The key that keeps a suggestion you turned down from being made again. */
export const suggestKey = (gameId, status) => `suggest:${gameId}:${status}`;
const DAY = 86_400_000;
const startOfDay = (t) => { const d = new Date(t); d.setHours(12, 0, 0, 0); return d.getTime(); };

/**
 * Suggestions for the games with no status. Returns { items: [{ game_id, title, cover_url, status,
 * why, last_played_at, minutes }], counts: { completed, playing, backlog }, total }, the newest play first.
 */
export function statusSuggestions(db, { now = Date.now() } = {}) {
  const rows = db.prepare(`
    SELECT g.id, g.title, g.cover_url, COALESCE(g.started_on, g.beaten_on, g.completed_on, g.dropped_on) dated,
      SUM(CASE WHEN e.excluded = 0 THEN e.playtime_min ELSE 0 END) minutes,
      MAX(CASE WHEN e.excluded = 0 THEN e.last_played_at END) entry_last,
      (SELECT MAX(COALESCE(s.ended_at, s.started_at, s.window_end)) FROM sessions s JOIN entries e2 ON e2.id = s.entry_id
        WHERE e2.game_id = g.id AND e2.excluded = 0 AND s.kind = 'play') session_last,
      SUM(CASE WHEN e.excluded = 0 AND e.account_id IS NOT NULL THEN 1 ELSE 0 END) owned
    FROM games g JOIN entries e ON e.game_id = g.id
    WHERE g.status = 'unset' AND g.hidden = 0
    GROUP BY g.id`).all();
  if (!rows.length) return { items: [], counts: { completed: 0, playing: 0, backlog: 0 }, total: 0 };
  const entries = db.prepare(`SELECT e.id, e.game_id, e.ach_v, e.ach_at, e.ach_total, e.meta FROM entries e JOIN games g ON g.id = e.game_id
    WHERE g.status = 'unset' AND g.hidden = 0 AND e.excluded = 0`).all();
  const sums = entrySummaries(db, entries);
  const byGame = new Map();
  for (const e of entries) {
    if (!byGame.has(e.game_id)) byGame.set(e.game_id, []);
    byGame.get(e.game_id).push(sums.get(e.id) ?? null);
  }
  // suggestions you left unticked are not made again (the same status for the same game)
  const skipped = new Set(db.prepare(`SELECT key FROM dismissed_duplicates WHERE key LIKE 'suggest:%'`).all().map((r) => r.key));
  const items = [];
  for (const r of rows) {
    const ach = combineSummaries(byGame.get(r.id) || []);
    const last = Math.max(r.entry_last || 0, r.session_last || 0) || null;
    const minutes = r.minutes || 0;
    let status = null; let why = '';
    if (ach?.completed && ach.total > 0) {
      status = 'completed';
      why = ach.grades?.platinum ? 'Platinum earned' : `Every achievement unlocked (${ach.total})`;
    } else if (last && now - last <= PLAYING_DAYS * DAY && last <= now + DAY) {
      status = 'playing';
      // calendar days where the person is (9 PM yesterday is "yesterday", not "today")
      const days = Math.max(0, Math.round((startOfDay(now) - startOfDay(last)) / DAY));
      why = days === 0 ? 'Played today' : days === 1 ? 'Played yesterday' : `Played ${days} days ago`;
    } else if (r.owned > 0 && minutes === 0 && !last && !r.dated) {
      // (a game with a start, finish or drop date was played somewhere, so it is no backlog)
      status = 'backlog';
      why = 'Owned, never played';
    }
    if (status && !skipped.has(suggestKey(r.id, status))) items.push({ game_id: r.id, title: r.title, cover_url: r.cover_url, status, why, last_played_at: last, minutes });
  }
  const order = { completed: 0, playing: 1, backlog: 2 };
  items.sort((a, b) => order[a.status] - order[b.status] || (b.last_played_at || 0) - (a.last_played_at || 0) || a.title.localeCompare(b.title));
  const counts = { completed: 0, playing: 0, backlog: 0 };
  for (const x of items) counts[x.status]++;
  return { items, counts, total: items.length };
}
