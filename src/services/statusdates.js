// =====================================================================
// When you started, beat, completed (100%) and dropped a game.
//
// A status says where a game stands now; these dates say when it got there. They are kept on the
// game (games.started_on, beaten_on, completed_on, dropped_on) as a local day, written as precisely
// as you know it: 'YYYY' (just the year), 'YYYY-MM' (a month) or 'YYYY-MM-DD' (a day). A game you
// beat back in 2004 needs no made-up day.
//
// Where a stored date comes from:
//  - you set it (the game page, PATCH /games/{id}/dates: a fix, previewed and undoable)
//  - you changed the status in Vestigo (marked it Beaten, Completed or Dropped) with play in the
//    last STAMP_DAYS: the day of that last play. With no recent play nothing is stored: a game you
//    finished long ago is asked about, never dated today
//  - an import that knows it (GameTrack's start / finish dates, Yamtrack's start / end dates, a
//    Vestigo export), only where the game has none yet
// A date is never guessed into storage. Clues (the first day you played, the day the last
// achievement unlocked, the last day you played) are shown beside an empty date as a hint you can
// take. Only one clue counts as a date when nothing is stored: a game marked Completed whose
// achievements are all unlocked was completed when the last one was (finishedIn).
// A date is history: it stays when the status moves on (a beaten game you replay was still
// beaten that year), until you clear it.
// =====================================================================
import { prepared } from '../util.js';
import { originalPlay } from './release-evidence.js';
import { libraryMemo } from './stats.js';
import { lastPlayOf } from './status.js';
import { entrySummaries, combineSummaries } from './achievements.js';

export const DATE_KINDS = ['started', 'beaten', 'completed', 'dropped'];
export const DATE_COL = { started: 'started_on', beaten: 'beaten_on', completed: 'completed_on', dropped: 'dropped_on' };
export const DATE_FIELDS = Object.values(DATE_COL);
/** The status that dates itself when you set it, and the date it fills. */
export const STATUS_DATE = { beaten: 'beaten_on', completed: 'completed_on', dropped: 'dropped_on' };
export const STAMP_DAYS = 30;
const EARLIEST_YEAR = 1950;
const DAY = 86_400_000;

const pad = (n) => String(n).padStart(2, '0');
/** The local day of a time, 'YYYY-MM-DD'. */
export const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/** Comparing two dates of any precision: only as far as both go ('2024' is not before '2024-03'). */
export function compareDates(a, b) {
  const n = Math.min(a.length, b.length);
  const x = a.slice(0, n); const y = b.slice(0, n);
  return x < y ? -1 : x > y ? 1 : 0;
}

export class DateError extends Error { constructor(message) { super(message); this.status = 400; } }

/**
 * A date as given ('2024', '2024-3', '2024-03-07', null / '' = no date), checked: a real day, not
 * before 1950, not after today. Returns 'YYYY' | 'YYYY-MM' | 'YYYY-MM-DD' | null.
 */
export function parseDate(v, { now = Date.now(), what = 'date' } = {}) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string') throw new DateError(`${what} must be a date like 2024, 2024-03 or 2024-03-07`);
  const m = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(v.trim());
  if (!m) throw new DateError(`${what} must be a date like 2024, 2024-03 or 2024-03-07`);
  const y = Number(m[1]); const mo = m[2] == null ? null : Number(m[2]); const d = m[3] == null ? null : Number(m[3]);
  if (y < EARLIEST_YEAR) throw new DateError(`${what}: ${y} is before video games`);
  if (mo != null && (mo < 1 || mo > 12)) throw new DateError(`${what}: there is no month ${mo}`);
  if (d != null) {
    const last = new Date(y, mo, 0).getDate();
    if (d < 1 || d > last) throw new DateError(`${what}: there is no ${y}-${pad(mo)}-${pad(d)}`);
  }
  const out = d != null ? `${y}-${pad(mo)}-${pad(d)}` : mo != null ? `${y}-${pad(mo)}` : String(y);
  if (compareDates(out, dayOf(now)) > 0) throw new DateError(`${what}: ${out} is in the future`);
  return out;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** A date in words, as precise as it is: 2004, March 2004, Mar 7, 2004. */
