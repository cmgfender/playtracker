// The play timer: Start when you sit down, Stop when you are done, and the time becomes a session.
// For play no platform reports: a retro console, a board-side handheld, a friend's PlayStation. The
// server keeps it, not the browser, so it can start on one device and stop on another, and it runs on
// through a restart. One timer at a time: a person plays one game.
//
// It is one row of settings (play_timer), read from the database each time: a merge moves it to the
// game that stays, and nothing else keeps a copy.
import { HttpError } from '../util.js';
import { providers } from '../providers/index.js';
import { unmemoized } from './stats.js';

const KEY = 'play_timer';
const MIN = 60_000;
/** Stopped before this, nothing is saved: a tap by mistake is no session. */
export const SHORTEST_MS = MIN;
/** Left running this long it was probably forgotten: Stop asks how long you really played. */
export const FORGOTTEN_MS = 12 * 60 * MIN;
/** How long ago a timer may say it started. */
const EARLIEST_MS = FORGOTTEN_MS;

/** @typedef {{ id: string, game_id: number, game_created_at: number, title: string, started_at: number, paused_at: number | null, paused_ms: number }} Timer */

/** @returns {Timer | null} */
function read(db) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY);
  if (!row) return null;
  try {
    const t = JSON.parse(row.value);
    return t && typeof t.id === 'string' && Number.isFinite(t.started_at) ? t : null;
  } catch { return null; }
}

// no cached answer reads the timer: starting one keeps every page as quick as it was
function write(db, t) {
  unmemoized(db, db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(t)));
}
const clear = (db) => { unmemoized(db, db.prepare('DELETE FROM settings WHERE key = ?').run(KEY)); };

/** Time played so far: the clock since it started, less the pauses. Never negative (a clock set back). */
const playedMs = (t, now) => Math.max(0, (t.paused_at ?? now) - t.started_at - (t.paused_ms || 0));

/** The timer's game, or null once it was deleted (its number may belong to another game by now). */
const gameOf = (db, t) => db.prepare('SELECT id, title, cover_url, created_at FROM games WHERE id = ? AND created_at = ?').get(t.game_id, t.game_created_at) || null;

/** The linked accounts that already count this game's hours: a timer beside one counts them twice. */
export function countedBy(db, gameId) {
  return db.prepare(`SELECT DISTINCT a.id, a.platform, a.name FROM entries e JOIN accounts a ON a.id = e.account_id
    WHERE e.game_id = ? AND e.excluded = 0 AND a.enabled = 1 ORDER BY a.id`).all(gameId)
    .map((a) => ({ account_id: a.id, platform: a.platform, label: providers[a.platform]?.label || a.platform, name: a.name }));
}

/** What GET /timer answers: { running: false }, or the timer with its game and the time so far. */
export function timerState(db, now = Date.now()) {
  const t = read(db);
  if (!t) return { running: false };
  const g = gameOf(db, t);
  const ms = playedMs(t, now);
  return {
    running: true, id: t.id, paused: t.paused_at != null, started_at: t.started_at,
    seconds: Math.floor(ms / 1000), forgotten: ms > FORGOTTEN_MS,
    // null: the game was deleted since. The time is still here: Stop can save it to another game
    game: g && { id: g.id, title: g.title, cover_url: g.cover_url, created_at: g.created_at },
    title: g?.title ?? t.title,
  };
}

/** When it would have started had there been no pauses: the same moment for as long as it runs. Null while paused. */
export function timerSince(db) {
  const t = read(db);
  return t && t.paused_at == null ? t.started_at + (t.paused_ms || 0) : null;
}

