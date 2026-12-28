import { gameMonthsTo, gameDays, gameTotals, gameYears as yearTotals } from './play-months.js';
import { Columns } from './columns.js';
import { catalogConflicts } from './catalog-conflicts.js';
// Richer stats for charts: punchcard, session lengths, platform / device stacks, "when did I
// play what" timelines, a game's curve, the library overview, year over year and records.
//
// Same rules as stats.js: everything is read from the per-day / per-hour rollups (play_days /
// play_hours) or from indexed aggregates over sessions / entries, never by re-spreading
// sessions, and every answer is memoized until the next write. Local days follow the server
// timezone (TZ), weeks the week_starts_on setting.
//
// Tracked play and estimated (pre-tracking) history are always reported apart, so clients can
// draw history differently (hatched). `estimates` (include | exclude | only) filters them as it
// does on /stats. Time-of-play views (punchcard, session lengths, day / week / streak records)
// use tracked play only: history is spread evenly over a window, so it has no real time of day,
// session lengths or day totals. Excluded entries never count.

import { assumedSql } from './assumed.js';
import { scanRows, HttpError, fmtMinutes } from '../util.js';
import { everFinishedIds, EVER_FINISHED_SQL } from './statusdates.js';
import { memo, unnamedGames, namedKey, resolveRange, groupFor, groupKey, emptySeries, filter, dayKey, parseDay, startOfDay, nextDay, dailyTotals, computeStreaks, streakDays, keptMemo, playRows, playRange, playMemo, playParts, libraryMemo, unmarkedMemo, gameMemo, keptUnmarkedMemo, playedGameIds } from './stats.js';
import { ENTRY_HISTORY } from './played.js';

const DAY = 86_400_000;
const r = (x) => Math.round(x);
// play_days.basis, by index (see migration 10)
const BASES = ['tracked', 'imported', 'anchored', 'confirmed', 'estimated', 'assumed'];
const zeros = (n) => Array(n).fill(0);

export const STATUSES = ['unset', 'backlog', 'playing', 'paused', 'completed', 'beaten', 'dropped', 'wishlist'];
// a tracked session with real start and end times (not a sync window)
const EXACT = '(s.started_at IS NOT NULL AND s.ended_at > s.started_at)';

/** The range as /stats resolves it; "all" starts on the first day with matching play. */
function period(db, { range, now, weekStartsOn, gameId, platform, estimates = 'include' }) {
  let { from, to, label } = resolveRange(range, now, weekStartsOn);
  if (from === 0) {
    const f = filter('p', { gameId, platform, estimates });
    const first = db.prepare(`SELECT MIN(p.day) d ${f.sql}`).get(...f.args).d;
    from = startOfDay(first ? parseDay(first) : now);
  }
  return { from, to, label, span: Math.max(1, (to - from) / DAY), fromDay: dayKey(from), toDay: dayKey(to) };
}

