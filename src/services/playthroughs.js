// Playthroughs: a time you played a game, typed by you ("PS2, at release, about 40 hours"). Each is
// a copy of its own (ext_id playthrough:...), so two of them never share dates (B1) and a session
// you log by hand never lands in one (B5). Its hours count like any copy's; its dates are yours and
// only you (or Undo) change them. When an account here could already hold the same play (the
// platform family reports it and has hours from before tracking), adding it is refused with an
// offer to date those hours instead, unless you say it was another play (separate).
import { randomUUID } from 'node:crypto';
import { fillDates, dayOf, STATUS_DATE } from './statusdates.js';
import { launchDay, localDay, copyRelease, calendarDay, launchPlayEnd } from './release-evidence.js';
import { familyOf } from './platforms.js';
import { HttpError, wholeMinutes, fmtMinutes as fmtMins } from '../util.js';
import { reinferMany } from './inference.js';
import { flushRollups } from './rollup.js';
import { assumedSql } from './assumed.js';

const DAY = 86400000;
export const PLAYTHROUGH = 'playthrough:';
export const isPlaythrough = (e) => e && e.account_id == null && String(e.ext_id || '').startsWith(PLAYTHROUGH);

export { PLAYED_ON, playedOn, playedOnList } from './playedon.js';
import { playedOn } from './playedon.js';
import { BRAND } from '../brand.js';

const tracked = (e) => { const h = JSON.parse(e.hist || '{}'); return Math.min(h.tracking_start || e.first_seen_at, e.account_created_at || Infinity); };

/**
 * Refuse play dated after an account here began tracking it: it is counted already. Returns the
 * game's account copies on the platform's family. Also asked when an added play changes console.
 */
export function checkTracked(db, gameId, p) {
  const fam = familyOf(p.platform);
  const synced = db.prepare('SELECT e.*, a.name account_name, a.created_at account_created_at FROM entries e JOIN accounts a ON a.id = e.account_id WHERE e.game_id = ? AND e.excluded = 0').all(gameId)
    .filter((e) => familyOf(e.platform) === fam);
  // play after an account began tracking it is tracked (or was missed: a session, not a playthrough)
  const after = synced.find((e) => (p.end || p.start) && (p.end || p.start) > tracked(e));
  if (after) {
    throw new HttpError(400, `${BRAND.name} has tracked ${after.account_name} since ${new Date(tracked(after)).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}, so play after that is already counted. If it missed some, add it day by day, with its hours.`);
  }
  return synced;
}

/**
 * Check a playthrough against the accounts of the game; throws an HttpError when it cannot be added
 * as it is. `p` = { platform, start, end, minutes, separate }.
 */
export function checkPlaythrough(db, gameId, p) {
  const synced = checkTracked(db, gameId, p);
  // the account's hours from before tracking may be this very play
  const holds = !p.separate && p.minutes > 0 ? synced.filter((e) => e.baseline_min > 0) : [];
  if (holds.length) {
    const e = holds.sort((a, b) => b.baseline_min - a.baseline_min)[0];
    const err = new HttpError(409, `${e.account_name} already counts ${fmtMins(e.baseline_min)} from before tracking. If that is this play, date those hours instead; if it was another play, add it as a separate one.`);
    err.body = { code: 'same_play_possible', offer: { entry_id: e.id, account_name: e.account_name, minutes: e.baseline_min } };
    throw err;
  }
}

