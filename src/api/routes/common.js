// Helpers and API doc strings shared by the route files in this folder (src/api/routes.js lists them).
import { knownLaunch, originalPlay } from '../../services/release-evidence.js';
import { playedOn } from '../../services/playedon.js';
import { GAME_HISTORY, ENTRY_HISTORY } from '../../services/played.js';
import { memo } from '../../services/stats.js';
import { REVIEW_SCORE } from '../../services/steamreviews.js';
import { env } from '../../env.js';
import { providers } from '../../providers/index.js';
import { describeSchedule } from '../../services/schedule.js';
import { modelFor } from '../../services/model.js';
import { signInEnds } from '../../services/alerts.js';
import { DateError } from '../../services/statusdates.js';
import { HttpError, toTime } from '../../util.js';
import { assumedSql } from '../../services/assumed.js';
import { normalizeTitle } from '../../services/titles.js';
import { accountLabelSql } from '../../services/accountnames.js';

/** The statuses Vestigo may suggest (services/statussuggest.js). */
export const SUGGESTED = ['completed', 'playing', 'backlog'];

export const MIN = 60_000;
export const STATUSES = ['unset', 'backlog', 'playing', 'paused', 'completed', 'beaten', 'dropped', 'wishlist'];
/** How you have a game. No value means you have not said. */
export const HAVE = ['bought', 'subscription', 'borrowed', 'disc'];
export const HAVE_VIA_MAX = 60;
/**
 * `have` and `have_via` as sent ({ have?, have_via? }) -> the two values to store, or a 400.
 * Clearing how you have it clears from what; "from what" alone needs a way to have it.
 */
export function haveFields(b, cur = {}) {
  let have = cur.have ?? null; let via = cur.have_via ?? null;
  if ('have' in b) {
    if (b.have != null && b.have !== '' && !HAVE.includes(b.have)) throw new HttpError(400, `have must be one of ${HAVE.join(', ')}, or null`);
    // ("Game Pass" is no lender: another way to have it starts without the old "from what")
    if ((b.have || null) !== have && !('have_via' in b)) via = null;
    have = b.have || null;
  }
  if ('have_via' in b) {
    if (b.have_via != null && typeof b.have_via !== 'string') throw new HttpError(400, 'have_via must be text or null');
    via = (b.have_via || '').replace(/\s+/g, ' ').trim() || null;
    if (via && via.length > HAVE_VIA_MAX) throw new HttpError(400, `Keep it to ${HAVE_VIA_MAX} characters.`);
    if (via && !have) throw new HttpError(400, 'Say how you have the game first.');
  }
  if (!have) via = null;
  return { have, have_via: via };
}

export function mask(v) {
  const s = String(v ?? '');
  if (!s) return '';
  return s.length <= 6 ? '••••••' : `••••••${s.slice(-4)}`;
}