/** id -> { title, cover_url } for a handful of games. */
function gameInfo(db, ids) {
  if (!ids.length) return new Map();
  return new Map(db.prepare('SELECT id, title, cover_url FROM games WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ids))
    .map((g) => [g.id, { title: g.title, cover_url: g.cover_url ?? null }]));
}

// per-game aggregates over long ranges: walking the game index saves sorting every row
const perGameSql = (f, p) => (p.span > 365 ? f.sql.replace('FROM play_days p ', 'FROM play_days p INDEXED BY play_days_game ') : f.sql);

// Sections drawn side by side ask the same question of the same range (the timeline and the
// records; genres, franchises and developers): the rows are read once and kept until the next write.
const cachedRows = (db, sql, args) => memo(db, `rows:${sql}:${JSON.stringify(args)}`, () => db.prepare(sql).all(...args));
const monthsOf = (p) => monthSpan(groupKey(p.from, 'month'), groupKey(p.to, 'month'));
// Keep the totals, leaders and finished eras. The underlying rows can number
// in the hundreds of thousands, even for a timeline with just one lane.
function gamePeriods(db, f, p, chars = 7) {
  const sql = `SELECT p.game_id, substr(p.day, 1, ${chars}) k, SUM(p.minutes) m, SUM(p.minutes * p.estimated) e, MIN(p.day) first, MAX(p.day) last
    ${perGameSql(f, p)} GROUP BY p.game_id, k`;
  return memo(db, `periods:${sql}:${JSON.stringify(f.args)}`, () => {
    return summarizePeriods(scanRows(db, sql, ...f.args), chars === 7 ? monthsOf(p) : []);
  });
}
/**
 * Minutes per (day, game) of a filter, in the order the query gives them (day, then game), as
 * columns: { days, day (index into days), game, minutes }. Over all time that is one row per day
 * a game was played, so they are kept as numbers side by side rather than an object each.
 */
function dayGameMinutes(db, f) {
  return unmarkedMemo(db, `day-game:${f.sql}:${JSON.stringify(f.args)}`, () => {
    const days = []; const at = new Map(); const day = []; const game = []; const minutes = [];
    for (const row of scanRows(db, `SELECT p.day, p.game_id, SUM(p.minutes) m ${f.sql} GROUP BY p.day, p.game_id`, ...f.args)) {
      let i = at.get(row.day);
      if (i === undefined) { at.set(row.day, i = days.length); days.push(row.day); }
      day.push(i); game.push(row.game_id); minutes.push(row.m);
    }
    return { days, day: Uint32Array.from(day), game: Float64Array.from(game), minutes: Float64Array.from(minutes) };
  });
}

/**
 * Every game with a row in play_days, ascending, as the JSON list that `p.game_id IN (SELECT value
 * FROM json_each(?))` takes: one hop along the game index per game. A query given the list reads
 * that index a game at a time, in order, so grouping by game sorts nothing. (The planner reads an
 * index that way by itself only with statistics, and the database has none.)
 */
function playedGames(db) {
  return memo(db, 'played-games', () => JSON.stringify(db.prepare(`WITH RECURSIVE g(id) AS (
      SELECT MIN(game_id) FROM play_days INDEXED BY play_days_game
      UNION ALL SELECT (SELECT MIN(game_id) FROM play_days INDEXED BY play_days_game WHERE game_id > g.id) FROM g WHERE g.id IS NOT NULL)
    SELECT id FROM g WHERE id IS NOT NULL`).all().map((x) => x.id)));
}

/** Every game's years of play as gameYears gives them, all of them; null when something is dated after `toDay`. */
function yearsOf(db, toDay) {
  const rows = []; const at = new Map(); // the last year of each game so far
  for (const part of yearTotals(db)) for (const r of part) {
    if (r.l > toDay) return null;
    const x = at.get(r.game_id);
    // (the year both parts have days of)
    if (x?.k === r.y) { x.m += r.m; x.e += r.e; x.last = r.l; continue; }
    const row = { game_id: r.game_id, k: r.y, m: r.m, e: r.e, first: r.f, last: r.l };
    at.set(r.game_id, row); rows.push(row);
  }
  return rows.sort((x, z) => x.game_id - z.game_id || (x.k < z.k ? -1 : 1));
}

const MAX_YEAR_PASSES = 12;
/**
 * Per (game, year) over a long range: the rows of `GROUP BY p.game_id, substr(p.day, 1, 4)`, in
 * the same order (game, then year), from one pass over the games per year. Grouping by the year
 * as well sorts every row of the range first, which is most of the time that query takes. null
 * when the range holds too many years for a pass each to pay.
 */
function gameYears(db, p, { platform, estimates }) {
  // the first year with play of any kind (a range can start long before it)
  const first = [0, 1].map((e) => db.prepare('SELECT MIN(day) d FROM play_days WHERE excluded = 0 AND estimated = ?').get(e).d).filter(Boolean).sort()[0];
  if (!first) return [];
  // all the play there is: the totals of each year kept of the months before
  if (!platform && estimates === 'include' && p.fromDay <= first) {
    const all = yearsOf(db, p.toDay);
    if (all) return all;
  }
  const from = Number((first > p.fromDay ? first : p.fromDay).slice(0, 4));
  const to = Number(p.toDay.slice(0, 4));
  if (to - from >= MAX_YEAR_PASSES) return null;
  const games = playedGames(db);
  const rows = [];
  let st;
  for (let year = from; year <= to; year++) {
    const lo = `${year}-01-01` > p.fromDay ? `${year}-01-01` : p.fromDay;
    const hi = `${year}-12-31` < p.toDay ? `${year}-12-31` : p.toDay;
    const f = filter('p', { fromDay: lo, toDay: hi, platform, estimates });
    st ||= db.prepare(`SELECT p.game_id, ? k, SUM(p.minutes) m, SUM(p.minutes * p.estimated) e, MIN(p.day) first, MAX(p.day) last
      ${f.sql.replace('FROM play_days p ', 'FROM play_days p INDEXED BY play_days_game ')} AND p.game_id IN (SELECT value FROM json_each(?)) GROUP BY p.game_id`);
    rows.push(...st.all(String(year), ...f.args, games));
  }
  return rows.sort((x, z) => x.game_id - z.game_id || (x.k < z.k ? -1 : 1));
}

/** One pass over the query in its original order, preserving ties and fractional minutes. */
function summarizePeriods(rows, span = []) {
  const months = new Map(span.map((k) => [k, { month: k, games: monthGames() }]));
  const periods = new Map();
  const byGame = new Map();
  for (const x of rows) {
    months.get(x.k)?.games.add(x);
    let b = periods.get(x.k);
    if (!b) periods.set(x.k, b = { k: x.k, total: 0, best: null });
    b.total += x.m;
    if (!b.best || x.m > b.best.m || (x.m === b.best.m && x.game_id < b.best.game_id)) b.best = x;
    let g = byGame.get(x.game_id);
    if (!g) byGame.set(x.game_id, g = { game_id: x.game_id, m: 0, e: 0, first: x.first, last: x.last });
    g.m += x.m; g.e += x.e;
    if (x.first < g.first) g.first = x.first;
    if (x.last > g.last) g.last = x.last;
  }
  const leaders = [...periods.values()].filter((b) => b.best.m >= 0.5).sort((a, b) => (a.k < b.k ? -1 : 1))
    .map((b) => ({ k: b.k, game_id: b.best.game_id, m: b.best.m, e: b.best.e, total: b.total }));
  const games = [...byGame.values()].sort((a, b) => b.m - a.m || a.game_id - b.game_id);
  return { games, leaders, span, segments: segmentEras([...months.values()]) };
}
const share = (m, total) => (total ? Math.round((m / total) * 1000) / 1000 : 0);

const keyIndex = (keys) => new Map(keys.map((k, i) => [k, i]));
/** Cached day -> group key (many rows share a day). */
function keyer(g, weekStartsOn) {
  const cache = new Map();
  return (day) => {
    let k = cache.get(day);
    if (k === undefined) { k = groupKey(parseDay(day), g, weekStartsOn); cache.set(day, k); }
    return k;
  };
}

// ---------------------------------------------------------------- tracked play sessions in a range
function sessionWhere(p, { gameId, platform, exact, named }) {
  const where = ["s.kind = 'play'", 's.minutes > 0', 'e.excluded = 0', 's.sort_time >= ?', 's.sort_time <= ?'];
  const args = [p.from, p.to];
  if (gameId) { where.push('e.game_id = ?'); args.push(gameId); }
  if (platform) { where.push('e.platform = ?'); args.push(platform); }
  if (exact) where.push(EXACT);
  if (named) where.push('e.game_id NOT IN (SELECT id FROM games WHERE hidden = 1)');
  return { where: where.join(' AND '), args };
}

// The index a pass over the sessions of a range reads: the game's entries, each in order of time,
// or every session in order of time. Named, because left to itself the planner (the database has
// no statistics) reads all sessions of all time: by length for a histogram of a year, or by time
// until it meets one of the game.
const sessionIndex = (gameId) => `INDEXED BY ${gameId ? 'sessions_entry_kind_time' : 'sessions_kind_time'}`;

function sessionRef(s) {
  if (!s) return null;
  const precise = !!(s.started_at && s.ended_at && s.ended_at > s.started_at);
  return {
    session_id: s.id, minutes: s.minutes, game_id: s.game_id, title: s.title, cover_url: s.cover_url ?? null, platform: s.platform,
    // day: the local day it ended in (an end at exactly midnight belongs to the day before)
    started_at: precise ? s.started_at : null, ended_at: s.sort_time, day: dayKey(s.sort_time - 1), precise,
  };
}
const LONGEST_FIRST = 500; // sessions looked at, longest first, before a range is scanned for its longest
const SESSION_REF = 'SELECT s.id, s.minutes, s.started_at, s.ended_at, s.sort_time, e.game_id, e.platform, g.title, g.cover_url FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id';

/** The longest tracked session (the first to reach that length on a tie). */
function longestSession(db, p, opts) {
  const w = sessionWhere(p, opts);
  // Over a long range the longest session of all is nearly always inside it: the longest few
  // hundred are read first, by the minutes index. The range is only scanned (every session of
  // it, a row at a time) when none of them is in it, or it is short, or for one game.
  const far = !opts.gameId && p.span > 120;
  const among = far && db.prepare(`SELECT s.minutes m FROM (SELECT * FROM sessions INDEXED BY sessions_kind_minutes WHERE kind = 'play' AND minutes > 0 ORDER BY minutes DESC LIMIT ${LONGEST_FIRST}) s
    JOIN entries e ON e.id = s.entry_id WHERE ${w.where} ORDER BY s.minutes DESC LIMIT 1`).get(...w.args);
  const max = among ? among.m : db.prepare(`SELECT MAX(s.minutes) m FROM sessions s ${sessionIndex(opts.gameId)} JOIN entries e ON e.id = s.entry_id WHERE ${w.where}`).get(...w.args).m;
  if (!max) return null;
  return firstOfLength(db, w, max, { gameId: opts.gameId, far });
}

/** The first session of a length among those `w` selects. `far`: over a long range, where few sessions have the length and many are in the range. */
function firstOfLength(db, w, minutes, { gameId, far }) {
  const ref = SESSION_REF.replace('FROM sessions s', `FROM sessions s ${far ? 'INDEXED BY sessions_kind_minutes' : sessionIndex(gameId)}`);
  return sessionRef(db.prepare(`${ref} WHERE ${w.where} AND s.minutes = ? ORDER BY s.sort_time, s.id LIMIT 1`).get(...w.args, minutes));
}

// =====================================================================================
// the favourite weekday: one answer for Today, Findings, the punchcard and Year in review
// =====================================================================================
// A night of play is one night: a day runs until NIGHT_ENDS a.m., so a Friday session that goes on
// past midnight is Friday's, not Saturday's (as a player would tell it). Only for naming weekdays:
// streaks and days played still go by the calendar day.
export const NIGHT_ENDS = 5;
const NIGHT_OWL = 0.25; // this share of tracked play after midnight: say "Friday nights", not "Fridays"

/**
 * Tracked minutes per weekday (0 = Sunday) of the days fromDay..toDay, a day running to NIGHT_ENDS
 * a.m. { minutes: [7], night (minutes moved to the evening before), total, nights (a night owl) }.
 * Play known only by a sync window has no hour and stays on its calendar day.
 */
export function weekdayMinutes(db, { fromDay, toDay, gameId = null, platform = null }) {
  return (gameId ? memo : unmarkedMemo)(db, `weekday-min:${fromDay}:${toDay}:${gameId}:${platform}`, () => {
    const minutes = zeros(7);
    const tracked = { fromDay, toDay, gameId, platform, estimates: 'exclude' };
    // (the weekday is asked of each day once, not of every row of play on it)
    for (const row of playRange(db, 'p', tracked, (from) => `SELECT CAST(strftime('%w', day) AS INTEGER) w, SUM(m) m FROM (SELECT p.day day, SUM(p.minutes) m ${from} GROUP BY p.day) GROUP BY w`)) minutes[row.w] += row.m;
    const total = minutes.reduce((a, b) => a + b, 0);
    // the small hours: off the day they fell on, onto the day before (so the small hours of the day
    // after the range come in, and those of its first day go out)
    const after = toDay ? addDays(toDay, 1) : null;
    let night = 0;
    for (const row of playRange(db, 'h', { ...tracked, toDay: after }, (from) => `SELECT h.day, CAST(strftime('%w', h.day) AS INTEGER) w, SUM(h.minutes) m ${from} AND h.hour < ${NIGHT_ENDS} GROUP BY h.day`)) {
      if (!toDay || row.day <= toDay) { minutes[row.w] -= row.m; night += row.m; }
      if (!fromDay || row.day > fromDay) minutes[(row.w + 6) % 7] += row.m;
    }
    return { minutes: minutes.map((m) => Math.max(0, m)), night, total, nights: total > 0 && night / total >= NIGHT_OWL };
  });
}

// =====================================================================================
// 1. punchcard: weekday x hour of day
// =====================================================================================
export function punchcard(db, { range = '30d', gameId = null, platform = null, weekStartsOn = 1, now = Date.now() } = {}) {
  return (gameId ? memo : unmarkedMemo)(db, `punch:${range}:${gameId}:${platform}:${weekStartsOn}`, () => {
    const p = period(db, { range, now, weekStartsOn, gameId, platform, estimates: 'exclude' });
    const q = { fromDay: p.fromDay, toDay: p.toDay, gameId, platform, estimates: 'exclude' };
    const grid = Array.from({ length: 7 }, () => zeros(24));
    // day is a local calendar date, so SQLite's weekday of it is the local weekday (0 = Sunday)
    for (const row of playRange(db, 'h', q, (from) => `SELECT CAST(strftime('%w', day) AS INTEGER) w, hour, SUM(m) m FROM (SELECT h.day day, h.hour hour, SUM(h.minutes) m ${from} GROUP BY h.day, h.hour) GROUP BY w, hour`)) grid[row.w][row.hour] += row.m;
    const fp = filter('p', q);
    const tracked = db.prepare(`SELECT COALESCE(SUM(p.minutes), 0) m ${fp.sql}`).get(...fp.args).m;
    const weekday = grid.map((row) => row.reduce((a, b) => a + b, 0));
    const hours = zeros(24).map((_, h) => grid.reduce((a, row) => a + row[h], 0));
    const timed = weekday.reduce((a, b) => a + b, 0);
    const fav = weekdayMinutes(db, { fromDay: p.fromDay, toDay: p.toDay, gameId, platform });
    const days = zeros(7);
    for (let d = p.from; d <= p.to; d = nextDay(d)) days[new Date(d).getDay()]++;
    // busiest: scanned in week order from the configured first day, so ties go to the earlier one
    let busiest = null;
    for (let i = 0; i < 7; i++) {
      const w = (weekStartsOn + i) % 7;
      for (let h = 0; h < 24; h++) if (grid[w][h] >= 0.5 && (!busiest || grid[w][h] > busiest.m)) busiest = { weekday: w, hour: h, m: grid[w][h] };
    }
    const top = (arr, name) => {
      let best = null;
      arr.forEach((m, i) => { if (m >= 0.5 && (!best || m > best.m)) best = { [name]: i, m }; });
      return best && { [name]: best[name], minutes: r(best.m) };
    };
    return {
      range: { from: p.from, to: p.to, label: p.label },
      estimates: 'exclude',
      week_starts_on: weekStartsOn,
      minutes: grid.map((row) => row.map(r)),
      weekday: weekday.map(r),
      hours: hours.map(r),
      days,
      total_minutes: r(timed),
      tracked_minutes: r(tracked),
      untimed_minutes: r(Math.max(0, tracked - timed)),
      busiest: busiest && { weekday: busiest.weekday, hour: busiest.hour, minutes: r(busiest.m) },
      busiest_weekday: top(weekday, 'weekday'),
      busiest_hour: top(hours, 'hour'),
      // the favourite day as everywhere else (all tracked play, a night running to 5 a.m.): name this
      // one, not busiest_weekday, which is the clock's weekday of timed play only
      favorite_weekday: favoriteWeekday(fav.minutes, fav.nights),
    };
  });
}

// =====================================================================================
// 2. session lengths
// =====================================================================================
export const LENGTH_BUCKETS = [[0, 15, '<15m'], [15, 30, '15-30m'], [30, 60, '30-60m'], [60, 120, '1-2h'], [120, 180, '2-3h'], [180, 300, '3-5h'], [300, null, '5h+']];

export function sessionLengths(db, { range = '30d', gameId = null, platform = null, exact = false, weekStartsOn = 1, now = Date.now() } = {}) {
  return (gameId ? memo : unmarkedMemo)(db, `lengths:${range}:${gameId}:${platform}:${exact}:${weekStartsOn}`, () => {
    const p = period(db, { range, now, weekStartsOn, gameId, platform, estimates: 'exclude' });
    const w = sessionWhere(p, { gameId, platform, exact });
    // one row per distinct length: exact percentiles without fetching every session
    const freq = db.prepare(`SELECT s.minutes m, COUNT(*) n, SUM(CASE WHEN ${EXACT} THEN 1 ELSE 0 END) x
      FROM sessions s ${sessionIndex(gameId)} JOIN entries e ON e.id = s.entry_id WHERE ${w.where} GROUP BY s.minutes ORDER BY s.minutes`).all(...w.args);
    const buckets = LENGTH_BUCKETS.map(([min, max, label]) => ({ label, min, max, count: 0, minutes: 0 }));
    let n = 0; let total = 0; let exactN = 0;
    for (const f of freq) {
      const b = buckets.find((x) => f.m >= x.min && (x.max == null || f.m < x.max));
      b.count += f.n; b.minutes += f.m * f.n;
      n += f.n; total += f.m * f.n; exactN += f.x;
    }
    const at = (rank) => { let c = 0; for (const f of freq) { c += f.n; if (c >= rank) return f.m; } return null; };
    return {
      range: { from: p.from, to: p.to, label: p.label },
      estimates: 'exclude',
      exact_only: !!exact,
      sessions: n,
      exact_sessions: exactN,
      total_minutes: total,
      mean_minutes: n ? r(total / n) : 0,
      median_minutes: n ? (n % 2 ? at((n + 1) / 2) : (at(n / 2) + at(n / 2 + 1)) / 2) : null,
      p90_minutes: n ? at(Math.ceil(0.9 * n)) : null,
      buckets,
      longest: n ? firstOfLength(db, w, freq.at(-1).m, { gameId, far: !gameId && p.span > 120 }) : null,
    };
  });
}

// =====================================================================================
// 3. platforms / devices over time
// =====================================================================================
export function platformSeries(db, { range = '30d', group, by = 'platform', gameId = null, platform = null, estimates = 'include', weekStartsOn = 1, now = Date.now() } = {}) {
  return (gameId ? memo : unmarkedMemo)(db, `plat-series:${range}:${group}:${by}:${gameId}:${platform}:${estimates}:${weekStartsOn}`, () => {
    const p = period(db, { range, now, weekStartsOn, gameId, platform, estimates });
    const g = groupFor(p.span, group);
    const keys = emptySeries(p.from, p.to, g, weekStartsOn);
    const idx = keyIndex(keys);
    const key = keyer(g, weekStartsOn);
    const f = filter('p', { fromDay: p.fromDay, toDay: p.toDay, gameId, platform, estimates });
    // devices are kept per session (the rollups carry the platform only); history has none, so
    // only tracked rows look theirs up and estimated minutes go to the "no device" series
    const sql = by === 'device'
      ? `SELECT p.day, CASE WHEN p.estimated = 0 THEN (SELECT s.device FROM sessions s WHERE s.id = p.session_id) END k, p.estimated, SUM(p.minutes) m ${f.sql} GROUP BY p.day, k, p.estimated`
      : `SELECT p.day, p.platform k, p.estimated, SUM(p.minutes) m ${f.sql} GROUP BY p.day, k, p.estimated`;
    const per = new Map();
    const totals = { tracked: zeros(keys.length), estimated: zeros(keys.length) };
    for (const row of scanRows(db, sql, ...f.args)) {
      const i = idx.get(key(row.day));
      if (i === undefined) continue;
      const name = row.k ?? null;
      let s = per.get(name);
      if (!s) per.set(name, s = { name, minutes: 0, tracked_minutes: 0, estimated_minutes: 0, tracked: zeros(keys.length), estimated: zeros(keys.length) });
      const part = row.estimated ? 'estimated' : 'tracked';
      s[part][i] += row.m; s[`${part}_minutes`] += row.m; s.minutes += row.m;
      totals[part][i] += row.m;
    }
    const series = [...per.values()].sort((a, b) => b.minutes - a.minutes || String(a.name).localeCompare(String(b.name)))
      .map((s) => ({ name: s.name, minutes: r(s.minutes), tracked_minutes: r(s.tracked_minutes), estimated_minutes: r(s.estimated_minutes), tracked: s.tracked.map(r), estimated: s.estimated.map(r) }));
    return {
      range: { from: p.from, to: p.to, label: p.label, group: g },
      by,
      estimates,
      keys,
      series,
      totals: { tracked: totals.tracked.map(r), estimated: totals.estimated.map(r) },
    };
  });
}

// =====================================================================================
// 4. timeline: top games per bucket (swimlanes) + the most played game per month (eras)
// =====================================================================================
/** An era as told when `unnamed` games are not named: one that such a game led is a stretch of varied play. */
export const quietEra = (unnamed) => (e) => {
  const seen = (list) => list.filter((g) => !unnamed.has(g.game_id));
  if (e.kind === 'game' && unnamed.has(e.game_id)) return { ...e, kind: 'variety', game_id: null, title: null, cover_url: null, minutes: e.total_minutes, share: null, ordinal: null, color_index: null, alongside: [], games: seen(e.alongside) };
  return { ...e, alongside: seen(e.alongside), games: seen(e.games) };
};

/** named: hidden games are in `others`, and lead no month or era by name. */
export function timeline(db, { range = '365d', group, limit = 10, platform = null, estimates = 'include', weekStartsOn = 1, now = Date.now(), named: quiet = false } = {}) {
  const unnamed = unnamedGames(db, quiet);
  return keptUnmarkedMemo(db, `timeline:${range}:${group}:${limit}:${platform}:${estimates}:${weekStartsOn}${namedKey(unnamed)}`, () => {
    const p = period(db, { range, now, weekStartsOn, platform, estimates });
    const g = ['day', 'week', 'month', 'year'].includes(group) ? group : (p.span <= 200 ? 'week' : 'month');
    const keys = emptySeries(p.from, p.to, g, weekStartsOn);
    const idx = keyIndex(keys);
    const key = keyer(g, weekStartsOn);
    const f = filter('p', { fromDay: p.fromDay, toDay: p.toDay, platform, estimates });
    // one pass per (game, calendar month): the top games, how many were played, and each month's leader
    // (the whole career: added up from the months Legends has read, when it has)
    const kept = range === 'all' && !platform && estimates === 'include' ? gameMonthsTo(db, p.toDay, { ifRead: true }) : null;
    const { games, leaders: months, span, segments: segs } = kept ? summarizePeriods(kept, monthsOf(p)) : gamePeriods(db, f, p);
    const top = (unnamed.size ? games.filter((x) => !unnamed.has(x.game_id)) : games).slice(0, limit);
    const ids = top.map((t) => t.game_id);
    const lanes = new Map(top.map((t) => [t.game_id, { tracked: zeros(keys.length), estimated: zeros(keys.length) }]));
    if (ids.length) {
      // a few games: seek each one in the game index, its rows already in (estimated, day) order
      const lane = `SELECT p.day, p.game_id, p.estimated, SUM(p.minutes) m ${f.sql.replace('FROM play_days p ', 'FROM play_days p INDEXED BY play_days_game ')} AND p.game_id IN (SELECT value FROM json_each(?)) GROUP BY p.game_id, p.estimated, p.day`;
      for (const row of scanRows(db, lane, ...f.args, JSON.stringify(ids))) {
        const i = idx.get(key(row.day));
        if (i !== undefined) lanes.get(row.game_id)[row.estimated ? 'estimated' : 'tracked'][i] += row.m;
      }
    }
    // everything else, per bucket (totals minus the lanes)
    const others = { tracked: zeros(keys.length), estimated: zeros(keys.length) };
    for (const row of playRows(db, `SELECT p.day, p.estimated, SUM(p.minutes) m ${f.sql} GROUP BY p.day, p.estimated`, ...f.args)) {
      const i = idx.get(key(row.day));
      if (i !== undefined) others[row.estimated ? 'estimated' : 'tracked'][i] += row.m;
    }
    for (const l of lanes.values()) for (const part of ['tracked', 'estimated']) l[part].forEach((m, i) => { others[part][i] -= m; });

    // the leader of each calendar month in the range
    const info = gameInfo(db, [...new Set([...ids, ...months.map((x) => x.game_id)])]);
    const monthRows = months.filter((x) => !unnamed.has(x.game_id)).map((x) => ({ month: x.k, game_id: x.game_id, ...info.get(x.game_id), minutes: r(x.m), estimated_minutes: r(x.e), month_minutes: r(x.total), share: share(x.m, x.total) }));
    const more = new Set(segs.flatMap((e) => [e.game_id, ...e.alongside.map((g) => g.game_id), ...e.games.map((g) => g.game_id)]).filter((id) => id != null && !info.has(id)));
    for (const [id, g] of gameInfo(db, [...more])) info.set(id, g);
    const named = (g) => ({ game_id: g.game_id, ...info.get(g.game_id), ...g });
    const eras = segs.map((e) => ({ game_id: e.game_id, title: null, cover_url: null, ...info.get(e.game_id), ...e, alongside: e.alongside.map(named), games: e.games.map(named) }));
    return {
      range: { from: p.from, to: p.to, label: p.label, group: g },
      estimates,
      keys,
      games_played: games.length,
      games: top.map((t) => ({
        game_id: t.game_id, ...info.get(t.game_id), minutes: r(t.m), estimated_minutes: r(t.e), first_day: t.first, last_day: t.last,
        tracked: lanes.get(t.game_id).tracked.map(r), estimated: lanes.get(t.game_id).estimated.map(r),
      })),
      others: { tracked: others.tracked.map((m) => Math.max(0, r(m))), estimated: others.estimated.map((m) => Math.max(0, r(m))) },
      months: monthRows,
      eras: unnamed.size ? eras.map(quietEra(unnamed)) : eras,
      era_range: { from: span[0], to: span.at(-1), months: span.length },
    };
  });
}

/** Every month key from `from` to `to` (YYYY-MM), both included. */
function monthSpan(from, to) {
  const out = [];
  let [y, m] = from.split('-').map(Number);
  for (let k = from; k <= to; k = `${y}-${String(m).padStart(2, '0')}`) {
    out.push(k);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

/**
 * Era segmentation, by month. Shares are of all play in the month (or era); thresholds:
 * - a month is a game's when that game has a clear lead: at least `lead` of the month, or at least
 *   `edge` and `ratio` times the runner-up, or when it tops two or more months running with at
 *   least `edge` of their play together. A month with play but no clear lead is variety; a month
 *   without play is a break.
 * - a one-month interruption between two runs of the same game is absorbed into one era when that
 *   game still had at least `present` of the month and either the month's top game had less than
 *   `dominant` or the era's game kept at least `holds`. A clear takeover still splits.
 * - consecutive variety months are one variety era, consecutive empty months one break; breaks
 *   before the first and after the last month with play are not eras.
 * - an era lists `alongside` it the other games with at least `alongside` of its play (top 3).
 */
export const ERA_RULES = { lead: 0.3, edge: 0.2, ratio: 1.5, present: 0.1, dominant: 0.5, holds: 0.25, alongside: 0.05 };

/** The games of one month, each added as { game_id, m, e }. */
export const monthGames = () => new Columns({ game_id: 'int', m: 'num', e: 'num' });

/**
 * Eras from per-month play. `months`: every calendar month of the span in order, each
 * { month: 'YYYY-MM', games: [{ game_id, m (minutes), e (estimated minutes) }] or monthGames() }. Returns eras in
 * order, games by id only: { game_id, from, to, months, minutes, estimated_minutes, kind, share,
 * total_minutes, alongside, games, ordinal, color_index }.
 */
export function segmentEras(months, R = ERA_RULES) {
  const byMinutes = (a, b) => b.m - a.m || a.game_id - b.game_id;
  // (a month's games are put in order again when they are needed, not kept: a long career has 50,000)
  const ranked = (x) => [...x?.games || []].filter((g) => g.m > 0).sort(byMinutes);
  const cls = months.map((x) => {
    // (the first two and the sum of all are found in one pass: nothing here needs the rest in order)
    let first = null; let second = null; let total = 0;
    for (const g of x?.games || []) {
      if (!(g.m > 0)) continue;
      total += g.m;
      if (!first || byMinutes(g, first) < 0) { second = first; first = g; } else if (!second || byMinutes(g, second) < 0) second = g;
    }
    if (total < 0.5) return { month: x.month, of: null, top: null, total: 0, kind: 'break', key: 'break' };
    const s1 = first.m / total;
    const s2 = (second?.m || 0) / total;
    const clear = s1 >= R.lead || (s1 >= R.edge && s1 >= R.ratio * s2);
    return { month: x.month, of: x, top: first, total, kind: clear ? 'game' : 'variety', game_id: clear ? first.game_id : null, key: clear ? `g${first.game_id}` : 'variety' };
  });
  // a narrow lead held two months or more running is a lead too
  for (let i = 0; i < cls.length;) {
    const top = cls[i].top?.game_id;
    let j = i + 1;
    while (top != null && j < cls.length && cls[j].top?.game_id === top) j++;
    const run = cls.slice(i, j);
    if (run.length >= 2 && run.some((m) => m.kind === 'variety')) {
      const mine = run.reduce((s, m) => s + m.top.m, 0);
      if (mine >= R.edge * run.reduce((s, m) => s + m.total, 0)) for (const m of run) Object.assign(m, { kind: 'game', game_id: top, key: `g${top}` });
    }
    i = j;
  }
  let a = 0;
  let b = cls.length;
  while (a < b && cls[a].kind === 'break') a++;
  while (b > a && cls[b - 1].kind === 'break') b--;
  const runs = [];
  for (const m of cls.slice(a, b)) {
    const last = runs.at(-1);
    if (last?.key === m.key) last.list.push(m); else runs.push({ key: m.key, kind: m.kind, game_id: m.game_id ?? null, list: [m] });
  }
  // a narrow one-month interruption (by another game, or a month of variety) keeps the era whole
  const shareIn = (m, id) => (ranked(m.of).find((g) => g.game_id === id)?.m || 0) / m.total;
  for (let i = 1; i < runs.length - 1; i++) {
    const [prev, x, next] = [runs[i - 1], runs[i], runs[i + 1]];
    if (x.list.length !== 1 || x.kind === 'break' || prev.kind !== 'game' || prev.key !== next.key) continue;
    const m = x.list[0];
    const own = shareIn(m, prev.game_id);
    if (own >= R.present && (m.top.m / m.total < R.dominant || own >= R.holds)) {
      prev.list.push(m, ...next.list);
      runs.splice(i, 2);
      i--;
    }
  }
  const eras = [];
  const count = new Map(); // game -> its eras so far
  const color = new Map(); // game -> colour index, in order of first appearance
  for (const run of runs) {
    const games = new Map();
    let total = 0;
    let est = 0;
    for (const m of run.list) {
      for (const g of ranked(m.of)) {
        let t = games.get(g.game_id);
        if (!t) games.set(g.game_id, t = { game_id: g.game_id, m: 0, e: 0 });
        t.m += g.m; t.e += g.e; total += g.m; est += g.e;
      }
    }
    const most = [...games.values()].sort(byMinutes);
    const item = (g) => ({ game_id: g.game_id, minutes: r(g.m), estimated_minutes: r(g.e), share: share(g.m, total) });
    const span = { from: run.list[0].month, to: run.list.at(-1).month, months: run.list.length };
    if (run.kind === 'game') {
      const id = run.game_id;
      const own = games.get(id);
      count.set(id, (count.get(id) || 0) + 1);
      if (!color.has(id)) color.set(id, color.size);
      eras.push({
        game_id: id, ...span, minutes: r(own.m), estimated_minutes: r(own.e),
        kind: 'game', share: share(own.m, total), total_minutes: r(total),
        alongside: most.filter((g) => g.game_id !== id && g.m >= total * R.alongside).slice(0, 3).map(item), games: [],
        ordinal: count.get(id), color_index: color.get(id),
      });
    } else {
      eras.push({
        game_id: null, ...span, minutes: r(total), estimated_minutes: r(est),
        kind: run.kind, share: null, total_minutes: r(total), alongside: [], games: most.slice(0, 3).map(item), ordinal: null, color_index: null,
      });
    }
  }
  return eras;
}

// =====================================================================================
// 5. one game: cumulative curve, sessions and unlocks per period
// =====================================================================================
export function gameCurve(db, gameId, { group = 'month', estimates = 'include', weekStartsOn = 1, now = Date.now() } = {}) {
  return gameMemo(db, `game-curve:${gameId}:${group}:${estimates}:${weekStartsOn}`, () => {
    const game = db.prepare('SELECT id, title, cover_url, status FROM games WHERE id = ?').get(gameId);
    if (!game) throw new HttpError(404, 'Game not found');
    const f = filter('p', { gameId, estimates });
    const days = db.prepare(`SELECT p.day, p.estimated, p.basis, SUM(p.minutes) m, SUM(p.ends) n ${f.sql} GROUP BY p.day, p.estimated, p.basis ORDER BY p.day`).all(...f.args);
    const unlocks = db.prepare(`SELECT a.unlocked_at t FROM achievements a JOIN entries e ON e.id = a.entry_id
      WHERE e.game_id = ? AND e.excluded = 0 AND a.unlocked = 1 AND a.unlocked_at IS NOT NULL ORDER BY a.unlocked_at`).all(gameId).map((x) => x.t);
    // per entry, what the platform says it has when more than stored (Xbox titles read in part)
    const ach = db.prepare(`SELECT COALESCE(SUM(MAX(n, COALESCE(reported, 0))), 0) total, COALESCE(SUM(u), 0) unlocked, COALESCE(SUM(undated), 0) undated
      FROM (SELECT COUNT(*) n, e.ach_total reported, SUM(a.unlocked) u, SUM(CASE WHEN a.unlocked = 1 AND a.unlocked_at IS NULL THEN 1 ELSE 0 END) undated
        FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.game_id = ? AND e.excluded = 0 GROUP BY e.id)`).get(gameId);
    const kinds = Object.fromEntries(db.prepare(`SELECT s.kind, COUNT(*) n, COALESCE(SUM(s.minutes), 0) m, MIN(COALESCE(s.started_at, s.sort_time)) first, MAX(s.sort_time) last
      FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.game_id = ? AND e.excluded = 0 AND s.minutes > 0 GROUP BY s.kind`).all(gameId).map((x) => [x.kind, x]));
    const plat = db.prepare('SELECT MIN(first_played_at) first, MAX(last_played_at) last FROM entries WHERE game_id = ? AND excluded = 0').get(gameId);

    const starts = [days[0] && parseDay(days[0].day), unlocks[0]].filter((x) => x != null);
    let series = [];
    if (starts.length) {
      const from = startOfDay(Math.min(...starts));
      const to = Math.max(now, days.length ? parseDay(days.at(-1).day) : 0, unlocks.at(-1) ?? 0);
      const keys = emptySeries(from, to, group, weekStartsOn);
      const idx = keyIndex(keys);
      const key = keyer(group, weekStartsOn);
      series = keys.map((k) => ({ key: k, minutes: 0, tracked: 0, estimated: 0, sessions: 0, unlocked: 0, cumulative_tracked: 0, cumulative_estimated: 0, cumulative_unlocked: 0, by: zeros(BASES.length) }));
      for (const d of days) {
        const s = series[idx.get(key(d.day))];
        if (!s) continue;
        s[d.estimated ? 'estimated' : 'tracked'] += d.m;
        s.by[BASES[d.basis] ? d.basis : d.estimated ? 4 : 0] += d.m;
        if (!d.estimated) s.sessions += d.n;
      }
      for (const t of unlocks) { const s = series[idx.get(groupKey(t, group, weekStartsOn))]; if (s) s.unlocked++; }
      let ct = 0; let ce = 0; let cu = 0;
      const cb = zeros(BASES.length);
      series = series.map(({ by, ...s }) => {
        ct += s.tracked; ce += s.estimated; cu += s.unlocked;
        by.forEach((m, i) => { cb[i] += m; });
        return {
          ...s, minutes: r(s.tracked + s.estimated), tracked: r(s.tracked), estimated: r(s.estimated), cumulative_tracked: r(ct), cumulative_estimated: r(ce), cumulative_unlocked: cu,
          // what the minutes rest on (tracked + imported = tracked; anchored + confirmed + estimated = estimated)
          by_basis: Object.fromEntries(BASES.map((b, i) => [b, r(by[i])])),
          cumulative_by_basis: Object.fromEntries(BASES.map((b, i) => [b, r(cb[i])])),
        };
      });
    }
    const tracked = kinds.play?.m || 0; const est = kinds.estimate?.m || 0; const base = kinds.baseline?.m || 0;
    return {
      game_id: game.id, title: game.title, cover_url: game.cover_url ?? null, status: game.status,
      group, estimates,
      totals: { minutes: tracked + est + base, tracked_minutes: tracked, estimated_minutes: est, baseline_minutes: base, sessions: kinds.play?.n || 0 },
      first_day: days[0]?.day ?? null,
      last_day: days.at(-1)?.day ?? null,
      first_session_at: kinds.play?.first ?? null,
      last_session_at: kinds.play?.last ?? null,
      platform_first_played_at: plat.first ?? null,
      platform_last_played_at: plat.last ?? null,
      achievements: { total: ach.total, unlocked: ach.unlocked, undated: ach.undated, percent: ach.total ? Math.floor((ach.unlocked * 1000) / ach.total) / 10 : 0 },
      series,
    };
  });
}

// =====================================================================================
// 6. library overview
// =====================================================================================
export const HOUR_BUCKETS = [[0, 0, 'No time'], [1, 60, '<1h'], [60, 300, '1-5h'], [300, 600, '5-10h'], [600, 1500, '10-25h'], [1500, 3000, '25-50h'], [3000, 6000, '50-100h'], [6000, null, '100h+']];
const AGE_BUCKETS = [[0, 30, '<1 month'], [30, 182, '1-6 months'], [182, 365, '6-12 months'], [365, 730, '1-2 years'], [730, null, '2+ years']];
const FINISHED = new Set(['completed', 'beaten', 'dropped', 'wishlist']);

export function libraryOverview(db, { hidden = false, points = 500, dustyLimit = 20, now = Date.now() } = {}) {
  return libraryMemo(db, `library:${hidden}:${points}:${dustyLimit}`, () => {
    const hid = hidden ? '' : 'WHERE g.hidden = 0';
    // one row per game, aggregated in SQL (entries, rollups, achievements: all indexed scans)
    const rows = db.prepare(`WITH e AS (
        SELECT game_id,
          SUM(CASE WHEN excluded = 0 THEN playtime_min ELSE 0 END) minutes,
          MIN(CASE WHEN excluded = 0 THEN first_played_at END) fp,
          MAX(CASE WHEN excluded = 0 THEN MAX(COALESCE(last_played_at, 0), COALESCE(last_session_at, 0)) END) lp,
          MIN(CASE WHEN hist LIKE '%"date_added"%' THEN json_extract(hist, '$.date_added') END) added
        FROM entries GROUP BY game_id),
      a AS (SELECT game_id, SUM(MAX(n, COALESCE(reported, 0))) total, SUM(u) unlocked
        FROM (SELECT en.game_id, COUNT(*) n, en.ach_total reported, SUM(ac.unlocked) u FROM achievements ac JOIN entries en ON en.id = ac.entry_id WHERE en.excluded = 0 GROUP BY en.id) GROUP BY game_id)
      SELECT g.id, g.status, g.created_at, e.minutes, e.fp, e.lp, e.added, a.total ach_total, a.unlocked ach_unlocked
      FROM games g JOIN e ON e.game_id = g.id LEFT JOIN a ON a.game_id = g.id ${hid}`).all();

    const totals = gameTotals(db); const trackedBy = new Map();
    for (const g of rows) {
      g.first_day = null; g.last_day = null; g.first_tracked = null; g.tracked = 0;
      for (const a of totals.get(g.id) || []) {
        for (const day of [a.f, a.ef]) if (day && (!g.first_day || day < g.first_day)) g.first_day = day;
        for (const day of [a.l, a.el]) if (day && (!g.last_day || day > g.last_day)) g.last_day = day;
        if (a.f && (!g.first_tracked || a.f < g.first_tracked)) g.first_tracked = a.f;
        g.tracked += a.m;
        trackedBy.set(a.platform, (trackedBy.get(a.platform) || 0) + a.m);
      }
    }

    const status = Object.fromEntries(STATUSES.map((s) => [s, { status: s, games: 0, played: 0, minutes: 0, tracked_minutes: 0, history_minutes: 0 }]));
    const hours = HOUR_BUCKETS.map(([min, max, label]) => ({ label, min, max, games: 0, minutes: 0 }));
    const firstYear = new Map(); const addedYear = new Map();
    let firstUnknown = 0; let addedUnknown = 0; let played = 0; let minutes = 0; let tracked = 0;
    const dusty = []; const backlog = []; const scatter = [];
    const playedIds = playedGameIds(db);
    const yearAgo = now - 365 * DAY;
    for (const g of rows) {
      const hist = Math.max(0, g.minutes - g.tracked);
      const st = status[g.status] || (status[g.status] = { status: g.status, games: 0, played: 0, minutes: 0, tracked_minutes: 0, history_minutes: 0 });
      st.games++; st.minutes += g.minutes; st.tracked_minutes += g.tracked; st.history_minutes += hist;
      minutes += g.minutes; tracked += g.tracked;
      const wasPlayed = playedIds.has(g.id); // the count every page uses
      if (wasPlayed) { played++; st.played++; }
      const hb = hours.find((b) => (b.max === 0 ? g.minutes <= 0 : g.minutes >= b.min && (b.max == null || g.minutes < b.max)));
      hb.games++; hb.minutes += g.minutes;
      // first played: platform-reported first play or the first day with play (tracked or history)
      const firsts = [g.fp != null ? dayKey(g.fp) : null, g.first_day].filter(Boolean).sort();
      if (firsts.length) {
        const y = Number(firsts[0].slice(0, 4));
        const b = firstYear.get(y) || firstYear.set(y, { year: y, games: 0, minutes: 0, from_history: 0 }).get(y);
        b.games++; b.minutes += g.minutes;
        if (g.first_tracked !== firsts[0]) b.from_history++;
      } else if (wasPlayed) firstUnknown++;
      if (typeof g.added === 'number' && g.added > 0) {
        const y = new Date(g.added).getFullYear();
        const b = addedYear.get(y) || addedYear.set(y, { year: y, games: 0, minutes: 0 }).get(y);
        b.games++; b.minutes += g.minutes;
      } else addedUnknown++;
      const last = Math.max(g.lp || 0, g.last_day ? parseDay(g.last_day) : 0);
      if (g.minutes > 0 && last && last < yearAgo && !FINISHED.has(g.status)) dusty.push({ id: g.id, status: g.status, minutes: g.minutes, last });
      if (g.status === 'backlog') {
        const since = typeof g.added === 'number' && g.added > 0 ? g.added : g.created_at;
        backlog.push({ id: g.id, since, days: Math.max(0, Math.floor((now - since) / DAY)), minutes: g.minutes });
      }
      if (g.ach_total > 0) scatter.push({ id: g.id, minutes: g.minutes, percent: Math.floor((g.ach_unlocked * 1000) / g.ach_total) / 10, status: g.status, unlocked: g.ach_unlocked, total: g.ach_total });
    }
    dusty.sort((a, b) => b.minutes - a.minutes || a.id - b.id);
    backlog.sort((a, b) => b.days - a.days || a.id - b.id);
    scatter.sort((a, b) => b.minutes - a.minutes || a.id - b.id);
    const pts = scatter.slice(0, points);
    const info = gameInfo(db, [...new Set([...dusty.slice(0, dustyLimit), ...backlog.slice(0, 5), ...pts].map((x) => x.id))]);
    const ages = backlog.map((b) => b.days).sort((a, b) => a - b);
    const median = (xs) => (xs.length ? (xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2) : null);

    const hid2 = hidden ? '' : 'AND g.hidden = 0';
    const platforms = db.prepare(`SELECT e.platform, COUNT(DISTINCT e.game_id) games,
        COUNT(DISTINCT CASE WHEN ${ENTRY_HISTORY} THEN e.game_id END) played,
        COALESCE(SUM(CASE WHEN e.excluded = 0 THEN e.playtime_min END), 0) minutes
      FROM entries e JOIN games g ON g.id = e.game_id WHERE 1 = 1 ${hid2} GROUP BY e.platform ORDER BY minutes DESC, e.platform`).all();

    return {
      hidden_included: !!hidden,
      games: rows.length,
      played,
      never_played: rows.length - played,
      minutes,
      tracked_minutes: r(tracked),
      history_minutes: r(Math.max(0, minutes - tracked)),
      by_status: Object.values(status).map((s) => ({ ...s, tracked_minutes: r(s.tracked_minutes), history_minutes: r(s.history_minutes) })),
      by_platform: platforms.map((x) => {
        const t = trackedBy.get(x.platform) || 0;
        return { platform: x.platform, games: x.games, played: x.played, minutes: x.minutes, tracked_minutes: r(t), history_minutes: r(Math.max(0, x.minutes - t)) };
      }),
      by_first_played_year: [...firstYear.values()].sort((a, b) => a.year - b.year),
      first_played_unknown: firstUnknown,
      by_year_added: [...addedYear.values()].sort((a, b) => a.year - b.year),
      added_unknown: addedUnknown,
      hours,
      dusty: {
        count: dusty.length,
        minutes: dusty.reduce((a, x) => a + x.minutes, 0),
        items: dusty.slice(0, dustyLimit).map((x) => ({ game_id: x.id, ...info.get(x.id), status: x.status, minutes: x.minutes, last_played_at: x.last, days_since: Math.floor((now - x.last) / DAY) })),
      },
      backlog: {
        count: backlog.length,
        minutes: backlog.reduce((a, x) => a + x.minutes, 0),
        median_days: median(ages),
        buckets: AGE_BUCKETS.map(([min, max, label]) => ({ label, min_days: min, max_days: max, games: backlog.filter((b) => b.days >= min && (max == null || b.days < max)).length })),
        oldest: backlog.slice(0, 5).map((x) => ({ game_id: x.id, ...info.get(x.id), since: x.since, days: x.days, minutes: x.minutes })),
      },
      completion: {
        games: scatter.length,
        points: pts.map((x) => ({ game_id: x.id, title: info.get(x.id)?.title ?? null, minutes: x.minutes, percent: x.percent, unlocked: x.unlocked, total: x.total, status: x.status })),
        truncated: scatter.length > pts.length,
      },
    };
  });
}

// =====================================================================================
// 7. year over year
// =====================================================================================
export function yearOverYear(db, { years, gameId = null, platform = null, estimates = 'include', now = Date.now() } = {}) {
  const cur = new Date(now).getFullYear();
  const ys = [...new Set((years?.length ? years : [cur - 1, cur]).map(Number))].sort((a, b) => a - b);
  return (gameId ? memo : unmarkedMemo)(db, `yoy:${ys.join(',')}:${gameId}:${platform}:${estimates}`, () => {
    const today = dayKey(now).slice(5); // MM-DD: "this year so far" against the same date in other years
    // a game is new in the year of its first day with play (all history, estimates as asked)
    const fa = filter('p', { gameId, platform, estimates });
    const firsts = new Map(db.prepare(`SELECT substr(first, 1, 4) y, COUNT(*) n FROM (SELECT MIN(p.day) first ${perGameSql(fa, { span: Infinity })} GROUP BY p.game_id) GROUP BY y`)
      .all(...fa.args).map((x) => [Number(x.y), x.n]));
    // one pass per (game, month) over the years asked for: months, totals, top game, games played
    const span = { fromDay: `${ys[0]}-01-01`, toDay: `${ys.at(-1)}-12-31`, gameId, platform };
    const fy = filter('p', { ...span, estimates });
    const rows = playRows(db, `SELECT p.game_id, substr(p.day, 1, 7) k, p.estimated, SUM(p.minutes) m, SUM(p.ends) n ${fy.sql} GROUP BY p.game_id, k, p.estimated`, ...fy.args);
    const ft = filter('p', { ...span, estimates: 'exclude' });
    const daysPlayed = new Map(db.prepare(`SELECT substr(d, 1, 4) y, COUNT(*) n FROM (SELECT p.day d ${ft.sql} GROUP BY p.day HAVING SUM(p.minutes) >= 1) GROUP BY y`).all(...ft.args).map((x) => [Number(x.y), x.n]));
    const tops = new Map();
    const out = ys.map((y) => {
      const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, key: `${y}-${String(i + 1).padStart(2, '0')}`, minutes: 0, tracked: 0, estimated: 0, sessions: 0 }));
      const games = new Map();
      let tot = 0; let est = 0; let sessions = 0;
      for (const row of rows) {
        if (Number(row.k.slice(0, 4)) !== y) continue;
        const mo = months[Number(row.k.slice(5, 7)) - 1];
        mo[row.estimated ? 'estimated' : 'tracked'] += row.m; mo.minutes += row.m; mo.sessions += row.n;
        tot += row.m; sessions += row.n; if (row.estimated) est += row.m;
        const g = games.get(row.game_id) || games.set(row.game_id, { game_id: row.game_id, m: 0, e: 0 }).get(row.game_id);
        g.m += row.m; if (row.estimated) g.e += row.m;
      }
      const top = [...games.values()].sort((a, b) => b.m - a.m || a.game_id - b.game_id)[0];
      if (top) tops.set(y, top);
      // Jan 1 to today's date in that year: the months before this one, plus this month so far
      const mm = Number(today.slice(0, 2));
      const part = filter('p', { fromDay: `${y}-${today.slice(0, 2)}-01`, toDay: `${y}-${today}`, gameId, platform, estimates });
      const cut = db.prepare(`SELECT COALESCE(SUM(p.minutes), 0) m, COALESCE(SUM(p.minutes * p.estimated), 0) e ${part.sql}`).get(...part.args);
      const ytd = { m: cut.m, e: cut.e };
      for (const mo of months.slice(0, mm - 1)) { ytd.m += mo.minutes; ytd.e += mo.estimated; }
      return {
        year: y,
        partial: y === cur,
        total_minutes: r(tot),
        tracked_minutes: r(tot - est),
        estimated_minutes: r(est),
        to_date: { through: today, minutes: r(ytd.m), tracked_minutes: r(ytd.m - ytd.e), estimated_minutes: r(ytd.e) },
        sessions,
        games_played: games.size,
        days_played: daysPlayed.get(y) || 0,
        new_games: firsts.get(y) || 0,
        top_game: top ? { game_id: top.game_id, minutes: r(top.m), estimated_minutes: r(top.e) } : null,
        months: months.map((m) => ({ ...m, minutes: r(m.minutes), tracked: r(m.tracked), estimated: r(m.estimated) })),
      };
    });
    const info = gameInfo(db, [...new Set([...tops.values()].map((t) => t.game_id))]);
    for (const y of out) if (y.top_game) y.top_game = { game_id: y.top_game.game_id, ...info.get(y.top_game.game_id), minutes: y.top_game.minutes, estimated_minutes: y.top_game.estimated_minutes };
    return { estimates, years: out };
  });
}

