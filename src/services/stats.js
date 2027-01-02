import { SMALL, memory, makeRoom } from './small.js';
import { roundChartMinutes } from './chart-minutes.js';
import { GAME_HISTORY, ENTRY_HISTORY } from './played.js';
// Stats are computed from 'play' sessions. A session only tells us minutes played inside a
// window (the time between two syncs); when the exact time is unknown the minutes are spread
// evenly across the window so weekly/monthly syncs still yield sensible daily charts.
// The spreading happens once at write time (see rollup.js -> play_days / play_hours); every
// query here is an indexed SQL aggregate, so stats stay fast with millions of sessions.

import { finishedIn, undatedFinished } from './statusdates.js';
import { gameTotals } from './play-months.js';
import { HttpError, scanRows } from '../util.js';

const MIN = 60_000;
const DAY = 86_400_000;

export function dayKey(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A YYYY-MM-DD local day -> its local noon (safe from DST shifts when stepping by days). */
export const parseDay = (k) => new Date(`${k}T12:00:00`).getTime();

/** `t` moved by whole calendar days, same wall-clock time (a DST change makes some days 23 or 25 hours). */
export function addDays(t, n) {
  const d = new Date(t);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

export function startOfDay(t) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function nextDay(t) {
  const d = new Date(t);
  d.setDate(d.getDate() + 1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * The local days of one piece of work (a sync, an import, a rebuild), each worked out once: the same few
 * thousand days are asked for by every game of a library. `next` and `name` take the start of a day. Made
 * for that work and dropped with it, never kept: the time zone can change while the app runs.
 */
export function dayCalendar() {
  const nexts = new Map(); const names = new Map();
  return {
    next(d) { let n = nexts.get(d); if (n === undefined) nexts.set(d, n = nextDay(d)); return n; },
    name(d) { let k = names.get(d); if (k === undefined) names.set(d, k = dayKey(d)); return k; },
  };
}
const NO_CALENDAR = { next: nextDay, name: dayKey };

export function sessionInterval(s) {
  if (s.started_at && s.ended_at && s.ended_at > s.started_at) return [s.started_at, s.ended_at];
  if (s.ended_at) return [s.ended_at - s.minutes * MIN, s.ended_at];
  const end = s.window_end ?? s.created_at;
  const start = s.window_start && s.window_start < end ? s.window_start : end - s.minutes * MIN;
  return [start, end];
}

/** Split a session's minutes across local calendar days, proportionally to overlap. */
export function spreadByDay(s, from = -Infinity, to = Infinity, calendar = NO_CALENDAR) {
  const [a, b] = sessionInterval(s);
  const len = Math.max(1, b - a);
  const out = [];
  for (let d = startOfDay(a), after; d < b; d = after) {
    after = calendar.next(d);
    const lo = Math.max(a, d);
    const hi = Math.min(b, after);
    if (hi <= lo) continue;
    if (hi <= from || lo >= to) continue;
    const clippedLo = Math.max(lo, from);
    const clippedHi = Math.min(hi, to);
    out.push([calendar.name(d), (s.minutes * (clippedHi - clippedLo)) / len, d]);
  }
  if (!out.length && b > from && a < to) out.push([dayKey(b), s.minutes, startOfDay(b)]);
  return out;
}

// ---------- small result cache, invalidated by any write ----------
// Answers are kept for one data version and one local day; a new version drops the old answers at
// once, so stale ones never pile up in memory. The version is this connection's change count, less
// the writes no cached answer reads (see unmemoized), and SQLite's data_version, which moves when
// another connection or program commits to the file (an edit with the sqlite3 tool, a restored
// copy): those writes do not show in this connection's count.
const caches = new WeakMap();
function cacheOf(db) {
  let c = caches.get(db);
  if (!c) caches.set(db, c = { changes: db.prepare('SELECT total_changes() v, (SELECT data_version FROM pragma_data_version) dv'), ignored: 0, ver: null, map: new Map() });
  return c;
}
/** The data version cached answers belong to: it changes with every write they may read, and every day. */
export function dataVersion(db) {
  const c = cacheOf(db);
  const r = c.changes.get();
  return `${r.v - c.ignored}|${r.dv}|${dayKey(Date.now())}`;
}

// Under the test runner every cached answer is frozen, deep: a caller that changes one (and would
// change it for every later caller) fails at once instead of corrupting the cache quietly.
const FREEZE = typeof process !== 'undefined' && !!process.env?.NODE_TEST_CONTEXT;
function deepFreeze(v, seen = new Set()) {
  if (v === null || typeof v !== 'object' || seen.has(v) || Object.isFrozen(v)) return v;
  seen.add(v);
  if (ArrayBuffer.isView(v)) return v; // typed arrays cannot be frozen
  for (const k of Reflect.ownKeys(v)) deepFreeze(v[k], seen);
  if (v instanceof Map || v instanceof Set) for (const x of v instanceof Map ? [...v.keys(), ...v.values()] : v) deepFreeze(x, seen);
  return Object.freeze(v);
}

/**
 * `fn()`, worked out once per data version. keep: the answer is also kept between launches
 * (services/answers.js), for the slow ones a new engine would otherwise work out again on every open.
 */
export function memo(db, key, fn, { keep = false, valid } = {}) {
  const c = cacheOf(db);
  const ver = dataVersion(db);
  if (ver !== c.ver) { c.ver = ver; c.map = new Map(); }
  const cache = c.map;
  if (cache.has(key) && (!valid || valid(cache.get(key)))) return cache.get(key);
  const kept = keep && !valid ? c.answers : null;
  let state = null;
  if (kept?.ok) {
    state = kept.state();
    const v = kept.get(key, state);
    if (v !== undefined) { remember(cache, key, FREEZE ? deepFreeze(v) : v); return v; }
  }
  const v = FREEZE ? deepFreeze(fn()) : fn();
  remember(cache, key, v);
  // kept only when the library held still while it was worked out (no write of its own, none by
  // another program), so the answer belongs to that state and no other
  if (kept?.ok && state != null && dataVersion(db) === ver && kept.state() === state) kept.put(key, v, state);
  return v;
}

// A server given very little memory has no room for the answers of every page at once: there the
// library's are dropped by the next write, as any other answer.
export { SMALL };

/**
 * On a server with very little memory, lets go of the answers whose keys begin so: the large ones a
 * page worked from and no longer needs once its own answer is kept. They are worked out again when asked for.
 */
export function letGo(db, ...prefixes) {
  if (!SMALL) return;
  const { map } = cacheOf(db);
  for (const key of [...map.keys()]) if (prefixes.some((p) => String(key).startsWith(p))) map.delete(key);
}

const MB = 1048576;
// The pages worked out from all there is: each needs most of a very small server's memory for itself.
// A game page calculates its place among all games. A year report also
// visits the whole library, even though each URL names just one item.
const LARGE = /^\/api\/v1\/(games\/[0-9]+|showcase|legends|franchises|suggest|glance|homeassistant\/state|stats\/(year\/[0-9]+|milestones|findings|records|timeline|trophy-case))$/;
/**
 * On a server with too little memory for all its pages at once, before one is worked out: when what those before
 * it kept in memory would not leave it enough, all of that goes. Each of them fits, and together they do not. The
 * slow answers are also kept on disk (answers.js), so it is mostly what they were worked from that is made again.
 * That takes time, so a server that can hold them all is left as it is.
 */
export function roomFor(db, pathname) {
  if (!SMALL) return;
  const c = cacheOf(db);
  c.size ??= db.prepare('SELECT page_count * page_size n FROM pragma_page_count, pragma_page_size');
  // (measured with 300 to 5,000 games: the server itself takes 20 MB, all the pages together about half the
  // library's own size and the largest a third, each with a little more)
  const size = c.size.get().n;
  const { limit, free } = memory();
  if (limit >= 31 * MB + 0.48 * size) return;
  // Browsing after a sync keeps more answers together than isolated requests.
  // Leave headroom for the next query and its response even on ordinary pages.
  const need = (6 * MB + 0.3 * size) / (LARGE.test(pathname) ? 1 : 2);
  if (free >= need || memory(true).free >= need) return;
  c.map = new Map(); c.parts = {};
  makeRoom();
}

/**
 * memo() for what is worked out from the days of play alone (play_days, play_hours, and the sessions'
 * own times: db.js trackPlay): kept until play changes, not until anything does. Never for a query that
 * reads another table, even in a subquery.
 */
export const playMemo = (db, key, fn) => keptWhile(db, 'play', key, fn);
/** Is this answer there already? */
playMemo.has = (db, key) => !!partOf(db, 'play')?.has(key);
/**
 * The same for each copy's own days, whatever game it is of and whether it counts: hiding, merging or moving a
 * copy leaves it. Only for a query of play_days' entry_id, day, minutes and estimated.
 */
export const daysMemo = (db, key, fn) => keptWhile(db, 'days', key, fn);
daysMemo.has = (db, key) => !!partOf(db, 'days')?.has(key);
/** playMemo() for what does not tell one game from another (neither game_id nor anything by game): merging or moving a copy leaves it. */
const countedMemo = (db, key, fn) => keptWhile(db, 'counted', key, fn);
/** The same for the unlocks and the copies they are in: achievements' unlocked, unlocked_at, rarity, points and grade; entries' game_id, platform and excluded. */
export const unlockMemo = (db, key, fn) => keptWhile(db, 'unlocks', key, fn);
/** The same for sessions' own times and the copies they are of. */
export const sittingMemo = (db, key, fn) => keptWhile(db, 'sittings', key, fn);
/** sittingMemo() for what does not tell one game from another, as countedMemo. */
export const countedSittingMemo = (db, key, fn) => keptWhile(db, 'countedSittings', key, fn);
/** The same for achievements' own columns alone, whatever copy they are in. */
export const listMemo = (db, key, fn) => keptWhile(db, 'lists', key, fn);
/** listMemo() for what also reads which copies count, of what game and platform, and the games' titles and whether they are hidden. */
export const storyMemo = (db, key, fn) => keptWhile(db, 'stories', key, fn);
/** The same for sessions' own columns alone, those of no minutes too. */
export const sessionMemo = (db, key, fn) => keptWhile(db, 'sessions', key, fn);
/** The same for sessions' own columns and which copies count, on what platform: nothing of the games they are of. */
export const countedSessionMemo = (db, key, fn) => keptWhile(db, 'countedSessions', key, fn);
/** The same for games' titles and their tags. */
export const titleMemo = (db, key, fn) => keptWhile(db, 'titles', key, fn);
/** The same for games' titles and which copies there are of each: play and unlocks leave it. */
export const copyTitleMemo = (db, key, fn) => (SMALL ? memo(db, key, fn) : keptWhile(db, 'copyTitles', key, fn));
/** The same for copies, their play and their unlocks: nothing of the games they are of. */
export const ownedMemo = (db, key, fn) => (SMALL ? memo(db, key, fn) : keptWhile(db, 'owned', key, fn));
/**
 * The same for everything the library-wide answers read (db.js LIBRARY_READS): kept through a game's note,
 * a rating, a setting or a sync that finds nothing new. Only for an answer that reads no other column
 * and no other table, and names in its key whatever else it depends on (a setting, an argument).
 */
export const libraryMemo = (db, key, fn) => (SMALL ? memo(db, key, fn) : keptWhile(db, 'library', key, fn));
/**
 * The same for those that read nothing of how you marked your games (their status, the dates you started
 * and finished them): marking one leaves them, and what you played is most of what is worked out.
 */
export const unmarkedMemo = (db, key, fn) => (SMALL ? memo(db, key, fn) : keptWhile(db, 'unmarked', key, fn));
/**
 * libraryMemo() for what is worked out for one game: the same rule, and room of its own, so that looking
 * through many games does not push out what the pages of the whole library work from.
 */
export const gameMemo = (db, key, fn) => (SMALL ? memo(db, key, fn) : keptWhile(db, 'game', key, fn));
/** unmarkedMemo(), the answer also kept between launches (see memo). */
export const keptUnmarkedMemo = (db, key, fn) => keptMemo(db, key, () => unmarkedMemo(db, key, fn));
/** libraryMemo(), the answer also kept between launches (see memo). */
export const keptLibraryMemo = (db, key, fn) => keptMemo(db, key, () => libraryMemo(db, key, fn));

/**
 * What `read(where)` makes of the days before the last few months, kept while those stay as they are,
 * and what it makes of the days since: [past, recent]. `where(alias)` is the condition on a play_days row;
 * `ofSittings(column)` (a sitting's id) the one that keeps a sitting whole, in the recent part when any of it is (its days
 * are always written together, so one that changes sides changes the past too). One part holding
 * everything when there is nothing to tell them apart by, or no room to hold the past beside the whole.
 * `read`'s third argument says whether what it gives is kept, for a caller that wants only some of the days since.
 * kept: 'pastdays' for what reads only what daysMemo may, 'pastcounted' for what does not tell one game from another.
 */
export function playParts(db, key, read, kept = 'past') {
  const past = SMALL ? null : partOf(db, kept);
  if (!past) return [read(() => '1', () => '1', false)];
  const { since } = cacheOf(db).state.get();
  const late = `(SELECT session_id FROM play_days WHERE excluded IN (0, 1) AND estimated IN (0, 1) AND day >= '${since}')`;
  return [
    keptWhile(db, kept, key, () => read((p) => `${p}.day < '${since}'`, (id) => `${id} NOT IN ${late}`, true)),
    // (estimated named too, so that the index by day is searched for these days, not read through)
    read((p) => `${p}.estimated IN (0, 1) AND ${p}.day >= '${since}'`, (id) => `${id} IN ${late}`, false),
  ];
}

/**
 * What `read(from, to, past)` makes of the sittings before the last few months (kept while those and the copies
 * they are of stay as they are), and of those since, given the first: [past, recent]. By sort_time: from <= it < to, either null.
 * Only for what does not tell one game from another.
 */
export function sittingParts(db, key, read) {
  if (SMALL || !partOf(db, 'earlyCounted')) return [read(null, null, null)];
  const since = startOfDay(parseDay(cacheOf(db).state.get().since));
  const past = keptWhile(db, 'earlyCounted', key, () => read(null, since, null));
  return [past, read(since, null, past)];
}

/**
 * The rows of a query over a range of days of every game (`opts` as filter() takes them; sql(from): the query,
 * given its FROM and WHERE), kept as playRows keeps them, and those of before the last few months for as long
 * as these stand. The two come one after the other, so a group with days in both has a row of each: only for
 * a query whose groups are of one month at most, or a caller that adds the rows up.
 */
export function* playRange(db, alias, opts, sql) {
  const past = SMALL || opts.gameId || opts.accountId ? null : partOf(db, 'past');
  const since = past && cacheOf(db).state.get().since;
  if (!since || (opts.fromDay && opts.fromDay >= since) || (opts.toDay && opts.toDay < since)) {
    yield* rangeRows(db, partOf(db, 'play'), sql, filter(alias, opts));
    return;
  }
  yield* rangeRows(db, past, sql, filter(alias, { ...opts, toDay: dayKey(parseDay(since) - DAY) }));
  yield* rangeRows(db, partOf(db, 'play'), sql, filter(alias, { ...opts, fromDay: since }));
}

// The older half can contain years of game-by-month rows. Stream both halves and only
// publish a complete, small answer. Breaking out of a report closes SQLite's iterator.
function* rangeRows(db, cache, sql, from) {
  const query = sql(from.sql);
  const key = `range:${query}:${JSON.stringify(from.args)}`;
  if (OTHER_TABLES.test(query)) cache = null;
  const hit = cache?.get(key);
  if (hit) { yield* hit; return; }
  let keep = cache ? [] : null;
  for (const row of scanRows(db, query, ...from.args)) {
    if (keep && keep.length + 1 >= RANGE_LIMIT) keep = null;
    if (keep) keep.push(FREEZE ? deepFreeze(row) : row);
    yield row;
  }
  if (keep) keepRange(cache, key, keep);
}

// A library-wide aggregate can have a few thousand games. Re-reading it for
// every page uses more memory than keeping it. Share a row budget across date
// ranges in each generation so changing filters cannot fill all 300 slots
// with thousands of rows apiece.
const RANGE_LIMIT = SMALL ? 501 : 5000;
const RANGE_BUDGET = SMALL ? 2000 : 20000;
function keepRange(cache, key, rows) {
  let count = rows.length;
  for (const [name, value] of cache) if (typeof name === 'string' && name.startsWith('range:')) count += value.length;
  if (count > RANGE_BUDGET) {
    for (const [name, value] of cache) {
      if (typeof name !== 'string' || !name.startsWith('range:')) continue;
      cache.delete(name);
      count -= value.length;
      if (count <= RANGE_BUDGET) break;
    }
  }
  remember(cache, key, FREEZE ? Object.freeze(rows) : rows);
}

const OTHER_TABLES = /\b(entries|games|sessions|achievements|accounts|settings|game_(?!id\b)\w+|events)\b/i;
/** More rows than this are read again rather than kept: a long list of them is most of what a small server has to hold. */
const KEEP_ROWS = SMALL ? 500 : 2500;
/** The rows of a query of play_days or play_hours, kept until play changes (one that reads another table too, or gives a great many rows, is just run). */
export function playRows(db, sql, ...args) {
  const read = () => db.prepare(sql).all(...args);
  if (OTHER_TABLES.test(sql)) return read();
  let rows = null;
  const kept = playMemo(db, `rows:${sql}:${JSON.stringify(args)}`, () => { rows = read(); return rows.length > KEEP_ROWS ? null : rows; });
  return kept ?? rows ?? read();
}

function keptWhile(db, part, key, fn) {
  const c = partOf(db, part);
  if (!c) return memo(db, key, fn);
  if (c.has(key)) return c.get(key);
  const v = FREEZE ? deepFreeze(fn()) : fn();
  remember(c, key, v);
  return v;
}
const PARTS = { play: (r) => r.play, past: (r) => r.past, days: (r) => r.days, pastdays: (r) => r.pastdays, counted: (r) => r.counted, pastcounted: (r) => r.pastcounted, earlyCounted: (r) => `${r.pastcounted}|${r.counting}`, countedSittings: (r) => `${r.counted}|${r.counting}`, countedSessions: (r) => `${r.sittings}|${r.counting}`, unlocks: (r) => `${r.unlocks}|${r.copies}`, sittings: (r) => `${r.play}|${r.copies}`,
  stories: (r) => `${r.unlocks}|${r.lists}|${r.copies}|${r.titles}|${r.shelf}`,
  lists: (r) => r.unlocks, sessions: (r) => r.sittings, titles: (r) => `${r.titles}|${r.tags}`, copyTitles: (r) => `${r.titles}|${r.copies}`, owned: (r) => `${r.play}|${r.unlocks}|${r.owned}`,
  unmarked: (r) => `${dayKey(Date.now())}|${r.play}|${r.unlocks}|${r.lists}|${r.titles}|${r.shelf}|${r.owned}|${r.facts}|${r.tags}|${r.sittings}`,
  library: (r) => `${PARTS.unmarked(r)}|${r.marks}`, game: (r) => PARTS.library(r) };
function partOf(db, part) {
  const c = cacheOf(db);
  if (c.state === undefined) {
    // (a library opened by other means than openDb has no tokens: its answers go by memo's rule)
    try { c.state = db.prepare('SELECT *, (SELECT data_version FROM pragma_data_version) dv FROM temp.play_state'); } catch { c.state = null; }
    c.parts = {};
  }
  if (!c.state) return null;
  const r = c.state.get();
  const ver = `${PARTS[part](r)}|${r.dv}`;
  const p = (c.parts[part] ??= { ver: null, map: null });
  if (p.ver !== ver) { p.ver = ver; p.map = new Map(); }
  return p.map;
}

/**
 * Is a kept answer (keptMemo and its like) there, in memory or from an earlier launch? Then what it was
 * worked out from need not be prepared for it.
 */
export function isKept(db, key) {
  const c = cacheOf(db);
  if (c.ver === dataVersion(db) && c.map.has(key)) return true;
  return !!c.answers?.ok && c.answers.has(key, c.answers.state());
}

/** memo(), the answer also kept between launches: for the slow answers of a whole library. */
export const keptMemo = (db, key, fn) => memo(db, key, fn, { keep: true });

function remember(cache, key, v) {
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  cache.set(key, v);
}

/** Keep slow answers between launches in `answers` (an Answers of services/answers.js), or stop (null). */
export function keepAnswers(db, answers) {
  const c = cacheOf(db);
  c.answers = answers || null;
}

/**
 * Record a write that no memoized answer reads (API call accounting, presence heartbeats, the
 * error log, API token use), so it keeps cached stats valid: while presence is on these come every
 * minute and would otherwise make every page compute its stats afresh. `res` is what run() returned.
 */
export function unmemoized(db, res) {
  if (res?.changes) cacheOf(db).ignored += Number(res.changes);
  return res;
}

export function resolveRange(range, now = Date.now(), weekStartsOn = 1) {
  const r = String(range || '30d');
  let m;
  if ((m = /^(\d+)d$/.exec(r))) {
    // capped at 100 years: the empty series walks every day of the range
    const n = Math.min(Number(m[1]), 36500);
    return { from: startOfDay(addDays(now, -(n - 1))), to: now, label: `Last ${n} days` };
  }
  if ((m = /^year:(\d{4})$/.exec(r))) {
    const y = Number(m[1]);
    return { from: new Date(y, 0, 1).getTime(), to: Math.min(now, new Date(y + 1, 0, 1).getTime() - 1), label: String(y) };
  }
  if ((m = /^month:(\d{4})-(0[1-9]|1[0-2])$/.exec(r))) {
    const y = Number(m[1]); const mo = Number(m[2]) - 1;
    return { from: new Date(y, mo, 1).getTime(), to: Math.min(now, new Date(y, mo + 1, 1).getTime() - 1), label: `${y}-${m[2]}` };
  }
  // a malformed year/month must not be answered with the 30-day fallback under its own label
  if (/^(year|month):/.test(r)) throw new HttpError(400, `Invalid range "${r}" - use year:YYYY or month:YYYY-MM`);
  if (r === 'week') { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() - weekStartsOn + 7) % 7)); return { from: d.getTime(), to: now, label: 'This week' }; }
  if (r === 'month') { const d = new Date(now); return { from: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), to: now, label: 'This month' }; }
  if (r === 'year') { const d = new Date(now); return { from: new Date(d.getFullYear(), 0, 1).getTime(), to: now, label: 'This year' }; }
  if (r === 'all') return { from: 0, to: now, label: 'All time' };
  return resolveRange('30d', now);
}