export function publicAccount(a, sync) {
  const waiting = !!sync.waitingForSignIn?.(a);
  const p = providers[a.platform];
  const config = {};
  for (const [k, v] of Object.entries(a.config)) {
    const f = p?.fields.find((x) => x.key === k);
    config[k] = f?.type === 'password' ? mask(v) : v;
  }
  return {
    id: a.id, platform: a.platform, name: a.name, enabled: a.enabled, config,
    schedule: a.schedule, schedule_label: describeSchedule(sync.scheduleFor(a)),
    last_sync_at: a.last_sync_at, next_sync_at: waiting ? null : a.next_sync_at,
    last_status: waiting ? 'waiting' : a.last_status, last_error: waiting ? null : a.last_error,
    syncing: sync.isRunning(a.id), push: !!p?.push, ...(p?.helper ? { helper: p.helper } : {}), created_at: a.created_at,
    games: a.games ?? undefined, minutes: a.minutes ?? undefined,
    presence: p?.presence || p?.push ? { enabled: sync.presenceEnabled(a), interval_sec: p.profile?.presence?.interval_sec || null, ...(sync.presenceInfo(a.id) || {}) } : null,
    api_usage_hour: sync.usage(a.id),
    // what the API itself last reported about the quota (shared with anything else using the key)
    api_quota: sync.quota?.get(a.id) ? { ...sync.quota.get(a.id) } : null,
    hourly_limit: p?.hourlyLimit ? p.hourlyLimit(a) : null,
    // outlines of platform responses that had no playtime (diagnostics)
    missing_minutes_samples: a.state?.missing_minutes_samples || undefined,
    activity_history: a.state?.activity ? (({ token, ...x }) => ({ ...x, more: !!token }))(a.state.activity) : undefined,
    history_model: p ? modelFor(p, a).describe() : null,
    profile: a.state?.persona ? { name: a.state.persona, avatar: a.state.avatar, account_created_at: a.state.account_created_at || null } : null,
    // Steam's "Game details" is not public: hours arrive, achievements do not
    achievements_private: !!a.state?.ach_private || undefined,
    // problem: the platform turned the saved sign-in or key down (the last sync failed on it: sign in
    // again in the account's form); expires_at: when a sign-in Vestigo keeps renewing runs out for
    // good (PlayStation's, about two months after the token was pasted), so it can be renewed before
    sign_in: { ...(waiting ? { waiting: true } : {}), problem: !waiting && a.last_status === 'error' && !!sync.signInProblem?.(a.id), expires_at: signInEnds(a) },
  };
}

/** Where sign-in links handed out wait for their pasted answer (an hour at most): private settings. */
export function signInStore(settings) {
  return { get: () => settings.get('nintendo_sign_ins') || {}, set: (v) => settings.set({ nintendo_sign_ins: v }) };
}

export { signInEnds };

// response shapes documented in the OpenAPI document (`returns`), shared by the routes carrying them
export const ACH_SUMMARY_DOC = '{ total, unlocked, percent (0-100, floored to 0.1), points, points_total (Xbox gamerscore; null elsewhere), '
  + 'grades ({ platinum, gold, silver, bronze } unlocked; PlayStation, null elsewhere), last_unlocked_at, completed (everything unlocked, or the PlayStation platinum), '
  + 'completed_at, fetched_at (when the platform was last read) } | null (never read, or not a platform title)';
export const ACH_ITEM_DOC = '{ id (platform id: Steam apiname, Xbox achievement id, PlayStation "<npCommunicationId>:<trophyId>"; unique per entry), entry_id, platform, name, description, '
  + 'icon_url, icon_locked_url, unlocked, unlocked_at (null: locked, or the platform has no time), rarity (% of players), points (Xbox gamerscore), '
  + 'grade (PlayStation bronze|silver|gold|platinum), hidden, group (PlayStation trophy group) }';
export const SESSION_ACH_DOC = 'achievements: { count, items: [{ id, entry_id, name, icon_url, rarity, points, grade, unlocked_at }] } - the unlocks that belong to the session (by time; see GET /games/{id}/achievements)';
export const SESSION_DOC = '{ id, game_id, entry_id, title, cover_url, platform, account_id, account_name, account_label (the name where the platform has several accounts, else null), source, kind, minutes, window_start, window_end, started_at, ended_at, precise, confidence, device, note, sync_id, created_at, basis (tracked|imported|confirmed|anchored|estimated; null for undated history), '
  + `${SESSION_ACH_DOC} }`;

export const ESTIMATES = new Set(['include', 'exclude', 'only']);
/** `hidden=unnamed`: for what is shown to others, as Year in review: hidden games count in the figures and are not named. */
export const namedParam = (q) => q.hidden === 'unnamed';
export const HIDDEN_Q = 'unnamed = hidden games count in the figures and are not named';
export const estimatesParam = (q, settings) => (ESTIMATES.has(q.estimates) ? q.estimates : settings.get('stats_estimates') || 'include');

