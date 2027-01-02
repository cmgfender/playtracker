import { catalogConflicts } from './catalog-conflicts.js';
// "What should I play?": a few picks from the library, scored with signals that can be explained
// in plain words, each reason built from the player's own numbers.
//
// Every candidate gets eight signals, each 0..1:
//   fit       its typical session (median tracked session; else the player's; else an hour) against
//             the time the player has
//   recent    tracked play in the last 14 days ("keep going")
//   momentum  a lot of play in the last 60 days and nothing in the last 14 ("pick up where you left off")
//   finish    achievement completion and how few are left; beaten games with some left
//   dusty     real past playtime, untouched for half a year or more ("rediscover")
//   fresh     never played ("start something new"), or tried for under an hour ("give it a real try")
//   pref      favorite, else the rating
//   status    playing > backlog > paused > beaten > no status
// A mode (preset) weighs them; the score is the weighted mean. Modes with a primary signal rank
// the games that have it above the ones that do not. A small seeded jitter breaks near-ties, so a
// pick is deterministic for the same inputs and seed; "Surprise me" draws from the best matches
// with seeded weights instead.
//
// A game new to you says little by itself: hundreds of them tie. Where your own ratings can forecast
// how much you would enjoy one (services/enjoyment.js, which checks that first), the forecast orders
// games that are otherwise close. It is capped, so what you have time for and what you marked still
// decide, and it is said as a forecast, apart from the 0-100 score.
//
// Before there are enough ratings to test a forecast on, two plainer clues order the games new to you:
// how much one is like a game you rated 4 of 5 or more, made a favorite or played for 20 hours, and how IGDB's players
// rate it. Both are smaller than a forecast's lift. Once there are enough ratings they step aside,
// also when the forecast fails its check: then your ratings say such clues do not order your picks.
//
// A game is not a film: it is tried, played for weeks, dropped, finished or never finished, and the
// library already says which (status, rating, play). So what you say about a pick goes there (the
// picker's dialog sets Backlog, Dropped, Paused, Beaten for you) and only what a status cannot say is
// kept here: not now, never, not for me, and that you took a pick up, to tell later what came of it.
//
// The aggregates come from indexed SQL (entries, the per-day rollup, achievements, session-length
// frequencies) and are memoized until the next write.
import { HttpError, fmtMinutes, scanRows } from '../util.js';
import { Columns } from './columns.js';
import { memo, unmemoized, dayKey, parseDay, addDays, playedGameIds, sittingMemo, sittingParts, ownedMemo } from './stats.js';
import { achievementLists } from './ach-totals.js';
import { gameDays } from './play-months.js';
import { forecasts, MIN_RATINGS } from './enjoyment.js';
import { baseOf } from './duplicates.js';
import { passedOver } from './passed.js';
import { leanAway, tonight } from './tonight.js';
import { leanToward, ruledOut, tuned } from './gametaste.js';
import { vibeText } from './vibes.js';
import { reviewsFor } from './steamreviews.js';
import { askGames, sessionRequest, libraryFacts, playsWith, WHO } from './ask-games.js';
import { seriesSteps, afterText, isLiked, beforeSequel } from './suggest-order.js';
import { startHabits, preferStarts } from './suggest-starts.js';
import { usualNow } from './suggest-usual.js';
import { BRAND } from '../brand.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const DEFAULT_SESSION = 60; // minutes, when nothing has been tracked at all
const LONG = 240; // "a long session"

export const MODES = {
  auto: { label: 'Best match', weights: { fit: 2, recent: 1, momentum: 1.5, finish: 1.2, dusty: 0.8, fresh: 0.8, pref: 1, status: 1 } },
  quick: { label: 'Quick fix', minutes: 30, primary: ['fit'], weights: { fit: 4, recent: 1, momentum: 1, finish: 1, dusty: 0.3, fresh: 0.3, pref: 0.8, status: 0.7 } },
  keep: { label: 'Keep going', primary: ['recent', 'momentum'], weights: { fit: 1, recent: 4, momentum: 1.5, finish: 0.5, pref: 0.5, status: 1 } },
  finish: { label: 'Finish something', primary: ['finish'], weights: { fit: 1, finish: 4, recent: 0.5, momentum: 0.5, pref: 0.5, status: 0.5 } },
  new: { label: 'Start something new', primary: ['fresh'], tried: false, weights: { fit: 1, fresh: 4, pref: 1, status: 1 } },
  tried: { label: 'Give it a real try', primary: ['fresh'], tried: true, weights: { fit: 1, fresh: 4, pref: 1, status: 1 } },
  rediscover: { label: 'Rediscover', primary: ['dusty'], weights: { fit: 1, dusty: 4, pref: 1.5, finish: 0.3 } },
  surprise: { label: 'Surprise me', weights: { fit: 2, recent: 1, momentum: 1.5, finish: 1.2, dusty: 0.8, fresh: 0.8, pref: 1, status: 1 } },
};
// the modes a forecast may order, by at most this much of the 0..1 score, reached three quarters of a
// star from the usual rating. (As large as the lift a year in the library gives in "new": that says
// when a copy was added, not whether you would like it.)
const FORECAST_MODES = new Set(['auto', 'new', 'tried', 'surprise']);
const FORECAST_CAP = 0.12;
const FORECAST_FULL = 1.5; // out of 10
// a game you tried and left has to look half a star better than one you never opened to get the same lift
const TRIED_BAR = 1; // out of 10
// with few ratings: the lift for being like a game you liked, and for IGDB's score
const LIKED = 0.08;
const PLAYED_LOT = 20 * 60; // minutes: nobody plays a game that long without liking something about it
const PLAYED_SHARE = 0.75; // ... which says a little less than stars do
const LIKED_MOST = 40; // games it is compared with
const SCORE_CAP = 0.05;
// the next in a series after one you finished: more when you rated that one 4 of 5 or higher
const NEXT = 0.03;
const NEXT_LIKED = 0.06;
// the next in its series is one you wish for and comes out within half a year
const BEFORE_SEQUEL = 0.08;
// with this many stories in progress, a short one to start is worth more and a long one less
const MANY = 3;
const BUSY = 0.05;
const inProgress = (g) => !g.hidden && !g.all_excluded && !g.finished_on && !['beaten', 'completed', 'dropped', 'wishlist'].includes(g.status)
  && g.m60 >= 60 && g.ttb_main > 0 && g.minutes < g.ttb_main * 1.2; // (a game with no ending is never in the way)