const GROUPS = ['day', 'week', 'month', 'year'];

/** The grouping a chart of `span` days uses unless one is asked for. */
export function groupFor(span, group) {
  return GROUPS.includes(group) ? group : (span <= 45 ? 'day' : span <= 200 ? 'week' : span <= 1100 ? 'month' : 'year');
}

export function groupKey(dayStart, group, weekStartsOn) {
  const d = new Date(dayStart);
  if (group === 'month') return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  if (group === 'year') return String(d.getFullYear());
  if (group === 'week') {
    const offset = (d.getDay() - weekStartsOn + 7) % 7;
    d.setDate(d.getDate() - offset);
    return dayKey(d.getTime());
  }
  return dayKey(dayStart);
}

export function emptySeries(from, to, group, weekStartsOn) {
  const keys = [];
  const seen = new Set();
  for (let d = startOfDay(from); d <= to; d = nextDay(d)) {
    const k = groupKey(d, group, weekStartsOn);
    if (!seen.has(k)) { seen.add(k); keys.push(k); }
  }
  return keys;
}

/** WHERE fragment + args shared by every play_days / play_hours query (covering indexes, no joins). */
// estimates: 'include' (tracked + inferred history, default), 'exclude' (tracked only), 'only'
export function filter(alias, { fromDay, toDay, gameId, platform, accountId, estimates = 'include' }) {
  const est = estimates === 'exclude' ? '= 0' : estimates === 'only' ? '= 1' : 'IN (0, 1)';
  const where = [`${alias}.excluded = 0`, `${alias}.estimated ${est}`];
  const args = [];
  if (gameId) { where.push(`${alias}.game_id = ?`); args.push(gameId); }
  if (fromDay) { where.push(`${alias}.day >= ?`); args.push(fromDay); }
  if (toDay) { where.push(`${alias}.day <= ?`); args.push(toDay); }
  if (platform) { where.push(`${alias}.platform = ?`); args.push(platform); }
  if (accountId) { where.push(`${alias}.entry_id IN (SELECT id FROM entries WHERE account_id = ?)`); args.push(accountId); }
  return { sql: `FROM ${alias === 'p' ? 'play_days' : 'play_hours'} ${alias} WHERE ${where.join(' AND ')}`, args };
}