// =====================================================================================
// 8. records and highlights
// =====================================================================================
const PARTS = [[0, 6, 'night'], [6, 12, 'morning'], [12, 18, 'afternoon'], [18, 24, 'evening']];
const CLOCK = { 0: 'midnight', 6: '6 AM', 12: 'noon', 18: '6 PM', 24: 'midnight' }; // (where the parts begin and end, in words)
const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const addDays = (day, n) => { const d = new Date(parseDay(day)); d.setDate(d.getDate() + n); return dayKey(d.getTime()); };
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
/** A day as it is said: "September 27, 2026" (the text of a highlight is read as it is: on a widget, in a digest). */
const nice = (day) => new Date(parseDay(day)).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

/**
 * The part of the records that needs no pass over every game: the days, weeks and months of the
 * range, its longest session and the hours of the day. Cached apart from the rest, so the facts
 * on Home, which read only these, do not pay for the most played game of every year.
 */
function recordDays(db, { range, gameId, platform, estimates, weekStartsOn, now }) {
  return (gameId ? keptMemo : keptUnmarkedMemo)(db, `record-days:${range}:${gameId}:${platform}:${estimates}:${weekStartsOn}`, () => {
    const p = period(db, { range, now, weekStartsOn, gameId, platform, estimates });
    // tracked minutes per local day (all history, memoized for streaks), cut to the range
    // (no filter is asked as stats.js asks it, so the pages share one cached answer)
    const all = dailyTotals(db, { gameId: gameId || undefined, platform: platform || undefined });
    const inRange = new Map([...all].filter(([d, m]) => d >= p.fromDay && d <= p.toDay && m > 0));
    const best = (map) => { let b = null; for (const [k, m] of map) if (m >= 0.5 && (!b || m > b[1] || (m === b[1] && k < b[0]))) b = [k, m]; return b; };
    const by = (g) => { const m = new Map(); for (const [d, x] of inRange) { const k = groupKey(parseDay(d), g, weekStartsOn); m.set(k, (m.get(k) || 0) + x); } return m; };
    const day = best(inRange);
    const week = best(by('week'));
    const month = best(by('month'));
    const wm = weekdayMinutes(db, { fromDay: p.fromDay, toDay: p.toDay, gameId, platform });
    const weekday = wm.minutes;
    const hours = zeros(24);
    for (const row of playRange(db, 'h', { fromDay: p.fromDay, toDay: p.toDay, gameId, platform, estimates: 'exclude' }, (from) => `SELECT h.hour, SUM(h.minutes) m ${from} GROUP BY h.hour`)) hours[row.hour] += row.m;
    return {
      p, all, inRange, weekday, nights: wm.nights, hours,
      ...(() => { const h = streakDays(db, { gameId: gameId || undefined, platform: platform || undefined }); return { streak: computeStreaks(new Map([...h].filter(([d]) => d >= p.fromDay && d <= p.toDay)), now), current: computeStreaks(h, now).current }; })(),
      tracked: [...inRange.values()].reduce((a, b) => a + b, 0),
      longest_session: longestSession(db, p, { gameId, platform }),
      biggest_day: day && { day: day[0], minutes: r(day[1]) },
      best_week: week && { key: week[0], from: week[0], to: addDays(week[0], 6), minutes: r(week[1]) },
      best_month: month && { key: month[0], minutes: r(month[1]) },
    };
  });
}

