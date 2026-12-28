import { catalogConflicts } from './catalog-conflicts.js';
// Looking ahead: when a game will be finished at the pace it is played, and how long the backlog
// would take. Both rest on IGDB's typical time to beat, scaled by how this player's finished games
// compared with it (see paceStats), and on tracked play only: estimated history has no pace.

import { memo, libraryMemo, filter, dayKey } from './stats.js';
import { paceStats } from './insights.js';
import { fmtMinutes } from '../util.js';
import { assumedSql } from './assumed.js';
import { finishedIn } from './statusdates.js';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const PACE_DAYS = 28;       // a game's pace: its tracked play of the last four weeks (fewer for a game started since)
const LIBRARY_DAYS = 84;    // the player's pace: all tracked play of the last twelve weeks
const MIN_WEEKLY = 15;      // minutes a week below which a game is not being played
const MIN_PACE_GAMES = 3;   // finished games needed before the player's own ratio is trusted
const RATE_DAYS = 90;       // games added and finished are counted over this many days
const DONE = new Set(['completed', 'beaten']);
const RECENT_DAYS = 35;     // up to this long since the last play, "not played in the last four weeks"
const LONG_DAYS = 365;      // from this long on, the year it was last played: "not played since 2013"

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const round1 = (x) => Math.round(x * 10) / 10;

/** This player's time against the typical time (1 without enough finished games; kept within reason). */
export function paceRatio(db) {
  const p = paceStats(db, { limit: 1 });
  if (p.games < MIN_PACE_GAMES || !p.median_ratio) return { ratio: 1, personal: false, games: p.games };
  return { ratio: Math.min(3, Math.max(0.5, p.median_ratio)), personal: true, games: p.games };
}

/** Tracked minutes from `fromDay` on, of one game or of all. */
/** The first day after a stored date's period: '2025' -> '2026-01-01', '2025-06' -> '2025-07-01', a day -> the next. */
function periodAfter(on) {
  if (/^\d{4}$/.test(on)) return `${Number(on) + 1}-01-01`;
  if (/^\d{4}-\d{2}$/.test(on)) { const [y, m] = on.split('-').map(Number); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`; }
  const d = new Date(`${on}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10);
}

function trackedSince(db, fromDay, gameId = null) {
  const f = filter('p', { fromDay, gameId, estimates: 'exclude' });
  return db.prepare(`SELECT COALESCE(SUM(p.minutes), 0) m ${f.sql}`).get(...f.args).m;
}

/** A span of weeks in words: "about 3 weeks", "about 5 months", "about 2.5 years". */
export function spanText(weeks) {
  if (weeks < 1) return 'under a week';
  if (weeks < 9) return `about ${plural(Math.round(weeks), 'week')}`;
  if (weeks < 78) return `about ${plural(Math.round(weeks / 4.35), 'month')}`; // a year and a half, then years
  const years = round1(weeks / 52.18);
  return `about ${years} year${years === 1 ? '' : 's'}`;
}

/**
 * How long a game has been quiet, in words: "Not played in the last four weeks.", "Not played for
 * about 3 months.", "Not played since 2013." (lastDay: 'YYYY-MM-DD' of the last play, or null).
 */
export function quietText(lastDay, idleDays) {
  if (!lastDay || idleDays == null || idleDays <= RECENT_DAYS) return 'Not played in the last four weeks.';
  if (idleDays < LONG_DAYS) return `Not played for ${spanText(idleDays / 7)}.`;
  return `Not played since ${lastDay.slice(0, 4)}.`;
}

/**
 * When a game will be finished at the pace it is played. null for an unknown game; otherwise
 * { available: false, reason } when there is nothing to forecast (no typical time, already
 * finished or dropped), or the forecast: what is left of the expected length and, when the game
 * was played in the last four weeks, how many weeks that is.
 */
