// A newer copy of a file another app keeps its play time in (Playnite, RetroArch, Lutris, ...: launchers.js).
// Such an app counts each game up by itself, so what a later copy has more than the one before is play
// since then: the same thing a sync reports after days without one. It is dated the same way
// (sync/delta.js, step G), and play you logged yourself in those days is part of it.
import { nextDay, startOfDay } from './stats.js';
import { allocate } from './inference.js';
import { intSplit } from './model.js';
import { copyPlatform } from './release-evidence.js';
import { familyOf } from './platforms.js';

const MIN = 60_000;
const HALF_DAY = 12 * 60 * MIN;
const DAY_MAX = 600; // minutes of one game in a day, as after a gap between syncs
const SITTING = 90;

/** What an app's last file said ({ app, at, minutes, from, base, logged }), as Vestigo's own export carries it; null when it is not one. */
export function savedFile(v) {
  if (!v || typeof v !== 'object' || typeof v.app !== 'string' || !v.app || v.app.length > 60) return null;
  const { app, at, minutes, from, base, logged } = v;
  return [at, minutes, from, base, logged].every((n) => Number.isSafeInteger(n) && n >= 0) ? { app, at, minutes, from, base, logged } : null;
}

/**
 * Minutes you logged by hand for this copy's game after `from` and up to the app's last play, on no
 * console named or on this copy's own. (Half a day over: some apps note when the last play began, and
 * a day without a time is its noon.)
 */
export function loggedSince(db, entry, from, lastPlayed) {
  const copies = db.prepare(`SELECT * FROM entries WHERE game_id = ? AND id <> ? AND account_id IS NULL AND platform = 'manual'
    AND excluded = 0 AND COALESCE(ext_id, '') NOT LIKE 'playthrough:%'`).all(entry.game_id, entry.id)
    .filter((e) => !JSON.parse(e.meta || '{}').played_on || familyOf(copyPlatform(e)) === familyOf(entry.platform));
  // (import: a play log that came with a file, or from Vestigo's own export)
  const logged = db.prepare(`SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ? AND kind = 'play' AND source IN ('manual', 'import')
    AND COALESCE(started_at, window_start) > ? AND COALESCE(started_at, window_start) < ?`);
  // (two apps that both count the game: a sitting is part of the new time of one of them)
  const taken = db.prepare(`SELECT COALESCE(SUM(json_extract(hist, '$.file.logged')), 0) m FROM entries
    WHERE game_id = ? AND id <> ? AND excluded = 0 AND json_extract(hist, '$.file.logged') > 0`).get(entry.game_id, entry.id).m;
  return Math.max(0, copies.reduce((sum, e) => sum + logged.get(e.id, from, lastPlayed + HALF_DAY).m, 0) - taken);
}

/**
 * `minutes` over the days from `from` to the day of the last play: [{ start, end, minutes }], about a
 * day for every hour and a half, spaced evenly, the last day always one of them. Empty when the last
 * play is no later or those days cannot hold them: then it is older play the app only found now.
 */
export function newDays(minutes, from, lastPlayed, now) {
  const to = Math.min(now, nextDay(startOfDay(lastPlayed)));
  const days = [];
  for (let d = startOfDay(from); d < to; d = nextDay(d)) {
    const start = Math.max(from, d); const end = Math.min(to, nextDay(d));
    const room = Math.min(DAY_MAX, Math.floor((end - start) / MIN));
    if (room > 0) days.push({ start, end, room });
  }
  const holds = (list) => list.reduce((sum, d) => sum + d.room, 0) >= minutes;
  if (!(minutes > 0) || !(lastPlayed > from) || !holds(days)) return [];
  let chosen;
  for (let k = Math.min(days.length, Math.max(1, Math.round(minutes / SITTING))); ; k++) {
    chosen = k === 1 ? [days.at(-1)] : Array.from({ length: k }, (_, j) => days[Math.round((j * (days.length - 1)) / (k - 1))]);
    if (holds(chosen)) break;
  }
  const split = intSplit(minutes, allocate(minutes, chosen.map(() => 1), { cap: chosen.map((d) => d.room), minDay: 1 }));
  return chosen.map(({ start, end }, i) => ({ start, end: end - 1, minutes: split[i] })).filter((d) => d.minutes > 0);
}