/**
 * The records the facts of the day read, as records() gives them: the longest session, the
 * biggest day, the best week, and the favourite weekday and time of day among `highlights`.
 * named: the longest session is the longest of a game that is not hidden.
 */
export function recordBasics(db, { range = 'all', gameId = null, platform = null, estimates = 'include', weekStartsOn = 1, now = Date.now(), named = false } = {}) {
  const d = recordDays(db, { range, gameId, platform, estimates, weekStartsOn, now });
  const longest = unnamedGames(db, named).has(d.longest_session?.game_id) ? longestSession(db, d.p, { gameId, platform, named }) : d.longest_session;
  return { longest_session: longest, biggest_day: d.biggest_day, best_week: d.best_week, highlights: [favoriteWeekday(d.weekday, d.nights), timeOfDay(d.hours)].filter(Boolean) };
}

/** named: no record is told of a hidden game by name (the longest session and most played are the first of a game that is not hidden). */
export function records(db, { range = 'all', group, gameId = null, platform = null, estimates = 'include', weekStartsOn = 1, now = Date.now(), named = false } = {}) {
  const unnamed = unnamedGames(db, named);
  return (gameId ? keptMemo : keptUnmarkedMemo)(db, `records:${range}:${group}:${gameId}:${platform}:${estimates}:${weekStartsOn}${namedKey(unnamed)}`, () => {
    const days = recordDays(db, { range, gameId, platform, estimates, weekStartsOn, now });
    const { p, all, inRange, weekday, nights, hours, streak } = days;

    const w = sessionWhere(p, { gameId, platform });
    const idx = sessionIndex(gameId);
    const firstS = sessionRef(db.prepare(`${SESSION_REF.replace('FROM sessions s', `FROM sessions s ${idx}`)} WHERE ${w.where} ORDER BY s.sort_time, s.id LIMIT 1`).get(...w.args));
    // is that where tracking starts, or only where the range does? (tracked play before the range, same filters)
    const wb = sessionWhere({ from: 0, to: p.from - 1 }, { gameId, platform });
    const firstEver = !db.prepare(`SELECT 1 FROM sessions s ${idx} JOIN entries e ON e.id = s.entry_id WHERE ${wb.where} LIMIT 1`).get(...wb.args);
    // sessions as /stats counts them: tracked sessions ending in the range
    const ft = filter('p', { fromDay: p.fromDay, toDay: p.toDay, gameId, platform, estimates: 'exclude' });
    const sessions = db.prepare(`SELECT COALESCE(SUM(p.ends), 0) n ${ft.sql}`).get(...ft.args).n;

    // most played (estimates as asked): overall and per month / year, from one (game, period) pass
    const f = filter('p', { fromDay: p.fromDay, toDay: p.toDay, gameId, platform, estimates });
    const g = group === 'month' || group === 'year' ? group : (p.span > 400 ? 'year' : 'month');
    const years = g === 'year' && !gameId && p.span > 365 && gameYears(db, p, { platform, estimates });
    const { games, leaders: per } = years ? summarizePeriods(years) : gamePeriods(db, f, p, g === 'year' ? 4 : 7);
    const topRow = unnamed.size ? games.find((x) => !unnamed.has(x.game_id)) : games[0];
    const totals = { m: games.reduce((a, x) => a + x.m, 0), e: games.reduce((a, x) => a + x.e, 0), games: games.length };
    const info = gameInfo(db, [...new Set([topRow?.game_id, ...per.map((x) => x.game_id)].filter(Boolean))]);

    const out = {
      range: { from: p.from, to: p.to, label: p.label },
      estimates,
      tracked_minutes: r(days.tracked),
      estimated_minutes: r(totals.e),
      sessions,
      days_played: [...inRange.values()].filter((m) => m >= 1).length,
      games_played: totals.games,
      longest_session: unnamed.has(days.longest_session?.game_id) ? longestSession(db, days.p, { gameId, platform, named }) : days.longest_session,
      first_session: unnamed.has(firstS?.game_id) ? null : firstS,
      biggest_day: days.biggest_day,
      best_week: days.best_week,
      best_month: days.best_month,
      longest_streak: streak.longest ? { days: streak.longest, from: addDays(streak.longest_end, -(streak.longest - 1)), to: streak.longest_end } : null,
      current_streak: days.current,
      most_played: topRow ? { game_id: topRow.game_id, ...info.get(topRow.game_id), minutes: r(topRow.m), estimated_minutes: r(topRow.e), share: share(topRow.m, totals.m) } : null,
      most_played_by: { group: g, items: per.filter((x) => !unnamed.has(x.game_id)).map((x) => ({ key: x.k, game_id: x.game_id, ...info.get(x.game_id), minutes: r(x.m), estimated_minutes: r(x.e), share: share(x.m, x.total) })) },
      weekday: weekday.map(r),
      hours: hours.map(r),
    };
    out.highlights = highlights(out, { weekday, nights, hours, total: totals.m, firstEver });
    out.patterns = patterns(all, p);
    return out;
  });
}

