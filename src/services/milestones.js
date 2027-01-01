// Career milestones: the round numbers of a whole gaming life, each with the day it was reached
// as precisely as the evidence allows, and the ones coming up.
//
// A career reaches back long before tracking began, so every source of dates is used:
//  - tracked play and imported sessions: the day;
//  - achievement and trophy unlocks, a platform's first played date: the moment;
//  - estimated history (see inference.js): its day is a spread of hours over a window, so a
//    milestone it carries is said "around March 2015" when the window rests on unlocks or on your
//    dates, and "in 2015" when it rests on less;
//  - undated history counts toward totals, and a milestone only it reaches has no date at all.
// Streaks, days with play, sessions and their times of day need real days: tracked play only.
//
// Varied on purpose, like a music service's listening milestones: playtime in all, by year and by
// platform; the library (games played, platforms, decades of releases, old games, launch days);
// genres; series; achievements; the career itself (its years and decades); habits. A single game
// is a milestone only at a hundred hours and up. What counts as notable is measured against the
// career: of each kind, the three highest rungs this player has reached (and every career first).

import { createHash } from 'node:crypto';
import { statementRows, grouped } from '../util.js';
import { dayKey, isKept, unnamedGames, parseDay, streakDays, keptLibraryMemo, unmarkedMemo, playMemo, playParts, countedSittingMemo, sittingParts, unlockMemo } from './stats.js';
import { unlockList, achievementLists } from './ach-totals.js';
import { franchiseIndex, unnamedSeries } from './franchises.js';
import { PLAYED_ON } from './playedon.js';
import { finishedGames, moreMilestones } from './milestones-more.js';

// a time before 1971 is a placeholder (Steam reports 1 Jan 1970 + a day for games last played before it kept dates)
const realTime = (t) => (Number.isFinite(t) && t >= Date.UTC(1971, 0, 1) ? t : null);

const DAY = 86_400_000;
const YEAR = 365.25 * DAY;
const ACTIVE_DAYS = 90;       // played this recently, a game / series / genre / platform can be "coming up"
const NEAR = 0.5;             // ... once it is at least half way to its next round number
const NOTABLE_RUNGS = 3;      // of each kind, the highest rungs reached that are shown first
const RARE_PERCENT = 5;       // an achievement this few players have
const ULTRA_PERCENT = 1;

export const MARKS = {
  // playtime
  hours: [10, 50, 100, 250, 500, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 7500, 10000, 12500, 15000, 20000, 25000, 30000, 40000, 50000],
  year_hours: [100, 250, 500, 750, 1000, 1500, 2000, 3000],          // in one calendar year
  platform_hours: [100, 250, 500, 1000, 2500, 5000, 10000, 25000],   // on one platform
  game_hours: [100, 250, 500, 1000, 2000, 3000, 5000, 10000],        // one game: only the extremes
  // library
  games: [1, 10, 25, 50, 100, 250, 500, 750, 1000, 1500, 2000, 3000, 5000], // games played (the 1st is your first game)
  platforms: [2, 3, 4, 5, 6, 8],
  release_decades: [2, 3, 4, 5, 6],                                  // decades of release among the games played
  retro: [10, 20, 25, 30, 40],                                       // a game this many years old when first played
  day_one: [1, 5, 10, 25, 50, 100],                                  // games first played on their release day
  beaten: [1, 10, 25, 50, 100, 250, 500, 1000],                      // games you beat or completed
  year_games: [10, 25, 50, 75, 100, 150],                            // different games in one calendar year
  // genres and series
  genres: [5, 10, 15, 20, 25],                                       // genres played
  genre_hours: [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000],
  genre_games: [5, 10, 25, 50, 100, 250, 500],
  series: [5, 10, 25, 50, 100, 200],                                 // series played
  series_hours: [25, 50, 100, 250, 500, 1000, 2500, 5000],
  series_games: [3, 5, 10, 15, 20, 30, 50],
  series_years: [5, 10, 15, 20, 25, 30],                             // from the first play of a series to a later one
  // achievements
  achievements: [1, 100, 500, 1000, 2500, 5000, 7500, 10000, 15000, 20000, 25000, 50000],
  ach_games: [10, 50, 100, 250, 500, 1000],                          // games with at least one unlock
  ach_day: [25, 50, 100, 200],                                       // unlocks in a single day
  rare: [1, 10, 50, 100, 250, 500, 1000],
  ultra_rare: [1, 10, 25, 50, 100],
  gamerscore: [1000, 5000, 10000, 25000, 50000, 75000, 100000, 150000, 250000, 500000, 1000000],
  completions: [1, 5, 10, 25, 50, 100, 250, 500],                    // games with every achievement, or the platinum
  platinums: [1, 5, 10, 25, 50, 100, 250],
  year_completions: [3, 5, 10, 25, 50],                              // completions in one calendar year
  ach_streak: [3, 5, 7, 14, 30, 50],                                 // days in a row with an unlock
  // the career
  career_years: [1, 5, 10, 15, 20, 25, 30, 40, 50],                  // since the first known play
  decades: [2, 3, 4, 5],                                             // decades with play
  game_years: [3, 5, 7, 10, 15, 20],                                 // calendar years one game was played in
  comeback: [2, 3, 5, 10, 15, 20],                                   // years away from a game before playing it again
  // habits (tracked play only)
  days: [10, 50, 100, 250, 365, 500, 1000, 2000, 3650],
  streak: [7, 14, 30, 50, 100, 200, 365, 500],
  sessions: [50, 100, 250, 500, 1000, 2500, 5000, 10000],
  long_session: [3, 5, 8, 12],                                       // hours in one session
  night: [1, 10, 50, 100, 250],                                      // sessions still going at 3 am
  weeks: [4, 12, 26, 52, 104, 208, 520],                             // weeks in a row with play
  big_day: [5, 8, 10, 12],                                           // hours in one day
  day_games: [3, 5, 8, 12],                                          // different games in one day
  full_years: [1, 2, 3, 5, 10],                                      // calendar years with play in every month
  // the shape of your play (milestones-more.js too)
  week_hours: [10, 20, 30, 40, 60],                                  // hours in one week, Monday to Sunday
  month_hours: [25, 50, 100, 150, 200],                              // hours in one calendar month
  month_games: [5, 10, 15, 20, 30],                                  // different games in one calendar month
  year_beaten: [5, 12, 25, 50, 100],                                 // games beaten in one calendar year
  month_beaten: [2, 3, 5, 10],                                       // games beaten in one calendar month
  regulars: [5, 10, 25, 50, 100, 250],                               // games played on ten days or more
  deep: [1, 5, 10, 25, 50, 100],                                     // games played for 50 hours
  ach_days: [10, 50, 100, 250, 500, 1000, 2000],                     // days with an unlock
  dates: [50, 100, 200, 300, 366],                                   // dates of the calendar (January 1 to December 31) with play, any years
  mornings: [1, 10, 50, 100, 250],                                   // days with a session begun from 5 to 8 in the morning
};

