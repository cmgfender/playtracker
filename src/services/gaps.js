// =====================================================================
// Days without a sync. The iPhone's on-device mode syncs when the app is opened and when iOS
// lets background refresh run, and live presence only runs while the app is open; a server that
// was off is the same. A platform then reports one lump of minutes for the whole gap, and
// nothing says which days they were played.
//
// The sync (sync.js, step G) never piles such a lump onto one day: the last sitting goes at the
// last-played time and the rest is spread evenly over the gap's days. Its sessions are marked
// sessions.basis = 'gap' and the lump is asked about: "Which days did you play?" (like GameTrack's
// split). The answer puts exactly those minutes on those days; "it's right" keeps the guess.
// Either way the mark goes and it is not asked again. Answers run as fixes (routes.js), so they
// can be previewed and undone.
//
// A lump holds one copy's estimates from a single report. Keys bind a review to those rows.
// =====================================================================

import { createHash } from 'node:crypto';
import { providers } from '../providers/index.js';
import { modelFor } from './model.js';
import { spreadByDay } from './stats.js';
import { knownLaunch, localDay, steamReleaseStart } from './release-evidence.js';

const MIN = 60_000;
const HOUR = 60 * MIN;

/** A window this long (a day and a quarter) spans more than one evening: a daily sync never is one. */
export const GAP_MS = 30 * HOUR;
/** Less than this over a gap is one sitting at the last-played time, not worth a question. */
export const GAP_ASK_MIN = 30;

export const isGap = (ws, we) => we - ws > GAP_MS;

const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const nextDay = (t) => { const d = new Date(startOfDay(t)); d.setDate(d.getDate() + 1); return d.getTime(); };
export const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function lumpRows(db, { gameId = null, entryId = null, syncId, created } = {}) {
  // (all of them: a scan of the table, cheaper than the kind index looking up every play row)
  // Older builds could leave a corrected, exact time in the review queue.
  // Old versions also left personal notes on rows a day answer would
  // delete. Only the two notes generated for estimated days can be replaced.
  const where = [
    "s.basis = 'gap'", "s.confidence IS NOT 'exact'", 'e.excluded = 0',
    "(s.note IS NULL OR s.note IN ('', 'Spread over the days since the last sync', 'Includes offline play reported on reconnect'))",
    gameId || entryId ? "s.kind = 'play'" : "+s.kind = 'play'"
  ];
  const args = [];
  if (gameId) { where.push('e.game_id = ?'); args.push(gameId); }
  if (entryId) { where.push('e.id = ?'); args.push(entryId); }
  // A question with a pruned sync record has a NULL sync_id. Omitting the
  // filter is only appropriate for the list, never for an individual answer.
  if (syncId !== undefined) { where.push('s.sync_id IS ?'); args.push(syncId); }
  if (created !== undefined) { where.push('s.created_at = ?'); args.push(created); }
  // one game or copy: from its entries to their sessions (indexed), never through every play session
  const from = gameId || entryId ? 'entries e CROSS JOIN sessions s ON s.entry_id = e.id' : 'sessions s JOIN entries e ON e.id = s.entry_id';
  return db.prepare(`SELECT s.*, e.game_id, e.platform, e.account_id, e.title AS copy_title, e.meta, e.hist, g.title, g.cover_url FROM ${from}
      JOIN games g ON g.id = e.game_id
      WHERE ${where.join(' AND ')} ORDER BY s.entry_id, s.sync_id, s.created_at, COALESCE(s.started_at, s.window_start), s.id`).all(...args);
}