export function dateWords(on) {
  if (!on) return '';
  const [y, m, d] = on.split('-').map(Number);
  return d ? `${MONTHS[m - 1].slice(0, 3)} ${d}, ${y}` : m ? `${MONTHS[m - 1]} ${y}` : String(y);
}
/** "in 2004", "in March 2004", "on Mar 7, 2004". */
export const whenWords = (on) => `${on.length === 10 ? 'on' : 'in'} ${dateWords(on)}`;

const WORD = { started_on: 'You started it', beaten_on: 'You beat it', completed_on: 'You completed it (100%)', dropped_on: 'You dropped it' };
const NAME = { started_on: 'started', beaten_on: 'beaten', completed_on: 'completed', dropped_on: 'dropped' };
/** The order dates must keep: each pair [earlier, later]. */
const ORDER = [['started_on', 'beaten_on'], ['started_on', 'completed_on'], ['started_on', 'dropped_on'], ['beaten_on', 'completed_on']];

/** A game's dates ({ started_on, beaten_on, ... }) keep their order (ORDER): each earlier one on or before its later one. */
export function datesInOrder(d) {
  return ORDER.every(([a, b]) => !d[a] || !d[b] || compareDates(d[b], d[a]) >= 0);
}

/**
 * A change of dates checked against the game's other dates. body: { started_on?, beaten_on?,
 * completed_on?, dropped_on? } (null clears). Returns { set: { col: value }, dates: all four after }.
 */
export function checkDates(current, body, { now = Date.now() } = {}) {
  const set = {};
  for (const col of DATE_FIELDS) if (col in body) set[col] = parseDate(body[col], { now, what: NAME[col] });
  const dates = Object.fromEntries(DATE_FIELDS.map((c) => [c, c in set ? set[c] : current[c] ?? null]));
  for (const [a, b] of ORDER) {
    if (!dates[a] || !dates[b] || !(a in set || b in set)) continue;
    if (compareDates(dates[b], dates[a]) < 0) {
      throw new DateError(`${WORD[b]} ${whenWords(dates[b])}, before ${a === 'started_on' ? 'you started it' : 'you beat it'} (${dateWords(dates[a])}). ${b === 'completed_on' && a === 'beaten_on' ? '100% includes beating it, so it comes on or after that.' : 'Change one of them.'}`);
    }
  }
  return { set, dates };
}

