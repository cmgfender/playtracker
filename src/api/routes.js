import { env } from '../env.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { pipeline } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { tx } from '../db.js';
import { providers, providerInfo } from '../providers/index.js';
import { parseAccount } from '../services/sync.js';
import { linkedAlready } from '../services/accountid.js';
import { validateSettings } from '../services/settings.js';
import { describeSchedule, nextRun } from '../services/schedule.js';
import { computeStats, heatmap, lifetime, yearInReview, memo, comparePeriod, periodHighlights } from '../services/stats.js';
import { findDuplicates } from '../services/duplicates.js';
import { importRows, exportChunks, readImportCsv } from '../services/importer.js';
import { manualEntry, mergeGames, pruneEmptyGames, splitEntry, findOrCreateGame, cleanTitle } from '../services/library.js';
import { normalizeTitle } from '../services/titles.js';
import { reinferMany, reinferPending, reinferPendingAsync, relearnStyle, styleOf, INFER_VERSION } from '../services/inference.js';
import { historyContext, periodStart } from '../services/histcontext.js';
import { flushRollups } from '../services/rollup.js';
import { reconcileAssumed, assumedSummary } from '../services/assumed.js';
import { applyLicenses } from '../services/licenses.js';
import { readZip, isZip } from '../services/zip.js';
import { gameTrackTables, gameTrackFile, importGameTrack } from '../services/gametrack.js';
import { importYamtrack, yamtrackRows, yamtrackCsv, YamtrackError } from '../services/yamtrack.js';
import { importTrueAchievements, isTrueAchievements } from '../services/trueachievements.js';
import { modelFor } from '../services/model.js';
import { entrySummaries, combineSummaries, gameAchievements, withSessionAchievements, achievementStats, achievementProgress } from '../services/achievements.js';
import { punchcard, sessionLengths, platformSeries, timeline, gameCurve, libraryOverview, yearOverYear, records, playStyle, tagStats, paceStats, TAG_KIND_NAMES } from '../services/insights.js';
import { gameMeta } from '../services/igdb.js';
import { correction, correctionAsync, undoChange, listChanges, CHANGE_DOC } from '../services/changes.js';
import { stillPlaying, answerStillPlaying, STILL_ANSWERS, STILL_PLAYING_DAYS } from '../services/status.js';
import { statusSuggestions, suggestKey } from '../services/statussuggest.js';
import { achievementOverview } from '../services/achoverview.js';
import { whenWords, checkDates, writeDates, stampStatusDate, gameDates, DATE_FIELDS, DATE_COL, STATUS_DATE, STATUS_GUIDE, GUIDE_NOTES, STAMP_DAYS, DateError } from '../services/statusdates.js';
import { whichDays, answerWhichDays, lumpFor, AnswerError } from '../services/gaps.js';
import { readPlaythrough, checkPlaythrough, insertPlaythrough, isPlaythrough, PLAYED_ON, playedOnList, playthroughQuestions, answerPlaythrough } from '../services/playthroughs.js';
import { suggest, feedbackList, setFeedback, MODES } from '../services/suggest.js';
import { snapshotAsync, isBackupName } from '../services/backup.js';
import { weeklySummary, summaryText } from '../services/digest.js';
import { sendSummary } from '../services/webhook.js';
import { facts, withFacts } from '../services/facts.js';
import { finishForecast, backlogReality } from '../services/forecast.js';
import { milestones, MARKS, CATEGORIES } from '../services/milestones.js';
import { trophyCase } from '../services/trophies.js';
import { franchiseList, franchiseDetail, gameFranchise } from '../services/franchises.js';
import { gameStory } from '../services/gamestory.js';
import { legends, legend, addEra, listEras, updateEra, removeEra, dismissEra, LEGEND_KINDS } from '../services/legends.js';
import { findings } from '../services/findings.js';
import { brief } from '../services/brief.js';
import { showcaseExtras, gameArt, lookback, legendsShowcase, yearRace, platformYears, todayHours } from '../services/showcase.js';
import fsp from 'node:fs';
import { httpJson, ProviderError } from '../providers/http.js';
import { HttpError, toInt, toTime, fmtMinutes as fmtMins, background } from '../util.js';

/** The statuses Vestigo may suggest (services/statussuggest.js). */
const SUGGESTED = ['completed', 'playing', 'backlog'];

const MIN = 60_000;
const STATUSES = ['unset', 'backlog', 'playing', 'paused', 'completed', 'beaten', 'dropped', 'wishlist'];

function mask(v) {
  const s = String(v ?? '');
  if (!s) return '';
  return s.length <= 6 ? '••••••' : `••••••${s.slice(-4)}`;
}

function publicAccount(a, sync) {
  const p = providers[a.platform];
  const config = {};
  for (const [k, v] of Object.entries(a.config)) {
    const f = p?.fields.find((x) => x.key === k);
    config[k] = f?.type === 'password' ? mask(v) : v;
  }
  return {
    id: a.id, platform: a.platform, name: a.name, enabled: a.enabled, config,
    schedule: a.schedule, schedule_label: describeSchedule(sync.scheduleFor(a)),
    last_sync_at: a.last_sync_at, next_sync_at: a.next_sync_at, last_status: a.last_status, last_error: a.last_error,
    syncing: sync.isRunning(a.id), push: !!p?.push, created_at: a.created_at,
    games: a.games ?? undefined, minutes: a.minutes ?? undefined,
    presence: p?.presence || p?.push ? { enabled: sync.presenceEnabled(a), interval_sec: p.profile?.presence?.interval_sec || null, ...(sync.presenceInfo(a.id) || {}) } : null,
    api_usage_hour: sync.usage(a.id),
    // what the API itself last reported about the quota (shared with anything else using the key)
    api_quota: sync.quota?.get(a.id) ? { ...sync.quota.get(a.id) } : null,
    hourly_limit: p?.hourlyLimit ? p.hourlyLimit(a) : null,
    // outlines of platform responses that had no playtime (diagnostics)
    missing_minutes_samples: a.state?.missing_minutes_samples || undefined,
    history_model: p ? modelFor(p, a).describe() : null,
    profile: a.state?.persona ? { name: a.state.persona, avatar: a.state.avatar, account_created_at: a.state.account_created_at || null } : null,
    // problem: the platform turned the saved sign-in or key down (the last sync failed on it: sign in
    // again in the account's form); expires_at: when a sign-in Vestigo keeps renewing runs out for
    // good (PlayStation's, about two months after the token was pasted), so it can be renewed before
    sign_in: { problem: a.last_status === 'error' && !!sync.signInProblem?.(a.id), expires_at: signInEnds(a) },
  };
}

/** Where sign-in links handed out wait for their pasted answer (an hour at most): private settings. */
export function signInStore(settings) {
  return { get: () => settings.get('nintendo_sign_ins') || {}, set: (v) => settings.set({ nintendo_sign_ins: v }) };
}

/** When an account's sign-in can no longer be renewed (PlayStation's refresh token), or null. */
function signInEnds(a) {
  const t = Number(a.state?.refresh_expires_at);
  return a.state?.refresh_token && Number.isFinite(t) && t > 0 ? t : null;
}

// response shapes documented in the OpenAPI document (`returns`), shared by the routes carrying them
const ACH_SUMMARY_DOC = '{ total, unlocked, percent (0-100, floored to 0.1), points, points_total (Xbox gamerscore; null elsewhere), '
  + 'grades ({ platinum, gold, silver, bronze } unlocked; PlayStation, null elsewhere), last_unlocked_at, completed (everything unlocked, or the PlayStation platinum), '
  + 'completed_at, fetched_at (when the platform was last read) } | null (never read, or not a platform title)';
const ACH_ITEM_DOC = '{ id (platform id: Steam apiname, Xbox achievement id, PlayStation "<npCommunicationId>:<trophyId>"; unique per entry), entry_id, platform, name, description, '
  + 'icon_url, icon_locked_url, unlocked, unlocked_at (null: locked, or the platform has no time), rarity (% of players), points (Xbox gamerscore), '
  + 'grade (PlayStation bronze|silver|gold|platinum), hidden, group (PlayStation trophy group) }';
const SESSION_ACH_DOC = 'achievements: { count, items: [{ id, entry_id, name, icon_url, rarity, points, grade, unlocked_at }] } - the unlocks that belong to the session (by time; see GET /games/{id}/achievements)';
const SESSION_DOC = '{ id, game_id, entry_id, title, cover_url, platform, account_id, account_name, source, kind, minutes, window_start, window_end, started_at, ended_at, precise, confidence, device, note, sync_id, created_at, basis (tracked|imported|confirmed|anchored|estimated; null for undated history), '
  + `${SESSION_ACH_DOC} }`;

const ESTIMATES = new Set(['include', 'exclude', 'only']);
const estimatesParam = (q, settings) => (ESTIMATES.has(q.estimates) ? q.estimates : settings.get('stats_estimates') || 'include');

function requireFields(platform, config) {
  const p = providers[platform];
  if (!p) throw new HttpError(400, `Unknown platform "${platform}". Use one of: ${Object.keys(providers).join(', ')}`);
  const missing = p.fields.filter((f) => f.required && !String(config[f.key] ?? '').trim()).map((f) => f.label);
  if (missing.length) throw new HttpError(400, `Missing: ${missing.join(', ')}`);
  const problem = p.checkConfig?.(config);
  if (problem) throw new HttpError(400, problem);
}

function gameRow(g) {
  return {
    id: g.id, title: g.title, cover_url: g.cover_url, status: g.status, rating: g.rating, notes: g.notes,
    favorite: !!g.favorite, hidden: !!g.hidden, merge_locked: !!g.merge_locked,
    minutes: g.minutes ?? 0, recent_minutes: g.recent_minutes ?? 0,
    platforms: g.platforms ? String(g.platforms).split(',').filter(Boolean) : [],
    entry_count: g.entry_count ?? 0,
    last_played_at: Math.max(g.last_played_entry || 0, g.last_session || 0) || null,
    created_at: g.created_at, updated_at: g.updated_at,
  };
}
/** A date error as the API answers it (400, the plain sentence). */
const dateHttp = (fn) => { try { return fn(); } catch (e) { if (e instanceof DateError) throw new HttpError(400, e.message); throw e; } };

// Library listing: per-game aggregates come from the (indexed) entries table and the
// per-day rollup, never from scanning sessions, so it stays fast for huge libraries.
const RECENT_DAYS = 14;
function recentFromDay() {
  const d = new Date(); d.setDate(d.getDate() - (RECENT_DAYS - 1)); // calendar days (DST-safe)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const GAME_LIST = `WITH agg AS (
    SELECT game_id,
      COALESCE(SUM(CASE WHEN excluded = 0 THEN playtime_min END), 0) minutes,
      GROUP_CONCAT(DISTINCT platform) platforms,
      COUNT(*) entry_count,
      MAX(COALESCE(last_played_at, 0)) last_played_entry,
      MAX(CASE WHEN excluded = 0 THEN COALESCE(last_session_at, 0) ELSE 0 END) last_session
    FROM entries GROUP BY game_id),
  rec AS (
    SELECT game_id, SUM(minutes) recent_minutes FROM play_days WHERE excluded = 0 AND day >= ? GROUP BY game_id)
  SELECT g.*, agg.minutes, agg.platforms, agg.entry_count, agg.last_played_entry, agg.last_session, COALESCE(rec.recent_minutes, 0) recent_minutes
  FROM games g JOIN agg ON agg.game_id = g.id LEFT JOIN rec ON rec.game_id = g.id`;

const GAME_SORTS = {
  recent: 'MAX(agg.last_session, agg.last_played_entry) DESC, agg.minutes DESC, g.id',
  playtime: 'agg.minutes DESC, g.id', title: 'g.title COLLATE NOCASE ASC, g.id', added: 'g.created_at DESC, g.id',
  rating: 'COALESCE(g.rating, -1) DESC, agg.minutes DESC, g.id', trending: 'recent_minutes DESC, agg.minutes DESC, g.id',
  released: '(SELECT release_date FROM game_meta WHERE game_id = g.id) IS NULL, (SELECT release_date FROM game_meta WHERE game_id = g.id) DESC, g.id',
};

function sessionRow(s) {
  return {
    id: s.id, game_id: s.game_id, entry_id: s.entry_id, title: s.title, cover_url: s.cover_url, platform: s.platform,
    account_id: s.account_id, account_name: s.account_name, source: s.source, kind: s.kind, minutes: s.minutes,
    window_start: s.window_start, window_end: s.window_end, started_at: s.started_at, ended_at: s.ended_at,
    precise: !!(s.started_at && s.ended_at), confidence: s.confidence || (s.started_at && s.ended_at ? 'pinned' : s.kind === 'play' ? 'window' : null),
    device: s.device || null, note: s.note, sync_id: s.sync_id, created_at: s.created_at,
    // what it rests on: tracked | imported (play), confirmed | anchored | estimated (estimate), null otherwise
    basis: s.kind === 'play' ? (s.source === 'import' ? 'imported' : 'tracked') : s.kind === 'estimate' ? (s.basis || 'estimated') : null,
  };
}

const SESSION_SELECT = `SELECT s.*, e.game_id, e.platform, e.account_id, a.name account_name, g.title, g.cover_url
  FROM sessions s JOIN entries e ON e.id = s.entry_id JOIN games g ON g.id = e.game_id LEFT JOIN accounts a ON a.id = e.account_id`;

/** tag=a|b: the items, with "\\|" and "\\\\" inside a name standing for | and \\ (names are free text). */
function splitTags(v) {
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
const flag = (v) => (v === true || v === 'true' || v === 1 || v === '1' ? 1 : 0);
// A lifetime total above this is a mistake (seconds or a timestamp sent as minutes), and one past
// 2^53 could not be read back at all: every page reading the entry would fail from then on.
const MAX_PLAYTIME_MIN = 100 * 366 * 1440; // a hundred years
// search text for `LIKE ? ESCAPE '\'`: % and _ are literal characters, not wildcards
const likeText = (s) => `%${String(s).replace(/[\\%_]/g, '\\$&')}%`;
/** toTime() of a body field; a value that is given but is not a time is a 400, never "no time". */
function timeField(b, k) {
  const t = toTime(b[k]);
  if (t == null && b[k] != null && b[k] !== '') throw new HttpError(400, `${k} is not a valid time`);
  return t;
}
/** A body field that is text, or null when empty; anything else is a 400 (an object or a number cannot be stored as text). */
function textField(b, k, max = 0) {
  if (b[k] == null || b[k] === '') return null;
  if (typeof b[k] !== 'string') throw new HttpError(400, `${k} must be text`);
  if (max && b[k].length > max) throw new HttpError(400, `${k} is at most ${max.toLocaleString('en-US')} characters`);
  return b[k];
}
// What a body's free text may hold: a title is matched against every series and every other game
// (100,000 characters of one took five seconds, and five more on each page that lists series)
const MAX_TITLE = 300;
const MAX_URL = 2000;
const MAX_NOTE = 2000;
const tooLong = (title) => { if (title.length > MAX_TITLE) throw new HttpError(400, `title is at most ${MAX_TITLE} characters`); };
/** An account's config or schedule in a body: an object when given (a string would be stored letter by letter). */
function objectField(b, k) {
  if (b[k] != null && (typeof b[k] !== 'object' || Array.isArray(b[k]))) throw new HttpError(400, `${k} must be an object`);
  return b[k] || null;
}
/** A strict boolean in a body: "false" and "0" are false, anything that is neither true nor false is a 400. */
function boolField(b, k) {
  if (![true, false, 'true', 'false', 1, 0, '1', '0'].includes(b[k])) throw new HttpError(400, `${k} must be true or false`);
  return flag(b[k]);
}
/** A pushed value kept only when it is text (push clients send what they have). */
const textOr = (v, def = null) => (typeof v === 'string' && v ? v : def);
/** A from/to query bound: a date (YYYY-MM-DD) covers that whole local day. */
function dayBound(v, end) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + (end ? 1 : 0)).getTime() - (end ? 1 : 0) : toTime(v);
}

