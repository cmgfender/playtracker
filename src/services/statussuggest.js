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
// suggested; and Playing for a game in the Backlog or On hold played on MOVED_DAYS days lately. A game that fits more than one takes the first above (a 100% game you still play
// is Completed: the status guide says Completed is "everything done").
import { entrySummaries, combineSummaries } from './achievements.js';
import { ENTRY_HISTORY } from './played.js';
import { dayKey, sessionMemo } from './stats.js';

export const PLAYING_DAYS = 21;
/** Days of play in the last PLAYING_DAYS that make a Backlog or On hold game one you are playing. */
export const MOVED_DAYS = 3;
/** The key that keeps a suggestion you turned down from being made again. */
export const suggestKey = (gameId, status) => `suggest:${gameId}:${status}`;
const DAY = 86_400_000;
const startOfDay = (t) => { const d = new Date(t); d.setHours(12, 0, 0, 0); return d.getTime(); };

/**
 * Suggestions for the games with no status. Returns { items: [{ game_id, title, cover_url, status,
 * why, last_played_at, minutes }], counts: { completed, playing, backlog }, total }, the newest play first.
 */
export function statusSuggestions(db, { now = Date.now() } = {}) {
  // (the last play session per copy read once, grouped, kept until a session changes, and joined in JS: as a subquery per game
  // SQLite scanned every play session for each game, 30 s on 1,500 games and 50,000 sessions)
  const rows = db.prepare(`
    SELECT g.id, g.title, g.cover_url, COALESCE(g.started_on, g.beaten_on, g.completed_on, g.dropped_on) dated,
      MAX(${ENTRY_HISTORY}) played_entry,
      SUM(CASE WHEN e.excluded = 0 THEN e.playtime_min ELSE 0 END) minutes,
      MAX(CASE WHEN e.excluded = 0 THEN e.last_played_at END) entry_last,
      SUM(CASE WHEN e.excluded = 0 AND e.account_id IS NOT NULL THEN 1 ELSE 0 END) owned
    FROM games g JOIN entries e ON e.game_id = g.id
    WHERE g.status = 'unset' AND g.hidden = 0
    GROUP BY g.id`).all();
  const entries = db.prepare(`SELECT e.id, e.game_id, e.ach_v, e.ach_at, e.ach_total, e.meta FROM entries e JOIN games g ON g.id = e.game_id
    WHERE g.status = 'unset' AND g.hidden = 0 AND e.excluded = 0`).all();
  const lastSittings = sessionMemo(db, 'last-sittings', () => new Map(db.prepare(`SELECT entry_id, MAX(COALESCE(ended_at, started_at, window_end)) t
    FROM sessions NOT INDEXED WHERE kind = 'play' GROUP BY entry_id`).all().map((r) => [r.entry_id, r.t])));
  const sessionLast = new Map();
  for (const e of entries) sessionLast.set(e.game_id, Math.max(sessionLast.get(e.game_id) || 0, lastSittings.get(e.id) || 0));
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
    const last = Math.max(r.entry_last || 0, sessionLast.get(r.id) || 0) || null;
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
    } else if (r.owned > 0 && !r.played_entry && !last && !r.dated) {
      // (a game with a start, finish or drop date was played somewhere, so it is no backlog)
      status = 'backlog';
      why = 'Owned, never played';
    }
    if (status && !skipped.has(suggestKey(r.id, status))) items.push({ game_id: r.id, title: r.title, cover_url: r.cover_url, status, why, last_played_at: last, minutes });
  }
  // games in the Backlog or On hold that you have taken up again: play on MOVED_DAYS or more days in
  // the last PLAYING_DAYS, the last of them this week (tracked or logged play, never estimates).
  // Suggested as Playing beside the rest (from: what they say now)
  const moved = db.prepare(`SELECT g.id, g.title, g.cover_url, g.status, COUNT(DISTINCT p.day) days, MAX(p.day) last_day,
      SUM(p.minutes) recent
    FROM games g JOIN play_days p ON p.game_id = g.id AND p.excluded = 0 AND p.estimated = 0 AND p.day >= ? AND p.day <= ?
    WHERE g.status IN ('backlog', 'paused') AND g.hidden = 0
    GROUP BY g.id HAVING days >= ? AND last_day >= ?`).all(dayKey(now - (PLAYING_DAYS - 1) * DAY), dayKey(now), MOVED_DAYS, dayKey(now - 6 * DAY));
  for (const r of moved) {
    if (skipped.has(suggestKey(r.id, 'playing'))) continue;
    const said = r.status === 'backlog' ? 'In your Backlog' : 'On hold';
    const lastAt = db.prepare(`SELECT MAX(COALESCE(s.ended_at, s.started_at, s.window_end)) t FROM sessions s JOIN entries e ON e.id = s.entry_id
      WHERE e.game_id = ? AND e.excluded = 0 AND s.kind = 'play'`).get(r.id).t || null;
    items.push({ game_id: r.id, title: r.title, cover_url: r.cover_url, status: 'playing', from: r.status,
      why: `${said}, but played on ${r.days} days in the last 3 weeks`, last_played_at: lastAt, minutes: Math.round(r.recent) });
  }
  const order = { completed: 0, playing: 1, backlog: 2 };
  items.sort((a, b) => order[a.status] - order[b.status] || (b.last_played_at || 0) - (a.last_played_at || 0) || a.title.localeCompare(b.title));
  const counts = { completed: 0, playing: 0, backlog: 0 };
  for (const x of items) counts[x.status]++;
  return { items, counts, total: items.length };
}