/** Minutes per local day (whole history) - used for streaks. */
export function dailyTotals(db, { gameId, platform } = {}) {
  return (gameId ? playMemo : countedMemo)(db, `daily:${gameId}:${platform}`, () => {
    // streaks only count real, tracked play - never inferred history
    const f = filter('p', { gameId, platform, estimates: 'exclude' });
    const read = (where) => db.prepare(`SELECT p.day, SUM(p.minutes) m ${f.sql} AND ${where('p')} GROUP BY p.day`).all(...f.args);
    const parts = gameId ? [read(() => '1')] : playParts(db, `daily:${platform}`, read, 'pastcounted');
    return new Map(parts.flat().map((r) => [r.day, r.m]));
  });
}

// An untimed visit normally counts on one day, even if the chart shows
// a share on both. Keep both when neither side of midnight can hold
// the play without leaving at least a full minute on the other date.
function needsBothDates({ window_start: from, window_end: to, total }) {
  const duration = total * MIN;
  if (!from || !to || to - from < duration || to - from > 2 * (duration - MIN)) return false;
  const midnight = nextDay(from);
  return midnight < to && to <= nextDay(midnight) &&
    duration - Math.max(midnight - from, to - midnight) >= MIN;
}

/** Timed sessions, reviewed dates and missing-sync estimates keep their
 * daily shares. Other windows count on the day with the most minutes
 * unless both dates are required. Map day -> minutes. */