/** The highlight naming the weekday with the most tracked play (unrounded minutes per weekday), or null. */
function favoriteWeekday(weekday, nights = false) {
  const wsum = weekday.reduce((a, b) => a + b, 0);
  if (wsum < 1) return null;
  const i = weekday.indexOf(Math.max(...weekday));
  const part = pct(weekday[i], wsum);
  // a night owl's day runs to 5 a.m. (see weekdayMinutes): the night is named, not the day
  const name = nights ? `${WEEKDAYS[i].slice(0, -1)} nights` : WEEKDAYS[i];
  return { id: 'favorite_weekday', text: `You play most on ${name} (${part}% of tracked play).`, value: part, unit: 'percent', weekday: i, nights };
}

/** The highlight naming the part of the day with the most timed play (unrounded minutes per hour), or null. */
function timeOfDay(hours) {
  const hsum = hours.reduce((a, b) => a + b, 0);
  if (hsum < 1) return null;
  const parts = PARTS.map(([a, b, name]) => ({ name, from: a, to: b, m: hours.slice(a, b).reduce((s, v) => s + v, 0) }));
  const top = parts.reduce((a, b) => (b.m > a.m ? b : a));
  const part = pct(top.m, hsum);
  return { id: 'time_of_day', text: `Most of your timed play is in the ${top.name} (${CLOCK[top.from]} to ${CLOCK[top.to]}): ${part}%.`, value: part, unit: 'percent', part: top.name, from_hour: top.from, to_hour: top.to };
}