/** Read a playthrough from a request body (or a bulk row). Throws HttpError 400 on a bad one. */
export function readPlaythrough(db, gameId, b, { now = Date.now() } = {}) {
  const t = (v, name) => {
    if (v == null || v === '') return null;
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
      const day = localDay(v);
      if (dayOf(day) !== v) throw new HttpError(400, name + ' must be a real calendar day');
      if (day > now) throw new HttpError(400, 'Choose today or an earlier date.');
      // A date without a clock time includes its last day. Use the next
      // local midnight so a DST change cannot move minutes to another day.
      if (name === 'last_played_at') {
        const next = new Date(day);
        next.setDate(next.getDate()+1);
        return Math.min(now,next.getTime()-1);
      }
      return day;
    }
    const x = typeof v === 'number' ? v : Date.parse(v);
    if (!Number.isFinite(x)) throw new HttpError(400, `${name} must be a date`);
    return x;
  };
  let start = t(b.first_played_at, 'first_played_at');
  let end = t(b.last_played_at, 'last_played_at');
  let coarse = b.coarse === true;
  let yearOnly = false;
  if (b.year != null && (start != null || end != null)) throw new HttpError(400, 'Choose a year or specific dates.');
  if (b.year != null) {
    yearOnly = true;
    const y = Number(b.year);
    if (!Number.isInteger(y) || y < 1950 || y > new Date(now).getFullYear()) throw new HttpError(400, 'year must be a year, 1950 or later');
    start = new Date(y, 0, 1, 12).getTime(); end = Math.min(now, new Date(y, 11, 31, 20).getTime()); coarse = true;
    // (on New Year's morning the year is a few hours old: it began at midnight)
    if (start > end) start = new Date(y, 0, 1).getTime();
  }
  if (b.at_release) {
    const game = gameId && db.prepare('SELECT g.title,m.release_date,m.name FROM games g LEFT JOIN game_meta m ON m.game_id=g.id WHERE g.id=?').get(gameId);
    const platform = playedOn(b.platform ?? b.played_on).platform;
    const raw = game && copyRelease({title:game.title,platform},game);
    const rel = raw && raw===game.release_date ? localDay(calendarDay(raw)) : raw;
    if (!rel) throw new HttpError(400, `${BRAND.name} does not know when this game came out: give the dates instead`);
    const d = new Date(rel); d.setMonth(d.getMonth() + 3);
    // (three months, or longer when the hours need it: 300 hours are not played in one season)
    start = rel; end = Math.min(now, launchPlayEnd(rel, Number(b.minutes) || 0, d.getTime()));
  }
  // ("26" typed for the year is the year 26: kept, the play stood there as "26")
  // (a bare "1950" or "1950-01" is midnight UTC, which in the Americas is still 1949)
  const first = Math.min(new Date(1950, 0, 1).getTime(), Date.UTC(1950, 0, 1));
  if ((start != null && start < first) || (end != null && end < first)) throw new HttpError(400, 'Check the year: play is dated 1950 or later.');
  if (start && end && end < start) throw new HttpError(400, 'last_played_at must be after first_played_at');
  if ((start && start > now + DAY) || (end && end > now + DAY)) throw new HttpError(400, 'A playthrough is play you did: its dates cannot be in the future');
  const minutes = b.minutes == null || b.minutes === '' ? 0 : wholeMinutes(b.minutes);
  if (minutes > 10_000_000) throw new HttpError(400, 'minutes must be a whole number, 0 or more');
  const on = playedOn(b.platform ?? b.played_on);
  if (b.kept_playing !== undefined && typeof b.kept_playing !== 'boolean') throw new HttpError(400,'Choose whether you kept playing after the ending.');
  if (b.kept_playing && !['beaten','completed'].includes(b.status)) throw new HttpError(400,'Choose Beat it to record play after the ending.');
  // "Today", said in the morning, comes as noon to 8 PM: what of a day is still to come is not play yet.
  if (start != null && start > now) start = new Date(now).setHours(0, 0, 0, 0);
  if (end != null && end > now) end = now;
  // Protect a year-only estimate on the ordinary Add a play path too.
  // Explicitly dated imports and plays of a different edition stay independent.
  if (yearOnly && b.release !== 'original' && !b.at_release) {
    const title = gameId ? db.prepare('SELECT title FROM games WHERE id=?').get(gameId)?.title : b.title;
    const release = title && launchDay(on.platform,title);
    // (many hours run on from a launch day, unless the play was finished that year and not played on)
    const held = b.status_year === b.year && !b.kept_playing;
    if (release && release.startsWith(b.year+'-')) { start = localDay(release); if (!held) end = Math.min(now, launchPlayEnd(start, minutes, end)); }
  }
  // what you typed, when the play came from your own words ("at release during the summer for 100 hours")
  const said = typeof b.said === 'string' && b.said.trim() ? b.said.trim().slice(0, 300) : null;
  return { ...on, start, end, coarse, minutes, said, ...(b.kept_playing ? { kept_playing:true } : {}), separate: b.separate === true, status: typeof b.status === 'string' ? b.status : null, year_only: yearOnly, keep_assumed: b.keep_assumed === true };
}