// An explicit Sync now still works for a platform with scheduled checks
// disabled. A custom tracker's updates all come from the sender.
export function requireReportAccount(account) {
  if (!account) throw new HttpError(404, 'Account not found');
  if (providers[account.platform]?.push && !account.enabled) {
    throw new HttpError(409, 'This tracker is paused. Resume it in Accounts, then send the latest totals again.');
  }
}

/** A pasted sign-in without what came along with it (a label, the text around it), as the platform reads it. */
export const cleanFields = (platform, config) => providers[platform]?.cleanConfig?.(config) ?? config;

export function requireFields(platform, config) {
  const p = providers[platform];
  if (!p) throw new HttpError(400, `Unknown platform "${platform}". Use one of: ${Object.keys(providers).join(', ')}`);
  for (const f of p.fields.filter(x => x.type === 'password')) {
    const value = config[f.key];
    if (value != null && (typeof value !== 'string' || value.includes('••'))) {
      throw new HttpError(400, 'Paste a new ' + f.label + ' without the hidden characters.', { field: f.key });
    }
  }
  if (platform === 'nintendo' && config.sign_in_link?.trim() && config.session_token?.trim()) {
    throw new HttpError(400, 'Use one Nintendo sign-in method. Clear either the link or the session token.');
  }
  const missing = p.fields.filter((f) => f.required && !String(config[f.key] ?? '').trim());
  if (missing.length) throw new HttpError(400, `Missing: ${missing.map((f) => f.label).join(', ')}`, { field: missing[0].key });
  const problem = p.checkConfig?.(config);
  if (problem) throw new HttpError(400, problem.message, { field: problem.field });
}

// A second client can delete the last game and add another while a sheet is
// open. SQLite can then reuse its integer ID. Check the selection on both
// preview and commit. Old API clients that only send game_id keep working.
export function checkSelectedGame(db, id, expected) {
  if (expected === undefined) return;
  const row = db.prepare('SELECT title, created_at FROM games WHERE id = ?').get(id);
  if (!row || !expected || expected.title !== row.title ||
      (expected.created_at !== undefined && expected.created_at !== row.created_at)) {
    throw new HttpError(409, 'This game changed or was removed. Pick it again before saving.', { code: 'game_changed' });
  }
}

// A release hint helps people choose a copy. It never sets play dates.
export function editionInfo(rows, meta) {
  const entries=rows.some(e=>!e.excluded) ? rows.filter(e=>!e.excluded) : rows;
  const years=new Set(), accounts=new Set();
  let original=false;
  for (const e of entries) {
    const data=JSON.parse(e.meta || '{}');
    original ||= originalPlay(data);
    const launch=knownLaunch(e);
    const year=Number(launch?.slice(0,4));
    if (Number.isInteger(year) && year>=1900 && year<2200) years.add(year);
    if (e.account_name) accounts.add(e.account_name);
  }
  // Only show a catalogue match that someone chose. Keep the source visible.
  const listed=meta?.locked && meta.igdb_id && meta.release_date>0 && !years.size && !original
    ? new Date(meta.release_date).getUTCFullYear() : null;
  if (listed>=1900 && listed<2200) years.add(listed);
  return {years:[...years].sort(),catalog:!!listed && years.has(listed),accounts:[...accounts]};
}

export function gameRow(g) {
  return {
    id: g.id, title: g.title, cover_url: g.cover_url, status: g.status, rating: g.rating, notes: g.notes,
    favorite: !!g.favorite, hidden: !!g.hidden, merge_locked: !!g.merge_locked,
    have: g.have || null, have_via: g.have ? g.have_via || null : null,
    // what you paid for it, in your currency (null: not said)
    paid: g.paid == null ? null : g.paid / 100,
    played: !!g.is_played, minutes: g.minutes ?? 0, recent_minutes: g.recent_minutes ?? 0,
    ...(g.excluded_minutes ? { excluded_minutes: g.excluded_minutes } : {}),
    // A manual entry is where future sessions are logged. Keep that source
    // for filters, but also expose the system its owner actually selected.
    ...(g.entry_count === 1 && typeof g.manual_system === 'string' && g.manual_system.trim()
      ? { manual_system: playedOn(g.manual_system).label } : {}),
    platforms: g.platforms ? String(g.platforms).split(',').filter(Boolean) : [],
    entry_count: g.entry_count ?? 0, is_played: !!g.is_played,
    last_played_at: Math.max(g.last_played_entry || 0, g.last_session || 0) || null,
    created_at: g.created_at, updated_at: g.updated_at,
  };
}
/** A date error as the API answers it (400, the plain sentence). */
export const dateHttp = (fn) => { try { return fn(); } catch (e) { if (e instanceof DateError) throw new HttpError(400, e.message); throw e; } };

