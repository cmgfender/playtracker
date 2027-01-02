// Stats, insights, achievements overview, milestones, franchises, legends and forecasts.
import { computeStats, heatmap, lifetime, yearInReview, memo, comparePeriod, periodHighlights } from '../../services/stats.js';
import { monthInReview, latestMonth } from '../../services/month.js';
import { achievementStats } from '../../services/achievements.js';
import { punchcard, sessionLengths, platformSeries, timeline, gameCurve, libraryOverview, yearOverYear, playStyle, tagStats, paceStats, TAG_KIND_NAMES } from '../../services/insights.js';
import { achievementOverview } from '../../services/achoverview.js';
import { againstSteam } from '../../services/steamreviews.js';
import { facts } from '../../services/facts.js';
import { finishForecast, backlogReality } from '../../services/forecast.js';
import { milestones, milestonesKept, MARKS, CATEGORIES } from '../../services/milestones.js';
import { hiddenKinds } from '../../services/show.js';
import { secretTrophies } from '../../services/secret-trophies.js';
import { trophyCase } from '../../services/trophies.js';
import { franchiseIndex, franchiseList, franchiseDetail, franchisesToFind } from '../../services/franchises.js';
import { legends, legend, developers, addEra, listEras, updateEra, removeEra, dismissEra, LEGEND_KINDS } from '../../services/legends.js';
import { findings } from '../../services/findings.js';
import { costOverview, setSubscription, subscriptions } from '../../services/cost.js';
import { inTurns } from '../../services/turns.js';
import { HttpError, routeId, toInt } from '../../util.js';
import { estimatesParam, namedParam, HIDDEN_Q, platformParam } from './common.js';
import { BRAND } from '../../brand.js';