export function finishForecast(db, gameId, { now = Date.now() } = {}) {
  return memo(db, `forecast:${gameId}:${dayKey(now)}`, () => {
    const g = db.prepare(`SELECT g.id, g.title, g.status, g.beaten_on, g.completed_on, m.ttb_main, m.ttb_extra,
        (SELECT COALESCE(SUM(e.playtime_min), 0) FROM entries e WHERE e.game_id = g.id AND e.excluded = 0) minutes,
        (SELECT COALESCE(SUM(e.playtime_min), 0) FROM entries e WHERE e.game_id = g.id AND e.excluded = 0 AND ${assumedSql('e')}) assumed,
        (SELECT MAX(e.last_played_at) FROM entries e WHERE e.game_id = g.id AND e.excluded = 0 AND e.last_played_at <= ${Number(now)}) last_at,
        EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND e.excluded = 0 AND (e.ext_id GLOB 'playthrough:*'
          OR EXISTS (SELECT 1 FROM achievements a WHERE a.entry_id = e.id AND a.unlocked = 1))) known_played
      FROM games g LEFT JOIN game_meta m ON m.game_id = g.id WHERE g.id = ?`).get(gameId);
    if (!g) return null;
    const typical = g.ttb_main || g.ttb_extra || 0;
    if (DONE.has(g.status)) return { available: false, reason: 'finished', game_id: g.id };
    if (g.status === 'dropped') return { available: false, reason: 'dropped', game_id: g.id };
    if (!typical || catalogConflicts(db,gameId).has(gameId)) return { available: false, reason: 'no_typical_time', game_id: g.id };
    // played for a time nobody knows (an Xbox 360 game with its achievements, a play remembered without
    // its hours): how much of it is left can't be told, and it is not "not started" either
    if (!g.minutes && g.known_played) return { available: false, reason: 'no_time', game_id: g.id };
    const pace = paceRatio(db);
    const expected = Math.round(typical * pace.ratio);
    // a replay (finished once, now played again) counts only the play after that finish: the first
    // run's hours are not progress on this one
    const finishedOn = [g.beaten_on, g.completed_on].filter(Boolean).map(periodAfter).sort().at(-1) || null;
    const replay = finishedOn && finishedOn <= dayKey(now);
    const played = Math.round(replay
      ? (() => { const f = filter('p', { fromDay: finishedOn, gameId: g.id, estimates: 'include' }); return db.prepare(`SELECT COALESCE(SUM(p.minutes), 0) m ${f.sql}`).get(...f.args).m; })()
      : g.minutes);
    const remaining = Math.max(0, expected - played);
    // its pace: the last four weeks, or since its first day when it was started within them (a game
    // begun on Friday has had three days to be played in, not twenty-eight); a week at the least
    const f0 = filter('p', { gameId: g.id, estimates: 'exclude', fromDay: replay ? finishedOn : undefined });
    const first = db.prepare(`SELECT MIN(p.day) d ${f0.sql}`).get(...f0.args).d;
    const since = first ? Math.round((Date.parse(`${dayKey(now)}T12:00:00`) - Date.parse(`${first}T12:00:00`)) / DAY) + 1 : PACE_DAYS;
    const span = Math.min(PACE_DAYS, Math.max(7, since));
    const weekly = trackedSince(db, dayKey(now - (span - 1) * DAY), g.id) / (span / 7);
    // when it was last played: its last day with play of any kind (history too), or what a platform
    // says, whichever is later; never after today
    const fa = filter('p', { gameId: g.id, estimates: 'include' });
    const lastPlay = db.prepare(`SELECT MAX(p.day) d ${fa.sql}`).get(...fa.args).d;
    const today = dayKey(now);
    const lastDay = [lastPlay, g.last_at ? dayKey(g.last_at) : null].filter((d) => d && d <= today).sort().at(-1) || null;
    const idleDays = lastDay ? Math.round((Date.parse(`${today}T12:00:00`) - Date.parse(`${lastDay}T12:00:00`)) / DAY) : null;
    const out = {
      available: true, game_id: g.id,
      typical_minutes: typical, basis: g.ttb_main ? 'main' : 'extra',
      pace_ratio: pace.ratio, personal_pace: pace.personal,
      expected_minutes: expected, played_minutes: played, remaining_minutes: remaining,
      percent: Math.min(100, Math.round((played / expected) * 100)),
      weekly_minutes: Math.round(weekly), weeks: null, finish_day: null,
      state: !remaining ? 'past' : weekly < MIN_WEEKLY ? 'idle' : 'playing',
      // the last play and the days since; how much of the time played is assumed from achievements
      replay: !!replay, replay_since: replay ? finishedOn : null,
      last_played_day: lastDay, idle_days: idleDays, assumed_minutes: Math.round(g.assumed),
      quiet: null,
    };
    // (nothing played is not "not played in the last four weeks": the game is still to be started)
    const untouched = !g.minutes && !replay;
    if (out.state === 'idle') out.quiet = untouched ? 'Not started.' : quietText(lastDay, idleDays);
    if (out.state === 'playing') {
      out.weeks = round1(remaining / weekly);
      out.finish_day = dayKey(now + out.weeks * WEEK);
    }
    const length = `${fmtMinutes(expected)}${pace.personal ? ' at your pace' : ' typical'}`;
    // (hours assumed from achievements are a guess: a forecast resting mostly on them says so)
    const guess = !replay && played > 0 && g.assumed * 2 >= played ? (g.assumed >= played ? ' The time played is assumed from its achievements.' : ' Most of the time played is assumed from its achievements.') : '';
    out.text = (out.state === 'past' ? `Past the ${length}: ${fmtMinutes(played)} played.`
      : out.state === 'idle' && untouched ? `Not started: about ${length}.`
      : out.state === 'idle' ? `About ${fmtMinutes(remaining)} left of ${length}. ${out.quiet}`
        : `${spanText(out.weeks).replace(/^./, (c) => c.toUpperCase())} to finish: ${fmtMinutes(remaining)} left of ${length}, at ${fmtMinutes(out.weekly_minutes)} a week.`) + guess;
    return out;
  });
}