/** Store a checked change (checkDates). True if anything changed. */
export function writeDates(db, gameId, set, { now = Date.now() } = {}) {
  const cols = Object.keys(set);
  if (!cols.length) return false;
  const r = db.prepare(`UPDATE games SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...cols.map((c) => set[c]), now, gameId);
  return r.changes > 0;
}

// A chart needs bounds for a remembered year. Its first or last plotted
// day isn't a date the user supplied. A play of another edition isn't
// evidence about this edition, even if both live on the same page.
function playPrecision(entries,day) {
  if (!entries.length) return day;
  let yearOnly = false;
  for (const e of entries) {
    if (!e.ext_id?.startsWith('playthrough:')) return day;
    const meta = JSON.parse(e.meta || '{}');
    if (originalPlay(meta)) continue;
    const m = JSON.parse(e.hist || '{}').manual;
    if (m ? !m.year_only : !Number.isInteger(meta.memory?.year)) return day;
    yearOnly = true;
  }
  return yearOnly ? day.slice(0,4) : null;
}
/** The day of a game's last play, or only its year when no more is known; null when play went on after the ending. */
export function lastPlayDate(db,gameId,last) {
  const rows = db.prepare('SELECT ext_id,meta,hist FROM entries WHERE game_id=? AND excluded=0 AND last_played_at=?').all(gameId,last);
  // If play continued after the ending, the last day does not tell us
  // when the story ended. Keep it available for the chart and last play.
  const usable = rows.filter(e=>!JSON.parse(e.meta || '{}').kept_playing);
  return rows.length && !usable.length ? null : playPrecision(usable,dayOf(last));
}

/**
 * You set a game's status in Vestigo: a status that dates itself (Beaten, Completed, Dropped)
 * gets the day of the last play when there was play in the last STAMP_DAYS and it has no date
 * yet. Returns the column it filled, or null.
 */
export function stampStatusDate(db, gameId, status, { now = Date.now() } = {}) {
  const col = STATUS_DATE[status];
  if (!col) return null;
  const g = db.prepare(`SELECT ${DATE_FIELDS.join(', ')} FROM games WHERE id = ?`).get(gameId);
  if (!g || g[col]) return null;
  const last = lastPlayOf(db, gameId, { counted: true });
  if (!last || last > now + DAY || now - last > STAMP_DAYS * DAY) return null;
  if (lastPlayDate(db,gameId,last)?.length !== 10) return null;
  const day = dayOf(Math.min(last, now));
  // (never against the game's other dates: a start you set after that play leaves it to you)
  try { checkDates(g, { [col]: day }, { now }); } catch { return null; }
  db.prepare(`UPDATE games SET ${col} = ? WHERE id = ?`).run(day, gameId);
  rememberStamp(db, gameId, col, day, now);
  return col;
}

// A stamp is the last play known when you set the status. Play often reaches Vestigo after that:
// you beat a game on the console, open Vestigo and mark it Beaten while the sync that brings that
// evening is still running (the iPhone syncs when it opens), or you log the time afterwards. The
// stamp is remembered for RESTAMP_DAYS (beside the Still playing? answers: key
// stamp:<game>:<column>:<day>, created_at the moment you set it); play that ended by that moment
// and arrives later moves the date up to its day. A date you set or changed since is never moved,
// nor one whose status you have changed since.
export const RESTAMP_DAYS = 14;
const STAMP_KEY = (gameId, col) => `stamp:${gameId}:${col}:`;

function rememberStamp(db, gameId, col, day, now) {
  db.prepare('DELETE FROM dismissed_duplicates WHERE key LIKE ?').run(`${STAMP_KEY(gameId, col)}%`);
  db.prepare('INSERT INTO dismissed_duplicates(key, created_at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET created_at = excluded.created_at').run(`${STAMP_KEY(gameId, col)}${day}`, now);
}

/**
 * Play that ended before you set a status, synced or logged after it: the date that status gave
 * moves up to that play's day (see RESTAMP_DAYS). Returns [{ game_id, col, from, to }].
 */
export function restampStatusDates(db, { now = Date.now(), gameIds = null } = {}) {
  const only = gameIds ? new Set([...gameIds].map(Number)) : null;
  const keys = db.prepare("SELECT key, created_at FROM dismissed_duplicates WHERE key LIKE 'stamp:%'").all()
    .filter((k) => !only || only.has(Number(k.key.split(':')[1])));
  if (!keys.length) return [];
  const drop = db.prepare('DELETE FROM dismissed_duplicates WHERE key = ?');
  const out = [];
  for (const { key, created_at: at } of keys) {
    const [, id, col, day] = key.split(':');
    const gameId = Number(id);
    const g = db.prepare(`SELECT status, ${DATE_FIELDS.join(', ')} FROM games WHERE id = ?`).get(gameId);
    // gone, changed by you, the status moved on, or too long ago: forgotten
    if (!g || g[col] !== day || STATUS_DATE[g.status] !== col || now - at > RESTAMP_DAYS * DAY) { drop.run(key); continue; }
    const last = lastPlayOf(db, gameId, { counted: true, before: at });
    if (!last) continue;
    const to = lastPlayDate(db,gameId,last);
    if (to?.length !== 10) continue;
    if (to <= day) continue;
    try { checkDates(g, { [col]: to }, { now }); } catch { continue; }
    db.prepare(`UPDATE games SET ${col} = ? WHERE id = ? AND ${col} = ?`).run(to, gameId, day);
    drop.run(key);
    db.prepare('INSERT INTO dismissed_duplicates(key, created_at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET created_at = excluded.created_at').run(`${STAMP_KEY(gameId, col)}${to}`, at);
    out.push({ game_id: gameId, col, from: day, to });
  }
  return out;
}

/**
 * The games you have finished, ever: marked Beaten or Completed now, or with a date you beat or
 * completed it (a date is history: a beaten game you replay, or put back in the backlog to play
 * again, was still finished). What every "finished" count goes by.
 */
export function everFinishedIds(db) {
  return new Set(db.prepare("SELECT id FROM games WHERE status IN ('beaten', 'completed') OR beaten_on IS NOT NULL OR completed_on IS NOT NULL").all().map((g) => g.id));
}
export const EVER_FINISHED_SQL = (a = 'g') => `(${a}.status IN ('beaten', 'completed') OR ${a}.beaten_on IS NOT NULL OR ${a}.completed_on IS NOT NULL)`;

/** An import knows these dates ({ started_on?, ... }): each fills only a date the game has none of. Returns how many it filled. */
export function fillDates(db, gameId, given, { now = Date.now() } = {}) {
  const g = prepared(db, `SELECT ${DATE_FIELDS.join(', ')} FROM games WHERE id = ?`).get(gameId);
  if (!g) return 0;
  const set = {};
  for (const col of DATE_FIELDS) {
    if (g[col] || given[col] == null || given[col] === '') continue;
    let v;
    try { v = parseDate(asDate(given[col]), { now }); } catch { continue; }
    if (v) set[col] = v;
  }
  // (a date that breaks the order with the others is left out, never forced in)
  for (const col of Object.keys(set)) {
    try { checkDates(g, { [col]: set[col] }, { now }); } catch { delete set[col]; continue; }
    g[col] = set[col];
  }
  if (!Object.keys(set).length) return 0;
  prepared(db, `UPDATE games SET ${Object.keys(set).map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), gameId);
  return Object.keys(set).length;
}