/** The days of a lump and what each can hold: from the sync before the gap to its last play. */
function lumpOf(rows) {
  const s0 = rows[0];
  const copy = { platform:s0.platform, title:s0.copy_title, meta:s0.meta, hist:s0.hist };
  const release = knownLaunch(copy);
  const floor = release ? localDay(release.length === 4 ? release + '-01-01' : release)
    : copy.platform === 'steam' ? steamReleaseStart(copy) || 0 : 0;
  const from = Math.max(floor, Math.min(...rows.map((r) => r.window_start ?? r.started_at)));
  // the last sitting ends at the last-played time; without one the gap runs to the sync
  const pinned = rows.filter((r) => r.ended_at != null);
  const to = pinned.length ? Math.max(...pinned.map((r) => r.ended_at)) : Math.max(...rows.map((r) => r.window_end ?? r.ended_at));
  const perDay = new Map();
  for (const r of rows) {
    // where the guess put it: an exact sitting on its day, a spread part by its window's middle
    const t = r.ended_at != null ? r.ended_at - 1 : ((r.window_start ?? from) + (r.window_end ?? to)) / 2;
    const k = dayKey(Math.min(to, Math.max(from, t)));
    perDay.set(k, (perDay.get(k) || 0) + r.minutes);
  }
  const days = [];
  for (let d = startOfDay(from); d <= to; d = nextDay(d)) {
    const lo = Math.max(from, d); const hi = Math.min(to, nextDay(d));
    if (hi <= lo) continue;
    days.push({ day: dayKey(d), minutes: perDay.get(dayKey(d)) || 0, max: Math.min(1440, Math.floor((hi - lo) / MIN)), start: lo, end: hi });
  }
  // Cover art and a fresh account poll can change while a sheet is open.
  // Bind the preview to the copy, eligible rows and actual calendar bounds.
  const version = createHash('sha256').update(JSON.stringify([
    s0.account_id, s0.platform, s0.game_id, s0.title, s0.copy_title, days,
    rows.map(r=>[r.id,r.source,r.minutes,r.window_start,r.window_end,r.started_at,r.ended_at,
      r.confidence,r.device,r.note])
  ])).digest('hex');
  return {
    key: `gap:${s0.entry_id}:${s0.sync_id ?? ''}:${s0.created_at}:${version}`,
    entry_id: s0.entry_id, sync_id: s0.sync_id, game_id: s0.game_id, title: s0.title, cover_url: s0.cover_url ?? null, platform: s0.platform,
    minutes: rows.reduce((a, r) => a + r.minutes, 0), from, to, last_played_at: pinned.length ? to : null, days,
  };
}

/** A lump over a shorter gap than this (3 days and a half) is not asked about on Home (its game
 * page still offers it): opening the app every few days must not bring a question each time.
 * GameTrack asks from 4 days. */
export const ASK_MS = 84 * HOUR;

/** Lumps waiting for an answer, newest first (of one game with gameId; with all, short ones too).
 * A newer copy of an app's file (newer-file.js) can bring one for every game in it: those wait on
 * the game's page, never on Home. */