// what is left of a typical main story fits the time you have: from halfway in, as early on it says little
const LAST_SITTING = 0.9;
const STATUS_WEIGHT = { playing: 1, backlog: 0.7, paused: 0.6, beaten: 0.5, unset: 0.4 };
const STATUS_TEXT = { playing: 'Marked Playing', backlog: 'In your backlog', paused: 'Marked Paused' };
// What is kept about a pick, one line a game:
//   snooze   left out for some days
//   never    left out
//   less     not for me: left out, and games new to you that are much like it move down a little
//   wanted   you took the pick up (the dialog also puts it in your backlog): GET /suggest/feedback
//            says what came of it. Changes no pick by itself.
export const FEEDBACK_ACTIONS = ['snooze', 'never', 'less', 'wanted', 'reset'];
const LEFT_OUT = { snooze: 'snoozed', never: 'never', less: 'not_for_me' };
const ALIKE = 0.1; // of the 0..1 score, for a game in the same series as one that is not for you
// Variety: among games you have barely or never played, near-ties go to a series or studio not in the list yet.
// Only where your ratings support a forecast that may order picks: without one, nothing vouches for the game that
// steps in, and on made-up players the variety cost a few more games they would not have liked.
const VARIED = new Set(['new', 'tried']);
const NEAR_TIE = 0.02; // of the 0..1 score: as far as the seeded jitter alone can move a game
const NEAR_STARS = 0.5; // out of 10: how much lower a forecast may be
const SAME_RELEASE = 2 * 365 * DAY; // two games of one name further apart than this are two games (Prey, 2006 and 2017)
// store entries that are no game to start: a demo, a beta, a test or dedicated server, a soundtrack
export const NOT_A_GAME = /\b(?:demo|beta|playtest|public test|test server|dedicated server|soundtrack|sdk|benchmark)\b/i;
// "BioShock Remastered" is BioShock again, not a game new to you
const EDITION = /\s*[-–—:(]*\s*(?:the )?(?:(?:hd )?remaster(?:ed)?|redux|hd|goty|director'?s cut|(?:definitive|game of the year|enhanced|complete|special|anniversary|legendary|deluxe|ultimate|gold) edition)\)?$/i;
export function workOf(title) {
  let t = String(title || '');
  for (let i = 0; i < 2; i++) { const cut = t.replace(EDITION, '').trim(); if (!cut || cut === t) break; t = cut; }
  return baseOf({ title: t });
}

const isEdition = (title) => EDITION.test(String(title || ''));

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const round1 = (x) => Math.round(x * 10) / 10;
const fmt = (m) => fmtMinutes(m);
const plural = (n, w) => `${n} ${n === 1 ? w : `${w}s`}`;
/** "9 days", "5 months", "2 years" (whole units, rounded down). */
export function span(days) {
  if (days < 60) return plural(Math.max(1, Math.floor(days)), 'day');
  if (days < 730) return plural(Math.floor(days / 30.44), 'month');
  return plural(Math.floor(days / 365.25), 'year');
}
/** A typical length as said aloud: to the nearest 5 minutes from half an hour up (the value keeps the minute). */
const roughly = (m) => (m >= 30 ? Math.round(m / 5) * 5 : m);
/** "today", "yesterday", "5 days ago": calendar days between two times. */
const ago = (t, now) => {
  const days = Math.round((parseDay(dayKey(now)) - parseDay(dayKey(t))) / DAY);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
};
const median = (freq) => { // [[minutes, count]] sorted by minutes
  const n = freq.reduce((a, [, c]) => a + c, 0);
  if (!n) return null;
  const at = (rank) => { let c = 0; for (const [m, k] of freq) { c += k; if (c >= rank) return m; } return null; };
  return n % 2 ? at((n + 1) / 2) : (at(n / 2) + at(n / 2 + 1)) / 2;
};

/** 32-bit hash of the seed and a number: the same pair always gives the same 0..1. */
function hash01(seed, n) {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(n | 0, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ---------------------------------------------------------------- per-game aggregates (SQL)
/**
 * Each game's usual session length, and the library's: { lengths: Map game id -> { median, n }, overall }.
 * Counted by copy, those of before the last few months once (stats.js sittingParts): a new session adds to them.
 * (The recent ones found by time: SQLite would go through every session by copy, to group them.)
 */
function sessionLengths(db) {
  const LENGTH = { entry_id: 'int', m: 'num', n: 'int' };
  const parts = sittingParts(db, 'suggest-lengths', (from, to) => new Columns(LENGTH, scanRows(db, `SELECT s.entry_id, s.minutes m, COUNT(*) n FROM sessions s ${from == null ? '' : 'INDEXED BY sessions_kind_time'} JOIN entries e ON e.id = s.entry_id
    WHERE s.kind = 'play' AND s.minutes > 0 AND e.excluded = 0
      AND ((s.started_at IS NOT NULL AND s.ended_at > s.started_at) OR s.window_start IS NULL OR s.window_end - s.window_start <= ${30 * HOUR})
      ${from == null ? '' : `AND s.sort_time >= ${from}`} ${to == null ? '' : `AND s.sort_time < ${to}`}
    GROUP BY s.entry_id, s.minutes`)));
  const gameOf = new Map(db.prepare('SELECT id, game_id FROM entries WHERE excluded = 0').all().map((e) => [e.id, e.game_id]));
  const byGame = new Map(); const all = new Map(); // -> Map minutes -> how many sessions of that length
  for (const part of parts) {
    const [entry, minutes, count] = ['entry_id', 'm', 'n'].map((k) => part.field(k));
    for (let i = 0; i < part.length; i++) {
      const id = gameOf.get(entry(i)); const m = minutes(i); const n = count(i);
      let l = byGame.get(id);
      if (!l) byGame.set(id, l = new Map());
      l.set(m, (l.get(m) || 0) + n);
      all.set(m, (all.get(m) || 0) + n);
    }
  }
  const usual = (l) => median([...l].sort((a, b) => a[0] - b[0]));
  return { lengths: new Map([...byGame].map(([id, l]) => [id, { median: usual(l), n: [...l.values()].reduce((a, c) => a + c, 0) }])), overall: usual(all) };
}

function libraryRows(db, now) {
  return memo(db, `suggest-rows:${dayKey(now)}`, () => {
    const d60 = dayKey(addDays(now, -59)); const d14 = dayKey(addDays(now, -13)); const d3 = dayKey(addDays(now, -2));
    // what your copies, their play and their unlocks add up to, a game; the games themselves are read each time
    const sums = ownedMemo(db, `suggest-sums:${dayKey(now)}`, () => {
      const days = gameDays(db); const lists = new Map();
      for (const a of achievementLists(db)) {
        if (a.excluded) continue;
        const l = lists.get(a.game_id);
        if (l) { l.total += a.total; l.unlocked += a.unlocked; } else lists.set(a.game_id, { total: a.total, unlocked: a.unlocked });
      }
      return new Map(db.prepare(`WITH e AS (
        SELECT game_id, MIN(excluded) all_excluded,
          SUM(CASE WHEN excluded = 0 THEN playtime_min ELSE 0 END) minutes,
          GROUP_CONCAT(DISTINCT CASE WHEN excluded = 0 THEN platform END) platforms,
          MAX(CASE WHEN excluded = 0 THEN MAX(COALESCE(last_played_at, 0), COALESCE(last_session_at, 0)) ELSE 0 END) lp,
          MIN(CASE WHEN hist LIKE '%"date_added"%' THEN json_extract(hist, '$.date_added') END) added,
          MIN(CASE WHEN excluded = 0 AND platform = 'steam' AND account_id IS NOT NULL AND ext_id GLOB '[0-9]*' AND ext_id NOT GLOB '*[^0-9]*' THEN ext_id END) steam_app
        FROM entries GROUP BY game_id),
      r AS (SELECT game_id, SUM(minutes) m60, SUM(CASE WHEN day >= ? THEN minutes ELSE 0 END) m14,
          SUM(CASE WHEN day >= ? THEN minutes ELSE 0 END) m3, MAX(day) last_tracked
        FROM play_days WHERE excluded = 0 AND estimated = 0 AND day >= ? GROUP BY game_id)
      SELECT e.*, COALESCE(r.m60, 0) m60, COALESCE(r.m14, 0) m14, COALESCE(r.m3, 0) m3, r.last_tracked
      FROM e LEFT JOIN r ON r.game_id = e.game_id`).all(d14, d3, d60)
      .map(({ game_id, ...sum }) => [game_id, { ...sum, last_day: days.get(game_id)?.last ?? null, ach_total: lists.get(game_id)?.total ?? null, ach_unlocked: lists.get(game_id)?.unlocked ?? null }]));
    });
    const rows = db.prepare(`SELECT g.id, g.title, g.cover_url, g.rating, g.favorite, g.hidden, g.created_at,
        -- (a finish or drop date says so for a game never given a status)
        CASE WHEN g.status <> 'unset' THEN g.status WHEN g.completed_on IS NOT NULL THEN 'completed' WHEN g.beaten_on IS NOT NULL THEN 'beaten'
          WHEN g.dropped_on IS NOT NULL THEN 'dropped' ELSE 'unset' END status,
        COALESCE(g.beaten_on, g.completed_on) finished_on, gm.ttb_main, gm.release_date released
      FROM games g LEFT JOIN game_meta gm ON gm.game_id = g.id ORDER BY g.id`).all()
      .flatMap((g) => (sums.has(g.id) ? [{ ...g, ...sums.get(g.id) }] : []));
    // typical session length: tracked sessions with real times or a sync window of a day or so
    // (a weekly sync's delta is a week of play, not a session), one row per distinct length
    const { lengths, overall } = sittingMemo(db, 'suggest-lengths', () => sessionLengths(db));
    const played = playedGameIds(db);
    const conflicts=catalogConflicts(db);
    // the game you know under each name: rated, finished or dropped, or played two hours
    const known = new Map();
    const weight = (g) => (g.rating != null ? 1e9 : 0) + g.minutes;
    let m60 = 0;
    for (const row of rows) {
      row.is_played = played.has(row.id);
      if (conflicts.has(row.id)) row.ttb_main = null;
      m60 += row.all_excluded ? 0 : row.m60;
      row.work = workOf(row.title);
      if (row.hidden || row.all_excluded || !row.work) continue;
      if (row.rating == null && !['beaten', 'completed', 'dropped'].includes(row.status) && row.minutes < 120) continue;
      if (!known.has(row.work) || weight(row) > weight(known.get(row.work))) known.set(row.work, row);
    }
    // tracked play in a usual week, over the last 60 days, or since tracking began if that is later
    // (none before two weeks of it, as the backlog's forecast: the first days say little of a usual week)
    const first = db.prepare('SELECT MIN(day) d FROM play_days WHERE excluded = 0 AND estimated = 0').get().d;
    const tracked = first ? Math.min(60, Math.round((Date.parse(`${dayKey(now)}T12:00:00`) - Date.parse(`${first}T12:00:00`)) / DAY) + 1) : 0;
    return { rows, lengths, overall, known, weekly: tracked >= 14 ? (m60 * 7) / tracked : 0 };
  });
}

function feedbackMap(db, now) {
  const out = new Map();
  for (const f of db.prepare('SELECT game_id, action, until FROM suggest_feedback').all()) {
    if (f.action === 'snooze' && !(f.until > now)) continue; // expired
    out.set(f.game_id, f);
  }
  return out;
}

/**
 * For each of these games, the one of `others` (called not for you, or liked) that it is most like: { id, share (0..1) }.
 * 1 in the same series, else the share of genres and themes the two have in common, from half of them
 * up. A single shared genre is no likeness: "Adventure" is on half of any library.
 */
function likeness(db, ids, others) {
  const out = new Map();
  if (!ids.length || !others.length) return out;
  const tags = new Map();
  for (const t of db.prepare("SELECT game_id, kind, name FROM game_tags WHERE kind IN ('genre', 'theme', 'franchise') AND game_id IN (SELECT value FROM json_each(?))").iterate(JSON.stringify([...ids, ...others]))) {
    let g = tags.get(t.game_id);
    if (!g) tags.set(t.game_id, g = { series: new Set(), kinds: new Set() });
    (t.kind === 'franchise' ? g.series : g.kinds).add(t.name);
  }
  for (const id of ids) {
    const g = tags.get(id);
    if (!g) continue;
    let most = null;
    for (const no of others) {
      const x = tags.get(no);
      if (!x || no === id) continue;
      let share = 0;
      if ([...g.series].some((n) => x.series.has(n))) share = 1;
      else {
        const both = [...g.kinds].filter((n) => x.kinds.has(n)).length;
        if (both > 1 && both / (g.kinds.size + x.kinds.size - both) >= 0.5) share = both / (g.kinds.size + x.kinds.size - both);
      }
      if (share > (most?.share || 0)) most = { id: no, share };
    }
    if (most) out.set(id, most);
  }
  return out;
}

/** Two games that share a name ({ title, released }), not two editions of one: Prey, 2006 and 2017. */
export const twoGames = (a, b) => !isEdition(a.title) && !isEdition(b.title) && a.released != null && b.released != null && Math.abs(a.released - b.released) > SAME_RELEASE;

/**
 * Other copies and editions of the games left out by what you said about them: game id -> that action.
 * "Not for me" is about the game, so its remaster is not the next pick. One you play, rated, made a
 * favorite or took up is your own answer about that edition, and stays.
 */
function otherEditions(rows, fb) {
  const said = new Map();
  for (const g of rows) {
    const action = fb.get(g.id)?.action;
    if (!LEFT_OUT[action] || !g.work) continue;
    if (!said.has(g.work)) said.set(g.work, []);
    said.get(g.work).push({ g, action });
  }
  const out = new Map();
  if (!said.size) return out;
  for (const g of rows) {
    if (fb.has(g.id) || g.status === 'playing' || g.m14 >= 1 || g.rating != null || g.favorite) continue;
    const no = said.get(g.work)?.find((x) => !twoGames(x.g, g));
    if (no) out.set(g.id, no.action);
  }
  return out;
}

/**
 * The first `count` of the ranked games, where a near-tie goes to a series or studio the list does not have
 * yet. The first pick never changes. Another takes a game's place only when nothing is lost by it: about the
 * same score, as good a fit for the time, no lower a forecast to speak of, and nothing said against it.
 */
function varied(db, ranked, count) {
  const picks = ranked.slice(0, 1);
  const left = ranked.slice(1);
  if (count < 2 || !left.length) return picks;
  // only games close to one that could be shown can take its place
  const least = (left[count - 2] ?? left.at(-1)).score - NEAR_TIE;
  const near = [picks[0], ...left.filter((c) => c.score >= least)].map((c) => c.g.id);
  const makers = new Map();
  for (const t of db.prepare("SELECT game_id, kind, name FROM game_tags WHERE kind IN ('franchise', 'developer') AND game_id IN (SELECT value FROM json_each(?))").iterate(JSON.stringify(near))) {
    if (!makers.has(t.game_id)) makers.set(t.game_id, []);
    makers.get(t.game_id).push(`${t.kind}|${t.name}`);
  }
  const of = (c) => [...(makers.get(c.g.id) || []), ...(c.g.work ? [`work|${c.g.work}`] : [])];
  const shown = new Set(of(picks[0]));
  const again = (c) => of(c).some((k) => shown.has(k));
  const against = (c) => !!(c.x.why.alike || c.x.why.passed || c.x.why.tonight);
  const asGood = (c, first) => c.score >= first.score - NEAR_TIE && c.match === first.match && !against(c)
    && (c.x.s.fit ?? 0) >= (first.x.s.fit ?? 0) && (!c.x.edition || !!first.x.edition)
    // a game with no forecast is a less certain pick than one with
    && (!first.forecast || (!!c.forecast && c.forecast.value >= first.forecast.value - NEAR_STARS));
  while (picks.length < count && left.length) {
    // (a game with no series or studio known says nothing of variety: it takes no other's place)
    const at = again(left[0]) ? left.findIndex((c) => makers.has(c.g.id) && !again(c) && asGood(c, left[0])) : 0;
    const [c] = left.splice(Math.max(0, at), 1);
    for (const k of of(c)) shown.add(k);
    picks.push(c);
  }
  return picks;
}

// ---------------------------------------------------------------- signals
/**
 * How well a typical session of T minutes fits M: 1 from 40% of M up to M, a little less for
 * much shorter ones, 0.9 up to 15% over, then down to 0 at about 65% over. Long: 2.5h+ is best.
 */
export function timeFit(T, M, long = false) {
  if (long) return clamp01(T / 150);
  if (T <= M) return T >= 0.4 * M ? 1 : 0.6 + 0.4 * (T / (0.4 * M));
  const over = (T - M) / M;
  return over <= 0.15 ? 0.9 : clamp01(0.9 - 1.8 * (over - 0.15));
}

/** Signals and their reasons for one game. */
function signals(g, ctx) {
  const { now, M, long } = ctx;
  const lastAt = Math.max(g.lp || 0, g.last_tracked ? parseDay(g.last_tracked) : 0, g.last_day ? parseDay(g.last_day) : 0);
  const daysSince = lastAt ? Math.max(0, (now - lastAt) / DAY) : null;
  // "last played" in words: the last day with play, as Today's brief says it. A platform's own
  // last-played stamp moves on a launch or a sync without play, so it is said apart ("opened today").
  const playDay = Math.max(g.last_tracked ? parseDay(g.last_tracked) : 0, g.last_day ? parseDay(g.last_day) : 0);
  const lastText = () => {
    if (!playDay) return ago(lastAt || now, now);
    const said = ago(playDay, now);
    const opened = g.lp && dayKey(g.lp) > dayKey(playDay) ? ago(g.lp, now) : null;
    return opened && opened !== said ? `${said}, opened ${opened}` : said;
  };
  const s = {}; const why = {};
  let commitment = null;

  // typical session
  const own = ctx.lengths.get(g.id);
  let T; let source; let conf;
  if (own && own.n >= 2) { T = own.median; source = 'game'; conf = own.n >= 3 ? 1 : 0.75; } else if (ctx.overall != null) { T = ctx.overall; source = 'overall'; conf = 0.4; } else { T = DEFAULT_SESSION; source = 'default'; conf = 0.2; }
  T = Math.round(T);
  if (M != null) {
    const f = timeFit(T, M, long);
    s.fit = 0.5 + (f - 0.5) * conf;
    if (source === 'game') {
      if (long && f >= 0.6) why.fit = { text: `Sessions here run about ${fmt(roughly(T))}, good for a long session`, value: T };
      else if (!long && f >= 0.75) why.fit = { text: `Sessions here run about ${fmt(roughly(T))}, ${roughly(T) <= M ? 'fits in' : 'close to'} ${fmt(M)}`, value: T };
      else if (!long && T > 1.25 * M) why.fit = { text: `Sessions here usually run ${fmt(roughly(T))}, longer than ${fmt(M)}`, value: T, negative: true };
    } else if (f >= 0.75) {
      why.fit = { text: source === 'overall' ? `No sessions tracked here yet; yours usually run ${fmt(roughly(T))}` : 'No sessions tracked yet to compare', value: T, weak: true };
    }
  }

  // recent play / momentum
  if (g.m14 >= 1) {
    s.recent = clamp01(g.m14 / 300) * (daysSince != null && daysSince <= 3 ? 1 : 0.8);
    why.recent = { text: `${fmt(g.m14)} in the last 2 weeks, last played ${lastText()}`, value: Math.round(g.m14) };
  }
  if (g.m60 >= 60 && g.m14 < 1 && daysSince != null && daysSince >= 14) {
    s.momentum = clamp01(g.m60 / 600);
    why.momentum = { text: `${fmt(g.m60)} in the last 60 days, nothing in the last 2 weeks`, value: Math.round(g.m60) };
  }

  // achievements
  let ach = null;
  if (g.ach_total > 0) {
    const unlocked = g.ach_unlocked || 0;
    const left = g.ach_total - unlocked;
    const pct = Math.floor((unlocked * 1000) / g.ach_total) / 10;
    ach = { unlocked, total: g.ach_total, percent: pct };
    if (left > 0) {
      const p = unlocked / g.ach_total;
      let f = p * p * (0.6 + 0.4 * (1 - Math.min(left, 40) / 40));
      if (g.status === 'beaten') f = Math.min(1, Math.max(f, 0.5) + 0.2);
      s.finish = f;
      why.finish = g.status === 'beaten'
        ? { text: `Beaten, ${plural(left, 'achievement')} left (${pct}%)`, value: pct }
        : { text: `${pct}% of achievements, ${left} left`, value: pct };
    }
  }

  // no achievements to go by: how far into IGDB's typical main story (when known)
  // (not on a replay: the hours played include the first run, so they say nothing of how far this one is)
  if (s.finish == null && g.ttb_main > 0 && g.minutes >= 60 && g.minutes < g.ttb_main && !g.finished_on && !['completed', 'beaten', 'dropped'].includes(g.status)) {
    const p = g.minutes / g.ttb_main;
    const left = g.ttb_main - g.minutes;
    s.finish = p * p * 0.8;
    why.finish = { text: `About ${fmt(roughly(left))} left of a typical main story (${fmt(roughly(g.ttb_main))})`, value: Math.round(p * 100), id: 'time_to_beat' };
    if (M != null && p >= 0.5 && left <= M && daysSince != null && daysSince < 180) {
      s.finish = LAST_SITTING;
      why.finish = { text: `About ${fmt(roughly(Math.max(5, left)))} left of a typical main story: you could finish it this time`, value: Math.round(p * 100), id: 'last_sitting' };
    }
  }

  // dusty / fresh
  if (g.minutes >= 120 && daysSince != null && daysSince >= 180) {
    s.dusty = clamp01(g.minutes / 1200) * clamp01(0.5 + daysSince / 730);
    why.dusty = { text: `${fmt(g.minutes)} played, untouched for ${span(daysSince)}`, value: Math.floor(daysSince) };
  }
  // played with no time on record (an older console reports unlocks and a last played date only): not new to you
  const timeless = g.minutes === 0 && (g.is_played || lastAt > 0 || g.ach_unlocked > 0);
  if (g.minutes < 60 && !timeless && (daysSince == null || daysSince >= 60)) {
    const since = typeof g.added === 'number' && g.added > 0 ? g.added : g.created_at;
    const age = Math.max(0, (now - since) / DAY);
    s.fresh = (g.minutes === 0 ? 1 : 0.75) * (0.8 + 0.2 * clamp01(age / 365));
    const where = g.status === 'backlog' ? 'backlog' : 'library';
    // tried and left: when, which says more than how long it has been owned
    const when = daysSince == null ? null : daysSince < 365 ? `${span(daysSince)} ago` : `in ${dayKey(lastAt).slice(0, 4)}`;
    why.fresh = g.minutes > 0 && when ? { text: `Only ${fmt(g.minutes)} played, ${when}`, value: g.minutes }
      : { text: age < 1 ? `${g.minutes === 0 ? 'No play recorded' : `Only ${fmt(g.minutes)} played`}, added to your ${where} today` : `${g.minutes === 0 ? 'No play recorded' : `Only ${fmt(g.minutes)} played`}, in your ${where} for ${span(age)}`, value: g.minutes };
    // what starting it asks of you: IGDB's typical main story, in weeks of your own play
    if (g.ttb_main > 0) {
      const weeks = ctx.weekly >= 60 ? g.ttb_main / ctx.weekly : null;
      const pace = weeks == null ? '' : `, ${weeks < 0.5 ? 'a few days' : weeks < 1.5 ? 'about a week' : weeks < 8.5 ? `about ${Math.round(weeks)} weeks` : `about ${Math.round(weeks / 4.35)} months`} at your pace`;
      why.length = { text: `Around ${fmt(g.ttb_main >= 300 ? Math.round(g.ttb_main / 60) * 60 : roughly(g.ttb_main))} to finish${pace}`, value: g.ttb_main, id: 'length', first: 0.5 };
      commitment = { minutes: g.ttb_main, weeks: weeks == null ? null : round1(weeks) };
    }
  }

  // preference and status
  s.pref = g.favorite ? 1 : g.rating != null ? clamp01(g.rating / 10) : 0.3;
  if (g.favorite) why.pref = { text: 'One of your favorites', value: 1, id: 'favorite' };
  else if (g.rating >= 6) why.pref = { text: `Rated ${g.rating / 2} of 5`, value: g.rating, id: 'rating' };
  s.status = STATUS_WEIGHT[g.status] ?? 0.4;
  if (STATUS_TEXT[g.status]) why.status = { text: STATUS_TEXT[g.status], value: g.status };
  // when nothing else stands out: what is known about it
  why.played = g.minutes > 0
    ? { text: `${fmt(g.minutes)} played${daysSince != null ? `, last played ${daysSince < 7 ? ago(lastAt, now) : `${span(daysSince)} ago`}` : ''}`, value: g.minutes, weak: true, fallback: true }
    : timeless ? { text: daysSince != null ? `Last played ${daysSince < 7 ? ago(lastAt, now) : `${span(daysSince)} ago`}, no time on record` : 'Played, no time on record', value: 0, weak: true, fallback: true }
      : { text: now - g.created_at < DAY ? 'Added to your library today' : `In your library for ${span((now - g.created_at) / DAY)}`, value: 0, weak: true, fallback: true };

  return { s, why, T, source, ach, commitment, lastAt: lastAt || null };
}

const VIBE = 0.15; // of a 0..1 score: the best fit for a mood you typed over one that just makes it
const REVIEWS_FROM = 50; // Steam reviews before they are a reason
const WORSE = 15; // points the last three months must be below the rest to be a warning
const TOP_SHARE = 90; const GOOD_SHARE = 80;
/** What Steam's players say of a game new to you: a reason, a warning, or neither. r: reviews as steamreviews.js gives them. */
export function reviewWhy(r) {
  if (!(r?.total >= REVIEWS_FROM)) return null;
  const many = r.total.toLocaleString('en-US');
  if (r.recent?.total >= REVIEWS_FROM && r.percent - r.recent.percent >= WORSE) return { text: `Steam reviews have turned: ${r.recent.percent}% positive in the last 3 months, ${r.percent}% overall`, value: r.recent.percent, id: 'reviews_worse', negative: true };
  if (r.percent < GOOD_SHARE) return null;
  return { text: `${r.percent}% of ${many} Steam reviews recommend it`, value: r.percent, id: 'steam_reviews', first: r.percent >= TOP_SHARE ? 0.7 : 0.55 };
}

const ABOUT = 170; // characters
/** The first sentence of IGDB's summary, cut at a word when it runs long, or null. */
export function firstSentence(text) {
  const all = String(text || '').replace(/\s+/g, ' ').trim();
  if (!all) return null;
  // (not at an initial or "vs.", "Dr.", "No.": the sentence goes on)
  const end = /(?<!\b(?:[A-Z]|vs|Dr|Mr|Mrs|Ms|St|No|Vol|Inc|Ltd|Jr|Sr))[.!?]["”’)]?(?= ["“‘(]?[\p{Lu}\d])/u.exec(all);
  const one = end ? all.slice(0, end.index + end[0].length) : all;
  if (one.length <= ABOUT) return one;
  return `${one.slice(0, ABOUT).replace(/\s+\S*$/, '').replace(/[,;:–—-]+$/, '')}…`;
}

/** What an answer says of the forecast behind it, or null without one. */
export const forecastSummary = (ahead) => ahead && { ratings: ahead.ratings, usual: round1(ahead.usual), error: round1(ahead.check.error * 2), usual_error: round1(ahead.check.usual_error * 2), orders: ahead.ranks };

/** What a forecast says, when it is a reason to play: only clearly above the usual rating (a quarter star). */
export function forecastWhy(f, all) {
  if (f.value < all.usual + 0.5) return null;
  const stars = Math.round(f.value) / 2; // to the half star: it is no closer than that
  const [key, gain] = f.by.reduce((a, b) => (b[1] > a[1] ? b : a));
  const name = key.slice(key.indexOf('|') + 1);
  const from = gain > 0 && f.steam && key === 'score' && f.score >= 75 ? `: ${f.steam}% of its Steam reviews recommend it`
    : gain <= 0 || (key === 'score' && f.score < 75) ? `, going by the ${all.ratings} games you rated`
    : key === 'score' ? `: IGDB has it at ${Math.round(f.score)}, and you often agree`
      : `: you tend to rate ${name} games above your usual`;
  return { text: `You might give it about ${stars} of 5${from}`, value: Math.round(f.value * 10) / 10, first: 2 };
}

// ---------------------------------------------------------------- the picker
/**
 * Picks for the given time and mode.
 * opts: { minutes (number | 'long' | null), mode, platform (comma list), count, seed, exclude (game ids already shown),
 *         chase (include beaten games with achievements left), q (a few plain words: "90s RPGs"),
 *         usual (start from the time you usually have at this hour; minutes is for when that is not known), now,
 *         who (solo | couch | online: only games for that),
 *         taste (another tuning than the one kept, as retuned() gives it: nothing is written then) }
 */
export function suggest(db, opts = {}) {
  const now = opts.now ?? Date.now();
  const mode = opts.mode ?? 'auto';
  const def = MODES[mode];
  if (!def) throw new HttpError(400, `mode must be one of ${Object.keys(MODES).join(', ')}`);
  const session = sessionRequest(opts.q);
  const usual = opts.usual && !session ? usualNow(db, now) : null;
  const given = session?.minutes ?? usual?.minutes ?? opts.minutes;
  const long = given === 'long';
  let M = long ? LONG : given == null || given === '' ? null : Number(given);
  if (M != null && !(Number.isFinite(M) && M >= 5 && M <= 1440)) throw new HttpError(400, 'minutes must be 5..1440 or "long"');
  if (M == null && def.minutes) M = def.minutes;
  if (M != null) M = Math.round(M);
  const count = Math.max(1, Math.min(10, Math.round(Number(opts.count ?? 3)) || 3));
  const seed = Number.isFinite(Number(opts.seed)) && opts.seed !== '' && opts.seed != null ? Math.trunc(Number(opts.seed)) : Number(dayKey(now).replace(/-/g, ''));
  const platforms = new Set(String(opts.platform || '').split(',').map((x) => x.trim()).filter(Boolean));
  const skip = new Set((opts.exclude || []).map(Number));
  const chase = !!opts.chase;
  const who = opts.who || null;
  if (who && !Object.hasOwn(WHO, who)) throw new HttpError(400, `who must be one of ${Object.keys(WHO).join(', ')}`);

  const { rows, lengths, overall, known, weekly } = libraryRows(db, now);
  const fb = feedbackMap(db, now);
  const mood = tonight(db, now);
  const away = new Set(mood?.games.map((g) => g.id));
  const words = session?.rest ?? opts.q;
  const asked = words != null && words !== '' ? askGames(db, words, rows.filter((g) => !g.hidden && !g.all_excluded), now) : null;
  // the game played most in the last three days is left for "Keep going"
  let justPlayed = null;
  if (mode !== 'keep' && !asked) for (const g of rows) if (g.m3 >= 30 && (!justPlayed || g.m3 > justPlayed.m3)) justPlayed = g;

  const excluded = { hidden: 0, excluded: 0, wishlist: 0, completed: 0, dropped: 0, beaten: 0, not_a_game: 0, never: 0, not_for_me: 0, snoozed: 0, ruled_out: 0, platform: 0, shown: 0, just_played: 0, tonight: 0, not_asked: 0, not_who: 0 };
  const facts = who ? libraryFacts(db) : null;
  const ctx = { now, M, long, lengths, overall, weekly };
  const weights = Object.entries(def.weights).filter(([k]) => k !== 'fit' || M != null);
  const wsum = weights.reduce((a, [, w]) => a + w, 0);
  const scored = [];
  // Keep going and what you asked for in words go by the copy you spoke of alone
  const editions = mode === 'keep' || asked ? new Map() : otherEditions(rows, fb);
  // a genre or theme you never want (gametaste.js): not what you are playing, Keep going, or what you asked for in words
  const never = mode === 'keep' || asked ? null : ruledOut(db, opts.taste);
  for (const g of rows) {
    const reason = g.hidden ? 'hidden' : g.all_excluded ? 'excluded' : ['wishlist', 'completed', 'dropped'].includes(g.status) ? g.status
      : g.status === 'beaten' && !(chase && g.ach_total > (g.ach_unlocked || 0)) ? 'beaten'
        : g.m14 < 1 && NOT_A_GAME.test(g.title) ? 'not_a_game' : LEFT_OUT[fb.get(g.id)?.action ?? editions.get(g.id)] ? LEFT_OUT[fb.get(g.id)?.action ?? editions.get(g.id)]
          : never?.has(g.id) && g.status !== 'playing' ? 'ruled_out' : away.has(g.id) ? 'tonight' : asked && !asked.ids.has(g.id) ? 'not_asked' : who && !playsWith(who, { kinds: facts.tags.get(g.id)?.kinds, steam: facts.steam.get(g.id) }) ? 'not_who' : platforms.size && !String(g.platforms || '').split(',').some((p) => platforms.has(p)) ? 'platform'
            : skip.has(g.id) ? 'shown' : justPlayed?.id === g.id ? 'just_played' : null;
    if (reason) { excluded[reason]++; continue; }
    const x = signals(g, ctx);
    x.tried = x.s.fresh > 0 && g.minutes > 0;
    // "Start something new" is for games never opened, "Give it a real try" for the ones tried and left
    if (x.s.fresh > 0 && def.tried != null && def.tried !== x.tried) { delete x.s.fresh; delete x.why.fresh; delete x.why.length; x.commitment = null; }
    // another edition of a game you know is not new to you: said as that, and it goes by what you made of that one
    const first = x.s.fresh > 0 ? known.get(g.work) : null;
    if (first && first.id !== g.id) {
      x.edition = first;
      if (first.rating == null) x.s.fresh *= 0.5;
      const did = first.rating != null ? `gave ${first.title} ${first.rating / 2} of 5` : first.status === 'dropped' ? `dropped ${first.title}`
        : ['beaten', 'completed'].includes(first.status) ? `finished ${first.title}` : `played ${first.title} for ${fmt(first.minutes)}`;
      x.why.edition = { text: `You ${did}: this is another edition of it`, value: first.id, first: 2 };
    }
    let score = weights.reduce((a, [k, w]) => a + w * (x.s[k] || 0), 0) / wsum;
    const hasPrimary = !def.primary || def.primary.some((k) => (k === 'fit' ? (x.s.fit ?? 0) >= 0.75 : x.s[k] > 0));
    if (!hasPrimary) score *= 0.5;
    scored.push({ g, x, score, match: hasPrimary, rank: 0 });
  }
  // games new to you and not rated: how much you might enjoy them
  const isNew = (c) => c.x.s.fresh > 0 && c.g.rating == null;
  const fresh = FORECAST_MODES.has(mode) ? scored.filter(isNew) : [];
  const ahead = FORECAST_MODES.has(mode) ? forecasts(db, fresh.filter((c) => !c.x.edition).map((c) => c.g.id)) : null;
  const lift = (value, bar = 0) => Math.max(-1, Math.min(1, (value - ahead.usual - bar) / FORECAST_FULL)) * FORECAST_CAP;
  const alike = likeness(db, fresh.map((c) => c.g.id), [...fb].filter(([, f]) => f.action === 'less').map(([id]) => id));
  const titles = new Map(rows.map((g) => [g.id, g.title]));
  const early = fresh.length > 0 && rows.filter((g) => g.rating > 0 && g.status !== 'wishlist').length < MIN_RATINGS;
  const loved = early ? rows.filter((g) => !g.hidden && !['wishlist', 'dropped'].includes(g.status) && fb.get(g.id)?.action !== 'less' && (g.rating >= 8 || (g.rating == null && (g.favorite || g.minutes >= PLAYED_LOT))))
    .sort((a, b) => (b.rating ?? (b.favorite ? 8 : 0)) - (a.rating ?? (a.favorite ? 8 : 0)) || b.minutes - a.minutes || a.id - b.id).slice(0, LIKED_MOST) : [];
  const lovedBy = new Map(loved.map((g) => [g.id, g]));
  const near = likeness(db, fresh.filter((c) => !c.x.edition && !lovedBy.has(c.g.id)).map((c) => c.g.id), [...lovedBy.keys()]);
  const general = early ? new Map(db.prepare('SELECT game_id id, rating score, rating_count votes FROM game_meta WHERE rating > 0 AND rating_count > 0 AND game_id IN (SELECT value FROM json_each(?))')
    .all(JSON.stringify(fresh.map((c) => c.g.id))).map((m) => [m.id, m])) : new Map();
  const passed = mode === 'keep' ? new Map() : passedOver(db, now);
  const toward = mode === 'keep' ? new Map() : leanToward(db, scored.map((c) => c.g.id), opts.taste);
  const reviews = db.prepare("SELECT 1 FROM settings WHERE key = 'steam_reviews' AND value = 'false'").get() ? new Map() : reviewsFor(db, scored.filter((c) => c.x.s.fresh > 0).map((c) => c.g.id));
  const lean = leanAway(db, scored.map((c) => c.g.id), mood);
  const steps = fresh.length ? seriesSteps(db, now).of : new Map();
  const sequels = mode === 'keep' ? new Map() : beforeSequel(db, now);
  // your own word on length goes first
  const open = fresh.length && !(opts.taste ?? tuned(db)).dial.length ? rows.filter(inProgress).length : 0;
  for (const c of scored) {
    c.forecast = ahead?.of.get(c.g.id) ?? null;
    if (c.forecast) {
      if (ahead.ranks) c.score = clamp01(c.score + lift(c.forecast.value, c.x.tried ? TRIED_BAR : 0));
      const why = forecastWhy(c.forecast, ahead);
      if (why) c.x.why.forecast = why;
    } else if (ahead?.ranks && c.x.edition?.rating != null && isNew(c)) c.score = clamp01(c.score + lift(c.x.edition.rating));
    const to = near.get(c.g.id);
    if (to) {
      const l = lovedBy.get(to.id);
      const said = l.rating != null || l.favorite;
      c.score = clamp01(c.score + LIKED * to.share * (said ? 1 : PLAYED_SHARE));
      c.x.why.near = { text: `Much like ${l.title}, ${l.rating != null ? `which you rated ${l.rating / 2} of 5` : l.favorite ? 'one of your favorites' : `which you played for ${fmt(l.minutes)}`}`, value: l.id, id: 'like_liked', first: 2 };
    }
    const m = general.get(c.g.id);
    if (m) {
      // few votes say little: pulled to an ordinary 75, as the forecast reads it
      const above = ((m.score - 75) / 15) * Math.sqrt(m.votes / (m.votes + 20));
      c.score = clamp01(c.score + Math.max(-1, Math.min(1, above)) * SCORE_CAP);
      if (above >= 0.5) c.x.why.general = { text: `IGDB’s players rate it ${Math.round(m.score)} of 100`, value: Math.round(m.score), id: 'igdb_score', first: 0.6 };
    }
    const said = c.x.s.fresh > 0 && !c.forecast?.steam ? reviewWhy(reviews.get(c.g.id)) : null;
    if (said) c.x.why.reviews = said;
    const felt = asked?.felt.get(c.g.id);
    if (felt) {
      c.score = clamp01(c.score + VIBE * felt.fit);
      const text = vibeText(felt.by);
      if (text) c.x.why.vibe = { text, value: Math.round(felt.fit * 100), id: 'vibe', first: 20 }; // what you asked for comes first
    }
    const step = c.x.s.fresh > 0 && !c.x.edition ? steps.get(c.g.id) : null;
    if (step?.after) {
      c.score = clamp01(c.score + (isLiked(step.after) ? NEXT_LIKED : NEXT));
      c.x.why.next = { text: afterText(step.after), value: step.after.id, id: 'series_next', first: 2.5 };
    } else if (step?.before) c.x.why.before = { text: `${step.before.title} came before it, and you have that one too`, value: step.before.id, negative: true };
    const sequel = sequels.get(c.g.id);
    if (sequel) {
      c.score = clamp01(c.score + BEFORE_SEQUEL);
      c.x.why.sequel = { text: `${c.g.minutes >= 60 ? 'Finish' : 'Play'} it before ${sequel.title} comes out ${sequel.date}`, value: sequel.on, id: 'before_sequel', first: 12 };
    }
    if (open >= MANY && c.x.s.fresh > 0 && c.g.ttb_main > 0) {
      const size = Math.max(-1, Math.min(1, Math.log2(c.g.ttb_main / 720) / 1.5)); // 12 hours is neither short nor long
      c.score = clamp01(c.score - BUSY * size);
      const hours = `about ${fmt(c.g.ttb_main >= 300 ? Math.round(c.g.ttb_main / 60) * 60 : roughly(c.g.ttb_main))}`;
      if (size <= -0.3) { c.x.why.busy = { text: `Short, ${hours} to finish, and you have ${open} games in progress`, value: open, id: 'busy', first: 1.5 }; delete c.x.why.length; }
      else if (size >= 0.3) c.x.why.busy = { text: `Long, ${hours} to finish, and you have ${open} games in progress`, value: open, negative: true };
    }
    const like = alike.get(c.g.id);
    if (like) {
      c.score = clamp01(c.score - ALIKE * like.share);
      c.x.why.alike = { text: `Much like ${titles.get(like.id)}, which you said is not for you`, value: like.id, negative: true };
    }
    // the first pick day after day, and never taken up (services/passed.js). Not a game you're playing
    const over = c.g.status !== 'playing' && !(c.x.s.recent > 0) ? passed.get(c.g.id) : null;
    if (over) {
      c.score = clamp01(c.score - over.less);
      c.x.why.passed = { text: `Suggested first on ${over.days} days and not taken up, so it moved down for now`, value: over.days, negative: true };
    }
    const asks = toward.get(c.g.id);
    if (asks?.by) {
      c.score = clamp01(c.score + asks.by);
      const up = asks.by > 0;
      const names = (up ? asks.more : asks.less).slice(0, 2).join(' and ');
      const said = [names && `${up ? 'more' : 'less'} ${names}`, ...(up ? asks.toward : asks.off)].filter(Boolean).slice(0, 2);
      if (said.length) c.x.why.taste = { text: `You asked for ${said.join(' and ')}${up || names ? '' : ', so it moved down'}`, value: null, negative: true };
    }
    const off = lean.get(c.g.id);
    if (off) {
      c.score = clamp01(c.score - off.less);
      if (off.less >= 0.05) c.x.why.tonight = { text: `A bit like ${off.title}, which you’re not in the mood for tonight`, value: null, negative: true };
    }
    c.rank = c.score + (mode === 'surprise' ? 0 : (hash01(seed, c.g.id) - 0.5) * 0.04);
  }
  scored.sort((a, b) => b.rank - a.rank || a.g.id - b.g.id);

  let picks;
  if (mode === 'surprise') {
    // a seeded draw from the best matches, weighted by score squared
    const pool = scored.slice(0, 25).filter((c) => c.score >= scored[0].score * 0.5);
    picks = [];
    for (let i = 0; i < count && pool.length; i++) {
      const total = pool.reduce((a, c) => a + c.score ** 2, 0);
      let r = hash01(seed, 7919 * (i + 1)) * total;
      let j = 0;
      while (j < pool.length - 1 && (r -= pool[j].score ** 2) > 0) j++;
      picks.push(pool.splice(j, 1)[0]);
    }
  } else {
    // Use the same shortlist at every page size. Only a new start without a
    // specific search can use a pattern from the player's earlier first choices.
    const habits = mode === 'new' && !asked && scored.length >= 2 ? startHabits(db, rows, now) : null;
    const size = habits ? 11 : count;
    picks = VARIED.has(mode) && !asked && ahead?.ranks ? varied(db, scored, size) : scored.slice(0, size);
    if (habits) {
      preferStarts(db, picks, habits, fb);
      picks = picks.slice(0, count);
    }
  }

  // the forecast first shown for a game, kept so the stars you give later can grade it: the one test
  // it cannot have peeked at. (No answer reads it but the grade, so it leaves kept answers alone.)
  if (!opts.taste) try {
    const keep = db.prepare('INSERT OR IGNORE INTO game_forecasts(game_id, value, usual, shown_at) VALUES (?, ?, ?, ?)');
    // A guess can help on a second try, but it isn't evidence about a first start.
    // Check the other editions as well, including short trials below the usual two-hour threshold.
    for (const { g, forecast } of picks) {
      if (!forecast || !g.work || rows.some((r) => r.work === g.work && !twoGames(r, g)
          && (r.is_played || r.minutes || r.lp || r.ach_unlocked || r.rating != null))) continue;
      unmemoized(db, keep.run(g.id, forecast.value, ahead.usual, now));
    }
  } catch { /* a library opened read-only: nothing is kept */ }
  // what a game you barely know is, in a sentence
  const about = new Map(db.prepare('SELECT game_id, summary FROM game_meta WHERE summary IS NOT NULL AND game_id IN (SELECT value FROM json_each(?))')
    .all(JSON.stringify(picks.filter((c) => c.x.s.fresh > 0 || c.g.minutes < 60).map((c) => c.g.id))).map((m) => [m.game_id, firstSentence(m.summary)]));

  return {
    mode,
    mode_label: def.label,
    minutes: M,
    long,
    usual, // the time was set from this
    platform: platforms.size ? [...platforms].join(',') : null,
    who,
    chase,
    seed,
    count,
    typical_session_minutes: overall != null ? Math.round(overall) : null,
    picks: picks.map((c) => ({ ...pickOut(c, def), about: about.get(c.g.id) ?? null })),
    considered: scored.length,
    asked: session ? { session, understood: [`${session.minutes} min to play`, ...asked?.understood || []], ignored: asked?.ignored || [] }
      : asked && { understood: asked.understood, ignored: asked.ignored },
    tonight: mood,
    excluded_counts: excluded,
    taken_up: [...fb.values()].filter((f) => f.action === 'wanted').length, // picks you said you want to play (GET /suggest/feedback: what came of them)
    forecast: forecastSummary(ahead),
    note: `${BRAND.name} cannot see what is installed: picks come from every game you own on the chosen platforms.`,
  };
}

function pickOut({ g, x, score, match, forecast }, def) {
  // reasons: the mode's own signal first, then by how much each adds to the score
  const order = Object.entries(x.why).filter(([, r]) => !r.negative && !r.fallback)
    .map(([k, r]) => ({ k, r, c: r.first ?? (def.weights[k] || 0.2) * (x.s[k] || 0) * (r.weak ? 0.3 : 1) + (def.primary?.includes(k) ? 10 : 0) }))
    .sort((a, b) => b.c - a.c);
  const reasons = order.slice(0, 3).map(({ k, r }) => ({ id: r.id || k, text: r.text, value: r.value }));
  if (!reasons.length) reasons.push({ id: 'played', text: x.why.played.text, value: x.why.played.value });
  if (x.why.fit?.negative) reasons.push({ id: 'fit_long', text: x.why.fit.text, value: x.why.fit.value });
  if (x.why.before) reasons.push({ id: 'series_before', text: x.why.before.text, value: x.why.before.value });
  if (x.why.reviews?.negative) reasons.push({ id: x.why.reviews.id, text: x.why.reviews.text, value: x.why.reviews.value });
  if (x.why.busy?.negative) reasons.push({ id: 'busy_long', text: x.why.busy.text, value: x.why.busy.value });
  if (x.why.alike) reasons.push({ id: 'alike', text: x.why.alike.text, value: x.why.alike.value });
  if (x.why.passed) reasons.push({ id: 'passed', text: x.why.passed.text, value: x.why.passed.value });
  if (x.why.taste) reasons.push({ id: 'taste', text: x.why.taste.text, value: x.why.taste.value });
  if (x.why.tonight) reasons.push({ id: 'tonight', text: x.why.tonight.text, value: x.why.tonight.value });
  return {
    game_id: g.id,
    title: g.title,
    cover_url: g.cover_url ?? null,
    platforms: String(g.platforms || '').split(',').filter(Boolean),
    status: g.status,
    rating: g.rating ?? null,
    favorite: !!g.favorite,
    forecast: forecast ? round1(forecast.value) : null, // never the rating: a guess at it
    minutes: g.minutes,
    // a game new to you: IGDB's typical main story, and how many weeks of your own play that is
    commitment: x.commitment,
    score: Math.round(score * 100),
    // false: nothing in the library has what the mode looks for (e.g. no unplayed game): the closest match
    mode_match: match,
    reasons,
    typical_session_minutes: x.T,
    typical_session_source: x.source,
    last_played_at: x.lastAt,
    achievements: x.ach,
    launch_url: g.steam_app ? `steam://rungameid/${g.steam_app}` : null,
  };
}

// ---------------------------------------------------------------- the wish list
/**
 * The wish list, the games you would likely rate highest first. For a film everything is a click
 * away; a game is bought, so here the forecast is a buying aid.
 * { forecast: the same summary GET /suggest gives | null, items: [{ game_id, title, cover_url,
 *   forecast (0-10) | null, likely (clearly above your usual rating), reason | null, commitment }] }
 * Without a forecast the list is in the order the games were wished for.
 */
export function wishlistRanked(db) {
  const rows = db.prepare(`SELECT g.id, g.title, g.cover_url, g.created_at, gm.ttb_main FROM games g LEFT JOIN game_meta gm ON gm.game_id = g.id
    WHERE g.status = 'wishlist' AND g.hidden = 0 ORDER BY g.created_at DESC, g.id DESC`).all();
  const ahead = forecasts(db, rows.map((g) => g.id));
  const items = rows.map((g) => {
    const f = ahead?.of.get(g.id) ?? null;
    const why = f && forecastWhy(f, ahead);
    return {
      game_id: g.id, title: g.title, cover_url: g.cover_url ?? null,
      forecast: f ? round1(f.value) : null, likely: !!why, reason: why?.text ?? null,
      commitment: g.ttb_main > 0 ? { minutes: g.ttb_main } : null,
    };
  });
  if (ahead) items.sort((a, b) => (b.forecast ?? -1) - (a.forecast ?? -1)); // stable: ties stay newest first
  return { forecast: forecastSummary(ahead), items };
}

// ---------------------------------------------------------------- feedback
/**
 * What came of the picks you took up ("I want to play this"), from play on record since that day,
 * never an estimate:
 *   started   any play
 *   stuck     two hours of it, or a third of a typical main story when that is less, on two days or more.
 *             The one that also fits a game with no ending.
 *   finished  started, and now Beaten or Completed
 *   liked     started, and rated 4 of 5 or more
 *   bounced   started, under an hour in all, and nothing for 30 days
 */
function outcome(db, f, now) {
  const p = db.prepare('SELECT COALESCE(SUM(minutes), 0) m, COUNT(DISTINCT day) days, MAX(day) last FROM play_days WHERE game_id = ? AND excluded = 0 AND estimated = 0 AND minutes > 0 AND day >= ?')
    .get(f.game_id, dayKey(f.created_at));
  const started = p.m > 0;
  const finished = started && ['beaten', 'completed'].includes(f.status);
  return {
    minutes: p.m, days: p.days, started,
    stuck: p.days >= 2 && p.m >= Math.min(120, f.ttb_main > 0 ? f.ttb_main / 3 : 120),
    finished,
    liked: started && f.rating >= 8,
    bounced: started && !finished && p.m < 60 && now - parseDay(p.last) > 30 * DAY,
  };
}

/**
 * How close the forecasts came, on games rated by hand after their forecast was first shown:
 * { saved (forecasts kept), graded, error, usual_error (0..10, the average miss, and that of always
 * answering your usual rating of the day) | null until one is graded }.
 */
function forecastCheck(db) {
  const saved = db.prepare('SELECT COUNT(*) n FROM game_forecasts').get().n;
  const rows = db.prepare(`SELECT f.value, f.usual, g.rating FROM game_forecasts f JOIN games g ON g.id = f.game_id JOIN rating_dates r ON r.game_id = f.game_id
    WHERE g.rating IS NOT NULL AND r.rated_at > f.shown_at`).all();
  const miss = (k) => (rows.length ? Math.round((rows.reduce((a, r) => a + Math.abs(r.rating - r[k]), 0) / rows.length) * 10) / 10 : null);
  return { saved, graded: rows.length, error: miss('value'), usual_error: miss('usual') };
}

export function feedbackList(db, now = Date.now()) {
  const all = db.prepare(`SELECT f.game_id, f.action, f.until, f.created_at, g.title, g.cover_url, g.status, g.rating, gm.ttb_main
    FROM suggest_feedback f JOIN games g ON g.id = f.game_id LEFT JOIN game_meta gm ON gm.game_id = g.id ORDER BY f.created_at DESC, f.game_id`).all();
  const out = (f) => ({ game_id: f.game_id, title: f.title, cover_url: f.cover_url ?? null, action: f.action, until: f.action === 'snooze' ? f.until : null, created_at: f.created_at });
  const items = all.filter((f) => f.action === 'never' || f.action === 'less' || (f.action === 'snooze' && f.until > now)).map(out);
  const wanted = all.filter((f) => f.action === 'wanted').map((f) => ({ ...out(f), status: f.status, rating: f.rating ?? null, outcome: outcome(db, f, now) }));
  const count = (k) => wanted.filter((f) => f.outcome[k]).length;
  return {
    items,
    snoozed: items.filter((f) => f.action === 'snooze').length, never: items.filter((f) => f.action === 'never').length, not_for_me: items.filter((f) => f.action === 'less').length,
    wanted,
    forecasts: forecastCheck(db),
    outcomes: { wanted: wanted.length, started: count('started'), stuck: count('stuck'), finished: count('finished'), liked: count('liked'), bounced: count('bounced') },
  };
}

export function setFeedback(db, { game_id: gameId, action, days }, now = Date.now()) {
  const id = Number(gameId);
  if (!Number.isInteger(id) || !db.prepare('SELECT 1 FROM games WHERE id = ?').get(id)) throw new HttpError(404, 'Game not found');
  if (!FEEDBACK_ACTIONS.includes(action)) throw new HttpError(400, `action must be one of ${FEEDBACK_ACTIONS.join(', ')}`);
  // expired snoozes are dropped whenever feedback is written
  db.prepare("DELETE FROM suggest_feedback WHERE action = 'snooze' AND until <= ?").run(now);
  if (action === 'reset') {
    db.prepare('DELETE FROM suggest_feedback WHERE game_id = ?').run(id);
    return { ok: true, game_id: id, action, until: null };
  }
  let until = null;
  if (action === 'snooze') {
    const d = days == null || days === '' ? 7 : Number(days);
    if (!(Number.isFinite(d) && d > 0 && d <= 365)) throw new HttpError(400, 'days must be 1..365');
    until = now + Math.round(d * DAY);
  }
  db.prepare(`INSERT INTO suggest_feedback(game_id, action, until, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(game_id) DO UPDATE SET action = excluded.action, until = excluded.until, created_at = excluded.created_at`).run(id, action, until, now);
  return { ok: true, game_id: id, action, until };
}