/** Registers this file's routes on r, in the order they have always had. */
export function register(r, app, ctx) {
  const { clamp, db, settings, RANGE_Q, EST_Q, groupParam, insightOpts, SESSION_REF_DOC } = ctx;

  // ---------- stats ----------
  r.get('/api/v1/stats', (c) => {
    const opts = { range: c.query.range, group: c.query.group, gameId: toInt(c.query.game_id), platform: platformParam(c.query) ?? undefined, weekStartsOn: settings.get('week_starts_on'), estimates: estimatesParam(c.query, settings) };
    const s = computeStats(db, opts);
    if (c.query.compare !== 'true' && c.query.highlights !== 'true') return s;
    // no explicit `now`: like the stats themselves, both are kept until the next write
    return {
      ...s,
      ...(c.query.compare === 'true' ? { previous: comparePeriod(db, opts) } : {}),
      ...(c.query.highlights === 'true' ? { highlights: periodHighlights(db, { range: opts.range, platform: opts.platform || null, gameId: opts.gameId, weekStartsOn: opts.weekStartsOn }) } : {}),
    };
  }, {
    summary: 'Aggregated stats for a range. Inferred pre-tracking history is included (and reported separately) unless estimates=exclude',
    query: { range: '7d|30d|90d|365d|week|month|year|all|year:2026|month:2026-05', group: 'day|week|month|year', game_id: '', platform: '', estimates: 'include|exclude|only',
      compare: 'true = add `previous`: the same numbers for the period before, like for like (null for all time)', highlights: 'true = add `highlights`: new games, achievements unlocked, the most varied day' },
    returns: '{ range, total_minutes, sessions, games_played (all time, whole library: the games you have played, as every page counts them), games_dated (games with play on a day), …, previous?: { range, total_minutes, tracked_minutes, sessions, games_played, days_played, avg_session_minutes, avg_per_day_minutes, longest_session_minutes } | null, '
      + 'highlights?: { new_games: { count, items: [{ game_id, title, cover_url, first_day }] }, achievements: { unlocked, points, games, rarest }, most_varied_day: { day, games } | null } }',
  });
  r.get('/api/v1/stats/lifetime', () => lifetime(db), { summary: 'Lifetime totals (including imported history)' });
  r.get('/api/v1/stats/heatmap', (c) => heatmap(db, { year: c.query.year, platform: platformParam(c.query) ?? undefined, gameId: toInt(c.query.game_id), estimates: estimatesParam(c.query, settings) }), { summary: 'Minutes per day for a year', query: { year: '', game_id: '', platform: '', estimates: 'include|exclude|only' } });
  r.get('/api/v1/stats/year/:year', (c) => {
    if (!/^\d{4}$/.test(c.params.year)) throw new HttpError(400, 'year must be YYYY');
    return yearInReview(db, toInt(c.params.year), { weekStartsOn: settings.get('week_starts_on'), estimates: estimatesParam(c.query, settings) });
  }, { summary: 'Year in review', query: { estimates: 'include|exclude' },
    returns: '{ year, total_minutes, ..., completed (games completed (100%) in the year), beaten (games beaten in it), finished (beaten or completed, a game once), '
      + 'finished_years (years with a dated finish, newest first, including years without playtime), '
      + 'finished_list: [{ game_id, title, cover_url, kind: beaten | completed, on (YYYY | YYYY-MM | YYYY-MM-DD), from: set | achievements }] (oldest first, at most 50), '
      + 'finished_undated (finished games with no date: in no year until one is given), story: { parts: [text | { g, t } | { b }] } | null (the year in a few sentences: what it opened with, a month one game ruled, what took its last months, new games and finishes) }. By the dates of PATCH /games/{id}/dates, never by when a game was last edited. Hidden games count in every figure and are not named in it' });
  r.get('/api/v1/stats/month/:month', (c) => {
    const month = c.params.month === 'latest' ? latestMonth(db) : c.params.month;
    return monthInReview(db, month, { weekStartsOn: settings.get('week_starts_on'), estimates: estimatesParam(c.query, settings) });
  }, { summary: 'Month in review. `month` is YYYY-MM, or `latest`: the last month that is over and has play (else this one)', query: { estimates: 'include|exclude' },
    returns: '{ month, current (still running: numbers so far), total_minutes, tracked_minutes, estimated_minutes, sessions, games_played, days_played, top_games, platforms, days: [{ day, minutes (tracked) }], '
      + 'busiest_day, longest_session, longest_streak (days in a row inside the month), new_games, new_game_list, achievements: { unlocked, points, games, rarest }, finished, finished_list (as /stats/year; a finish dated only by its year is in no month), '
      + 'previous: { month, total_minutes, games_played, days_played } | null (the month before, to the same day while this one is running; null before tracking began), prev_month, next_month (nearest months with play, YYYY-MM or null) }. Hidden games count in every figure and are not named in it' });
  r.get('/api/v1/stats/years', (c) => {
    // years with play that counts (an excluded entry's play is in no stats)
    const first = db.prepare('SELECT MIN(day) d FROM play_days WHERE excluded = 0 AND estimated IN (0, 1)').get().d;
    const ys = [];
    if (first) for (let y = new Date().getFullYear(); y >= Number(first.slice(0, 4)); y--) if (db.prepare('SELECT 1 FROM play_days WHERE excluded = 0 AND estimated IN (0, 1) AND day >= ? AND day <= ? LIMIT 1').get(`${y}-01-01`, `${y}-12-31`)) ys.push(y);
    const cur = new Date().getFullYear();
    if (!ys.includes(cur) && c.query.played !== 'true') ys.unshift(cur);
    return ys;
  }, { summary: 'Years that have play data, newest first, and this year', query: { played: 'true leaves this year out until it has play' } });
  r.get('/api/v1/achievements/overview', (c) => {
    const limit = clamp(c.query.limit, 12, 1, 50);
    const platform = platformParam(c.query);
    const year = c.query.year ? Number(c.query.year) : null;
    if (year != null && !(Number.isInteger(year) && year >= 1970 && year <= 2999)) throw new HttpError(400, 'year must be a year, as in 2026');
    // (the last 30 days move with the clock, not only with a write: an answer stands for its day)
    return memo(db, `ach-overview:${limit}:${platform || ''}:${year || ''}:${new Date().toDateString()}`, () => achievementOverview(db, { limit, platform, year }));
  }, {
    summary: 'Every achievement and trophy across games: lifetime totals and per platform (Gamerscore, platinums), the latest and the rarest unlocks, the games closest to 100% and the ones completed',
    query: { limit: 'list length (default 12, max 50)', platform: 'one platform (steam, xbox, psn…); platforms still lists every one', year: 'recent is that year\'s latest unlocks (YYYY)' },
    returns: '{ totals: { unlocked, total, percent, points, points_total, platinum, games, games_unlocked, completed, average (percent, over the games with an unlock), rare (under 10% of players), undated, last_30_days }, platforms: [...], years: [{ year, unlocked }], recent: [achievement + game_id, title, cover_url], rarest: [...], closest: [{ game_id, title, unlocked, total, percent, left }], completed: [{ game_id, title, platform, platforms, total, platinum, completed_at }] (one a game) }',
  });
  r.get('/api/v1/stats/achievements', (c) => {
    if (c.query.group && !['day', 'week', 'month', 'year'].includes(c.query.group)) throw new HttpError(400, 'group must be day, week, month or year');
    return achievementStats(db, { range: c.query.range, group: c.query.group, platform: platformParam(c.query), weekStartsOn: settings.get('week_starts_on'), limit: clamp(c.query.limit, 10, 1, 100), named: namedParam(c.query) });
  }, {
    summary: 'Achievement / trophy stats for a range: unlocks per period, rarest unlocks, games completed, totals, completion of played games',
    query: { range: '7d|30d|90d|365d|week|month|year|all|year:2026|month:2026-05 (default 30d)', group: 'day|week|month|year (default: by the range\'s length, as /stats)', platform: 'steam|xbox|psn', limit: 'rarest / completed list length (default 10, max 100)', hidden: HIDDEN_Q },
    returns: '{ range: { from, to, label, group }, unlocked, points (gamerscore), grades: { platinum, gold, silver, bronze } - all unlocked in the range (all time: also those with no date, counted in undated); undated; '
      + 'series: [{ key, unlocked, points }] per group; rarest: [achievement + { game_id, title, cover_url }] unlocked in the range, rarest first; '
      + 'completed: [{ entry_id, game_id, title, cover_url, platform, total, unlocked, platinum, completed_at }] completed in the range, newest first; completed_count; '
      + 'totals (all time): { unlocked, total, percent, points, points_total, grades, entries (titles with achievements), completed }; '
      + 'completion: { entries (played titles with achievements), average_percent, buckets: [{ label, min, max, count }] (0%, 1-24%, 25-49%, 50-74%, 75-99%, 100%) } }. '
      + 'Excluded entries are left out.',
  });

  // ---------- insights (charts: punchcard, lengths, stacks, timelines, library, records) ----------

  r.get('/api/v1/stats/punchcard', (c) => punchcard(db, { range: c.query.range, ...insightOpts(c) }), {
    summary: 'Minutes by weekday x hour of day for a range (tracked play with exact start/end times only)',
    query: { range: `${RANGE_Q} (default 30d)`, game_id: '', platform: '' },
    returns: '{ range: { from, to, label }, estimates: "exclude" (always: estimated history and sync-window sessions have no reliable time of day), week_starts_on, '
      + 'minutes: number[7][24] (index 0 = Sunday, as getDay(); local hours; a session is split across the hours and days it covers), weekday: number[7], hours: number[24], '
      + 'days: number[7] (how many of each weekday the range holds, for averages), total_minutes (in the grid), tracked_minutes (all tracked play in the range), '
      + 'untimed_minutes (tracked play without exact times, not in the grid), busiest: { weekday, hour, minutes } | null, busiest_weekday: { weekday, minutes } | null, busiest_hour: { hour, minutes } | null, favorite_weekday: the favourite day as Findings, Today and Year in review name it (all tracked play, a night running to 5 a.m.; nights: a night owl, say "Friday nights") | null }',
  });
  r.get('/api/v1/stats/session-lengths', (c) => sessionLengths(db, { range: c.query.range, exact: c.query.exact === 'true' || c.query.exact === '1', ...insightOpts(c) }), {
    summary: 'Distribution of tracked session lengths for a range: histogram, median, p90, longest',
    query: { range: `${RANGE_Q} (default 30d)`, game_id: '', platform: '', exact: 'true = only sessions with exact start/end times (a sync window can hold several sittings)' },
    returns: '{ range: { from, to, label }, estimates: "exclude" (always: history is not sessions), exact_only, sessions (tracked play sessions ending in the range), exact_sessions, total_minutes, '
      + 'mean_minutes, median_minutes (the middle value; mean of the two middle ones for an even count), p90_minutes (nearest rank), '
      + 'buckets: [{ label, min, max (minutes; max exclusive, null = open), count, minutes }] (<15m, 15-30m, 30-60m, 1-2h, 2-3h, 3-5h, 5h+), '
      + `longest: ${SESSION_REF_DOC} | null (the first to reach that length) }`,
  });
  r.get('/api/v1/stats/platforms', (c) => {
    const by = c.query.by || 'platform';
    if (!['platform', 'device'].includes(by)) throw new HttpError(400, 'by must be platform or device');
    return platformSeries(db, { range: c.query.range, group: groupParam(c.query.group), by, estimates: estimatesParam(c.query, settings), ...insightOpts(c) });
  }, {
    summary: 'Minutes per platform (or device) per period, tracked and estimated apart - for stacked charts',
    query: { range: `${RANGE_Q} (default 30d)`, group: 'day|week|month|year (default: by the range\'s length, as /stats)', by: 'platform (default) | device', game_id: '', platform: '', estimates: EST_Q },
    returns: '{ range: { from, to, label, group }, by, estimates, keys: string[] (period keys, as /stats series), '
      + 'series: [{ name (the platform, or the device as the platform reported it; null = no device known - history has none), minutes, tracked_minutes, estimated_minutes, tracked: number[keys], estimated: number[keys] }] (most played first), '
      + 'totals: { tracked: number[keys], estimated: number[keys] } }',
  });
  r.get('/api/v1/stats/timeline', (c) => timeline(db, {
    range: c.query.range || '365d', group: groupParam(c.query.group), limit: clamp(c.query.limit, 10, 1, 50), estimates: estimatesParam(c.query, settings), named: namedParam(c.query), ...insightOpts(c),
  }), {
    summary: '"When did I play what": the top games of a range with minutes per week / month (swimlanes), the most played game of each month, and the range in eras',
    query: { range: `${RANGE_Q} (default 365d)`, group: 'week|month (default: week up to 200 days, else month; day|year also accepted)', limit: 'games (default 10, max 50)', platform: '', estimates: EST_Q, hidden: HIDDEN_Q },
    returns: '{ range: { from, to, label, group }, estimates, keys: string[], games_played, '
      + 'games: [{ game_id, title, cover_url, minutes, estimated_minutes, first_day, last_day (in the range), tracked: number[keys], estimated: number[keys] }] (most played first), '
      + 'others: { tracked: number[keys], estimated: number[keys] } (every other game together), '
      + 'months: [{ month (YYYY-MM), game_id, title, cover_url, minutes, estimated_minutes, month_minutes, share (0-1 of the month) }] (months with play), '
      + 'eras: [{ game_id, title, cover_url, from, to (YYYY-MM), months, minutes, estimated_minutes, kind: game | variety | break, share (0-1: the game\'s share of all play in the era; null unless game), '
      + 'total_minutes (all play in the era), alongside: [{ game_id, title, cover_url, minutes, estimated_minutes, share }] (game eras: the other games with at least 5% of the era, top 3), '
      + 'games: [same] (variety eras: the top 3 games), ordinal (1 for a game\'s first era, 2 for its return, ...; null unless game), color_index (0, 1, ... per distinct game in order of first appearance; null unless game) }] '
      + '(in order, covering every month from the first to the last with play: a game era is a run of months a game leads clearly - at least 30% of the month, or 20% and 1.5x the runner-up, '
      + 'or 20% of two or more months running - and a one-month interruption does not split it when the era\'s game still had 10% of that month and the interrupter had under 50% or the era\'s game 25%; '
      + 'variety: months without a clear lead (game_id / title null, minutes = all play); break: months without play (minutes 0)), '
      + 'era_range: { from, to (YYYY-MM), months } (every calendar month of the range, for a time axis) }',
  });
  r.get('/api/v1/games/:id/stats', (c) => gameCurve(db, routeId(c.params.id), { group: groupParam(c.query.group) || 'month', estimates: estimatesParam(c.query, settings), weekStartsOn: settings.get('week_starts_on') }), {
    summary: 'A game over time: cumulative minutes (tracked and estimated apart), sessions and achievement unlocks per period, first / last played',
    tag: 'stats',
    query: { group: 'day|week|month|year (default month)', estimates: EST_Q },
    returns: '{ game_id, title, cover_url, status, group, estimates, totals: { minutes (tracked + estimated + baseline), tracked_minutes, estimated_minutes, baseline_minutes (undated history: in totals, never on the curve), sessions }, '
      + 'first_day, last_day (first / last day on the curve), first_session_at, last_session_at (tracked play), platform_first_played_at, platform_last_played_at (as the platforms report them), '
      + 'achievements: { total, unlocked, undated (unlocked at a time the platform does not know: not on the curve), percent }, '
      + 'series: [{ key, minutes, tracked, estimated, sessions (tracked, ending in the period), unlocked, cumulative_tracked, cumulative_estimated, cumulative_unlocked }] '
      + '(from the first play or unlock to now; [] when there is none). Excluded entries never count. 404 for an unknown game.',
  });
  r.get('/api/v1/stats/library', (c) => libraryOverview(db, {
    hidden: c.query.hidden === 'true', points: clamp(c.query.points, 500, 0, 2000), dustyLimit: clamp(c.query.dusty_limit, 20, 0, 100),
  }), {
    summary: 'Library overview: games and hours by status, platform, first-played year and year added; played vs never; dusty games; backlog age; hours distribution; completion vs hours',
    query: { hidden: 'true = include hidden games (default: left out, as GET /games)', points: 'completion scatter points (default 500, max 2000; most played first)', dusty_limit: 'dusty games listed (default 20, max 100)' },
    returns: '{ hidden_included, games, played, never_played, minutes (lifetime, as GET /games), tracked_minutes, history_minutes (estimated + undated baseline), '
      + 'by_status: [{ status, games, played, minutes, tracked_minutes, history_minutes }] (every status), by_platform: [{ platform, games, played, minutes, tracked_minutes, history_minutes }] (a game on two platforms counts on both), '
      + 'by_first_played_year: [{ year, games, minutes, from_history (games whose first play is known from history or the platform, not from tracking) }], first_played_unknown (played, no date), '
      + 'by_year_added: [{ year, games, minutes }] (date added / purchased, where a platform, import or licenses page gave it), added_unknown, '
      + 'hours: [{ label, min, max (lifetime minutes; max exclusive, null = open), games, minutes }] (Never, <1h, 1-5h, 5-10h, 10-25h, 25-50h, 50-100h, 100h+), '
      + 'dusty: { count, minutes, items: [{ game_id, title, cover_url, status, minutes, last_played_at, days_since }] } (played, not in over a year, not completed / beaten / dropped / wishlist; most hours first), '
      + `backlog: { count, minutes, median_days, buckets: [{ label, min_days, max_days, games }], oldest: [{ game_id, title, cover_url, since, days, minutes }] } (status backlog; age from the date added, else from when it entered ${BRAND.name}), `
      + 'completion: { games (with achievements), points: [{ game_id, title, minutes, percent, unlocked, total, status }] (at most `points`, most played first), truncated } }. Excluded entries never count.',
  });
  r.get('/api/v1/stats/year-over-year', (c) => {
    let years;
    if (c.query.years) {
      years = String(c.query.years).split(',').map((y) => y.trim()).filter(Boolean);
      if (!years.length || years.length > 10 || years.some((y) => !/^\d{4}$/.test(y))) throw new HttpError(400, 'years must be a comma list of up to 10 years (YYYY)');
      years = years.map(Number);
    }
    return yearOverYear(db, { years, estimates: estimatesParam(c.query, settings), ...insightOpts(c) });
  }, {
    summary: 'Years side by side: minutes per month (tracked / estimated), totals, the same date in each year, top game, new games',
    query: { years: 'comma list, up to 10 (default: last year and this year)', game_id: '', platform: '', estimates: EST_Q },
    returns: '{ estimates, years: [{ year, partial (the current year), total_minutes, tracked_minutes, estimated_minutes, to_date: { through (MM-DD, today), minutes, tracked_minutes, estimated_minutes } (Jan 1 to the same date: compares years so far), '
      + 'sessions, games_played, days_played (tracked), new_games (first ever play in that year), top_game: { game_id, title, cover_url, minutes, estimated_minutes } | null, '
      + 'months: [{ month (1-12), key (YYYY-MM), minutes, tracked, estimated, sessions }] }] (oldest first) }',
  });
  r.get('/api/v1/stats/style', (c) => playStyle(db, { range: c.query.range || '365d', platform: platformParam(c.query), weekStartsOn: settings.get('week_starts_on'), limit: clamp(c.query.limit, 10, 1, 50) }), {
    summary: 'How you play: focus per week, what became of the games started, staying power, comebacks (tracked play only)',
    query: { range: '7d|30d|90d|365d|year:2026|all (default 365d)', platform: '', limit: 'games listed per part (default 10)' },
    returns: '{ range, rules, focus: { weeks, games_per_week, median_top_share, style: focused|balanced|varied, series: [{ key, games, minutes, top_share, partial? (the week under way: not in the medians) }] } | null, '
      + 'starts: { count, outcomes: { finished, playing, invested, faded, tried, dropped }, median_minutes, median_days, items: [{ game_id, title, first_day, last_day, minutes, days, span_days, outcome, early_share }] }, '
      + 'staying_power: { games, median_early_share, median_span_days } | null, comebacks: { count, items: [{ game_id, title, returned_on, gap_days, minutes_since }] } }',
  });
  r.get('/api/v1/stats/tags', (c) => tagStats(db, { kind: c.query.kind || 'genre', range: c.query.range || '365d', group: c.query.group, platform: platformParam(c.query), estimates: estimatesParam(c.query, settings), weekStartsOn: settings.get('week_starts_on'), limit: clamp(c.query.limit, 12, 1, 50) }), {
    summary: 'Play by IGDB tag (genre, theme, mode, perspective, franchise, developer, publisher): a game counts fully in each of its tags',
    query: { kind: TAG_KIND_NAMES.join('|'), range: '7d|30d|90d|365d|year:2026|all (default 365d)', group: 'day|week|month|year', platform: '', estimates: 'include|exclude|only', limit: 'tags listed and charted (default 12)' },
    returns: '{ kind, range, estimates, coverage: { games, matched_games, minutes, matched_minutes, untagged_minutes }, tags (how many in the range), items: [{ name, minutes, estimated_minutes, games, sessions, finished, share }], keys, series: [{ name, values }] }',
  });
  r.get('/api/v1/tags', (c) => {
    const kind = c.query.kind;
    if (kind && !TAG_KIND_NAMES.includes(kind)) throw new HttpError(400, `kind must be one of ${TAG_KIND_NAMES.join(', ')}`);
    return memo(db, `tag-list:${kind || ''}`, () => db.prepare(`SELECT t.kind, t.name, COUNT(*) games FROM game_tags t JOIN games g ON g.id = t.game_id AND g.hidden = 0
      ${kind ? 'WHERE t.kind = ?' : ''} GROUP BY t.kind, t.name ORDER BY t.kind, games DESC, t.name`).all(...(kind ? [kind] : [])));
  }, { summary: 'The IGDB tags in the library with how many games have each (hidden games left out)', query: { kind: TAG_KIND_NAMES.join('|') }, returns: '[{ kind, name, games }]' });
  r.get('/api/v1/stats/pace', (c) => paceStats(db, { limit: clamp(c.query.limit, 10, 1, 50) }), {
    summary: 'Your hours against IGDB\'s typical time to beat, for games marked Completed or Beaten',
    query: { limit: 'games listed (default 10)' },
    returns: '{ games, median_ratio (your time / typical; null without data), items: [{ game_id, title, minutes, typical_minutes, basis: main|extra, complete_minutes, ratio }] }',
  });
  r.get('/api/v1/stats/reviews', (c) => (settings.get('steam_reviews') === false ? { compared: 0, needed: 20, above: [], below: [], unopened: [] } : memo(db, `steam-reviews:${clamp(c.query.limit, 5, 1, 50)}`, () => againstSteam(db, { limit: clamp(c.query.limit, 5, 1, 50) }))), {
    summary: 'Your ratings against Steam\'s players: the games you liked more and less than most, by rank among the games you rated, and the best reviewed ones you never opened',
    query: { limit: 'games in each list (default 5)' },
    returns: '{ compared (rated games with reviews), needed (how many the comparison takes), above: [{ game_id, title, cover_url, rating, reviews: { appid, positive, negative, total, percent, score, label, recent, url } }], below: [...], unopened: [...] }',
  });
  r.get('/api/v1/stats/facts', (c) => facts(db, { weekStartsOn: settings.get('week_starts_on'), limit: clamp(c.query.limit, 6, 1, 20) }), {
    summary: 'Facts for today, most notable first: what happened on this day in earlier years, round numbers passed, records set and games come back to this week, a streak under way',
    tag: 'stats',
    query: { limit: 'facts returned (default 6)' },
    returns: '{ day, facts: [{ id, kind (on_this_day|milestone|lifetime_milestone|rank|comeback|record_session|record_day|streak|trend|backlog), text (an English one-liner from a fixed template), '
      + 'bold (the part of the text that is its number), score, game_id?, title?, title_at? (where the title starts in text), ...the numbers it refers to }], on_this_day: every fact of kind on_this_day (also those beyond limit) }',
  });
  r.get('/api/v1/stats/backlog', () => backlogReality(db), {
    summary: 'How long the backlog would take: what is left of the expected length of the games marked Backlog, against your tracked hours a week',
    tag: 'stats',
    returns: '{ games, with_typical_time, assumed (games without a typical time, counted at the median of the others), remaining_minutes, pace_ratio, personal_pace, weekly_minutes, '
      + 'weeks, years (null without a pace or a typical time), added_per_month, finished_per_month (null until the library is four months old), text | null }',
  });
  r.get('/api/v1/stats/trophy-case', () => trophyCase(db), {
    summary: 'Your whole gaming life in a few numbers, every platform and all time: hours (history before tracking and undated included), games, platforms, achievements and trophies, Gamerscore, platinums, completed games, the rarest unlock and the most played game',
    tag: 'stats',
    returns: '{ minutes, games, platforms: [{ platform, name, minutes, games }] (most played first), achievements, gamerscore, platinums, completed, '
      + 'rarest: { name, description, icon_url, rarity (%), unlocked_at, game_id, title, platform } | null, top_game: { game_id, title, cover_url, minutes, share } | null }',
  });
  r.get('/api/v1/stats/secret-trophies', () => secretTrophies(db, Date.now(), hiddenKinds(settings.get('hide_info'))), {
    summary: 'Personal discoveries from dated play and exact game dates. Hidden games, excluded copies and categories hidden in Settings are left out.',
    tag: 'stats',
    returns: '{ found: [{ id, theme, rarity (common | uncommon | rare | epic | legendary: how hard it is to earn, judged by hand), name, day, since, note, games: [{ id, title, cover_url }] }], hints: [{ theme, rarity, hint, clue, today, close }] }',
  });

  r.get('/api/v1/stats/milestones', async (c) => {
    const category = c.query.category || null;
    if (category && !CATEGORIES.includes(category)) throw new HttpError(400, `category must be one of ${CATEGORIES.join(', ')}`);
    if (!milestonesKept(db)) await inTurns([() => franchiseIndex(db)], c.pause); // a second or more on a big library: others are answered halfway
    return milestones(db, { limit: clamp(c.query.limit, 60, 1, 1000), all: c.query.all === 'true', category, named: namedParam(c.query) });
  }, {
    summary: 'Career milestones: the round numbers of your whole history, tracked and estimated, each with the day it was reached as precisely as the evidence allows, and the ones coming up. '
      + 'Playtime (in all, by year, by platform, 100+ hours in a game), library (games played, platforms, decades of releases, old games, launch days), genres, series, achievements, the career (its years and decades, coming back to a game) and habits (tracked play)',
    tag: 'stats',
    query: {
      limit: 'milestones listed, newest first (default 60, max 1000)', all: 'true = every milestone reached; otherwise the notable ones: of each kind, the three highest rungs you have reached, and every career first',
      category: CATEGORIES.join('|'), hidden: HIDDEN_Q,
    },
    returns: '{ day, first_day (your first known play), first_precision, total, notable_total, counts: { kind: n }, categories: { category: n }, years: [{ year, n }] (newest first), '
      + `reached: [{ id, kind (${Object.keys(MARKS).join('|')}), category, text, value, tier (the rung on its ladder), notable, day | null (date unknown: only undated history reaches it), `
      + 'precision: day|month|year|null (estimated history: "around March 2015" or "in 2015"), basis: tracked|estimated|unlock|platform|marked (a date you gave)|undated, subject?, game_id?, title?, detail? }] newest first, undated last, '
      + 'coming: [{ id, kind, category, text, target, current (in the unit of target), percent, subject?, game_id?, title? }] nearest first, ladders (with all=true): { kind: [[mark, metal]] }, every step of every kind }',
  });
  r.get('/api/v1/franchises', (c) => franchiseList(db, { q: String(c.query.q || ''), limit: clamp(c.query.limit, 500, 1, 2000) }), {
    summary: 'Franchises with games of yours, most played first: the big ones curated (every main entry in release order, the ones you do not own too, in eras, with remakes, remasters and re-releases linked to the games they are versions of), the rest from IGDB and the titles',
    tag: 'stats',
    query: { q: 'name contains, or one of its other names (GTA)', limit: 'max 2000 (default 500)' },
    returns: '{ total, curated, known (how many curated ones there are), launch_days (games you were there for on launch day), items: [{ id, name, aliases: [its other names], curated, launch_days, games, played, finished, minutes (history included), first_day, last_day, released: { from, to } (years), '
      + 'mainline: { total, owned, played, in_played, played_in, finished } | null (curated only; owned in any version, played as itself, a remake or a remaster; in_played: main games only in a collection you played, whose titles are played_in), '
      + 'next: { title, year, kind, game_id, owned, via (the version or collection you have it in), play_as: { title, year, kind } | null (a version of it you could play, when you have none), earlier (none after your latest: the closest before it) } | null, '
      + 'covers: [url], era_count, your_era: { index, name, from, to } | null (the era you played most), '
      + 'steps: each main game in release order, a letter each (f finished, p played, o in your library, - not yours), pick: { title, year, why, line } | null (what its page suggests first) }] }',
  });
  r.get('/api/v1/franchises/not-yours', () => franchisesToFind(db), {
    summary: 'The curated franchises you have no game of, by name',
    tag: 'stats',
    returns: '{ total, items: [{ id, name, aliases, look: [colour, colour] | null, main (how many main games), from, to (years) }] }',
  });
  r.get('/api/v1/franchises/:key', (c) => {
    const f = franchiseDetail(db, c.params.key); // (the router has decoded it)
    if (!f) throw new HttpError(404, 'No such franchise');
    return f;
  }, {
    summary: 'A franchise by id or name: its games in release order (curated: every entry, with yours matched), its eras, the versions of each game, totals, what to play next, the order you played it in and, for some, the story order',
    tag: 'stats',
    returns: '(as in GET /franchises) plus eras: [{ index, name, note, from, to, main: { total, owned, played, in_played (in a collection you played, not counted as played), finished }, other_kinds (kinds of the non-main games you played in it), games, minutes, first_day, last_day }], '
      + 'items: [{ key, year, title, kind: main|spinoff|remake|remaster|rerelease|collection|hub (a launcher holding several games)|other, curated, era (index) | null, '
      + 'game: { id, title, cover_url, minutes, status, state, platforms, first_day, last_day, complete } | null, others (more copies), '
      + 'of: [{ key, title, year }] (what a version is a version of; what a collection holds), partial (a remake of part of it), versions: [{ key, title, year, kind, state, game_id }] (its remakes, remasters, re-releases and the collections holding it), '
      + 'via: { game_id, title, kind, year, key, played (a collection you played) } | null (the version it stands through), addons: [{ id, title, minutes, kind: test|bonus }] (betas and bonus content of it), note (of an app), '
      + 'state: finished|playing|played|dropped|owned|missing }] (release order), '
      + 'your_order: { games: [{ id, key (of its item), title, first_day, year, known_from (the year of the game it is a later release of, when you first played it before this release came out), released (its day, where known), launch (true: an achievement or tracked play within a day of release) }], in_release_order, pairs }, rarest: { items: [achievement + { game_id, title }] (up to 5 under 25%, two a game), unlocked (all you earned in it) }, story: [item keys] | null (the order of the story, where it differs), '
      + 'look: [colour, colour] | null, map: { kind: tree|lanes|rail|grid|numbers, title, note, cols?, rows: [{ name | number, note, role?, key?, cells: [{ key, label? }], played, total }] } | null (how its games fit together, by item keys), '
      + 'picks: [{ key, title, year, why: carry_on|line|yours|newest|recent|order|after|before|start|finish, state, game_id, via?, play_as?, line?, played?, total?, minutes? }] (what to play next, up to three)',
  });
  r.get('/api/v1/stats/findings', (c) => findings(db, { range: c.query.range || '365d', platform: platformParam(c.query), estimates: c.query.estimates === 'exclude' ? 'exclude' : 'include',
    weekStartsOn: settings.get('week_starts_on'), limit: clamp(c.query.limit, 8, 1, 20) }), {
    summary: 'Findings: what stands out in a range that you would not think to look for (how long after release you play games, how much one game or series takes, the day that carries your week, play after midnight, what you start and finish, rare unlocks, engines)',
    tag: 'stats',
    query: { range: '7d|30d|90d|365d|year:2026|all (default 365d)', platform: '', estimates: 'include|exclude', limit: 'findings returned (default 8)' },
    returns: '{ range: { from, to, label }, findings: [{ id, title, score, parts: [text | { g: game id, t: title } | { d: YYYY-MM-DD, p: day|month|year } | { b: a figure } | { l: href, t: text }] }] } the most telling first',
  });
  r.get('/api/v1/stats/cost', () => costOverview(db, settings), {
    summary: 'What an hour cost you: what you paid for games over the hours you played them, and each subscription you gave a monthly price over the hours of the games you have through it. Empty until you type a price',
    tag: 'stats',
    returns: '{ currency (the "currency" setting), games: [{ id, title, cover_url, paid, minutes, per_hour | null (not played) }] (dearest hour first), bought: { games, paid, minutes, per_hour | null }, '
      + 'subscriptions: [{ name, monthly | null (no price given), months (months with play on a game you have through it), cost | null (monthly x months), minutes, games, per_hour | null }] }',
  });
  r.put('/api/v1/subscriptions', (c) => {
    const all = setSubscription(settings, c.body?.name, c.body?.monthly);
    return { subscriptions: Object.values(all).map((s) => ({ name: s.name, monthly: s.monthly / 100 })) };
  }, {
    summary: 'Say what a subscription costs a month (Game Pass, PS Plus ...), or take its price away (monthly: null). It is found by its name, the one given to games under "How you have it"',
    tag: 'stats',
    body: '{ name, monthly: a number like 16.99, or null }',
    returns: '{ subscriptions: [{ name, monthly }] }',
  });
  r.get('/api/v1/subscriptions', () => ({ subscriptions: Object.values(subscriptions(settings)).map((s) => ({ name: s.name, monthly: s.monthly / 100 })) }), {
    summary: 'The subscriptions you gave a monthly price', tag: 'stats', returns: '{ subscriptions: [{ name, monthly }] }',
  });
  r.get('/api/v1/legends', () => legends(db, settings), {
    summary: 'Legends: the stories in your career - eras of your own (and eras found in your play, to adopt), then the series, makers, console generations, trends, genres and platforms found in your library, the most played first',
    tag: 'stats',
    returns: '{ career, eras: [...], suggested: [{ key, name, from, to (null: still going), minutes, why, game?: { id, title, cover_url } }] (stretches that stand out: the months one game led, the years one platform held; POST them to /legends/eras to adopt), '
      + 'series: [...] (the top 8; series_total in all, the rest under GET /franchises), makers, generations (oldest first), trends, genres, platforms }, each a card: '
      + '{ kind: series|maker|generation|trend|genre|platform|era|career, id, name, tagline?, games, played, minutes (history included), from, to (the years you played it), top (its most played game), covers: [url], '
      + 'from_day?, to_day? (an era, a generation), note?, unlocks?, unlock_games?, weekly? (an era: achievements unlocked in it, the games they are in, and its hours a week), peak?: { from, to } (the years a trend was at its height) }',
  });
  r.get('/api/v1/legends/developers', () => developers(db), {
    summary: 'The studios behind the games in your library, most played first', tag: 'stats',
    returns: '{ items: [{ id, kind, name, games, played, minutes, from, to, top, covers; a well-known studio also aliases, look: [colour, colour], home, since, mainline: { total, owned, played, finished } (its best-known games), steps (a letter for each: f finished, p played, o yours, - not), pick }], '
      + 'others: [{ id, name, aliases, look, home, main, from, to }] (well-known studios you have no game of) } (use the id for /legends/developer/:id)',
  });
  r.get('/api/v1/legends/:kind/:id', (c) => {
    const l = legend(db, settings, c.params.kind, c.params.id);
    if (!l) throw new HttpError(404, 'No such legend');
    return l;
  }, {
    summary: `One legend's story (kind: ${LEGEND_KINDS.join(', ')}; the career's id is "all"): its numbers and the chapters that tell it`,
    tag: 'stats',
    returns: '{ kind, id, name, tagline, window: { from, to } | null (an era: only what was played in it), standing: { share (% of all the time on record), rank, of (its place among its kind, by hours), achievements, weekly (an era: hours a week) }, totals: { games, played, finished, minutes, dated, undated, first_day, last_day, active_years, series }, '
      + 'chapters: [{ id, title, parts: [text | { g: game id, t: title } | { d: YYYY-MM-DD, p: day|month|year } | { b: a figure }] }], '
      + 'years: [{ year, minutes, estimated, top: { id, title, minutes } | null }] (every year from the first to the last), months (an era of three years or less, likewise), '
      + 'games: [{ id, title, cover_url, minutes, first_day, last_day, state, platforms, release_year, series }] most played first, series: [{ id, name, minutes, games }], platforms: [{ platform, minutes, games }], '
      + 'series_detail (a series: as GET /franchises/:key), studio_detail (a developer or a maker: the same shape, its games as items; a well-known studio also home, since and mainline, how many of its best-known games you have played), generation: { short, from_day, to_day }, peak: { from, to } (a trend), era, milestones (an era of your own: the badges earned in it) '
      + 'and compare: { eras: [{ id, name, from, to, minutes, weekly, games, fresh (games first played in it), achievements, top }], career: { minutes, weekly } } (every era of yours by the same measures) }',
  });
  r.get('/api/v1/legends/eras', () => ({ items: listEras(settings) }), { summary: 'Your own eras, oldest first (no stats: GET /legends has those)', tag: 'stats', returns: '{ items: [{ id, name, from, to (null: still going), note }] }' });
  r.post('/api/v1/legends/eras', (c) => addEra(settings, c.body), {
    summary: 'Add an era of your own (college, a job, a city): a legend of what you played between two dates',
    tag: 'stats',
    body: '{ name (up to 60 characters), from (2012, 2012-09 or 2012-09-01), to? (likewise, the end of the period; empty: still going), note? (up to 200 characters) }',
    returns: '{ id, name, from, to, note }',
  });
  r.post('/api/v1/legends/eras/suggestions/dismiss', (c) => dismissEra(settings, c.body?.key), { summary: 'Set a suggested era aside (its key, from GET /legends): it is not suggested again', tag: 'stats', body: '{ key }', returns: '{ ok }' });
  r.patch('/api/v1/legends/eras/:id', (c) => updateEra(settings, routeId(c.params.id), c.body), { summary: 'Change an era of your own (any of name, from, to, note)', tag: 'stats', returns: '{ id, name, from, to, note }' });
  r.delete('/api/v1/legends/eras/:id', (c) => removeEra(settings, routeId(c.params.id)), { summary: 'Remove an era of your own (your play is untouched)', tag: 'stats', returns: '{ ok }' });
  r.get('/api/v1/games/:id/forecast', (c) => {
    const f = finishForecast(db, routeId(c.params.id));
    if (!f) throw new HttpError(404, 'Game not found');
    return f;
  }, {
    summary: 'When a game will be finished at the pace it is played: IGDB\'s typical time, scaled by how your finished games compared with it, less what is played',
    tag: 'stats',
    returns: '{ available: false, reason: finished|dropped|no_typical_time|no_time } | { available: true, typical_minutes, basis: main|extra, pace_ratio, personal_pace, expected_minutes, played_minutes, '
      + 'remaining_minutes, percent, weekly_minutes (tracked, last four weeks), weeks, finish_day (null unless state is playing), state: playing|idle|past, text }',
  });
}