/** Start on a game. startedAt: when you really sat down, up to 12 hours ago. */
export function startTimer(db, game, { startedAt = null, now = Date.now() } = {}) {
  const at = startedAt ?? now;
  if (at > now + MIN) throw new HttpError(400, 'A timer cannot start in the future');
  if (at < now - EARLIEST_MS) throw new HttpError(400, 'A timer can start up to 12 hours ago. Add the play with its times instead.');
  const t = read(db);
  if (t) {
    const g = gameOf(db, t);
    const err = new HttpError(409, `A timer is already running for ${g?.title ?? t.title}. Stop it first.`);
    err.body = { code: 'timer_running', timer: timerState(db, now) };
    throw err;
  }
  write(db, { id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`, game_id: game.id, game_created_at: game.created_at, title: game.title, started_at: Math.min(at, now), paused_at: null, paused_ms: 0 });
  return timerState(db, now);
}

/** The running timer; refused when `id` names one that was stopped since (another device did it). */
function running(db, id) {
  const t = read(db);
  if (!t || (id != null && id !== t.id)) {
    const err = new HttpError(409, t ? 'Another timer is running now. Check it before you change it.' : 'No timer is running. It may have been stopped on another device.');
    err.body = { code: t ? 'timer_changed' : 'no_timer' };
    throw err;
  }
  return t;
}

export function pauseTimer(db, id = null, now = Date.now()) {
  const t = running(db, id);
  if (t.paused_at == null) write(db, { ...t, paused_at: Math.max(now, t.started_at) });
  return timerState(db, now);
}

export function resumeTimer(db, id = null, now = Date.now()) {
  const t = running(db, id);
  if (t.paused_at != null) write(db, { ...t, paused_at: null, paused_ms: (t.paused_ms || 0) + Math.max(0, now - t.paused_at) });
  return timerState(db, now);
}

export function discardTimer(db, id = null) {
  running(db, id);
  clear(db);
  return { ok: true };
}

/**
 * The session a stopped timer makes: { timer, game, minutes, started_at, ended_at }, minutes null when
 * it ran under a minute. minutes: how long you say you played (a timer left running); it cannot be
 * more than the time since it started.
 */
export function timedPlay(db, { id = null, minutes = null, now = Date.now() } = {}) {
  const t = running(db, id);
  const ms = playedMs(t, now);
  const end = Math.max(t.started_at, t.paused_at ?? now);
  const out = { timer: t, game: gameOf(db, t), minutes: null, started_at: t.started_at, ended_at: end };
  if (minutes != null) {
    if (!Number.isInteger(minutes) || minutes < 1) throw new HttpError(400, 'minutes must be a whole number of 1 or more');
    if (minutes * MIN > Math.max(MIN, now - t.started_at)) throw new HttpError(400, 'That is longer than the time since the timer started');
    out.minutes = minutes;
    // fewer minutes than it ran: you stopped playing before you stopped the timer
    out.ended_at = Math.min(now, Math.max(t.started_at + minutes * MIN, Math.min(end, t.started_at + minutes * MIN + (t.paused_ms || 0))));
  } else {
    if (ms > FORGOTTEN_MS) {
      const err = new HttpError(409, `This timer ran for ${Math.floor(ms / 3_600_000)} hours. Say how long you played.`);
      err.body = { code: 'timer_forgotten', timer: timerState(db, now) };
      throw err;
    }
    if (ms >= SHORTEST_MS) out.minutes = Math.round(ms / MIN);
  }
  // Rounding up can need a few extra seconds. Keep them on the day the
  // timer started so a midnight start never becomes pre-release play.
  if (out.minutes != null && out.ended_at - out.minutes * MIN < t.started_at) {
    const midnight = new Date(t.started_at).setHours(0, 0, 0, 0);
    out.started_at = Math.max(midnight, out.ended_at - out.minutes * MIN);
    out.ended_at = out.started_at + out.minutes * MIN;
  }
  return out;
}

/** The timer is over (its session is saved, in the caller's transaction). */
export const finishTimer = (db) => clear(db);

// Remember only where this timer went. Undo must never restart a stopped
// timer, rewind its elapsed time, or move a newer timer on the same game.
export function timerTarget(db) {
  const t = read(db);
  return t && { timer_id: t.id, id: t.game_id, created_at: t.game_created_at };
}

export function reverseTimerMove(db, { before, after }) {
  const current = timerTarget(db);
  if (!current || current.timer_id !== after.timer_id) return;
  const restored = db.prepare('SELECT id, title, created_at FROM games WHERE id=? AND created_at=?')
    .get(before.id, before.created_at);
  if (restored) moveTimer(db, after, restored);
}

/** Games merged: a timer on the one that goes carries on at the one that stays. */
export function moveTimer(db, from, to) {
  const t = read(db);
  if (!t || t.game_id !== from.id || t.game_created_at !== from.created_at) return;
  write(db, { ...t, game_id: to.id, game_created_at: to.created_at, title: to.title });
}

/**
 * The timer as a row of "playing now" (Home's data, the widgets, the Apple TV), or null: paused,
 * forgotten, its game gone, or a platform already says the same game is being played.
 */
export function timerPlaying(db, live, now = Date.now()) {
  const s = timerState(db, now);
  if (!s.running || s.paused || s.forgotten || !s.game || live.some((p) => p.game_id === s.game.id)) return null;
  const e = db.prepare("SELECT platform FROM entries WHERE game_id = ? AND excluded = 0 ORDER BY platform = 'manual', playtime_min DESC LIMIT 1").get(s.game.id);
  return { source: 'timer', account_id: null, account_name: null, ext_id: null, presence_title: null, device: null, platform: e?.platform || 'manual',
    game_id: s.game.id, title: s.game.title, cover_url: s.game.cover_url, started_at: s.started_at, last_seen_at: now, minutes: Math.floor(s.seconds / 60) };
}
