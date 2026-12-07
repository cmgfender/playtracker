// Playthroughs: a time you played a game, typed by you ("PS2, at release, about 40 hours"). Each is
// a copy of its own (ext_id playthrough:...), so two of them never share dates (B1) and a session
// you log by hand never lands in one (B5). Its hours count like any copy's; its dates are yours and
// only you (or Undo) change them. When an account here could already hold the same play (the
// platform family reports it and has hours from before tracking), adding it is refused with an
// offer to date those hours instead, unless you say it was another play (separate).
import { familyOf } from './platforms.js';
import { HttpError } from '../util.js';
import { reinferMany } from './inference.js';
import { flushRollups } from './rollup.js';

const DAY = 86400000;
export const PLAYTHROUGH = 'playthrough:';
export const isPlaythrough = (e) => e && e.account_id == null && String(e.ext_id || '').startsWith(PLAYTHROUGH);

export { PLAYED_ON, playedOn } from './playedon.js';
import { playedOn } from './playedon.js';

const tracked = (e) => { const h = JSON.parse(e.hist || '{}'); return Math.min(h.tracking_start || e.first_seen_at, e.account_created_at || Infinity); };

/**
 * Check a playthrough against the accounts of the game; throws an HttpError when it cannot be added
 * as it is. `p` = { platform, start, end, minutes, separate }.
 */
export function checkPlaythrough(db, gameId, p) {
  const fam = familyOf(p.platform);
  const synced = db.prepare('SELECT e.*, a.name account_name, a.created_at account_created_at FROM entries e JOIN accounts a ON a.id = e.account_id WHERE e.game_id = ? AND e.excluded = 0').all(gameId)
    .filter((e) => familyOf(e.platform) === fam);
  // play after an account began tracking it is tracked (or was missed: a session, not a playthrough)
  const after = synced.find((e) => (p.end || p.start) && (p.end || p.start) > tracked(e));
  if (after) {
    throw new HttpError(400, `Vestigo has tracked ${after.account_name} since ${new Date(tracked(after)).toISOString().slice(0, 10)}, so play after that is already counted. Log a session for any it missed.`);
  }
  // the account's hours from before tracking may be this very play
  const holds = !p.separate && p.minutes > 0 ? synced.filter((e) => e.baseline_min > 0) : [];
  if (holds.length) {
    const e = holds.sort((a, b) => b.baseline_min - a.baseline_min)[0];
    const err = new HttpError(409, `${e.account_name} already counts ${Math.round(e.baseline_min / 60)}h from before tracking. If that is this play, date those hours instead; if it was another play, add it as a separate one.`);
    err.body = { code: 'same_play_possible', offer: { entry_id: e.id, account_name: e.account_name, minutes: e.baseline_min } };
    throw err;
  }
}

/** Read a playthrough from a request body (or a bulk row). Throws HttpError 400 on a bad one. */
export function readPlaythrough(db, gameId, b, { now = Date.now() } = {}) {
  const t = (v, name) => {
    if (v == null || v === '') return null;
    const x = typeof v === 'number' ? v : Date.parse(v);
    if (!Number.isFinite(x)) throw new HttpError(400, `${name} must be a date`);
    return x;
  };
  let start = t(b.first_played_at, 'first_played_at');
  let end = t(b.last_played_at, 'last_played_at');
  let coarse = b.coarse === true;
  if (b.year != null && !start && !end) {
    const y = Number(b.year);
    if (!Number.isInteger(y) || y < 1950 || y > new Date(now).getFullYear()) throw new HttpError(400, 'year must be a year, 1950 or later');
    start = new Date(y, 0, 1, 12).getTime(); end = Math.min(now, new Date(y, 11, 31, 20).getTime()); coarse = true;
  }
  if (b.at_release) {
    const rel = gameId ? db.prepare('SELECT release_date FROM game_meta WHERE game_id = ?').get(gameId)?.release_date : null;
    if (!rel) throw new HttpError(400, 'Vestigo does not know when this game came out: give the dates instead');
    const d = new Date(rel); d.setUTCMonth(d.getUTCMonth() + 3);
    start = rel; end = Math.min(now, d.getTime());
  }
  if (start && end && end < start) throw new HttpError(400, 'last_played_at must be after first_played_at');
  if ((start && start > now + DAY) || (end && end > now + DAY)) throw new HttpError(400, 'A playthrough is play you did: its dates cannot be in the future');
  const minutes = b.minutes == null || b.minutes === '' ? 0 : Number(b.minutes);
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 10_000_000) throw new HttpError(400, 'minutes must be a whole number, 0 or more');
  const on = playedOn(b.platform ?? b.played_on);
  return { ...on, start, end, coarse, minutes, separate: b.separate === true, status: typeof b.status === 'string' ? b.status : null };
}

/** Add a checked playthrough as a copy of the game; returns its entry id. */
export function insertPlaythrough(db, gameId, p, { now = Date.now(), settings, statuses = [] } = {}) {
  const title = db.prepare('SELECT title FROM games WHERE id = ?').get(gameId)?.title || 'Playthrough';
  const taken = db.prepare('SELECT 1 FROM entries WHERE platform = ? AND ext_id = ?');
  let ext = `${PLAYTHROUGH}${gameId}:${now}`;
  for (let i = 2; taken.get(p.platform, ext); i++) ext = `${PLAYTHROUGH}${gameId}:${now}:${i}`;
  const hist = { tracking_start: now, manual: { ...(p.start ? { start: p.start } : {}), ...(p.end ? { end: p.end } : {}), ...(p.coarse ? { coarse: true } : {}) } };
  if (!p.start && !p.end) delete hist.manual;
  const id = Number(db.prepare(`INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_played_at, last_played_at, first_seen_at, meta, hist)
      VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(gameId, p.platform, ext, title, p.minutes, p.minutes, p.start || null, p.end || p.start || null, now, JSON.stringify({ kind: 'playthrough', played_on: p.label }), JSON.stringify(hist)).lastInsertRowid);
  if (p.status && statuses.includes(p.status)) db.prepare("UPDATE games SET status = ?, updated_at = ? WHERE id = ? AND status = 'unset'").run(p.status, now, gameId);
  if (p.minutes > 0) { flushRollups(db); reinferMany(db, [id], { settings }); }
  flushRollups(db);
  return id;
}
