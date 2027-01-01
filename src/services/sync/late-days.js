// Play a platform dates by the day but hands over late (Nintendo: a Switch left asleep or offline
// uploads its history days afterwards). A read every day then sees three days of play at once, and
// placed in the hours since the last read it all landed on the day it was uploaded.
import { localDay } from '../release-evidence.js';
import { MIN, startOfDay, addDays } from '../sync.js';

const ZONE = 14 * 3_600_000; // the player's days can begin this long before or after ours

/** A title's minutes of each recent day as the platform lists them, by day; null when it lists none. */
export function listedDays(it) {
  const out = {};
  for (const d of it.recentByDay || []) {
    const minutes = Math.round(Number(d.minutes) || 0);
    if (minutes > 0 && localDay(d.day) != null) out[d.day] = (out[d.day] || 0) + minutes;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Exact multi-day totals and the part of `delta` played before the last read `ws`, as sittings for play():
 * what each day's figure grew by since the list of the read before (`before`). Empty when the two lists
 * do not account for it. The days are the player's own calendar, compared only with each other, so a
 * server on another clock moves nothing.
 */
export function lateDays({ entry, it, delta, ws, before, long }) {
  const now = listedDays(it);
  if (!now) return [];
  const grown = [];
  for (const [day, minutes] of Object.entries(now)) {
    const start = localDay(day);
    // (no list kept yet, from before this was: a day after the last play it knew had nothing on it)
    const had = before ? before[day] || 0 : entry.last_played_at && entry.last_played_at < start ? 0 : null;
    if (had == null) return [];
    if (minutes > had) grown.push({ start, end: addDays(start, 1), minutes: minutes - had });
  }
  grown.sort((a, b) => a.start - b.start);
  const total = grown.reduce((sum, d) => sum + d.minutes, 0);
  if (!grown.length || total > delta) return [];
  const last = grown.at(-1);
  const lp = it.lastPlayedAt;
  // Even a few minutes can belong to several days. When every minute is
  // accounted for and the last timestamp agrees, don't let the ordinary
  // one-sitting estimate put a short report entirely on its last day.
  const exact = grown.length > 1 && total === delta && lp < last.end &&
    lp >= last.start + last.minutes * MIN && grown.every(d => d.minutes * MIN <= d.end - d.start);
  const today = startOfDay(ws);
  const out = [];
  for (const d of grown) {
    // the last of them is the day of the last play: late only when that play was over by the last read
    if (!exact && (d === last && lp ? lp >= ws : d.start >= today)) continue;
    const end = Math.min(d.end, exact ? lp : ws);
    const start = exact && ws > d.start && ws + d.minutes * MIN <= end ? ws : d.start;
    const sitting = { minutes: d.minutes, windowStart: start, windowEnd: end, confidence: 'window' };
    if (d === last && lp > d.start - ZONE && lp < d.end + ZONE) {
      // one ordinary sitting ended at the last play; more than that is that day's
      if (d.minutes <= long) Object.assign(sitting, { windowStart: lp - d.minutes * MIN, windowEnd: lp, started: lp - d.minutes * MIN, ended: lp, confidence: 'pinned' });
      else sitting.windowEnd = Math.max(d.start + d.minutes * MIN, Math.min(d.end, lp));
    }
    out.push(sitting);
  }
  return out;
}