// Library listing: per-game aggregates come from the (indexed) entries table and the
// per-day rollup, never from scanning sessions, so it stays fast for huge libraries.
export const RECENT_DAYS = 14;
export function recentFromDay() {
  const d = new Date(); d.setDate(d.getDate() - (RECENT_DAYS - 1)); // calendar days (DST-safe)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** How many copies of a game there are, of the entries e of one game: the hours assumed for a copy (assumed.js) are none of their own. */
export const COPIES = `MAX(1, SUM(NOT ${assumedSql('e')}))`;
export const IS_PLAYED = `(agg.played_entry OR ${GAME_HISTORY})`;
// A title-wide completion alone cannot tell us which of several copies was played.
const playedSQL = (source) => (source
  ? `(agg.played_entry OR (${GAME_HISTORY} AND NOT EXISTS
        (SELECT 1 FROM entries x WHERE x.game_id=g.id AND x.id NOT IN selected)))`
  : IS_PLAYED);
// Keep the original list contract for unfiltered pages and older clients.
// A source filter selects entry IDs once, before summing, sorting or paging.
// Only literal SQL from the route is used here. All filter values are bound.
// `of`: only the games of a JSON list of ids, named twice (after the source's values, and after the day).
// (estimated is named so that the index by day is searched for these days, not read through)
export function gameListSQL(source = '', { of = false } = {}) {
  const selected = source ? `selected AS (SELECT id FROM entries WHERE ${source}),` : '';
  const played = playedSQL(source);
  return `WITH ${selected} agg AS (
    SELECT game_id,
      COALESCE(SUM(CASE WHEN excluded = 0 THEN playtime_min END), 0) minutes,
      SUM(CASE WHEN excluded=1 THEN playtime_min ELSE 0 END) excluded_minutes,
      GROUP_CONCAT(DISTINCT platform) platforms,
      MAX(CASE WHEN platform = 'manual' THEN CASE WHEN json_valid(meta) THEN json_extract(meta, '$.played_on') END END) manual_system,
      ${COPIES} entry_count,
      MAX(${ENTRY_HISTORY}) played_entry,
      MAX(CASE WHEN excluded = 0 THEN COALESCE(last_played_at, 0) ELSE 0 END) last_played_entry,
      MAX(CASE WHEN excluded = 0 THEN COALESCE(last_session_at, 0) ELSE 0 END) last_session
    FROM entries e WHERE ${source ? 'e.id IN selected' : '1'} ${of ? 'AND e.game_id IN (SELECT value FROM json_each(?))' : ''} GROUP BY game_id),
  rec AS (
    SELECT game_id, SUM(minutes) recent_minutes FROM play_days WHERE excluded = 0 AND estimated IN (0, 1) AND day >= ?
      ${source ? 'AND entry_id IN selected' : ''} ${of ? 'AND game_id IN (SELECT value FROM json_each(?))' : ''} GROUP BY game_id)
  SELECT g.*, ${played} is_played, agg.minutes, agg.excluded_minutes, agg.platforms, agg.manual_system, agg.entry_count, agg.last_played_entry, agg.last_session, COALESCE(rec.recent_minutes, 0) recent_minutes
  FROM games g JOIN agg ON agg.game_id = g.id LEFT JOIN rec ON rec.game_id = g.id`;
}
export const GAME_LIST = gameListSQL();

/**
 * The same games, the same values asked for in the same places, with only what a list is counted and put in
 * order by: g.id, minutes and recent_minutes. A page of a big library is told apart by this, and the rest
 * (names of systems, what each copy says of its play) is read for the games on the page alone.
 * needs: the conditions and the order it is for. What they do not name is not worked out.
 */
export function gameOrderSQL(source, needs, { title = false } = {}) {
  const played = /\b(played_entry|is_played)\b/.test(needs);
  const recent = /\brecent_minutes\b/.test(needs);
  return `WITH ${source ? `selected AS (SELECT id FROM entries WHERE ${source}),` : ''} agg AS (
    SELECT game_id,
      COALESCE(SUM(CASE WHEN excluded = 0 THEN playtime_min END), 0) minutes,
      ${/\bentry_count\b/.test(needs) ? `${COPIES} entry_count,` : ''}
      ${played ? `MAX(${ENTRY_HISTORY}) played_entry,` : ''}
      MAX(CASE WHEN excluded = 0 THEN COALESCE(last_played_at, 0) ELSE 0 END) last_played_entry,
      MAX(CASE WHEN excluded = 0 THEN COALESCE(last_session_at, 0) ELSE 0 END) last_session
    FROM entries e ${source ? 'WHERE e.id IN selected' : ''} GROUP BY game_id),
  rec AS (${recent ? `
    SELECT game_id, SUM(minutes) recent_minutes FROM play_days WHERE excluded = 0 AND estimated IN (0, 1) AND day >= ?
      ${source ? 'AND entry_id IN selected' : ''} GROUP BY game_id` : 'SELECT 0 game_id, 0 recent_minutes WHERE ? IS NULL'})
  SELECT g.id, ${title ? 'g.title,' : ''} agg.minutes, ${played ? `${playedSQL(source)} is_played,` : ''} COALESCE(rec.recent_minutes, 0) recent_minutes
  FROM games g JOIN agg ON agg.game_id = g.id LEFT JOIN rec ON rec.game_id = g.id`;
}

/** The rows of these games, as a list shows them, in the order of `ids`. source: only these copies of them, with its values. */
export function gamesOf(db, ids, source = '', values = []) {
  const list = JSON.stringify(ids);
  const rows = new Map(db.prepare(gameListSQL(source, { of: true })).all(...values, list, recentFromDay(), list).map((g) => [g.id, gameRow(g)]));
  return ids.map((id) => rows.get(id));
}

/** The dozen games played in the last two weeks, the latest first (kept until the next write). */
export const playingLately = (db) => memo(db, `now-playing:${recentFromDay()}`, () => {
  const where = 'WHERE rec.recent_minutes > 0 AND g.hidden = 0';
  return gamesOf(db, db.prepare(`${gameOrderSQL('', where)} ${where} ORDER BY agg.last_session DESC, g.id LIMIT 12`).all(recentFromDay()).map((g) => g.id));
});

const LAST_PLAY = 'MAX(agg.last_session, agg.last_played_entry)';
const FINISHED_ON = 'COALESCE(g.beaten_on, g.completed_on)';
const metaField = (field) => `(SELECT ${field} FROM game_meta WHERE game_id = g.id)`;
export const GAME_SORTS = {
  recent: `${LAST_PLAY} DESC, agg.minutes DESC, g.id`,
  playtime: 'agg.minutes DESC, g.id', title: 'g.title COLLATE NOCASE ASC, g.id', added: 'g.created_at DESC, g.id',
  rating: 'COALESCE(g.rating, -1) DESC, agg.minutes DESC, g.id', trending: 'recent_minutes DESC, agg.minutes DESC, g.id',
  reviews: `${REVIEW_SCORE} IS NULL, ${REVIEW_SCORE} DESC, g.id`,
  released: `${metaField('release_date')} IS NULL, ${metaField('release_date')} DESC, g.id`,
  finished: `${FINISHED_ON} IS NULL, ${FINISHED_ON} DESC, ${LAST_PLAY} DESC, g.id`,
  igdb: `${metaField('rating')} IS NULL, ${metaField('rating')} DESC, g.id`,
};
/** The same sorts the other way round. A game without the thing they go by still comes last. */
export const GAME_SORTS_REVERSED = {
  recent: `${LAST_PLAY} = 0, ${LAST_PLAY}, agg.minutes DESC, g.id`,
  playtime: 'agg.minutes = 0, agg.minutes, g.id', title: 'g.title COLLATE NOCASE DESC, g.id', added: 'g.created_at, g.id',
  rating: 'g.rating IS NULL, g.rating, agg.minutes DESC, g.id', trending: 'recent_minutes = 0, recent_minutes, g.id',
  released: `${metaField('release_date')} IS NULL, ${metaField('release_date')}, g.id`,
  finished: `${FINISHED_ON} IS NULL, ${FINISHED_ON}, ${LAST_PLAY} DESC, g.id`,
  igdb: `${metaField('rating')} IS NULL, ${metaField('rating')}, g.id`,
  reviews: `${REVIEW_SCORE} IS NULL, ${REVIEW_SCORE}, g.id`,
};

export function sessionRow(s) {
  return {
    id: s.id, game_id: s.game_id, entry_id: s.entry_id, title: s.title, cover_url: s.cover_url, platform: s.platform,
    account_id: s.account_id, account_name: s.account_name, account_label: s.account_label ?? null, source: s.source, kind: s.kind, minutes: s.minutes,
    window_start: s.window_start, window_end: s.window_end, started_at: s.started_at, ended_at: s.ended_at,
    ...(s.basis === 'steam-day' && !s.started_at ? { day_confirmed: true } : {}),
    precise: !!(s.started_at && s.ended_at), confidence: s.confidence || (s.started_at && s.ended_at ? 'pinned' : s.kind === 'play' ? 'window' : null),
    device: s.device || null, note: s.note, sync_id: s.sync_id, created_at: s.created_at,
    // what it rests on: tracked | imported (play), confirmed | anchored | estimated (estimate), null otherwise
    basis: s.kind === 'play' ? (s.source === 'import' ? 'imported' : 'tracked') : s.kind === 'estimate' ? (s.basis || 'estimated') : null,
  };
}

// Only edit-capable reads need the copy identity. Keep private columns out
// of sessionRow and skip metadata extraction on ordinary history reads.
const sessionSelect = (extra) => `SELECT s.*, e.game_id, e.platform, e.account_id, a.name account_name, ${accountLabelSql('a')} account_label, g.title, g.cover_url${extra}
  FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id LEFT JOIN accounts a ON a.id = e.account_id`;
export const SESSION_SELECT = sessionSelect('');
export const VERSIONED_SESSION_SELECT = sessionSelect(`,
    g.created_at game_created_at, a.created_at account_created_at, e.first_seen_at, e.ext_id, e.excluded,
    CASE WHEN e.account_id IS NULL AND json_valid(e.meta) THEN json_extract(e.meta, '$.played_on') END played_on`);

/** tag=a|b: the items, with "\\|" and "\\\\" inside a name standing for | and \\ (names are free text). */
export function splitTags(v) {
  const out = []; let cur = '';
  const s = String(v || '');
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && i + 1 < s.length) cur += s[++i];
    else if (s[i] === '|') { out.push(cur); cur = ''; } else cur += s[i];
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

// strict booleans (as in settings and imports): "false" or "0" must never read as true
export const flag = (v) => (v === true || v === 'true' || v === 1 || v === '1' ? 1 : 0);
// A lifetime total above this is a mistake (seconds or a timestamp sent as minutes), and one past
// 2^53 could not be read back at all: every page reading the entry would fail from then on.
export const MAX_PLAYTIME_MIN = 100 * 366 * 1440; // a hundred years
// search text for `LIKE ? ESCAPE '\'`: % and _ are literal characters, not wildcards
export const likeText = (s) => `%${String(s).replace(/[\\%_]/g, '\\$&')}%`;
/**
 * A game's title holds these words, as { sql, args }: also with spaces and marks left out on both sides, so "majoras"
 * finds "Majora’s Mask" and "nier automata" finds "NieR:Automata". A _ or % is meant as typed, so such
 * words are looked for only as they are. g: the alias games go by in the query.
 */
export function titleHas(q, g = 'g') {
  if (/[_%]/.test(q)) return { sql: `${g}.title LIKE ? ESCAPE '\\'`, args: [likeText(q)] };
  const has = (column, words) => ({ sql: `${column} LIKE ? ESCAPE '\\'`, arg: likeText(words) });
  const plain = normalizeTitle(q);
  const squashed = plain.replace(/ /g, '');
  const ways = [has(`${g}.title`, q), has(`${g}.norm_title`, plain),
    ...(squashed.length >= 3 ? [has(`REPLACE(${g}.norm_title, ' ', '')`, squashed)] : [])];
  return { sql: `(${ways.map((w) => w.sql).join(' OR ')})`, args: ways.map((w) => w.arg) };
}
/** toTime() of a body field; a value that is given but is not a time is a 400, never "no time". */
export function timeField(b, k) {
  const t = toTime(b[k]);
  if (t == null && b[k] != null && b[k] !== '') throw new HttpError(400, `${k} is not a valid time`);
  return t;
}
/** A body field that is text, or null when empty; anything else is a 400 (an object or a number cannot be stored as text). */
export function textField(b, k, max = 0) {
  if (b[k] == null || b[k] === '') return null;
  if (typeof b[k] !== 'string') throw new HttpError(400, `${k} must be text`);
  if (max && b[k].length > max) throw new HttpError(400, `${k} is at most ${max.toLocaleString('en-US')} characters`);
  return b[k];
}
// What a body's free text may hold: a title is matched against every series and every other game
// (100,000 characters of one took five seconds, and five more on each page that lists series)
export const MAX_TITLE = 300;
export const MAX_URL = 2000;
export const MAX_NOTE = 2000;
export const tooLong = (title) => { if (title.length > MAX_TITLE) throw new HttpError(400, `title is at most ${MAX_TITLE} characters`); };
/** An account's config or schedule in a body: an object when given (a string would be stored letter by letter). */
export function objectField(b, k) {
  if (b[k] != null && (typeof b[k] !== 'object' || Array.isArray(b[k]))) throw new HttpError(400, `${k} must be an object`);
  return b[k] || null;
}
/** A strict boolean in a body: "false" and "0" are false, anything that is neither true nor false is a 400. */
export function boolField(b, k) {
  if (![true, false, 'true', 'false', 1, 0, '1', '0'].includes(b[k])) throw new HttpError(400, `${k} must be true or false`);
  return flag(b[k]);
}
/** A pushed value kept only when it is text (push clients send what they have). */
export const textOr = (v, def = null) => (typeof v === 'string' && v ? v : def);
/** A from/to query bound: a date (YYYY-MM-DD) covers that whole local day. */
export function dayBound(v, end) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + (end ? 1 : 0)).getTime() - (end ? 1 : 0) : toTime(v);
}

/**
 * The address a request came from: behind a proxy (TRUST_PROXY=true), the last one it added to
 * X-Forwarded-For (the ones before it are whatever the client claimed); else the socket's.
 */
export function clientAddress(req) {
  const fwd = env('TRUST_PROXY') === 'true' ? String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean).at(-1) : null;
  return fwd || req.socket?.remoteAddress || '?';
}

/**
 * ?platform=, or null for every platform. A script with nothing chosen sends the word "null" or
 * "undefined": taken as a platform, its empty answer was kept under the name of the one for all of
 * them, and everybody was shown it until something changed.
 */
export const platformParam = (query) => (['null', 'undefined'].includes(query.platform) ? null : query.platform || null);