export function streakDays(db, { gameId, platform } = {}) {
  return (gameId ? playMemo : countedMemo)(db, `streakdays:${gameId}:${platform}`, () => {
    // the tracked days (indexed, already spread), then only the few sittings without real times
    // re-placed: a window's minutes moved onto its largest day
    const out = new Map(dailyTotals(db, { gameId, platform }));
    const f = filter('p', { gameId, platform, estimates: 'exclude' });
    // A platform predicate can make SQLite rescan the entire date index per sitting.
    // Probe by session on the sessions-first path, keeping the game index for single games.
    // a gap's spread stands: it goes by what the platform says about those days (sync.js step
    // G) and is asked about when long. Leaving it out broke the streak of everyone who opens the
    // iPhone app every other day
    // (+kind: a scan of the table beats the kind index, which would look up every play row)
    const from = `${f.sql.replace('FROM play_days p', gameId ? 'FROM play_days p JOIN sessions s ON s.id = p.session_id' : 'FROM sessions s CROSS JOIN play_days p INDEXED BY play_days_session ON p.session_id = s.id')}
        AND +s.kind = 'play' AND COALESCE(s.basis, '') NOT IN ('gap', 'spread') AND (s.started_at IS NULL OR s.ended_at IS NULL)`;
    // A window long enough to hold the sitting, and at most about twice it, may need both of its dates
    // (needsBothDates decides): read one by one. Every other one goes onto its fullest day (the earlier
    // of two alike), summed by day where the rows are, so that a big library's 100k+ are never read out.
    const span = '(s.window_end - s.window_start)'; const need = `(s.minutes * ${MIN})`;
    const close = `(COALESCE(s.window_start, 0) <> 0 AND COALESCE(s.window_end, 0) <> 0 AND ${span} BETWEEN ${need} AND 2 * (${need} - ${MIN}))`;
    // (whole and shares summed apart, and the last digits dropped: a day of exactly one minute counts,
    // and must not come out a hair under it)
    const moved = (own) => db.prepare(`SELECT day, SUM(CASE k WHEN 1 THEN total ELSE 0 END) whole, SUM(minutes) shares FROM (
        SELECT p.day day, p.minutes minutes, s.minutes total, ROW_NUMBER() OVER (PARTITION BY p.session_id ORDER BY p.minutes DESC, p.day) k ${from} AND ${own} AND NOT ${close}) GROUP BY day`).all(...f.args);
    const parts = gameId ? [moved('1')] : playParts(db, `moved:${platform}`, (where, ofSittings) => moved(ofSittings('s.id')), 'pastcounted');
    for (const r of parts.flat()) out.set(r.day, Math.round(((out.get(r.day) || 0) - r.shares + r.whole) * 1e9) / 1e9);
    const rows = db.prepare(`SELECT p.session_id sid, p.day, p.minutes, s.minutes total, s.window_start, s.window_end ${from} AND ${close} ORDER BY p.session_id, p.day`).all(...f.args);
    const top = new Map(); // window sitting -> [day, its share there, all its minutes]
    for (const r of rows) {
      if (needsBothDates(r)) continue;
      out.set(r.day, (out.get(r.day) || 0) - r.minutes);
      const t = top.get(r.sid);
      if (!t || r.minutes > t[1]) top.set(r.sid, [r.day, r.minutes, r.total]);
    }
    for (const [day, , total] of top.values()) out.set(day, (out.get(day) || 0) + total);
    for (const [d, m] of out) if (m < 1e-6) out.delete(d);
    return out;
  });
}

export function computeStreaks(dayMinutes, now = Date.now()) {
  const days = [...dayMinutes.entries()].filter(([, m]) => m >= 1).map(([k]) => k).sort();
  let longest = 0; let longestEnd = null; let run = 0; let prev = null;
  for (const k of days) {
    const t = parseDay(k);
    run = prev != null && Math.round((t - prev) / DAY) === 1 ? run + 1 : 1;
    if (run > longest) { longest = run; longestEnd = k; }
    prev = t;
  }
  let current = 0;
  let cursor = startOfDay(now);
  if ((dayMinutes.get(dayKey(cursor)) || 0) < 1) cursor = startOfDay(cursor - DAY / 2);
  while ((dayMinutes.get(dayKey(cursor)) || 0) >= 1) { current++; cursor = startOfDay(cursor - DAY / 2); }
  return { current, longest, longest_end: longestEnd };
}

/** The most days in a row with play from `fromDay` to `toDay`, both included (see streakDays). */
export const streakBetween = (db, fromDay, toDay) => computeStreaks(new Map([...streakDays(db)].filter(([d]) => d >= fromDay && d <= toDay))).longest;

/** The first day with play that `opts` ({ gameId, platform, estimates }, as filter) counts, or null. */
export function firstPlayDay(db, opts = {}) {
  const f = filter('p', typeof opts === 'string' ? { estimates: opts } : opts);
  return db.prepare(`SELECT MIN(p.day) d ${f.sql}`).get(...f.args).d;
}

// Whole minutes must be the same at each zoom level and in the heatmap.
// Keep the exact amounts for measures such as the busiest day and streaks.
function chartRows(db, f) {
  const rows = playRows(db, `SELECT p.day, p.platform, p.estimated, p.basis, SUM(p.minutes) m ${f.sql}
    GROUP BY p.estimated, p.basis, p.platform, p.day
    ORDER BY p.estimated, p.basis, p.platform, p.day`, ...f.args).map((r) => ({ ...r })); // (rounded in place)
  roundChartMinutes(rows);
  return rows;
}

/**
 * The ids of the games you hid. What is read outside Vestigo's own pages (messages, widgets, the Apple TV)
 * asks with `named: true`: they count in every figure there and are never named.
 */
export const hiddenGames = (db) => unmarkedMemo(db, 'hidden-games', () => new Set(db.prepare('SELECT id FROM games WHERE hidden = 1').all().map((g) => g.id)));
const NOBODY = new Set();
/** Those an answer asked for with `named` leaves unnamed, and what its memo's key says of it: nothing hidden, the same answer. */
export const unnamedGames = (db, named) => (named ? hiddenGames(db) : NOBODY);
export const namedKey = (unnamed) => (unnamed.size ? ':named' : '');