/** One-line highlights from fixed templates, each with the numbers behind it. */
function highlights(x, { weekday, nights, hours, total, firstEver }) {
  const out = [];
  const add = (id, text, value, unit, extra = {}) => out.push({ id, text, value, unit, ...extra });
  if (x.longest_session) add('longest_session', `Longest session: ${fmtMinutes(x.longest_session.minutes)} of ${x.longest_session.title} on ${nice(x.longest_session.day)}.`, x.longest_session.minutes, 'minutes', { game_id: x.longest_session.game_id, day: x.longest_session.day, session_id: x.longest_session.session_id });
  if (x.biggest_day) add('biggest_day', `Biggest day: ${fmtMinutes(x.biggest_day.minutes)} on ${nice(x.biggest_day.day)}.`, x.biggest_day.minutes, 'minutes', { day: x.biggest_day.day });
  if (x.best_week) add('best_week', `Best week: ${fmtMinutes(x.best_week.minutes)} in the week of ${nice(x.best_week.from)}.`, x.best_week.minutes, 'minutes', { day: x.best_week.from });
  if (x.longest_streak && x.longest_streak.days > 1) add('longest_streak', `Longest streak: ${x.longest_streak.days} days in a row (${nice(x.longest_streak.from)} to ${nice(x.longest_streak.to)}).`, x.longest_streak.days, 'days', { day: x.longest_streak.to });
  if (x.most_played && total >= 1) {
    const part = pct(x.most_played.minutes, total);
    add('most_played', `${x.most_played.title} was ${part}% of your play time (${fmtMinutes(x.most_played.minutes)}).`, part, 'percent', { game_id: x.most_played.game_id, minutes: x.most_played.minutes });
  }
  for (const line of [favoriteWeekday(weekday, nights), timeOfDay(hours)]) if (line) out.push(line);
  // first_ever: nothing was tracked before it; false when the range only cuts into older tracked play
  if (x.first_session) add('first_session', `First tracked session${firstEver ? '' : ' in this range'}: ${x.first_session.title} on ${nice(x.first_session.day)}.`, x.first_session.minutes, 'minutes', { game_id: x.first_session.game_id, day: x.first_session.day, session_id: x.first_session.session_id, first_ever: firstEver });
  return out;
}

