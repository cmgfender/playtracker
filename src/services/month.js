// Month in review (GET /stats/month/:month): Year in review for one month. Same rules as the year:
// history from before tracking counts in the total and is told apart, days, streaks and sessions
// rest on tracked play, a finish counts by its date, never by when the record was edited, and games
// you hid count in every figure and are not named.
import { memo, computeStats, hiddenGames, comparePeriod, periodHighlights, firstPlayedIn, dayKey, parseDay } from './stats.js';
import { finishedIn } from './statusdates.js';
import { HttpError } from '../util.js';

const DAY = 86_400_000;
export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The month to open first: the last one that is over and has play, else the current one. */
export function latestMonth(db, now = Date.now()) {
  const cur = dayKey(now).slice(0, 7);
  const last = db.prepare('SELECT MAX(day) d FROM play_days WHERE excluded = 0 AND estimated IN (0, 1) AND day < ?').get(`${cur}-01`).d;
  return last ? last.slice(0, 7) : cur;
}

/** The longest run of days in a row among `days` (YYYY-MM-DD, in order). */
function longestRun(days) {
  let best = 0; let run = 0; let prev = null;
  for (const k of days) {
    const t = parseDay(k);
    run = prev != null && Math.round((t - prev) / DAY) === 1 ? run + 1 : 1;
    best = Math.max(best, run); prev = t;
  }
  return best;
}

export function monthInReview(db, month, { weekStartsOn = 1, estimates = 'include' } = {}) {
  if (!MONTH_RE.test(month)) throw new HttpError(400, 'month must be YYYY-MM or latest');
  const cur = dayKey(Date.now()).slice(0, 7);
  if (month > cur) throw new HttpError(400, 'That month has not started yet');
  return memo(db, `month:${month}:${weekStartsOn}:${estimates}`, () => {
    const range = `month:${month}`;
    const s = computeStats(db, { range, group: 'day', weekStartsOn, estimates, named: true });
    const h = periodHighlights(db, { range, weekStartsOn, named: true });
    const unnamed = hiddenGames(db);
    const from = `${month}-01`;
    const to = `${month}-31`; // (days compare as text: past the end of a shorter month is harmless)
    const est = estimates === 'exclude' ? '= 0' : 'IN (0, 1)';
    const edge = (sql, day) => db.prepare(`SELECT ${sql} d FROM play_days WHERE excluded = 0 AND estimated ${est} AND day ${sql.startsWith('MAX') ? '<' : '>'} ?`).get(day).d?.slice(0, 7) || null;
    // a finish dated only by its year belongs to no month
    const done = finishedIn(db, from, to).filter((x) => x.on.length >= 7);
    const days = s.series.map((x) => ({ day: x.key, minutes: Math.max(0, x.minutes - x.estimated) }));
    const p = comparePeriod(db, { range, group: 'day', weekStartsOn, estimates });
    const fresh = firstPlayedIn(db, { fromDay: from, toDay: to });
    return {
      month,
      current: month === cur, // still running: the numbers are "so far"
      total_minutes: s.total_minutes,
      tracked_minutes: s.tracked_minutes,
      estimated_minutes: s.estimated_minutes,
      sessions: s.sessions,
      games_played: s.games_played,
      days_played: s.days_played,
      top_games: s.top_games.slice(0, 10),
      platforms: s.platforms,
      days,
      busiest_day: s.busiest_day,
      longest_session: s.longest_session,
      longest_streak: longestRun(days.filter((x) => x.minutes >= 1).map((x) => x.day)),
      new_games: fresh.length,
      new_game_list: fresh.filter((g) => !unnamed.has(g.game_id)).slice(0, 20).map((g) => ({ game_id: g.game_id, title: g.title, cover_url: g.cover_url, first: parseDay(g.first) })),
      achievements: h.achievements,
      finished: new Set(done.map((x) => x.game_id)).size,
      finished_list: done.filter((x) => !unnamed.has(x.game_id)).slice(0, 50),
      // the month before, like for like (a running month against the same part of the last one); null when
      // tracking had not begun, since that month holds less than was played
      previous: p && !p.before_tracking && p.total_minutes > 0 ? { month: p.range.fromDay.slice(0, 7), total_minutes: p.total_minutes, games_played: p.games_played, days_played: p.days_played } : null,
      prev_month: edge('MAX(day)', from),
      next_month: edge('MIN(day)', to),
    };
  });
}