/** A date from a file: 'YYYY[-MM[-DD]]' as it is, a full timestamp or epoch ms as its local day. */
export function asDate(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && Number.isInteger(v) && v >= 1950 && v <= 2999) return String(v);
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? dayOf(v < 1e11 ? v * 1000 : v) : null;
  const s = String(v).trim();
  if (/^\d{4}(-\d{1,2}(-\d{1,2})?)?$/.test(s)) return s;
  // (a timestamp only: the browser's lenient parser reads "0" as 2000 and "May" as 2001)
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) return null;
  const t = Date.parse(s.replace(' ', 'T'));
  return Number.isFinite(t) ? dayOf(t) : null;
}

/** A first day of play from before tracking, only as exact as the copies played that day know it: 2016, 2016-05 or the day. */
export function firstPlayPrecision(db, gameId, day) {
  const entries=db.prepare(`SELECT DISTINCT e.ext_id,e.meta,e.hist FROM play_days d JOIN entries e ON e.id=d.entry_id
    WHERE d.game_id=? AND d.excluded=0 AND d.minutes>0 AND d.day=?`).all(gameId,day);
  return playPrecision(entries,day);
}

/**
 * A game's four dates, each { on: date | null, clue: { on, from } | null } (a clue: shown beside an
 * empty date, never stored). from: 'first_play' | 'last_play' | 'achievements'.
 */