// Patterns: what the days of a range say together, where highlights name single records. Tracked
// play only, like streaks: estimated history is spread by inference and has no days of its own.
const PATTERN_MIN_DAYS = 14;  // a range shorter than two weeks has no rhythm to speak of
const PATTERN_MIN_PLAYED = 5; // nor have fewer days with play
const BREAK_MIN_DAYS = 3;
const LEAN = 1.25;            // one kind of day gets this many times the play of the other before it is said to lead

/**
 * One-line patterns from fixed templates, each with the numbers behind it: the change from the
 * period before, days with play, a typical day, weekend days against weekdays, the longest break.
 * `all` is tracked minutes per local day (every day ever, for the period before).
 */
function patterns(all, p) {
  const out = [];
  const add = (id, text, value, unit, extra = {}) => out.push({ id, text, value, unit, ...extra });
  let firstTracked = null;
  for (const [d, m] of all) if (m >= 1 && (!firstTracked || d < firstTracked)) firstTracked = d;
  if (!firstTracked) return out;
  // days before tracking began are not days off
  const from = p.fromDay > firstTracked ? p.fromDay : firstTracked;
  const days = [];
  for (let d = from; d <= p.toDay && days.length < 36600; d = addDays(d, 1)) days.push(d);
  const mins = days.map((d) => all.get(d) || 0);
  const on = mins.filter((m) => m >= 1).sort((a, b) => a - b);
  if (days.length < PATTERN_MIN_DAYS || on.length < PATTERN_MIN_PLAYED) return out;
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const total = sum(mins);

  // the same number of days just before, when all of them were tracked too
  const prevFrom = addDays(from, -days.length);
  if (from === p.fromDay && prevFrom >= firstTracked) {
    let prev = 0;
    for (let d = prevFrom; d < from; d = addDays(d, 1)) prev += all.get(d) || 0;
    if (prev >= 1) {
      const part = Math.round(((total - prev) / prev) * 100);
      add('trend', `${fmtMinutes(total)}: ${part === 0 ? 'the same as' : `${Math.abs(part)}% ${part > 0 ? 'more' : 'less'} than`} the ${days.length} days before (${fmtMinutes(prev)}).`, part, 'percent', { minutes: r(total), previous_minutes: r(prev), days: days.length });
    }
  }

  add('days_played', `You played on ${on.length} of ${days.length} days (${pct(on.length, days.length)}%).`, pct(on.length, days.length), 'percent', { days: on.length, of: days.length });

  const mid = on.length >> 1;
  const median = r(on.length % 2 ? on[mid] : (on[mid - 1] + on[mid]) / 2);
  add('typical_day', `A day with play is typically ${fmtMinutes(median)}.`, median, 'minutes');

  // a weekend day against a weekday: minutes per calendar day of each kind, days without play included
  const kind = [[0, 0], [0, 0]]; // [minutes, days] of weekdays, of weekend days
  days.forEach((d, i) => { const k = kind[[0, 6].includes(new Date(parseDay(d)).getDay()) ? 1 : 0]; k[0] += mins[i]; k[1]++; });
  const [wd, we] = kind.map(([m, n]) => (n ? m / n : 0));
  if (kind[0][1] && kind[1][1] && (wd >= 0.5 || we >= 0.5)) {
    const lean = we >= wd * LEAN ? 'weekend' : wd >= we * LEAN ? 'weekday' : 'even';
    const [hi, lo] = we >= wd ? [we, wd] : [wd, we];
    // null: all of the play is on one kind of day. Judged by the minutes the other kind got, not by
    // its average: over the years since a game was put down that is under a minute a day on both
    const times = kind[we >= wd ? 0 : 1][0] >= 1 ? Math.round((hi / lo) * 10) / 10 : null;
    const text = lean === 'even' ? `Weekdays and weekend days get about the same play (${fmtMinutes(wd)} and ${fmtMinutes(we)} a day).`
      : times == null ? `All of your play is on ${lean === 'weekend' ? 'weekends' : 'weekdays'}.`
        : `A ${lean === 'weekend' ? 'weekend day' : 'weekday'} gets ${times} times the play of a ${lean === 'weekend' ? 'weekday' : 'weekend day'}${lo >= 0.5 ? ` (${fmtMinutes(hi)} against ${fmtMinutes(lo)})` : ''}.`;
    add('weekend', text, times, 'times', { lean, weekday_minutes: r(wd), weekend_minutes: r(we) });
  }

  // the longest run of days without play between two days with it (the earliest of equals)
  let gap = null; let run = 0; let seen = false;
  days.forEach((d, i) => {
    if (mins[i] >= 1) {
      if (seen && run >= BREAK_MIN_DAYS && (!gap || run > gap.days)) gap = { days: run, from: days[i - run], to: days[i - 1] };
      seen = true; run = 0;
    } else run++;
  });
  if (gap) add('longest_break', `Longest break: ${gap.days} days without play (${nice(gap.from)} to ${nice(gap.to)}).`, gap.days, 'days', { from: gap.from, to: gap.to, day: gap.to });
  return out;
}

// =====================================================================================
// play style: focus, what became of the games started, staying power, comebacks
// =====================================================================================
// Tracked play only: estimated history is spread by inference, so it has no real rhythm.
export const STYLE_RULES = {
  tried: 60,       // a game started with less than this many minutes, on one day, was only tried
  invested: 600,   // ... at least this many minutes: stuck with
  recent: 14,      // played within this many days: still going
  early: 7,        // staying power: the share of a game's hours in its first N days ...
  settled: 30,     // ... for games started at least this many days ago
  gap: 90,         // a return after this many days without play is a comeback
  focused: 0.7,    // a week's top game with this share of the week, at the median: focused
  varied: 0.45,    // ... at most this share: varied
};
const OUTCOMES = ['finished', 'playing', 'invested', 'faded', 'tried', 'dropped'];
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
/** A YYYY-MM-DD day as a number, one more each day, and back. */
const dayNumber = (k) => Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10))) / DAY;
const dayOfNumber = (n) => new Date(n * DAY).toISOString().slice(0, 10);

/**
 * Tracked minutes per game and day over the whole record (half a minute and more), as columns: ids[g] is
 * a game, its days at[g] up to at[g + 1], oldest first, in day (dayNumber) and minutes.
 */
function trackedDays(db, platform) {
  return playMemo(db, `tracked-days:${platform}`, () => {
    const numbers = new Map();
    const number = (k) => { let n = numbers.get(k); if (n === undefined) numbers.set(k, n = dayNumber(k)); return n; };
    // (a game at a time along the game index, see playedGames: its days come in order, nothing is sorted)
    const parts = playParts(db, `tracked-days:${platform}`, (where) => {
      const ids = []; const at = []; const day = []; const minutes = [];
      for (const x of scanRows(db, `SELECT game_id, day, SUM(minutes) m FROM play_days INDEXED BY play_days_game
          WHERE game_id IN (SELECT value FROM json_each(?)) AND excluded = 0 AND estimated = 0 ${platform ? 'AND platform = ?' : ''} AND ${where('play_days')}
          GROUP BY game_id, day ORDER BY game_id, day`, playedGames(db), ...(platform ? [platform] : []))) {
        if (x.m < 0.5) continue;
        if (ids.at(-1) !== x.game_id) { ids.push(x.game_id); at.push(day.length); }
        day.push(number(x.day)); minutes.push(x.m);
      }
      at.push(day.length);
      return { ids, at, day: Int32Array.from(day), minutes: Float64Array.from(minutes) };
    });
    if (parts.length === 1) return parts[0];
    // each game's days of the past, then its recent ones
    const [past, recent] = parts;
    const n = past.day.length + recent.day.length;
    const out = { ids: [], at: [], day: new Int32Array(n), minutes: new Float64Array(n) };
    let i = 0; let j = 0; let k = 0;
    const take = (p, g) => {
      const a = p.at[g]; const b = p.at[g + 1];
      out.day.set(p.day.subarray(a, b), k); out.minutes.set(p.minutes.subarray(a, b), k); k += b - a;
    };
    while (i < past.ids.length || j < recent.ids.length) {
      const id = Math.min(past.ids[i] ?? Infinity, recent.ids[j] ?? Infinity);
      out.ids.push(id); out.at.push(k);
      if (past.ids[i] === id) take(past, i++);
      if (recent.ids[j] === id) take(recent, j++);
    }
    out.at.push(k);
    return out;
  });
}

/**
 * How you play, in a range: how focused your weeks are (games per week, the top game's share),
 * what became of the games you started (finished, still going, stuck with, faded, only tried,
 * dropped), how front-loaded a game's hours are, and the games you came back to after a long gap.
 * Starts count games whose first play anywhere falls in the range and was tracked (not estimated).
 */