// The metal of each milestone, as on a trophy shelf: bronze below `silver`, then silver, gold and platinum.
// Set by hand per kind, so a medal means the same effort everywhere: 2,500 hours is gold, 30 days in a row
// is silver, a 12-hour session is platinum. A career first is bronze unless its kind says more.
export const GRADES = {
  hours: [500, 2500, 10000], year_hours: [500, 1000, 2000], platform_hours: [500, 2500, 10000], game_hours: [250, 500, 1000],
  games: [100, 500, 1500], platforms: [4, 6, 8], release_decades: [3, 4, 6], retro: [20, 30, 40], day_one: [10, 25, 100],
  genres: [10, 20, 25], genre_hours: [250, 1000, 5000], genre_games: [25, 100, 500],
  series: [25, 100, 200], series_hours: [100, 500, 2500], series_games: [10, 20, 50], series_years: [10, 20, 30],
  achievements: [1000, 5000, 20000], ach_games: [100, 500, 1000], ach_day: [50, 100, 200], rare: [50, 250, 1000], ultra_rare: [10, 50, 100],
  gamerscore: [25000, 100000, 500000], completions: [10, 50, 250], platinums: [5, 25, 100],
  career_years: [10, 20, 30], decades: [3, 4, 5],
  days: [365, 1000, 3650], streak: [30, 100, 365], sessions: [500, 2500, 10000], long_session: [5, 8, 12], night: [50, 100, 250],
  beaten: [25, 100, 500], year_games: [25, 50, 100], year_completions: [5, 10, 25], ach_streak: [7, 14, 30],
  game_years: [5, 10, 15], comeback: [5, 10, 15], weeks: [26, 52, 208], big_day: [8, 10, 12], day_games: [5, 8, 12], full_years: [2, 5, 10],
  week_hours: [20, 40, 60], month_hours: [50, 100, 200], month_games: [10, 20, 30], year_beaten: [12, 25, 100], month_beaten: [3, 5, 10],
  regulars: [25, 100, 250], deep: [5, 25, 100], ach_days: [100, 500, 2000], dates: [200, 300, 366], mornings: [50, 100, 250],
};
export const GRADE_NAMES = ['bronze', 'silver', 'gold', 'platinum'];

/**
 * The minutes of every day of play, a row per game, platform and basis, oldest first, as columns: row
 * i is on days[day[i]], of the game games[game[i]], on plats[plat[i]], known by basis[i], m[i] minutes.
 * Read a day's list at a time: a big library has a quarter of a million rows, and one object each was
 * most of the work (on the iPhone each crosses to the engine as text, its field names with it).
 */
function dayRows(db, known) {
  // (kept until play changes, for every game; one that is no longer in the library leaves its own list)
  const all = playMemo(db, 'day-rows', () => joinDayRows(playParts(db, 'day-rows', (where) => readDayRows(db, null, where('play_days')))));
  return all.games.every((id) => known.has(id)) ? all : readDayRows(db, known);
}
/** Two such lists, the second all of later days, as one. */
function joinDayRows([a, b]) {
  if (!b) return a;
  const days = [...a.days, ...b.days];
  const names = (x, y) => { const list = [...x]; const at = new Map(x.map((v, i) => [v, i])); return [list, y.map((v) => { let i = at.get(v); if (i === undefined) { at.set(v, i = list.length); list.push(v); } return i; })]; };
  const [plats, platAt] = names(a.plats, b.plats); const [games, gameAt] = names(a.games, b.games);
  const length = a.length + b.length;
  const join = (k, to) => { const out = new a[k].constructor(length); out.set(a[k].subarray(0, a.length)); for (let i = 0; i < b.length; i++) out[a.length + i] = to(b[k][i]); return out; };
  const same = (v) => v;
  return { length, days, plats, games, day: join('day', (i) => i + a.days.length), plat: join('plat', (i) => platAt[i]), basis: join('basis', same), game: join('game', (i) => gameAt[i]), m: join('m', same) };
}
function readDayRows(db, known, where = '1') {
  const days = []; const plats = []; const platAt = new Map(); const games = []; const gameAt = new Map();
  let n = 0; let cap = 1024;
  let day = new Uint32Array(cap); let plat = new Uint16Array(cap); let basis = new Uint8Array(cap); let game = new Uint32Array(cap); let m = new Float64Array(cap);
  const grow = () => {
    cap *= 2;
    const g = (a, C) => { const b = new C(cap); b.set(a); return b; };
    day = g(day, Uint32Array); plat = g(plat, Uint16Array); basis = g(basis, Uint8Array); game = g(game, Uint32Array); m = g(m, Float64Array);
  };
  const index = (list, at, v) => { let i = at.get(v); if (i === undefined) { at.set(v, i = list.length); list.push(v); } return i; };
  for (const r of statementRows(db.prepare(`SELECT day, basis, platform, json_group_array(game_id) g, json_group_array(m) m FROM (
      SELECT day, basis, platform, game_id, SUM(minutes) m FROM play_days WHERE excluded = 0 AND ${where}
      GROUP BY day, basis, platform, game_id HAVING m > 0 ORDER BY day, basis, platform, game_id) GROUP BY day, basis, platform ORDER BY day, basis, platform`))) {
    const ids = JSON.parse(r.g); const minutes = JSON.parse(r.m);
    const p = index(plats, platAt, r.platform);
    for (let i = 0; i < ids.length; i++) {
      if (known && !known.has(ids[i])) continue;
      if (days[days.length - 1] !== r.day) days.push(r.day);
      if (n === cap) grow();
      day[n] = days.length - 1; plat[n] = p; basis[n] = r.basis; game[n] = index(games, gameAt, ids[i]); m[n] = minutes[i]; n++;
    }
  }
  return { length: n, days, plats, games, day, plat, basis, game, m };
}

/** 'bronze' | 'silver' | 'gold' | 'platinum' for a mark `value` of `kind`. */
export const gradeOf = (kind, value) => {
  const g = GRADES[kind];
  if (!g) return 'bronze';
  let i = 0;
  while (i < g.length && value >= g[i]) i++;
  return GRADE_NAMES[i];
};

/** Every rung of every kind and its metal: { kind: [[mark, metal]] }. */
const LADDERS = Object.fromEntries(Object.entries(MARKS).map(([kind, marks]) => [kind, marks.map((v) => [v, gradeOf(kind, v)])]));

export const CATEGORY = {
  hours: 'playtime', year_hours: 'playtime', platform_hours: 'playtime', game_hours: 'playtime',
  games: 'library', platforms: 'library', release_decades: 'library', retro: 'library', day_one: 'library',
  genres: 'genres', genre_hours: 'genres', genre_games: 'genres',
  series: 'series', series_hours: 'series', series_games: 'series', series_years: 'series',
  achievements: 'achievements', ach_games: 'achievements', ach_day: 'achievements', rare: 'achievements', ultra_rare: 'achievements', gamerscore: 'achievements', completions: 'achievements', platinums: 'achievements',
  career_years: 'career', decades: 'career',
  days: 'habits', streak: 'habits', sessions: 'habits', long_session: 'habits', night: 'habits',
  beaten: 'library', year_games: 'library', year_completions: 'achievements', ach_streak: 'achievements', game_years: 'career', comeback: 'career',
  weeks: 'habits', big_day: 'habits', day_games: 'habits', full_years: 'habits',
  week_hours: 'habits', month_hours: 'habits', month_games: 'library', year_beaten: 'library', month_beaten: 'library', regulars: 'library', deep: 'playtime',
  ach_days: 'achievements', dates: 'habits', mornings: 'habits',
};
export const CATEGORIES = ['playtime', 'library', 'genres', 'series', 'achievements', 'career', 'habits'];
// kinds counted per year, platform, game, genre or series
/** How far along, to a tenth, and never the target itself before it is reached (29.99 years of 30 are 29.9). */
const soFar = (current, target) => { const v = Math.round(current * 10) / 10; return v >= target ? Math.floor(current * 10) / 10 : v; };
const PER_SUBJECT = new Set(['year_hours', 'platform_hours', 'game_hours', 'genre_hours', 'genre_games', 'series_hours', 'series_games', 'series_years', 'year_games', 'year_completions', 'year_beaten', 'game_years']);