/** Each game's play over all time, most played first: { game_id, minutes, est, sessions, platforms, last_day }, from the totals kept of the months before. */
function allTimeGames(db, { platform, estimates }) {
  const tracked = estimates !== 'only'; const estimated = estimates !== 'exclude';
  const out = [];
  for (const [game_id, list] of gameTotals(db)) {
    const g = { game_id, minutes: 0, est: 0, sessions: 0, platforms: '', last_day: '' };
    const names = []; // (tracked play names its platforms first, each by its first day)
    for (const a of list) {
      if (platform && a.platform !== platform) continue;
      if (tracked && a.f) { g.minutes += a.m; g.sessions += a.n; if (a.l > g.last_day) g.last_day = a.l; }
      if (estimated && a.ef) { g.minutes += a.e; g.est += a.e; g.sessions += a.x; if (a.el > g.last_day) g.last_day = a.el; }
      const by = tracked && a.f ? `0${a.f}` : estimated && a.ef ? `1${a.ef}` : null;
      if (by) names.push([by, a.platform]);
    }
    if (!names.length) continue;
    g.platforms = names.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1)).map((a) => a[1]).join(',');
    out.push(g);
  }
  return out.sort((a, b) => b.minutes - a.minutes || a.game_id - b.game_id);
}

export function computeStats(db, opts = {}) {
  const { range = '30d', group, gameId, platform, weekStartsOn = 1, now = Date.now(), topLimit = 25, estimates = 'include', named = false } = opts;
  // named: top_games and longest_session leave out hidden games (their minutes still count in every figure)
  const unnamed = unnamedGames(db, named);
  // an explicit `now` (a past week) is part of the key: the range alone names a different period
  return (opts.now ? memo : gameId ? gameMemo : range === 'all' ? keptLibraryMemo : keptUnmarkedMemo)(db, `stats:${range}:${group}:${gameId}:${platform}:${weekStartsOn}:${topLimit}:${estimates}${namedKey(unnamed)}:${opts.now ?? ''}`, () => {
    let { from, to, label } = resolveRange(range, now, weekStartsOn);
    const allTime = from === 0;
    if (from === 0) {
      // all time starts with the first play the rows below count (this platform or game, never
      // an excluded entry): an earlier start would add empty years to the buckets and the daily average
      const first = firstPlayDay(db, { gameId, platform, estimates });
      from = first ? startOfDay(parseDay(first)) : startOfDay(now);
    }
    // Count local dates including today even before noon, independently of 23/25-hour days.
    const fromDay = dayKey(from);
    const toDay = dayKey(to);
    const span = Math.max(1, 1 + (Date.parse(toDay) - Date.parse(fromDay)) / DAY);
    const g = groupFor(span, group);
    // all time has no end: after the clock steps back (daylight saving ends, a corrected clock), play
    // logged in the hour lived twice can lie after "now", and it is still part of all time
    const open = range === 'all' && !opts.now;
    const range_ = { fromDay: dayKey(from), toDay: open ? undefined : dayKey(to), gameId, platform, estimates };
    const f = filter('p', range_);

    const series = new Map(emptySeries(from, to, g, weekStartsOn).map((k) => [k, 0]));
    const seriesEst = new Map();
    const byPlat = new Map();
    const weekday = Array(7).fill(0);
    const dayTotals = new Map();
    let total = 0;
    let estTotal = 0;
    // what the minutes rest on (play_days.basis): imported sessions inside tracked play, and the
    // kinds of estimated history, per bucket
    const BASES = ['tracked', 'imported', 'anchored', 'confirmed', 'estimated', 'assumed'];
    const byBasis = BASES.map(() => new Map());
    const basisTotal = BASES.map(() => 0);
    const importedPlat = new Map();
    const historyPlat = new Map(); // platform -> basis -> bucket -> minutes: what is not tracked, by where it was played
    const platformMinutes = new Map();
    for (const r of chartRows(db,f)) {
      const {minutes} = r;
      platformMinutes.set(r.platform, (platformMinutes.get(r.platform) || 0) + minutes);
      const t = parseDay(r.day);
      const k = groupKey(t, g, weekStartsOn);
      series.set(k, (series.get(k) || 0) + minutes);
      total += minutes;
      const b = BASES[r.basis] ? r.basis : r.estimated ? 4 : 0;
      byBasis[b].set(k, (byBasis[b].get(k) || 0) + minutes);
      basisTotal[b] += minutes;
      if (b >= 1) {
        if (!historyPlat.has(r.platform)) historyPlat.set(r.platform, new Map());
        const hp = historyPlat.get(r.platform);
        if (!hp.has(BASES[b])) hp.set(BASES[b], new Map());
        hp.get(BASES[b]).set(k, (hp.get(BASES[b]).get(k) || 0) + minutes);
      }
      if (b === 1) {
        if (!importedPlat.has(r.platform)) importedPlat.set(r.platform, new Map());
        importedPlat.get(r.platform).set(k, (importedPlat.get(r.platform).get(k) || 0) + minutes);
      }
      if (r.estimated) { seriesEst.set(k, (seriesEst.get(k) || 0) + minutes); estTotal += minutes; continue; }
      // platform stacks, weekday pattern, busiest day and days played use tracked play only
      if (!byPlat.has(r.platform)) byPlat.set(r.platform, new Map());
      byPlat.get(r.platform).set(k, (byPlat.get(r.platform).get(k) || 0) + minutes);
      weekday[new Date(t).getDay()] += r.m;
      dayTotals.set(r.day, (dayTotals.get(r.day) || 0) + r.m);
    }

    // per-game totals; SUM(ends) counts sessions ending in range (a session spanning the range start counts once, where it ends)
    const perGame = open && !gameId ? allTimeGames(db, { platform, estimates }) : db.prepare(`SELECT p.game_id, SUM(p.minutes) minutes, SUM(p.minutes * p.estimated) est, SUM(p.ends) sessions, GROUP_CONCAT(DISTINCT p.platform) platforms, MAX(p.day) last_day
      ${f.sql} GROUP BY p.game_id ORDER BY minutes DESC, p.game_id`).all(...f.args);
    const top = (unnamed.size ? perGame.filter((g) => !unnamed.has(g.game_id)) : perGame).slice(0, topLimit);
    const sessionCount = perGame.reduce((a, x) => a + x.sessions, 0);
    const gameInfo = db.prepare('SELECT title, cover_url FROM games WHERE id = ?');
    const platforms = [...platformMinutes].map(([platform, minutes]) => ({ platform, minutes }))
      .sort((a,b) => b.minutes - a.minutes || (a.platform < b.platform ? -1 : 1));

    const hours = Array(24).fill(0);
    for (const r of playRange(db, 'h', range_, (from) => `SELECT h.hour, SUM(h.minutes) m ${from} GROUP BY h.hour`)) hours[r.hour] += r.m;

    // longest session: walk sessions by minutes (index) for long ranges, by time for short ones
    const lwhere = ["s.kind = 'play'", 'e.excluded = 0', 's.sort_time >= ?', 's.sort_time <= ?'];
    const largs = [from, open ? Number.MAX_SAFE_INTEGER : to]; // `to` already ends the period (or is now; all time: no end)
    if (gameId) { lwhere.push('s.entry_id IN (SELECT id FROM entries WHERE game_id = ?)'); largs.push(gameId); }
    if (platform) { lwhere.push('e.platform = ?'); largs.push(platform); }
    if (unnamed.size) lwhere.push('g.hidden = 0');
    const idx = gameId ? '' : span > 120 ? 'INDEXED BY sessions_kind_minutes' : 'INDEXED BY sessions_kind_time';
    const longest = db.prepare(`SELECT s.minutes, g.title, g.id game_id, s.sort_time ended_at FROM sessions s ${idx} JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id
      WHERE ${lwhere.join(' AND ')} ORDER BY s.minutes DESC LIMIT 1`).get(...largs) || null;

    const r = (x) => Math.round(x);
    const busiest = [...dayTotals.entries()].sort((a, b) => b[1] - a[1])[0];
    const sessions = sessionCount;
    const tracked = total - estTotal;
    // the tracked daily average of all time is over the days since tracked play began: all time
    // starts with the first play of any kind, and estimated play reaches back years before anything
    // was tracked (a library tracked for a year with hours estimated for 2010 showed 1 minute a day)
    let trackedSpan = span;
    if (allTime && estTotal > 0 && tracked > 0) {
      const first = firstPlayDay(db, { gameId, platform, estimates: 'exclude' });
      if (first) trackedSpan = Math.max(1, Math.min(span, 1 + (Date.parse(toDay) - Date.parse(first)) / DAY));
    }
    // (how many of each weekday those days have: the weekday figures are tracked play too)
    const weekdayCounts = Array(7).fill(Math.floor(trackedSpan / 7));
    const firstWeekday = new Date(from).getDay() + span - trackedSpan;
    for (let i = 0; i < trackedSpan % 7; i++) weekdayCounts[(firstWeekday + i) % 7]++;
    return {
      range: { from, to, fromDay, toDay, label, group: g },
      weekday_counts: weekdayCounts,
      total_minutes: r(total),
      sessions,
      // all time, the whole library and every kind of play: the games you have played, as every page
      // counts them (playedGameIds); games_dated says how many of them have play on a day (the charts)
      games_played: allTime && !gameId && !platform && estimates !== 'exclude' && estimates !== 'only' ? Math.max(perGame.length, playedGameIds(db).size) : perGame.length,
      games_dated: perGame.length,
      tracked_minutes: r(tracked),
      estimated_minutes: r(estTotal),
      estimates,
      avg_session_minutes: sessions ? r(tracked / sessions) : 0,
      avg_per_day_minutes: r(tracked / Math.max(1, Math.ceil(trackedSpan))),
      days_played: [...dayTotals.values()].filter((m) => m >= 1).length,
      longest_session: longest,
      busiest_day: busiest ? { day: busiest[0], minutes: r(busiest[1]) } : null,
      series: [...series.entries()].map(([key, minutes]) => ({ key, minutes: r(minutes), estimated: r(seriesEst.get(key) || 0) })),
      series_by_platform: Object.fromEntries([...byPlat.entries()].map(([p, m]) => [p, [...series.keys()].map((k) => r(m.get(k) || 0))])),
      series_estimated: [...series.keys()].map((k) => r(seriesEst.get(k) || 0)),
      // the same buckets by what they rest on (tracked + imported + anchored + confirmed + estimated = series);
      // imported sessions are also inside series_by_platform (they are play), listed apart here
      series_by_basis: Object.fromEntries(BASES.map((b, i) => [b, [...series.keys()].map((k) => r(byBasis[i].get(k) || 0))])),
      series_imported_by_platform: Object.fromEntries([...importedPlat.entries()].map(([p, m]) => [p, [...series.keys()].map((k) => r(m.get(k) || 0))])),
      // every kind of history by the platform it was played on (a chart draws it in the platform's colour)
      series_history_by_platform: Object.fromEntries([...historyPlat.entries()].map(([p, bases]) => [p, Object.fromEntries([...bases.entries()].map(([b, m]) => [b, [...series.keys()].map((k) => r(m.get(k) || 0))]))])),
      minutes_by_basis: Object.fromEntries(BASES.map((b, i) => [b, r(basisTotal[i])])),
      top_games: top.map((x) => ({ ...gameInfo.get(x.game_id), game_id: x.game_id, minutes: r(x.minutes), estimated_minutes: r(x.est || 0), sessions: x.sessions, platforms: String(x.platforms || '').split(','), last: parseDay(x.last_day) })),
      platforms,
      weekday: weekday.map(r),
      hours: hours.map(r),
      streaks: computeStreaks(streakDays(db, { gameId, platform }), now),
    };
  });
}