export function whichDays(db, { gameId = null, all = !!gameId } = {}) {
  const groups = new Map();
  for (const r of lumpRows(db, { gameId })) {
    if (!all && r.source === 'import') continue;
    // All rows written by one report share its timestamp even after sync pruning.
    const k = `${r.entry_id}:${r.sync_id ?? ''}:${r.created_at}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  return [...groups.values()].map(lumpOf).map(({ days, ...x }) => ({ ...x, days: days.map(({ day, minutes, max }) => ({ day, minutes, max })) }))
    .filter((x) => x.days.length && (all || x.to - x.from >= ASK_MS))
    .sort((a, b) => b.to - a.to);
}

export class AnswerError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

// A single Steam read can appear as a pinned launch plus an earlier
// window. Correct the report together, including estimates from older
// builds. Never group unrelated reads after the sync log was pruned.
export function steamDays(db, id) {
  const s = db.prepare(`SELECT s.*, e.platform, e.game_id, e.account_id, e.title copy_title,
    e.meta, e.hist, g.title FROM sessions s JOIN entries e ON e.id=s.entry_id
    JOIN games g ON g.id=e.game_id WHERE s.id=? AND e.platform='steam' AND e.excluded=0
    AND s.source='sync' AND s.kind='play' AND s.basis IS NULL AND s.confidence IN ('window','pinned')`).get(id);
  if (!s) return null;
  const rows = db.prepare(`SELECT * FROM sessions WHERE entry_id=? AND sync_id IS ? AND created_at=?
    ORDER BY COALESCE(started_at,window_start),id`).all(s.entry_id,s.sync_id,s.created_at);
  if (rows.length > 2 || rows.some(r => r.kind !== 'play' || r.source !== 'sync' || r.basis != null ||
      !['pinned','window'].includes(r.confidence) || !r.window_start || !r.window_end ||
      r.window_start >= r.window_end || r.window_end > s.created_at || r.minutes <= 0 ||
      r.device !== s.device || r.note === 'Includes offline play reported on reconnect' || r.note === 'The days you said' ||
      db.prepare('SELECT 1 FROM presence WHERE session_id=? LIMIT 1').get(r.id))) return null;
  const notes = rows.filter(r => r.note && r.note !== 'Earlier session before the last launch');
  if (notes.length > 1) return null;
  const from = Math.min(...rows.map(r => r.window_start));
  const to = Math.max(...rows.map(r => r.window_end));
  const midnight = nextDay(from);
  if (to - from > 28 * HOUR || midnight >= to || nextDay(midnight) < to) return null;
  const release = steamReleaseStart({ platform:s.platform, title:s.copy_title, meta:s.meta, hist:s.hist });
  if (release && from < release) return null;
  const minutes = rows.reduce((m,r) => m + r.minutes, 0);
  const first = Math.round(rows.reduce((m,r) => m + spreadByDay(r,from,midnight)
    .reduce((sum,part) => sum + part[1],0),0));
  const days = [[from,midnight,first],[midnight,to,minutes-first]].map(([start,end,m]) =>
    ({ day:dayKey(start), minutes:m, start, end, max:Math.floor((end-start)/MIN) }));
  if (days.some(d => d.max < 1) || days[0].max + days[1].max < minutes) return null;
  // A quick relaunch can push an evening past midnight even between
  // frequent checks. Offer dates only for a single estimate carrying
  // time on both days, with room for a different whole-minute answer.
  if (to - from < 20 * HOUR && (rows.length !== 1 ||
      days.some(d => d.minutes < 1 || d.minutes > d.max) ||
      days[0].max + days[1].max === minutes ||
      (s.started_at && s.started_at < from) || (s.ended_at && s.ended_at > to))) return null;
  // A correction on the other device, a new note or even a change of
  // calendar zone invalidates the preview, including the sibling row.
  const version = createHash('sha256').update(JSON.stringify([s.account_id,s.game_id,s.title,rows,days])).digest('hex');
  const lump = { key:`steam:${s.id}:${version}`, game_id:s.game_id, entry_id:s.entry_id,
    title:s.title, platform:s.platform, minutes, days, from, to, parts:rows.length };
  return { rows, lump, note:notes[0] || null };
}

function parseKey(key) {
  if (/^\d+:\d*$/.test(key)) throw new AnswerError(409, 'Reopen the day review to see the latest report.');
  const m = /^gap:(\d+):(\d*):(\d+):[a-f0-9]{64}$/.exec(String(key ?? ''));
  if (!m) throw new AnswerError(404, 'Nothing to answer with that key');
  return { entryId: Number(m[1]), syncId: m[2] === '' ? null : Number(m[2]), created: Number(m[3]) };
}

/** The lump `key` names, or a 404. */
export function lumpFor(db, key) {
  const steam = /^steam:(\d+):[0-9a-f]{64}$/.exec(key);
  if (steam) {
    const result = steamDays(db, Number(steam[1]));
    if (!result || result.lump.key !== key) throw new AnswerError(409, 'The Steam report changed. Reopen the session to check the days again.');
    return result;
  }
  const rows = lumpRows(db, parseKey(key));
  if (!rows.length) throw new AnswerError(404, 'Nothing to answer with that key (already answered?)');
  const lump = lumpOf(rows);
  if (!lump.days.length) throw new AnswerError(409, 'There are no available days for this play. Check the release in your library.');
  if (lump.key !== key) throw new AnswerError(409, 'The report changed. Reopen it to check the days before saving.');
  return { rows, lump, note:null };
}

/**
 * Answer "Which days did you play?": `days` { 'YYYY-MM-DD': minutes } that add up to the lump,
 * each a day of the gap and no more than its part of the gap holds; or answer 'keep'.
 */
export function answerWhichDays(db, key, { days = null, answer = null } = {}, { now = Date.now() } = {}) {
  const { rows, lump, note } = lumpFor(db, key);
  const daily = 'parts' in lump;
  if (answer != null && days != null) throw new AnswerError(400, 'Choose days or keep the estimate.');
  if (daily && answer != null) throw new AnswerError(400, 'Choose the days or cancel to leave them unchanged.');
  const ids = rows.map((r) => r.id);
  const inIds = `(${ids.map(() => '?').join(',')})`;
  if (answer === 'keep') {
    db.prepare(`UPDATE sessions SET basis = NULL WHERE id IN ${inIds}`).run(...ids);
    return { key: lump.key, answer: 'keep' };
  }
  if (!days || typeof days !== 'object' || Array.isArray(days)) throw new AnswerError(400, 'Send days: { "YYYY-MM-DD": minutes, ... } or answer: "keep"');
  const byDay = new Map(lump.days.map((d) => [d.day, d]));
  const given = [];
  for (const [k, v] of Object.entries(days)) {
    if (!DAY_RE.test(k)) throw new AnswerError(400, `${k} is not a day (YYYY-MM-DD)`);
    const m = v;
    if (!Number.isInteger(m) || m < 0) throw new AnswerError(400, `${k}: minutes must be a whole number, 0 or more`);
    const d = byDay.get(k);
    if (!d) throw new AnswerError(400, `${k} is not a day of this gap (${lump.days[0].day} to ${lump.days.at(-1).day})`);
    if (m > d.max) throw new AnswerError(400, `${k}: at most ${d.max} minutes fit in that day's part of the gap`);
    if (m > 0) given.push({ ...d, m });
  }
  const sum = given.reduce((a, d) => a + d.m, 0);
  if (sum !== lump.minutes) throw new AnswerError(400, `The days must add up to the ${lump.minutes} minutes the platform reported (they add up to ${sum})`);

  const s0 = rows[0];
  if (daily) {
    // A remembered date gives no evidence of the hour. Preserve the
    // report identity and a personal note once, even across two days.
    given.sort((a,b) => a.start - b.start);
    const target = note && given.find(d => d.day === dayKey(note.started_at ?? note.window_start));
    for (const [i,d] of given.entries()) {
      const text = d === (target || given[0]) ? note?.note ?? null : null;
      if (rows[i]) {
        db.prepare(`UPDATE sessions SET minutes=?,window_start=?,window_end=?,started_at=NULL,
          ended_at=NULL,confidence='window',basis='steam-day',note=? WHERE id=?`)
          .run(d.m,d.start,d.end-1,text,rows[i].id);
      } else {
        db.prepare(`INSERT INTO sessions(entry_id,sync_id,source,kind,minutes,window_start,window_end,
          confidence,basis,device,created_at,note) VALUES (?,?,'sync','play',?,?,?,'window','steam-day',?,?,?)`)
          .run(s0.entry_id,s0.sync_id,d.m,d.start,d.end-1,s0.device,s0.created_at,text);
      }
    }
    for (const extra of rows.slice(given.length)) db.prepare('DELETE FROM sessions WHERE id=?').run(extra.id);
    return { key:lump.key, days:Object.fromEntries(given.map(d => [d.day,d.m])) };
  }
  db.prepare(`UPDATE presence SET session_id = NULL WHERE session_id IN ${inIds}`).run(...ids);
  db.prepare(`DELETE FROM sessions WHERE id IN ${inIds}`).run(...ids);
  const ins = db.prepare(`INSERT INTO sessions(entry_id, sync_id, source, kind, minutes, window_start, window_end, started_at, ended_at, confidence, device, note, created_at)
      VALUES (?, ?, ?, 'play', ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const oneAtATime = modelFor(providers[s0.platform]).single_title;
  // (one game at a time: more minutes than the guess had there can reach back over another game's
  // sitting. The day is what you said; its clock is then not known)
  const taken = db.prepare(`SELECT 1 FROM sessions s JOIN entries e ON e.id = s.entry_id
      WHERE e.account_id = ? AND s.kind = 'play' AND s.started_at < ? AND s.ended_at > ? LIMIT 1`);
  const lastDay = lump.last_played_at ? dayKey(lump.last_played_at - 1) : null;
  for (const d of given) {
    // the last-played day keeps its real end time; other days are that day's part of the gap
    if (d.day === lastDay && lump.last_played_at - d.m * MIN >= d.start
        && !(oneAtATime && taken.get(s0.account_id, lump.last_played_at - MIN, lump.last_played_at - (d.m - 1) * MIN))) {
      const end = lump.last_played_at;
      ins.run(s0.entry_id, s0.sync_id, s0.source, d.m, end - d.m * MIN, end, end - d.m * MIN, end, 'pinned', s0.device, 'The days you said', now);
    } else {
      ins.run(s0.entry_id, s0.sync_id, s0.source, d.m, d.start, d.end - 1, null, null, 'window', s0.device, 'The days you said', now);
    }
  }
  return { key: lump.key, days: Object.fromEntries(given.map((d) => [d.day, d.m])) };
}