const PLATFORM = { __proto__: null, steam: 'Steam', xbox: 'Xbox', psn: 'PlayStation', retroachievements: 'RetroAchievements', romm: 'RomM', gamevault: 'GameVault', lichess: 'Lichess', guildwars2: 'Guild Wars 2', questarr: 'Questarr', chesscom: 'Chess.com', activitywatch: 'ActivityWatch', pcgames: 'PC games', gamescrobbler: 'GameScrobbler', tetrio: 'TETR.IO', drop: 'Drop', gaseous: 'Gaseous', onlinego: 'Online-Go', homeassistant: 'Home Assistant', rescuetime: 'RescueTime', zaparoo: 'Zaparoo', muos: 'muOS', lishogi: 'Lishogi', tachi: 'Tachi', itch: 'itch.io', nintendo: 'Nintendo Switch', switch: 'Nintendo Switch', epic: 'Epic', gog: 'GOG' };
const platformName = (p) => PLATFORM[p] || PLAYED_ON[p] || (p ? p.replace(/^\w/, (c) => c.toUpperCase()) : p);
const n = grouped;
const ordinal = (x) => { const t = x % 100; return `${n(x)}${t >= 11 && t <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][x % 10] || 'th'}`; };
/** "the 90s", "the 2000s", "the 2010s" */
const decadeName = (y) => { const d = Math.floor(y / 10) * 10; return d >= 2000 ? `the ${d}s` : `the ${String(d).slice(2)}s`; };
/** The highest mark of `kind` above `from` that `value` reaches (one event, one milestone: a 30-year-old game is not also 10, 20 and 25 years old that day). */
/** The highest mark of `kind` above `from` that `value` reaches (asked once a row: no list is made). */
const topMark = (kind, from, value) => {
  const ms = MARKS[kind];
  for (let i = ms.length - 1; i >= 0; i--) if (ms[i] > from && value >= ms[i]) return ms[i];
  return null;
};
const NONE = Object.freeze([]);
const nextMark = (marks, value) => marks.find((m) => m > value) ?? null;