/** Add a checked playthrough as a copy of the game; returns its entry id. */
/** The day, month or year a play ended, as precisely as it was given. */
export function playEndDate(p) {
  const end = new Date(p.end || p.start);
  const start = p.start ? new Date(p.start) : null;
  const wholeYear = start && p.coarse && start.getFullYear() === end.getFullYear() && start.getMonth() === 0 && start.getDate() === 1 && (end.getMonth() === 11 && end.getDate() === 31);
  // (a year's play that began on a late launch day runs on into the next year: the year is the one given)
  if (p.year_only || wholeYear) return String((p.year_only && start ? start : end).getFullYear());
  const day = dayOf(end.getTime());
  return p.coarse ? day.slice(0, 7) : day;
}

export function insertPlaythrough(db, gameId, p, { now = Date.now(), settings, statuses = [], trackingStart = now, undated = false, playId = randomUUID() } = {}) {
  const title = db.prepare('SELECT title FROM games WHERE id = ?').get(gameId)?.title || 'Playthrough';
  const taken = db.prepare('SELECT 1 FROM entries WHERE platform = ? AND ext_id = ?');
  let ext = `${PLAYTHROUGH}${gameId}:${now}`;
  for (let i = 2; taken.get(p.platform, ext); i++) ext = `${PLAYTHROUGH}${gameId}:${now}:${i}`;
  const hist = { tracking_start: trackingStart, manual: { ...(p.start ? { start: p.start } : {}), ...(p.end ? { end: p.end } : {}), ...(p.coarse ? { coarse: true } : {}), ...(p.ack ? { ack: true } : {}) } };
  if (!p.start && !p.end) delete hist.manual;
  if (p.year_only && hist.manual) hist.manual.year_only = true;
  if (undated || p.undated) hist.mode = 'undated';
  const id = Number(db.prepare(`INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_played_at, last_played_at, first_seen_at, meta, hist)
      VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(gameId, p.platform, ext, title, p.minutes, p.minutes, p.start || null, p.end || p.start || null, now, JSON.stringify({ kind: 'playthrough', play_id: playId, played_on: p.label, ...(p.separate_system ? {separate_system:true} : {}), ...(p.memory ? { memory:p.memory } : {}), ...(p.kept_playing ? { kept_playing:true } : {}), ...(p.keep_assumed ? { keep_assumed: true } : {}), ...(p.said ? { said: p.said } : {}), ...(p.release ? { release: p.release } : {}) }), JSON.stringify(hist)).lastInsertRowid);
  // (a time you played it takes a game off the wish list: you had it. Its status, if you gave one, else none)
  if (p.status && statuses.includes(p.status) && p.status !== 'wishlist') db.prepare("UPDATE games SET status = ?, updated_at = ? WHERE id = ? AND status IN ('unset', 'wishlist')").run(p.status, now, gameId);
  db.prepare("UPDATE games SET status = 'unset', updated_at = ? WHERE id = ? AND status = 'wishlist'").run(now, gameId);
  // "beat it in 2004": the play's end dates it, as precisely as the play was given (a year, a
  // stretch spread evenly: its month, else its day), only where the game has no date of that kind
  // Playing on after the ending makes the last play a bad proxy for
  // the finish. The player can set the actual finish separately.
  const inferred = p.status_year === undefined && !p.kept_playing && (p.end || p.start || p.memory?.year);
  if (p.status && Object.hasOwn(STATUS_DATE,p.status) && (p.status_year || inferred)) {
    // (a remembered play that ran on past its year, or until a later one, ends in its last year)
    const year = p.status_year || (p.memory?.year ? (p.end ? new Date(p.end).getFullYear() : p.memory.year) : null);
    fillDates(db, gameId, { [STATUS_DATE[p.status]]: year ? String(year) : playEndDate(p) }, { now });
  }
  // hours you give replace the hours assumed from achievements (planAssumed skips a game with
  // hours by hand from now on): removed here, so they never count twice until the next sync.
  // keep_assumed: you say they were other play, and both count (planAssumed does not skip for it)
  if (p.minutes > 0 && !p.keep_assumed) db.prepare(`DELETE FROM entries WHERE game_id = ? AND ${assumedSql('entries')}`).run(gameId);
  if (p.minutes > 0) { flushRollups(db); reinferMany(db, [id], { settings }); }
  flushRollups(db);
  return id;
}

// ---------------------------------------------------------------------
// "Same play?" for a playthrough: an account here may count the same play in its hours from before
// tracking (a PS4 play you typed, then PSN connected with 52h). Both count until you answer, and
// you are asked once per account that could hold it. "Same": the account's total stands and your
// dates hold your hours of it (the playthrough keeps where and when, with no hours of its own).
// "Different plays": both keep counting, and you are not asked again about that account.
// ---------------------------------------------------------------------
const answersOf = (p) => JSON.parse(p.hist || '{}').same_play_answers || {};

/** Open questions: { playthrough_id, entry_id, game_id, title, played_on, account_name, typed_minutes, reported_minutes }. */
export function playthroughQuestions(db, { gameId = null } = {}) {
  const pts = db.prepare(`SELECT e.*, g.title game_title FROM entries e JOIN games g ON g.id = e.game_id
      WHERE e.account_id IS NULL AND e.ext_id LIKE 'playthrough:%' AND e.excluded = 0 AND e.playtime_min > 0 ${gameId ? 'AND e.game_id = ?' : ''} ORDER BY g.title, e.id`).all(...(gameId ? [gameId] : []));
  const accs = db.prepare('SELECT e.id, e.account_id, e.platform, e.baseline_min, e.playtime_min, a.name account_name FROM entries e JOIN accounts a ON a.id = e.account_id WHERE e.game_id = ? AND e.excluded = 0 AND e.baseline_min > 0');
  const out = [];
  for (const p of pts) {
    const answered = answersOf(p);
    for (const a of accs.all(p.game_id)) {
      if (familyOf(a.platform) !== familyOf(p.platform) || answered[a.id]) continue;
      out.push({ playthrough_id: p.id, entry_id: a.id, game_id: p.game_id, title: p.game_title, played_on: JSON.parse(p.meta || '{}').played_on || p.platform,
        account_name: a.account_name, typed_minutes: p.playtime_min, reported_minutes: a.baseline_min,
        version: JSON.stringify([p.game_id, p.id, p.platform, p.playtime_min, JSON.parse(p.hist || '{}').manual,
          a.id, a.account_id, a.platform, a.playtime_min, a.baseline_min]) });
    }
  }
  return out;
}

/** Answer one: same (the account counts it) or not. Returns { left_over_minutes } for "same". */
export function answerPlaythrough(db, ptId, entryId, same, { settings, expected } = {}) {
  const p = db.prepare('SELECT * FROM entries WHERE id = ?').get(ptId);
  const a = db.prepare('SELECT * FROM entries WHERE id = ?').get(entryId);
  if (!isPlaythrough(p)) throw new HttpError(404, 'Playthrough not found');
  if (!a || a.account_id == null || a.game_id !== p.game_id) throw new HttpError(404, 'That account copy is not this game\'s');
  // Another device may already have answered, or the copies may no longer
  // overlap. Apply the same eligibility rules as the list, inside the write.
  const question = playthroughQuestions(db, { gameId: p.game_id }).find(q => q.playthrough_id === ptId && q.entry_id === entryId);
  if (question && expected !== undefined && expected !== question.version) {
    throw new HttpError(409, 'The plays changed. Check the current hours and dates before choosing.');
  }
  if (!question) {
    throw new HttpError(409, 'These plays no longer need a decision. Refresh the game to see its current hours.');
  }
  const ph = JSON.parse(p.hist || '{}');
  ph.same_play_answers = { ...(ph.same_play_answers || {}), [a.id]: same ? 'same' : 'separate' };
  if (!same) {
    db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(ph), p.id);
    return { answer: 'separate', left_over_minutes: 0 };
  }
  const typed = p.playtime_min; const base = a.baseline_min;
  const kept = Math.min(typed, base);
  const m = ph.manual || {};
  // your dates hold your hours of the account's history; the rest runs from your end to tracking
  const ah = JSON.parse(a.hist || '{}');
  const ts = ah.tracking_start || a.first_seen_at;
  if (m.start && m.end && kept > 0 && m.end < ts) {
    const rest = base - kept;
    const restFrom = m.end + 86400000;
    ah.manual = { ...(ah.manual || {}), stretches: restFrom < ts - 86400000 ? [[m.start, m.end, kept], ...(rest > 0 ? [[restFrom, ts, rest]] : [])] : [[m.start, m.end, base]] };
  }
  db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(ah), a.id);
  ph.same_as = { entry_id: a.id, minutes: typed };
  db.prepare('UPDATE entries SET playtime_min = playtime_min - ?, baseline_min = 0, hist = ? WHERE id = ?').run(typed, JSON.stringify(ph), p.id);
  db.prepare("DELETE FROM sessions WHERE entry_id = ? AND source = 'inferred'").run(p.id);
  flushRollups(db);
  reinferMany(db, [a.id], { settings });
  flushRollups(db);
  return { answer: 'same', left_over_minutes: Math.max(0, typed - base) };
}