/**
 * How long the backlog would take: what is left of the expected length of every game marked
 * Backlog, against the player's tracked hours a week. Games without a typical time are assumed
 * to need the median of those with one (`assumed` says how many). With enough history, also how
 * many games a month are added and how many finished.
 */
export function backlogReality(db, { now = Date.now() } = {}) {
  return libraryMemo(db, `backlog-reality:${dayKey(now)}`, () => {
    const pace = paceRatio(db);
    const rows = db.prepare(`SELECT g.id, m.ttb_main, m.ttb_extra,
        (SELECT COALESCE(SUM(e.playtime_min), 0) FROM entries e WHERE e.game_id = g.id AND e.excluded = 0) minutes
      FROM games g LEFT JOIN game_meta m ON m.game_id = g.id WHERE g.status = 'backlog' AND g.hidden = 0`).all();
    const conflicts=catalogConflicts(db);
    const left = rows.map((x) => { if (conflicts.has(x.id)) return null; const t = x.ttb_main || x.ttb_extra; return t ? Math.max(0, t * pace.ratio - x.minutes) : null; });
    const known = left.filter((x) => x != null).sort((a, b) => a - b);
    const median = known.length ? (known.length % 2 ? known[known.length >> 1] : (known[known.length / 2 - 1] + known[known.length / 2]) / 2) : 0;
    const assumed = known.length >= MIN_PACE_GAMES ? rows.length - known.length : 0;
    const remaining = Math.round(known.reduce((a, b) => a + b, 0) + assumed * median);

    // the player's pace: tracked play of the last twelve weeks, or since tracking began if that is later
    const first = db.prepare('SELECT MIN(p.day) d FROM play_days p WHERE p.excluded = 0 AND p.estimated = 0').get().d;
    const from = dayKey(now - (LIBRARY_DAYS - 1) * DAY);
    const start = first && first > from ? first : from;
    const days = first ? Math.max(1, Math.round((Date.parse(`${dayKey(now)}T12:00:00`) - Date.parse(`${start}T12:00:00`)) / DAY) + 1) : 0;
    const weekly = days >= 14 ? trackedSince(db, start) / (days / 7) : 0;
    const weeks = remaining && weekly >= MIN_WEEKLY ? round1(remaining / weekly) : null;

    // games a month, added and finished: only once the library is older than the window (a first import adds everything at once)
    const oldest = db.prepare('SELECT MIN(created_at) t FROM games').get().t;
    const since = now - RATE_DAYS * DAY;
    const rates = oldest && oldest < since - 30 * DAY;
    const added = rates ? db.prepare('SELECT COUNT(*) n FROM games WHERE hidden = 0 AND created_at >= ?').get(since).n : null;
    // finished: beaten or completed in the window, by the date of it (statusdates.js finishedIn, as Year
    // in review counts), a game once; never by when it was last played (a replay of a game beaten
    // years ago is not a game finished this month)
    const finished = rates ? new Set(finishedIn(db, dayKey(since), dayKey(now)).map((x) => x.game_id)).size : null;
    const perMonth = (n) => (n == null ? null : round1(n / (RATE_DAYS / 30.4)));

    const out = {
      games: rows.length, with_typical_time: known.length, assumed,
      remaining_minutes: remaining, pace_ratio: pace.ratio, personal_pace: pace.personal,
      weekly_minutes: Math.round(weekly), weeks, years: weeks == null ? null : round1(weeks / 52.18),
      added_per_month: perMonth(added), finished_per_month: perMonth(finished),
      text: null,
    };
    if (rows.length && remaining && weeks != null) {
      // all of it: in practice much of a week goes to games already being played, so this is the least it would take
      out.text = `${plural(rows.length, 'game')} in the backlog hold${rows.length === 1 ? 's' : ''} about ${fmtMinutes(remaining)} of play: ${spanText(weeks)} if all your play went to it (${fmtMinutes(out.weekly_minutes)} a week).`
        + (out.added_per_month != null ? ` You add ${plural(out.added_per_month, 'game')} a month and finish ${out.finished_per_month}.` : '');
    }
    return out;
  });
}