/** How each kind is said, for a mark `v` and its subject. */
// a series named "The Legend of Zelda" is not "the The Legend of Zelda series", and one named for
// its owner ("Tom Clancy's", "Sid Meier's") reads as theirs: "5 Tom Clancy's games"
const theSeries = (s) => (/^the\s/i.test(s) ? `${s} series` : `the ${s} series`);
const OWNED_NAME = /['’]s$/i;
export const TEXT = {
  hours: (v) => `${n(v)} hours of play`,
  year_hours: (v, s) => `${n(v)} hours in ${s}`,
  platform_hours: (v, s) => `${n(v)} hours on ${s}`,
  game_hours: (v, s) => `${n(v)} hours in ${s}`,
  games: (v, s) => (v === 1 ? `Your first game${s ? `: ${s}` : ''}` : s ? `Your ${ordinal(v)} game: ${s}` : `${n(v)} games played`),
  platforms: (v, s) => (s ? `Your ${ordinal(v)} platform: ${s}` : `${n(v)} platforms`),
  release_decades: (v, s) => `Games from ${n(v)} decades${s ? `: ${s}` : ''}`,
  retro: (v, s) => `A ${n(v)}-year-old game${s ? `: ${s}` : ''}`,
  day_one: (v, s) => (v === 1 ? `Your first launch-day game${s ? `: ${s}` : ''}` : `${n(v)} games on launch day`),
  genres: (v, s) => (s ? `Your ${ordinal(v)} genre: ${s}` : `${n(v)} genres`),
  genre_hours: (v, s) => `${n(v)} hours of ${s}`,
  genre_games: (v, s) => `${n(v)} ${s} games`,
  series: (v, s) => (s ? `Your ${ordinal(v)} series: ${s}` : `${n(v)} series`),
  series_hours: (v, s) => (OWNED_NAME.test(s) ? `${n(v)} hours of ${s} games` : `${n(v)} hours in ${theSeries(s)}`),
  series_games: (v, s) => (OWNED_NAME.test(s) ? `${n(v)} ${s} games` : `${n(v)} games of ${theSeries(s)}`),
  series_years: (v, s) => `${n(v)} years of ${s}`,
  achievements: (v, s) => (v === 1 ? `Your first achievement${s ? `: ${s}` : ''}` : `${n(v)} achievements`),
  ach_games: (v) => `Achievements in ${n(v)} games`,
  ach_day: (v) => `${n(v)} achievements in one day`,
  rare: (v) => (v === 1 ? 'Your first rare achievement' : `${n(v)} rare achievements`),
  ultra_rare: (v) => (v === 1 ? 'Your first ultra-rare achievement' : `${n(v)} ultra-rare achievements`),
  gamerscore: (v) => `${n(v)} Gamerscore`,
  completions: (v, s) => (v === 1 ? `Your first completed game${s ? `: ${s}` : ''}` : `${n(v)} games completed`),
  platinums: (v, s) => (v === 1 ? `Your first platinum${s ? `: ${s}` : ''}` : `${n(v)} platinum trophies`),
  career_years: (v) => (v === 1 ? 'A year of gaming' : `${n(v)} years of gaming`),
  decades: (v, s) => `Playing in ${n(v)} decades${s ? `: ${s}` : ''}`,
  days: (v) => `${n(v)} days with tracked play`,
  streak: (v) => `${n(v)} days in a row`,
  sessions: (v) => `${n(v)} sessions`,
  long_session: (v) => `${v === 8 ? 'An' : 'A'} ${n(v)}-hour session`,
  night: (v) => (v === 1 ? 'Still playing at 3 am' : `${n(v)} nights still playing at 3 am`),
  beaten: (v, s) => (v === 1 ? `Your first game beaten${s ? `: ${s}` : ''}` : `${n(v)} games beaten`),
  year_games: (v, s) => `${n(v)} different games in ${s}`,
  year_completions: (v, s) => `${n(v)} games completed in ${s}`,
  ach_streak: (v) => `${n(v)} days in a row with an achievement`,
  game_years: (v, s) => `Played in ${n(v)} different years${s ? `: ${s}` : ''}`,
  comeback: (v, s) => `Back after ${n(v)} years${s ? `: ${s}` : ''}`,
  weeks: (v) => `${n(v)} weeks in a row`,
  big_day: (v) => `${n(v)} hours in one day`,
  day_games: (v) => `${n(v)} different games in one day`,
  full_years: (v, s) => (v === 1 ? `Play in every month of ${s || 'a year'}` : `${n(v)} years with play in every month`),
  week_hours: (v) => `${n(v)} hours in one week`,
  month_hours: (v, s) => `${n(v)} hours in ${s || 'one month'}`,
  month_games: (v, s) => `${n(v)} different games in ${s || 'one month'}`,
  year_beaten: (v, s) => `${n(v)} games beaten in ${s}`,
  month_beaten: (v, s) => `${n(v)} games beaten in ${s || 'one month'}`,
  regulars: (v) => `${n(v)} games played on 10 days or more`,
  deep: (v, s) => (v === 1 ? `50 hours in one game${s ? `: ${s}` : ''}` : `${n(v)} games with 50 hours each`),
  ach_days: (v) => `${n(v)} days with an achievement`,
  dates: (v) => (v === 366 ? 'Play on every date of the calendar' : `Play on ${n(v)} dates of the calendar`),
  mornings: (v) => (v === 1 ? 'Up early: playing before 8 am' : `${n(v)} mornings playing before 8 am`),
};

/** How a day of play is known: play_days.basis (0 tracked, 1 imported, 2 an estimate an unlock is in, 3 one you confirmed, 4 another estimate). */
const PRECISION = { 0: 'day', 1: 'day', 2: 'month', 3: 'month', 4: 'year' };
const BASIS = (b) => (b <= 1 ? 'tracked' : 'estimated');
const PREC_RANK = { day: 0, month: 1, year: 2 };
const later = (a, b) => (a == null ? b : b == null ? a : a > b ? a : b);

const MILESTONES = 'milestones2:';
/** Are the milestones worked out already (isKept)? */
export const milestonesKept = (db, { now = Date.now() } = {}) => isKept(db, MILESTONES + dayKey(now));

/**
 * { day, first_day, total, notable_total, counts: { kind: n }, categories: { category: n }, years: [{ year, n }],
 *   reached: [{ id, kind, category, text, value, tier, grade (bronze|silver|gold|platinum), notable, day (YYYY-MM-DD) | null, precision: day|month|year|null,
 *     basis: tracked|estimated|unlock|platform|marked (a date you gave)|undated, subject?, game_id?, title?, detail? }] newest first, undated last,
 *   coming: [{ id, kind, category, text, target, current, percent, subject?, game_id?, title?, eta? (YYYY-MM-DD: around when, at the last 30 days' pace) }] nearest first }
 * `reached` holds the notable ones unless `all`, which also adds `ladders` ({ kind: [[mark, metal]] }); `category` keeps one category; `limit` cuts the list.
 */
export function milestones(db, { now = Date.now(), limit = 60, all = false, category = null, named = false } = {}) {
  const today = dayKey(now);
  // worked out once (until the next write or day): the highlights, a category and a limit are views of it
  // (your marks on games have a part in it only through these: marking one game seldom changes either)
  const m = keptLibraryMemo(db, `${MILESTONES}${today}`, () => {
    const series = seriesOf(db, now); const marked = markedOnly(db); const finished = finishedGames(db);
    const which = createHash('sha256').update(JSON.stringify([[...series.names], [...series.notAGame], marked, finished.map((f) => [f.id, f.on])])).digest('hex');
    return unmarkedMemo(db, `career:${today}:${which}`, () => career(db, now, today, series, new Set(marked), finished));
  });
  const unnamed = unnamedGames(db, named); // (named: none that says a hidden game's name)
  const quiet = unnamedSeries(db, unnamed, { now }); // (nor of a series all of whose games are hidden)
  const inCat = (x) => (!category || x.category === category) && !unnamed.has(x.game_id) && !(x.category === 'series' && quiet.has(x.subject));
  const shown = (all ? m.reached : m.reached.filter((r) => r.notable)).filter(inCat);
  const { reached, coming, ...rest } = m;
  return { ...rest, reached: shown.slice(0, limit), coming: coming.filter(inCat), ...(all ? { ladders: LADDERS } : {}) };
}

/** Games no counted copy knows any play of, that you marked beaten, completed, playing or dropped: they were played all the same. */
function markedOnly(db) {
  return db.prepare(`SELECT id FROM games WHERE (status IN ('beaten', 'completed', 'playing', 'dropped') OR started_on IS NOT NULL OR beaten_on IS NOT NULL OR completed_on IS NOT NULL OR dropped_on IS NOT NULL)
    AND id NOT IN (SELECT game_id FROM entries WHERE excluded = 0 AND (playtime_min > 0 OR last_played_at IS NOT NULL)) ORDER BY id`).all().map((g) => g.id);
}

/**
 * A game's series is the one Legends and the Series page place it in (the curated ones first: "Mario"
 * is Super Mario, Mario Kart and Mario Party apart; a single game is no series), so that
 * "250 hours in The Legend of Zelda series" counts the hours its legend shows:
 * { names: Map game id -> [series], notAGame: Set of "id|series" }
 */
function seriesOf(db, now) {
  const names = new Map();
  const notAGame = new Set(); // a second edition of an entry, an add-on: its hours are the series', it is no game more
  for (const r of franchiseIndex(db, { now }).values()) {
    for (const it of r.items) {
      const extra = [...(it.others || []), ...(it.addons || [])].map((x) => x.id);
      // (a game in two series - Marvel and The Avengers - counts in both, as on their pages)
      for (const id of [it.game?.id, ...extra]) {
        if (id == null) continue;
        if (!names.has(id)) names.set(id, []);
        if (!names.get(id).includes(r.name)) names.get(id).push(r.name);
        if (id !== it.game?.id) notAGame.add(`${id}|${r.name}`);
      }
    }
  }
  return { names, notAGame };
}

/** Marks of `kind` passed when a running total goes from `before` to `after`. */
// (estimated history comes in fractions of minutes: 6,000 of them can add up to 99.999... hours)
// (asked several times a row, and almost always crossing nothing: the marks rise, so the first one
// `after` falls short of ends the look, and no list is made for none)
const crossed = (kind, before, after) => {
  const ms = MARKS[kind];
  let out = NONE;
  for (let i = 0; i < ms.length; i++) {
    const m = ms[i] - 1e-6;
    if (after < m) break;
    if (before < m) { if (out === NONE) out = []; out.push(ms[i]); }
  }
  return out;
};

/** Each game's first unlock at a known time: Map game id -> when. */
const firstUnlocks = (db) => unlockMemo(db, 'unlock-firsts', () => {
  const unlocks = unlockList(db); const out = new Map();
  for (let i = 0; i < unlocks.length; i++) if (!out.has(unlocks.game[i])) out.set(unlocks.game[i], unlocks.t[i]);
  return out;
});

/**
 * What the unlocks up to `now` add up to, one by one in the order they came: { unlocked, rare, ultra, score,
 * games: Set of game ids, marks: [{ kind, value, day, id, game_id, rarity, first? }] (each mark reached, by
 * which one), ahead: those dated after now }. Gone through once a change of the unlocks, not once a day
 * of play (and again when one dated ahead has come).
 */
function countUnlocks(db, now) {
  const list = unlockList(db);
  let end = list.length;
  while (end > 0 && list.t[end - 1] > now) end--;
  return unlockMemo(db, `unlock-marks:${end}`, () => {
    const marks = []; const games = new Set();
    let unlocked = 0; let rare = 0; let ultra = 0; let score = 0; let perDay = 0; let day = null; let bestDay = 0;
    let run = 0; let bestRun = 0; let unlockDays = 0;
    let block = -1; let next = MARKS.gamerscore[0] - 1e-6;
    for (let k = 0; k < end; k++) {
      const t = list.t[k];
      if (!realTime(t)) continue;
      const reach = (kind, value, extra) => marks.push({ kind, value, day, id: list.id[k], game_id: list.game[k], rarity: list.rarity[k], ...extra });
      // (by quarter hour, as every zone's midnight falls on one)
      const b = Math.floor(t / 900_000);
      if (b !== block) { block = b; const d = dayKey(t); if (d !== day) {
        if (MARKS.ach_days.includes(++unlockDays)) reach('ach_days', unlockDays);
        run = day && Math.round((parseDay(d) - parseDay(day)) / DAY) === 1 ? run + 1 : 1; day = d; perDay = 0;
        if (run > bestRun) { bestRun = run; if (MARKS.ach_streak.includes(run)) reach('ach_streak', run); }
      } }
      unlocked++;
      if (MARKS.achievements.includes(unlocked)) reach('achievements', unlocked);
      if (!games.has(list.game[k])) { games.add(list.game[k]); if (MARKS.ach_games.includes(games.size)) reach('ach_games', games.size); }
      // (NaN when unknown: neither)
      if (list.rarity[k] <= RARE_PERCENT) { rare++; if (MARKS.rare.includes(rare)) reach('rare', rare, { first: rare === 1 }); }
      if (list.rarity[k] <= ULTRA_PERCENT) { ultra++; if (MARKS.ultra_rare.includes(ultra)) reach('ultra_rare', ultra, { first: ultra === 1 }); }
      const points = list.points[k];
      if (points) {
        if (score + points >= next) { for (const m of crossed('gamerscore', score, score + points)) reach('gamerscore', m); next = (nextMark(MARKS.gamerscore, score + points) ?? Infinity) - 1e-6; }
        score += points;
      }
      if (++perDay > bestDay) { const m = topMark('ach_day', bestDay, perDay); if (m && perDay === m) reach('ach_day', m); bestDay = perDay; }
    }
    const ahead = [];
    for (let k = end; k < list.length; k++) ahead.push({ game_id: list.game[k], rarity: Number.isNaN(list.rarity[k]) ? null : list.rarity[k], points: list.points[k] });
    return { unlocked, rare, ultra, score, games, days: unlockDays, marks, ahead };
  });
}

/** Of the sessions with play from 3 to 8 am: those begun before 4 (`late`), and the first begun from 5 on of each day (`early`, when it began). */
function nightAndMorning(rows) {
  const late = []; const early = []; let last = '';
  for (const { started_at, ended_at, confidence } of statementRows(rows)) {
    const h = new Date(started_at).getHours();
    if (h < 4 || h > 7) late.push({ started_at, ended_at });
    else if (h > 4 && confidence === 'exact') { const day = dayKey(started_at); if (day !== last) { last = day; early.push(started_at); } }
  }
  return { late, early };
}

function career(db, now, today, { names: series, notAGame }, marked, finished) {
  {
    // (a big library asks for the day of the same moments hundreds of thousands of times: each answer is
    // kept for this run, by quarter hour, as every zone's midnight falls on one; the zone can't change
    // inside one synchronous run)
    const dayOfT = new Map(); const tOfDay = new Map();
    const dk = (t) => { const b = Math.floor(t / 900_000); let k = dayOfT.get(b); if (k === undefined) { k = dayKey(t); dayOfT.set(b, k); } return k; };
    const pd = (k) => { let t = tOfDay.get(k); if (t === undefined) { t = parseDay(k); tOfDay.set(k, t); } return t; };
    const reached = [];
    const coming = [];
    const at = (day, precision, basis) => ({ day, precision, basis });
    const hit = (kind, value, when, subject = null, extra = {}) => {
      if (!when || when.day > today) when = when?.day > today ? at(today, 'day', when.basis) : at(null, null, 'undated');
      reached.push({
        id: `${kind}:${value}${extra.game_id && kind !== 'games' ? `:${extra.game_id}` : subject && !['games', 'platforms', 'genres', 'series', 'release_decades', 'decades', 'retro', 'day_one', 'achievements', 'completions', 'platinums'].includes(kind) ? `:${subject}` : ''}`,
        kind, category: CATEGORY[kind], text: TEXT[kind](value, subject), value, tier: MARKS[kind].indexOf(value) + 1, grade: gradeOf(kind, value),
        day: when.day, precision: when.precision, basis: when.basis, ...(subject ? { subject } : {}), ...extra,
      });
    };
    const ahead = (kind, current, subject = null, extra = {}) => {
      const target = nextMark(MARKS[kind], current);
      if (target == null) return;
      coming.push({
        id: `${kind}:${target}${extra.game_id ? `:${extra.game_id}` : subject ? `:${subject}` : ''}`, kind, category: CATEGORY[kind],
        text: TEXT[kind](target, ['games', 'platforms', 'genres', 'series', 'achievements', 'completions', 'platinums', 'release_decades', 'decades', 'retro', 'day_one'].includes(kind) ? null : subject),
        target, grade: gradeOf(kind, target), current: soFar(current, target), percent: Math.min(99, Math.floor((current / target) * 100)), ...(subject ? { subject } : {}), ...extra,
      });
    };
    const titles = new Map(db.prepare('SELECT id, title FROM games').all().map((g) => [g.id, g.title]));
    const gameRef = (id) => ({ game_id: id, title: titles.get(id) });

    // ---- every dated day of play (tracked, imported, estimated), per game and platform, oldest first
    // (kept as columns, not an object a row: on a big library that is a quarter of a million rows,
    // about 100 MB as objects, read five times over; ENGINE-10)
    const rows = dayRows(db, titles);
    const when = (i) => at(rows.days[rows.day[i]], PRECISION[rows.basis[i]] ?? 'year', BASIS(rows.basis[i]));
    // A running total of minutes and the next mark (in hours) it has not reached: adding to it answers
    // the marks just passed, which is almost always none.
    // (estimated history comes in fractions of minutes: 6,000 of them can add up to 99.999... hours)
    const meter = (kind) => ({ m: 0, i: 0, next: MARKS[kind][0] - 1e-6, marks: MARKS[kind] });
    const pass = (t, minutes) => {
      t.m += minutes;
      if (t.m / 60 < t.next) return NONE;
      const out = [];
      while (t.m / 60 >= t.next) { out.push(t.marks[t.i++]); t.next = t.i < t.marks.length ? t.marks[t.i] - 1e-6 : Infinity; }
      return out;
    };
    // what each game, platform and the whole library hold in all (undated history included)
    const life = db.prepare("SELECT game_id, platform, SUM(playtime_min) m FROM entries WHERE excluded = 0 GROUP BY game_id, platform").all();
    const lifeGame = new Map(); const lifePlat = new Map(); let lifeAll = 0;
    for (const l of life) { if (!titles.has(l.game_id)) continue; lifeGame.set(l.game_id, (lifeGame.get(l.game_id) || 0) + l.m); lifePlat.set(l.platform, (lifePlat.get(l.platform) || 0) + l.m); lifeAll += l.m; }

    // ---- the first known play of every game: its first dated day, first unlock or the platform's first played date
    const first = new Map(); // game id -> { t, day, precision, basis }
    const firstAt = (id, t, w) => { const cur = first.get(id); if (!cur || t < cur.t || (t === cur.t && PREC_RANK[w.precision] < PREC_RANK[cur.precision])) first.set(id, { t, ...w }); };
    const begun = new Uint8Array(rows.games.length);
    for (let i = 0; i < rows.length; i++) if (!begun[rows.game[i]]) { begun[rows.game[i]] = 1; firstAt(rows.games[rows.game[i]], pd(rows.days[rows.day[i]]), when(i)); }
    for (const [id, t] of firstUnlocks(db)) if (titles.has(id) && realTime(t) && t <= now) firstAt(id, t, at(dayKey(t), 'day', 'unlock'));
    for (const p of db.prepare('SELECT game_id, MIN(first_played_at) t FROM entries WHERE excluded = 0 AND first_played_at IS NOT NULL GROUP BY game_id').all()) {
      if (titles.has(p.game_id) && realTime(p.t) && p.t <= now) firstAt(p.game_id, p.t, at(dayKey(p.t), 'day', 'platform'));
    }
    const played = [...first].sort((a, b) => a[1].t - b[1].t || a[0] - b[0]);
    // games played with no date for the first play (only undated history, or just a last played date): they count, without a day
    const lastOnly = new Set(db.prepare('SELECT DISTINCT game_id FROM entries WHERE excluded = 0 AND last_played_at IS NOT NULL').all().map((e) => e.game_id));
    // (a game you marked was played, whatever a platform knows of it: markedOnly)
    const undatedGames = [...lifeGame].filter(([id, m]) => (m > 0 || lastOnly.has(id) || marked.has(id)) && !first.has(id)).length;

    // ---- playtime: in all, by year, by platform, in one game; and the decades with play
    const all = meter('hours');
    // (platforms and games by their place in the rows' own lists: a big library has a quarter of a million rows)
    const byYear = new Map(); const byPlat = new Array(rows.plats.length); const byGame = new Array(rows.games.length);
    const lastPlat = new Map(); const lastGame = new Map();
    const decadesSeen = new Set();
    const own = rows.plats.map((p) => PLATFORM[p] || !['manual', 'import', 'imported', 'custom'].includes(p));
    let on = -1; let year = null; let y = ''; let dec = null; // (dec: a decade just begun)
    for (let i = 0; i < rows.length; i++) {
      const m = rows.m[i];
      if (rows.day[i] !== on) {
        on = rows.day[i]; const now4 = rows.days[on].slice(0, 4);
        if (now4 !== y) {
          y = now4; year = byYear.get(y); if (!year) byYear.set(y, year = meter('year_hours'));
          const d = Math.floor(Number(y) / 10); if (!decadesSeen.has(d)) decadesSeen.add(dec = d);
        }
      }
      for (const h of pass(all, m)) hit('hours', h, when(i));
      for (const h of pass(year, m)) hit('year_hours', h, when(i), y);
      if (own[rows.plat[i]]) {
        const t = byPlat[rows.plat[i]] ??= meter('platform_hours');
        for (const h of pass(t, m)) hit('platform_hours', h, when(i), platformName(rows.plats[rows.plat[i]]));
        t.last = on;
      }
      const g = byGame[rows.game[i]] ??= meter('game_hours');
      for (const h of pass(g, m)) { const id = rows.games[rows.game[i]]; hit('game_hours', h, when(i), titles.get(id), gameRef(id)); }
      g.last = on;
      if (dec != null) { if (MARKS.decades.includes(decadesSeen.size)) hit('decades', decadesSeen.size, when(i), decadeName(dec * 10)); dec = null; }
    }
    const total = all.m;
    // (every row counts one game; a platform has a total only where it is one of its own)
    const gameMinutes = new Map(); const platMinutes = new Map();
    byGame.forEach((g, i) => { gameMinutes.set(rows.games[i], g.m); lastGame.set(rows.games[i], rows.days[g.last]); });
    byPlat.forEach((t, i) => { platMinutes.set(rows.plats[i], t.m); lastPlat.set(rows.plats[i], rows.days[t.last]); });
    // what only undated history reaches: reached, on no known day
    for (const h of crossed('hours', total / 60, lifeAll / 60)) hit('hours', h, null);
    for (const [id, m] of lifeGame) for (const h of crossed('game_hours', (gameMinutes.get(id) || 0) / 60, m / 60)) hit('game_hours', h, null, titles.get(id), gameRef(id));
    for (const [p, m] of lifePlat) if (PLATFORM[p]) for (const h of crossed('platform_hours', (platMinutes.get(p) || 0) / 60, m / 60)) hit('platform_hours', h, null, platformName(p));
    ahead('hours', lifeAll / 60);
    // (not one that every hour left of the year would not reach: 40 hours on December 30)
    const thisYear = today.slice(0, 4); const yearHours = (byYear.get(thisYear)?.m || 0) / 60;
    const hoursLeft = Math.round((parseDay(`${Number(thisYear) + 1}-01-01`) - parseDay(today)) / DAY) * 24;
    if (nextMark(MARKS.year_hours, yearHours) - yearHours <= hoursLeft) ahead('year_hours', yearHours, thisYear);

    // ---- the library: games played, platforms, decades of releases, old games, launch days
    // a platform's first day: its first dated day of play
    const platFirst = new Map();
    // (of platforms first played on one day, the one of the game added first comes first)
    const met = rows.plats.map((p) => ['manual', 'import', 'imported', 'custom'].includes(p));
    for (let i = 0; i < rows.length; i++) {
      const p = rows.plats[rows.plat[i]]; const cur = platFirst.get(p);
      if (met[rows.plat[i]] || (cur && (cur.on !== rows.day[i] || cur.basis !== rows.basis[i]))) { met[rows.plat[i]] = true; continue; }
      const id = rows.games[rows.game[i]];
      if (!cur) platFirst.set(p, { on: rows.day[i], basis: rows.basis[i], id, w: when(i) }); else if (id < cur.id) cur.id = id;
    }
    [...platFirst].sort(([, a], [, b]) => a.on - b.on || a.basis - b.basis || a.id - b.id)
      .forEach(([p, { w }], i) => { if (MARKS.platforms.includes(i + 1)) hit('platforms', i + 1, w, platformName(p)); });
    ahead('platforms', platFirst.size);
    // releases: the store's date (Steam), else IGDB's (a calendar day at midnight UTC)
    const release = new Map();
    for (const g of db.prepare('SELECT game_id, release_date FROM game_meta WHERE igdb_id IS NOT NULL AND release_date IS NOT NULL').all()) {
      if (realTime(g.release_date)) { const d = new Date(g.release_date); release.set(g.game_id, new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12).getTime()); }
    }
    for (const e of db.prepare("SELECT game_id, json_extract(hist, '$.release_at') r FROM entries WHERE json_extract(hist, '$.release_at') IS NOT NULL").all()) {
      if (realTime(e.r) && !release.has(e.game_id)) release.set(e.game_id, e.r);
    }
    const relDecades = new Set();
    let oldest = 0; let launch = 0;
    played.forEach(([id, f], i) => {
      const title = titles.get(id);
      if (MARKS.games.includes(i + 1)) hit('games', i + 1, f, title, gameRef(id));
      const rel = release.get(id);
      if (rel == null) return;
      const ry = new Date(rel).getFullYear();
      const dec = Math.floor(ry / 10);
      if (!relDecades.has(dec)) { relDecades.add(dec); if (MARKS.release_decades.includes(relDecades.size)) hit('release_decades', relDecades.size, f, `${decadeName(ry)} with ${title}`, gameRef(id)); }
      // how old it was when you first played it (a first play known to the year says little about months)
      const age = (f.t - rel) / YEAR;
      const old = topMark('retro', oldest, age);
      if (old) { hit('retro', old, f, title, gameRef(id)); oldest = old; }
      // on its launch day: known to the day, and within a day of the release either side (a launch at
      // midnight in New Zealand is the evening before in the Americas)
      if (f.precision === 'day' && Math.abs(f.t - rel) <= 1.5 * DAY) { launch++; if (MARKS.day_one.includes(launch)) hit('day_one', launch, f, launch === 1 ? title : null, launch === 1 ? gameRef(id) : {}); }
    });
    ahead('games', played.length + undatedGames);
    if (relDecades.size) ahead('release_decades', relDecades.size);
    if (launch) ahead('day_one', launch);

    // ---- genres and series: games as they are first played, hours as they are played
    const genres = new Map();
    for (const t of db.prepare("SELECT game_id, name FROM game_tags WHERE kind = 'genre' ORDER BY game_id, name").all()) { if (!genres.has(t.game_id)) genres.set(t.game_id, []); genres.get(t.game_id).push(t.name); }
    const groups = { genre: new Map(), series: new Map() }; // name -> { games, minutes, last, first }
    const of = { genre: genres, series };
    for (const [id, f] of played) {
      for (const k of ['genre', 'series']) {
        for (const name of of[k].get(id) || NONE) {
          let s = groups[k].get(name);
          if (!s) {
            groups[k].set(name, s = { games: 0, copies: 0, minutes: 0, last: f.day, first: f });
            const count = groups[k].size;
            const kind = k === 'genre' ? 'genres' : 'series';
            if (MARKS[kind].includes(count)) hit(kind, count, f, name);
          }
          s.copies++;
          if (k === 'series' && notAGame.has(`${id}|${name}`)) continue;
          s.games++;
          if (MARKS[`${k}_games`].includes(s.games)) hit(`${k}_games`, s.games, f, name);
        }
      }
    }
    // (each game's groups looked up once, not once a day of play)
    const groupsOf = rows.games.map((id) => ['genre', 'series'].flatMap((k) => (of[k].get(id) || NONE).map((name) => ({ k, name, s: groups[k].get(name) }))).filter((x) => x.s));
    for (const k of ['genre', 'series']) for (const s of groups[k].values()) s.t = meter(`${k}_hours`);
    for (const s of groups.series.values()) s.longer = s.first.t + MARKS.series_years[0] * YEAR; // when it has lasted to its next mark
    on = -1; let day = ''; let noon = 0;
    for (let i = 0; i < rows.length; i++) {
      const mine = groupsOf[rows.game[i]];
      if (!mine.length) continue;
      if (rows.day[i] !== on) { on = rows.day[i]; day = rows.days[on]; noon = pd(day); }
      for (const { k, name, s } of mine) {
        for (const h of pass(s.t, rows.m[i])) hit(`${k}_hours`, h, when(i), name);
        s.on = on;
        if (k !== 'series' || noon < s.longer) continue;
        // years of a series: from its first play to this one
        const m = topMark('series_years', s.years || 0, (noon - s.first.t) / YEAR);
        if (m) { hit('series_years', m, when(i), name); s.years = m; }
        s.longer = s.first.t + (nextMark(MARKS.series_years, (noon - s.first.t) / YEAR) ?? Infinity) * YEAR;
      }
    }
    for (const k of ['genre', 'series']) for (const s of groups[k].values()) if (s.on !== undefined) { s.minutes = s.t.m; s.last = later(s.last, rows.days[s.on]); }
    ahead('genres', groups.genre.size);
    ahead('series', groups.series.size);

    // ---- the career: its years since the first known play
    const start = played[0]?.[1] || null;
    if (start) {
      let done = 0; // (counted by the calendar: 30 years to the day are 29.998 years of 365.25 days)
      for (const m of MARKS.career_years) {
        const d = new Date(start.t); d.setFullYear(d.getFullYear() + m);
        if (d.getTime() > now) { ahead('career_years', Math.max(done, (now - start.t) / YEAR)); break; }
        hit('career_years', m, at(dayKey(d.getTime()), start.precision, start.basis));
        done = m;
      }
    }

    // ---- achievements, in the order they were unlocked
    const { unlocked, rare, ultra, score, games: achGames, days: unlockDays, marks: unlockMarks, ahead: unlocksToCome } = countUnlocks(db, now);
    const nameOf = (id) => db.prepare('SELECT name FROM achievements WHERE id = ?').get(id).name; // (three of them are named)
    for (const u of unlockMarks) {
      const w = at(u.day, 'day', 'unlock');
      if (u.kind === 'achievements' && u.value === 1) hit(u.kind, 1, w, `${nameOf(u.id) || 'an achievement'} in ${titles.get(u.game_id)}`, gameRef(u.game_id));
      else if (u.first) hit(u.kind, u.value, w, null, { detail: `${nameOf(u.id)} in ${titles.get(u.game_id)} (${u.rarity}%)`, ...gameRef(u.game_id) });
      else hit(u.kind, u.value, w);
    }
    // unlocks with no time (an Xbox 360 played offline, a Steam game from before unlock times): they
    // count toward what is ahead, as the platform's own totals count them, and mark no day
    // (added up by game: { game_id, n, rare, ultra, points })
    const undated = unlockMemo(db, 'unlocks-undated', () => db.prepare(`SELECT e.game_id, COUNT(*) n, SUM(COALESCE(a.rarity <= ${RARE_PERCENT}, 0)) rare, SUM(COALESCE(a.rarity <= ${ULTRA_PERCENT}, 0)) ultra, COALESCE(SUM(a.points), 0) points
      FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE a.unlocked = 1 AND e.excluded = 0 AND (a.unlocked_at IS NULL OR a.unlocked_at < ?) GROUP BY e.game_id`).all(Date.UTC(1971, 0, 1)));
    const und = [...undated, ...unlocksToCome.map((u) => ({ game_id: u.game_id, n: 1, rare: u.rarity != null && u.rarity <= RARE_PERCENT ? 1 : 0, ultra: u.rarity != null && u.rarity <= ULTRA_PERCENT ? 1 : 0, points: u.points }))].filter((u) => titles.has(u.game_id));
    const undGames = new Set(und.map((u) => u.game_id).filter((g) => !achGames.has(g)));
    const undOf = (k) => und.reduce((a, u) => a + u[k], 0);
    ahead('achievements', unlocked + undOf('n'));
    if (unlocked + undOf('n')) ahead('ach_games', achGames.size + undGames.size);
    if (rare) ahead('rare', rare + undOf('rare'));
    if (unlockDays) ahead('ach_days', unlockDays);
    if (ultra) ahead('ultra_rare', ultra + undOf('ultra'));
    if (score) ahead('gamerscore', score + undOf('points'));
    // completions (every achievement, or the platinum) and platinums, once per game, by their day
    const sets = achievementLists(db).filter((a) => !a.excluded);
    const firstOf = (pick) => {
      const m = new Map();
      for (const s of sets) { const t = pick(s); if (t != null && realTime(t) && titles.has(s.game_id) && (!m.has(s.game_id) || t < m.get(s.game_id))) m.set(s.game_id, t); }
      return [...m].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    };
    // (a set unlocked at times the platform does not know has no day: it is not counted)
    const done = firstOf((s) => { const whole = s.total > 0 && s.unlocked === s.total && !s.undated ? s.last : null; return whole != null && s.platinum_at != null ? Math.min(whole, s.platinum_at) : whole ?? s.platinum_at; });
    const named = (i, id) => (i === 0 ? [titles.get(id), gameRef(id)] : [null, {}]);
    done.forEach(([id, t], i) => { if (MARKS.completions.includes(i + 1)) hit('completions', i + 1, at(dayKey(t), 'day', 'unlock'), ...named(i, id)); });
    if (sets.length) ahead('completions', done.length);
    const plats = firstOf((s) => s.platinum_at);
    plats.forEach(([id, t], i) => { if (MARKS.platinums.includes(i + 1)) hit('platinums', i + 1, at(dayKey(t), 'day', 'unlock'), ...named(i, id)); });
    if (plats.length) ahead('platinums', plats.length);

    // ---- habits: real days and sessions only
    // (a day you are known to have played on: see streakDays)
    const tracked = [...streakDays(db)].filter(([, m]) => m >= 1).map(([day]) => ({ day })).sort((a, b) => (a.day < b.day ? -1 : 1));
    let run = 0; let best = 0; let prev = null;
    tracked.forEach(({ day }, i) => {
      const w = at(day, 'day', 'tracked');
      if (MARKS.days.includes(i + 1)) hit('days', i + 1, w);
      run = prev != null && Math.round((pd(day) - pd(prev)) / DAY) === 1 ? run + 1 : 1;
      if (run > best) { best = run; if (MARKS.streak.includes(run)) hit('streak', run, w); }
      prev = day;
    });
    const live = prev && Math.round((parseDay(today) - parseDay(prev)) / DAY) <= 1 ? run : 0;
    const streakTarget = nextMark(MARKS.streak, best);
    const streakAhead = live >= 3 && streakTarget && live / streakTarget >= 0.25;
    if (streakAhead) coming.push({ id: `streak:${streakTarget}`, kind: 'streak', category: 'habits', text: TEXT.streak(streakTarget), target: streakTarget, grade: gradeOf('streak', streakTarget), current: live, percent: Math.min(99, Math.floor((live / streakTarget) * 100)) });
    // every day with play is in the streak (tracking began on its first day): "50 days in a row" says
    // all "50 days with play" would, on the same day, so the one coming up is not listed twice
    if (!(streakAhead && live === tracked.length && streakTarget === nextMark(MARKS.days, tracked.length))) ahead('days', tracked.length);
    // (only the sessions a mark can fall on are read: a big library has hundreds of thousands)
    const counted = `FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.kind = 'play' AND s.minutes > 0 AND e.excluded = 0`;
    const inOrder = 'ORDER BY s.sort_time, s.id';
    const sittings = countedSittingMemo(db, 'milestone-sittings', () => {
      const parts = sittingParts(db, 'milestone-sittings', (from, to, past) => {
        const some = `${counted}${from == null ? '' : ` AND s.sort_time >= ${from}`}${to == null ? '' : ` AND s.sort_time < ${to}`}`;
        // (all of the past is read from end to end: by the index of their times, each would be looked up on its own)
        const count = db.prepare(`SELECT COUNT(*) n ${from == null ? some.replace('sessions s', 'sessions s NOT INDEXED') : some}`).get().n;
        const before = past?.count || 0;
        const due = MARKS.sessions.map((i) => i - before).filter((i) => i > 0 && i <= count);
        // (of the long ones, the first at least as long as each mark: only they can reach one)
        // (the longest of all is found at once, from the index by length: no session is looked through for a mark above it)
        const first = db.prepare(`SELECT s.minutes, s.sort_time t ${some} AND s.minutes >= ? ${inOrder} LIMIT 1`);
        const longest = db.prepare(`SELECT s.minutes m ${some.replace('sessions s', 'sessions s INDEXED BY sessions_kind_minutes')} ORDER BY s.minutes DESC LIMIT 1`).get()?.m ?? 0;
        return {
          count,
          marks: !due.length ? [] : db.prepare(`SELECT i + ${before} i, t FROM (SELECT s.sort_time t, ROW_NUMBER() OVER (${inOrder}) i ${some} ${inOrder} LIMIT ${due.at(-1)})
            WHERE i IN (${due.join(',')}) ORDER BY i`).all(),
          long: MARKS.long_session.map((h) => (longest >= h * 60 ? first.get(h * 60) : undefined)),
          ...nightAndMorning(db.prepare(`SELECT s.started_at, s.ended_at, s.confidence ${some} AND s.started_at IS NOT NULL AND s.ended_at IS NOT NULL
            AND s.id IN (SELECT session_id FROM play_hours WHERE hour BETWEEN 3 AND 7) ${inOrder}`)),
        };
      });
      return {
        count: parts.reduce((t, p) => t + p.count, 0),
        marks: parts.flatMap((p) => p.marks),
        long: MARKS.long_session.map((_, i) => parts.map((p) => p.long[i]).find(Boolean)).filter(Boolean),
        late: parts.flatMap((p) => p.late),
        early: parts.flatMap((p) => p.early),
      };
    });
    const sessionCount = sittings.count;
    for (const s of sittings.marks) hit('sessions', s.i, at(dk(s.t), 'day', 'tracked'));
    let longest = 0;
    for (const s of sittings.long) {
      const long = topMark('long_session', longest, s.minutes / 60);
      if (long) { hit('long_session', long, at(dk(s.t), 'day', 'tracked')); longest = long; }
    }
    // still going at 3 am (exact times only): of the sessions with play in the hour from 3 (4 where the
    // clocks skip that hour), the ones that began before it
    let nights = 0;
    for (const s of sittings.late) {
      const d = new Date(s.ended_at); d.setHours(3, 0, 0, 0); const three = d.getTime();
      if (s.started_at && s.started_at < three && s.ended_at > three) { nights++; if (MARKS.night.includes(nights)) hit('night', nights, at(dk(s.ended_at), 'day', 'tracked')); }
    }
    // up early: the days with a session begun from 5 to 8 (later in those hours is a night that went on)
    const mornings = new Set();
    for (const t of sittings.early) {
      const h = new Date(t).getHours();
      if (h < 5 || h > 7 || mornings.has(dk(t))) continue;
      mornings.add(dk(t));
      if (MARKS.mornings.includes(mornings.size)) hit('mornings', mornings.size, at(dk(t), 'day', 'tracked'));
    }
    if (mornings.size) ahead('mornings', mornings.size);
    ahead('sessions', sessionCount);

    // ---- how you play: finished games, busy years and days, old friends and comebacks (milestones-more.js)
    const minutesOn = streakDays(db);
    moreMilestones(db, { rows, tracked: tracked.map(({ day }) => [day, minutesOn.get(day)]), done, finished, lifeGame, today },
      { MARKS, titles, gameRef, at, when, hit, ahead, topMark });

    // ---- coming up for the games, platforms, series and genres still played: the nearest of each kind
    const active = dayKey(now - ACTIVE_DAYS * DAY);
    const nearest = (kind, items, k = 3) => items.filter((x) => x.last >= active).map((x) => ({ x, target: nextMark(MARKS[kind], x.value) }))
      .filter((y) => y.target && y.x.value / y.target >= NEAR).sort((a, b) => b.x.value / b.target - a.x.value / a.target || String(a.x.key).localeCompare(String(b.x.key))).slice(0, k);
    for (const { x } of nearest('game_hours', [...lifeGame].map(([id, m]) => ({ key: id, value: m / 60, last: lastGame.get(id) || '' })), 2)) ahead('game_hours', x.value, titles.get(x.key), gameRef(x.key));
    for (const { x } of nearest('platform_hours', [...lifePlat].filter(([p]) => PLATFORM[p]).map(([p, m]) => ({ key: p, value: m / 60, last: lastPlat.get(p) || '' })), 2)) ahead('platform_hours', x.value, platformName(x.key));
    for (const k of ['genre', 'series']) {
      for (const { x } of nearest(`${k}_hours`, [...groups[k]].filter(([, s]) => k === 'genre' || s.copies > 1).map(([name, s]) => ({ key: name, value: s.minutes / 60, last: s.last })), 2)) ahead(`${k}_hours`, x.value, x.key);
      for (const { x } of nearest(`${k}_games`, [...groups[k]].map(([name, s]) => ({ key: name, value: s.games, last: s.last })), 2)) ahead(`${k}_games`, x.value, x.key);
    }

    // ---- when the hour marks coming up fall at your pace: the last 30 days of tracked play, for the whole
    // record, this year, a game and a platform (no date when it is more than half a year off, or never
    // without play lately; this year's must fall in the year)
    const since = dayKey(parseDay(today) - 29 * DAY);
    const paceAll = { m: 0 }; const paceGame = new Map(); const pacePlat = new Map();
    let recentFrom = rows.length; // (they are in order: the last days are at the end)
    while (recentFrom > 0 && rows.days[rows.day[recentFrom - 1]] >= since) recentFrom--;
    for (let i = recentFrom; i < rows.length; i++) {
      if (rows.days[rows.day[i]] > today || rows.basis[i] !== 0) continue;
      const id = rows.games[rows.game[i]]; const m = rows.m[i];
      paceAll.m += m;
      paceGame.set(id, (paceGame.get(id) || 0) + m);
      const pn = platformName(rows.plats[rows.plat[i]]); pacePlat.set(pn, (pacePlat.get(pn) || 0) + m);
    }
    for (const c of coming) {
      const recent = c.kind === 'hours' || c.kind === 'year_hours' ? paceAll.m : c.kind === 'game_hours' ? paceGame.get(c.game_id) || 0 : c.kind === 'platform_hours' ? pacePlat.get(c.subject) || 0 : 0;
      if (!(recent >= 60)) continue;
      const days = Math.ceil(((c.target - c.current) * 60) / (recent / 30));
      if (!(days >= 1) || days > 183) continue;
      const eta = dayKey(parseDay(today) + days * DAY);
      if (c.kind === 'year_hours' && eta.slice(0, 4) !== today.slice(0, 4)) continue;
      c.eta = eta;
    }

    // ---- notable: of each kind, the highest rungs reached, and every career first
    // (of a year, a platform, a genre, a series or a game, only its highest rung: "750 hours in 2018", not 250, 500 and 750)
    const top = {}; const topOf = {};
    const keyed = (r) => PER_SUBJECT.has(r.kind) && (r.subject || r.game_id);
    const key = (r) => `${r.kind}|${r.game_id || r.subject}`;
    for (const r of reached) {
      top[r.kind] = Math.max(top[r.kind] || 0, r.tier);
      if (keyed(r)) topOf[key(r)] = Math.max(topOf[key(r)] || 0, r.tier);
    }
    // (hours in a series you know by one game are that game's hours: said once, by the game)
    const oneGame = (r) => r.kind === 'series_hours' && !(groups.series.get(r.subject)?.copies > 1);
    for (const r of reached) {
      r.notable = (!oneGame(r) && r.tier > top[r.kind] - NOTABLE_RUNGS && (!keyed(r) || r.tier === topOf[key(r)]))
        || (r.value === 1 && ['games', 'achievements', 'completions', 'platinums', 'day_one', 'ultra_rare', 'beaten'].includes(r.kind));
    }
    // newest first, undated last; of one day, the higher rungs first
    reached.sort((a, b) => (a.day === b.day ? b.tier - a.tier || a.id.localeCompare(b.id) : a.day == null ? 1 : b.day == null ? -1 : a.day < b.day ? 1 : -1));
    coming.sort((a, b) => b.percent - a.percent || a.id.localeCompare(b.id));
    const counts = {}; const categories = {}; const years = new Map();
    for (const r of reached) {
      counts[r.kind] = (counts[r.kind] || 0) + 1;
      categories[r.category] = (categories[r.category] || 0) + 1;
      const y = r.day ? r.day.slice(0, 4) : null;
      if (y) years.set(y, (years.get(y) || 0) + 1);
    }
    return {
      day: today, first_day: start?.day || null, first_precision: start?.precision || null,
      total: reached.length, notable_total: reached.filter((r) => r.notable).length, counts, categories,
      grades: Object.fromEntries(GRADE_NAMES.map((g) => [g, reached.filter((r) => r.grade === g).length])),
      years: [...years].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([year, c]) => ({ year: Number(year), n: c })),
      reached, coming,
    };
  }
}