export function heatmap(db, { year, gameId, platform, estimates = 'include' } = {}) {
  const y = Number(year) || new Date().getFullYear();
  return (gameId ? gameMemo : unmarkedMemo)(db, `heat:${y}:${gameId}:${platform}:${estimates}`, () => {
    const f = filter('p', { fromDay: `${y}-01-01`, toDay: `${y}-12-31`, gameId, platform, estimates });
    const days = {}, estimated = {};
    for (const r of chartRows(db,f)) {
      days[r.day] = (days[r.day] || 0) + r.minutes;
      if (r.estimated) estimated[r.day] = (estimated[r.day] || 0) + r.minutes;
    }
    return { year:y, days, estimated_days:estimated };
  });
}

// Apply the same evidence rules in Library, Lifetime and the played-game set.
export const GAME_PLAYED = `EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND (${GAME_HISTORY} OR ${ENTRY_HISTORY}))`;
export function playedGameIds(db) {
  return libraryMemo(db, 'games-played-set', () => new Set(db.prepare(`SELECT g.id FROM games g WHERE ${GAME_PLAYED}`).all().map(r => r.id)));
}

/** The days with more than 24 hours of play that counts, dated history too, the latest first: [{ day, minutes }]. */
export const longDays = (db) => countedMemo(db, 'long-days', () => db.prepare('SELECT day, SUM(minutes) minutes FROM play_days WHERE excluded = 0 GROUP BY day HAVING SUM(minutes) > 1440 ORDER BY day DESC').all());
/** What each copy's sessions add up to: Map entry id -> minutes, kept until a session changes. (NOT INDEXED: reading the table through beats looking each row up from an index.) */
export const recordedMinutes = (db) => sessionMemo(db, 'recorded', () => new Map(db.prepare('SELECT entry_id, SUM(minutes) m FROM sessions NOT INDEXED GROUP BY entry_id').all().map((r) => [r.entry_id, r.m])));
/** What the sessions of the copies that count add up to, by kind: { play: { m, n }, estimate: …, baseline: … } (a kind with no session is not there), kept through a merge or a move. */
export const countedKinds = (db) => keptWhile(db, 'countedSessions', 'kinds', () => Object.fromEntries(db.prepare(`SELECT s.kind, COALESCE(SUM(s.minutes),0) m, COUNT(*) n
  FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.excluded = 0 GROUP BY s.kind`).all().map(({ kind, ...x }) => [kind, x])));