export function registerRoutes(r, app) {
  // query numbers within sane bounds (SQLite treats LIMIT -1 as "no limit")
  const clamp = (v, def, min, max) => Math.min(max, Math.max(min, toInt(v, def)));
  // ?dry_run=true: run an import for real inside a transaction, report, then roll it all back
  const preview = (c, fn) => {
    if (c.query.dry_run !== 'true' && c.query.dry_run !== '1') return fn();
    db.exec('BEGIN IMMEDIATE');
    try { return { ...fn(), dry_run: true }; } finally { db.exec('ROLLBACK'); }
  };
  // an import that is not a preview saves a copy of the library first: the way back. If that fails,
  // nothing is imported (a full disk is better found now than after the import).
  const copyBeforeImport = async (c) => {
    if (c.query.dry_run === 'true' || c.query.dry_run === '1' || !app.backups) return null;
    try { return await app.backups.beforeImport(); } catch (err) { throw new HttpError(409, `Could not save a copy of your library first, so nothing was imported: ${err.message}`); }
  };
  const arr = (v, name) => {
    if (v == null) return [];
    if (!Array.isArray(v)) throw new HttpError(400, `${name} must be an array`);
    return v;
  };
  const { db, settings, sync, auth, version, revision = null, runtime = 'server', platforms: offered = null } = app;
  // sign-in links handed out and not used yet (Nintendo's PKCE verifier), kept past a restart
  const signIns = signInStore(settings);

  // ---------- meta ----------
  r.get('/api/v1/health', () => ({ ok: true, app: 'vestigo', runtime, version, revision, time: Date.now(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone }), { summary: 'Health check', public: true });
  r.get('/api/v1/platforms', () => providerInfo(offered), { summary: 'Supported platforms and their credential fields' });
  r.get('/api/v1/platforms/:id/sign-in', (c) => {
    const p = providers[c.params.id];
    if (!p?.signInUrl) throw new HttpError(404, 'This platform has no sign-in link');
    return p.signInUrl(Date.now(), signIns);
  }, { summary: 'A sign-in link for a platform account (Nintendo): open it, sign in, and paste the link it ends on into the account\'s sign-in field', returns: '{ url, expires_at }' });

  // ---------- auth ----------
  // password_env (the variable that sets the password) is configuration detail: signed-in callers only
  r.get('/api/v1/auth/status', (c) => ({
    auth_enabled: auth.enabled(), authenticated: c.auth.ok, via: c.auth.via, password_source: auth.passwordSource(), runtime,
    ...(c.auth.ok ? { password_env: auth.passwordEnv() } : {}),
  }), { summary: 'Auth status', public: true });
  // failed logins per client address: after 5 within 15 minutes, wait (grows up to 15 minutes)
  const failures = new Map();
  const isLoopback = (a) => a == null || a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
  // a database copy is the whole library, the platform keys in it too: with no password, anyone on
  // the network could take them. Then a copy leaves the server only for a request from this machine.
  const canDownload = (c) => runtime !== 'server' || auth.enabled() || isLoopback(c.req.socket?.remoteAddress);
  const NEEDS_PASSWORD = 'Set a password to download backups: a backup holds your account keys, and without a password anyone on your network could take them. The backups themselves are still made and kept.';
  // behind a reverse proxy (VESTIGO_TRUST_PROXY=true) every request comes from the proxy: wrong
  // passwords are counted per address the proxy saw, the last one it added to X-Forwarded-For (the
  // ones before it are whatever the client claimed). Off by default: without a proxy in front, the
  // header is the client's own word, and trusting it would let anyone dodge the count.
  const behindProxy = env('TRUST_PROXY') === 'true';
  const clientAddress = (req) => {
    const fwd = behindProxy ? String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean).at(-1) : null;
    return fwd || req.socket?.remoteAddress || '?';
  };
  r.post('/api/v1/auth/login', (c) => {
    if (!auth.enabled()) return { ok: true };
    const ip = clientAddress(c.req);
    const now = Date.now();
    const f = failures.get(ip);
    if (f && f.blockedUntil > now) throw new HttpError(429, `Too many attempts - try again in ${Math.ceil((f.blockedUntil - now) / 1000)}s`);
    const pw = typeof c.body.password === 'string' ? c.body.password : '';
    if (pw.length > 1024 || !auth.checkPassword(pw)) {
      const rec = f && now - f.first < 15 * 60_000 ? f : { first: now, count: 0, blockedUntil: 0 };
      rec.count++;
      if (rec.count >= 5) rec.blockedUntil = now + Math.min(15 * 60_000, 30_000 * 2 ** (rec.count - 5));
      failures.delete(ip); // re-added last: the oldest are the ones let go when there are too many
      failures.set(ip, rec);
      for (const k of failures.keys()) { if (failures.size <= 10_000) break; failures.delete(k); }
      throw new HttpError(401, 'Wrong password');
    }
    failures.delete(ip);
    const s = auth.createLoginSession();
    c.setCookie('pt_session', s.token, s.maxAge);
    return { ok: true };
  }, { summary: 'Log in (sets a cookie)', body: '{ password }', public: true });
  r.post('/api/v1/auth/logout', (c) => {
    auth.destroyLoginSession(c.cookies.pt_session);
    c.setCookie('pt_session', '', 0);
    return { ok: true };
  }, { summary: 'Log out', public: true });
  r.put('/api/v1/auth/password', (c) => {
    for (const k of ['current', 'password']) if (c.body[k] != null && typeof c.body[k] !== 'string') throw new HttpError(400, `${k} must be a string`);
    if (auth.enabled() && !auth.checkPassword(String(c.body.current || ''))) throw new HttpError(401, 'Current password is wrong');
    const { revoked } = auth.setPassword(c.body.password ? String(c.body.password) : '');
    if (c.body.password) {
      const s = auth.createLoginSession();
      c.setCookie('pt_session', s.token, s.maxAge);
    }
    return { ok: true, auth_enabled: auth.enabled(), tokens_revoked: revoked };
  }, {
    summary: 'Set, change or remove (empty) the UI password. Setting or changing it signs out every browser and revokes every full-access API token; read-only tokens (a paired TV) keep working',
    body: '{ current?, password }', returns: '{ ok, auth_enabled, tokens_revoked }',
  });

  // ---------- dashboard ----------
  r.get('/api/v1/summary', () => {
    const weekStartsOn = settings.get('week_starts_on');
    // KPIs use tracked play only (never inflated by an import); the 30-day chart also
    // shows inferred history, flagged as estimated.
    const week = computeStats(db, { range: 'week', group: 'day', weekStartsOn, estimates: 'exclude' });
    const month = computeStats(db, { range: '30d', group: 'day', weekStartsOn, estimates: estimatesParam({}, settings) });
    const today = computeStats(db, { range: '1d', group: 'day', weekStartsOn, estimates: 'exclude' });
    const recent = db.prepare(`${SESSION_SELECT} WHERE s.kind = 'play' AND e.excluded = 0 ORDER BY s.sort_time DESC LIMIT 12`).all().map(sessionRow);
    // (the library aggregate behind it is most of this call: kept until the next write)
    const nowPlaying = memo(db, `now-playing:${recentFromDay()}`, () => db.prepare(`${GAME_LIST} WHERE rec.recent_minutes > 0 AND g.hidden = 0 ORDER BY agg.last_session DESC LIMIT 12`).all(recentFromDay()).map(gameRow));
    const accounts = db.prepare('SELECT * FROM accounts ORDER BY id').all().map(parseAccount).map((a) => publicAccount(a, sync));
    const pending = db.prepare("SELECT COUNT(*) n FROM sessions WHERE kind = 'play' AND sort_time > ? AND created_at > ?").get(Date.now() - 30 * 86_400_000, Date.now() - 86_400_000).n;
    const errors24h = db.prepare("SELECT COUNT(*) n FROM logs WHERE level = 'error' AND time > ?").get(Date.now() - 86_400_000).n;
    return { lifetime: lifetime(db), today, week, month, recent_sessions: recent, now_playing: nowPlaying, playing_now: sync.nowPlaying(), accounts, new_sessions_24h: pending, errors_24h: errors24h };
  }, { summary: 'Everything the dashboard needs in one call' });

  // ---------- games ----------
  // every title, small: the Add play sheet finds the game a sentence names ("2 hours of Hades last night")
  r.get('/api/v1/games/names', () => ({
    items: db.prepare('SELECT g.id, g.title FROM games g WHERE g.hidden = 0 ORDER BY COALESCE((SELECT MAX(e.last_played_at) FROM entries e WHERE e.game_id = g.id), 0) DESC, g.id').all(),
  }), { summary: 'Every game’s id and title, most recently played first (for naming a game in a sentence)', returns: '{ items: [{ id, title }] }' });

  r.get('/api/v1/games', (c) => {
    const q = c.query;
    const where = [];
    const args = [recentFromDay()];
    if (q.q) {
      // also with spaces and marks left out on both sides: "majoras" finds "Majora’s Mask", "nier automata" finds "NieR:Automata"
      const squashed = normalizeTitle(q.q).replace(/ /g, '');
      where.push(`(g.title LIKE ? ESCAPE '\\' OR g.norm_title LIKE ? ESCAPE '\\'${squashed.length >= 3 ? " OR REPLACE(g.norm_title, ' ', '') LIKE ? ESCAPE '\\'" : ''})`);
      args.push(likeText(q.q), likeText(normalizeTitle(q.q)), ...(squashed.length >= 3 ? [likeText(squashed)] : []));
    }
    if (q.status) { where.push(`g.status IN (${q.status.split(',').map(() => '?').join(',')})`); args.push(...q.status.split(',')); }
    if (q.favorite === 'true' || q.favorite === '1') where.push('g.favorite = 1');
    if (q.hidden === 'only') where.push('g.hidden = 1');
    else if (q.hidden !== 'true' && q.hidden !== 'all') where.push('g.hidden = 0');
    if (q.platform) { where.push(`g.id IN (SELECT game_id FROM entries WHERE platform IN (${q.platform.split(',').map(() => '?').join(',')}))`); args.push(...q.platform.split(',')); }
    if (q.account_id) { where.push('g.id IN (SELECT game_id FROM entries WHERE account_id = ?)'); args.push(toInt(q.account_id)); }
    if (q.played === 'true') where.push('agg.minutes > 0');
    if (q.played === 'false') where.push('agg.minutes = 0');
    if (q.multi === 'true') where.push('agg.entry_count > 1');
    if (q.recent === 'true') where.push('rec.recent_minutes > 0');
    // tag=genre:Shooter|genre:Indie|mode:Co-operative (IGDB metadata; | apart, as names hold commas):
    // any of the names of a kind, and every kind given
    const byKind = new Map();
    for (const t of splitTags(q.tag)) {
      const i = t.indexOf(':');
      if (i < 1 || !TAG_KIND_NAMES.includes(t.slice(0, i))) throw new HttpError(400, `tag must be kind:name, the kind one of ${TAG_KIND_NAMES.join(', ')}`);
      byKind.set(t.slice(0, i), [...(byKind.get(t.slice(0, i)) || []), t.slice(i + 1)]);
    }
    for (const [kind, list] of byKind) { where.push(`g.id IN (SELECT game_id FROM game_tags WHERE kind = ? AND name IN (${list.map(() => '?').join(',')}))`); args.push(kind, ...list); }
    const order = GAME_SORTS[q.sort] || GAME_SORTS[settings.get('default_library_sort')] || GAME_SORTS.recent;
    const limit = Math.min(5000, Math.max(1, toInt(q.limit, 100)));
    const offset = clamp(q.offset, 0, 0, 1e9);
    const base = `${GAME_LIST} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    const totals = memo(db, `games-count:${JSON.stringify(args)}:${where.join('|')}`, () => db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(minutes), 0) m, COALESCE(MAX(minutes), 0) mx FROM (${base})`).get(...args));
    const items = memo(db, `games:${JSON.stringify(args)}:${where.join('|')}:${order}:${limit}:${offset}`, () => db.prepare(`${base} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, limit, offset).map(gameRow));
    return { total: totals.n, total_minutes: totals.m, max_minutes: totals.mx, limit, offset, items };
  }, { summary: 'List / search the library (paginated)', query: { q: 'search', platform: 'steam,xbox,psn,…', status: 'comma list', sort: 'recent|playtime|title|added|rating|trending|released (IGDB release date)', tag: 'kind:name[|kind:name…] (IGDB metadata, e.g. genre:Shooter|genre:Indie; a | or \\ inside a name is written \\| or \\\\): any name of a kind, every kind', played: 'true|false', favorite: 'true', hidden: 'true|only', multi: 'true = only games with several entries', recent: 'true = played in the last 14 days', limit: 'max 5000 (default 100)', offset: '' } });

  // ---------- fixes: each kept so it can be undone; ?dry_run=true measures it and changes nothing ----------
  const dry = (c) => c.query.dry_run === 'true' || c.query.dry_run === '1';
  const gameTitle = (id) => db.prepare('SELECT title FROM games WHERE id = ?').get(id)?.title || 'a game';
  const entryLabel = (e) => {
    const acct = e.account_id ? db.prepare('SELECT name FROM accounts WHERE id = ?').get(e.account_id)?.name : null;
    return acct || (e.platform === 'manual' ? 'the copy added by hand' : `the ${e.platform} copy`);
  };
  /** Run a fix: a preview with dry_run, else made and kept. shape(result, change) is the answer. */
  const fix = (c, spec, fn, shape = (res, change) => (res && typeof res === 'object' && !Array.isArray(res) ? { ...res, change } : { ok: true, result: res, change })) => {
    const out = correction(db, { ...spec, dryRun: dry(c) }, fn);
    return out.dry_run ? out : shape(out.result, out.change);
  };
  const FIX_Q = { dry_run: 'true = change nothing: answer what it would do ({ dry_run, kind, label, effect })' };
  const FIX_RET = ` The answer carries change: ${CHANGE_DOC} (POST /changes/{id}/undo takes it back).`;

  r.post('/api/v1/games', (c) => {
    const title = typeof c.body.title === 'string' ? c.body.title.trim() : '';
    if (!title) throw new HttpError(400, 'title is required');
    tooLong(title);
    const coverUrl = textField(c.body, 'cover_url', MAX_URL);
    // where it was played (a console without an account here: "Nintendo 64")
    const playedOn = textField(c.body, 'played_on')?.trim().slice(0, 60) || null;
    // the hours played before it was added, and roughly when: dated like a platform's history
    let past = null;
    if (c.body.history != null) {
      const x = c.body.history;
      if (typeof x !== 'object' || Array.isArray(x)) throw new HttpError(400, 'history must be { minutes, first_played_at?, last_played_at?, coarse? }');
      const minutes = Number(x.minutes);
      if (!Number.isInteger(minutes) || minutes < 0 || minutes > 10_000_000) throw new HttpError(400, 'history.minutes must be a whole number of minutes, 0 or more');
      const start = timeField(x, 'first_played_at');
      const end = timeField(x, 'last_played_at');
      if (start && end && end < start) throw new HttpError(400, 'history.last_played_at must be after history.first_played_at');
      if (minutes > 0) past = { minutes, start, end, coarse: x.coarse === true };
    }
    const now = Date.now();
    return fix(c, { kind: 'add_game', label: `Added ${cleanTitle(title)}`, scope: {}, extraGames: (gid) => [gid] }, () => tx(db, () => {
      const gid = c.body.merge === false
        ? Number(db.prepare('INSERT INTO games(title, norm_title, cover_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(cleanTitle(title), normalizeTitle(title), coverUrl, now, now).lastInsertRowid)
        : findOrCreateGame(db, { title, coverUrl }, { autoMerge: true, now });
      if (past) {
        // the hours played before: a playthrough of their own, never folded into another one's dates (B1)
        const p = readPlaythrough(db, gid, { platform: playedOn, first_played_at: past.start, last_played_at: past.end, coarse: past.coarse, minutes: past.minutes, separate: true }, { now });
        checkPlaythrough(db, gid, p);
        // a status that dates itself (Beaten, Completed, Dropped) is dated by the end of that play,
        // as a typed playthrough is ("beat it in 2004")
        if (STATUS_DATE[c.body.status]) p.status = c.body.status;
        insertPlaythrough(db, gid, p, { now, settings: settings.all(), statuses: STATUSES });
      } else {
        const e = manualEntry(db, gid, now);
        if (playedOn) db.prepare("UPDATE entries SET meta = json_set(COALESCE(NULLIF(meta, ''), '{}'), '$.played_on', ?) WHERE id = ?").run(playedOn, e.id);
      }
      if (c.body.status && STATUSES.includes(c.body.status)) db.prepare('UPDATE games SET status = ? WHERE id = ?').run(c.body.status, gid);
      return gid;
    }), (gid, change) => ({ ...getGame(gid), change }));
  }, {
    query: FIX_Q,
    summary: 'Add a game manually (Switch, retro, …)',
    body: '{ title, cover_url?, status?, merge?, played_on? (where: "Nintendo 64"), history?: { minutes (played before adding it), first_played_at?, last_played_at?, coarse? (a period: spread evenly) } }',
  });

  function getGame(id) {
    const base = db.prepare('SELECT * FROM games WHERE id = ?').get(id);
    const ea = db.prepare(`SELECT COALESCE(SUM(CASE WHEN excluded = 0 THEN playtime_min END), 0) minutes, GROUP_CONCAT(DISTINCT platform) platforms, COUNT(*) entry_count,
      MAX(COALESCE(last_played_at, 0)) last_played_entry, MAX(CASE WHEN excluded = 0 THEN COALESCE(last_session_at, 0) ELSE 0 END) last_session FROM entries WHERE game_id = ?`).get(id);
    const rec = db.prepare('SELECT COALESCE(SUM(minutes), 0) m FROM play_days WHERE game_id = ? AND excluded = 0 AND day >= ?').get(id, recentFromDay()).m;
    const g = base && ea.entry_count ? { ...base, ...ea, recent_minutes: rec } : null;
    if (!g) {
      const bare = db.prepare('SELECT * FROM games WHERE id = ?').get(id);
      if (!bare) throw new HttpError(404, 'Game not found');
      return { ...gameRow(bare), entries: [], achievements: null, meta: gameMeta(db, id), dates: gameDates(db, id, { summary: null }) };
    }
    const rows = db.prepare(`SELECT e.*, a.name account_name FROM entries e LEFT JOIN accounts a ON a.id = e.account_id WHERE e.game_id = ? ORDER BY e.playtime_min DESC`).all(id);
    const ach = entrySummaries(db, rows);
    const entries = rows
      .map((e) => {
        const h = JSON.parse(e.hist || '{}');
        // the dates it can be told from, and where your dates disagree with them
        const ctx = e.baseline_min > 0 ? historyContext(db, e.id) : null;
        return {
          id: e.id, account_id: e.account_id, account_name: e.account_name, platform: e.platform, ext_id: e.ext_id, title: e.title, icon_url: e.icon_url, cover_url: e.cover_url,
          playtime_min: e.playtime_min, last_played_at: e.last_played_at, first_played_at: e.first_played_at, play_count: e.play_count,
          first_seen_at: e.first_seen_at, last_synced_at: e.last_synced_at, excluded: !!e.excluded, meta: JSON.parse(e.meta || '{}'),
          missing_since: e.missing_since || null, group_key: e.group_key || null,
          // where the copy comes from: an account, a file, a playthrough you typed, sessions you logged, a guess
          kind: e.account_id != null ? 'synced' : isPlaythrough(e) ? 'playthrough' : e.platform === 'manual' ? 'by_hand' : String(e.ext_id).startsWith('assumed:') ? 'assumed' : 'imported',
          platform_label: isPlaythrough(e) ? (JSON.parse(e.meta || '{}').played_on || PLAYED_ON[e.platform] || e.platform) : null,
          played_on: JSON.parse(e.meta || '{}').played_on || null,
          // a file and the account gave different hours: the most counts until you answer
          same_play: h.same_play && !h.same_play.answered ? { imported_min: h.same_play.imported_min, platform_min: h.same_play.platform_min, from: h.same_play.from ?? null } : null,
          history: e.baseline_min > 0 ? {
            minutes: e.baseline_min,
            tracking_start: h.tracking_start || e.first_seen_at,
            evidence: { first_played_at: h.first_played_at || null, last_played_at: h.last_played_at || null, play_count: h.play_count || null, recent_min: h.recent_min || null, date_added: h.date_added || null, release_at: h.release_at || null, anchors: (h.anchors || []).length },
            manual: h.manual || null, mode: h.mode || 'auto', enriched: !!e.enriched_at,
            ...(h.inference || {}),
            marks: ctx.marks, unlocks_before: ctx.unlocks.before_tracking, conflicts: ctx.conflicts, acknowledged: !!ctx.manual?.acknowledged,
            coarse: !!ctx.manual?.coarse, enrich_pending: ctx.enrich_pending,
          } : null,
          achievements: ach.get(e.id) ?? null,
        };
      });
    const agg = db.prepare(`SELECT s.kind, COUNT(*) n, COALESCE(SUM(s.minutes),0) m, MIN(COALESCE(s.started_at, s.window_start, s.window_end)) first, MAX(s.minutes) longest
      FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.game_id = ? AND e.excluded = 0 GROUP BY s.kind`).all(id);
    const k = Object.fromEntries(agg.map((x) => [x.kind, x]));
    const gameAch = combineSummaries(entries.filter((e) => !e.excluded).map((e) => e.achievements));
    const firstSeen = Math.min(...entries.map((e) => e.first_seen_at));
    return {
      ...gameRow(g),
      entries,
      meta: gameMeta(db, id),
      // marked Playing, not played in 90 days: "Still playing?"
      still_playing: base.status === 'playing' ? stillPlaying(db, { gameId: id })[0] ?? null : null,
      which_days: whichDays(db, { gameId: id }),
      // a playthrough you typed that an account here may count too: both count until you answer
      same_play_questions: playthroughQuestions(db, { gameId: id }),
      // its franchise, its place in it (release order) and the entries either side
      franchise: gameFranchise(db, id),
      // the game's achievements: its counted entries together (completed when any of them is)
      achievements: gameAch,
      // when you started, beat, completed and dropped it, each with a clue when it has no date
      dates: gameDates(db, id, { summary: gameAch }),
      summary: {
        total_minutes: g.minutes,
        tracked_minutes: k.play?.m || 0,
        estimated_minutes: k.estimate?.m || 0,
        baseline_minutes: k.baseline?.m || 0,
        sessions: k.play?.n || 0,
        avg_session_minutes: k.play?.n ? Math.round(k.play.m / k.play.n) : 0,
        longest_session_minutes: k.play?.longest || 0,
        first_tracked_at: k.play?.first || null,
        tracking_since: Number.isFinite(firstSeen) ? firstSeen : null,
      },
    };
  }

  r.get('/api/v1/changes', (c) => listChanges(db, { limit: clamp(c.query.limit, 50, 1, 200), before: toInt(c.query.before) }), {
    summary: 'The fixes you made, newest first (merges, splits, copies counted or not, deleted games, edited sessions, dates, renames, IGDB matches), each undoable',
    query: { limit: '1..200 (default 50)', before: 'id: older fixes than this (next)' },
    returns: '{ items: [{ id, at, kind, label, effect, can_undo, undone_at, reverts (an undo: the fix it took back), games: [{ id, title, cover_url }] }], next }',
  });
  r.post('/api/v1/changes/:id/undo', (c) => undoChange(db, toInt(c.params.id), { settings: settings.all() }), {
    summary: 'Take a fix back. What changed since (new play from a sync) is kept. The undo is a fix of its own: undo it to make the fix again',
    returns: `{ ok, kept (values left as they are now: they changed after the fix), change: ${CHANGE_DOC} }`,
  });

  r.get('/api/v1/games/:id', (c) => {
    const game = getGame(toInt(c.params.id));
    // sessions=n: the newest n only (the TV draws 8); 300 at most, as always
    const sessionLimit = clamp(c.query.sessions, 300, 0, 300);
    const sessions = db.prepare(`${SESSION_SELECT} WHERE s.entry_id IN (SELECT id FROM entries WHERE game_id = ?) AND s.kind IN ('play', 'baseline') ORDER BY s.sort_time DESC, s.id DESC LIMIT ?`).all(game.id, sessionLimit).map(sessionRow);
    const stats = computeStats(db, { range: 'all', gameId: game.id, group: 'month', weekStartsOn: settings.get('week_starts_on'), topLimit: 1 });
    return { ...game, sessions, sessions_truncated: game.summary && game.summary.sessions > sessionLimit, series: stats.series, weekday: stats.weekday, story: gameStory(db, game.id) };
  }, {
    summary: 'Game detail with entries, latest 300 sessions, monthly history, achievement summaries',
    query: { sessions: '0..300: how many of the newest sessions to send (default 300)' },
    returns: `The game (as in GET /games) plus entries[] (each with history and achievements), achievements (the game's counted entries together: counts add up, completed when any entry is), summary, sessions, series, weekday. story: { standing: { rank, of (its place among the games you played, by hours), share (% of all your time), years: [{ year, rank, of, minutes }] (the years it was among your ten most played), platform: { id, rank, of } | null, series: { id, name, rank, of, share } | null }, span: { first_day, last_day, first_estimated, days, months, years, busiest: { key, minutes } | null }, chapters: [{ id, title, parts }] (told like a legend's) } | null (a game only on the wish list). achievements: ${ACH_SUMMARY_DOC}. The full list: GET /games/{id}/achievements.`,
  });

  r.get('/api/v1/games/:id/achievements', (c) => {
    const id = toInt(c.params.id);
    if (!db.prepare('SELECT id FROM games WHERE id = ?').get(id)) throw new HttpError(404, 'Game not found');
    const state = c.query.state || 'all';
    if (!['all', 'unlocked', 'locked'].includes(state)) throw new HttpError(400, 'state must be all, unlocked or locked');
    const entryId = c.query.entry_id ? toInt(c.query.entry_id) : null;
    if (c.query.entry_id && !db.prepare('SELECT 1 FROM entries WHERE id = ? AND game_id = ?').get(entryId, id)) throw new HttpError(404, 'Entry not found in this game');
    const out = gameAchievements(db, id, { entryId, state });
    // limit: the first n items only (the TV draws its newest 12); total still counts them all
    if (c.query.limit != null && out && Array.isArray(out.items)) return { ...out, items: out.items.slice(0, clamp(c.query.limit, 100, 1, 10000)) };
    return out;
  }, {
    summary: 'A game\'s achievements / trophies: unlocked first (newest first), then locked in the platform\'s order, each with the session it was unlocked in',
    query: { entry_id: 'only this entry (platform copy) of the game', state: 'all (default) | unlocked | locked', limit: 'only the first n items (total still counts every one)' },
    returns: `{ game_id, summary: ${ACH_SUMMARY_DOC} (the counted entries together), entries: [{ entry_id, platform, account_id, account_name, title, excluded, achievements: summary }], total, `
      + `items: [${ACH_ITEM_DOC.slice(0, -2)}, session: { id, started_at, ended_at, precise } | null, session_kind: 'tracked' | 'history' | null }] }. `
      + 'The session is found by time: the tracked play session whose span holds the unlock (exact times first, else its sync window; 10 minutes of slack after the end), else the dated history estimate whose window holds it (session_kind history), else null. precise = false: started_at / ended_at are the window.',
  });

  r.get('/api/v1/entries/:id/snapshots', (c) => {
    const limit = clamp(c.query.limit, 1000, 1, 10000);
    return db.prepare('SELECT taken_at, playtime_min, sync_id FROM snapshots WHERE entry_id = ? ORDER BY taken_at DESC LIMIT ?').all(toInt(c.params.id), limit);
  }, { summary: 'Raw playtime snapshots for an entry (newest first)', query: { limit: 'max 10000' } });

  r.patch('/api/v1/games/:id', (c) => {
    const id = toInt(c.params.id);
    if (!db.prepare('SELECT id FROM games WHERE id = ?').get(id)) throw new HttpError(404, 'Game not found');
    const b = c.body;
    const sets = []; const args = [];
    if ('title' in b) {
      const t = typeof b.title === 'string' && b.title.trim() ? cleanTitle(b.title) : '';
      if (!t) throw new HttpError(400, 'title must be a non-empty string');
      tooLong(t);
      sets.push('title = ?', 'norm_title = ?'); args.push(t, normalizeTitle(t));
    }
    if ('cover_url' in b) { sets.push('cover_url = ?'); args.push(textField(b, 'cover_url', MAX_URL)); }
    if ('status' in b) { if (!STATUSES.includes(b.status)) throw new HttpError(400, `status must be one of ${STATUSES.join(', ')}`); sets.push('status = ?'); args.push(b.status); }
    if ('rating' in b) {
      const n = b.rating == null || b.rating === '' ? null : Number(b.rating);
      if (n !== null && !Number.isFinite(n)) throw new HttpError(400, 'rating must be a number from 0 to 10');
      sets.push('rating = ?'); args.push(n === null ? null : Math.max(0, Math.min(10, n)));
    }
    if ('notes' in b) {
      if (b.notes != null && typeof b.notes !== 'string') throw new HttpError(400, 'notes must be a string');
      sets.push('notes = ?'); args.push(b.notes ? b.notes.slice(0, 10000) : null);
    }
    for (const f of ['favorite', 'hidden', 'merge_locked']) if (f in b) { sets.push(`${f} = ?`); args.push(flag(b[f])); }
    // dates sent with a status (the status toast's Undo takes back the date the status gave):
    // checked like any change of dates (PATCH /games/{id}/dates is the fix that keeps them undoable)
    const cur = db.prepare('SELECT * FROM games WHERE id = ?').get(id);
    const dated = DATE_FIELDS.filter((f) => f in b);
    if (dated.length) {
      const { set } = dateHttp(() => checkDates(cur, Object.fromEntries(dated.map((f) => [f, b[f]]))));
      for (const [col, v] of Object.entries(set)) { sets.push(`${col} = ?`); args.push(v); }
    }
    const run = () => {
      if (!sets.length) return null;
      const now = Date.now();
      db.prepare(`UPDATE games SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...args, now, id);
      // you marked it Beaten, Completed or Dropped right after playing it: that play dates it
      // (a date you sent with it wins)
      return 'status' in b && b.status !== cur.status && !(STATUS_DATE[b.status] in b) ? stampStatusDate(db, id, b.status, { now }) : null;
    };
    // a correction (its name, cover, hidden, kept apart) is kept so it can be undone; notes, status and the rest are not fixes
    const fixed = ['title', 'cover_url', 'hidden', 'merge_locked'].filter((k) => k in b);
    if (!fixed.length) {
      // (a preview changes nothing: measured and rolled back like any fix's)
      if (dry(c)) return fix(c, { kind: 'edit_game', label: `Changed ${gameTitle(id)}`, scope: { games: [id] } }, () => { run(); return getGame(id); });
      const stamped = run(); return { ...getGame(id), stamped };
    }
    const was = gameTitle(id);
    const label = 'title' in b && cleanTitle(b.title) !== was ? `Renamed ${was} to ${cleanTitle(b.title)}`
      : 'hidden' in b ? `${flag(b.hidden) ? 'Hid' : 'Showed'} ${was} ${flag(b.hidden) ? 'from' : 'in'} the library`
        : 'merge_locked' in b ? `${flag(b.merge_locked) ? 'Kept new copies of' : 'Let new copies join'} ${was}${flag(b.merge_locked) ? ' apart' : ''}`
          : `Changed the cover of ${was}`;
    return fix(c, { kind: 'edit_game', label, scope: { games: [id] } }, () => { run(); return getGame(id); });
  }, { summary: 'Update status, rating, notes, favorite, hidden, title, cover',
    body: '{ status?, rating?, notes?, favorite?, hidden?, title?, cover_url?, merge_locked?, started_on?, beaten_on?, completed_on?, dropped_on? (YYYY | YYYY-MM | YYYY-MM-DD | null; to take back a date a status gave: PATCH /games/{id}/dates is the undoable way to set them) }',
    query: FIX_Q,
    returns: `the game, and stamped: the date column a new status filled (status beaten / completed / dropped with play in the last ${STAMP_DAYS} days and no date yet: the day of that play) | null. A change of title, cover_url, hidden or merge_locked is a fix:${FIX_RET}` });

  // ---------- when you started, beat, completed (100%) and dropped a game ----------
  r.patch('/api/v1/games/:id/dates', (c) => {
    const id = toInt(c.params.id);
    const cur = db.prepare('SELECT * FROM games WHERE id = ?').get(id);
    if (!cur) throw new HttpError(404, 'Game not found');
    const b = c.body || {};
    const dated = DATE_FIELDS.filter((f) => f in b);
    if (!dated.length) throw new HttpError(400, `Send one or more of ${DATE_FIELDS.join(', ')} (YYYY, YYYY-MM or YYYY-MM-DD; null clears it)`);
    const { set, dates } = dateHttp(() => checkDates(cur, Object.fromEntries(dated.map((f) => [f, b[f]]))));
    const WORDS = { started_on: 'started', beaten_on: 'beaten', completed_on: 'completed (100%)', dropped_on: 'dropped' };
    const changed = Object.keys(set).filter((col) => set[col] !== (cur[col] ?? null));
    const said = changed.map((col) => (set[col] ? `${WORDS[col]} ${whenWords(set[col])}` : `no ${WORDS[col].replace(' (100%)', '')} date`));
    // the dates as they are: nothing to do, and no fix on record for it
    if (!changed.length && !dry(c)) return { dates: gameDates(db, id), unchanged: true };
    const label = said.length ? `${cur.title}: ${said.join(', ')}` : `${cur.title}: dates unchanged`;
    const shape = { before: Object.fromEntries(DATE_FIELDS.map((f) => [f, cur[f] ?? null])), after: dates };
    if (dry(c)) return { ...fix(c, { kind: 'dates', label, scope: { games: [id] } }, () => writeDates(db, id, set)), dates: shape };
    return fix(c, { kind: 'dates', label, scope: { games: [id] } }, () => { writeDates(db, id, set); return { dates: gameDates(db, id) }; });
  }, {
    summary: 'Set when you started, beat, completed (100%) or dropped a game: a day, a month or just a year. A fix: previewed with dry_run, undoable',
    body: '{ started_on?, beaten_on?, completed_on?, dropped_on? } each YYYY | YYYY-MM | YYYY-MM-DD, or null to clear. Refused (400): a date in the future or before 1950, a day that does not exist, beaten / completed / dropped before started, completed before beaten (compared as far as both are known: 2024 and 2024-03 agree)',
    query: FIX_Q,
    returns: `{ dates: { started, beaten, completed, dropped: { on, clue: { on, from: first_play | first_play_estimated | last_play | achievements } | null } } }. Dates the game already has: { dates, unchanged: true } and no fix. dry_run also answers dates: { before, after } (the four columns).${FIX_RET}`,
  });
  r.get('/api/v1/statuses', () => ({ statuses: STATUS_GUIDE, notes: GUIDE_NOTES, dates: DATE_COL, stamp_days: STAMP_DAYS }), {
    summary: 'What each status means (Beaten vs Completed (100%) vs every achievement), and the date each one keeps',
    returns: '{ statuses: [{ id, label, short, text, date? (the date column it keeps) }], notes: [{ id, text }], dates: { started, beaten, completed, dropped: column }, stamp_days }',
  });

  // suggested statuses (a new library has none): what the platforms already say, for you to accept
  r.get('/api/v1/statuses/suggestions', () => memo(db, `status-suggest:${Math.floor(Date.now() / 3_600_000)}`, () => statusSuggestions(db)), {
    summary: 'Statuses Vestigo would suggest for games with none: Completed (every achievement), Playing (played in the last 3 weeks), Backlog (owned, never played). Nothing is stored',
    returns: '{ items: [{ game_id, title, cover_url, status, why, last_played_at, minutes }], counts: { completed, playing, backlog }, total }',
  });
  r.post('/api/v1/statuses/suggestions/apply', (c) => {
    const read = (list, name) => {
      const out = new Map();
      for (const x of arr(list ?? [], name)) {
        const id = Number(x?.game_id);
        if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `${name}[].game_id must be a game id`);
        if (!SUGGESTED.includes(x.status)) throw new HttpError(400, `${name}[].status must be ${SUGGESTED.join(', ')}`);
        out.set(id, x.status);
      }
      return out;
    };
    const want = read(c.body.items, 'items');
    const skip = read(c.body.skip, 'skip');
    if (!want.size && !skip.size) throw new HttpError(400, 'items or skip must name at least one game');
    // only what is still suggested: a status set meanwhile (here or on another device) is never overwritten
    const now = Date.now();
    const still = new Map(statusSuggestions(db, { now }).items.map((x) => [x.game_id, x.status]));
    const ids = [...want].filter(([id, st]) => still.get(id) === st).map(([id]) => id);
    const skips = [...skip].filter(([id, st]) => still.get(id) === st && !want.has(id)).map(([id, st]) => suggestKey(id, st));
    const n = ids.length;
    const label = n ? `Set the status of ${n} game${n === 1 ? '' : 's'} from suggestions` : `Stopped suggesting a status for ${skips.length} game${skips.length === 1 ? '' : 's'}`;
    return fix(c, { kind: 'statuses', label, scope: { games: ids, keys: skips } }, () => {
      const set = db.prepare("UPDATE games SET status = ?, updated_at = ? WHERE id = ? AND status = 'unset'");
      const keep = db.prepare('INSERT INTO dismissed_duplicates(key, created_at) VALUES (?, ?) ON CONFLICT(key) DO NOTHING');
      let count = 0;
      // no date is stamped: a Completed from every achievement counts on the day the last one unlocked
      for (const id of ids) if (set.run(want.get(id), now, id).changes) count++;
      for (const k of skips) keep.run(k, now);
      return { ok: true, count, skipped: skips.length, stale: want.size - count };
    });
  }, { summary: 'Accept suggested statuses (all or some) and turn down others: each game still with no status and still suggested that status gets it (no date is set: a Completed with every achievement counts on its last unlock); a game in skip is not suggested that status again', body: '{ items: [{ game_id, status }], skip?: [{ game_id, status }] }', query: FIX_Q, returns: `{ ok, count, skipped, stale }.${FIX_RET}` });

  r.delete('/api/v1/games/:id', (c) => {
    const id = toInt(c.params.id);
    const synced = db.prepare('SELECT COUNT(*) n FROM entries WHERE game_id = ? AND account_id IS NOT NULL').get(id).n;
    if (synced && c.query.force !== 'true' && !dry(c)) throw new HttpError(409, 'This game comes from a synced account and would re-appear on the next sync. Hide it instead, or pass ?force=true.');
    if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(id)) throw new HttpError(404, 'Game not found');
    return fix(c, { kind: 'delete_game', label: `Deleted ${gameTitle(id)}`, scope: { games: [id], deep: true } }, () => {
      db.prepare('DELETE FROM entries WHERE game_id = ?').run(id);
      db.prepare('DELETE FROM games WHERE id = ?').run(id);
      return { ok: true, synced: !!synced };
    });
  }, { summary: 'Delete a game (manual/imported games; synced ones need ?force=true)', query: { force: 'true: a synced game too (it comes back on the next sync)', ...FIX_Q }, returns: `{ ok, synced }.${FIX_RET}` });

  r.post('/api/v1/games/:id/merge', (c) => {
    const target = toInt(c.params.id);
    const ids = arr(c.body.source_ids || c.body.ids, 'source_ids').map(Number).filter(Boolean);
    if (!ids.length) throw new HttpError(400, 'source_ids is required');
    if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(target)) throw new HttpError(404, 'Game not found');
    const names = ids.map(gameTitle);
    return fix(c, { kind: 'merge', label: `Merged ${names.join(', ')} into ${gameTitle(target)}`, scope: { games: [target, ...ids] } }, () => { mergeGames(db, target, ids); return getGame(target); });
  }, { summary: 'Merge other games into this one (duplicate tracking)', body: '{ source_ids: number[] }', query: FIX_Q, returns: `the game.${FIX_RET}` });

  // ---------- entries ----------
  r.patch('/api/v1/entries/:id', (c) => {
    const id = toInt(c.params.id);
    const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
    if (!e) throw new HttpError(404, 'Entry not found');
    if (!('excluded' in c.body)) return getGame(e.game_id);
    const ex = flag(c.body.excluded);
    const label = `${ex ? 'Stopped counting' : 'Counted'} ${entryLabel(e)} of ${gameTitle(e.game_id)}${ex ? '' : ' again'}`;
    return fix(c, { kind: ex ? 'exclude' : 'include', label, scope: { games: [e.game_id] } }, () => {
      db.prepare('UPDATE entries SET excluded = ? WHERE id = ?').run(ex, id);
      return getGame(e.game_id);
    });
  }, { summary: 'Exclude/include an entry from totals (mirrored duplicates)', body: '{ excluded: boolean }', query: FIX_Q, returns: `the game.${FIX_RET}` });

  r.post('/api/v1/entries/:id/split', (c) => {
    const id = toInt(c.params.id);
    const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
    if (!e) throw new HttpError(404, 'Entry not found');
    return fix(c, { kind: 'split', label: `Made ${entryLabel(e)} of ${gameTitle(e.game_id)} its own game`, scope: { games: [e.game_id] } }, () => getGame(splitEntry(db, id)));
  }, { summary: 'Detach an entry into its own game (undo a wrong merge)', query: FIX_Q, returns: `the new game.${FIX_RET}` });

  r.post('/api/v1/entries/:id/move', (c) => {
    const id = toInt(c.params.id);
    const target = toInt(c.body.game_id);
    const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
    if (!e) throw new HttpError(404, 'Entry not found');
    if (!db.prepare('SELECT id FROM games WHERE id = ?').get(target)) throw new HttpError(404, 'Target game not found');
    return fix(c, { kind: 'move', label: `Moved ${entryLabel(e)} of ${gameTitle(e.game_id)} to ${gameTitle(target)}`, scope: { games: [e.game_id, target] } }, () => {
      db.prepare('UPDATE entries SET game_id = ? WHERE id = ?').run(target, id); pruneEmptyGames(db);
      return getGame(target);
    });
  }, { summary: 'Move an entry to another game', body: '{ game_id }', query: FIX_Q, returns: `the game it moved to.${FIX_RET}` });

  r.post('/api/v1/entries/:id/playtime', async (c) => {
    const id = toInt(c.params.id);
    const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
    if (!e) throw new HttpError(404, 'Entry not found');
    const total = toInt(c.body.playtime_minutes);
    if (total == null || total < 0) throw new HttpError(400, 'playtime_minutes (lifetime total) is required');
    const note = textField(c.body, 'note', MAX_NOTE);
    if (total > MAX_PLAYTIME_MIN) throw new HttpError(400, `playtime_minutes cannot be more than ${MAX_PLAYTIME_MIN} (a hundred years)`);
    if (e.account_id) {
      const acc = db.prepare('SELECT platform FROM accounts WHERE id = ?').get(e.account_id);
      const report = () => sync.report(e.account_id, [{ extId: e.ext_id, title: e.title, playtimeMin: total, lastPlayedAt: toTime(c.body.last_played_at) }]);
      if (providers[acc?.platform]?.push) return report();
      // a platform Vestigo reads itself (Steam, Xbox, PlayStation, Nintendo): the total set here is
      // a fix, undone from Recent fixes, and stands only until the platform reads it - a lower
      // reading takes it back (sync.js, api_push), so the real play after it is never swallowed
      const label = `Set ${e.title}'s total to ${+(total / 60).toFixed(1)} h through the API`;
      if (dry(c)) return { dry_run: true, kind: 'api_total', label, delta: Math.max(0, total - e.playtime_min) };
      const out = await correctionAsync(db, { kind: 'api_total', label, scope: { games: [e.game_id] } }, async () => {
        const last = db.prepare('SELECT COALESCE(MAX(id), 0) n FROM sessions WHERE entry_id = ?').get(id).n;
        const res = await report();
        const now = db.prepare('SELECT playtime_min, hist FROM entries WHERE id = ?').get(id);
        if (now && now.playtime_min > e.playtime_min) {
          let prev = null; try { prev = JSON.parse(e.hist || '{}').api_push; } catch { /* unreadable: none */ }
          const made = db.prepare('SELECT id FROM sessions WHERE entry_id = ? AND id > ?').all(id, last).map((s) => s.id);
          const ap = { total: now.playtime_min, before: prev ? prev.before : e.playtime_min, at: Date.now(), sessions: [...(prev?.sessions || []), ...made] };
          db.prepare("UPDATE entries SET hist = json_set(COALESCE(hist, '{}'), '$.api_push', json(?)) WHERE id = ?").run(JSON.stringify(ap), id);
        }
        return res;
      });
      return { ...out.result, change: out.change };
    }
    // local entry: record the delta directly
    const now = Date.now();
    const delta = total - e.playtime_min;
    if (delta < 0) {
      // like a synced total (sync.report): a lower total keeps the high-water mark, so the
      // total and the entry's sessions keep adding up and nothing is counted twice later
      db.prepare('UPDATE entries SET last_played_at = COALESCE(?, last_played_at) WHERE id = ?').run(toTime(c.body.last_played_at), id);
      return { ok: true, delta: 0, ignored: 'lower than the current total' };
    }
    tx(db, () => {
      if (delta > 0) {
        db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, note, created_at) VALUES (?, 'api', 'play', ?, ?, ?, ?, ?)")
          .run(id, delta, e.last_synced_at || e.first_seen_at, now, note, now);
      }
      db.prepare('UPDATE entries SET playtime_min = ?, last_synced_at = ?, last_played_at = COALESCE(?, last_played_at) WHERE id = ?').run(total, now, toTime(c.body.last_played_at), id);
      db.prepare('INSERT INTO snapshots(entry_id, taken_at, playtime_min) VALUES (?, ?, ?)').run(id, now, total);
    });
    return { ok: true, delta };
  }, { summary: 'Report a new lifetime total for one entry; the delta becomes a session. For an entry of an account Vestigo syncs itself (Steam, Xbox, PlayStation, Nintendo) it is a fix (undone from Recent fixes) that stands until the platform reports: a lower reading takes it back, so play the platform reports after it is counted', body: '{ playtime_minutes, last_played_at? }', query: FIX_Q, returns: `the sync report.${FIX_RET}` });

  // ---------- sessions ----------
  r.get('/api/v1/sessions', (c) => {
    const q = c.query;
    const where = []; const args = [];
    const kind = q.kind || 'play';
    if (kind !== 'all') { where.push('s.kind = ?'); args.push(kind); }
    if (q.include_excluded !== 'true') where.push('s.entry_id NOT IN (SELECT id FROM entries WHERE excluded = 1)');
    if (q.game_id) { where.push('s.entry_id IN (SELECT id FROM entries WHERE game_id = ?)'); args.push(toInt(q.game_id)); }
    if (q.platform) { where.push('s.entry_id IN (SELECT id FROM entries WHERE platform = ?)'); args.push(q.platform); }
    if (q.account_id) { where.push('s.entry_id IN (SELECT id FROM entries WHERE account_id = ?)'); args.push(toInt(q.account_id)); }
    if (q.source) { where.push('s.source = ?'); args.push(q.source); }
    if (q.sync_id) { where.push('s.sync_id = ?'); args.push(toInt(q.sync_id)); }
    if (q.from) { where.push('s.sort_time >= ?'); args.push(dayBound(q.from, false)); }
    if (q.to) { where.push('COALESCE(s.started_at, s.window_start, s.window_end) <= ?'); args.push(dayBound(q.to, true)); }
    if (q.q) { where.push("s.entry_id IN (SELECT e2.id FROM entries e2 JOIN games g2 ON g2.id = e2.game_id WHERE g2.title LIKE ? ESCAPE '\\')"); args.push(likeText(q.q)); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(1000, Math.max(1, toInt(q.limit, 100)));
    const offset = clamp(q.offset, 0, 0, 1e9);
    const total = memo(db, `sess-count:${w}:${JSON.stringify(args)}`, () => db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(s.minutes),0) m FROM sessions s ${w}`).get(...args));
    // Keyset pagination: pass back `next` as ?before= to page deep into huge histories cheaply.
    const pw = [...where]; const pargs = [...args];
    const cur = /^(\d+):(\d+)$/.exec(q.before || '');
    if (cur) { pw.push('(s.sort_time < ? OR (s.sort_time = ? AND s.id < ?))'); pargs.push(Number(cur[1]), Number(cur[1]), Number(cur[2])); }
    // the achievements unlocked during each session of the page (two queries for the page)
    const items = withSessionAchievements(db, db.prepare(`${SESSION_SELECT} ${pw.length ? `WHERE ${pw.join(' AND ')}` : ''} ORDER BY s.sort_time DESC, s.id DESC LIMIT ? OFFSET ?`)
      .all(...pargs, limit, cur ? 0 : offset).map(sessionRow));
    const last = items.at(-1);
    const sortTime = (x) => x.ended_at || x.window_end || x.created_at;
    return { total: total.n, total_minutes: total.m, limit, offset, items, next: items.length === limit && last ? `${sortTime(last)}:${last.id}` : null };
  }, {
    summary: 'List sessions (newest first). Use `before` = previous `next` for fast deep paging.',
    query: { from: 'date/ISO/epoch', to: '', game_id: '', platform: '', account_id: '', source: 'sync|manual|import|api', kind: 'play|baseline|estimate|all', sync_id: '', q: 'title search', limit: 'max 1000', offset: '', before: 'cursor from `next`' },
    returns: `{ total, total_minutes, limit, offset, next, items: [session] }. session: ${SESSION_DOC}; items holds the first 5 unlocks in unlock order.`,
  });

  /** One session as the API shows it (with all its unlocks), or a 404. */
  const sessionOut = (id) => {
    const s = db.prepare(`${SESSION_SELECT} WHERE s.id = ?`).get(id);
    if (!s) throw new HttpError(404, 'Session not found');
    return withSessionAchievements(db, [sessionRow(s)], { limit: null })[0];
  };

  r.get('/api/v1/sessions/:id', (c) => sessionOut(toInt(c.params.id)),
    { summary: 'Get one session', returns: `session: ${SESSION_DOC}; items holds every unlock of the session in unlock order.` });

  r.post('/api/v1/sessions', (c) => {
    const b = c.body;
    const gameId = toInt(b.game_id);
    const minutes = toInt(b.minutes) ?? (b.hours ? Math.round(Number(b.hours) * 60) : null);
    if (!gameId || !db.prepare('SELECT id FROM games WHERE id = ?').get(gameId)) throw new HttpError(400, 'Valid game_id is required');
    if (!minutes || minutes <= 0 || minutes > 7 * 1440) throw new HttpError(400, 'minutes must be between 1 and 10080');
    const note = textField(b, 'note', MAX_NOTE);
    const now = Date.now();
    let started = timeField(b, 'started_at');
    let ended = timeField(b, 'ended_at');
    const date = timeField(b, 'date');
    if (!started && !ended && date) {
      started = date;
      // a date-only session belongs to that local day: around noon, but it never spills into
      // the next day (or past now) while it fits
      if (/^\d{4}-\d{2}-\d{2}$/.test(b.date)) {
        const dayEnd = dayBound(b.date, true) + 1;
        started = Math.max(dayBound(b.date, false), Math.min(started, dayEnd - minutes * MIN, now - minutes * MIN));
      }
      ended = started + minutes * MIN;
    }
    if (started && !ended) ended = started + minutes * MIN;
    if (!started && ended) started = ended - minutes * MIN;
    if (!started) { ended = now; started = now - minutes * MIN; }
    if (ended <= started) throw new HttpError(400, 'ended_at must be after started_at');
    if (ended > now + 5 * MIN) throw new HttpError(400, 'A session cannot end in the future');
    const logged = fix(c, { kind: 'log_session', label: `Logged ${fmtMins(minutes)} of ${gameTitle(gameId)}`, scope: { games: [gameId] } }, () => tx(db, () => {
      const e = manualEntry(db, gameId, now);
      const r2 = db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, note, created_at, confidence) VALUES (?, 'manual', 'play', ?, ?, ?, ?, ?, ?, ?, 'exact')")
        .run(e.id, minutes, started, ended, started, ended, note, now);
      db.prepare('UPDATE entries SET playtime_min = playtime_min + ?, last_played_at = MAX(COALESCE(last_played_at, 0), ?), last_synced_at = ? WHERE id = ?').run(minutes, ended, now, e.id);
      if (b.status && STATUSES.includes(b.status)) {
        const was = db.prepare('SELECT status FROM games WHERE id = ?').get(gameId).status;
        db.prepare('UPDATE games SET status = ?, updated_at = ? WHERE id = ?').run(b.status, now, gameId);
        // ("Beat it" with the session: that session dates it)
        if (was !== b.status) stampStatusDate(db, gameId, b.status, { now });
      }
      return Number(r2.lastInsertRowid);
    }), (id, change) => ({ ...sessionOut(id), change }));
    return logged;
  }, { summary: 'Log a manual session', body: '{ game_id, minutes|hours, started_at?|ended_at?|date?, note?, status? }', query: FIX_Q, returns: `the session, as GET /sessions/{id}.${FIX_RET}` });

  function changeSession(id, patch) {
    const s = db.prepare('SELECT s.*, e.platform, e.account_id FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.id = ?').get(id);
    if (!s) throw new HttpError(404, 'Session not found');
    const local = s.source === 'manual' || s.source === 'import' || s.source === 'api';
    const sets = []; const args = [];
    if ('note' in patch) { sets.push('note = ?'); args.push(textField(patch, 'note', MAX_NOTE)); }
    if ('kind' in patch) {
      if (!['play', 'baseline'].includes(patch.kind)) throw new HttpError(400, 'kind must be play or baseline');
      // history is never recorded as play: it can only leave the stats
      if (patch.kind === 'play' && s.source === 'inferred') throw new HttpError(400, 'pre-tracking history cannot be counted as tracked play');
      sets.push('kind = ?'); args.push(patch.kind);
    }
    let st = 'started_at' in patch ? timeField(patch, 'started_at') : s.started_at;
    const en = 'ended_at' in patch ? timeField(patch, 'ended_at') : s.ended_at;
    // times sent back as they are (a client echoing the session) are no change
    let times = st !== s.started_at || en !== s.ended_at;
    if (times && st && en && en <= st) throw new HttpError(400, 'ended_at must be after started_at');
    // as when it is logged: an edit must not move a session into days that have not happened
    if (times && Math.max(st || 0, en || 0) > Date.now() + 5 * MIN) throw new HttpError(400, 'A session cannot end in the future');
    if ('minutes' in patch) {
      const m = toInt(patch.minutes);
      if (!m || m <= 0 || m > 7 * 1440) throw new HttpError(400, 'minutes must be between 1 and 10080');
      if (!local) throw new HttpError(400, 'Minutes of synced sessions come from the platform; change kind to "baseline" to drop it from stats instead');
      // an exact session spans its minutes: new minutes alone keep the end and move the start
      // (a wider span, e.g. from an import, is kept while they fit in it); times changed with
      // them must leave room for them
      if (st && en && !times && m !== s.minutes && (en - st === s.minutes * MIN || m * MIN > en - st)) { st = en - m * MIN; times = true; }
      else if (st && en && times && m * MIN > en - st) throw new HttpError(400, 'minutes do not fit between started_at and ended_at');
      sets.push('minutes = ?'); args.push(m);
      db.prepare('UPDATE entries SET playtime_min = MAX(0, playtime_min + ?) WHERE id = ?').run(m - s.minutes, s.entry_id);
    }
    if (times) {
      sets.push('started_at = ?', 'ended_at = ?'); args.push(st, en);
      if (local) { sets.push('window_start = ?', 'window_end = ?'); args.push(st, en); }
    }
    if (sets.length) db.prepare(`UPDATE sessions SET ${sets.join(', ')} WHERE id = ?`).run(...args, id);
  }

  function removeSession(id) {
    const s = db.prepare('SELECT s.*, e.account_id FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.id = ?').get(id);
    if (!s) throw new HttpError(404, 'Session not found');
    if (s.source === 'sync' || (s.source === 'inferred' && s.account_id != null)) {
      // Lifetime playtime comes from the platform, so a synced session (or the dated history
      // of a synced game) can only be dropped from period stats (converted to baseline), not
      // truly deleted: a lower total would come back as new play on the next sync.
      db.prepare("UPDATE sessions SET kind = 'baseline', note = COALESCE(note, 'Removed from stats') WHERE id = ?").run(id);
      return 'baseline';
    }
    db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    db.prepare('UPDATE entries SET playtime_min = MAX(0, playtime_min - ?) WHERE id = ?').run(s.minutes, s.entry_id);
    return 'deleted';
  }

  const sessionName = (id) => {
    const s = db.prepare('SELECT s.minutes, e.game_id FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.id = ?').get(id);
    if (!s) throw new HttpError(404, 'Session not found');
    return `the ${fmtMins(s.minutes)} session of ${gameTitle(s.game_id)}`;
  };
  r.patch('/api/v1/sessions/:id', (c) => {
    const id = toInt(c.params.id);
    const name = sessionName(id);
    const k = c.body.kind;
    const label = k === 'baseline' ? `Counted ${name} in the lifetime total only` : k === 'play' ? `Counted ${name} in charts again` : `Edited ${name}`;
    return fix(c, { kind: 'edit_session', label, scope: { sessions: [id] } }, () => { changeSession(id, c.body); return id; }, (sid, change) => ({ ...sessionOut(sid), change }));
  }, { summary: 'Edit a session (note, times, kind; minutes for manual sessions)', body: '{ note?, started_at?, ended_at?, kind?, minutes? }', query: FIX_Q, returns: `the session, as GET /sessions/{id} (its unlocks follow its new times).${FIX_RET}` });

  r.delete('/api/v1/sessions/:id', (c) => {
    const id = toInt(c.params.id);
    const name = sessionName(id);
    return fix(c, { kind: 'delete_session', label: (res) => (res === 'baseline' ? `Took ${name} out of charts` : `Deleted ${name}`), scope: { sessions: [id] } }, () => removeSession(id));
  }, { summary: 'Delete a manual session, or drop a synced one from stats (becomes baseline)', query: FIX_Q, returns: `{ ok, result: deleted | baseline }.${FIX_RET}` });

  r.post('/api/v1/sessions/bulk', (c) => {
    const ids = [...new Set(arr(c.body.ids, 'ids').map(Number).filter(Boolean))]; // a repeated id acts once
    const action = c.body.action;
    if (!['baseline', 'play', 'delete'].includes(action)) throw new HttpError(400, 'action must be baseline, play or delete');
    const n = `${ids.length} session${ids.length === 1 ? '' : 's'}`;
    const label = action === 'delete' ? `Deleted or took ${n} out of charts` : action === 'baseline' ? `Counted ${n} in the lifetime total only` : `Counted ${n} in charts again`;
    return fix(c, { kind: 'bulk_sessions', label, scope: { sessions: ids } }, () => { for (const id of ids) action === 'delete' ? removeSession(id) : changeSession(id, { kind: action }); return { ok: true, count: ids.length }; });
  }, { summary: 'Bulk convert sessions to baseline/play or delete', body: '{ ids: number[], action: "baseline"|"play"|"delete" }', query: FIX_Q, returns: `{ ok, count }.${FIX_RET}` });

  // ---------- stats ----------
  r.get('/api/v1/stats', (c) => {
    const opts = { range: c.query.range, group: c.query.group, gameId: toInt(c.query.game_id), platform: c.query.platform, weekStartsOn: settings.get('week_starts_on'), estimates: estimatesParam(c.query, settings) };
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
  r.get('/api/v1/stats/heatmap', (c) => heatmap(db, { year: c.query.year, gameId: toInt(c.query.game_id), estimates: estimatesParam(c.query, settings) }), { summary: 'Minutes per day for a year', query: { year: '', game_id: '', estimates: 'include|exclude|only' } });
  r.get('/api/v1/stats/year/:year', (c) => {
    if (!/^\d{4}$/.test(c.params.year)) throw new HttpError(400, 'year must be YYYY');
    return yearInReview(db, toInt(c.params.year), { weekStartsOn: settings.get('week_starts_on'), estimates: estimatesParam(c.query, settings) });
  }, { summary: 'Year in review', query: { estimates: 'include|exclude' },
    returns: '{ year, total_minutes, ..., completed (games completed (100%) in the year), beaten (games beaten in it), finished (beaten or completed, a game once), '
      + 'finished_list: [{ game_id, title, cover_url, kind: beaten | completed, on (YYYY | YYYY-MM | YYYY-MM-DD), from: set | achievements }] (oldest first, at most 50), '
      + 'finished_undated (finished games with no date: in no year until one is given), story: { parts: [text | { g, t } | { b }] } | null (the year in a few sentences: what it opened with, a month one game ruled, what took its last months, new games and finishes) }. By the dates of PATCH /games/{id}/dates, never by when a game was last edited' });
  r.get('/api/v1/stats/years', () => {
    // years with play that counts (an excluded entry's play is in no stats)
    const first = db.prepare('SELECT MIN(day) d FROM play_days WHERE excluded = 0 AND estimated IN (0, 1)').get().d;
    const ys = [];
    if (first) for (let y = new Date().getFullYear(); y >= Number(first.slice(0, 4)); y--) if (db.prepare('SELECT 1 FROM play_days WHERE excluded = 0 AND estimated IN (0, 1) AND day >= ? AND day <= ? LIMIT 1').get(`${y}-01-01`, `${y}-12-31`)) ys.push(y);
    const cur = new Date().getFullYear();
    if (!ys.includes(cur)) ys.unshift(cur);
    return ys;
  }, { summary: 'Years that have play data' });
  r.get('/api/v1/achievements/overview', (c) => memo(db, `ach-overview:${c.query.limit || ''}`, () => achievementOverview(db, { limit: clamp(c.query.limit, 12, 1, 50) })), {
    summary: 'Every achievement and trophy across games: lifetime totals and per platform (Gamerscore, platinums), the latest and the rarest unlocks, the games closest to 100% and the ones completed',
    query: { limit: 'list length (default 12, max 50)' },
    returns: '{ totals: { unlocked, total, percent, points, points_total, platinum, games, completed }, platforms: [...], recent: [achievement + game_id, title, cover_url], rarest: [...], closest: [{ game_id, title, unlocked, total, percent, left }], completed: [{ game_id, title, platform, platforms, total, platinum, completed_at }] (one a game) }',
  });
  r.get('/api/v1/stats/achievements', (c) => {
    if (c.query.group && !['day', 'week', 'month', 'year'].includes(c.query.group)) throw new HttpError(400, 'group must be day, week, month or year');
    return achievementStats(db, { range: c.query.range, group: c.query.group, platform: c.query.platform || null, weekStartsOn: settings.get('week_starts_on'), limit: clamp(c.query.limit, 10, 1, 100) });
  }, {
    summary: 'Achievement / trophy stats for a range: unlocks per period, rarest unlocks, games completed, totals, completion of played games',
    query: { range: '7d|30d|90d|365d|week|month|year|all|year:2026|month:2026-05 (default 30d)', group: 'day|week|month|year (default: by the range\'s length, as /stats)', platform: 'steam|xbox|psn', limit: 'rarest / completed list length (default 10, max 100)' },
    returns: '{ range: { from, to, label, group }, unlocked, points (gamerscore), grades: { platinum, gold, silver, bronze } - all unlocked in the range (all time: also those with no date, counted in undated); undated; '
      + 'series: [{ key, unlocked, points }] per group; rarest: [achievement + { game_id, title, cover_url }] unlocked in the range, rarest first; '
      + 'completed: [{ entry_id, game_id, title, cover_url, platform, total, unlocked, platinum, completed_at }] completed in the range, newest first; completed_count; '
      + 'totals (all time): { unlocked, total, percent, points, points_total, grades, entries (titles with achievements), completed }; '
      + 'completion: { entries (played titles with achievements), average_percent, buckets: [{ label, min, max, count }] (0%, 1-24%, 25-49%, 50-74%, 75-99%, 100%) } }. '
      + 'Excluded entries are left out.',
  });

  // ---------- insights (charts: punchcard, lengths, stacks, timelines, library, records) ----------
  // Tracked play and estimated history are always reported apart; views that need a real time
  // of day (punchcard, session lengths, day / week / streak records) are tracked play only.
  const RANGE_Q = '7d|30d|90d|365d|week|month|year|all|year:2026|month:2026-05';
  const EST_Q = 'include|exclude|only (default: the stats_estimates setting)';
  const groupParam = (g, allowed = ['day', 'week', 'month', 'year']) => {
    if (g != null && g !== '' && !allowed.includes(g)) throw new HttpError(400, `group must be ${allowed.join(', ')}`);
    return g || undefined;
  };
  const insightOpts = (c) => ({ gameId: toInt(c.query.game_id), platform: c.query.platform || null, weekStartsOn: settings.get('week_starts_on') });
  const SESSION_REF_DOC = '{ session_id, minutes, game_id, title, cover_url, platform, started_at (null unless exact), ended_at, day (local, of the end), precise }';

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
    range: c.query.range || '365d', group: groupParam(c.query.group), limit: clamp(c.query.limit, 10, 1, 50), estimates: estimatesParam(c.query, settings), ...insightOpts(c),
  }), {
    summary: '"When did I play what": the top games of a range with minutes per week / month (swimlanes), the most played game of each month, and the range in eras',
    query: { range: `${RANGE_Q} (default 365d)`, group: 'week|month (default: week up to 200 days, else month; day|year also accepted)', limit: 'games (default 10, max 50)', platform: '', estimates: EST_Q },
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
  r.get('/api/v1/games/:id/stats', (c) => gameCurve(db, toInt(c.params.id), { group: groupParam(c.query.group) || 'month', estimates: estimatesParam(c.query, settings), weekStartsOn: settings.get('week_starts_on') }), {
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
      + 'backlog: { count, minutes, median_days, buckets: [{ label, min_days, max_days, games }], oldest: [{ game_id, title, cover_url, since, days, minutes }] } (status backlog; age from the date added, else from when it entered Vestigo), '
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
  r.get('/api/v1/stats/style', (c) => playStyle(db, { range: c.query.range || '365d', platform: c.query.platform || null, weekStartsOn: settings.get('week_starts_on'), limit: clamp(c.query.limit, 10, 1, 50) }), {
    summary: 'How you play: focus per week, what became of the games started, staying power, comebacks (tracked play only)',
    query: { range: '7d|30d|90d|365d|year:2026|all (default 365d)', platform: '', limit: 'games listed per part (default 10)' },
    returns: '{ range, rules, focus: { weeks, games_per_week, median_top_share, style: focused|balanced|varied, series: [{ key, games, minutes, top_share, partial? (the week under way: not in the medians) }] } | null, '
      + 'starts: { count, outcomes: { finished, playing, invested, faded, tried, dropped }, median_minutes, median_days, items: [{ game_id, title, first_day, last_day, minutes, days, span_days, outcome, early_share }] }, '
      + 'staying_power: { games, median_early_share, median_span_days } | null, comebacks: { count, items: [{ game_id, title, returned_on, gap_days, minutes_since }] } }',
  });
  r.get('/api/v1/stats/tags', (c) => tagStats(db, { kind: c.query.kind || 'genre', range: c.query.range || '365d', group: c.query.group, platform: c.query.platform || null, estimates: estimatesParam(c.query, settings), weekStartsOn: settings.get('week_starts_on'), limit: clamp(c.query.limit, 12, 1, 50) }), {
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
  r.get('/api/v1/stats/milestones', (c) => {
    const category = c.query.category || null;
    if (category && !CATEGORIES.includes(category)) throw new HttpError(400, `category must be one of ${CATEGORIES.join(', ')}`);
    return milestones(db, { limit: clamp(c.query.limit, 60, 1, 1000), all: c.query.all === 'true', category });
  }, {
    summary: 'Career milestones: the round numbers of your whole history, tracked and estimated, each with the day it was reached as precisely as the evidence allows, and the ones coming up. '
      + 'Playtime (in all, by year, by platform, 100+ hours in a game), library (games played, platforms, decades of releases, old games, launch days), genres, series, achievements, the career (its years and decades) and habits (tracked play)',
    tag: 'stats',
    query: {
      limit: 'milestones listed, newest first (default 60, max 1000)', all: 'true = every milestone reached; otherwise the notable ones: of each kind, the three highest rungs you have reached, and every career first',
      category: CATEGORIES.join('|'),
    },
    returns: '{ day, first_day (your first known play), first_precision, total, notable_total, counts: { kind: n }, categories: { category: n }, years: [{ year, n }] (newest first), '
      + `reached: [{ id, kind (${Object.keys(MARKS).join('|')}), category, text, value, tier (the rung on its ladder), notable, day | null (date unknown: only undated history reaches it), `
      + 'precision: day|month|year|null (estimated history: "around March 2015" or "in 2015"), basis: tracked|estimated|unlock|platform|undated, subject?, game_id?, title?, detail? }] newest first, undated last, '
      + 'coming: [{ id, kind, category, text, target, current (in the unit of target), percent, subject?, game_id?, title? }] nearest first }',
  });
  r.get('/api/v1/franchises', (c) => franchiseList(db, { q: String(c.query.q || ''), limit: clamp(c.query.limit, 500, 1, 2000) }), {
    summary: 'Franchises with games of yours, most played first: the big ones curated (every main entry in release order, the ones you do not own too, in eras, with remakes, remasters and re-releases linked to the games they are versions of), the rest from IGDB and the titles',
    tag: 'stats',
    query: { q: 'name contains', limit: 'max 2000 (default 500)' },
    returns: '{ total, curated, items: [{ id, name, curated, games, played, finished, minutes (history included), first_day, last_day, released: { from, to } (years), '
      + 'mainline: { total, owned, played, in_played, played_in, finished } | null (curated only; owned in any version, played as itself, a remake or a remaster; in_played: main games only in a collection you played, whose titles are played_in), '
      + 'next: { title, year, kind, game_id, owned, via (the version or collection you have it in), play_as: { title, year, kind } | null (a version of it you could play, when you have none), earlier (none after your latest: the closest before it) } | null, '
      + 'covers: [url], era_count, your_era: { index, name, from, to } | null (the era you played most) }] }',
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
      + 'your_order: { games: [{ id, title, first_day, year }], in_release_order, pairs }, story: [item keys] | null (the order of the story, where it differs)',
  });
  r.get('/api/v1/stats/findings', (c) => findings(db, { range: c.query.range || '365d', platform: c.query.platform || null, estimates: c.query.estimates === 'exclude' ? 'exclude' : 'include',
    weekStartsOn: settings.get('week_starts_on'), limit: clamp(c.query.limit, 8, 1, 20) }), {
    summary: 'Findings: what stands out in a range that you would not think to look for (how long after release you play games, how much one game or series takes, the day that carries your week, play after midnight, what you start and finish, rare unlocks, engines)',
    tag: 'stats',
    query: { range: '7d|30d|90d|365d|year:2026|all (default 365d)', platform: '', estimates: 'include|exclude', limit: 'findings returned (default 8)' },
    returns: '{ range: { from, to, label }, findings: [{ id, title, score, parts: [text | { g: game id, t: title } | { d: YYYY-MM-DD, p: day|month|year } | { b: a figure } | { l: href, t: text }] }] } the most telling first',
  });
  r.get('/api/v1/legends', () => legends(db, settings), {
    summary: 'Legends: the stories in your career - eras of your own (and eras found in your play, to adopt), then the series, makers, console generations, trends, genres and platforms found in your library, the most played first',
    tag: 'stats',
    returns: '{ career, eras: [...], suggested: [{ key, name, from, to (null: still going), minutes, why, game?: { id, title, cover_url } }] (stretches that stand out: the months one game led, the years one platform held; POST them to /legends/eras to adopt), '
      + 'series: [...] (the top 8; series_total in all, the rest under GET /franchises), makers, generations (oldest first), trends, genres, platforms }, each a card: '
      + '{ kind: series|maker|generation|trend|genre|platform|era|career, id, name, tagline?, games, played, minutes (history included), from, to (the years you played it), top (its most played game), covers: [url], '
      + 'from_day?, to_day? (an era, a generation), note?, unlocks?, unlock_games?, weekly? (an era: achievements unlocked in it, the games they are in, and its hours a week), peak?: { from, to } (the years a trend was at its height) }',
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
      + 'series_detail (a series: as GET /franchises/:key), generation: { short, from_day, to_day }, peak: { from, to } (a trend), era, milestones (an era of your own: the badges earned in it) '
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
  r.patch('/api/v1/legends/eras/:id', (c) => updateEra(settings, toInt(c.params.id), c.body), { summary: 'Change an era of your own (any of name, from, to, note)', tag: 'stats', returns: '{ id, name, from, to, note }' });
  r.delete('/api/v1/legends/eras/:id', (c) => removeEra(settings, toInt(c.params.id)), { summary: 'Remove an era of your own (your play is untouched)', tag: 'stats', returns: '{ ok }' });
  r.get('/api/v1/games/:id/forecast', (c) => {
    const f = finishForecast(db, toInt(c.params.id));
    if (!f) throw new HttpError(404, 'Game not found');
    return f;
  }, {
    summary: 'When a game will be finished at the pace it is played: IGDB\'s typical time, scaled by how your finished games compared with it, less what is played',
    tag: 'stats',
    returns: '{ available: false, reason: finished|dropped|no_typical_time } | { available: true, typical_minutes, basis: main|extra, pace_ratio, personal_pace, expected_minutes, played_minutes, '
      + 'remaining_minutes, percent, weekly_minutes (tracked, last four weeks), weeks, finish_day (null unless state is playing), state: playing|idle|past, text }',
  });

  // ---------- IGDB (optional game metadata) ----------
  const igdb = () => { if (!app.igdb) throw new HttpError(404, 'IGDB is not available'); return app.igdb; };
  const igdbCall = async (fn) => {
    try { return await fn(); } catch (err) { if (err instanceof HttpError) throw err; throw new HttpError(err.auth ? 422 : err.status === 404 ? 404 : 502, err.message); }
  };
  r.get('/api/v1/igdb/status', () => igdb().status(), {
    summary: 'IGDB metadata: set up or not, the pass running now, and how many games are matched',
    returns: '{ configured, credentials, from_env, enabled, running, phase, done, total, started_at, last_run_at, last_error, last_counts, coverage: { total, matched, unmatched, pending, by: { steam, title, manual } } }',
  });
  r.post('/api/v1/igdb/test', () => igdbCall(async () => { await igdb().token(true); await igdb().query('games', 'fields name; limit 1;'); return { ok: true }; }), { summary: 'Check the IGDB (Twitch) client id and secret' });
  r.post('/api/v1/igdb/run', () => {
    const i = igdb();
    if (!i.configured()) throw new HttpError(409, 'Set up IGDB first (a Twitch client id and secret)');
    i.kick?.();
    return i.status();
  }, { summary: 'Match and refresh game metadata now (in the background)' });
  r.get('/api/v1/igdb/search', (c) => {
    const q = String(c.query.q || '').trim();
    if (!q) throw new HttpError(400, 'q is required');
    return igdbCall(() => igdb().lookup(q));
  }, { summary: 'Search IGDB by title (to pick a match by hand, or a game to add)', query: { q: 'title' }, returns: '[{ id, name, year, release_date (ms), platforms (short names), cover_url, thumb_url, main, url }]' });
  r.put('/api/v1/games/:id/meta', (c) => {
    const id = toInt(c.params.id);
    if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(id)) throw new HttpError(404, 'Game not found');
    const v = c.body.igdb_id;
    if (v !== null && !(Number.isInteger(v) && v > 0)) throw new HttpError(400, 'igdb_id must be an IGDB game id, or null for "no match"');
    return igdbCall(async () => {
      const out = await correctionAsync(db, { kind: 'match', label: (rec) => (rec ? `Matched ${gameTitle(id)} to ${rec.name || 'a game'} on IGDB` : `Marked ${gameTitle(id)} as not on IGDB`), scope: { games: [id] } }, () => igdb().setMatch(id, v));
      return { ...gameMeta(db, id), change: out.change };
    });
  }, { summary: 'Match a game to an IGDB game by hand (kept: never matched again on its own), or null: it has none', body: '{ igdb_id: number | null }' });
  r.delete('/api/v1/games/:id/meta', (c) => {
    const id = toInt(c.params.id);
    const out = fix(c, { kind: 'unmatch', label: `Let Vestigo find ${gameTitle(id)} on IGDB again`, scope: { games: [id] } }, () => {
      db.prepare('DELETE FROM game_meta WHERE game_id = ?').run(id);
      db.prepare('DELETE FROM game_tags WHERE game_id = ?').run(id);
      return { ok: true };
    });
    if (!out.dry_run) app.igdb?.kick?.();
    return out;
  }, { summary: 'Forget a game\'s metadata: it is matched again automatically', query: FIX_Q, returns: `{ ok }.${FIX_RET}` });

  r.get('/api/v1/stats/records', (c) => records(db, { range: c.query.range || 'all', group: groupParam(c.query.group, ['month', 'year']), estimates: estimatesParam(c.query, settings), ...insightOpts(c) }), {
    summary: 'Records and highlights: longest session, biggest day, best week / month, longest streak, most played game per period, first tracked session',
    query: { range: `${RANGE_Q} (default all)`, group: 'month|year for most_played_by (default: year for ranges over 400 days, else month)', game_id: '', platform: '', estimates: `${EST_Q} - most played only; the other records are tracked play` },
    returns: `{ range: { from, to, label }, estimates, tracked_minutes, estimated_minutes, sessions, days_played, games_played, longest_session: ${SESSION_REF_DOC} | null, first_session: (same) | null, `
      + 'biggest_day: { day, minutes } | null, best_week: { key, from, to (days; weeks start on week_starts_on), minutes } | null, best_month: { key, minutes } | null, '
      + 'longest_streak: { days, from, to } | null (in the range), current_streak (days, ending today or yesterday), '
      + 'most_played: { game_id, title, cover_url, minutes, estimated_minutes, share } | null, most_played_by: { group, items: [{ key, game_id, title, cover_url, minutes, estimated_minutes, share }] }, '
      + 'weekday: number[7] (tracked minutes, 0 = Sunday), hours: number[24] (exact sessions), '
      + 'highlights: [{ id (longest_session|biggest_day|best_week|longest_streak|most_played|favorite_weekday|time_of_day|first_session), text (an English one-liner from a fixed template), value, unit (minutes|days|percent), ...the ids / days it refers to }] }',
  });

  // ---------- what should I play? ----------
  const PICK_DOC = '{ game_id, title, cover_url, platforms: string[], status, rating (0-10) | null, favorite, minutes (lifetime), score (0-100), mode_match (false: no game has what the mode looks for, this is the closest), '
    + 'reasons: [{ id (fit|recent|momentum|finish|dusty|fresh|favorite|rating|status|played (only when nothing else stands out), or fit_long: sessions run longer than the time given), text (an English line with the numbers), value (the number the line is built on: minutes, a percent, days, a rating, a status) }] (the strongest first, at most 3 plus fit_long), '
    + 'typical_session_minutes (median tracked session of the game), typical_session_source (game | overall: the player\'s median, the game has fewer than 2 sessions | default: 60, nothing tracked), '
    + 'last_played_at | null, achievements: { unlocked, total, percent } | null, launch_url (steam://rungameid/... for a synced Steam game) | null }';
  r.get('/api/v1/suggest', (c) => {
    const q = c.query;
    const exclude = String(q.exclude || '').split(',').map((x) => toInt(x)).filter((x) => x != null);
    return suggest(db, {
      minutes: q.minutes, mode: q.mode || 'auto', platform: q.platform, count: clamp(q.count, 3, 1, 10),
      seed: q.seed, exclude, chase: q.chase === 'true' || q.chase === '1',
    });
  }, {
    summary: 'What should I play? A few picks from the library for the time you have, each with plain-language reasons',
    query: {
      minutes: 'time you have: 5..1440, or long (a long session; 4h). Omitted: any length (quick mode assumes 30)',
      mode: `${Object.entries(MODES).map(([k, m]) => `${k} (${m.label})`).join(' | ')}; default auto`,
      platform: 'only games owned on these platforms (comma list: steam,xbox,psn,manual,...)',
      count: 'picks, 1..10 (default 3): the first is the main pick, the rest alternates',
      seed: 'integer; the same inputs and seed give the same picks (default: today\'s date as YYYYMMDD). Pick again: seed + 1 with exclude',
      exclude: 'game ids already shown (comma list), left out of this answer',
      chase: 'true = also beaten games that have achievements left (chasing completion)',
    },
    returns: `{ mode, mode_label, minutes (the time used for the fit, null = any), long, platform, chase, seed, count, typical_session_minutes (the player's median tracked session) | null, picks: [${PICK_DOC}], `
      + 'considered (games scored), excluded_counts: { hidden, excluded (every entry excluded as a double count), wishlist, completed, dropped, beaten (unless chase and achievements are left), never, snoozed, platform, shown (exclude), just_played (the most played game of the last 3 days; not in keep mode) }, note }. '
      + 'Never suggested: hidden, excluded or wishlist games, completed and dropped ones, and games snoozed or marked never (POST /suggest/feedback). '
      + 'Signals (each 0..1, weighed per mode): fit (typical session vs the time given), recent (tracked play in 14 days), momentum (60 days of play, none in the last 14), finish (achievement completion, few left), '
      + 'dusty (2h+ played, untouched 180+ days), fresh (under 1h played), pref (favorite / rating), status (playing > backlog > paused > beaten > unset). What is installed is unknown.',
  });
  r.get('/api/v1/suggest/feedback', () => feedbackList(db), {
    summary: 'Games snoozed ("Not now") or never to be suggested, to list and undo',
    returns: '{ items: [{ game_id, title, cover_url, action: snooze | never, until (snooze: suggested again from then) | null, created_at }], snoozed, never } (expired snoozes are left out)',
  });
  r.post('/api/v1/suggest/feedback', (c) => setFeedback(db, c.body), {
    summary: 'Not now (snooze a game for some days), never suggest it, or reset either',
    body: '{ game_id, action: snooze | never | reset, days? (snooze: 1..365, default 7) }',
    returns: '{ ok, game_id, action, until | null }',
  });

  // ---------- duplicates ----------
  r.get('/api/v1/duplicates', (c) => {
    const d = findDuplicates(db, { threshold: Number(c.query.threshold) || 0.8, limit: clamp(c.query.limit, 300, 1, 5000) });
    return c.query.summary === 'true' ? { counts: d.counts } : d;
  }, { summary: 'Merge suggestions, double-counted entries, cross-platform games (each list capped; see counts)', query: { threshold: '0..1 (default 0.8)', limit: 'per list, default 300', summary: 'true = counts only' } });
  r.post('/api/v1/duplicates/dismiss', (c) => {
    if (!c.body.key) throw new HttpError(400, 'key is required');
    const key = String(c.body.key);
    const games = (key.match(/\d+/g) || []).map(Number);
    const names = key.startsWith('merge:') ? games.map(gameTitle).join(' and ') : null;
    const label = names ? `Kept ${names} as separate games` : key.startsWith('split:') ? `Kept ${gameTitle(games[0])} as one game` : 'Kept both copies counted';
    return fix(c, { kind: 'dismiss', label, scope: { keys: [key], games: key.startsWith('merge:') ? games : [] } }, () => {
      db.prepare('INSERT OR IGNORE INTO dismissed_duplicates(key, created_at) VALUES (?, ?)').run(key, Date.now());
      return { ok: true };
    });
  }, { summary: 'Dismiss a duplicate suggestion', body: '{ key }', query: FIX_Q, returns: `{ ok }.${FIX_RET}` });
  r.post('/api/v1/duplicates/undismiss', (c) => {
    if (!c.body.key) throw new HttpError(400, 'key is required');
    db.prepare('DELETE FROM dismissed_duplicates WHERE key = ?').run(String(c.body.key));
    return { ok: true };
  }, { summary: 'Bring back one dismissed duplicate (undo Ignore / Not the same)', body: '{ key }' });
  r.delete('/api/v1/duplicates/dismissed', () => {
    // (the table also keeps answers that are not about duplicates: Still playing? and turned-down status suggestions)
    db.prepare("DELETE FROM dismissed_duplicates WHERE key NOT LIKE 'still:%' AND key NOT LIKE 'suggest:%'").run();
    return { ok: true };
  }, { summary: 'Bring back every dismissed duplicate (merge suggestions and double counts)' });

  // ---------- accounts & syncs ----------
  r.get('/api/v1/accounts', () => db.prepare(`SELECT a.*, (SELECT COUNT(*) FROM entries e WHERE e.account_id = a.id) games,
      (SELECT COALESCE(SUM(playtime_min),0) FROM entries e WHERE e.account_id = a.id AND e.excluded = 0) minutes FROM accounts a ORDER BY a.id`).all()
    .map(parseAccount).map((a) => publicAccount(a, sync)), { summary: 'List linked accounts' });

  const testAccount = async (c) => {
    const platform = String(c.body.platform || '');
    if (offered && platform !== 'custom' && !offered.includes(platform)) throw new HttpError(400, `${platform} isn't available in this app`);
    const config = objectField(c.body, 'config') || {};
    requireFields(platform, config);
    const p = providers[platform];
    if (p.push) return { ok: true, games: 0 };
    const warnings = [];
    let calls = 0;
    const ctx = {
      http: (url, opts, cfg = {}) => httpJson(url, opts, { ...cfg, onResult: () => { calls++; } }),
      // a test only samples: never spend an hourly budget (Xbox) before the real import runs
      getEntry: () => null, warn: (m) => warnings.push(m), remainingBudget: (limit) => Math.ceil(limit * 0.15) + 3, stopped: () => false, signIns,
    };
    const fake = { id: 0, platform, config, state: {} };
    let res;
    try {
      res = await p.fetchLibrary(fake, ctx);
      c.checked = res.state || {}; // (who it signed in as: Connect refuses a second account for the same one)
    } catch (err) {
      // the platform said no: never relay its status (its 401 is not a Vestigo login, a
      // missing one is not an internal error) - rejected credentials 422, anything else 502
      if (!(err instanceof ProviderError)) throw err;
      throw new HttpError(err.auth ? 422 : 502, err.message);
    }
    let presence = null;
    if (p.presence) {
      try { const pr = await p.presence({ ...fake, state: res.state || {} }, ctx); presence = pr ? (pr.unavailable || `ok (${pr.playing.length ? `playing ${pr.playing.map((x) => x.title || x.extId).join(', ')}` : 'not playing'})`) : 'skipped'; } catch (err) { presence = `unavailable: ${err.message}`; }
    }
    const withDates = res.items.filter((i) => i.lastPlayedAt || i.firstPlayedAt).length;
    return {
      ok: true, games: res.items.length, played: res.items.filter((i) => i.playtimeMin > 0).length, minutes: res.items.reduce((a, i) => a + (i.playtimeMin || 0), 0),
      with_dates: withDates, presence, api_calls: calls,
      warning: [res.info?.deferred ? `Sampled a few of ${res.info.titles} titles; the full import runs within the hourly API limit after saving` : res.warning, ...warnings].filter(Boolean).join('; ') || null,
      account_created_at: res.state?.account_created_at || null, sample: res.items.slice(0, 5).map((i) => i.title),
    };
  };
  r.post('/api/v1/accounts/test', testAccount, { summary: 'Test credentials without saving', body: '{ platform, config }' });
  // the same sign-in linked twice brings the same library in twice and doubles every hour
  const refuseTwice = (platform, config, state) => {
    const twin = linkedAlready(db.prepare('SELECT * FROM accounts').all().map(parseAccount), platform, config, state);
    if (twin) throw new HttpError(409, `This ${providers[platform].label} account is already connected, as “${twin.name}”. Edit that one instead.`);
  };

  r.post('/api/v1/accounts', async (c) => {
    const platform = String(c.body.platform || '');
    if (offered && platform !== 'custom' && !offered.includes(platform)) throw new HttpError(400, `${platform} isn't available in this app`);
    const config = objectField(c.body, 'config') || {};
    requireFields(platform, config);
    let schedule = null;
    if (objectField(c.body, 'schedule')) {
      const v = validateSettings(c.body.schedule);
      if (v.errors.length) throw new HttpError(400, v.errors.join('; '));
      schedule = JSON.stringify(v.values);
    }
    refuseTwice(platform, config);
    // check: true (the Connect sheet) tries the sign-in first, as Test does: one the platform refuses
    // is not saved (422, or 502 when the platform could not be reached), and nothing is imported
    if (c.body.check === true && !providers[platform].push) {
      await testAccount(c);
      refuseTwice(platform, config, c.checked); // (and again after the wait: another request may have linked it meanwhile)
    }
    const name = String(c.body.name || providers[platform].label).slice(0, 80);
    const enabled = c.body.enabled == null ? 1 : boolField(c.body, 'enabled');
    const id = Number(db.prepare('INSERT INTO accounts(platform, name, config, enabled, schedule, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(platform, name, JSON.stringify(config), enabled, schedule, Date.now()).lastInsertRowid);
    if (!providers[platform].push && c.body.sync !== false) background(sync.sync(id, 'initial'), app.log, 'First sync');
    return publicAccount(sync.account(id), sync);
  }, { summary: 'Link an account (starts the initial import). The same sign-in twice is refused (409); check: true tries the sign-in first and saves nothing when it fails (422 refused, 502 out of reach)', body: '{ platform, name?, config, enabled?, schedule?, sync?, check? }' });

  r.patch('/api/v1/accounts/:id', (c) => {
    const a = sync.account(toInt(c.params.id));
    if (!a) throw new HttpError(404, 'Account not found');
    const b = c.body;
    const config = { ...a.config };
    const enabled = 'enabled' in b ? boolField(b, 'enabled') : (a.enabled ? 1 : 0);
    objectField(b, 'schedule');
    for (const [k, v] of Object.entries(objectField(b, 'config') || {})) {
      if (typeof v === 'string' && v.startsWith('••••••')) continue; // masked, unchanged
      config[k] = v;
    }
    let state = a.state;
    // credentials changed -> drop cached tokens (other settings, e.g. presence, keep what the account learned)
    const creds = (cfg) => JSON.stringify((providers[a.platform]?.fields || []).filter((f) => f.required || f.type === 'password').map((f) => cfg[f.key] ?? null));
    if (b.config && creds(config) !== creds(a.config)) state = {};
    // a newly declared last-played meaning starts its calibration over (learned votes would override it)
    else if (b.config && (config.last_played_meaning || null) !== (a.config.last_played_meaning || null)) { const { calibration, ...rest } = state || {}; state = rest; }
    let schedule = a.schedule;
    if ('schedule' in b) {
      if (b.schedule) {
        const v = validateSettings(b.schedule);
        if (v.errors.length) throw new HttpError(400, v.errors.join('; '));
        schedule = v.values;
      } else schedule = null;
    }
    db.prepare('UPDATE accounts SET name = ?, config = ?, state = ?, enabled = ?, schedule = ? WHERE id = ?')
      .run(String(b.name ?? a.name).slice(0, 80), JSON.stringify(config), JSON.stringify(state), enabled, schedule ? JSON.stringify(schedule) : null, a.id);
    sync.refreshNext(a.id);
    return publicAccount(sync.account(a.id), sync);
  }, { summary: 'Update an account (name, credentials, enabled, schedule override)', body: '{ name?, config?, enabled?, schedule?: { schedule_mode, schedule_every, schedule_time, … } | null }' });

  r.delete('/api/v1/accounts/:id', (c) => {
    const id = toInt(c.params.id);
    if (!sync.account(id)) throw new HttpError(404, 'Account not found');
    tx(db, () => {
      db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
      // ids are reused: an account linked later must not inherit this one's API usage
      db.prepare('DELETE FROM api_usage WHERE account_id = ?').run(id);
      pruneEmptyGames(db);
    });
    sync.forget(id);
    return { ok: true };
  }, { summary: 'Unlink an account and delete its data' });

  r.post('/api/v1/accounts/:id/sync', async (c) => {
    const id = toInt(c.params.id);
    if (!sync.account(id)) throw new HttpError(404, 'Account not found');
    if (c.query.wait === 'true' || c.body.wait) return sync.sync(id, 'manual');
    background(sync.sync(id, 'manual'), app.log, 'Sync');
    return { ok: true, started: true };
  }, { summary: 'Sync now (?wait=true to wait for the result)', query: { wait: 'true' } });

  r.post('/api/v1/accounts/:id/report', async (c) => {
    const id = toInt(c.params.id);
    if (!sync.account(id)) throw new HttpError(404, 'Account not found');
    const games = c.body.games || c.body.items;
    if (!Array.isArray(games)) throw new HttpError(400, 'games must be an array');
    const items = [];
    games.forEach((g, i) => {
      // entries that are not objects or name no game are skipped (never a game called "undefined")
      if (!g || typeof g !== 'object' || Array.isArray(g)) return;
      const ext = g.id ?? g.ext_id ?? g.title ?? g.name;
      if (ext == null || ext === '') return;
      // an id is text or a number: an object or a list would be stored as "[object Object]" or "",
      // and every report would make another game of it
      if (!['string', 'number'].includes(typeof ext) || !String(ext).trim()) throw new HttpError(400, `games[${i}].id must be text or a number`);
      for (const k of ['playtime_minutes', 'playtime_hours']) {
        if (g[k] != null && !(Number.isFinite(Number(g[k])) && Number(g[k]) >= 0)) throw new HttpError(400, `games[${i}].${k} must be a non-negative number`);
        const max = k === 'playtime_hours' ? MAX_PLAYTIME_MIN / 60 : MAX_PLAYTIME_MIN;
        if (g[k] != null && Number(g[k]) > max) throw new HttpError(400, `games[${i}].${k} cannot be more than ${max} (a hundred years)`);
      }
      const playtimeMin = g.playtime_minutes != null ? Number(g.playtime_minutes) : g.playtime_hours != null ? Math.round(Number(g.playtime_hours) * 60) : 0;
      items.push({
        extId: String(ext),
        title: textOr(g.title) || textOr(g.name) || String(ext),
        playtimeMin,
        lastPlayedAt: toTime(g.last_played_at),
        firstPlayedAt: toTime(g.first_played_at),
        dateAdded: toTime(g.date_added),
        playCount: g.play_count != null ? toInt(g.play_count) : null,
        recentMin: g.recent_minutes != null ? toInt(g.recent_minutes) : null, // absent = unknown, not zero
        recentWindowDays: clamp(g.recent_days, 14, 1, 365),
        devices: g.device ? { [String(g.device)]: playtimeMin } : undefined,
        coverUrl: textOr(g.cover_url),
        iconUrl: textOr(g.icon_url),
        backfill: !!g.backfill,
      });
    });
    return sync.report(id, items);
  }, { summary: 'Push lifetime totals for an account; deltas become sessions. Optional dates/play counts are used to date history on the first report.', body: '{ games: [{ id, title, playtime_minutes, last_played_at?, first_played_at?, date_added?, play_count?, recent_minutes?, recent_days?, device?, cover_url?, backfill? }] }', bigBody: true });

  r.post('/api/v1/accounts/:id/presence', (c) => {
    const a = sync.account(toInt(c.params.id));
    if (!a) throw new HttpError(404, 'Account not found');
    const playing = arr(c.body.playing, 'playing').filter((p) => p && typeof p === 'object' && (p.id ?? p.ext_id ?? p.title) != null).map((p) => ({ extId: String(p.id ?? p.ext_id ?? p.title), title: textOr(p.title), device: textOr(p.device) }));
    return sync.applyPresence(a, playing, { intervalSec: toInt(c.body.interval_sec, 120) });
  }, { summary: 'Push "currently playing" for an account (e.g. from Home Assistant); used to pin sessions to exact times', body: '{ playing: [{ id, title? }], interval_sec? }' });

  r.post('/api/v1/accounts/:id/enrich', async (c) => {
    const a = sync.account(toInt(c.params.id));
    if (!a) throw new HttpError(404, 'Account not found');
    if (c.body.reset) db.prepare('UPDATE entries SET enriched_at = NULL WHERE account_id = ?').run(a.id);
    const p = sync.enrich(a.id);
    if (c.query.wait === 'true') return (await p) || { updated: 0 };
    background(p, app.log, 'Enrichment');
    return { ok: true, started: true };
  }, {
    summary: 'Fetch achievement times / release dates now to date pre-tracking history, and read due achievements / trophies',
    body: '{ reset?: boolean }', query: { wait: 'true' },
    returns: 'with wait=true: { updated, anchored, remaining (history titles left), achievements: { read, backfilled, pending, played_since, api_calls, retry_in } | undefined }',
  });

  r.post('/api/v1/accounts/:id/licenses', (c) => {
    const a = sync.account(toInt(c.params.id));
    if (!a) throw new HttpError(404, 'Account not found');
    const text = c.rawType === 'csv' ? c.rawBody : c.body.text;
    if (!text || typeof text !== 'string') throw new HttpError(400, 'Send { text } with the table copied from store.steampowered.com/account/licenses');
    return preview(c, () => {
      const res = applyLicenses(db, a.id, text, { settings: settings.all() });
      relearnStyle(db, { settings: settings.all() });
      return res;
    });
  }, { query: { dry_run: 'true = preview only' }, summary: 'Paste Steam\'s licenses page (date added per product) to bound pre-tracking history', body: '{ text } (or the table itself as text/plain)', bodyType: ['text/plain'], bigBody: true });

  r.get('/api/v1/now-playing', () => sync.nowPlaying(), { summary: 'Games currently being played (from presence)' });

  r.post('/api/v1/sync', () => {
    const ids = db.prepare('SELECT id, platform FROM accounts WHERE enabled = 1').all().filter((a) => !providers[a.platform]?.push).map((a) => a.id);
    for (const id of ids) background(sync.sync(id, 'manual'), app.log, 'Sync');
    return { ok: true, started: ids.length };
  }, { summary: 'Sync all enabled accounts now' });

  r.get('/api/v1/syncs', (c) => {
    const where = []; const args = [];
    if (c.query.account_id) { where.push('s.account_id = ?'); args.push(toInt(c.query.account_id)); }
    return db.prepare(`SELECT s.*, a.name account_name, a.platform FROM syncs s LEFT JOIN accounts a ON a.id = s.account_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.id DESC LIMIT ?`)
      .all(...args, clamp(c.query.limit, 50, 1, 500)).map((r) => ({ ...r, details: r.details ? JSON.parse(r.details) : null }));
  }, { summary: 'Sync history', query: { account_id: '', limit: '' } });

  // ---------- settings & tokens ----------
  r.get('/api/v1/settings', () => {
    const s = settings.public();
    return { ...s, schedule_label: describeSchedule(s), next_global_run: nextRun(s, Date.now()) };
  }, { summary: 'Get settings' });
  r.put('/api/v1/settings', (c) => {
    const v = validateSettings(c.body || {});
    if (v.errors.length) throw new HttpError(400, v.errors.join('; '));
    const prev = settings.all();
    // the saved Yamtrack password goes only to the address and user it was typed for: a new address
    // or username without the password again forgets it (else it would sign in wherever it is pointed)
    if (['yamtrack_url', 'yamtrack_username'].some((k) => k in v.values && v.values[k] !== prev[k]) && !v.values.yamtrack_password) v.values.yamtrack_password = '';
    settings.set(v.values);
    for (const a of db.prepare('SELECT id FROM accounts').all()) sync.refreshNext(a.id);
    // new IGDB credentials: a new token, and a pass right away
    if (['igdb_client_id', 'igdb_client_secret', 'igdb_enabled'].some((k) => k in v.values && v.values[k] !== prev[k])) { settings.set({ igdb_token: null }); app.igdb?.kick?.(); }
    // another Yamtrack server or user holds none of what was sent: the next send carries every game
    if (['yamtrack_url', 'yamtrack_username'].some((k) => k in v.values && v.values[k] !== prev[k])) { db.prepare('DELETE FROM yamtrack_sent').run(); settings.set({ yamtrack_last: null }); }
    // turned on: the first send starts now (GET /yamtrack/status follows it)
    if (v.values.yamtrack_auto && !prev.yamtrack_auto && app.yamtrack?.configured()) background(app.yamtrack.send({ reason: 'auto' }), app.log, 'Yamtrack send');
    // history caps changed -> re-date history with the new limits
    if ('history_learn' in v.values && v.values.history_learn !== prev.history_learn) relearnStyle(db, { settings: settings.all() });
    if (['history_max_day_minutes', 'history_max_game_day_minutes', 'use_recent_on_import'].some((k) => k in v.values && v.values[k] !== prev[k])) {
      db.prepare('UPDATE entries SET inferred_v = 0 WHERE baseline_min > 0').run();
      flushRollups(db);
      reinferPending(db, { settings: settings.all() });
      flushRollups(db);
    }
    // hours for games a platform reports no time for: added, or taken away again, at once
    if ('assumed_hours' in v.values && v.values.assumed_hours !== prev.assumed_hours) reconcileAssumed(db, settings, { log: app.log });
    const s = settings.public();
    return { ...s, schedule_label: describeSchedule(s) };
  }, { summary: 'Update settings (partial)', body: 'Any subset of the settings object' });
  r.get('/api/v1/history/assumed', () => memo(db, `assumed:${settings.get('assumed_hours')}`, () => assumedSummary(db, settings)), {
    summary: 'Assumed hours (setting assumed_hours): what they add, or would add, for games a platform reports achievements for and no playtime (Xbox 360, PS3)',
    returns: '{ enabled, games, minutes (what the library calls for), no_typical (games IGDB has no typical time for), counted_games, counted_minutes (in your totals now), '
      + 'by_platform: [{ platform, games, minutes }], top: [{ game_id, title, minutes }] }. Each is IGDB\'s typical time for the game x the share of its achievements you unlocked, '
      + 'dated by the unlocks; it is an entry of its own (ext_id assumed:<entry id>, meta.assumed says how it was worked out) and history of basis "assumed".',
  });

  r.get('/api/v1/tokens', () => db.prepare('SELECT id, name, prefix, scope, created_at, last_used_at FROM api_tokens ORDER BY id').all(), { summary: 'List API tokens', returns: '[{ id, name, prefix, scope: full|read, created_at, last_used_at }]' });
  r.post('/api/v1/tokens', (c) => auth.createToken(c.body.name, c.body.scope || 'full'), {
    summary: 'Create an API token (shown once). scope read: stats, the library and what is being played, read only (a TV, a dashboard)', body: '{ name, scope?: full|read }', returns: '{ id, token, scope }',
  });

  // ---------- pairing a TV ----------
  // A device with no keyboard (Vestigo on Apple TV) asks for a code, shows it, and polls; someone
  // signed in to the web app types the code in Settings, which gives the device a read-only token.
  // Pending pairings live in memory only, for ten minutes.
  const PAIR_TTL = 10 * 60_000;
  const PAIR_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O: read off a TV across a room
  const pairings = new Map(); // secret id -> { code, name, created, token, from }
  const PAIR_HANDED = 60_000; // how long the token can be asked for again after it was first handed over
  const prunePairings = () => { const now = Date.now(); for (const [k, p] of pairings) if (now - p.created > PAIR_TTL || (p.handed && now - p.handed > PAIR_HANDED)) pairings.delete(k); };
  // anyone on the network may ask for a code, so asking never locks out a real TV: an address keeps
  // its newest few codes, and when too many are waiting, the oldest code of the address waiting with
  // the most goes (a device whose code went just asks again: the TV shows a new one)
  const PAIR_PER_ADDRESS = 3;
  const PAIR_MAX = 50;
  const makeRoomToPair = (from) => {
    const waiting = [...pairings].filter(([, p]) => !p.token); // oldest first (Map keeps insertion order)
    const mine = waiting.filter(([, p]) => p.from === from);
    if (mine.length >= PAIR_PER_ADDRESS) { pairings.delete(mine[0][0]); return; }
    if (pairings.size < PAIR_MAX) return;
    const counts = new Map();
    for (const [, p] of waiting) counts.set(p.from, (counts.get(p.from) || 0) + 1);
    const most = Math.max(0, ...counts.values());
    const oldest = waiting.find(([, p]) => counts.get(p.from) === most);
    if (!oldest) throw new HttpError(429, 'Too many devices are waiting to pair. Try again in a few minutes.');
    pairings.delete(oldest[0]);
  };
  r.post('/api/v1/pair', (c) => {
    prunePairings();
    const from = c.req.socket?.remoteAddress || '?';
    makeRoomToPair(from);
    const name = String(c.body.name || 'Apple TV').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Apple TV';
    let code;
    do code = Array.from(crypto.randomBytes(6), (b) => PAIR_LETTERS[b % PAIR_LETTERS.length]).join('');
    while ([...pairings.values()].some((p) => p.code === code));
    const id = crypto.randomBytes(24).toString('base64url');
    pairings.set(id, { code, name, created: Date.now(), token: null, from });
    return { id, code, expires_in: PAIR_TTL / 1000, poll_seconds: 2 };
  }, {
    summary: 'Start pairing a device (a TV): returns a code to show, and a secret id to poll GET /pair/{id} with until someone enters the code in Settings',
    tag: 'auth', public: true, body: '{ name? (shown in the token list, e.g. "Living room Apple TV") }', returns: '{ id (secret), code (6 letters), expires_in (seconds), poll_seconds }',
  });
  r.get('/api/v1/pair/:id', (c) => {
    prunePairings();
    const p = pairings.get(c.params.id);
    if (!p) throw new HttpError(404, 'This pairing code has expired. Start again for a new one.');
    if (!p.token) return { status: 'pending', code: p.code };
    // handed over, and asked for again for a minute after: a reply lost on the way left the device
    // showing a new code and the first token unused (TV-10)
    p.handed ??= Date.now();
    return { status: 'paired', token: p.token, scope: 'read' };
  }, {
    summary: 'Poll a pairing: pending until the code is entered, then the read-only token (repeated for a minute, for a reply that was lost)', tag: 'auth', public: true,
    returns: '{ status: pending, code } | { status: paired, token, scope: read }; 404 when expired or handed over more than a minute ago',
  });
  r.post('/api/v1/pair/approve', (c) => {
    if (c.auth.via === 'token') throw new HttpError(403, 'Enter the code in Vestigo\'s Settings, signed in');
    prunePairings();
    const code = String(c.body.code || '').toUpperCase().replace(/[^A-Z]/g, '');
    const p = [...pairings.values()].find((x) => x.code === code && !x.token);
    if (!p) throw new HttpError(404, 'No device is showing that code. Check the code, or start pairing again on the device.');
    const t = auth.createToken(p.name, 'read');
    p.token = t.token;
    return { ok: true, name: p.name, token_id: t.id };
  }, { summary: 'Enter the code a device shows: it gets a read-only API token (listed under API tokens, revoke it there)', tag: 'auth', body: '{ code }', returns: '{ ok, name, token_id }' });
  r.delete('/api/v1/tokens/:id', (c) => { db.prepare('DELETE FROM api_tokens WHERE id = ?').run(toInt(c.params.id)); return { ok: true }; }, { summary: 'Revoke an API token' });

  // ---------- import / export / backup ----------
  r.post('/api/v1/import', async (c) => {
    let rows; let warnings = [];
    if (c.rawType === 'csv') ({ rows, warnings } = readImportCsv(c.rawBody));
    else if (Array.isArray(c.body)) rows = c.body;
    else if (Array.isArray(c.body.games)) rows = c.body.games;
    else if (typeof c.body.csv === 'string') ({ rows, warnings } = readImportCsv(c.body.csv));
    else throw new HttpError(400, 'Send a CSV body, a JSON array, or { games: [...] }');
    // like every import: a copy of the library first, the way back from a file that was wrong
    const backup = rows.length ? await copyBeforeImport(c) : null;
    const out = preview(c, () => {
      const res = importRows(db, rows, { settings: settings.all(), ownExport: c.body?.format === 'playtracker-export', warnings });
      res.style_relearned = relearnStyle(db, { settings: settings.all(), log: app.log?.scoped?.('inference') });
      return res;
    });
    return { ...out, ...(backup ? { backup: backup.name } : {}) };
  }, { query: { dry_run: 'true = report what would happen without changing anything' }, summary: 'Import games/history (CSV or JSON). Joins what is here: synced games keep their platform totals and gain dates / exact past sessions; manual and imported games are updated; empty details are filled, never overwritten. A copy of the library is saved first (backups/vestigo-before-import-…, the newest 3 kept); if it cannot be, nothing is imported.', body: 'CSV text or { games: [{ title, platform?, playtime_minutes|playtime_hours, last_played?, status?, rating?, notes?, sessions?: [{ date|started_at, minutes }] }] }', bodyType: ['text/csv'], bigBody: true });

  r.post('/api/v1/import/gametrack', async (c) => {
    const buf = c.rawBuffer;
    if (!isZip(buf)) throw new HttpError(400, 'Upload the GameTrack export .zip (Settings → Export in GameTrack)');
    const tables = gameTrackTables(readZip(buf, { only: gameTrackFile }));
    const backup = await copyBeforeImport(c);
    const out = preview(c, () => importGameTrack(db, tables, { settings: settings.all() }));
    // games given GameTrack's IGDB entry: their details are fetched now, not at the next hourly check
    if (out.matches && !out.dry_run) app.igdb?.kick?.();
    return { ...out, ...(backup ? { backup: backup.name } : {}) };
  }, { query: { dry_run: 'true = preview only' }, summary: 'Import a GameTrack export ZIP: unlock times date synced history, untracked hours become history, statuses/ratings/covers fill gaps. A copy of the library is saved first (backups/vestigo-before-import-…, the newest 3 kept); if it cannot be, nothing is imported', body: 'the .zip file (Content-Type: application/zip)', bodyType: ['application/zip'], bigBody: true, binary: true });

  r.post('/api/v1/import/yamtrack', async (c) => {
    const text = c.rawType === 'csv' ? c.rawBody : typeof c.body?.csv === 'string' ? c.body.csv : null;
    if (text == null) throw new HttpError(400, 'Send the Yamtrack CSV (Content-Type: text/csv)');
    const backup = await copyBeforeImport(c);
    const out = preview(c, () => {
      const res = importYamtrack(db, text, { settings: settings.all() });
      res.style_relearned = relearnStyle(db, { settings: settings.all(), log: app.log?.scoped?.('inference') });
      return res;
    });
    if (out.matches && !out.dry_run) app.igdb?.kick?.();
    return { ...out, ...(backup ? { backup: backup.name } : {}) };
  }, {
    query: { dry_run: 'true = preview only' }, bodyType: ['text/csv'], bigBody: true,
    summary: 'Import a Yamtrack CSV export (Settings › Import / Export in Yamtrack). Its games join the library like any import (time only grows, empty status / rating / notes filled, untracked hours become dated history); Yamtrack\'s IGDB ids match games IGDB has not. Other media are skipped. A copy of the library is saved first.',
    body: 'the CSV text (Content-Type: text/csv)',
    returns: 'the import summary plus { yamtrack_rows, yamtrack_games, other_media, matches, backup? }',
  });

  r.post('/api/v1/import/trueachievements', async (c) => {
    if (!isTrueAchievements(c.body)) throw new HttpError(400, 'Send the TrueAchievements collection the TrueAchievements tool copied ({ source: "trueachievements", games: [...] })');
    const backup = await copyBeforeImport(c);
    const out = preview(c, () => {
      const res = importTrueAchievements(db, c.body, { settings: settings.all() });
      if (res.import) res.style_relearned = relearnStyle(db, { settings: settings.all(), log: app.log?.scoped?.('inference') });
      // (the games it brought back have no time: with "Assume their hours" on they get an estimate,
      // now for those IGDB already knows, after the next IGDB lookup for the rest)
      res.assumed = reconcileAssumed(db, settings, { log: app.log });
      return res;
    });
    if (out.created && !out.dry_run) app.igdb?.kick?.();
    return { ...out, ...(backup ? { backup: backup.name } : {}) };
  }, {
    query: { dry_run: 'true = preview only' }, bigBody: true,
    summary: 'Import your TrueAchievements game collection (copied with public/tools/trueachievements.js). Xbox titles your account syncs gain unlock times and achievements the platform has not listed; played games Xbox no longer lists (its 1000-title limit) become imported Xbox copies with their achievements and time played. A copy of the library is saved first.',
    body: '{ source: "trueachievements", games: [{ title, platform, achievements_won, gamerscore_won, minutes, started, last_win, achievements: [{ ta_id, name, points, unlocked, unlocked_at }] }] }',
    returns: '{ games, matched, matched_by_title, matched_by_score, joined_imported?, created, joined, skipped, achievements_imported, achievements_matched, achievements_updated, history_minutes, created_titles, import, backup? }',
  });

  r.get('/api/v1/export/yamtrack', (c) => {
    const rows = yamtrackRows(db, { salt: app.yamtrack?.salt?.() || '' });
    c.stream(200, 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="vestigo-yamtrack.csv"' });
    c.res.end(yamtrackCsv(rows));
    return undefined;
  }, { summary: 'Your games as a CSV Yamtrack imports (Import › Yamtrack there): one row per game, time from every platform added up, IGDB ids where matched, manual entries otherwise', returns: 'text/csv' });

  // the automatic send to your Yamtrack server
  const ytFail = (err) => { if (err instanceof YamtrackError) throw new HttpError(err.status || 502, err.message); throw err; };
  r.get('/api/v1/yamtrack/status', () => app.yamtrack.status(), {
    summary: 'The Yamtrack send: whether it is set up and on, the last send, and how many games changed since',
    returns: '{ configured, auto, url, username, password_set, last: { at, ok, sent, reason, error?, titles? } | null, pending, busy }',
  });
  r.post('/api/v1/yamtrack/test', (c) => {
    // details sent with it are tried as they are, nothing saved: the form saves them only once they work
    const b = c.body && typeof c.body === 'object' ? c.body : {};
    const given = ['yamtrack_url', 'yamtrack_username', 'yamtrack_password'].some((k) => k in b)
      ? { url: String(b.yamtrack_url ?? '').trim(), username: String(b.yamtrack_username ?? '').trim(), password: String(b.yamtrack_password ?? '') } : null;
    if (given?.url) {
      const v = validateSettings({ yamtrack_url: given.url }); // the address as saving would read it
      if (v.errors.length) throw new HttpError(400, v.errors.join('; '));
      given.url = v.values.yamtrack_url;
    }
    return app.yamtrack.test(given).catch(ytFail);
  }, { summary: 'Sign in to Yamtrack with the saved address, username and password, or with the ones sent (nothing is saved)', body: '{ yamtrack_url?, yamtrack_username?, yamtrack_password? } (left out: the saved ones)', returns: '{ ok, url }' });
  r.post('/api/v1/yamtrack/send', async (c) => {
    await app.yamtrack.send({ all: c.query.all === 'true' || c.query.all === '1', reason: 'manual' }).catch(ytFail);
    return app.yamtrack.status();
  }, { summary: 'Send the games that changed since the last send to Yamtrack now (?all=true: every game). Yamtrack imports them in the background, merging into what it has.', query: { all: 'true = every game' } });

  r.get('/api/v1/export', async (c) => {
    const csv = c.query.format === 'csv';
    c.stream(200, csv ? 'text/csv; charset=utf-8' : 'application/json', { 'Content-Disposition': `attachment; filename="vestigo-export.${csv ? 'csv' : 'json'}"` });
    // a cancelled download ends the loop, which closes the generator and releases its statement
    // (left open, it blocks backups and WAL checkpoints on the shared connection)
    for (const chunk of exportChunks(db, csv ? 'csv' : 'json')) {
      if (c.res.destroyed) break;
      if (!c.res.write(chunk) && !c.res.destroyed) {
        await new Promise((r) => {
          const done = () => { c.res.off('drain', done); c.res.off('close', done); r(); };
          c.res.on('drain', done);
          c.res.on('close', done);
        });
      }
    }
    if (!c.res.destroyed) c.res.end();
    return undefined;
  }, {
    summary: 'Export everything (streamed JSON, or ?format=csv)', query: { format: 'json|csv' },
    returns: 'JSON: { format, version, app, exported_at, games: [{ title, platform, account, playtime_minutes, …, sessions, achievements?: [{ id, name, unlocked, unlocked_at, rarity?, points?, grade? }] }] } '
      + '(achievements only on entries that have them; importing ignores them - they come back from the platform). CSV: unchanged columns.',
  });

  r.get('/api/v1/backup', async (c) => {
    if (!canDownload(c)) throw new HttpError(403, NEEDS_PASSWORD);
    const tmp = path.join(os.tmpdir(), `vestigo-backup-${Date.now()}.db`);
    // a read-only connection of its own: SQLite refuses VACUUM while a statement is running on the
    // app's connection (an export still downloading); either way it copies one consistent snapshot.
    // Made in a worker thread and streamed from disk: the server neither waits nor holds the copy in memory.
    // the copy is removed however the download ends, even when it is cancelled while being made
    const drop = () => fs.unlink(tmp, () => {});
    let gone = false;
    c.res.on('close', () => { gone = true; });
    let bytes;
    try { bytes = await snapshotAsync({ db, dbFile: app.dbFile, dest: tmp }); } catch (err) { drop(); throw err; }
    if (gone || c.res.destroyed) { drop(); return undefined; }
    c.stream(200, 'application/vnd.sqlite3', { 'Content-Disposition': `attachment; filename="vestigo-${new Date().toISOString().slice(0, 10)}.db"`, 'Content-Length': bytes });
    pipeline(fs.createReadStream(tmp), c.res, drop);
    return undefined;
  }, { summary: 'Download a consistent SQLite backup' });

  // automatic backups kept on the server (see services/backup.js)
  const backups = () => { if (!app.backups) throw new HttpError(404, 'Backups are not available'); return app.backups; };
  const backupFile = (name) => {
    const b = backups();
    if (!isBackupName(name) || !b.dir) throw new HttpError(404, 'No such backup');
    const file = path.join(b.dir, name);
    if (!fs.existsSync(file)) throw new HttpError(404, 'No such backup');
    return file;
  };
  r.get('/api/v1/backups', (c) => ({ ...backups().status(), can_download: canDownload(c) }), {
    summary: 'Automatic backups: schedule, folder and the files kept',
    returns: '{ enabled, mode, time, keep, dir, count, total_bytes, last, next_at, can_download (false without a password, away from this machine), last_error: { at, message } | null, files: [{ name, kind: scheduled|before-upgrade|before-import|icloud, at, bytes }] }',
  });
  r.post('/api/v1/backups', () => {
    const b = backups();
    if (!b.dir) throw new HttpError(409, 'Backups need a database file (this instance runs in memory)');
    if (b.running) throw new HttpError(409, 'A backup is already running');
    return b.runAsync({ reason: 'manual' });
  }, { summary: 'Make a backup now (kept with the scheduled ones)', returns: '{ name, bytes, removed: [names] }' });
  r.get('/api/v1/backups/:name', (c) => {
    if (!canDownload(c)) throw new HttpError(403, NEEDS_PASSWORD);
    const file = backupFile(c.params.name);
    c.stream(200, 'application/vnd.sqlite3', { 'Content-Disposition': `attachment; filename="${c.params.name}"`, 'Content-Length': fs.statSync(file).size });
    fs.createReadStream(file).on('error', () => c.res.destroy()).pipe(c.res);
    return undefined;
  }, { summary: 'Download one kept backup' });
  r.delete('/api/v1/backups/:name', (c) => { fs.unlinkSync(backupFile(c.params.name)); return { ok: true }; }, { summary: 'Delete one kept backup' });

  r.get('/api/v1/summary/brief', () => brief(db) || { minutes: 0, parts: [], text: null }, {
    summary: "Home's opening line: the last 7 days (today included) set against your usual week, in words, with the games behind it (tracked play only)",
    returns: '{ day, minutes, days: [{ day, minutes }] (the last 7, oldest first), usual_week_minutes | null (the average of up to 8 weeks before; null under 2 weeks of tracking), usual_day_minutes | null, '
      + 'compare: far_below|below|usual|above|far_above|null, games_played, games: [{ game_id, title, minutes }] (top 5), today: { minutes, game_id?, title? }, last_played: { game_id, title, day } | null, '
      + 'parts: [text | { b: a figure } | { g: game id, t: title }], text (null before anything is tracked), '
      + 'last_year: { from, to, minutes, game_id, title, game_minutes, estimated, parts } | null (the same 7 days a year ago, when one game held an hour of them; estimated history said with "about") }',
  });
  // ---------- weekly summary ----------
  r.get('/api/v1/summary/week', (c) => {
    const weeksAgo = c.query.weeks_ago == null || c.query.weeks_ago === '' ? 1 : toInt(c.query.weeks_ago);
    if (!Number.isInteger(weeksAgo) || weeksAgo < 0 || weeksAgo > 520) throw new HttpError(400, 'weeks_ago must be 0..520');
    const s = weeklySummary(db, { weeksAgo, weekStartsOn: settings.get('week_starts_on') });
    // last week's summary carries today's facts, as the one sent does
    if (weeksAgo !== 1) return { ...s, text: summaryText(s) };
    const f = withFacts(db, s, summaryText(s), { weekStartsOn: settings.get('week_starts_on') });
    return { ...f.summary, text: f.text };
  }, {
    summary: 'A week in numbers: what the weekly webhook summary sends (tracked play only)',
    query: { weeks_ago: '0 = this week so far, 1 = last week (default), …' },
    returns: '{ week: { from, to, start_day, end_day, complete }, minutes, sessions, games_played, days_played, previous_minutes, change_percent, top_games, platforms, new_games, '
      + 'achievements: { unlocked, points, rarest, platinums }, longest_session, busiest_day, streak_days, text }',
  });
  r.post('/api/v1/summary/week/send', async () => {
    const url = settings.get('webhook_url');
    if (!url) throw new HttpError(400, 'Set a webhook URL first');
    const s = weeklySummary(db, { weeksAgo: 1, weekStartsOn: settings.get('week_starts_on') });
    const f = withFacts(db, s, summaryText(s), { weekStartsOn: settings.get('week_starts_on') });
    try { await sendSummary(url, f.summary, f.text); } catch (err) { throw new HttpError(502, err.message); }
    return { ok: true };
  }, { summary: "Send last week's summary to the webhook now (a test; the scheduled one still goes out)" });

  // ---------- integrations ----------
  // ---------- history inference ----------
  const HISTORY_DOC = {
    summary: 'Adjust how pre-tracking history is dated: manual first/last played window, or mode=undated to keep it out of charts',
    body: '{ first_played_at?, last_played_at?, stretches?: [{ first_played_at, last_played_at, minutes? }] (played in 2-12 separate stretches, each spread evenly; one may leave out minutes to take the rest), coarse?: boolean (the window was answered as a period - "mostly 2018" - and is spread evenly over it), mode?: "auto"|"undated", reset?: boolean, '
      + 'confirm?: boolean (keep the current estimate), acknowledge?: boolean (keep your dates although evidence disagrees: it is no longer pointed out), '
      + 'minutes?: number (games added by hand only: the minutes played before the game was added) }',
  };
  HISTORY_DOC.query = FIX_Q; HISTORY_DOC.returns = `the game.${FIX_RET}`;
  // ---------- "Same play?": a file and an account gave different hours for one copy ----------
  const lastReported = (id) => db.prepare('SELECT playtime_min m FROM snapshots WHERE entry_id = ? ORDER BY taken_at DESC, id DESC LIMIT 1').get(id)?.m;
  r.get('/api/v1/same-play', () => {
    const rows = db.prepare(`SELECT e.*, a.name account_name, g.title game_title FROM entries e JOIN games g ON g.id = e.game_id LEFT JOIN accounts a ON a.id = e.account_id
      WHERE json_extract(e.hist, '$.same_play') IS NOT NULL AND json_extract(e.hist, '$.same_play.answered') IS NULL ORDER BY g.title`).all();
    return { items: rows.map((e) => {
      const sp = JSON.parse(e.hist).same_play;
      return { entry_id: e.id, game_id: e.game_id, title: e.game_title, platform: e.platform, account_name: e.account_name, from: sp.from ?? null,
        imported_min: sp.imported_min, platform_min: Math.max(sp.platform_min, lastReported(e.id) ?? 0), counted_min: e.playtime_min, at: sp.at ?? null };
    }).concat(playthroughQuestions(db)) };
  }, { summary: '"Same play?" questions: copies where a file and the account gave different hours (the most is counted until you answer)', returns: '{ items: [{ entry_id, game_id, title, platform, account_name, from, imported_min, platform_min, counted_min, at }] }' });

  r.post('/api/v1/same-play', (c) => {
    if (c.body.playthrough_id != null) {
      // a playthrough you typed and an account that may count the same play
      const pt = toInt(c.body.playthrough_id); const en = toInt(c.body.entry_id);
      if (typeof c.body.same !== 'boolean') throw new HttpError(400, 'same must be true (the account counts this play) or false (two different plays)');
      const p = db.prepare('SELECT game_id, meta FROM entries WHERE id = ?').get(pt);
      if (!p) throw new HttpError(404, 'Playthrough not found');
      const acct = db.prepare('SELECT a.name FROM entries e JOIN accounts a ON a.id = e.account_id WHERE e.id = ?').get(en)?.name || 'the account';
      const on = JSON.parse(p.meta || '{}').played_on || 'that platform';
      const label = c.body.same ? `Same play: ${acct} already counts the ${on} play of ${gameTitle(p.game_id)}` : `Two different plays of ${gameTitle(p.game_id)}: ${on} and ${acct}`;
      return fix(c, { kind: 'same_play', label, scope: { games: [p.game_id] } }, () => tx(db, () => answerPlaythrough(db, pt, en, c.body.same, { settings: settings.all() })));
    }
    const id = toInt(c.body.entry_id);
    const answer = String(c.body.answer || '');
    if (!['most', 'account', 'separate'].includes(answer)) throw new HttpError(400, 'answer must be most, account or separate');
    const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
    if (!e) throw new HttpError(404, 'Entry not found');
    const h = JSON.parse(e.hist || '{}');
    if (!h.same_play) throw new HttpError(409, 'There is no "Same play?" question for this copy');
    const account = Math.max(h.same_play.platform_min || 0, lastReported(id) ?? 0);
    const label = answer === 'most' ? `Kept the most hours for ${entryLabel(e)} of ${gameTitle(e.game_id)}`
      : answer === 'account' ? `Counted ${entryLabel(e)}'s own hours for ${gameTitle(e.game_id)}`
        : `Counted the imported hours of ${gameTitle(e.game_id)} as play of their own`;
    return fix(c, { kind: 'same_play', label, scope: { games: [e.game_id] } }, () => {
      let made = null;
      // (the account's own number: only hours above it are taken off, and only from the history)
      const drop = answer === 'most' ? 0 : Math.max(0, Math.min(e.playtime_min - account, e.baseline_min));
      if (drop > 0) db.prepare('UPDATE entries SET playtime_min = playtime_min - ?, baseline_min = baseline_min - ? WHERE id = ?').run(drop, drop, id);
      if (answer === 'separate') {
        // the file's hours were other play: a copy of their own, beside the account's
        const now = Date.now();
        const plat = String(h.same_play.from || 'import').toLowerCase();
        const ext = `import:${normalizeTitle(e.title)}${db.prepare('SELECT 1 FROM entries WHERE account_id IS NULL AND platform = ? AND ext_id = ?').get(plat, `import:${normalizeTitle(e.title)}`) ? `:${now}` : ''}`;
        made = Number(db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at, last_synced_at) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(e.game_id, plat, ext, e.title, h.same_play.imported_min, h.same_play.imported_min, now, now).lastInsertRowid);
        db.prepare("UPDATE entries SET hist = json_set(COALESCE(hist, '{}'), '$.tracking_start', ?) WHERE id = ?").run(JSON.parse(e.hist || '{}').tracking_start || e.first_seen_at, made);
      }
      h.same_play = { ...h.same_play, answered: answer, answered_at: Date.now() };
      const cur = JSON.parse(db.prepare('SELECT hist FROM entries WHERE id = ?').get(id).hist || '{}');
      // the answer sets the total: the platform's readings count from it again, with no offset kept
      // from before it (one left would put the hours taken off back on the next sync)
      const { platform_offset: _o, platform_raw: _r, platform_high: _h, platform_low: _l, ...rest } = cur;
      db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify({ ...rest, same_play: h.same_play }), id);
      reinferMany(db, [id, ...(made ? [made] : [])], { settings: settings.all() });
      return { entry_id: id, answer, ...(made ? { new_entry_id: made } : {}) };
    });
  }, { query: FIX_Q, summary: 'Answer "Same play?" for a copy: most (keep the most hours), account (the account\'s own hours are right), separate (the file\'s hours were other play: a copy of their own)', body: '{ entry_id, answer: most | account | separate }', returns: `{ entry_id, answer, new_entry_id? }.${FIX_RET}` });

  // ---------- playthroughs: a time you played a game, typed ----------
  r.get('/api/v1/playthroughs/platforms', () => ({ items: playedOnList() }),
    { summary: 'The platforms a playthrough can name (any other name is kept as you write it), with the other names each is known by', returns: '{ items: [{ platform, label, aliases: [normalised names: "n64", "nintendo64"] }] }' });
  r.post('/api/v1/games/:id/playthroughs', (c) => {
    const gid = toInt(c.params.id);
    if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(gid)) throw new HttpError(404, 'Game not found');
    const now = Date.now();
    const b = c.body || {};
    // several plays from one sentence ("every summer from 1998 to 2001"): one fix, one Undo
    if (b.plays != null) {
      if (!Array.isArray(b.plays) || !b.plays.length) throw new HttpError(400, 'plays must be a list of plays');
      if (b.plays.length > 40) throw new HttpError(400, 'At most 40 plays at a time');
      const ps = b.plays.map((x, i) => {
        try {
          const p = readPlaythrough(db, gid, { ...(x && typeof x === 'object' ? x : {}), said: x?.said ?? b.said, keep_assumed: x?.keep_assumed ?? b.keep_assumed }, { now });
          checkPlaythrough(db, gid, p);
          return p;
        } catch (e) { throw Object.assign(new HttpError(e.status || 400, b.plays.length > 1 ? `Play ${i + 1}: ${e.message}` : e.message), e.body ? { body: e.body } : {}); }
      });
      const mins = ps.reduce((a, p) => a + p.minutes, 0);
      const label = ps.length === 1 ? `Added a playthrough of ${gameTitle(gid)} on ${ps[0].label}${mins ? ` (${fmtMins(mins)})` : ''}` : `Added ${ps.length} plays of ${gameTitle(gid)}${mins ? ` (${fmtMins(mins)})` : ''}`;
      return fix(c, { kind: 'playthrough', label, scope: { games: [gid] } }, () => tx(db, () => {
        const ids = ps.map((p, i) => insertPlaythrough(db, gid, p, { now: now + i, settings: settings.all(), statuses: STATUSES }));
        return { playthrough_id: ids[0], playthrough_ids: ids, game_id: gid };
      }));
    }
    const p = readPlaythrough(db, gid, b, { now });
    checkPlaythrough(db, gid, p);
    const label = `Added a playthrough of ${gameTitle(gid)} on ${p.label}${p.minutes ? ` (${fmtMins(p.minutes)})` : ''}`;
    return fix(c, { kind: 'playthrough', label, scope: { games: [gid] } }, () => tx(db, () => ({ playthrough_id: insertPlaythrough(db, gid, p, { now, settings: settings.all(), statuses: STATUSES }), game_id: gid })));
  }, { query: FIX_Q, summary: 'Add a time you played a game: where, when, roughly how long. A copy of its own: its dates are yours, its hours count. 409 same_play_possible (with offer: the account copy whose hours from before tracking may be this play) unless separate: true; 400 when it falls after an account here began tracking',
    body: '{ platform ("PS2", "Nintendo 64", a key from /playthroughs/platforms), first_played_at?, last_played_at?, year?, at_release? (the first 3 months from the release date), coarse? (spread evenly), minutes? (none: played, no hours), status?, separate?, keep_assumed? (hours given replace the hours assumed from achievements unless true: both count), said? (the words you typed, kept with it) } or { plays: [the same, up to 40], said? }: several plays in one fix',
    returns: `{ playthrough_id, playthrough_ids? (plays), game_id }.${FIX_RET}` });
  r.post('/api/v1/playthroughs/bulk', (c) => {
    const rows = Array.isArray(c.body?.rows) ? c.body.rows : null;
    if (!rows || !rows.length) throw new HttpError(400, 'Send { rows: [{ title, platform, year | first_played_at/last_played_at, minutes?, status? }] }');
    if (rows.length > 2000) throw new HttpError(400, 'At most 2,000 rows at a time');
    const now = Date.now();
    // every row is read first: one bad row refuses the batch, saying which
    const read = rows.map((row, i) => {
      const title = typeof row?.title === 'string' ? row.title.trim() : '';
      if (!title) throw new HttpError(400, `Row ${i + 1}: a title is required`);
      tooLong(title);
      try { return { title, p: readPlaythrough(db, null, { ...row, at_release: false }, { now }) }; } catch (e) { throw new HttpError(e.status || 400, `Row ${i + 1} (${title}): ${e.message}`); }
    });
    const label = read.length === 1 ? `Added a playthrough of ${cleanTitle(read[0].title)}` : `Added ${read.length} playthroughs`;
    return fix(c, { kind: 'playthroughs', label, scope: {}, extraGames: (res) => res.game_ids }, () => tx(db, () => {
      const out = [];
      for (const [i, { title, p }] of read.entries()) {
        const gid = findOrCreateGame(db, { title }, { autoMerge: true, now });
        try { checkPlaythrough(db, gid, { ...p, separate: p.separate || c.body.separate === true }); } catch (e) { throw new HttpError(e.status || 400, `Row ${i + 1} (${title}): ${e.message}`); }
        out.push({ game_id: gid, playthrough_id: insertPlaythrough(db, gid, p, { now: now + i, settings: settings.all(), statuses: STATUSES }) });
      }
      return { items: out, game_ids: [...new Set(out.map((x) => x.game_id))] };
    }));
  }, { query: FIX_Q, summary: 'Add many playthroughs at once (your history from the 80s on): one fix, one Undo. Games are found by title or added',
    body: '{ rows: [{ title, platform, year? | first_played_at?, last_played_at?, minutes?, status?, separate? }], separate? }', returns: `{ items: [{ game_id, playthrough_id }], game_ids }.${FIX_RET}` });

  // ---------- "Still playing?": games marked Playing with no play in 90 days ----------
  r.get('/api/v1/still-playing', () => ({ items: stillPlaying(db), days: STILL_PLAYING_DAYS }),
    { summary: `Games marked Playing that have not been played in ${STILL_PLAYING_DAYS} days, oldest play first`, returns: '{ items: [{ game_id, title, cover_url, last_played_at, days_idle }], days }' });
  r.post('/api/v1/still-playing', (c) => {
    const ids = [...new Set((Array.isArray(c.body.game_ids) ? c.body.game_ids : [c.body.game_id]).map(toInt).filter((x) => x > 0))];
    const answer = String(c.body.answer || '');
    if (!ids.length) throw new HttpError(400, 'Send game_id or game_ids');
    if (!STILL_ANSWERS[answer]) throw new HttpError(400, `answer must be one of ${Object.keys(STILL_ANSWERS).join(', ')}`);
    const found = db.prepare(`SELECT id FROM games WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => r.id);
    if (found.length !== ids.length) throw new HttpError(404, 'Game not found');
    const what = { playing: 'Still playing', paused: 'On hold', beaten: 'Beaten', completed: 'Completed', dropped: 'Dropped', unset: 'No status' }[answer];
    const label = ids.length === 1 ? `${what}: ${gameTitle(ids[0])}` : `${what}: ${ids.length} games`;
    return fix(c, { kind: 'still_playing', label, scope: { games: ids } }, () => answerStillPlaying(db, ids, answer));
  }, { query: FIX_Q, summary: 'Answer "Still playing?" for one game or many: playing (keep it, stop asking for 90 days), or the status it has now (paused, beaten, completed, dropped, unset)', body: '{ game_id | game_ids: [...], answer }', returns: `{ game_ids, answer }.${FIX_RET}` });

  // ---------- "Which days did you play?": minutes a platform reported for several days at once ----------
  const asHttp = (fn) => { try { return fn(); } catch (e) { if (e instanceof AnswerError) throw new HttpError(e.status, e.message); throw e; } };
  r.get('/api/v1/which-days', (c) => ({ items: whichDays(db, { gameId: toInt(c.query.game_id) || null, all: c.query.all === '1' || !!toInt(c.query.game_id) }) }),
    { summary: 'Playtime reported after several days without a sync (the app not opened, a server that was off), spread over those days as a guess until you say which days it was',
      query: { game_id: 'only this game' },
      returns: '{ items: [{ key, game_id, title, cover_url, platform, entry_id, minutes, from, to, last_played_at, days: [{ day: YYYY-MM-DD, minutes (the guess), max (what that day of the gap holds) }] }] }' });
  r.post('/api/v1/which-days', (c) => {
    const b = c.body || {};
    const { lump } = asHttp(() => lumpFor(db, b.key));
    if (b.answer != null && b.answer !== 'keep') throw new HttpError(400, 'answer must be "keep" (or send days)');
    const label = b.answer === 'keep' ? `Kept the days guessed for ${fmtMins(lump.minutes)} of ${lump.title}` : `Put ${fmtMins(lump.minutes)} of ${lump.title} on the days you played`;
    return fix(c, { kind: 'which_days', label, scope: { games: [lump.game_id] } }, () => asHttp(() => answerWhichDays(db, b.key, { days: b.days, answer: b.answer })));
  }, { query: FIX_Q, summary: 'Answer "Which days did you play?" for one lump: the minutes of each day (they must add up to the lump), or "keep" for the guess', body: '{ key, days: { "YYYY-MM-DD": minutes } } | { key, answer: "keep" }', returns: `{ key, days | answer }.${FIX_RET}` });

  r.patch('/api/v1/entries/:id/history', (c) => {
    const id = toInt(c.params.id);
    const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
    if (!e) throw new HttpError(404, 'Entry not found');
    const b = c.body || {};
    const of = `the ${fmtMins(e.baseline_min)} from before tracking of ${gameTitle(e.game_id)}`;
    const label = b.confirm ? `Kept the dates of ${of}` : b.acknowledge ? `Kept your dates of ${of}` : b.reset ? `Let Vestigo date ${of} again`
      : b.mode === 'undated' ? `Took ${of} out of charts` : b.mode === 'auto' ? `Put ${of} back in charts`
        : Array.isArray(b.stretches) ? `Split ${of} into ${b.stretches.length} stretches`
        : 'minutes' in b ? `Set the hours played before adding ${gameTitle(e.game_id)} to ${fmtMins(Number(b.minutes) || 0)}` : `Set the dates of ${of}`;
    return fix(c, { kind: 'history', label, scope: { games: [e.game_id] } }, () => historyPatch(c));
  }, HISTORY_DOC);
  function historyPatch(c) {
    const id = toInt(c.params.id);
    const e = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
    if (!e) throw new HttpError(404, 'Entry not found');
    const b = c.body;
    // a game you added by hand: the hours you played before adding it are its history (set, or
    // changed, here); platforms report theirs
    const byHand = e.account_id == null && (e.platform === 'manual' || isPlaythrough(e));
    let minutes = null;
    if ('minutes' in b) {
      if (!byHand) throw new HttpError(400, 'Only a game added by hand takes hours played before it was added: platforms report their own');
      minutes = Number(b.minutes);
      if (!Number.isInteger(minutes) || minutes < 0 || minutes > 10_000_000) throw new HttpError(400, 'minutes must be a whole number of minutes, 0 or more');
    }
    if (!e.baseline_min && !(minutes > 0)) throw new HttpError(400, 'This entry has no pre-tracking history');
    const h = JSON.parse(e.hist || '{}');
    if ('mode' in b) { if (!['auto', 'undated'].includes(b.mode)) throw new HttpError(400, 'mode must be auto or undated'); h.mode = b.mode; }
    if ('first_played_at' in b || 'last_played_at' in b) {
      // empty / null clears the window; text that is not a date is refused (and changes nothing)
      const start = timeField(b, 'first_played_at');
      const end = timeField(b, 'last_played_at');
      if (start && end && end < start) throw new HttpError(400, 'last_played_at must be after first_played_at');
      // coarse: answered as a period ("mostly 2018"), spread evenly over it - from the release
      // on, when the period began before the game came out
      const from = b.coarse === true ? periodStart(db, e, h, start, end) : start;
      h.manual = from || end ? { start: from || undefined, end: end || undefined, ...(b.coarse === true ? { coarse: true } : {}) } : null;
    }
    if ('stretches' in b) {
      // played in stretches: [{ first_played_at, last_played_at, minutes? }], oldest first; a
      // stretch without minutes takes the hours the others leave (one may, at most)
      const list = Array.isArray(b.stretches) ? b.stretches : null;
      if (!list || list.length < 2 || list.length > 12) throw new HttpError(400, 'stretches must be a list of 2 to 12 { first_played_at, last_played_at, minutes? }');
      const total = minutes ?? e.baseline_min;
      const ts = h.tracking_start || e.first_seen_at;
      const rows = list.map((x, i) => {
        const s0 = timeField(x || {}, 'first_played_at'); const e0 = timeField(x || {}, 'last_played_at');
        if (!s0 || !e0) throw new HttpError(400, `stretch ${i + 1} needs first_played_at and last_played_at`);
        if (e0 < s0) throw new HttpError(400, `stretch ${i + 1} ends before it starts`);
        if (ts && s0 >= ts) throw new HttpError(400, `stretch ${i + 1} starts after tracking began`);
        const m = x.minutes == null || x.minutes === '' ? null : Number(x.minutes);
        if (m != null && (!Number.isInteger(m) || m < 0)) throw new HttpError(400, `stretch ${i + 1}: minutes must be a whole number, 0 or more`);
        return [s0, ts ? Math.min(e0, ts - 1) : e0, m];
      }).sort((x, y) => x[0] - y[0]);
      for (let i = 1; i < rows.length; i++) if (rows[i][0] <= rows[i - 1][1]) throw new HttpError(400, 'stretches overlap');
      const open = rows.filter((r) => r[2] == null);
      if (open.length > 1) throw new HttpError(400, 'only one stretch can leave its minutes out (it takes the rest)');
      const given = rows.reduce((a, r) => a + (r[2] ?? 0), 0);
      if (open.length) open[0][2] = total - given;
      if (open.length ? given > total : given !== total) throw new HttpError(400, `the stretches add up to ${fmtMins(given)}, the history is ${fmtMins(total)}`);
      h.manual = { start: rows[0][0], end: rows.at(-1)[1], stretches: rows };
      h.mode = 'auto';
    }
    if (b.reset) { delete h.manual; h.mode = 'auto'; }
    if (b.acknowledge) {
      // "keep my dates": the evidence that disagrees with them is no longer pointed out
      if (!h.manual) throw new HttpError(400, 'There are no dates of yours to keep');
      h.manual.ack = true;
      db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(h), id);
      return getGame(e.game_id);
    }
    // history ends where tracking of the game began: when it was added
    if (minutes != null && !h.tracking_start) h.tracking_start = e.first_seen_at;
    if (b.confirm) {
      // "looks right": keep the current estimate exactly as it is, and pin its window so
      // later re-dating (new evidence, algorithm updates) never moves it
      const w = h.inference?.window;
      if (!w) throw new HttpError(400, 'There is no estimate to confirm');
      h.manual = { start: w[0], end: w[1], confirmed: true };
      h.mode = 'auto';
      h.inference = { ...h.inference, confidence: 'high', reasons: ['You confirmed this estimate', ...(h.inference.reasons || []).filter((r) => r !== 'You confirmed this estimate')] };
      tx(db, () => {
        db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(h), id);
        db.prepare("UPDATE sessions SET confidence = 'high', basis = CASE WHEN basis = 'assumed' THEN 'assumed' ELSE 'confirmed' END WHERE entry_id = ? AND source = 'inferred' AND kind = 'estimate'").run(id);
        db.prepare("INSERT OR IGNORE INTO rollup_queue(session_id) SELECT id FROM sessions WHERE entry_id = ? AND source = 'inferred' AND kind = 'estimate'").run(id);
        flushRollups(db);
      });
      return getGame(e.game_id);
    }
    tx(db, () => {
      db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(h), id);
      if (minutes != null) db.prepare('UPDATE entries SET baseline_min = ?, playtime_min = MAX(0, playtime_min + ?) WHERE id = ?').run(minutes, minutes - e.baseline_min, id);
      flushRollups(db);
      reinferMany(db, [id], { settings: settings.all() });
      flushRollups(db);
    });
    return getGame(e.game_id);
  }

  r.get('/api/v1/entries/:id/history/context', (c) => {
    const id = toInt(c.params.id);
    if (!db.prepare('SELECT 1 FROM entries WHERE id = ?').get(id)) throw new HttpError(404, 'Entry not found');
    const q = c.query;
    const start = timeField(q, 'start');
    const end = timeField(q, 'end');
    if (start && end && end < start) throw new HttpError(400, 'end must be after start');
    const ctx = historyContext(db, id, { window: start || end ? [start, end] : null });
    if (!ctx) throw new HttpError(400, 'This entry has no pre-tracking history');
    return ctx;
  }, {
    summary: 'What is known about when an entry\'s pre-tracking history was played, and where a window disagrees with it',
    query: { start: 'a window to check (time)', end: '' },
    returns: '{ entry_id, game_id, platform, account_name, minutes, tracking_start, mode, confidence, window, reasons, manual: { start, end, confirmed, coarse, acknowledged } | null, enrich_pending, '
      + 'marks: [{ key: release|release_igdb|account|added|first_played|first_unlock|last_unlock|last_played|first_tracked|tracking, label, at, source?, detail? (achievement name), use: start|end }] (oldest first), '
      + 'unlocks: { total, unlocked, before_tracking, times (unlocks before tracking, max 500), by_month: [{ key: YYYY-MM, n }] }, tracked_sessions, others: [{ entry_id, platform, account_name, minutes, window, manual }] (the game\'s other history), '
      + 'conflicts: [{ kind: unlocks_before|unlocks_after|first_played_before|last_played_after|before_release, at, n?, text }] (of the window given, else of your dates) }',
  });

  // (a slice at a time: the server keeps answering while a big library is re-dated; a second press while
  // one runs waits for it)
  let reinferring = null;
  r.post('/api/v1/history/reinfer', async () => {
    if (!reinferring) {
      reinferring = (async () => {
        db.prepare('UPDATE entries SET inferred_v = 0 WHERE baseline_min > 0').run();
        flushRollups(db);
        const n = await reinferPendingAsync(db, { log: app.log?.scoped?.('inference'), settings: settings.all() });
        flushRollups(db);
        return n;
      })().finally(() => { reinferring = null; });
    }
    return { ok: true, entries: await reinferring };
  }, { summary: 'Re-date all pre-tracking history with the current algorithm' });

  // Games whose pre-tracking history is least certain first (low-confidence + undated minutes),
  // for the "Improve history" page: one quick answer per game re-dates it.
  r.get('/api/v1/history/review', (c) => {
    const limit = clamp(c.query.limit, 30, 1, 200);
    const offset = clamp(c.query.offset, 0, 0, 1e9);
    const platform = c.query.platform || null;
    return memo(db, `hist-review:${limit}:${offset}:${platform}`, () => {
      const where = `e.baseline_min > 0 AND e.excluded = 0 AND json_extract(e.hist, '$.manual') IS NULL
        AND COALESCE(json_extract(e.hist, '$.mode'), 'auto') = 'auto' ${platform ? 'AND e.platform = ?' : ''}`;
      const args = platform ? [platform] : [];
      const rows = db.prepare(`SELECT * FROM (SELECT e.id, e.platform, e.baseline_min, e.hist, e.game_id, g.title, g.cover_url, a.name account_name,
          (SELECT SUM(CASE WHEN s.kind = 'baseline' OR s.confidence = 'low' THEN s.minutes WHEN s.confidence = 'medium' THEN s.minutes * 0.5 ELSE 0 END)
             FROM sessions s WHERE s.entry_id = e.id AND s.source = 'inferred') unc
        FROM entries e JOIN games g ON g.id = e.game_id LEFT JOIN accounts a ON a.id = e.account_id WHERE ${where})
        WHERE unc > 0 ORDER BY unc DESC, id LIMIT ? OFFSET ?`).all(...args, limit, offset);
      const total = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(unc), 0) m FROM (SELECT (SELECT SUM(CASE WHEN s.kind = 'baseline' OR s.confidence = 'low' THEN s.minutes WHEN s.confidence = 'medium' THEN s.minutes * 0.5 ELSE 0 END)
          FROM sessions s WHERE s.entry_id = e.id AND s.source = 'inferred') unc FROM entries e WHERE ${where}) WHERE unc > 0`).get(...args);
      const meter = Object.fromEntries(['high', 'medium', 'low', 'undated', 'manual'].map((k) => [k, 0]));
      for (const r of db.prepare(`SELECT CASE WHEN json_extract(e.hist, '$.manual') IS NOT NULL THEN 'manual' WHEN s.kind = 'baseline' THEN 'undated' ELSE s.confidence END k, SUM(s.minutes) m
          FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.source = 'inferred' AND e.excluded = 0 GROUP BY k`).all()) meter[r.k || 'low'] = (meter[r.k || 'low'] || 0) + r.m;
      const style = styleOf(db);
      // dates of yours (or estimates you confirmed) that the evidence disagrees with, and you have
      // not said to keep: worth a second look (on the first page only)
      const check = offset ? [] : db.prepare(`SELECT e.id, e.game_id, e.platform, g.title, g.cover_url FROM entries e JOIN games g ON g.id = e.game_id
          WHERE e.baseline_min > 0 AND e.excluded = 0 AND json_extract(e.hist, '$.manual') IS NOT NULL AND json_extract(e.hist, '$.manual.ack') IS NOT 1
            AND COALESCE(json_extract(e.hist, '$.mode'), 'auto') = 'auto' ${platform ? 'AND e.platform = ?' : ''} ORDER BY e.baseline_min DESC`).all(...args)
        .map((r) => ({ r, ctx: historyContext(db, r.id) })).filter((x) => x.ctx?.conflicts.length)
        .map(({ r, ctx }) => ({
          entry_id: r.id, game_id: r.game_id, title: r.title, cover_url: r.cover_url, platform: r.platform, account_name: ctx.account_name, minutes: ctx.minutes,
          manual: ctx.manual, window: ctx.window, conflicts: ctx.conflicts, marks: ctx.marks, unlocks: { before_tracking: ctx.unlocks.before_tracking, by_month: ctx.unlocks.by_month },
        }));
      return {
        total: total.n, uncertain_minutes: Math.round(total.m), meter,
        style: style ? { games: style.games, learned_at: style.learned_at } : null,
        check,
        items: rows.map((r) => {
          const h = JSON.parse(r.hist || '{}');
          const ctx = historyContext(db, r.id);
          return {
            entry_id: r.id, game_id: r.game_id, title: r.title, cover_url: r.cover_url, platform: r.platform, account_name: r.account_name,
            minutes: r.baseline_min, uncertain_minutes: Math.round(r.unc), confidence: h.inference?.confidence || null, window: h.inference?.window || null,
            undated: h.inference?.undated || 0, reasons: h.inference?.reasons || [],
            evidence: { first_played_at: h.first_played_at || null, last_played_at: h.last_played_at || null, date_added: h.date_added || null, release_at: h.release_at || null, tracking_start: h.tracking_start || null },
            // every date it can be told from, oldest first, and the unlocks by month
            marks: ctx.marks, unlocks: { before_tracking: ctx.unlocks.before_tracking, by_month: ctx.unlocks.by_month }, enrich_pending: ctx.enrich_pending,
          };
        }),
      };
    });
  }, {
    summary: 'Games whose pre-tracking history dating is least certain (for quick manual answers), and dates of yours the evidence disagrees with',
    query: { limit: 'max 200', offset: '', platform: '' },
    returns: '{ total, uncertain_minutes, meter, style, check: [{ entry_id, game_id, title, cover_url, platform, account_name, minutes, manual, window, conflicts, marks, unlocks }] (first page only: your dates that evidence disagrees with, '
      + 'not yet kept with acknowledge), items: [{ entry_id, game_id, title, …, window, confidence, reasons, evidence, marks, unlocks: { before_tracking, by_month }, enrich_pending }] (see GET /entries/{id}/history/context) }',
  });

  r.get('/api/v1/history/summary', () => memo(db, 'hist-summary', () => {
    const rows = db.prepare(`SELECT s.kind, s.confidence, COUNT(DISTINCT s.entry_id) entries, SUM(s.minutes) minutes FROM sessions s JOIN entries e ON e.id = s.entry_id
      WHERE s.source = 'inferred' AND e.excluded = 0 GROUP BY s.kind, s.confidence`).all();
    const style = styleOf(db);
    // only titles that can still be enriched (as on /system): custom accounts never are
    const enrichable = db.prepare('SELECT id, platform FROM accounts').all().filter((a) => providers[a.platform]?.enrich).map((a) => a.id);
    const pending = enrichable.length ? db.prepare(`SELECT COUNT(*) n FROM entries WHERE baseline_min > 0 AND enriched_at IS NULL AND account_id IN (${enrichable.map(() => '?').join(',')})`).get(...enrichable).n : 0;
    return { rows, pending_enrichment: pending, version: INFER_VERSION,
      style: style ? { games: style.games, learned_at: style.learned_at } : null };
  }), { summary: 'How much pre-tracking history is dated, by confidence' });

  // ---------- logs & diagnostics ----------
  r.get('/api/v1/logs', (c) => {
    const q = c.query;
    const where = []; const args = [];
    if (q.level) { const lv = q.level.split(','); where.push(`level IN (${lv.map(() => '?').join(',')})`); args.push(...lv); }
    if (q.source) { where.push('source LIKE ?'); args.push(`${q.source}%`); }
    if (q.q) { // literal text: % and _ are not wildcards
      const like = `%${q.q.replace(/[\\%_]/g, '\\$&')}%`;
      where.push("(message LIKE ? ESCAPE '\\' OR context LIKE ? ESCAPE '\\')"); args.push(like, like);
    }
    if (q.since) { where.push('time >= ?'); args.push(toTime(q.since)); }
    if (q.before) { where.push('id < ?'); args.push(toInt(q.before)); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    // (older versions stored oversized contexts cut off mid-JSON)
    const context = (s) => { try { return s ? JSON.parse(s) : null; } catch { return { truncated: true, preview: s.slice(0, 2000) }; } };
    const items = db.prepare(`SELECT * FROM logs ${w} ORDER BY id DESC LIMIT ?`).all(...args, clamp(q.limit, 200, 1, 1000))
      .map((l) => ({ ...l, context: context(l.context) }));
    const counts = db.prepare('SELECT level, COUNT(*) n FROM logs WHERE time > ? GROUP BY level').all(Date.now() - 86_400_000);
    return { items, counts_24h: Object.fromEntries(counts.map((x) => [x.level, x.n])), next: items.length ? items.at(-1).id : null };
  }, { summary: 'Persisted warnings and errors (30 days)', query: { level: 'warn,error', source: 'sync, presence, api, …', q: 'search', since: '', before: 'cursor (id)', limit: '' } });

  r.delete('/api/v1/logs', () => { db.prepare('DELETE FROM logs').run(); return { ok: true }; }, { summary: 'Clear the error log' });

  r.get('/api/v1/system', () => {
    const size = (f) => { try { return fsp.statSync(f).size; } catch { return 0; } };
    const dbFile = app.dbFile;
    const count = (sql, ...a) => db.prepare(sql).get(...a).n;
    const hour = Math.floor(Date.now() / 3_600_000);
    const accounts = db.prepare('SELECT * FROM accounts ORDER BY id').all().map(parseAccount).map((a) => {
      const day = db.prepare('SELECT COALESCE(SUM(calls),0) calls, COALESCE(SUM(errors),0) errors, COALESCE(SUM(rate_limited),0) rate_limited FROM api_usage WHERE account_id = ? AND hour > ?').get(a.id, hour - 24);
      const last = db.prepare('SELECT status, error, duration_ms, started_at, trigger FROM syncs WHERE account_id = ? ORDER BY id DESC LIMIT 1').get(a.id);
      const fails = count("SELECT COUNT(*) n FROM syncs WHERE account_id = ? AND status = 'error' AND started_at > ?", a.id, Date.now() - 7 * 86_400_000);
      return {
        ...publicAccount(a, sync), api_usage_24h: day, last_sync: last || null, failed_syncs_7d: fails,
        can_enrich: !!providers[a.platform]?.enrich,
        enrichment_pending: providers[a.platform]?.enrich ? count('SELECT COUNT(*) n FROM entries WHERE account_id = ? AND baseline_min > 0 AND enriched_at IS NULL', a.id) : 0,
        // how far reading achievements / trophies has got (null: the platform has none)
        achievements: providers[a.platform]?.achievements ? achievementProgress(db, a.id) : null,
        capabilities: providers[a.platform]?.capabilities || null,
      };
    });
    const mem = process.memoryUsage();
    return {
      version, revision, node: process.version, platform: `${process.platform}/${process.arch}`, pid: process.pid, uid: process.getuid?.() ?? null,
      uptime_s: Math.round(process.uptime()), started_at: app.http?.started_at,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone, tz_env: process.env.TZ || null,
      data_dir: dbFile === ':memory:' ? null : dbFile, db_bytes: size(dbFile) + size(`${dbFile}-wal`), memory_mb: Math.round(mem.rss / 1048576), heap_mb: Math.round(mem.heapUsed / 1048576),
      http: app.http || null,
      auth_enabled: auth.enabled(),
      counts: {
        games: count('SELECT COUNT(*) n FROM games'), entries: count('SELECT COUNT(*) n FROM entries'),
        sessions_tracked: count("SELECT COUNT(*) n FROM sessions WHERE kind = 'play'"),
        sessions_estimated: count("SELECT COUNT(*) n FROM sessions WHERE kind = 'estimate'"),
        rollup_rows: count('SELECT COUNT(*) n FROM play_days'), rollup_queue: count('SELECT COUNT(*) n FROM rollup_queue'),
        snapshots: count('SELECT COUNT(*) n FROM snapshots'), presence_spans: count('SELECT COUNT(*) n FROM presence'),
        logs: count('SELECT COUNT(*) n FROM logs'), achievements: count('SELECT COUNT(*) n FROM achievements'),
      },
      backups: app.backups ? (({ files, ...b }) => ({ ...b, before_upgrade: files.filter((f) => f.kind === 'before-upgrade').length, kept: files.length }))(app.backups.status()) : null,
      igdb: app.igdb ? (({ configured, running, last_run_at, last_error, last_counts, coverage, samples }) => ({ configured, running, last_run_at, last_error, last_counts, coverage, samples: samples || [] }))(app.igdb.status()) : null,
      weekly_summary: { enabled: !!(settings.get('weekly_summary') && settings.get('webhook_url')), time: settings.get('weekly_summary_time'), last_sent_week: settings.get('weekly_summary_sent') || null },
      errors_24h: count("SELECT COUNT(*) n FROM logs WHERE level = 'error' AND time > ?", Date.now() - 86_400_000),
      warnings_24h: count("SELECT COUNT(*) n FROM logs WHERE level = 'warn' AND time > ?", Date.now() - 86_400_000),
      accounts,
      console: app.log?.recent?.().slice(-80) || [],
    };
  }, {
    summary: 'Diagnostics: versions, storage, per-account health, API usage & rate limits, recent console output',
    returns: 'accounts[].achievements (Steam, Xbox, PlayStation; null elsewhere): { titles (played titles), done, pending (not read yet), pending_with_history (of those, read by the history enrichment; the rest by the one-time back-fill), '
      + 'refresh_due (played since last read: read after the next sync), achievements, unlocked, last_read_at, version }',
  });

  r.get('/api/v1/showcase', () => {
    const weekStartsOn = settings.get('week_starts_on');
    const year = new Date().getFullYear();
    const estimates = estimatesParam({}, settings);
    // like the dashboard: today and this week are tracked play only; the year and the heatmap
    // follow the estimates setting
    const today = computeStats(db, { range: '1d', group: 'day', weekStartsOn, estimates: 'exclude' });
    const week = computeStats(db, { range: 'week', group: 'day', weekStartsOn, estimates: 'exclude' });
    const thisYear = computeStats(db, { range: 'year', group: 'month', weekStartsOn, estimates });
    const recent = memo(db, `now-playing:${recentFromDay()}`, () => db.prepare(`${GAME_LIST} WHERE rec.recent_minutes > 0 AND g.hidden = 0 ORDER BY agg.last_session DESC LIMIT 12`).all(recentFromDay()).map(gameRow));
    const ms = milestones(db, { limit: 5 });
    const playing = sync.nowPlaying();
    const extras = showcaseExtras(db, { weekStartsOn });
    const tc = extras.trophy_case;
    const race = yearRace(db, { estimates });
    const artFor = [...(race?.games || []).map((g) => g.game_id), ...playing.map((p) => p.game_id), ...recent.map((g) => g.id), ...(thisYear.top_games || []).map((g) => g.game_id),
      tc.top_game?.game_id, tc.rarest?.game_id, extras.records.longest_session?.game_id];
    return {
      generated_at: Date.now(), year,
      lifetime: lifetime(db),
      today: { total_minutes: today.total_minutes, sessions: today.sessions, games_played: today.games_played, hours: todayHours(db) },
      week, year_stats: thisYear,
      year_race: race,
      platform_years: platformYears(db, { estimates }),
      heatmap: heatmap(db, { year, estimates }),
      playing_now: playing,
      recent_games: recent,
      achievements: achievementStats(db, { range: '30d', weekStartsOn, limit: 5 }),
      facts: facts(db, { weekStartsOn, limit: 6 }),
      milestones: { reached: ms.reached.slice(0, 5), coming: ms.coming.slice(0, 3) },
      ...extras,
      lookback: lookback(db),
      ...legendsShowcase(db, settings),
      art: gameArt(db, artFor),
    };
  }, {
    summary: 'Everything a TV showcase rotates through, in one call: lifetime totals, today, this week, this year and its heatmap, what is being played now and lately, '
      + 'achievements of the last 30 days, facts for today, recent and coming milestones',
    tag: 'stats',
    returns: '{ generated_at, year, lifetime (as /stats/lifetime), today: { total_minutes, sessions, games_played, hours[24] (tracked minutes by hour of the day) }, week (as /stats?range=week&group=day&estimates=exclude), '
      + 'year_stats (as /stats?range=year&group=month), heatmap (as /stats/heatmap), playing_now (as /now-playing), recent_games (as /summary now_playing), '
      + 'achievements (as /stats/achievements?range=30d&limit=5), facts (as /stats/facts), milestones: { reached (5 newest), coming (3 nearest) }, '
      + 'trophy_case (as /stats/trophy-case), records: { longest_session, biggest_day, best_week, highlights } (all time, tracked play), '
      + 'series: [{ id, name, games, played, finished, minutes, first_year, last_year, covers }] (3 most played), comparisons: [{ id, text, value }] (lifetime hours as things you can picture), '
      + 'year_race: { year, months: [YYYY-MM] (January to now), games: [{ game_id, title, cover, minutes: [per month] }] (the year\'s 6 most played) } | null, '
      + 'platform_years: [{ year, platforms: [{ platform, minutes }] }] (dated play by year, oldest first; [] under two years), '
      + 'clock: { hours[24], weekday[7], grid[7][24] (weekday 0 = Sunday by hour) } (minutes by hour of day and weekday, last 365 days) | null, '
      + 'rarity: { total, steps: [{ from, to, count }] } (unlocked achievements by % of players who have them: 0-1, 1-5, 5-10, 10-25, 25-50, 50-100) | null, unlocks: [{ name, icon_url, rarity, unlocked_at, grade, points, platform, game_id, title }] (12 newest), '
      + 'lookback: { month: { name, years: [{ year, years_ago, minutes, games, top: [{ game_id, title, minutes, cover }] }] }, season: { name, years: [{ year, label, years_ago, minutes, games, top }] } } (this month and season in years before), '
      + 'eras: [{ id, name, from_day, to_day, minutes, games, top, covers, why?, suggested }] (yours, or found in your play), legends: [{ kind, id, name, tagline, minutes, games, from, to, top, covers, share }], '
      + 'chapters: [{ kind (game|variety|break), game_id, title, name ("The Witcher 3 months": a game chapter\'s name; null otherwise), cover, from, to (YYYY-MM), months, minutes, total_minutes, share, ordinal, games: [{ game_id, title, minutes, cover }] }] (the career as timeline eras, last 12), '
      + 'art: { [game_id]: { hero, hero_alt?, logo, cover } } (TV-sized art for every game named above) }',
  });

  r.get('/api/v1/widget', () => {
    const l = lifetime(db);
    // today / this week use tracked play only, like the dashboard KPIs
    const w = computeStats(db, { range: 'week', weekStartsOn: settings.get('week_starts_on'), estimates: 'exclude' });
    const t = computeStats(db, { range: '1d', estimates: 'exclude' });
    const last = db.prepare(`${SESSION_SELECT} WHERE s.kind = 'play' AND e.excluded = 0 ORDER BY s.sort_time DESC LIMIT 1`).get();
    return {
      today_hours: +(t.total_minutes / 60).toFixed(1), week_hours: +(w.total_minutes / 60).toFixed(1), lifetime_hours: Math.round(l.total_minutes / 60),
      games: l.games, sessions: l.sessions, streak_days: w.streaks.current, top_game_week: w.top_games[0]?.title || null, last_played: last?.title || null,
    };
  }, { summary: 'Flat numbers for dashboards (Homepage, Homarr, Home Assistant)' });
}