export function gameDates(db, gameId, { summary = undefined } = {}) {
  const g = db.prepare(`SELECT status, ${DATE_FIELDS.join(', ')} FROM games WHERE id = ?`).get(gameId);
  if (!g) return null;
  const firstPlay = db.prepare('SELECT MIN(day) d, MIN(CASE WHEN estimated = 0 THEN day END) t FROM play_days WHERE game_id = ? AND excluded = 0 AND minutes > 0').get(gameId);
  const last = lastPlayOf(db, gameId, { counted: true });
  const ach = summary !== undefined ? summary : achSummary(db, gameId);
  let first = firstPlay?.d;
  if (first && first!==firstPlay.t) first = firstPlayPrecision(db, gameId, first);
  const on = last ? lastPlayDate(db,gameId,last) : null;
  const end = on ? {on,from:'last_play'} : null;
  const clue = {
    started_on: first ? { on:first, from:firstPlay.t === firstPlay.d ? 'first_play' : 'first_play_estimated' } : null,
    beaten_on: end,
    completed_on: ach?.completed && ach.completed_at ? { on: dayOf(ach.completed_at), from: 'achievements' } : end,
    dropped_on: end,
  };
  const out = {};
  for (const k of DATE_KINDS) {
    const col = DATE_COL[k];
    out[k] = { on: g[col] || null, clue: g[col] ? null : clue[col] };
  }
  // marked Completed with every achievement: that day counts (finishedIn) until you set one
  if (!out.completed.on && g.status === 'completed' && out.completed.clue?.from === 'achievements') out.completed.counted = true;
  return out;
}

function achSummary(db, gameId) {
  const entries = db.prepare('SELECT id, excluded, ach_v, ach_at, ach_total, meta FROM entries WHERE game_id = ? AND excluded = 0').all(gameId);
  if (!entries.length) return null;
  const s = entrySummaries(db, entries);
  return combineSummaries(entries.map((e) => s.get(e.id) ?? null));
}

/**
 * Games marked Completed with no date whose achievements are all unlocked (or the platinum earned), with the moment the
 * last one was: Map game id -> { game_id, title, cover_url, at }. Every page that counts finished games asks, so the copies'
 * lists are read together, once, and kept until the library changes.
 */
export function completedByAchievements(db) {
  return libraryMemo(db, 'completed-by-achievements', () => {
    const copies = new Map();
    for (const e of db.prepare(`SELECT e.id, e.game_id, e.ach_v, e.ach_total, e.meta FROM games g JOIN entries e ON e.game_id = g.id
      WHERE g.status = 'completed' AND g.completed_on IS NULL AND e.excluded = 0 ORDER BY e.id`).all()) {
      const list = copies.get(e.game_id);
      if (list) list.push(e); else copies.set(e.game_id, [e]);
    }
    const out = new Map();
    if (!copies.size) return out;
    const lists = entrySummaries(db, [...copies.values()].flat());
    for (const g of db.prepare("SELECT id, title, cover_url FROM games WHERE status = 'completed' AND completed_on IS NULL ORDER BY id").all()) {
      const s = combineSummaries((copies.get(g.id) || []).map((e) => lists.get(e.id) ?? null));
      if (s?.completed && s.completed_at) out.set(g.id, { game_id: g.id, title: g.title, cover_url: g.cover_url ?? null, at: s.completed_at });
    }
    return out;
  });
}

/**
 * The games beaten or completed (100%) in a span of days (inclusive, 'YYYY-MM-DD'). A date known
 * only to its year or month counts when that year or month falls in the span. A game marked
 * Completed with no date counts on the day its last achievement unlocked, when all of them are.
 * Returns [{ game_id, title, cover_url, kind: 'beaten' | 'completed', on, from: 'set' | 'achievements' }],
 * a game once per kind, oldest first.
 */