export function lifetime(db) {
  return libraryMemo(db, 'lifetime', () => {
    const tot = db.prepare(`SELECT
        COALESCE(SUM(CASE WHEN excluded = 0 THEN playtime_min END), 0) total,
        COUNT(DISTINCT e.game_id) games,
        COUNT(DISTINCT CASE WHEN g.hidden=1 THEN e.game_id END) hidden_games,
        COALESCE(SUM(CASE WHEN g.hidden=1 AND e.excluded=0 THEN e.playtime_min END),0) hidden_minutes,
        COALESCE(SUM(CASE WHEN e.excluded=1 THEN e.playtime_min END),0) excluded_minutes
      FROM entries e JOIN games g ON g.id=e.game_id`).get();
    // a game you marked beaten, completed, playing or dropped was played, whatever a platform knows of it
    tot.played = playedGameIds(db).size;
    const k = countedKinds(db);
    const status = db.prepare('SELECT status, COUNT(*) n FROM games GROUP BY status').all();
    const byPlatform = db.prepare('SELECT platform, COALESCE(SUM(playtime_min),0) minutes, COUNT(DISTINCT game_id) games FROM entries WHERE excluded = 0 GROUP BY platform ORDER BY minutes DESC, platform').all();
    // hours assumed for games a platform reports no time for (services/assumed.js): part of the total, and told apart
    const assumed = db.prepare("SELECT COALESCE(SUM(playtime_min), 0) m, COUNT(*) n FROM entries WHERE excluded = 0 AND account_id IS NULL AND ext_id LIKE 'assumed:%'").get();
    return {
      total_minutes: tot.total,
      hidden_games: tot.hidden_games,
      hidden_minutes: tot.hidden_minutes,
      excluded_minutes: tot.excluded_minutes,
      assumed_minutes: assumed.m,
      assumed_games: assumed.n,
      tracked_minutes: k.play?.m || 0,
      estimated_minutes: k.estimate?.m || 0,
      baseline_minutes: k.baseline?.m || 0,
      sessions: k.play?.n || 0,
      games: tot.games,
      games_played: tot.played,
      status: Object.fromEntries(status.map((s) => [s.status, s.n])),
      platforms: byPlatform,
    };
  });
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/**
 * Year in review's opening, a few sentences from the year's months: what it opened with, a month one
 * game ruled, what took its last months, and the new games and finishes. "2026 opened with The Witcher 3
 * and Stardew Valley. Forza Horizon 5 ruled March, and Baldur's Gate 3 took the autumn. 6 new games, 3
 * finished." Parts as a finding's: text, { g, t } a game, { b } a figure. Null for a year too thin to tell.
 * `unnamed` games count in every month and are not named; nothing is said of what one of them led.
 */
function yearStory(db, y, { est, newGames, finished, unnamed }) {
  const rows = db.prepare(`SELECT substr(p.day, 6, 2) mo, p.game_id, g.title, SUM(p.minutes) m FROM play_days p JOIN games g ON g.id = p.game_id
    WHERE p.excluded = 0 AND p.estimated ${est} AND p.day BETWEEN ? AND ? GROUP BY mo, p.game_id`).all(`${y}-01-01`, `${y}-12-31`);
  const months = new Map(); // month index -> { total, games: [{ id, title, m }] most first }
  for (const r of rows) {
    const i = Number(r.mo) - 1;
    if (!months.has(i)) months.set(i, { total: 0, games: [] });
    const x = months.get(i); x.total += r.m; x.games.push({ id: r.game_id, title: r.title, m: r.m });
  }
  // Only the first two ranks matter. Keep all rows for the closing
  // quarter, but avoid sorting each month's entire library.
  const ahead = (a, b) => a.m > b.m || (a.m === b.m && a.id < b.id);
  for (const { games } of months.values()) {
    for (let i = 1; i < games.length; i++) {
      if (ahead(games[i], games[0])) [games[i], games[0]] = [games[0], games[i]];
      if (i > 1 && ahead(games[i], games[1])) [games[i], games[1]] = [games[1], games[i]];
    }
  }
  const played = [...months.keys()].filter((i) => months.get(i).total >= 60).sort((a, b) => a - b);
  if (played.length < 3) return null;
  const G = (g) => ({ g: g.id, t: g.title });
  const named = new Set();
  const parts = [];
  // the opening: the first month with play, its game (and a second one that held a good share)
  const first = months.get(played[0]);
  const opened = first.games.slice(0, 2).filter((g, i) => (i === 0 || g.m >= first.total * 0.3) && !unnamed.has(g.id));
  for (const g of opened) named.add(g.id);
  parts.push(opened.length ? `${y} opened with ` : `${y} began`, ...opened.flatMap((g, i) => (i ? [' and ', G(g)] : [G(g)])));
  parts.push(played[0] > 0 || !opened.length ? ` in ${MONTH_NAMES[played[0]]}.` : '.');
  // a month one game ruled (more than half of it), not the opening's game, the most commanding one
  const ruled = played.slice(1, -3).map((i) => ({ i, g: months.get(i).games[0], share: months.get(i).games[0].m / months.get(i).total }))
    .filter((x) => x.share >= 0.5 && !named.has(x.g.id) && !unnamed.has(x.g.id)).sort((a, b) => b.share - a.share || a.i - b.i)[0];
  // the close: the game of the last three months with play
  const last = played.slice(-3);
  const close = new Map();
  for (const i of last) for (const g of months.get(i).games) close.set(g.id, { ...g, m: (close.get(g.id)?.m || 0) + g.m });
  const c = [...close.values()].sort((a, b) => b.m - a.m || a.id - b.id)[0];
  const season = (ms) => { const k = ms.join(','); return { '2,3,4': 'the spring', '5,6,7': 'the summer', '8,9,10': 'the autumn', '9,10,11': 'the end of the year' }[k] || `${MONTH_NAMES[ms[0]]} to ${MONTH_NAMES[ms.at(-1)]}`; };
  const closing = c && !named.has(c.id) && !unnamed.has(c.id) && (ruled ? c.id !== ruled.g.id : true);
  if (ruled) { parts.push(' ', G(ruled.g), ` ruled ${MONTH_NAMES[ruled.i]}`); named.add(ruled.g.id); }
  // (a year still going has no end yet: its last months are "lately")
  const now = new Date();
  const going = y === now.getFullYear() && last.at(-1) === now.getMonth();
  if (closing) parts.push(ruled ? ', and ' : ' ', G(c), going ? ' has had these last months.' : ` took ${season(last)}.`);
  else if (ruled) parts.push('.');
  // (no new games: only the finishes are said)
  if (newGames) parts.push(' ', { b: `${newGames} new game${newGames === 1 ? '' : 's'}` }, finished ? [', ', { b: `${finished} finished` }, '.'] : '.');
  else if (finished) parts.push(' ', { b: `${finished} game${finished === 1 ? '' : 's'} finished` }, '.');
  return { parts: parts.flat() };
}

/** (It is made to be shown to others: games you hid count in every figure and are not named.) */
export function yearInReview(db, year, { weekStartsOn = 1, estimates = 'include' } = {}) {
  const y = Number(year);
  return libraryMemo(db, `year:${y}:${weekStartsOn}:${estimates}`, () => {
    const s = computeStats(db, { range: `year:${y}`, group: 'month', weekStartsOn, estimates, named: true });
    const unnamed = hiddenGames(db);
    const from = `${y}-01-01`;
    const to = `${y}-12-31`;
    // first-ever play day per game, restricted to games played this year
    const est = estimates === 'exclude' ? '= 0' : 'IN (0, 1)';
    const firstPlays = db.prepare(`WITH played AS (SELECT DISTINCT game_id FROM play_days WHERE excluded = 0 AND estimated ${est} AND day BETWEEN ? AND ?)
      SELECT pl.game_id, g.title, g.cover_url,
        (SELECT MIN(p2.day) FROM play_days p2 WHERE p2.game_id = pl.game_id AND p2.excluded = 0 AND p2.estimated ${est}) first
      FROM played pl JOIN games g ON g.id = pl.game_id`).all(from, to).filter((r) => r.first >= from).sort((a, b) => a.first.localeCompare(b.first));
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    // the best month by tracked play when the year has any: history from before tracking is spread
    // evenly over its months, so a month of nothing but estimates would otherwise win (and disagree
    // with Insights' records, which are tracked)
    const byTracked = s.tracked_minutes > 0;
    const best = [...s.series].sort((a, b) => (byTracked ? (b.minutes - b.estimated) - (a.minutes - a.estimated) : b.minutes - a.minutes) || (a.key < b.key ? -1 : 1))[0];
    // games beaten or completed (100%) this year, by the date of it (statusdates.js), never by when
    // the record was last edited; a game marked Completed with every achievement and no date of
    // yours counts on the day the last one unlocked
    const finishYears = new Set();
    const done = finishedIn(db, from, to, finishYears);
    const finishedList = [...new Map(done.map((x) => [x.game_id, x])).values()];
    // (days you are known to have played on, as every other streak counts them: see streakDays)
    const longestStreak = streakBetween(db, from, to);
    return {
      year: y,
      total_minutes: s.total_minutes,
      tracked_minutes: s.tracked_minutes,
      estimated_minutes: s.estimated_minutes,
      sessions: s.sessions,
      games_played: s.games_played,
      days_played: s.days_played,
      top_games: s.top_games.slice(0, 10),
      platforms: s.platforms,
      months: s.series.map((x) => ({ month: months[Number(x.key.slice(5, 7)) - 1], minutes: x.minutes, estimated: x.estimated })),
      best_month: best && (byTracked ? best.minutes - best.estimated : best.minutes) > 0
        ? { month: months[Number(best.key.slice(5, 7)) - 1], minutes: byTracked ? best.minutes - best.estimated : best.minutes, basis: byTracked ? 'tracked' : 'all' } : null,
      busiest_day: s.busiest_day,
      longest_session: s.longest_session,
      longest_streak: longestStreak,
      weekday: s.weekday,
      new_games: firstPlays.length,
      new_game_list: firstPlays.filter((r) => !unnamed.has(r.game_id)).slice(0, 20).map((r) => ({ ...r, first: parseDay(r.first) })),
      completed: new Set(done.filter((x) => x.kind === 'completed').map((x) => x.game_id)).size,
      beaten: new Set(done.filter((x) => x.kind === 'beaten').map((x) => x.game_id)).size,
      finished: finishedList.length,
      finished_list: done.filter((x) => !unnamed.has(x.game_id)).slice(0, 50),
      finished_years: [...finishYears].sort((a, b) => b - a),
      // finished games with no date at all: not counted in any year until you give one
      finished_undated: undatedFinished(db),
      story: yearStory(db, y, { est, newGames: firstPlays.length, finished: finishedList.length, unnamed }),
    };
  });
}

/**
 * The period a range is compared with, like for like: the same span just before it, ending at the
 * same point (30 days → the 30 days before; this week so far → last week to the same weekday and
 * time; 2025 → 2024; this year so far → last year to the same date). null for all time.
 */
export function previousPeriod(range, now = Date.now()) {
  const r = String(range || '30d');
  let m;
  const monthsBack = (t, n) => { const d = new Date(t); const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() - n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return d.getTime(); };
  if ((m = /^(\d+)d$/.exec(r))) return { range: r, now: addDays(now, -Math.min(Number(m[1]), 36500)) };
  if (r === 'week') return { range: r, now: addDays(now, -7) };
  if (r === 'month') return { range: r, now: monthsBack(now, 1) };
  if (r === 'year') return { range: r, now: monthsBack(now, 12) };
  if ((m = /^year:(\d{4})$/.exec(r))) return { range: `year:${Number(m[1]) - 1}`, now: monthsBack(now, 12) };
  if ((m = /^month:(\d{4})-(\d{2})$/.exec(r))) {
    const d = new Date(Number(m[1]), Number(m[2]) - 2, 1);
    return { range: `month:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, now: monthsBack(now, 1) };
  }
  if (!/^(year|month):/.test(r) && r !== 'all' && r !== 'week') return previousPeriod('30d', now); // resolveRange's fallback
  return null;
}

/** The previous period's headline numbers (see previousPeriod), or null. */
export function comparePeriod(db, opts = {}) {
  // like computeStats: without an explicit `now` the answer holds until the next write (or day)
  return memo(db, `compare:${JSON.stringify(opts)}`, () => previousNumbers(db, opts));
}

function previousNumbers(db, opts) {
  const { range = '30d', now = Date.now() } = opts;
  const p = previousPeriod(range, now);
  if (!p) return null;
  const s = computeStats(db, { ...opts, range: p.range, now: p.now, topLimit: 1 });
  // a previous period that began before tracking did holds less tracked play than it had: its
  // sessions, games and daily average (tracked play) say nothing to compare with ("+993%")
  const first = db.prepare('SELECT MIN(day) d FROM play_days WHERE estimated = 0 AND excluded = 0').get().d;
  return {
    before_tracking: !!first && s.range.from < new Date(`${first}T00:00`).getTime(), tracking_since: first || null,
    range: s.range, total_minutes: s.total_minutes, tracked_minutes: s.tracked_minutes, estimated_minutes: s.estimated_minutes, sessions: s.sessions,
    games_played: s.games_played, days_played: s.days_played, avg_session_minutes: s.avg_session_minutes, avg_per_day_minutes: s.avg_per_day_minutes,
    longest_session_minutes: s.longest_session?.minutes || 0,
  };
}

/**
 * Games played for the first time ever between fromDay and toDay (on `platform` when given;
 * estimated history counts as played, excluded entries do not), with that first day, oldest first
 * or `newestFirst`; ties by game id. The games played in the range are read first and kept when
 * they have no earlier day: a short range costs a few index seeks per game it has, not the first
 * day of every game ever played.
 */
export function firstPlayedIn(db, { fromDay, toDay, platform = null, gameId = null, newestFirst = false }) {
  const pf = (a) => (platform ? `AND ${a}.platform = ?` : '');
  const pa = platform ? [platform] : [];
  return db.prepare(`WITH pl AS (SELECT p.game_id, MIN(p.day) first FROM play_days p
      WHERE p.excluded = 0 AND p.estimated IN (0, 1) AND p.day >= ? AND p.day <= ? ${pf('p')} ${gameId ? 'AND p.game_id = ?' : ''} GROUP BY p.game_id)
    SELECT g.id game_id, g.title, g.cover_url, pl.first FROM pl JOIN games g ON g.id = pl.game_id
    WHERE NOT EXISTS (SELECT 1 FROM play_days q WHERE q.game_id = pl.game_id AND q.excluded = 0 AND q.estimated IN (0, 1) AND q.day < ? ${pf('q')})
    ORDER BY pl.first ${newestFirst ? 'DESC' : ''}, g.id`).all(fromDay, toDay, ...pa, ...(gameId ? [gameId] : []), fromDay, ...pa);
}

/**
 * What happened in a range besides playtime: games played for the first time ever (estimated
 * history counts as played, so a game tracked only lately is not "new"), achievements unlocked
 * (with the rarest) and the day with the most different games.
 */
export function periodHighlights(db, { range = '30d', platform = null, gameId = null, weekStartsOn = 1, now, limit = 12, named = false } = {}) {
  const unnamed = unnamedGames(db, named); // (named: the rarest achievement and the new games leave out hidden games, the counts do not)
  // an explicit `now` is part of the key; without one the answer holds until the next write (or day), like computeStats
  return (gameId || now ? memo : libraryMemo)(db, `highlights:${range}:${platform}:${gameId}:${weekStartsOn}:${limit}:${now ?? ''}${namedKey(unnamed)}`, () => {
    const { from, to } = resolveRange(range, now ?? Date.now(), weekStartsOn);
    const fromDay = dayKey(from); const toDay = dayKey(to);
    const pf = platform ? 'AND e.platform = ?' : '';
    const gf = gameId ? 'AND e.game_id = ?' : '';
    // the same values the SQL fragments below are added for (truthy ones)
    const pargs = [platform || null, gameId || null].filter(Boolean);
    // a game is new when its first play day anywhere falls in the range (on this platform, when filtered)
    const fresh = firstPlayedIn(db, { fromDay, toDay, platform, gameId, newestFirst: true });
    const ach = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(a.points), 0) points, COUNT(DISTINCT e.game_id) games FROM achievements a JOIN entries e ON e.id = a.entry_id
      WHERE a.unlocked = 1 AND a.unlocked_at >= ? AND a.unlocked_at <= ? AND e.excluded = 0 ${pf} ${gf}`).get(from, to, ...pargs);
    const rarest = ach.n ? db.prepare(`SELECT a.name, a.rarity, a.grade, a.unlocked_at, g.title, g.id game_id FROM achievements a JOIN entries e ON e.id = a.entry_id JOIN games g ON g.id = e.game_id
      WHERE a.unlocked = 1 AND a.unlocked_at >= ? AND a.unlocked_at <= ? AND e.excluded = 0 AND a.rarity IS NOT NULL ${unnamed.size ? 'AND g.hidden = 0' : ''} ${pf} ${gf} ORDER BY a.rarity, a.unlocked_at DESC, a.id LIMIT 1`).get(from, to, ...pargs) || null : null;
    const varied = db.prepare(`SELECT p.day, COUNT(DISTINCT p.game_id) games FROM play_days p
      WHERE p.excluded = 0 AND p.estimated = 0 AND p.day >= ? AND p.day <= ? ${platform ? 'AND p.platform = ?' : ''} ${gameId ? 'AND p.game_id = ?' : ''} GROUP BY p.day ORDER BY games DESC, p.day DESC LIMIT 1`).get(fromDay, toDay, ...pargs) || null;
    return {
      new_games: { count: fresh.length, items: fresh.filter((g) => !unnamed.has(g.game_id)).slice(0, limit).map((g) => ({ game_id: g.game_id, title: g.title, cover_url: g.cover_url, first_day: g.first })) },
      achievements: { unlocked: ach.n, points: ach.points, games: ach.games, rarest },
      most_varied_day: varied && varied.games > 1 ? { day: varied.day, games: varied.games } : null,
    };
  });
}