export function playStyle(db, { range = '365d', platform = null, weekStartsOn = 1, now = Date.now(), limit = 10, R = STYLE_RULES } = {}) {
  return libraryMemo(db, `style:${range}:${platform}:${weekStartsOn}:${limit}`, () => {
    const p = period(db, { range, now, weekStartsOn, platform, estimates: 'exclude' });
    const pf = platform ? 'AND platform = ?' : '';
    const pa = platform ? [platform] : [];
    const today = dayKey(now);
    // tracked minutes per game and day, all time: starts, staying power and comebacks look past the range
    const T = trackedDays(db, platform);
    // (along the game index too: by the day index every row is sorted by game first)
    const firstAny = !platform ? new Map([...gameDays(db)].map(([id, x]) => [id, dayNumber(x.first)])) : new Map(playRows(db, `SELECT game_id, MIN(day) d FROM play_days INDEXED BY play_days_game WHERE excluded = 0 ${pf} GROUP BY game_id`, ...pa).map((x) => [x.game_id, dayNumber(x.d)]));
    const fromN = dayNumber(p.fromDay); const toN = dayNumber(p.toDay); const todayN = dayNumber(today);
    const inRange = (d) => d >= fromN && d <= toN;

    // focus: per week, how many games and the top one's share
    const wk = keyer('week', weekStartsOn);
    const weeks = new Map();
    const weekOf = new Map(); // day number -> its week's games
    for (let g = 0; g < T.ids.length; g++) {
      const id = T.ids[g];
      for (let i = T.at[g]; i < T.at[g + 1]; i++) {
        const d = T.day[i];
        if (!inRange(d)) continue;
        let w = weekOf.get(d);
        if (!w) {
          const k = wk(dayOfNumber(d));
          w = weeks.get(k);
          if (!w) weeks.set(k, w = new Map());
          weekOf.set(d, w);
        }
        w.set(id, (w.get(id) || 0) + T.minutes[i]);
      }
    }
    const weekRows = [...weeks.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([key, w]) => {
      const vals = [...w.values()];
      const total = vals.reduce((a, b) => a + b, 0);
      // the week still under way is drawn but not counted in the typical week
      return { key, games: w.size, minutes: r(total), top_share: share(Math.max(...vals), total), ...(key === wk(today) ? { partial: true } : {}) };
    }).filter((w) => w.minutes >= 1);
    const whole = weekRows.filter((w) => !w.partial).length ? weekRows.filter((w) => !w.partial) : weekRows;
    const topShare = median(whole.map((w) => w.top_share));
    const focus = weekRows.length ? {
      weeks: whole.length,
      games_per_week: Math.round((whole.reduce((a, w) => a + w.games, 0) / whole.length) * 10) / 10,
      median_top_share: topShare,
      style: topShare >= R.focused ? 'focused' : topShare <= R.varied ? 'varied' : 'balanced',
      series: weekRows,
    } : null;

    // starts: first played in the range, tracked from that first day
    const started = T.ids.map((id, g) => ({ id, a: T.at[g], b: T.at[g + 1] })).filter(({ id, a }) => inRange(T.day[a]) && firstAny.get(id) === T.day[a]);
    const ids = started.map((x) => x.id);
    const info = new Map(ids.length ? db.prepare(`SELECT g.id, g.title, g.cover_url, g.status, COALESCE(g.beaten_on, g.completed_on) finished_on,
        (SELECT SUM(a.unlocked) FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.game_id = g.id AND e.excluded = 0) unlocked,
        (SELECT SUM(MAX(n, COALESCE(reported, 0))) FROM (SELECT COUNT(*) n, e.ach_total reported FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.game_id = g.id AND e.excluded = 0 GROUP BY e.id)) total
      FROM games g WHERE g.id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids)).map((g) => [g.id, g]) : []);
    const starts = started.map(({ id, a, b }) => {
      const g = info.get(id) || {};
      const first = T.day[a]; const last = T.day[b - 1]; const days = b - a;
      let minutes = 0; let early = 0;
      for (let i = a; i < b; i++) { minutes += T.minutes[i]; if (T.day[i] - first < R.early) early += T.minutes[i]; }
      const since = todayN - last;
      const outcome = ['completed', 'beaten'].includes(g.status) || g.finished_on || (g.total && g.unlocked >= g.total) ? 'finished'
        : g.status === 'dropped' ? 'dropped'
          : since <= R.recent ? 'playing'
            : minutes < R.tried && days === 1 ? 'tried'
              : minutes >= R.invested ? 'invested' : 'faded';
      return { game_id: id, title: g.title, cover_url: g.cover_url ?? null, status: g.status, first_day: dayOfNumber(first), last_day: dayOfNumber(last), minutes: r(minutes), days, span_days: last - first + 1, outcome, early_share: share(early, minutes), settled: todayN - first >= R.settled };
    }).sort((a, b) => (a.first_day < b.first_day ? 1 : a.first_day > b.first_day ? -1 : b.minutes - a.minutes));
    const counts = Object.fromEntries(OUTCOMES.map((o) => [o, starts.filter((s) => s.outcome === o).length]));
    const settled = starts.filter((s) => s.settled && s.minutes >= R.tried);

    // comebacks: a return to a game after a long gap, the return in the range
    const comebacks = [];
    for (let g = 0; g < T.ids.length; g++) {
      const b = T.at[g + 1];
      for (let i = T.at[g] + 1; i < b; i++) {
        const gap = T.day[i] - T.day[i - 1];
        if (gap < R.gap || !inRange(T.day[i])) continue;
        let after = 0;
        for (let k = i; k < b; k++) after += T.minutes[k];
        comebacks.push({ game_id: T.ids[g], returned_on: dayOfNumber(T.day[i]), gap_days: gap, minutes_since: r(after) });
      }
    }
    comebacks.sort((a, b) => (a.returned_on < b.returned_on ? 1 : -1));
    const cbInfo = gameInfo(db, [...new Set(comebacks.slice(0, limit).map((c) => c.game_id))]);

    return {
      range: { from: p.from, to: p.to, label: p.label },
      rules: R,
      focus,
      starts: {
        count: starts.length, outcomes: counts,
        median_minutes: starts.length ? r(median(starts.map((s) => s.minutes))) : null,
        median_days: starts.length ? median(starts.map((s) => s.days)) : null,
        items: starts.slice(0, limit),
      },
      staying_power: settled.length ? {
        games: settled.length,
        median_early_share: median(settled.map((s) => s.early_share)),
        median_span_days: median(settled.map((s) => s.span_days)),
      } : null,
      comebacks: { count: comebacks.length, items: comebacks.slice(0, limit).map((c) => ({ ...c, ...cbInfo.get(c.game_id) })) },
    };
  });
}

// =====================================================================================
// tags (IGDB metadata): genres, themes, modes, perspectives, franchises, developers, publishers
// =====================================================================================
export const TAG_KIND_NAMES = ['genre', 'theme', 'mode', 'perspective', 'franchise', 'developer', 'publisher', 'engine', 'platform'];

/**
 * Play by tag in a range: each tag's minutes (a game counts fully in every tag it has), games,
 * sessions and games finished, the top tags per period, and how much of the play has metadata
 * at all (coverage). Empty items until IGDB has matched games.
 */
export function tagStats(db, { kind = 'genre', range = '365d', group, platform = null, estimates = 'include', weekStartsOn = 1, now = Date.now(), limit = 12 } = {}) {
  if (!TAG_KIND_NAMES.includes(kind)) throw new HttpError(400, `kind must be one of ${TAG_KIND_NAMES.join(', ')}`);
  return libraryMemo(db, `tags:${kind}:${range}:${group}:${platform}:${estimates}:${weekStartsOn}:${limit}`, () => {
    const p = period(db, { range, now, weekStartsOn, platform, estimates });
    const g = ['day', 'week', 'month', 'year'].includes(group) ? group : (p.span <= 200 ? 'week' : 'month');
    const keys = emptySeries(p.from, p.to, g, weekStartsOn);
    const idx = keyIndex(keys);
    const key = keyer(g, weekStartsOn);
    const f = filter('p', { fromDay: p.fromDay, toDay: p.toDay, platform, estimates });
    const perG = cachedRows(db, `SELECT p.game_id, SUM(p.minutes) m, SUM(p.minutes * p.estimated) e, SUM(p.ends) n ${perGameSql(f, p)} GROUP BY p.game_id`, f.args);
    const tagsOf = new Map();
    for (const t of scanRows(db, 'SELECT game_id, name FROM game_tags WHERE kind = ?', kind)) {
      let l = tagsOf.get(t.game_id);
      if (!l) tagsOf.set(t.game_id, l = []);
      l.push(t.name);
    }
    const matched = new Set(db.prepare('SELECT game_id FROM game_meta WHERE igdb_id IS NOT NULL').all().map((x) => x.game_id));
    const finished = everFinishedIds(db);
    const by = new Map();
    let total = 0; let matchedMin = 0; let matchedGames = 0; let untagged = 0;
    for (const x of perG) {
      total += x.m;
      if (matched.has(x.game_id)) { matchedMin += x.m; matchedGames++; }
      const list = tagsOf.get(x.game_id);
      if (!list) { if (matched.has(x.game_id)) untagged += x.m; continue; }
      for (const n of list) {
        let t = by.get(n);
        if (!t) by.set(n, t = { name: n, m: 0, e: 0, games: 0, sessions: 0, finished: 0 });
        t.m += x.m; t.e += x.e; t.games++; t.sessions += x.n; if (finished.has(x.game_id)) t.finished++;
      }
    }
    const all = [...by.values()].filter((t) => t.m >= 0.5).sort((a, b) => b.m - a.m || (a.name < b.name ? -1 : 1));
    const top = all.slice(0, limit);
    const topSet = new Set(top.map((t) => t.name));
    const series = new Map(top.map((t) => [t.name, zeros(keys.length)]));
    if (top.length) {
      const rows = dayGameMinutes(db, f);
      const bucket = rows.days.map((d) => idx.get(key(d)));
      for (let j = 0; j < rows.game.length; j++) {
        const i = bucket[rows.day[j]];
        if (i === undefined) continue;
        for (const n of tagsOf.get(rows.game[j]) || []) if (topSet.has(n)) series.get(n)[i] += rows.minutes[j];
      }
    }
    return {
      kind,
      range: { from: p.from, to: p.to, label: p.label, group: g },
      estimates,
      coverage: { games: perG.length, matched_games: matchedGames, minutes: r(total), matched_minutes: r(matchedMin), untagged_minutes: r(untagged) },
      tags: all.length,
      items: top.map((t) => ({ name: t.name, minutes: r(t.m), estimated_minutes: r(t.e), games: t.games, sessions: t.sessions, finished: t.finished, share: share(t.m, total) })),
      keys,
      series: top.map((t) => ({ name: t.name, values: series.get(t.name).map(r) })),
    };
  });
}

/**
 * Your pace against IGDB's typical times to beat, for games you finished (status Completed or
 * Beaten, or a date you beat or completed it: a replay keeps it here): your hours over the main story's (or main + extras when only that is known). The
 * median ratio says whether you rush or linger. A game with assumed hours is left out: those are
 * worked out from the typical time, so they say nothing of your pace against it.
 */
export function paceStats(db, { limit = 10 } = {}) {
  return libraryMemo(db, `pace:${limit}`, () => {
    const conflicts=catalogConflicts(db);
    const rows = db.prepare(`SELECT g.id game_id, g.title, g.cover_url, g.status, m.ttb_main, m.ttb_extra, m.ttb_complete,
        (SELECT COALESCE(SUM(playtime_min), 0) FROM entries e WHERE e.game_id = g.id AND e.excluded = 0) minutes
      FROM games g JOIN game_meta m ON m.game_id = g.id
      WHERE ${EVER_FINISHED_SQL('g')} AND COALESCE(m.ttb_main, m.ttb_extra) > 0
        AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND e.excluded = 0 AND ${assumedSql('e')})`).all()
      .filter((x) => x.minutes >= 30 && !conflicts.has(x.game_id))
      .map((x) => { const typical = x.ttb_main || x.ttb_extra; return { ...x, typical, basis: x.ttb_main ? 'main' : 'extra', ratio: Math.round((x.minutes / typical) * 100) / 100 }; });
    const sorted = [...rows].sort((a, b) => a.ratio - b.ratio);
    const mid = sorted.length ? (sorted.length % 2 ? sorted[sorted.length >> 1].ratio : (sorted[sorted.length / 2 - 1].ratio + sorted[sorted.length / 2].ratio) / 2) : null;
    return {
      games: rows.length,
      median_ratio: mid == null ? null : Math.round(mid * 100) / 100,
      items: rows.sort((a, b) => b.minutes - a.minutes).slice(0, limit).map((x) => ({ game_id: x.game_id, title: x.title, cover_url: x.cover_url ?? null, status: x.status, minutes: x.minutes, typical_minutes: x.typical, basis: x.basis, complete_minutes: x.ttb_complete, ratio: x.ratio })),
    };
  });
}