export function finishedIn(db, fromDay, toDay, reviewYears = null) {
  // (a year or a month counts when the span holds any of it)
  // Year in review also needs the other years with finishes, even without a timed
  // session. Gather them during this pass, including verified achievement dates.
  const cutoff = reviewYears ? '9999-12-31~' : `${toDay}~`;
  const inSpan = (d) => {
    if (!d) return false;
    if (reviewYears && /^\d{4}(?:-|$)/.test(d)) reviewYears.add(Number(d.slice(0, 4)));
    return compareDates(d, fromDay) >= 0 && compareDates(d, toDay) <= 0;
  };
  const out = [];
  const rows = db.prepare(`SELECT id, title, cover_url, status, beaten_on, completed_on FROM games
    WHERE (beaten_on IS NOT NULL AND beaten_on <= ?) OR (completed_on IS NOT NULL AND completed_on <= ?)`).all(cutoff, cutoff);
  for (const g of rows) {
    if (inSpan(g.beaten_on)) out.push({ game_id: g.id, title: g.title, cover_url: g.cover_url ?? null, kind: 'beaten', on: g.beaten_on, from: 'set' });
    if (inSpan(g.completed_on)) out.push({ game_id: g.id, title: g.title, cover_url: g.cover_url ?? null, kind: 'completed', on: g.completed_on, from: 'set' });
  }
  for (const { at, ...g } of completedByAchievements(db).values()) {
    const d = dayOf(at);
    if (inSpan(d)) out.push({ ...g, kind: 'completed', on: d, from: 'achievements' });
  }
  return out.sort((a, b) => a.on.localeCompare(b.on) || a.game_id - b.game_id || a.kind.localeCompare(b.kind));
}

/** Finished games (beaten or completed) that have no date: what Year in review cannot place. */
export function undatedFinished(db) {
  // (marked Completed with every achievement: it has a day, the last one's)
  const dated = completedByAchievements(db);
  return db.prepare("SELECT id FROM games WHERE status IN ('beaten', 'completed') AND beaten_on IS NULL AND completed_on IS NULL").all()
    .filter((g) => !dated.has(g.id)).length;
}

/** The words for each status, the one place they are defined (GET /statuses, the guide on every page that sets one). */
export const STATUS_GUIDE = [
  { id: 'backlog', label: 'Backlog', short: 'Want to play it, not started.', text: 'A game you have and mean to play. You haven’t really started it.' },
  { id: 'playing', label: 'Playing', short: 'Playing it now.', text: 'You are in the middle of it. A game marked Playing with no play for 90 days is asked about (“Still playing?”).' },
  { id: 'paused', label: 'Paused', short: 'Set aside for now, coming back.', text: 'Started, put down for a while, and you mean to pick it up again.' },
  { id: 'beaten', label: 'Beaten', short: 'Saw the ending.', text: 'You finished the main story or reached the credits (for a game with no story: its main goal). Side quests, collectibles and achievements can still be left.', date: 'beaten_on' },
  { id: 'completed', label: 'Completed (100%)', short: 'Did everything.', text: 'You did everything the game has to do: the story and what you count as the rest (side content, collectibles, a 100% save). Completed includes Beaten, so it comes on or after the day you beat it.', date: 'completed_on' },
  { id: 'dropped', label: 'Dropped', short: 'Stopped, not going back.', text: 'You stopped playing it and don’t plan to return. Its hours still count.', date: 'dropped_on' },
  { id: 'wishlist', label: 'Wishlist', short: 'Don’t have it yet.', text: 'A game you want but don’t own. A game with play on record is never a wish.' },
  { id: 'unset', label: 'No status', short: 'Nothing said.', text: 'You haven’t said. Most synced games start here.' },
];
export const GUIDE_NOTES = [
  { id: 'finished', text: 'Finished means Beaten or Completed: the Finished counts on Legends, series and Year in review add both, a game once.' },
  { id: 'achievements', text: 'Every achievement (a Platinum, 100% on a platform) is not the same as Completed. It is shown on its own, from the platform, with the day the last one unlocked. A game marked Completed with every achievement and no date of yours counts as completed on that day.' },
  { id: 'dates', text: 'Each status has a date: when you started, beat, completed or dropped it. Give a day, a month or just the year. Marking a game Beaten, Completed or Dropped right after you played it dates it to that last play; otherwise you are asked. Dates stay when the status moves on: a game you beat in 2019 and replay now was still beaten in 2019.' },
];
