import { background } from '../util.js';
import { tx } from '../db.js';
import { providers } from '../providers/index.js';
import { PC_DEVICE } from '../providers/xbox.js';
import { httpJson } from '../providers/http.js';
import { findOrCreateGame } from './library.js';
import { normalizeTitle, importedAccount } from './titles.js';
import { familyOf, markSamePlay, NO_PLATFORM, beyondRounding } from './platforms.js';
import { nextRun } from './schedule.js';
import { sendWebhook } from './webhook.js';
import { flushRollups } from './rollup.js';
import { unmemoized } from './stats.js';
import { allocate } from './inference.js';
import { isGap, GAP_ASK_MIN, ASK_MS } from './gaps.js';
import { reinferMany, mergeEvidence, reinferPending, relearnStyle } from './inference.js';
import { reconcileAssumed } from './assumed.js';
import { asLogger } from '../logger.js';
import { modelFor, deviceDelta, intSplit } from './model.js';
import { ACH_VERSION, storeAchievements, knownAchievements, TtlCache, PLAYED_SQL, HISTORY_PENDING_SQL, PLAYED_SINCE_SQL } from './achievements.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
// a lifetime total above a hundred years is a bad reading (a value in seconds or ms), not play
const MAX_READING_MIN = 100 * 366 * 1440;
const CRUMB_MIN = 2; // a remainder this small after a recorded sitting is its rounding, not other play
const LATE_GAP = 30 * 86_400_000; // a last played date a month before the window is old play, not a clock off by a few days
const DAY = 24 * HOUR;
// bumped when Xbox titles read wrongly before must be read again once (rereadShortXbox)
const XBOX_ACH_FIX = 1;
// a title's achievements are read again once this old (lists grow: DLC), `stale` of them per run (ACH_PACE)
const ACH_STALE_AFTER = 30 * 24 * 3_600_000;
// Xbox titles with fewer unlocks stored than Xbox reports: read again this often, this many per run
const XBOX_SHORT_EVERY = 7 * 24 * 3_600_000;
const XBOX_SHORT_MAX = 3;
// a total lower than ours this many reports in a row, over a day or more, is the platform's own
// correction, not a glitch (see applyItems: platform_offset)
const LOW_SYNCS = 3;
const PIN_MAX = 360; // a single delta up to 6h is treated as one continuous session
// Xbox services on a PC report games started from Steam too, and can keep reporting one for hours
// after it closes, or report it again later with nothing running. A run of PC sightings of a game
// (its spans at most this far apart) during which Steam's presence saw that game played is this
// echo, not play: such spans are marked session_id = 0 (see steamEcho) - never shown or counted.
const ECHO_GAP = 6 * HOUR;
const REJOIN_MIN = 10 * MIN; // a title seen again this soon after it left was not put down (see applyPresence)
const TYPICAL_SESSION = { median: 120, long: 240 }; // until learned from exactly observed sessions

// Achievements read per enrichment run, after the history pass: titles played since they were
// last read (most recent first), then titles of the one-time back-fill (read before achievements
// were stored). Steam and PSN keep enrichment's pace (requests 250 ms / 3.2 s apart, at most 400
// / 120 per run, runs 5 s / 15 min apart); Xbox never goes below enrichment's 30% reserve and
// back-fills at most a quarter of its hourly limit per clock hour.
const ACH_PACE = {
  steam: { played: 25, backfill: 150, calls: 400, every: 5000, stale: 5 },
  psn: { played: 10, backfill: 40, calls: 120, every: 15 * MIN, stale: 3 },
  xbox: { played: 5, backfill: 40, calls: 45, hourlyShare: 0.25, stale: 2 },
};

/** Apply the keys that changed between `before` and `after` to the current stored state. */
export function mergeState(current, before, after) {
  const out = { ...current };
  for (const [k, v] of Object.entries(after)) if (JSON.stringify(v) !== JSON.stringify(before?.[k])) out[k] = v;
  return out;
}

export function parseAccount(row) {
  if (!row) return null;
  return {
    ...row,
    config: safeJson(row.config, {}),
    state: safeJson(row.state, {}),
    schedule: row.schedule ? safeJson(row.schedule, null) : null,
    enabled: !!row.enabled,
  };
}

function safeJson(s, fallback) {
  try { return JSON.parse(s); } catch { return fallback; }
}

function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
/** Local midnight of a bare 'YYYY-MM-DD' date (a platform's own day), or null. */
function localDay(s) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : null; }
// what one game (and all the games of one sync) may be given on one day of a gap
const GAP_DAY_MAX = 600;
const GAP_ALL_MAX = 720;
function addDays(t, n) { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); }

/**
 * Core algorithm: compare reported lifetime playtime against the last snapshot and turn
 * the difference into play sessions. Every platform-specific decision goes through the
 * account's platform model (model.js): which real-time window a report covers (reporting
 * lag), what "last played" means (session start vs end, self-calibrating), whether an
 * in-progress session is already counted, which counters bound the delta (Steam's
 * 14-day minutes), which device was used and how versions group into one product.
 *
 * Hints are used in order of strength:
 *   presence spans   -> exact start/end (one real session stays one session across reports)
 *   launch counter   -> number of sessions in the window (PSN)
 *   last played      -> pins the session (start or end, per platform)
 *   large deltas     -> spread over the window's days, weighted to the last activity
 *
 * Pre-tracking playtime (first import, late-appearing titles) is never recorded as play:
 * it becomes the entry's history and is dated by the inference engine (inference.js).
 */
/**
 * Close the open presence spans of an account not seen for a while (see lapseAfter: a restart, an
 * outage, polls paused for the API budget): each ends where it was last seen, so the minutes it
 * covers stay on its own day instead of stretching it over the gap. Returns how many.
 */
// a span unseen for longer than this ended: three poll intervals, and never less than two hours,
// as polls back off up to tenfold while an API is failing (a hiccup must not split a session)
/**
 * How long the scheduler waits after `failures` failed syncs in a row: 30 minutes after one,
 * doubling, at most 6 hours. An expired sign-in or a platform down for a day is tried a few times
 * a day, not 48 times; a manual sync always runs.
 */
export const retryDelay = (failures) => (failures > 0 ? Math.min(6 * HOUR, 30 * MIN * 2 ** (failures - 1)) : 0);

// a sync a restart cut off (a container update mid-sync) is no failure of the account
const INTERRUPTED = 'Interrupted by a restart';

/** The account's failed syncs in a row, newest first: { failures, last (started_at of the newest) }. */
export function failureStreak(db, accountId) {
  let failures = 0;
  let last = null;
  let network = true;
  for (const s of db.prepare("SELECT started_at, status, error FROM syncs WHERE account_id = ? AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 12").all(accountId)) {
    if (s.status === 'error' && s.error === INTERRUPTED) continue;
    if (s.status !== 'error') break;
    failures++;
    last ??= s.started_at;
    if (!NETWORK_ERROR.test(s.error || '')) network = false;
  }
  // network: every one of them failed to reach the platform at all (no network on this device: the
  // iPhone opened on a plane, abroad). That says nothing about the account
  return { failures, last, network: failures > 0 && network };
}
// a sync that never reached the platform (providers/http.js)
const NETWORK_ERROR = /^Network error talking to /;

export const lapseAfter = (intervalSec) => Math.max(intervalSec * 3000, 2 * 3600_000);

export function closeLapsedSpans(db, account, now = Date.now()) {
  const sec = providers[account.platform]?.profile?.presence?.interval_sec;
  if (!sec) return 0;
  const rows = db.prepare('SELECT id, last_seen_at FROM presence WHERE account_id = ? AND ended_at IS NULL AND last_seen_at < ?').all(account.id, now - lapseAfter(sec));
  for (const r of rows) db.prepare('UPDATE presence SET ended_at = ? WHERE id = ?').run(r.last_seen_at + (sec * 1000) / 2, r.id);
  return rows.length;
}

export function applyItems(db, account, items, { settings, now = Date.now(), syncId = null, initial, source = 'sync', complete = true }) {
  closeLapsedSpans(db, account, now);
  const model = modelFor(providers[account.platform], account);
  const minSession = Math.max(0, Number(settings.min_session_minutes) || 0);
  const overage = Math.max(0, Number(settings.max_overage_minutes) || 0);
  const useRecent = settings.use_recent_on_import !== false;
  const autoMerge = settings.auto_merge_titles !== false;
  const prevSync = account.last_sync_at;
  const stats = {
    games_seen: 0, games_changed: 0, games_new: 0, sessions_created: 0, minutes_added: 0, baseline_minutes: 0,
    history_minutes: 0, estimated_minutes: 0, exact_sessions: 0, late_minutes: 0, removed: 0, new_sessions: [],
    calibration: { start: 0, end: 0 },
  };

  const getEntry = db.prepare('SELECT * FROM entries WHERE account_id = ? AND ext_id = ?');
  const groupGame = db.prepare('SELECT game_id FROM entries WHERE group_key = ? ORDER BY id LIMIT 1');
  const insEntry = db.prepare(`INSERT INTO entries(account_id, game_id, platform, ext_id, title, icon_url, cover_url, playtime_min, last_played_at, first_played_at, play_count, first_seen_at, last_synced_at, meta, group_key)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const updEntry = db.prepare(`UPDATE entries SET title = ?, icon_url = COALESCE(?, icon_url), cover_url = COALESCE(?, cover_url),
    playtime_min = ?, last_played_at = COALESCE(?, last_played_at), first_played_at = COALESCE(first_played_at, ?), play_count = COALESCE(?, play_count),
    last_synced_at = ?, meta = ?, missing_since = NULL WHERE id = ?`);
  // Rows only change when something in them does: a sync that finds nothing new must not count as
  // a change, or every cached answer (stats.js memo) is dropped after each one.
  const touchEntry = db.prepare(`UPDATE entries SET title = ?1, icon_url = COALESCE(?2, icon_url), cover_url = COALESCE(?3, cover_url),
    last_played_at = COALESCE(?4, last_played_at), first_played_at = COALESCE(first_played_at, ?5), missing_since = NULL
    WHERE id = ?6 AND (title IS NOT ?1 OR icon_url IS NOT COALESCE(?2, icon_url) OR cover_url IS NOT COALESCE(?3, cover_url)
      OR last_played_at IS NOT COALESCE(?4, last_played_at) OR (first_played_at IS NULL AND ?5 IS NOT NULL) OR missing_since IS NOT NULL)`);
  const keepEntry = db.prepare('UPDATE entries SET play_count = COALESCE(?2, play_count), meta = ?3 WHERE id = ?1 AND (play_count IS NOT COALESCE(?2, play_count) OR meta IS NOT ?3)');
  // when the total was last read: where the next session's window starts (no cached answer reads it)
  const checkedEntry = db.prepare('UPDATE entries SET last_synced_at = ? WHERE id = ?');
  const insSnap = db.prepare('INSERT INTO snapshots(entry_id, sync_id, taken_at, playtime_min) VALUES (?, ?, ?, ?)');
  // Imported copies of this platform's games (a restored export, a spreadsheet, GameTrack) that
  // a newly synced entry takes over, so linking an account joins your data instead of doubling it.
  // A copy your export filed under an account (import:<account>:<title>) belongs to that account:
  // only it takes the copy - or this one, when every named copy names one other account (renamed
  // since). Of several other accounts, none: which one this is cannot be told.
  let importedCopies = null;
  let renamed = false;
  const me = String(account.name || '').trim().toLowerCase();
  // (a copy TrueAchievements made says which console generation it was played on: an Xbox 360
  // copy is never taken by the One / Series build of the title, nor the other way round)
  const genOf = (devices) => (!Array.isArray(devices) || !devices.length ? null : devices.includes('Xbox360') ? (devices.some((d) => d !== 'Xbox360') ? null : '360') : 'modern');
  const importedCopy = (title, playtime = 0, devices = null) => {
    if (!importedCopies) {
      importedCopies = new Map();
      const names = new Set();
      // the account's platform family: a PS4 or PS5 row is the PSN account's, a Switch row the
      // Nintendo account's, an Xbox 360 row the Xbox account's
      const fam = familyOf(account.platform);
      for (const e of db.prepare("SELECT * FROM entries WHERE account_id IS NULL AND ext_id LIKE 'import:%'").all()) {
        // (a row that named no platform is a copy of any: taken only when its hours fit, as an
        // import made after the sync would join it - the order they arrive in changes nothing)
        const generic = NO_PLATFORM.has(String(e.platform || '').toLowerCase());
        if (!generic && familyOf(e.platform) !== fam) continue;
        const named = importedAccount(e.ext_id, e.title);
        // GameTrack and TrueAchievements name no account of yours: they are where the copy came from
        const ta = /^trueachievements(?: 360)?$/.test(named);
        const acc = named === 'gametrack' || ta ? '' : named;
        if (acc) names.add(acc);
        const k = normalizeTitle(e.title);
        if (!importedCopies.has(k)) importedCopies.set(k, []);
        importedCopies.get(k).push({ e, acc, generic, gen: ta ? (named === 'trueachievements 360' ? '360' : 'modern') : null });
      }
      renamed = names.size === 1 && !names.has(me);
    }
    const copies = importedCopies.get(normalizeTitle(title)) || [];
    const gen = genOf(devices);
    const rank = (c) => (c.gen && gen && c.gen !== gen ? Infinity : c.generic ? (!c.acc && c.e.playtime_min <= playtime * 1.05 + 60 ? 3 : Infinity)
      : c.acc && c.acc === me ? 0 : !c.acc ? 1 : renamed ? 2 : Infinity);
    let best = -1;
    for (let i = 0; i < copies.length; i++) if (rank(copies[i]) < (best < 0 ? Infinity : rank(copies[best]))) best = i;
    return best < 0 ? null : copies.splice(best, 1)[0].e;
  };
  /** Move an imported copy's real sessions, evidence and your decisions onto the synced entry. */
  const adopt = (entry, old, playtime, { unknown = false } = {}) => {
    const playMin = db.prepare("SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ? AND kind = 'play'").get(old.id).m;
    const firstPlay = db.prepare("SELECT MIN(COALESCE(started_at, window_start)) t FROM sessions WHERE entry_id = ? AND kind = 'play'").get(old.id).t;
    db.prepare("UPDATE sessions SET entry_id = ? WHERE entry_id = ? AND kind = 'play'").run(entry.id, old.id);
    db.prepare('DELETE FROM sessions WHERE entry_id = ?').run(old.id);
    const h = safeJson(old.hist, {});
    mergeEvidence(db, entry.id, {
      anchors: h.anchors?.length ? h.anchors : undefined, first_played_at: h.first_played_at ?? undefined, date_added: h.date_added ?? undefined,
      release_at: h.release_at ?? undefined, manual: h.manual ?? undefined, mode: h.mode ?? undefined,
    });
    if (old.excluded) db.prepare('UPDATE entries SET excluded = 1 WHERE id = ?').run(entry.id);
    // keep the game you organised (status, rating, notes) when the titles grouped differently
    if (old.game_id !== entry.game_id) {
      const created = entry.game_id;
      db.prepare('UPDATE entries SET game_id = ? WHERE id = ?').run(old.game_id, entry.id);
      entry.game_id = old.game_id;
      db.prepare('DELETE FROM games WHERE id = ? AND NOT EXISTS (SELECT 1 FROM entries WHERE game_id = ?) AND created_at = ?').run(created, created, now);
    }
    // achievements the copy brought (GameTrack): the synced entry's, joined with the platform's by its next read
    db.prepare('UPDATE OR IGNORE achievements SET entry_id = ? WHERE entry_id = ?').run(entry.id, old.id);
    db.prepare('DELETE FROM entries WHERE id = ?').run(old.id);
    // the same play, counted once: the most the platform or the copy says (until you answer
    // "Same play?"); your recorded play is part of it, the rest is history
    const total = Math.max(playtime, playMin, beyondRounding(old.playtime_min || 0, playtime) ? old.playtime_min : 0);
    // (a title known only from its achievements, past the cap, reports no time: 0 is "unknown",
    // not a different count, so there is no "Same play?" to ask)
    if (old.playtime_min > 0 && !(unknown && !playtime)) markSamePlay(db, entry.id, { importedMin: old.playtime_min, platformMin: playtime, from: old.platform, at: now });
    if (total !== playtime) db.prepare('UPDATE entries SET playtime_min = ? WHERE id = ?').run(total, entry.id);
    stats.adopted = (stats.adopted || 0) + 1;
    return { playMin, rest: total - playMin, firstPlay };
  };
  const fillCover = db.prepare('UPDATE games SET cover_url = ? WHERE id = ? AND cover_url IS NULL');
  const addHistory = db.prepare('UPDATE entries SET baseline_min = baseline_min + ? WHERE id = ?');
  const insSession = db.prepare(`INSERT INTO sessions(entry_id, sync_id, source, kind, minutes, window_start, window_end, started_at, ended_at, confidence, device, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const extendSession = db.prepare('UPDATE sessions SET minutes = minutes + ?, ended_at = MAX(COALESCE(ended_at, 0), ?), window_end = MAX(COALESCE(window_end, 0), ?) WHERE id = ?');
  const sessionMinutes = db.prepare('SELECT minutes FROM sessions WHERE id = ?');
  const sessionRow = db.prepare("SELECT * FROM sessions WHERE id = ? AND kind = 'play'");
  const spansFor = db.prepare('SELECT * FROM presence WHERE account_id = ? AND ext_id = ? AND started_at < ? AND COALESCE(ended_at, last_seen_at) > ? ORDER BY started_at');
  const linkSpan = db.prepare('UPDATE presence SET session_id = ? WHERE id = ?');
  // finished presence spans of a title no session has used yet, since the account was linked
  const unclaimedSpans = db.prepare('SELECT * FROM presence WHERE account_id = ? AND ext_id = ? AND ended_at IS NOT NULL AND session_id IS NULL AND started_at >= ? ORDER BY started_at');
  // finished presence spans of a title that ended in (from, to), newest first
  const endedSpans = db.prepare('SELECT * FROM presence WHERE account_id = ? AND ext_id = ? AND ended_at IS NOT NULL AND ended_at > ? AND ended_at < ? ORDER BY ended_at DESC');
  // when an entry's total first reached a value
  const reachedAt = db.prepare('SELECT MIN(taken_at) t FROM snapshots WHERE entry_id = ? AND playtime_min >= ?');
  // a recorded session claims any live-presence span it covers, so a span is never used twice
  const claimSpans = db.prepare(`UPDATE presence SET session_id = ? WHERE account_id = ? AND ext_id = ? AND session_id IS NULL
    AND started_at < ? AND COALESCE(ended_at, last_seen_at) > ?`);
  // the part of a Steam echo (see ECHO_GAP) Steam's presence saw the game played in: where minutes
  // the platform credits for it go (Xbox counts some games played from Steam too), never linked to
  // the echo, so it stays hidden; a session already starting there is extended
  const steamSaw = db.prepare(`SELECT MIN(p.started_at) s, MAX(COALESCE(p.ended_at, p.last_seen_at)) e FROM presence p
    JOIN accounts a ON a.id = p.account_id AND a.platform = 'steam' JOIN entries e ON e.account_id = p.account_id AND e.ext_id = p.ext_id
    JOIN games g ON g.id = e.game_id WHERE (e.game_id = ? OR g.norm_title = ?) AND p.started_at < ? AND COALESCE(p.ended_at, p.last_seen_at) > ?`);
  const sessionAt = db.prepare("SELECT id FROM sessions WHERE entry_id = ? AND kind = 'play' AND started_at = ? ORDER BY id DESC LIMIT 1");
  const steamPart = (entry, sp) => {
    const end = sp.ended_at ?? sp.last_seen_at;
    const st = steamSaw.get(entry.game_id ?? -1, normalizeTitle(entry.title || sp.title || '') || null, end, sp.started_at);
    const from = Math.max(sp.started_at, st?.s ?? Infinity);
    const to = Math.min(end, st?.e ?? -Infinity);
    return to > from ? { id: null, session_id: sessionAt.get(entry.id, from)?.id ?? null, started_at: from, ended_at: to, last_seen_at: to, device: sp.device } : null;
  };
  const lastPlay = db.prepare("SELECT * FROM sessions WHERE entry_id = ? AND kind = 'play' ORDER BY sort_time DESC, id DESC LIMIT 1");
  const pinnedAt = db.prepare("SELECT * FROM sessions WHERE entry_id = ? AND kind = 'play' AND started_at = ? AND confidence = 'pinned'");
  // a lump over days without a sync, to be asked about (a session presence corroborated is exact: not a guess)
  const markGap = db.prepare("UPDATE sessions SET basis = 'gap' WHERE id IN (SELECT value FROM json_each(?)) AND confidence IS NOT 'exact'");
  const unpin = db.prepare("UPDATE sessions SET started_at = NULL, ended_at = NULL, window_start = ?, window_end = ?, confidence = 'window', note = ? WHERE id = ?");
  const continueSession = db.prepare('UPDATE sessions SET minutes = ?, started_at = ?, ended_at = ?, window_start = MIN(window_start, ?), window_end = MAX(window_end, ?), confidence = ? WHERE id = ?');
  // what the engine keeps about a copy's platform readings, in its hist (null removes a key)
  const setHist = (id, kv) => {
    const sets = Object.entries(kv).map(([k]) => `'$.${k}', json(?)`);
    db.prepare(`UPDATE entries SET hist = json_set(COALESCE(hist, '{}'), ${sets.join(', ')}) WHERE id = ?`).run(...Object.values(kv).map((v) => JSON.stringify(v)), id);
    db.prepare(`UPDATE entries SET hist = json_remove(hist, ${Object.entries(kv).filter(([, v]) => v == null).map(([k]) => `'$.${k}'`).join(', ') || "'$.__none'"}) WHERE id = ?`).run(id);
  };
  const toInfer = new Set();
  const gapJobs = []; // lumps of days without a sync, spread once every title is read (step G)
  const gapLoad = new Map(); // local day -> minutes lumps of this sync were spread onto (all games)
  const gapSpans = []; // [from, to] of lumps spread over days (their history neighbours are dated again)
  const seen = [];
  // only tracked play is certain enough to subtract (estimates are approximate -> never over-flag)
  const recentCounted = db.prepare(`SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ? AND kind = 'play'
    AND COALESCE(started_at, window_start) >= ? AND sort_time <= ?`);
  // How long this player's sessions usually are (learned from exactly-observed sessions)
  const observed = db.prepare(`SELECT s.minutes FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE e.account_id = ? AND s.kind = 'play' AND s.confidence = 'exact' ORDER BY s.id DESC LIMIT 300`).all(account.id).map((r) => r.minutes).sort((a, b) => a - b);
  const typical = observed.length >= 5
    ? { median: observed[Math.floor(observed.length / 2)], long: observed[Math.floor(observed.length * 0.9)] }
    : TYPICAL_SESSION;

  const play = (entry, title, { minutes, windowStart, windowEnd, started = null, ended = null, confidence, device = null, note = null }) => {
    minutes = Math.round(minutes);
    if (minutes <= 0) return null;
    // window barely longer than the session: we know exactly when it happened (one too short
    // to hold it is widened back instead - the session began before it)
    if (!ended && windowEnd - windowStart <= (minutes + 10) * MIN) {
      if (windowEnd - windowStart >= (minutes - 1) * MIN) { started = windowStart; ended = windowEnd; confidence = 'pinned'; }
      else windowStart = windowEnd - (minutes + 10) * MIN;
    }
    // (whatever said so, no session ends before it starts)
    if (started != null && ended != null && ended < started) ended = started;
    const r = insSession.run(entry.id, syncId, source, 'play', minutes, Math.min(windowStart, started ?? windowStart), Math.max(windowEnd, ended ?? windowEnd), started, ended, confidence, device, note, now);
    const id = Number(r.lastInsertRowid);
    if (started && ended && claimSpans.run(id, account.id, entry.ext_id ?? String(curExt), ended - 5 * MIN, started + 5 * MIN).changes && confidence === 'pinned') {
      // live presence corroborates the pinned times
      db.prepare("UPDATE sessions SET confidence = 'exact' WHERE id = ?").run(id);
      confidence = 'exact';
    }
    stats.sessions_created++;
    stats.minutes_added += minutes;
    if (confidence === 'exact') stats.exact_sessions++;
    stats.new_sessions.push({ id, entry_id: entry.id, game_id: entry.game_id, title, minutes, platform: account.platform, confidence });
    return id;
  };

  // What live presence saw of a title that a delta over [ws, we] can pay for: `spans` in the window
  // (see model.spanReported), and `pending` - sessions presence saw before this window that the
  // platform had not credited yet when its total last moved: a total that catches up late (an
  // Xbox PC game uploads its minutes on its next launch) is theirs first - never stuffed into
  // today's session beyond what it can hold.
  const spanLen = (sp) => Math.max(1, ((sp.ended_at ?? sp.last_seen_at) - sp.started_at) / MIN);
  const spanUsed = (sp) => (sp.session_id ? (sessionMinutes.get(sp.session_id)?.minutes || 0) : 0);
  const watched = (entry, extId, ws, we) => {
    const spans = spansFor.all(account.id, extId, we + 15 * MIN, ws - model.max_session_min * MIN)
      .map((sp) => (sp.session_id === 0 ? steamPart(entry, sp) : sp)).filter(Boolean)
      .filter((sp) => model.spanReported(sp, ws, we) && (!sp.session_id || model.countsInProgress())
        // a finished span its session already fully credited is used up
        && !(sp.session_id && sp.ended_at != null && spanLen(sp) - spanUsed(sp) <= 0));
    const reached = entry.playtime_min > 0 ? reachedAt.get(entry.id, entry.playtime_min)?.t : null;
    const pending = reached && reached < ws
      ? endedSpans.all(account.id, extId, Math.max(reached, now - 7 * DAY), we)
        .filter((sp) => sp.session_id !== 0 && !spans.some((x) => x.id === sp.id) && spanLen(sp) - spanUsed(sp) >= 1)
      : [];
    return { spans, pending };
  };

  // A session credited more minutes than presence saw it run (the platform's counter is the
  // truth for how long; presence polls join a sitting late) begins that much earlier - but never
  // before this account's previous session ended. Otherwise a sitting reads "9:47 - 10:12 AM, 34m".
  const prevEndBefore = db.prepare(`SELECT MAX(s.ended_at) t FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE e.account_id = ? AND s.id != ? AND s.kind = 'play' AND s.ended_at IS NOT NULL AND s.ended_at <= ?`);
  const moveStart = db.prepare('UPDATE sessions SET started_at = ?, window_start = MIN(window_start, ?) WHERE id = ?');
  const fitStart = (id) => {
    const s = id ? sessionRow.get(id) : null;
    if (!s?.started_at || !s.ended_at) return;
    const need = s.ended_at - s.minutes * MIN;
    if (need >= s.started_at - MIN) return;
    const floor = prevEndBefore.get(account.id, s.id, s.started_at)?.t;
    const start = Math.min(s.started_at, Math.max(need, floor ?? -Infinity));
    if (start < s.started_at) moveStart.run(start, start, s.id);
  };

  // Seen first by a sync after this account's first one, with no history from before: everything it
  // has was played while tracked
  const firstSyncAt = db.prepare('SELECT MIN(started_at) t FROM syncs WHERE account_id = ? AND id != ?').get(account.id, syncId ?? -1).t;
  const trackedFromStart = (entry) => firstSyncAt != null && entry.first_seen_at > firstSyncAt + 60 * MIN && !(entry.baseline_min > 0);

  let curExt = null;
  const recordDelta = (entry, it, delta, ws, we, prevMeta) => {
    curExt = String(it.extId);
    const title = it.title || entry.title;
    const { device, offline } = deviceDelta(model, prevMeta?.devices, it.devices);
    const baseNote = offline ? 'Includes offline play reported on reconnect' : null;
    let remaining = delta;

    // 1) live presence spans -> exact sessions (a session reported over several syncs stays one session)
    const seen = watched(entry, String(it.extId), ws, we);
    const { pending } = seen;
    // One sitting seen as two spans (two polls opening it seconds apart, one of them without a
    // device): a span lying inside another is that one's, never a session of its own beside it
    // (GTA VI: 2:23-3:28 PM with 86 minutes and 2:23-2:44 PM with 21 more).
    const endOf = (sp) => sp.ended_at ?? sp.last_seen_at;
    const within = (a, b) => a !== b && a.started_at >= b.started_at - 2 * MIN && endOf(a) <= endOf(b) + 2 * MIN;
    const twins = seen.spans.filter((a) => !a.session_id && seen.spans.some((b) => within(a, b) && (!within(b, a) || b.id < a.id || b.session_id)));
    const spans = seen.spans.filter((sp) => !twins.includes(sp));
    if (spans.length || pending.length) {
      const credit = (sp, m, wsFor, weFor) => {
        if (m <= 0) return;
        const end = sp.ended_at ?? sp.last_seen_at;
        if (sp.session_id) {
          extendSession.run(m, end, end, sp.session_id);
          stats.minutes_added += m;
        } else {
          // presence is ground truth for when the session ran; minutes are what the platform credited
          const id = play(entry, title, { minutes: m, windowStart: wsFor, windowEnd: weFor, started: sp.started_at, ended: end, confidence: 'exact', device: sp.device || device, note: baseNote });
          if (id) { linkSpan.run(id, sp.id); sp.session_id = id; }
        }
        fitStart(sp.session_id);
      };
      const caps = spans.map((sp) => Math.max(1, spanLen(sp) - spanUsed(sp)));
      const total = caps.reduce((a, x) => a + x, 0);
      // more launches reported than presence saw sittings: the minutes beyond what it saw are those
      // other sittings', never slack stretched onto the ones it saw
      const launched = model.play_count && it.playCount != null && entry.play_count != null ? it.playCount - entry.play_count : 0;
      const slackOk = launched <= spans.length;
      let covered;
      if (!pending.length) {
        // (over days without a sync, minutes beyond what presence saw are other days' play: only
        // a poll's worth of slack per sitting, the rest is spread over the gap below)
        covered = Math.min(remaining, !slackOk ? Math.round(total) : Math.round(isGap(ws, we) ? total + 5 * spans.length + 5 : total * 1.25 + 5));
        intSplit(covered, caps).forEach((m, i) => credit(spans[i], m, ws, we));
      } else {
        // what presence saw in this window, then the earlier sessions (newest first, each up to
        // what it ran), then a little slack for this window's edges
        // (whole minutes: intSplit hands out round(now_), so a fractional total let covered drift
        // a minute from what was credited)
        const now_ = Math.min(remaining, Math.round(total));
        intSplit(now_, caps).forEach((m, i) => credit(spans[i], m, ws, we));
        covered = now_;
        for (const sp of pending) {
          const m = Math.min(remaining - covered, Math.floor(spanLen(sp) - spanUsed(sp)));
          if (m <= 0) break;
          credit(sp, m, sp.started_at, sp.ended_at);
          covered += m;
        }
        const slack = spans.length && slackOk ? Math.min(remaining - covered, Math.round(total * 0.25 + 5)) : 0;
        if (slack > 0) { intSplit(slack, caps).forEach((m, i) => credit(spans[i], m, ws, we)); covered += slack; }
      }
      for (const t of twins) {
        const host = spans.find((b) => within(t, b) && b.session_id);
        if (host) linkSpan.run(host.session_id, t.id);
      }
      // learn what this platform's last-played timestamp really marks
      if (it.lastPlayedAt) {
        const nearest = spans.reduce((best, sp) => {
          const d = Math.min(Math.abs(it.lastPlayedAt - sp.started_at), Math.abs(it.lastPlayedAt - (sp.ended_at ?? sp.last_seen_at)));
          return !best || d < best.d ? { sp, d } : best;
        }, null);
        const v = model.vote(it.lastPlayedAt, nearest?.sp);
        if (v) stats.calibration[v]++;
      }
      remaining -= covered;
      if (remaining <= 0) return;
      if (remaining < Math.max(1, minSession)) {
        // a few minutes beyond what presence saw: part of the last observed session, not a new one
        const last = lastPlay.get(entry.id);
        if (last) { extendSession.run(Math.round(remaining), last.ended_at ?? last.window_end ?? now, last.window_end ?? now, last.id); return; }
      }
      // Last played (an end) is where presence saw a sitting end, and no second launch is
      // reported: presence joined that sitting late (a restart, polls paused). The rest is its
      // earlier part - one session that began before presence looked, not a second one pinned
      // over the same hours.
      const launches = model.play_count && it.playCount != null && entry.play_count != null ? it.playCount - entry.play_count : 1;
      const sat = model.lastPlayed === 'end' && it.lastPlayedAt && launches <= 1
        ? spans.find((sp) => sp.id && sp.session_id && sp.ended_at != null && Math.abs(sp.ended_at - it.lastPlayedAt) <= 15 * MIN) : null;
      const s = sat && sessionRow.get(sat.session_id);
      if (s?.started_at && s.ended_at && s.minutes + remaining <= model.max_session_min) {
        const minutes = s.minutes + Math.round(remaining);
        const started = Math.min(s.started_at, s.ended_at - minutes * MIN);
        continueSession.run(minutes, started, s.ended_at, started, s.ended_at, s.confidence, s.id);
        stats.minutes_added += Math.round(remaining);
        return;
      }
    }

    const pcDelta = model.play_count && it.playCount != null && entry.play_count != null ? it.playCount - entry.play_count : 0;
    const k = Math.max(1, Math.min(30, pcDelta));
    const oneLaunch = pcDelta === 1; // the launch counter proves one sitting: never split it
    const spanDays = (we - ws) / DAY;

    // 2) several launches in the window (launch counter): k sessions, the last one pinned
    //    (over days without a sync, the launches say how many days had play instead: G below)
    if (k > 1 && !(isGap(ws, we) && remaining >= GAP_ASK_MIN)) {
      const parts = intSplit(remaining, Array(k).fill(1));
      const last = model.pin(parts[k - 1], ws, we, it.lastPlayedAt);
      for (let i = 0; i < k; i++) {
        if (i === k - 1 && last) play(entry, title, { minutes: parts[i], windowStart: ws, windowEnd: we, ...last, confidence: 'pinned', device, note: baseNote });
        else play(entry, title, { minutes: parts[i], windowStart: ws, windowEnd: last ? Math.max(ws + MIN, Math.min(we, last.started)) : we, confidence: 'window', device, note: baseNote ?? `${k} launches in this window` });
      }
      return;
    }

    // 3a) platforms that count in-progress play: a delta touching the previous session is
    //     the rest of that session (it was still running at the last report) - extend it
    if (model.countsInProgress() && it.lastPlayedAt) {
      const prev = lastPlay.get(entry.id);
      const slack = (model.lag_min + 5) * MIN;
      // only if the previous session was cut off by the last report (it ends at the report boundary)
      const cutOff = prev?.ended_at && prev.ended_at >= ws - slack;
      if (cutOff && prev.started_at && it.lastPlayedAt - remaining * MIN < prev.ended_at + slack && it.lastPlayedAt >= prev.started_at) {
        const minutes = prev.minutes + Math.round(remaining);
        const ended = Math.max(prev.ended_at, it.lastPlayedAt);
        continueSession.run(minutes, Math.min(prev.started_at, ended - minutes * MIN), ended, ws, we, prev.confidence === 'exact' ? 'exact' : 'pinned', prev.id);
        stats.minutes_added += Math.round(remaining);
        return;
      }
    }

    // 3b) platforms that credit minutes late: last played (an end) has not moved since the last
    //     report and lies before this window, so nothing was played in it - a total read while it
    //     still lagged has caught up. The minutes join the session that ended then, or become one
    //     ending then; never a session of their own somewhere between two syncs. The same for a
    //     last played time that moved on but is still before this window (a report later than the
    //     platform's usual lag, or one served from a cache): that sitting ended then, before the
    //     last report - not inside this window, after it.
    if (model.lag_min > 0 && model.lastPlayed === 'end' && !spans.length && remaining <= PIN_MAX && it.lastPlayedAt
      && (it.lastPlayedAt === entry.last_played_at || it.lastPlayedAt > (entry.last_played_at ?? 0))
      && it.lastPlayedAt < ws && !model.pin(remaining, ws, we, it.lastPlayedAt)) {
      const lp = it.lastPlayedAt;
      const m = Math.round(remaining);
      const prev = lastPlay.get(entry.id);
      if (prev?.source === source && prev.started_at && prev.ended_at && Math.abs(prev.ended_at - lp) <= 15 * MIN) {
        // (times presence saw stand; a pinned session began that much earlier)
        if (prev.confidence === 'exact') extendSession.run(m, prev.ended_at, prev.window_end, prev.id);
        else continueSession.run(prev.minutes + m, Math.min(prev.started_at, prev.ended_at - (prev.minutes + m) * MIN), prev.ended_at, prev.ended_at - (prev.minutes + m) * MIN, prev.ended_at, prev.confidence, prev.id);
        stats.minutes_added += m;
      } else play(entry, title, { minutes: m, windowStart: lp - m * MIN, windowEnd: lp, started: lp - m * MIN, ended: lp, confidence: 'pinned', device, note: baseNote ?? 'Credited late by the platform' });
      return;
    }

    // 3-) self-repair for 'start' platforms: if this launch time was already used to pin an
    //     earlier delta, that earlier delta could not have started there (the launch was a
    //     session still running at the last report) - move it to before the launch.
    if (model.lastPlayed === 'start' && it.lastPlayedAt) {
      const clash = pinnedAt.get(entry.id, it.lastPlayedAt);
      if (clash) {
        const end = it.lastPlayedAt - 5 * MIN;
        unpin.run(Math.max(clash.window_start ?? end - (clash.minutes + 120) * MIN, end - (clash.minutes + 120) * MIN), end, 'Re-placed: the launch time belonged to a later session', clash.id);
      }
    }

    // G) days without a sync (the iPhone app not opened, a server that was off): one lump for
    //    several days. Never all on one day: spread over days of the gap (the last-played day
    //    always one of them, its share the sitting that ended then; not the days presence
    //    watched), using what the platform says about those days: Nintendo's minutes for each of
    //    its last 7 days and its count of days played, Steam's last-2-weeks minutes, PlayStation's
    //    launch count. Long lumps are asked about ("Which days did you play?", services/gaps.js).
    //    One launch of up to 6 hours is one sitting.
    if (isGap(ws, we) && !(oneLaunch && remaining <= PIN_MAX) && remaining >= GAP_ASK_MIN) {
      const ids = [];
      const keep = (id) => { if (id) ids.push(id); };
      const lp = it.lastPlayedAt;
      const anchor = model.lastActivity(lp, remaining, ws, we);
      const total = Math.round(remaining);
      // the gap runs to the last play (the sync's own time without one)
      const end = anchor ? (model.lastPlayed === 'start' ? Math.min(we, anchor + Math.min(total, typical.median) * MIN) : anchor) : we;
      // ... and never from before the title was first played
      const from = it.firstPlayedAt && it.firstPlayedAt > ws && it.firstPlayedAt < end - MIN ? it.firstPlayedAt : ws;
      // (run after every title of the report, the one that ended soonest first: it has the fewest
      // days to go on, and the others then keep off the days it fills)
      const ext = curExt;
      gapJobs.push({ end, run: () => {
        curExt = ext;
        const watchedDays = new Set(spans.map((sp) => startOfDay(sp.started_at)));
        const learned = typical !== TYPICAL_SESSION;
        const pinOn = (m, ds) => (anchor ? model.pin(m, ds, we, lp) : null);
        const place = (m, ds, de, last, note) => {
          if (m <= 0 || de <= ds) return;
          const day = startOfDay(ds);
          gapLoad.set(day, (gapLoad.get(day) || 0) + m);
          const pin = last ? pinOn(m, ds) : null;
          if (pin) keep(play(entry, title, { minutes: m, windowStart: ws, windowEnd: we, ...pin, confidence: 'pinned', device, note: baseNote }));
          else keep(play(entry, title, { minutes: m, windowStart: ds, windowEnd: de - 1, confidence: 'window', device, note: baseNote ?? note }));
        };
        // `minutes` over the days of [a, b): `days` of them had play when the platform says how many
        const spread = (minutes, a, b, { last = false, days = null } = {}) => {
          if (minutes <= 0) return 0;
          if (b <= a) b = a + MIN;
          const d0 = startOfDay(a);
          const n = Math.max(1, Math.round((startOfDay(b - 1) - d0) / DAY) + 1);
          const part = (i) => [Math.max(a, addDays(d0, i)), Math.min(b, addDays(d0, i + 1))];
          // a lump that fits one ordinary sitting (of this player's, learned from sessions presence
          // watched) is that sitting; it is still asked about when the gap is long
          // (90 minutes until it is learned: one evening, while two evenings of an hour - someone
          // who opens the app every other day - are two days)
          if (last && anchor && !(days > 1) && minutes <= (learned ? typical.median : 90)) {
            const [ds, de] = part(n - 1);
            place(minutes, ds, de, true, 'Spread over the days since the last sync');
            return minutes;
          }
          // what each day can hold: 10 h of one game, 12 h of all the games this sync spreads
          const free = (i) => { const [ds, de] = part(i); return Math.max(0, Math.min(GAP_DAY_MAX, GAP_ALL_MAX - (gapLoad.get(startOfDay(ds)) || 0), Math.floor((de - ds) / MIN))); };
          let room = Array.from({ length: n }, (_, i) => free(i));
          const open = room.map((r, i) => (watchedDays.has(addDays(d0, i)) ? 0 : r));
          if (open.reduce((x, y) => x + y, 0) >= minutes) room = open;
          if (room.reduce((x, y) => x + y, 0) < minutes) room = Array.from({ length: n }, (_, i) => { const [ds, de] = part(i); return Math.max(0, Math.min(1440, Math.floor((de - ds) / MIN))); });
          let avail = room.map((r, i) => (r > 0 ? i : -1)).filter((i) => i >= 0);
          if (!avail.length) return 0;
          // the day the gap began on, when the sync before it came late in the evening: its play was
          // most likely before that sync (counted then) - only when the other days can hold the lump
          const short = (i) => { const [ds, de] = part(i); return de - ds < 6 * HOUR; };
          if (avail.length > 1 && avail[0] === 0 && n > 1 && short(0) && avail.slice(1).reduce((x, i) => x + room[i], 0) >= minutes) avail = avail.slice(1);
          // How many days had play: what the platform says, else about one a day for a sitting a
          // little under this player's usual one (45 minutes until it is learned), more when that
          // would pass the day's room, never more than the gap has days. Spaced evenly over the
          // gap, always with the last-played day; a day other games of this sync already fill gives
          // way to an emptier neighbour.
          // (a short gap, not asked about, leans to every day: someone who opens the app every other
          // day plays most days, and a missed day would break their streak)
          const sitting = learned ? Math.max(30, Math.round(typical.median * 0.75)) : end - from < ASK_MS ? 45 : 90;
          let k = Math.min(avail.length, Math.max(1, Math.ceil(minutes / GAP_DAY_MAX), days > 0 ? Math.round(days) : Math.round(minutes / sitting)));
          let chosen;
          for (;;) {
            chosen = new Set(Array.from({ length: k }, (_, j) => avail[avail.length - 1 - (k === 1 ? 0 : Math.round((j * (avail.length - 1)) / (k - 1)))]));
            for (const i of [...chosen]) {
              if (last && i === avail[avail.length - 1]) continue;
              const load = (x) => gapLoad.get(addDays(d0, x)) || 0;
              if (!load(i)) continue;
              const alt = [i - 1, i + 1].find((x) => avail.includes(x) && !chosen.has(x) && load(x) < load(i));
              if (alt != null) { chosen.delete(i); chosen.add(alt); }
            }
            if (k >= avail.length || [...chosen].reduce((x, i) => x + room[i], 0) >= minutes) break;
            k++;
          }
          // (days other games of this sync already fill take less of it)
          const loaded = avail.some((i) => gapLoad.get(addDays(d0, i)));
          const w = room.map((r, i) => (chosen.has(i) ? (loaded ? r : 1) : 0));
          const alloc = intSplit(minutes, allocate(minutes, w, { cap: room.map((c, i) => (w[i] ? c : 0)), minDay: 1 }));
          // (the odd minutes go to the last-played day: it is never below the others)
          for (let guard = 0; last && anchor && guard < 50 && alloc[n - 1] < room[n - 1]; guard++) {
            const uneven = alloc.some((m, j) => j < n - 1 && m > 0 && m < alloc[n - 1]);
            const i = alloc.findIndex((m, j) => j < n - 1 && (m > alloc[n - 1] || (m === alloc[n - 1] && uneven)));
            if (i < 0) break;
            alloc[i]--; alloc[n - 1]++;
          }
          let put = 0;
          alloc.forEach((m, i) => { const [ds, de] = part(i); if (m > 0 && de > ds) { place(m, ds, de, last && i === n - 1, 'Spread over the days since the last sync'); put += m; } });
          return put;
        };

        let rest = total;
        let restTo = end;
        // the launch counter (PlayStation) and Nintendo's days-played count: how many days had play
        const launches = pcDelta > 1 ? pcDelta : null;
        const daysBefore = Number(prevMeta?.played_days); const daysNow = Number(it.meta?.played_days);
        let playedDays = Number.isFinite(daysBefore) && Number.isFinite(daysNow) && daysNow > daysBefore ? daysNow - daysBefore : launches;
        // Nintendo: the minutes of each of the last days, as the platform dated them. The days after
        // the one the gap began on are placed as they are; the rest of the lump is from before them
        // (the platform's recent days have no other play).
        const recent = it.recentMin == null ? null : Math.max(0, Math.floor(Number(it.recentMin) || 0));
        const recentDays = it.recentWindowDays || model.recent?.days || 14;
        const byDay = (it.recentByDay || []).map((d) => ({ start: localDay(d.day), minutes: Math.max(0, Math.round(Number(d.minutes) || 0)) }))
          .filter((d) => d.start != null && d.minutes > 0 && d.start > startOfDay(ws) && d.start <= startOfDay(end - 1)).sort((a, b) => a.start - b.start);
        const exact = byDay.reduce((x, d) => x + d.minutes, 0);
        if (byDay.length && exact <= rest) {
          const lastDay = startOfDay(end - 1);
          for (const d of byDay) place(d.minutes, Math.max(ws, d.start), Math.min(we, addDays(d.start, 1)), d.start === lastDay, 'The day Nintendo says it was played');
          rest -= exact;
          if (playedDays) playedDays = Math.max(0, playedDays - byDay.length);
          // the recent days Nintendo lists, played or not: earlier play is before them
          const firstListed = localDay(it.recentFrom) ?? byDay[0].start;
          restTo = Math.max(from + MIN, Math.min(end, firstListed));
        } else if (model.recent?.strict && recent != null && recent < rest && now - from > recentDays * DAY) {
          // Steam: the minutes of the last 2 weeks are in the last 2 weeks; the rest is from before
          const cut = now - recentDays * DAY;
          if (recent > 0 && end > cut) {
            rest -= spread(recent, Math.max(from, cut), end, { last: true });
            restTo = cut;
          } else restTo = Math.min(end, cut);
        }
        if (rest > 0) {
          const lastPart = restTo >= end;
          const put = spread(rest, from, restTo, { last: lastPart, days: playedDays });
          // (nothing fitted before the exact days: the rest joins the gap's own days)
          if (put < rest) spread(rest - put, from, end, { last: true });
        }
        if (ids.length) { markGap.run(JSON.stringify(ids)); gapSpans.push([Math.min(ws, from), end]); }
      } });
      return;
    }

    // 3) one continuous session, pinned by last played (start or end, per platform)
    if (remaining <= PIN_MAX) {
      const pin = model.pin(remaining, ws, we, it.lastPlayedAt);
      const lp = it.lastPlayedAt;
      // The launch the last report already showed, before this window began, with no minutes of
      // its own yet: that session was still running then (the total is written when a game closes)
      const prevLaunch = model.lastPlayed === 'start' && entry.last_played_at && entry.last_played_at < ws
        && entry.last_played_at >= ws - model.max_session_min * MIN && !sessionAt.get(entry.id, entry.last_played_at) ? entry.last_played_at : null;
      // an earlier sitting needs time of its own: in the window before the last one, or from that
      // earlier launch. Without it the whole delta is the session the last-played time pins
      const roomBefore = (lastPart) => Math.max(0, (prevLaunch != null ? lp - 5 * MIN - prevLaunch : (model.lastPlayed === 'start' ? lp : lp - lastPart * MIN) - 5 * MIN - ws) / MIN);
      if (model.lastPlayed === 'start' && lp && lp > ws && lp < we + 2 * MIN && (!pin || (remaining > typical.long && !oneLaunch
        && roomBefore(0) >= Math.round(remaining) - Math.min(typical.median, Math.round(remaining) - 1)))) {
        // A launch time only proves the LAST session started then. When the delta doesn't fit
        // after it, or is longer than this player's long sessions: a typical session at the
        // launch, the rest earlier in the same sitting. (If that launch was really a session
        // still running at report time, the next report re-places it - see 3- above.)
        const room = Math.max(0, Math.floor((we - lp) / MIN) - 1);
        const lastPart = Math.max(0, Math.min(Math.round(remaining) - 1, typical.median, room));
        const before = Math.round(remaining) - lastPart;
        if (lastPart > 0) play(entry, title, { minutes: lastPart, windowStart: ws, windowEnd: we, started: lp, ended: lp + lastPart * MIN, confidence: 'pinned', device, note: baseNote });
        const end = Math.max(ws + MIN, lp - 5 * MIN);
        // the session running at the last report began at that launch - not somewhere after the
        // report (which moved a session begun before midnight onto the next day)
        if (prevLaunch != null && prevLaunch + before * MIN <= end) {
          play(entry, title, { minutes: before, windowStart: prevLaunch, windowEnd: end, started: prevLaunch, ended: prevLaunch + before * MIN, confidence: 'pinned', device, note: baseNote });
          return;
        }
        play(entry, title, { minutes: before, windowStart: Math.max(ws, end - (before + 120) * MIN), windowEnd: end, confidence: 'window', device, note: baseNote ?? 'Earlier session before the last launch' });
        return;
      }
      if (pin && model.lastPlayed === 'end' && remaining > typical.long && !oneLaunch
        && roomBefore(Math.min(Math.round(remaining) - 1, typical.median)) >= Math.round(remaining) - Math.min(Math.round(remaining) - 1, typical.median)) {
        // mirror case for 'end' platforms: last played only proves when the LAST session ended
        const lastPart = Math.min(Math.round(remaining) - 1, typical.median);
        const before = Math.round(remaining) - lastPart;
        play(entry, title, { minutes: lastPart, windowStart: ws, windowEnd: we, started: lp - lastPart * MIN, ended: lp, confidence: 'pinned', device, note: baseNote });
        const end = Math.max(ws + MIN, lp - lastPart * MIN - 5 * MIN);
        play(entry, title, { minutes: before, windowStart: Math.max(ws, end - (before + 120) * MIN), windowEnd: end, confidence: 'window', device, note: baseNote ?? 'Earlier session before the last one' });
        return;
      }
      if (pin) { play(entry, title, { minutes: remaining, windowStart: ws, windowEnd: we, ...pin, confidence: 'pinned', device, note: baseNote }); return; }
    }

    // 4) big delta over a multi-day window: spread over days, weighted to the last activity
    if (remaining > PIN_MAX && spanDays > 1.2) {
      const anchor = model.lastActivity(it.lastPlayedAt, remaining, ws, we);
      let end = anchor || we;
      // an end at exactly local midnight leaves no time on that day (date-only timestamps)
      if (end === startOfDay(end) && end > ws) end -= 1;
      const d0 = startOfDay(ws);
      const n = Math.max(1, Math.round((startOfDay(end) - d0) / DAY) + 1);
      const weights = Array.from({ length: n }, (_, i) => 1 + (anchor ? 3 * Math.exp(-((n - 1 - i) ** 2) / 2) : 0));
      // each day holds at most what fits in its part of the window (the first and last are cut
      // by the syncs): a full share on a day the window barely covers would spill before it
      const room = Array.from({ length: n }, (_, i) => {
        const ds = Math.max(ws, addDays(d0, i)); const de = Math.min(end, addDays(d0, i + 1) - 1);
        return Math.max(0, Math.min(600, Math.floor((de - ds) / MIN)));
      });
      const cap = room.reduce((a, x) => a + x, 0) >= remaining ? room : 600;
      const alloc = intSplit(remaining, allocate(remaining, weights, { cap, minDay: 15 }));
      alloc.forEach((m, i) => {
        if (m <= 0) return;
        const ds = Math.max(ws, addDays(d0, i));
        const de = Math.min(end, addDays(d0, i + 1) - 1);
        if (de <= ds) return;
        play(entry, title, { minutes: m, windowStart: ds, windowEnd: de, confidence: 'window', device, note: baseNote ?? 'Spread over the sync window' });
      });
      return;
    }
    // 5) more minutes than the window is long (on-exit platforms: the session began before the
    //    window): placed by last played when that fits; otherwise it ended inside the window,
    //    so it began at most its own length before it
    if (remaining > (we - ws) / MIN) {
      const pin = model.pin(remaining, ws, we, it.lastPlayedAt);
      if (pin) { play(entry, title, { minutes: remaining, windowStart: ws, windowEnd: we, ...pin, confidence: 'pinned', device, note: baseNote }); return; }
      ws -= Math.min(remaining, model.max_session_min) * MIN;
    }
    play(entry, title, { minutes: remaining, windowStart: ws, windowEnd: we, confidence: 'window', device, note: baseNote });
  };

  const history = (entry, minutes, it, extra = {}) => {
    if (minutes <= 0) return;
    addHistory.run(minutes, entry.id);
    mergeEvidence(db, entry.id, {
      tracking_start: now,
      last_played_at: it.lastPlayedAt ?? undefined,
      first_played_at: model.first_played ? (it.firstPlayedAt ?? undefined) : undefined,
      play_count: model.play_count ? (it.playCount ?? undefined) : undefined,
      date_added: it.dateAdded ?? undefined,
      recent_min: useRecent && it.recentMin ? Math.min(it.recentMin, minutes) : undefined,
      recent_days: it.recentWindowDays ?? model.recent?.days ?? undefined,
      ...extra,
    });
    stats.history_minutes += minutes;
    toInfer.add(entry.id);
  };

  for (let it of items) {
    if (!it || it.extId == null) continue;
    // a last played time ahead of ours (the platform's clock runs fast) is now: a session never
    // ends in the future
    if (it.lastPlayedAt > now) it = { ...it, lastPlayedAt: now };
    const recentDays = it.recentWindowDays || model.recent?.days || 14;
    stats.games_seen++;
    const extId = String(it.extId);
    // an unreadable or impossible total (Infinity, a value in the wrong unit) is no reading
    const reading = Number(it.playtimeMin);
    const readable = Number.isFinite(reading) && reading <= MAX_READING_MIN;
    if (!readable && it.playtimeMin != null) stats.bad_readings = (stats.bad_readings || 0) + 1;
    let playtime = readable ? Math.max(0, Math.floor(reading || 0)) : null;
    const lastPlayedAt = it.lastPlayedAt || null;
    const meta = { ...(it.meta || {}), ...(it.devices ? { devices: it.devices } : {}) };
    const metaJson = JSON.stringify(meta);
    const recent = it.recentMin == null ? null : Math.max(0, Math.floor(Number(it.recentMin) || 0));
    let entry = getEntry.get(account.id, extId);
    if (playtime == null) playtime = entry?.playtime_min || 0;

    if (!entry) {
      stats.games_new++;
      // versions of one product (PS4 + PS5) share a game regardless of their titles
      const grouped = it.groupKey ? groupGame.get(it.groupKey) : null;
      const gameId = grouped?.game_id ?? findOrCreateGame(db, { title: it.title, coverUrl: it.coverUrl }, { autoMerge, now });
      const r = insEntry.run(account.id, gameId, account.platform, extId, String(it.title || extId), it.iconUrl || null, it.coverUrl || null,
        playtime, lastPlayedAt, it.firstPlayedAt || null, it.playCount ?? null, now, now, metaJson, it.groupKey || null);
      entry = { id: Number(r.lastInsertRowid), game_id: gameId, title: it.title, play_count: null };
      seen.push(entry.id);
      fillCover.run(it.coverUrl || null, gameId);
      insSnap.run(entry.id, syncId, now, playtime);
      // (a title past the platform's cap, known only from its achievements, reports no playtime:
      // taking over an imported copy keeps the copy's hours, adopt counts the most either says)
      const copy = it.noAdopt ? null : importedCopy(it.title || extId, playtime, it.meta?.devices);
      if (copy) {
        const a = adopt(entry, copy, playtime, { unknown: !!it.meta?.beyond_cap });
        history(entry, a.rest, { ...it, lastPlayedAt: a.firstPlay ? Math.min(it.lastPlayedAt ?? a.firstPlay, a.firstPlay) : it.lastPlayedAt }, a.firstPlay ? { tracking_start: a.firstPlay } : {});
        continue;
      }
      if (playtime <= 0) continue;

      // (a title whose lookup was deferred is judged from the sync before the deferral)
      const from = it.windowFrom ?? prevSync;
      const [ws, we] = model.window(from ?? now, now);
      const playedBeforeWindow = from && lastPlayedAt && lastPlayedAt < ws - 2 * MIN;
      const startedBeforeWindow = from && it.firstPlayedAt && it.firstPlayedAt < ws - 2 * MIN;
      // A game listed only after it was played (a free game Steam adds a day later, a title the
      // platform was slow to report): when presence saw that play, those sittings are tracked
      // sessions at their real times (with the usual slack for presence's poll gaps), not history.
      // Only what presence did not see is history. (Play since the last sync is handled below.)
      if (playedBeforeWindow && !initial && !it.backfill) {
        const watched = unclaimedSpans.all(account.id, extId, account.created_at || 0);
        if (watched.length) {
          curExt = extId;
          const lens = watched.map((sp) => Math.max(1, (sp.ended_at - sp.started_at) / MIN));
          const covered = Math.min(playtime, Math.round(lens.reduce((a, x) => a + x, 0) * 1.25 + 5));
          intSplit(covered, lens).forEach((m, i) => {
            const sp = watched[i];
            if (m <= 0) return;
            const id = play({ ...entry, ext_id: extId }, it.title || entry.title, { minutes: m, windowStart: sp.started_at, windowEnd: sp.ended_at, started: sp.started_at, ended: sp.ended_at, confidence: 'exact', device: sp.device || null });
            if (id) linkSpan.run(id, sp.id);
          });
          stats.games_changed++;
          if (playtime > covered) history(entry, playtime - covered, it, { tracking_start: watched[0].started_at });
          continue;
        }
      }
      const isImport = initial || !prevSync || it.backfill || playedBeforeWindow;
      if (isImport) {
        // first sight of existing playtime -> history (dated by inference, never a burst today)
        history(entry, playtime, it);
        continue;
      }
      const elapsed = (we - ws) / MIN;
      if (!startedBeforeWindow && playtime <= model.capacityMin(ws, we) + overage) {
        // brand-new game, all of it played since the last report: its launch and per-device
        // counters started at zero
        recordDelta(model.play_count && it.playCount != null ? { ...entry, play_count: 0 } : entry, it, playtime,
          it.firstPlayedAt && it.firstPlayedAt > ws ? Math.max(ws, it.firstPlayedAt - 2 * MIN) : ws, we, { devices: {} });
        stats.games_changed++;
        continue;
      }
      // partly older: a recent-minutes counter tells us how much is new, the rest is history
      const fresh = model.recent && recent ? Math.min(recent, playtime, elapsed) : 0;
      if (fresh >= Math.max(1, minSession)) { recordDelta(entry, it, fresh, Math.max(ws, now - recentDays * DAY), we, null); stats.games_changed++; }
      history(entry, playtime - (fresh >= Math.max(1, minSession) ? fresh : 0), it, { recent_min: undefined });
      continue;
    }

    seen.push(entry.id);
    // totals of presence-tracked titles (no platform playtime) are ours: a report fetched before a
    // presence session was recorded must never take it away
    const unmetered = !!account.state?.unmetered?.[extId];
    if (unmetered && !it.backfill) playtime = Math.max(playtime, entry.playtime_min);
    // A platform that lowered a total for good (see LOW_SYNCS): its readings are counted from where
    // our total stood when it did, so play after it is new play again - until the platform's own
    // number comes back (a jump no play could make), when its readings are taken as they are.
    const eh = readable && !unmetered && !it.backfill ? safeJson(entry.hist, {}) : null;
    let offset = eh?.platform_offset > 0 ? eh.platform_offset : 0;
    if (offset) {
      // (back: in one report it reached the number it stood at before it dropped, by a jump as big
      // as the drop - play since then would climb there step by step)
      const back = eh.platform_high != null && playtime >= eh.platform_high && eh.platform_raw != null && playtime - eh.platform_raw >= 0.9 * offset;
      if (back) { offset = 0; setHist(entry.id, { platform_offset: null, platform_raw: null, platform_high: null }); }
      else { if (eh.platform_raw !== playtime) setHist(entry.id, { platform_raw: playtime }); playtime += offset; }
    }
    // A total set through the API (POST /entries/:id/playtime) stands until the platform reads it:
    // a lower reading takes it back (its sessions go, the total before it returns), so the play the
    // platform reports above that total is counted, never swallowed by the pushed number.
    const ap = readable && !it.backfill ? safeJson(entry.hist, {}).api_push : null;
    if (ap) {
      if (playtime < ap.total && ap.before <= entry.playtime_min) {
        db.prepare('DELETE FROM sessions WHERE entry_id = ? AND id IN (SELECT value FROM json_each(?))').run(entry.id, JSON.stringify(ap.sessions || []));
        db.prepare('UPDATE entries SET playtime_min = ? WHERE id = ?').run(ap.before, entry.id);
        entry.playtime_min = ap.before;
      }
      setHist(entry.id, { api_push: null });
    }
    let delta = playtime - entry.playtime_min;
    if (eh && delta >= 0 && eh.platform_low) setHist(entry.id, { platform_low: null });
    if (delta === 0 || (delta > 0 && delta < minSession)) {
      // Nothing (or too little) changed. Keep the old snapshot time when a small delta is
      // pending so it accumulates into the next real session.
      touchEntry.run(String(it.title || entry.title), it.iconUrl || null, it.coverUrl || null, lastPlayedAt, it.firstPlayedAt || null, entry.id);
      if (delta === 0) {
        keepEntry.run(entry.id, it.playCount ?? null, metaJson);
        unmemoized(db, checkedEntry.run(now, entry.id));
      }
      continue;
    }

    if (delta < 0) {
      // A lower total than before is almost always a glitch (an empty stat, a bad report) that
      // comes back later; following it would count the time again on recovery. The total stays
      // at its high-water mark and only play above it is new.
      touchEntry.run(String(it.title || entry.title), it.iconUrl || null, it.coverUrl || null, lastPlayedAt, it.firstPlayedAt || null, entry.id);
      stats.decreases = (stats.decreases || 0) + 1;
      // ... unless it stays lower, report after report, for a day: the platform corrected itself
      // (a reset stat, a merged save) and play after it would never be counted. Our total stands
      // (what was counted stays counted); the platform's readings count on from it.
      // (not while "Same play?" waits: our total is then an imported copy's, above the platform's by
      // design - the answer settles it, and a rebase would put the hours back after it)
      if (!eh || (eh.same_play && !eh.same_play.answered)) continue;
      const raw = playtime - offset;
      const low = { since: eh.platform_low?.since ?? now, n: (eh.platform_low?.n || 0) + 1, raw0: eh.platform_low?.raw0 ?? raw };
      if (!(low.n >= LOW_SYNCS && now - low.since >= DAY)) { setHist(entry.id, { platform_low: low }); continue; }
      // counted from the first lower reading: what was played while it stayed lower is play too
      const high = entry.playtime_min - offset;
      offset = entry.playtime_min - Math.min(low.raw0, raw);
      setHist(entry.id, { platform_low: null, platform_offset: offset, platform_raw: raw, platform_high: high });
      stats.rebased = (stats.rebased || 0) + 1;
      playtime = raw + offset;
      delta = playtime - entry.playtime_min;
      if (delta <= 0 || delta < minSession) continue;
    }

    const prevMeta = safeJson(entry.meta, {});
    updEntry.run(String(it.title || entry.title), it.iconUrl || null, it.coverUrl || null, playtime, lastPlayedAt, it.firstPlayedAt || null, it.playCount ?? null, now, metaJson, entry.id);
    insSnap.run(entry.id, syncId, now, playtime);
    if (it.backfill) {
      // a total that only now became available (a title tracked by presence whose platform starts
      // reporting playtime): what we tracked is part of it, the rest is history from before
      // tracking - never new play today
      const firstTracked = db.prepare("SELECT MIN(COALESCE(started_at, window_start)) t FROM sessions WHERE entry_id = ? AND kind = 'play'").get(entry.id).t;
      history(entry, delta, { ...it, lastPlayedAt: firstTracked ? Math.min(it.lastPlayedAt ?? firstTracked, firstTracked) : it.lastPlayedAt }, { tracking_start: firstTracked || now });
      continue;
    }

    stats.games_changed++;
    let [ws, we] = model.window(entry.last_synced_at || prevSync || entry.first_seen_at, now);
    // more time, but the platform says the game was last played well before this window (days,
    // not a platform's usual lag: an empty stat that came back, offline play uploaded late) and
    // presence saw none of it: not play today. It is kept undated, as any late upload
    if (lastPlayedAt && lastPlayedAt < ws - LATE_GAP && !account.state?.unmetered?.[extId]) {
      const seenBy = watched(entry, extId, ws, we);
      if (!seenBy.spans.length && !seenBy.pending.length) {
        insSession.run(entry.id, syncId, source, 'baseline', delta, null, now, null, null, null, null, 'Played earlier and uploaded late (last played before this sync window) - undated', now);
        stats.late_minutes += delta;
        continue;
      }
    }
    // a rolling recent counter narrows long (weekly/monthly) windows ...
    if (model.recent && recent != null && recent >= delta && we - ws > recentDays * DAY) ws = now - recentDays * DAY;
    // ... and bounds how much of the delta can be recent at all (the rest was uploaded late)
    // minutes of this title we already recorded entirely inside the counter's period
    const counted = model.recent?.strict && recent != null
      ? recentCounted.get(entry.id, now - recentDays * DAY + 2 * HOUR, ws + 2 * MIN).m
      : 0;
    const { inWindow, late } = model.recentBound(delta, ws, now, recent, counted);
    // ... but never less than what presence watched and the platform had not credited: a game
    // left running longer than any believable session, a sitting whose minutes arrive a day late
    const seenBy = watched(entry, extId, ws, we);
    const unpaid = [...seenBy.spans, ...seenBy.pending].reduce((a, sp) => a + Math.max(0, Math.floor(spanLen(sp) - spanUsed(sp))), 0);
    const capacity = Math.max(model.capacityMin(ws, we), unpaid);
    // within tolerance -> all of it; beyond -> only what fits in the window
    let p = inWindow <= capacity + overage ? inWindow : Math.max(0, Math.floor(capacity));
    let excess = late + (inWindow - p);
    // a minute or two over: the rounding of a sitting just recorded, not play from another time
    if (excess > 0 && excess <= CRUMB_MIN && p > 0) { p += excess; excess = 0; }
    if (p > 0) recordDelta(entry, it, p, ws, we, prevMeta);
    // a game first seen after tracking began has no time from before it: what does not fit this
    // window belongs to its sittings since (offline, or credited late), so the latest one takes it
    // instead of an undated lump (GTA VI, released after tracking began, had 1h 55m "undated")
    if (excess > 0 && trackedFromStart(entry)) {
      const last = lastPlay.get(entry.id);
      if (last && now - (last.ended_at ?? last.window_end ?? 0) <= 7 * DAY) {
        extendSession.run(Math.round(excess), last.ended_at ?? last.window_end, last.window_end ?? last.ended_at, last.id);
        fitStart(last.id);
        stats.minutes_added += Math.round(excess);
        excess = 0;
      }
    }
    if (excess > 0) {
      // more playtime than the window can hold: played earlier, reported late (offline play / back-fill)
      insSession.run(entry.id, syncId, source, 'baseline', excess, null, now, null, null, null, null, late ? 'Played earlier and uploaded late (outside the recent-play window) - undated' : 'Reported late by the platform (offline play / back-fill) - undated', now);
      stats.baseline_minutes += excess;
      stats.late_minutes += excess;
    }
  }

  for (const j of gapJobs.sort((x, y) => x.end - y.end)) j.run();

  // one game at a time per account: a later launch (of any game) caps the previous pinned
  // session; minutes that don't fit move to an earlier sitting of that game
  if (model.single_title && model.lastPlayed === 'start' && stats.new_sessions.length > 1) {
    const ids = stats.new_sessions.map((x) => x.id);
    const rows = db.prepare(`SELECT * FROM sessions WHERE id IN (SELECT value FROM json_each(?)) AND started_at IS NOT NULL AND confidence IN ('pinned', 'exact') ORDER BY started_at`).all(JSON.stringify(ids));
    for (let i = 0; i + 1 < rows.length; i++) {
      const cur = rows[i]; const nxt = rows[i + 1];
      if (cur.confidence !== 'pinned' || cur.ended_at <= nxt.started_at) continue;
      const fits = Math.max(0, Math.floor((nxt.started_at - cur.started_at) / MIN) - 1);
      const overflow = cur.minutes - fits;
      if (overflow <= 0) continue;
      const end = cur.started_at - 5 * MIN;
      if (fits > 0) db.prepare('UPDATE sessions SET minutes = ?, ended_at = ? WHERE id = ?').run(fits, cur.started_at + fits * MIN, cur.id);
      else db.prepare('DELETE FROM sessions WHERE id = ?').run(cur.id);
      insSession.run(cur.entry_id, syncId, source, 'play', overflow, Math.max(cur.window_start, end - (overflow + 120) * MIN), Math.max(cur.window_start + MIN, end), null, null, 'window', cur.device, 'Earlier sitting (another game was launched)', now);
      cur.ended_at = cur.started_at + fits * MIN;
    }
  }

  // titles that vanished from a complete library report (refunds, hidden titles)
  if (complete && model.complete_library && items.length && seen.length) {
    const r = db.prepare('UPDATE entries SET missing_since = ? WHERE account_id = ? AND missing_since IS NULL AND id NOT IN (SELECT value FROM json_each(?))')
      .run(now, account.id, JSON.stringify(seen));
    stats.removed = Number(r.changes);
  }

  if (toInfer.size) {
    flushRollups(db); // day-load accounting reads the rollups
    for (const r of reinferMany(db, toInfer, { account, settings })) {
      if (r) { stats.estimated_minutes += r.chunks.reduce((a, c) => a + c.minutes, 0); stats.baseline_minutes += r.undated; }
    }
  }
  if (gapSpans.length) {
    // play spread over a gap's days takes room an estimate of other history may have used: those
    // entries are dated again against it (as a later re-dating would), so the library stays one
    // consistent picture
    flushRollups(db);
    const keys = new Set();
    for (const [a, b] of gapSpans) for (let d = startOfDay(a); d <= b; d = addDays(d, 1)) { const x = new Date(d); keys.add(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`); }
    const others = db.prepare('SELECT DISTINCT entry_id id FROM play_days WHERE estimated = 1 AND day IN (SELECT value FROM json_each(?))').all(JSON.stringify([...keys]))
      .map((r) => r.id).filter((id) => !toInfer.has(id));
    if (others.length) reinferMany(db, others, { settings });
  }
  flushRollups(db);
  return stats;
}

export class SyncService {
  constructor({ db, settings, log }) {
    this.db = db;
    this.settings = settings;
    this.log = asLogger(log).scoped('sync');
    this.plog = asLogger(log).scoped('presence');
    this.running = new Map();
    this.enriching = new Map(); // accountId -> in-flight promise
    this.generation = new Map(); // accountId -> bumped when it is deleted (ids are reused): work begun before is stale
    this.enrichTries = new Map(); // entryId -> failed enrichment attempts
    this.achTries = new Map(); // entryId -> failed achievement reads
    this.achHour = new Map(); // accountId -> { hour, calls }: Xbox back-fill requests this clock hour
    this.platformCache = new TtlCache(1000); // platform data all accounts share (Steam schemas, rarity)
    this.soon = new Map();
    this.quota = new Map(); // accountId -> { limit, remaining, resetAt, blockedUntil } from API headers
    for (const a of db.prepare("SELECT id, json_extract(state, '$.rate_limited_until') u FROM accounts").all()) {
      if (a.u > Date.now()) this.quota.set(a.id, { remaining: 0, blockedUntil: a.u });
    }
    this.presenceState = new Map(); // accountId -> { lastPoll, failures, error }
    this.presencePaused = false; // the iOS app in the background: no live polls, scheduled syncs only
    this.timer = null;
    this.stopping = false;
  }

  account(id) {
    return parseAccount(this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
  }

  scheduleFor(account) {
    const s = this.settings.all();
    return account.schedule ? { ...s, ...account.schedule } : s;
  }

  computeNext(account) {
    if (!account.enabled || providers[account.platform]?.push) return null;
    let scheduled = nextRun(this.scheduleFor(account), account.last_sync_at, Date.now());
    // titles deferred by an hourly API budget (Xbox first import): keep going hour by hour
    if (account.state?.deferred_titles?.length && account.last_sync_at) {
      // (held back only because the iOS app was in the background, not by the hour's budget: soon)
      const backfill = account.last_sync_at + (account.state.deferred_by === 'background' ? 2 * MIN : HOUR + 2 * MIN);
      if (scheduled == null || backfill < scheduled) scheduled = backfill;
    }
    const soon = this.soonFor(account);
    const next = soon && (scheduled == null || soon < scheduled) ? soon : scheduled;
    // never before an exhausted API quota resets
    const blocked = this.blockedUntil(account.id);
    return next != null && blocked > next ? blocked : next;
  }

  /**
   * When the sync after a session is due, unless a game is being played on the account right now:
   * syncing mid-game reads a total that is still catching up and splits the session. It is armed
   * again when that game ends; a game no longer seen by presence never holds it back.
   */
  soonFor(account, now = Date.now()) {
    const soon = this.soon.get(account.id);
    if (soon == null) return null;
    const interval = (providers[account.platform]?.profile?.presence?.interval_sec || 120) * 1000;
    // (Steam's play echoed by Xbox is not a game played on this account)
    const playing = this.db.prepare('SELECT 1 FROM presence WHERE account_id = ? AND ended_at IS NULL AND last_seen_at > ? AND (session_id IS NULL OR session_id != 0) LIMIT 1').get(account.id, now - 3 * interval);
    return playing ? null : soon;
  }

  refreshNext(accountId) {
    const a = this.account(accountId);
    if (a) unmemoized(this.db, this.db.prepare('UPDATE accounts SET next_sync_at = ? WHERE id = ?').run(this.computeNext(a), a.id));
  }

  isRunning(id) {
    return this.running.has(id);
  }

  /** Drop what is kept in memory for a deleted account (its id may be reused by the next one). */
  forget(id) {
    this.quota.delete(id);
    this.presenceState.delete(id);
    this.soon.delete(id);
    this.achHour.delete(id);
    this.generation.set(id, (this.generation.get(id) || 0) + 1); // its work still in flight is stale
  }

  /** True until the account is deleted: a sync, enrichment or presence check still running then
   *  stops calling the API and writes nothing (not even API usage) under the id. */
  lease(id) {
    const gen = this.generation.get(id) || 0;
    return () => (this.generation.get(id) || 0) === gen;
  }

  // ---------- API usage accounting ----------
  usage(accountId) {
    const hour = Math.floor(Date.now() / HOUR);
    return this.db.prepare('SELECT calls, errors, rate_limited FROM api_usage WHERE account_id = ? AND hour = ?').get(accountId, hour) || { calls: 0, errors: 0, rate_limited: 0 };
  }

  /** Did the account's last finished sync fail because the platform refused its sign-in or key? */
  signInProblem(accountId) {
    const s = this.db.prepare("SELECT status, details FROM syncs WHERE account_id = ? AND finished_at IS NOT NULL AND COALESCE(error, '') != ? ORDER BY id DESC LIMIT 1").get(accountId, INTERRUPTED);
    if (s?.status !== 'error' || !s.details) return false;
    try { return !!JSON.parse(s.details).auth; } catch { return false; }
  }

  /** Until when an account's API quota is exhausted (0 when it isn't). */
  blockedUntil(accountId) {
    return this.quota.get(accountId)?.blockedUntil || 0;
  }

  recordCall(accountId, r, counters) {
    const hour = Math.floor(Date.now() / HOUR);
    if (r.rate && (r.rate.remaining != null || r.rate.resetAt)) {
      const q = this.quota.get(accountId) || {};
      this.quota.set(accountId, { ...q, limit: r.rate.limit ?? q.limit, remaining: r.rate.remaining, resetAt: r.rate.resetAt, at: Date.now() });
    }
    if (r.rateLimited) {
      // pause this account's calls (syncs, presence, enrichment) until the quota resets
      const q = this.quota.get(accountId) || {};
      const reset = r.rate?.resetAt || (q.resetAt && q.at > Date.now() - MIN ? q.resetAt : null);
      const until = Math.max(Date.now() + MIN, Math.min(Date.now() + HOUR + MIN, reset ? reset + 5000 : Date.now() + 15 * MIN));
      this.quota.set(accountId, { ...q, remaining: 0, blockedUntil: until });
      try { this.db.prepare("UPDATE accounts SET state = json_set(COALESCE(state, '{}'), '$.rate_limited_until', ?) WHERE id = ?").run(until, accountId); } catch { /* best effort */ }
    }
    try {
      unmemoized(this.db, this.db.prepare(`INSERT INTO api_usage(account_id, hour, calls, errors, rate_limited) VALUES (?, ?, 1, ?, ?)
        ON CONFLICT(account_id, hour) DO UPDATE SET calls = calls + 1, errors = errors + excluded.errors, rate_limited = rate_limited + excluded.rate_limited`)
        .run(accountId, hour, r.ok ? 0 : 1, r.rateLimited ? 1 : 0));
    } catch { /* never fail a request on accounting */ }
    if (counters) {
      counters.calls++;
      if (!r.ok) counters.errors++;
      if (r.rateLimited) counters.rate_limited++;
      counters.ms += r.ms;
      counters.hosts[r.host] = (counters.hosts[r.host] || 0) + 1;
    }
    if (r.rateLimited) this.log.warn(`Rate limited by ${r.host}`, { account_id: accountId, status: r.status });
  }

  ctxFor(account, { counters, warnings } = {}) {
    const getEntry = this.db.prepare('SELECT * FROM entries WHERE account_id = ? AND ext_id = ?');
    const live = this.lease(account.id);
    return {
      http: (url, opts, cfg = {}) => httpJson(url, opts, { ...cfg, onResult: (r) => { if (live()) this.recordCall(account.id, r, counters); } }),
      getEntry: (ext) => getEntry.get(account.id, String(ext)),
      // our own count for this hour, tightened by what the API itself reports (it also counts
      // calls made elsewhere with the same key)
      remainingBudget: (limit) => {
        if (this.blockedUntil(account.id) > Date.now()) return 0;
        const own = limit - this.usage(account.id).calls;
        const q = this.quota.get(account.id);
        // a reported count is trusted until its reset (or, when the API names none, for the clock
        // hour it was seen in - quotas are counted per clock hour, like our own count)
        const fresh = q && q.remaining != null && (q.resetAt ? q.resetAt > Date.now() : Math.floor(q.at / HOUR) === Math.floor(Date.now() / HOUR));
        return fresh ? Math.min(own, q.remaining) : own;
      },
      warn: (m) => { warnings?.push(m); this.log.warn(m, { account: `${account.platform}/${account.name}` }); },
      stopped: () => this.stopping || !live(),
      // the iOS app in the background: a refresh has seconds, so a sync reads only a little and saves it
      background: () => this.presencePaused,
      // fields stored right away, whatever happens to the rest of the run (renewed sign-in tokens)
      keepState: (fields) => {
        if (!live() || !fields || typeof fields !== 'object') return;
        try { this.db.prepare("UPDATE accounts SET state = json_patch(COALESCE(NULLIF(state, ''), '{}'), ?) WHERE id = ?").run(JSON.stringify(fields), account.id); } catch (e) { this.log.warn(`Could not store renewed sign-in for ${account.platform}/${account.name}: ${e.message}`); }
      },
      // achievements already stored for an entry (providers skip details they have)
      knownAchievements: (entryId) => knownAchievements(this.db, entryId),
      cache: this.platformCache,
      // sign-in links handed out (Nintendo's verifier), kept in private settings past a restart
      signIns: { get: () => this.settings.get('nintendo_sign_ins') || {}, set: (v) => this.settings.set({ nintendo_sign_ins: v }) },
    };
  }

  /** Fetch from the provider and apply. Concurrent calls for the same account share one run. */
  sync(accountId, trigger = 'manual') {
    if (this.running.has(accountId)) return this.running.get(accountId);
    const p = this._sync(accountId, trigger).finally(() => this.running.delete(accountId));
    this.running.set(accountId, p);
    return p;
  }

  async _sync(accountId, trigger, pushedItems = null) {
    const account = this.account(accountId);
    if (!account) throw Object.assign(new Error('Account not found'), { status: 404 });
    const provider = providers[account.platform];
    if (!provider) throw new Error(`Unknown platform ${account.platform}`);
    const db = this.db;
    const startedAt = Date.now();
    const initial = !account.last_sync_at;
    this.soon.delete(account.id);
    const counters = { calls: 0, errors: 0, rate_limited: 0, ms: 0, hosts: {} };
    const warnings = [];
    // the sync log and the account's last/next sync are bookkeeping no cached answer reads (unmemoized)
    const syncId = Number(unmemoized(db, db.prepare('INSERT INTO syncs(account_id, trigger, started_at, initial) VALUES (?, ?, ?, ?)').run(account.id, trigger, startedAt, initial ? 1 : 0)).lastInsertRowid);
    const label = `${account.platform}/${account.name}`;
    const live = this.lease(account.id);
    try {
      let items = pushedItems;
      let state = account.state;
      let info = null;
      let complete = !pushedItems;
      if (!items) {
        const res = await provider.fetchLibrary(account, this.ctxFor(account, { counters, warnings }));
        items = res.items;
        state = res.state ?? state;
        info = res.info || null;
        if (res.complete === false) complete = false;
        // a list cut off at the platform's cap: titles it no longer shows were not removed
        if (res.capped) db.prepare('UPDATE entries SET missing_since = NULL WHERE account_id = ? AND missing_since IS NOT NULL').run(account.id);
        if (res.warning) warnings.push(res.warning);
        if (!items) throw new Error('This account receives data through the API (POST /api/v1/accounts/:id/report)');
      }
      const now = Date.now();
      const warning = warnings.length ? warnings.join('; ').slice(0, 1000) : null;
      const stats = tx(db, () => {
        if (!live()) throw new Error('Account not found');
        // with the state fetched in this sync (e.g. the account creation date that bounds history)
        const s = applyItems(db, { ...account, state: { ...account.state, ...(state || {}) } }, items, { settings: this.settings.all(), now, syncId, initial, source: 'sync', complete });
        // learned last-played semantics (from presence) accumulate per account
        if (s.calibration.start || s.calibration.end) {
          const prevCal = state?.calibration?.last_played || account.state?.calibration?.last_played || { start: 0, end: 0 };
          state = { ...(state || {}), calibration: { ...(state?.calibration || {}), last_played: { start: prevCal.start + s.calibration.start, end: prevCal.end + s.calibration.end, updated_at: now } } };
        }
        const details = { api: counters, warnings, info, history_minutes: s.history_minutes, estimated_minutes: s.estimated_minutes, exact_sessions: s.exact_sessions, late_minutes: s.late_minutes, removed: s.removed, calibration: s.calibration };
        unmemoized(db, db.prepare(`UPDATE syncs SET finished_at = ?, status = ?, games_seen = ?, games_changed = ?, games_new = ?, sessions_created = ?, minutes_added = ?, baseline_minutes = ?, error = ?, duration_ms = ?, details = ? WHERE id = ?`)
          .run(now, warning ? 'warning' : 'ok', s.games_seen, s.games_changed, s.games_new, s.sessions_created, s.minutes_added, s.history_minutes + s.baseline_minutes, warning, Date.now() - startedAt, JSON.stringify(details), syncId));
        // only what this sync changed, onto the latest stored state (presence polls, quota pauses,
        // cover lookups may have written to it while the sync was running); the state counts as a
        // change only when it is one (history dating reads it)
        const merged = JSON.stringify(mergeState(this.account(account.id).state, account.state, state || {}));
        db.prepare('UPDATE accounts SET state = ?1 WHERE id = ?2 AND state IS NOT ?1').run(merged, account.id);
        unmemoized(db, db.prepare('UPDATE accounts SET last_sync_at = ?, last_status = ?, last_error = ? WHERE id = ?')
          .run(now, warning ? 'warning' : 'ok', warning, account.id));
        return s;
      });
      this.refreshNext(account.id);
      this.presenceSessions(account.id, { fallbacks: items.filter((i) => i.unmeteredPlayAt).map((i) => ({ extId: String(i.extId), at: i.unmeteredPlayAt, prev: i.prevPlayedAt })) });
      // once per account: sittings an earlier version recorded as two or three sessions (see joinSittings)
      if (!this.account(account.id)?.state?.sittings_joined) {
        const joined = joinSittings(db, account);
        db.prepare("UPDATE accounts SET state = json_set(COALESCE(NULLIF(state, ''), '{}'), '$.sittings_joined', 1) WHERE id = ?").run(account.id);
        if (joined) this.log.info(`${label}: ${joined} session${joined > 1 ? 's' : ''} joined to the sitting they were part of (a game out of sight for a moment used to end its session)`);
      }
      // a session this sync recorded may be the same play another account's presence already counted
      const doubled = dropDoubledPresence(db);
      if (doubled) this.log.info(`Removed ${doubled} presence session${doubled > 1 ? 's' : ''} another account already counts`);
      this.relearn();
      this.assume();
      const result = { sync_id: syncId, account_id: account.id, initial, ...stats, api_calls: counters.calls, duration_ms: Date.now() - startedAt };
      this.log.info(`${label}: ${stats.games_seen} games, ${stats.sessions_created} sessions (+${stats.minutes_added}m)${stats.history_minutes ? `, ${Math.round(stats.history_minutes / 60)}h history dated (${Math.round(stats.estimated_minutes / 60)}h charted)` : ''}${initial ? ' [initial import]' : ''} in ${result.duration_ms}ms, ${counters.calls} API calls`);
      this.notify(account, result, null);
      if (provider.enrich) this.enrich(account.id).catch((e) => this.log.error(`Enrichment failed for ${label}`, e));
      if (provider.resolveCovers) this.resolveCovers(account.id).catch((e) => this.log.warn(`Cover lookup failed for ${label}: ${e.message}`));
      return result;
    } catch (err) {
      // the account was deleted while this sync ran: nothing of it is recorded (its ids may be
      // in use again)
      if (!live()) throw Object.assign(new Error('Account not found'), { status: 404 });
      const msg = String(err?.message || err);
      if (err?.rateLimited) {
        // quota used up: not a failure of the account; it resumes when the quota resets
        const until = this.blockedUntil(account.id) || Date.now() + 15 * MIN;
        const note = `${msg} - paused until ${new Date(until).toLocaleTimeString()}, then continues automatically`;
        unmemoized(db, db.prepare("UPDATE syncs SET finished_at = ?, status = 'warning', error = ?, duration_ms = ?, details = ? WHERE id = ?")
          .run(Date.now(), note, Date.now() - startedAt, JSON.stringify({ api: counters, warnings, rate_limited_until: until }), syncId));
        unmemoized(db, db.prepare("UPDATE accounts SET last_status = 'warning', last_error = ? WHERE id = ?").run(note, account.id));
        this.refreshNext(account.id);
        this.log.warn(`${label}: ${note}`, { account_id: account.id, trigger });
        throw Object.assign(err, { syncId, status: 429, logged: true });
      }
      const status = err?.auth ? 'auth' : 'error';
      unmemoized(db, db.prepare("UPDATE syncs SET finished_at = ?, status = 'error', error = ?, duration_ms = ?, details = ? WHERE id = ?")
        .run(Date.now(), msg, Date.now() - startedAt, JSON.stringify({ api: counters, warnings, auth: !!err?.auth, stack: err?.stack?.split('\n').slice(0, 6).join('\n') }), syncId));
      unmemoized(db, db.prepare('UPDATE accounts SET last_status = ?, last_error = ? WHERE id = ?').run(status === 'auth' ? 'error' : 'error', err?.auth ? `${msg} - update the credentials for this account` : msg, account.id));
      this.log.error(`${label} failed: ${msg}`, { account_id: account.id, trigger, auth: !!err?.auth, api_calls: counters.calls, ...(err?.auth || err?.name === 'ProviderError' ? {} : { error: err }) });
      // the same failure as last time is no news: one message when it starts, not one per retry
      const prev = db.prepare("SELECT status, error FROM syncs WHERE account_id = ? AND id < ? AND finished_at IS NOT NULL AND COALESCE(error, '') != ? ORDER BY id DESC LIMIT 1").get(account.id, syncId, INTERRUPTED);
      if (!(prev?.status === 'error' && prev.error === msg)) this.notify(account, null, msg);
      throw Object.assign(err instanceof Error ? err : new Error(msg), { syncId, status: 502, logged: true });
    }
  }

  /** Data pushed by an external reporter (custom accounts or any account). */
  report(accountId, items) {
    if (this.running.has(accountId)) throw Object.assign(new Error('A sync is already running for this account'), { status: 409 });
    const p = this._sync(accountId, 'api', items).finally(() => this.running.delete(accountId));
    // note: API reports may cover only part of a library, so they never mark titles as removed
    this.running.set(accountId, p);
    return p;
  }

  // ---------- enrichment (background): date history with achievement times, release dates ----------
  enrich(accountId, opts) {
    if (this.enriching.has(accountId)) return this.enriching.get(accountId);
    const p = this._enrich(accountId, opts).finally(() => this.enriching.delete(accountId));
    this.enriching.set(accountId, p);
    return p;
  }

  async _enrich(accountId, { limit = 300 } = {}) {
    const account = this.account(accountId);
    const provider = providers[account?.platform];
    if (!account || !provider?.enrich) return null;
    const entries = this.db.prepare('SELECT * FROM entries WHERE account_id = ? AND baseline_min > 0 AND enriched_at IS NULL ORDER BY baseline_min DESC LIMIT ?').all(accountId, limit);
    const live = this.lease(accountId);
    let out = { updated: 0, anchored: 0, remaining: 0 };
    let progressed = 0;
    try {
      if (entries.length) {
        const counters = { calls: 0, errors: 0, rate_limited: 0, ms: 0, hosts: {} };
        const t0 = Date.now();
        const { updates: replies, state } = await provider.enrich(account, entries, this.ctxFor(account, { counters }));
        if (!live()) return null; // the account was deleted meanwhile
        const updates = this.stillThere(account.id, entries, replies);
        let anchored = 0;
        tx(this.db, () => {
          // refreshed tokens (PSN) are kept
          if (state) this.db.prepare('UPDATE accounts SET state = ? WHERE id = ?').run(JSON.stringify({ ...this.account(accountId).state, ...state }), accountId);
          for (const u of updates) {
            mergeEvidence(this.db, u.entryId, { anchors: u.anchors?.length ? u.anchors : undefined, release_at: u.release_at });
            if (u.anchors?.length) anchored++;
            // a title that keeps failing is given up after 3 attempts (no endless retry loop); one
            // the budget cut short (resume: read on from there) is no failed attempt
            const tries = u.done ? 0 : (this.enrichTries.get(u.entryId) || 0) + (u.resume ? 0 : 1);
            if (u.done || tries >= 3) { this.db.prepare('UPDATE entries SET enriched_at = ? WHERE id = ?').run(Date.now(), u.entryId); this.enrichTries.delete(u.entryId); } else this.enrichTries.set(u.entryId, tries);
            if (u.done || tries >= 3 || u.resume) progressed++;
            // the same replies carry the achievements themselves (given up along with the title)
            this.readAchievements(u, t0, { giveUp: !u.done && tries >= 3 });
          }
          flushRollups(this.db);
          reinferMany(this.db, updates.map((u) => u.entryId), { account, settings: this.settings.all() });
          flushRollups(this.db);
        });
        if (anchored) this.relearn({ force: true });
        this.log.info(`Enriched ${updates.length} ${account.platform} titles (${anchored} with activity timestamps) in ${Math.round((Date.now() - t0) / 1000)}s, ${counters.calls} API calls`);
        const left = this.db.prepare('SELECT COUNT(*) n FROM entries WHERE account_id = ? AND baseline_min > 0 AND enriched_at IS NULL').get(accountId).n;
        out = { updated: updates.length, anchored, remaining: left };
      }
      // achievements of titles played since they were read; the back-fill once no history is left
      if (provider.achievements && !this.stopping && live()) {
        try {
          out.achievements = await this.refreshAchievements(account, { backfill: !out.remaining });
        } catch (err) {
          this.log.warn(`Reading achievements of ${account.platform}/${account.name} failed: ${err.message}`, { account_id: accountId });
        }
        if (!live()) return null;
      }
      // more to do? continue later within rate limits
      let delay = out.remaining && progressed ? (account.platform === 'xbox' ? HOUR / 2 : account.platform === 'psn' ? 15 * MIN : 5000) : null;
      if (out.achievements?.retry_in != null) delay = Math.min(delay ?? Infinity, out.achievements.retry_in);
      if (delay != null && !this.stopping) setTimeout(() => this.enrich(accountId).catch((e) => this.log.error('Enrichment failed', e)), delay).unref?.();
      return out;
    } catch (err) {
      this.log.error(`Enrichment of ${account.platform}/${account.name} failed: ${err.message}`, err);
      throw err;
    }
  }

  /**
   * The replies of a provider's slow reads (enrichment, achievements: minutes of spaced requests)
   * whose entry is still the title they were read for. One deleted meanwhile may have had its id
   * taken by a new entry (ids are reused): what was read for it must not land on another game.
   */
  stillThere(accountId, asked, updates = []) {
    const ext = new Map(asked.map((e) => [e.id, String(e.ext_id)]));
    const row = this.db.prepare('SELECT ext_id FROM entries WHERE id = ? AND account_id = ?');
    return updates.filter((u) => ext.has(u.entryId) && row.get(u.entryId, accountId)?.ext_id === ext.get(u.entryId));
  }

  // ---------- achievements / trophies (background) ----------
  /**
   * Store the achievements a provider read for one title (an update { entryId, achievements, done,
   * partial, resume, whole, total }: achievements = a list, null = it has none, undefined = not
   * read). Once read for good the title is marked read (ach_v, ach_at); one that keeps failing
   * is given up after 3 attempts, until it is played again. A list the budget cut short (resume:
   * Xbox pages) keeps what was read and stays due as it was - read on from there next time, not
   * a failed attempt. total = how many the platform says the title has (undefined: not said).
   * Never touches sessions, totals or history.
   */
  readAchievements(u, at, { giveUp = false } = {}) {
    const db = this.db;
    const read = u.achievements !== undefined && u.done !== false && !u.partial;
    // a full list (not only its last pages) drops what an import listed that the platform does not
    if (Array.isArray(u.achievements)) storeAchievements(db, u.entryId, u.achievements, { complete: read && u.whole !== false });
    if (u.total !== undefined && (read || u.total != null)) db.prepare('UPDATE entries SET ach_total = ? WHERE id = ?').run(u.total ?? null, u.entryId);
    if (u.resume && !read) return false;
    const tries = read ? 0 : (this.achTries.get(u.entryId) || 0) + 1;
    if (read || giveUp || tries >= 3) {
      db.prepare('UPDATE entries SET ach_v = ?, ach_at = ? WHERE id = ?').run(ACH_VERSION, at, u.entryId);
      this.achTries.delete(u.entryId);
      return true;
    }
    this.achTries.set(u.entryId, tries);
    // read in part (names missing): not "played since" any more, but back-filled again
    if (u.achievements !== undefined) db.prepare('UPDATE entries SET ach_at = ? WHERE id = ?').run(at, u.entryId);
    return false;
  }

  /**
   * Read achievements again for titles played since they were last read (they change during
   * play), then - when `backfill` - titles never read with this version (libraries enriched before
   * achievements were stored, titles first played after tracking began), most recently played
   * first. Titles whose history is still to be enriched are left to enrichment (same requests).
   * Paced by ACH_PACE; returns progress and, when more is left, retry_in (ms).
   */
  async refreshAchievements(account, { backfill = true } = {}) {
    const provider = providers[account.platform];
    if (!provider?.achievements) return null;
    const db = this.db;
    const pace = ACH_PACE[account.platform] || ACH_PACE.steam;
    if (account.platform === 'xbox' && !(account.state?.ach_fix >= XBOX_ACH_FIX)) this.rereadShortXbox(account);
    const t0 = Date.now();
    const hour = Math.floor(t0 / HOUR);
    const todo = db.prepare(`SELECT COALESCE(SUM(ach_v < ?), 0) pending, COALESCE(SUM(${PLAYED_SINCE_SQL}), 0) due FROM entries
      WHERE account_id = ? AND ${PLAYED_SQL} AND NOT ${HISTORY_PENDING_SQL}`);
    const start = todo.get(ACH_VERSION, account.id);
    const played = db.prepare(`SELECT * FROM entries WHERE account_id = ? AND ${PLAYED_SINCE_SQL} AND NOT ${HISTORY_PENDING_SQL}
      ORDER BY last_session_at DESC, id LIMIT ?`).all(account.id, pace.played);
    // Xbox: titles whose stored unlocks fall short of what Xbox's own summary of them says - new
    // unlocks in a title with no playtime stat (no session marks it played), or a read that kept
    // failing - are read again, a few at a time, at most once a week each
    if (account.platform === 'xbox') {
      const ids = new Set(played.map((e) => e.id));
      for (const e of db.prepare(`SELECT * FROM entries WHERE account_id = ? AND ach_v >= ? AND COALESCE(ach_at, 0) < ? AND NOT ${HISTORY_PENDING_SQL}
          AND json_valid(meta) AND COALESCE(json_extract(meta, '$.achievement.currentAchievements'), 0) >
            (SELECT COUNT(*) FROM achievements a WHERE a.entry_id = entries.id AND a.unlocked = 1)
          ORDER BY COALESCE(last_played_at, 0) DESC, id LIMIT ?`).all(account.id, ACH_VERSION, t0 - XBOX_SHORT_EVERY, XBOX_SHORT_MAX)) if (!ids.has(e.id)) played.push(e);
    }
    // every platform: a title read long ago is read again now and then, oldest first - its list can
    // grow (DLC achievements added to a game you no longer play) and only play made it read again
    {
      const ids = new Set(played.map((e) => e.id));
      for (const e of db.prepare(`SELECT * FROM entries WHERE account_id = ? AND ach_v >= ? AND ach_at IS NOT NULL AND ach_at < ? AND ${PLAYED_SQL} AND NOT ${HISTORY_PENDING_SQL}
          ORDER BY ach_at, id LIMIT ?`).all(account.id, ACH_VERSION, t0 - ACH_STALE_AFTER, pace.stale ?? 0)) if (!ids.has(e.id)) played.push(e);
    }
    let share = pace.backfill;
    if (pace.hourlyShare) {
      const h = this.achHour.get(account.id);
      share = Math.min(share, Math.max(0, Math.ceil(provider.hourlyLimit(account) * pace.hourlyShare) - (h?.hour === hour ? h.calls : 0)));
    }
    const back = backfill && share > 0 ? db.prepare(`SELECT * FROM entries WHERE account_id = ? AND ach_v < ? AND ${PLAYED_SQL} AND NOT ${HISTORY_PENDING_SQL} AND NOT ${PLAYED_SINCE_SQL}
      ORDER BY COALESCE(last_session_at, last_played_at, 0) DESC, id LIMIT ?`).all(account.id, ACH_VERSION, share) : [];
    const counters = { calls: 0, errors: 0, rate_limited: 0, ms: 0, hosts: {} };
    const ctx = this.ctxFor(account, { counters });
    let read = 0; let backfilled = 0; let tried = 0; let resumed = 0;
    if (played.length || back.length) {
      const live = this.lease(account.id);
      const isBack = new Set(back.map((e) => e.id));
      const { updates: replies = [], state } = await provider.achievements(account, [...played, ...back], ctx, { maxCalls: pace.calls });
      if (!live()) return null; // the account was deleted meanwhile
      const updates = this.stillThere(account.id, [...played, ...back], replies);
      tx(db, () => {
        if (state) db.prepare('UPDATE accounts SET state = ? WHERE id = ?').run(JSON.stringify({ ...this.account(account.id).state, ...state }), account.id);
        for (const u of updates) {
          const ok = this.readAchievements(u, t0);
          if (u.resume && !ok) resumed++;
          if (ok) read++;
          // the hourly share counts requests (an Xbox title of several pages takes one per page)
          if (isBack.has(u.entryId)) { tried += u.calls ?? 1; if (ok) backfilled++; }
        }
      });
      if (pace.hourlyShare && tried) this.achHour.set(account.id, { hour, calls: (this.achHour.get(account.id)?.hour === hour ? this.achHour.get(account.id).calls : 0) + tried });
    }
    const left = todo.get(ACH_VERSION, account.id);
    if (read) this.assume();
    if (read) this.log.info(`Read achievements of ${read} ${account.platform} titles (${backfilled} back-filled, ${left.pending} to go) in ${Math.round((Date.now() - t0) / 1000)}s, ${counters.calls} API calls`);
    // more to do: Steam / PSN go on at enrichment's pace while what is left shrinks; Xbox goes on
    // in the next clock hour while it shrinks or its budget / hourly share is what held it back
    const progressed = left.pending + left.due < start.pending + start.due || resumed > 0;
    let retryIn = null;
    if ((backfill && left.pending) || left.due) {
      if (pace.hourlyShare) {
        const reserve = Math.ceil(provider.hourlyLimit(account) * 0.3);
        const held = share <= 0 || ctx.remainingBudget(provider.hourlyLimit(account)) <= reserve;
        if (progressed || held) retryIn = (hour + 1) * HOUR + 2 * MIN - Date.now();
      } else if (progressed) retryIn = pace.every;
    }
    return { read, backfilled, pending: left.pending, played_since: left.due, api_calls: counters.calls, retry_in: retryIn };
  }

  /**
   * Once per Xbox account (state.ach_fix): titles read before Xbox 360 lists were read from their
   * own endpoints stored none (0/0) though Xbox's summary of the title (titleHistory's
   * achievement) says achievements were unlocked. Those - every Xbox title with fewer unlocks
   * stored than Xbox reports - are marked unread, so the back-fill reads them again at its pace.
   */
  rereadShortXbox(account) {
    const db = this.db;
    tx(db, () => {
      const r = db.prepare(`UPDATE entries SET ach_v = 0 WHERE account_id = ? AND ach_v > 0
        AND json_valid(meta) AND COALESCE(json_extract(meta, '$.achievement.currentAchievements'), 0) >
          (SELECT COUNT(*) FROM achievements a WHERE a.entry_id = entries.id AND a.unlocked = 1)`).run(account.id);
      const state = { ...this.account(account.id).state, ach_fix: XBOX_ACH_FIX };
      db.prepare('UPDATE accounts SET state = ? WHERE id = ?').run(JSON.stringify(state), account.id);
      account.state = { ...(account.state || {}), ach_fix: XBOX_ACH_FIX };
      if (r.changes) this.log.info(`Reading achievements of ${r.changes} Xbox titles again (fewer unlocks stored than Xbox reports)`);
    });
  }

  /** Start reading achievements where some are due (after a restart: the back-fill of an upgrade). */
  kickAchievements() {
    for (const a of this.db.prepare('SELECT id, platform FROM accounts WHERE enabled = 1 AND last_sync_at IS NOT NULL').all()) {
      if (!providers[a.platform]?.achievements || this.blockedUntil(a.id) > Date.now()) continue;
      const due = this.db.prepare(`SELECT 1 FROM entries WHERE account_id = ? AND ${PLAYED_SQL} AND (ach_v < ? OR ${PLAYED_SINCE_SQL}) LIMIT 1`).get(a.id, ACH_VERSION);
      if (due) this.enrich(a.id).catch((e) => this.log.warn(`Reading achievements failed: ${e.message}`));
    }
  }

  /** Fix cover art for titles whose art isn't at the platform's classic path (Steam). */
  async resolveCovers(accountId) {
    const account = this.account(accountId);
    const provider = providers[account?.platform];
    if (!provider?.resolveCovers) return null;
    const done = new Set(account.state.cover_checked || []);
    const todo = this.db.prepare('SELECT ext_id FROM entries WHERE account_id = ?').all(accountId).map((r) => r.ext_id).filter((id) => !done.has(Number(id)));
    if (!todo.length) return { updated: 0 };
    const counters = { calls: 0, errors: 0, rate_limited: 0, ms: 0, hosts: {} };
    const live = this.lease(accountId);
    const { covers, checked } = await provider.resolveCovers(account, todo, this.ctxFor(account, { counters }));
    if (!live()) return null; // the account was deleted meanwhile
    let updated = 0;
    tx(this.db, () => {
      const fresh = this.account(accountId).state;
      const state = { ...fresh, covers: { ...(fresh.covers || {}), ...covers }, cover_checked: [...done, ...checked.map(Number)] };
      this.db.prepare('UPDATE accounts SET state = ? WHERE id = ?').run(JSON.stringify(state), accountId);
      const upd = this.db.prepare(`UPDATE games SET cover_url = ? WHERE id = (SELECT game_id FROM entries WHERE account_id = ? AND ext_id = ?)
        AND (cover_url IS NULL OR cover_url LIKE '%/steam/apps/%/library_600x900.jpg')`);
      const updEntry = this.db.prepare('UPDATE entries SET cover_url = ? WHERE account_id = ? AND ext_id = ?');
      for (const [appid, url] of Object.entries(covers)) {
        updated += upd.run(url, accountId, String(appid)).changes;
        updEntry.run(url, accountId, String(appid));
      }
    });
    if (updated) this.log.info(`Found cover art for ${updated} ${account.platform} titles`);
    if (todo.length > checked.length && checked.length && !this.stopping) setTimeout(() => background(this.resolveCovers(accountId), this.log, 'Cover lookup'), 60_000).unref?.();
    return { updated, remaining: todo.length - checked.length };
  }

  // ---------- presence ("currently playing") ----------
  presenceEnabled(account) {
    const p = providers[account.platform];
    return account.enabled && (p?.presence || p?.push) && account.config.presence !== 'off';
  }

  /** Update presence spans from a list of currently-playing titles. Closing a span schedules a sync. */
  applyPresence(account, playing, { intervalSec = 120, now = Date.now() } = {}) {
    const db = this.db;
    const prev = this.presenceState.get(account.id) || {};
    const open = db.prepare('SELECT * FROM presence WHERE account_id = ? AND ended_at IS NULL').all(account.id);
    const ids = new Set(playing.map((p) => String(p.extId)));
    const half = (intervalSec * 1000) / 2;
    let closed = 0;
    // a span not seen for hours (a restart, an outage, polls paused for the API budget) ends where
    // it was last seen: what happened in the gap is unknown, so it is not claimed
    const gap = lapseAfter(intervalSec);
    const lapsed = new Set(open.filter((s) => now - s.last_seen_at > gap).map((s) => s.id));
    // how soon after leaving a title can be rejoined (0: never - the platform writes its total when
    // the game closes, so leaving and coming back are two plays there)
    const rejoin = modelFor(providers[account.platform], account).countsInProgress() ? Math.max(REJOIN_MIN, 3 * intervalSec * 1000) : 0;
    tx(db, () => {
      for (const s of open) {
        if (ids.has(s.ext_id) && !lapsed.has(s.id)) unmemoized(db, db.prepare('UPDATE presence SET last_seen_at = ? WHERE id = ?').run(Math.max(now, s.started_at), s.id));
        else {
          // (never before it began: a clock set back - a server finding the right time after it started - would end it earlier)
          db.prepare('UPDATE presence SET ended_at = ? WHERE id = ?').run(Math.max(s.started_at, Math.min(now, s.last_seen_at + half)), s.id);
          if (s.session_id !== 0) closed++; // (an echo ending is not play ending)
        }
      }
      for (const p of playing) {
        if (open.some((s) => s.ext_id === String(p.extId) && !lapsed.has(s.id))) continue;
        // Back within a few polls of leaving (the console's Home screen, a poll that missed it): on a
        // platform whose counter runs while the game does, it was never put down. The span goes on
        // as one sitting instead of a second session beside a hole of five minutes - unless another
        // game was played in between, or the title has no counter (its span is its session already).
        const back = rejoin ? db.prepare('SELECT * FROM presence WHERE account_id = ? AND ext_id = ? AND ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1').get(account.id, String(p.extId)) : null;
        if (back && back.session_id !== 0 && !lapsed.has(back.id) && now - back.ended_at <= rejoin && !account.state?.unmetered?.[back.ext_id]
          && !db.prepare('SELECT 1 FROM presence WHERE account_id = ? AND ext_id != ? AND COALESCE(ended_at, last_seen_at) > ? LIMIT 1').get(account.id, back.ext_id, back.ended_at)) {
          db.prepare('UPDATE presence SET ended_at = NULL, last_seen_at = ? WHERE id = ?').run(now, back.id);
          this.plog.info(`${account.platform}/${account.name} is back in ${p.title || p.extId}: the same session goes on`);
          continue;
        }
        const start = prev.lastPoll && now - prev.lastPoll < intervalSec * 3000 ? Math.round((prev.lastPoll + now) / 2) : now;
        db.prepare('INSERT INTO presence(account_id, ext_id, title, started_at, last_seen_at, device) VALUES (?, ?, ?, ?, ?, ?)').run(account.id, String(p.extId), p.title || null, start, now, p.device || null);
        this.plog.info(`${account.platform}/${account.name} started playing ${p.title || p.extId}`);
      }
      // (also one a sync credited before Steam's presence saw the game: the session keeps its minutes)
      for (const s of db.prepare('SELECT * FROM presence WHERE account_id = ? AND ended_at IS NULL AND (session_id IS NULL OR session_id > 0) AND device IS NOT NULL').all(account.id)) {
        if (!this.steamEcho(account, s)) continue;
        db.prepare('UPDATE presence SET session_id = 0 WHERE id = ?').run(s.id);
        this.plog.info(`${account.platform}/${account.name}: ${s.title || s.ext_id} on a PC is Steam's play, reported by Xbox too - not counted`);
      }
      // keep presence history bounded
      db.prepare('DELETE FROM presence WHERE account_id = ? AND ended_at IS NOT NULL AND ended_at < ?').run(account.id, now - 90 * DAY);
    });
    if (closed) this.presenceSessions(account.id, { now });
    if (closed && !providers[account.platform]?.push) {
      const delay = (providers[account.platform]?.profile?.presence?.sync_after_sec || 300) * 1000;
      this.soon.set(account.id, now + delay);
      this.refreshNext(account.id);
      this.plog.info(`${account.platform}/${account.name}: session ended, syncing in ${Math.round(delay / 60000)} min`);
    }
    return { open: ids.size, closed };
  }

  /**
   * Titles whose platform reports no playtime at all (Xbox PC / Game Pass titles without a
   * MinutesPlayed stat) can only be tracked by presence: each finished presence span becomes an
   * exact session and is added to the title's total (the platform never reports one to compare).
   */
  presenceSessions(accountId, { now = Date.now(), fallbacks = [] } = {}) {
    const account = this.account(accountId);
    const unmetered = account?.state?.unmetered;
    if (!unmetered || !Object.keys(unmetered).length) return 0;
    const db = this.db;
    const minMin = Math.max(1, Number(this.settings.get('min_session_minutes')) || 2);
    const spans = db.prepare(`SELECT * FROM presence WHERE account_id = ? AND ended_at IS NOT NULL AND session_id IS NULL AND ended_at > ?
      ORDER BY started_at`).all(accountId, now - 3 * DAY).filter((sp) => unmetered[sp.ext_id]);
    const missed = fallbacks.filter((f) => unmetered[f.extId] && f.at && f.at <= now + 5 * MIN);
    if (!spans.length && !missed.length) return 0;
    let made = 0;
    let estimated = 0;
    tx(db, () => {
      for (const sp of spans) {
        const entry = db.prepare('SELECT * FROM entries WHERE account_id = ? AND ext_id = ?').get(accountId, sp.ext_id);
        if (!entry) continue; // not in the library yet: the sync after this span adds it
        const minutes = Math.round((sp.ended_at - sp.started_at) / MIN);
        // too short, or the same game played then on another account that counts its playtime
        // (a Steam game signing in to Xbox services shows up in Xbox presence too)
        // (or Steam's play echoed by Xbox on a PC - see ECHO_GAP)
        if (minutes < minMin || this.steamEcho(account, sp) || playedElsewhere(db, entry, sp.started_at, sp.ended_at)) { db.prepare('UPDATE presence SET session_id = 0 WHERE id = ?').run(sp.id); continue; }
        const r = db.prepare(`INSERT INTO sessions(entry_id, sync_id, source, kind, minutes, window_start, window_end, started_at, ended_at, confidence, device, note, created_at)
          VALUES (?, NULL, 'presence', 'play', ?, ?, ?, ?, ?, 'exact', ?, ?, ?)`)
          .run(entry.id, minutes, sp.started_at, sp.ended_at, sp.started_at, sp.ended_at, sp.device || null, 'From live presence (platform reports no playtime for this title)', now);
        db.prepare('UPDATE presence SET session_id = ? WHERE id = ?').run(r.lastInsertRowid, sp.id);
        db.prepare('UPDATE entries SET playtime_min = playtime_min + ?, last_played_at = MAX(COALESCE(last_played_at, 0), ?) WHERE id = ?').run(minutes, sp.ended_at, entry.id);
        made++;
      }
      // fallback: the platform says the title was played (new last-played time) but presence saw
      // nothing (quota pause, container down, presence off). Record one session ending then, as
      // long as this player's typical session (capped by the time since the previous play),
      // clearly marked as an estimated length.
      if (missed.length) {
        const lens = db.prepare(`SELECT s.minutes FROM sessions s JOIN entries e ON e.id = s.entry_id
          WHERE e.account_id = ? AND s.kind = 'play' AND s.confidence = 'exact' ORDER BY s.id DESC LIMIT 200`).all(accountId).map((r) => r.minutes).sort((a, b) => a - b);
        const typical = lens.length >= 5 ? lens[lens.length >> 1] : TYPICAL_SESSION.median;
        for (const f of missed) {
          const entry = db.prepare('SELECT * FROM entries WHERE account_id = ? AND ext_id = ?').get(accountId, f.extId);
          if (!entry) continue;
          // presence running then or ending near it (Xbox last-played marks the end), or an
          // existing session ending near it, already explains this play
          const seen = db.prepare(`SELECT 1 FROM presence WHERE account_id = ? AND ext_id = ? AND started_at <= ? AND COALESCE(ended_at, ?) >= ? LIMIT 1`)
            .get(accountId, f.extId, f.at + 30 * MIN, now, f.at - 30 * MIN);
          // (one that ended by the previous last-played time belongs to that earlier play)
          const covered = db.prepare(`SELECT 1 FROM sessions WHERE entry_id = ? AND kind = 'play' AND COALESCE(ended_at, window_end) BETWEEN ? AND ? LIMIT 1`)
            .get(entry.id, Math.max(f.at - 30 * MIN, (f.prev ?? -Infinity) + 1), f.at + 30 * MIN);
          if (seen || covered || playedElsewhere(db, entry, f.at - 30 * MIN, f.at + 5 * MIN)) continue;
          const gap = f.prev ? Math.floor((f.at - f.prev) / MIN) : Infinity;
          const minutes = Math.max(minMin, Math.min(typical, gap, 360));
          const start = f.at - minutes * MIN;
          // a last-played time Steam's play echoed by Xbox moved after presence lapsed (the echo's
          // span was closed by then, so `seen` misses it): judged as part of the title's run
          const device = db.prepare('SELECT device FROM presence WHERE account_id = ? AND ext_id = ? AND started_at < ? ORDER BY started_at DESC LIMIT 1').get(accountId, f.extId, f.at)?.device;
          if (this.steamEcho(account, { ext_id: f.extId, title: entry.title, device, started_at: start, ended_at: f.at })) continue;
          const r = db.prepare(`INSERT INTO sessions(entry_id, sync_id, source, kind, minutes, window_start, window_end, started_at, ended_at, confidence, device, note, created_at)
            VALUES (?, NULL, 'sync', 'play', ?, ?, ?, ?, ?, 'pinned', NULL, ?, ?)`)
            .run(entry.id, minutes, start, f.at, start, f.at, 'Length estimated: the platform reports no playtime for this title and live presence missed this session', now);
          db.prepare('UPDATE entries SET playtime_min = playtime_min + ?, last_played_at = MAX(COALESCE(last_played_at, 0), ?) WHERE id = ?').run(minutes, f.at, entry.id);
          if (r.lastInsertRowid) estimated++;
        }
      }
      flushRollups(db);
    });
    if (made) this.plog.info(`${account.platform}/${account.name}: ${made} session${made > 1 ? 's' : ''} recorded from presence (title reports no playtime)`);
    if (estimated) this.plog.info(`${account.platform}/${account.name}: ${estimated} session${estimated > 1 ? 's' : ''} with estimated length (no playtime reported and presence missed ${estimated > 1 ? 'them' : 'it'})`);
    return made + estimated;
  }

  /**
   * Is this span (open or finished) of a title on a PC Steam's play echoed by Xbox (see ECHO_GAP)?
   * The run it belongs to: the earlier PC spans of the title, each ending within ECHO_GAP of the
   * next one's start (Xbox reported the game again, polls paused). Steam's live presence must have
   * seen the same game - by grouping, or by title - while the run went on.
   */
  steamEcho(account, span) {
    if (account.platform === 'steam' || !PC_DEVICE.test(span.device || '')) return false;
    const db = this.db;
    const earlier = db.prepare(`SELECT started_at, ended_at, device FROM presence WHERE account_id = ? AND ext_id = ? AND id != ?
      AND started_at < ? AND ended_at IS NOT NULL ORDER BY started_at DESC`).all(account.id, span.ext_id, span.id ?? -1, span.started_at);
    let from = span.started_at;
    for (const p of earlier) {
      if (!PC_DEVICE.test(p.device || '')) continue;
      if (p.ended_at < from - ECHO_GAP) break;
      from = Math.min(from, p.started_at);
    }
    const entry = db.prepare('SELECT game_id, title FROM entries WHERE account_id = ? AND ext_id = ?').get(account.id, span.ext_id);
    const norm = normalizeTitle(entry?.title || span.title || '') || null;
    // (a Steam span still open runs on past its last poll)
    // The same game, or one whose title is the other's and more: the Xbox app on a PC reported
    // "Tetris Effect" while Steam ran "Tetris Effect: Connected" - one sitting, counted twice.
    const steam = db.prepare(`SELECT e.game_id, g.norm_title FROM presence p JOIN accounts a ON a.id = p.account_id AND a.platform = 'steam'
      JOIN entries e ON e.account_id = p.account_id AND e.ext_id = p.ext_id JOIN games g ON g.id = e.game_id
      WHERE p.started_at < ? AND COALESCE(p.ended_at, p.last_seen_at + ?) > ?`)
      .all(span.ended_at ?? span.last_seen_at, 10 * MIN, from);
    return steam.some((x) => x.game_id === entry?.game_id || (norm && x.norm_title && sameTitleFamily(norm, x.norm_title)));
  }

  /**
   * Steam echoes an earlier version took for play: open spans of one are marked (no longer
   * "playing now"), and the presence-only sessions made from them are removed with the minutes
   * they added - for titles still without a playtime stat (once one is read, the title's total is
   * reconciled with it, and taking minutes out would count them again as new play). Only as far
   * back as presence is kept (90 days): older sessions have no Steam presence to compare. Returns
   * the sessions removed.
   */
  dropSteamEchoes() {
    const db = this.db;
    const accounts = new Map();
    const acc = (id) => { if (!accounts.has(id)) accounts.set(id, this.account(id)); return accounts.get(id); };
    let n = 0;
    tx(db, () => {
      for (const sp of db.prepare('SELECT * FROM presence WHERE ended_at IS NULL AND (session_id IS NULL OR session_id > 0) AND device IS NOT NULL').all()) {
        const a = acc(sp.account_id);
        if (a && this.steamEcho(a, sp)) db.prepare('UPDATE presence SET session_id = 0 WHERE id = ?').run(sp.id);
      }
      const spanOf = new Map(db.prepare('SELECT id, session_id FROM presence WHERE session_id > 0').all().map((r) => [r.session_id, r.id]));
      const rows = db.prepare(`SELECT s.id, s.minutes, s.entry_id, s.started_at, s.ended_at, s.device, e.account_id, e.ext_id, e.title
        FROM sessions s JOIN entries e ON e.id = s.entry_id
        WHERE s.source = 'presence' AND s.kind = 'play' AND e.account_id IS NOT NULL AND s.device IS NOT NULL AND s.started_at > ?`).all(Date.now() - 91 * DAY);
      for (const r of rows) {
        const a = acc(r.account_id);
        if (!a?.state?.unmetered?.[r.ext_id]) continue;
        if (!this.steamEcho(a, { id: spanOf.get(r.id), ext_id: r.ext_id, title: r.title, device: r.device, started_at: r.started_at, ended_at: r.ended_at })) continue;
        db.prepare('DELETE FROM sessions WHERE id = ?').run(r.id);
        db.prepare('UPDATE presence SET session_id = 0 WHERE session_id = ?').run(r.id);
        db.prepare('UPDATE entries SET playtime_min = MAX(0, playtime_min - ?) WHERE id = ?').run(r.minutes, r.entry_id);
        n++;
      }
      if (n) flushRollups(db);
    });
    return n;
  }

  async pollPresence(account) {
    const provider = providers[account.platform];
    const st = this.presenceState.get(account.id) || { failures: 0 };
    const now = Date.now();
    const ctx = this.ctxFor(account);
    const live = this.lease(account.id);
    try {
      const res = await provider.presence(account, ctx);
      if (res === null) return; // provider declined (no budget / not configured yet)
      if (!live()) return; // the account was deleted meanwhile
      if (res.state) this.db.prepare('UPDATE accounts SET state = ? WHERE id = ?').run(JSON.stringify({ ...this.account(account.id).state, ...res.state }), account.id);
      st.error = res.unavailable || null;
      // the last non-empty raw report, for diagnostics
      if (res.seen?.length) st.seen = { at: now, online: res.online || null, titles: res.seen.slice(0, 10) };
      if (res.shape) st.shape = { at: now, ...res.shape };
      else if (res.online) st.online = res.online;
      this.applyPresence(account, res.playing || [], { intervalSec: provider.profile.presence.interval_sec, now });
      if (res.seen?.length) {
        const echoes = new Set(this.db.prepare('SELECT ext_id FROM presence WHERE account_id = ? AND ended_at IS NULL AND session_id = 0').all(account.id).map((r) => r.ext_id));
        for (const r of st.seen.titles) if (echoes.has(r.id) && PC_DEVICE.test(r.device || '')) r.skipped = 'steam echo';
      }
      if (st.failures >= 3) this.plog.info(`${account.platform}/${account.name}: presence recovered`);
      st.failures = 0;
    } catch (err) {
      st.failures++;
      st.error = err.message;
      // log the first failure and then only every 10th to avoid flooding
      if (st.failures === 1 || st.failures % 10 === 0) this.plog.warn(`${account.platform}/${account.name}: presence check failed (${st.failures}x): ${err.message}`, { account_id: account.id });
    } finally {
      st.lastPoll = now;
      if (live()) this.presenceState.set(account.id, st);
    }
  }

  nowPlaying() {
    const rows = this.db.prepare(`SELECT p.account_id, p.ext_id, p.title presence_title, p.started_at, p.last_seen_at, p.device, a.platform, a.name account_name,
        e.game_id, g.title, g.cover_url
      FROM presence p JOIN accounts a ON a.id = p.account_id
      LEFT JOIN entries e ON e.account_id = p.account_id AND e.ext_id = p.ext_id LEFT JOIN games g ON g.id = e.game_id
      WHERE p.ended_at IS NULL AND p.last_seen_at > ? AND (p.session_id IS NULL OR p.session_id != 0)`).all(Date.now() - 20 * MIN)
      .map((r) => ({ ...r, title: r.title || r.presence_title || r.ext_id, minutes: Math.round((r.last_seen_at - r.started_at) / MIN) }));
    // Steam's play Xbox reported from the PC before its next poll marks it an echo
    const steam = rows.filter((r) => r.platform === 'steam');
    const onSteam = (r) => steam.some((x) => (x.game_id != null && x.game_id === r.game_id) || normalizeTitle(x.title) === normalizeTitle(r.title));
    return rows.filter((r) => r.platform === 'steam' || !PC_DEVICE.test(r.device || '') || !onSteam(r));
  }

  presenceInfo(accountId) {
    const st = this.presenceState.get(accountId);
    return st ? { last_poll: st.lastPoll || null, failures: st.failures, error: st.error || null, online: st.online || st.seen?.online || null, last_seen: st.seen || null, reply_shape: st.shape || undefined } : null;
  }

  notify(account, result, error) {
    // the Yamtrack send (services/yamtrack.js) follows syncs that changed something
    if (!error && this.onSynced && (result?.sessions_created > 0 || result?.games_changed > 0 || result?.games_new > 0)) {
      try { this.onSynced(result, account); } catch (e) { this.log.warn(`After-sync hook failed: ${e.message}`); }
    }
    const s = this.settings.all();
    if (!s.webhook_url) return;
    if (s.webhook_on === 'errors' && !error) return;
    if (s.webhook_on === 'sessions' && !error && !(result?.sessions_created > 0)) return;
    sendWebhook(s.webhook_url, { account, result, error }).catch((e) => this.log.warn(`Webhook delivery failed: ${e.message}`));
  }

  /** Newly finished tracked games teach the player's style; re-date history if it moved. */
  relearn({ force = false } = {}) {
    // cheap, but no need to redo it for every account of a burst of syncs
    if (!force && this.learnedAt && Date.now() - this.learnedAt < 10 * MIN) return;
    this.learnedAt = Date.now();
    try { relearnStyle(this.db, { settings: this.settings.all(), log: this.log }); } catch (e) { this.log.error('Learning play style failed', e); }
  }

  /** Hours assumed for games a platform reports no time for, kept in step with the library (services/assumed.js). */
  assume() {
    try { return reconcileAssumed(this.db, this.settings, { log: this.log }); } catch (e) { this.log.error('Assuming hours failed', e); return null; }
  }

  start() {
    // syncs cut off by a restart (a container update mid-sync) would otherwise show as running forever
    try {
      const n = this.db.prepare("UPDATE syncs SET status = 'error', error = ?, finished_at = COALESCE(finished_at, started_at) WHERE status = 'running'").run(INTERRUPTED).changes;
      if (n) this.log.info(`Marked ${n} sync${n > 1 ? 's' : ''} interrupted by the restart`);
    } catch (e) { this.log.warn(`Could not tidy interrupted syncs: ${e.message}`); }
    // History inferred by an older algorithm version (or migrated installs) is redone once.
    try {
      flushRollups(this.db);
      const doubled = dropDoubledPresence(this.db);
      if (doubled) this.log.info(`Removed ${doubled} presence session${doubled > 1 ? 's' : ''} another account already counts`);
      const echoes = this.dropSteamEchoes();
      if (echoes) this.log.info(`Removed ${echoes} presence session${echoes > 1 ? 's' : ''} of Steam play that Xbox reported from the PC too`);
      if (!relearnStyle(this.db, { settings: this.settings.all(), log: this.log })) reinferPending(this.db, { log: this.log, settings: this.settings.all() });
      flushRollups(this.db);
    } catch (e) { this.log.error('History inference failed', e); }
    this.assume();
    // returning: the iPhone app came back to the foreground or background refresh ran (syncDue).
    // Failures that never reached the network then don't hold the sync back: the device is very
    // likely online again, and a trip's worth of offline opens otherwise delayed it by up to 6 hours
    const tick = async ({ returning = false } = {}) => {
      const rows = this.db.prepare('SELECT * FROM accounts WHERE enabled = 1').all().map(parseAccount);
      const now = Date.now();
      for (const a of rows) {
        const provider = providers[a.platform];
        const next = this.computeNext(a);
        if (a.next_sync_at !== next) unmemoized(this.db, this.db.prepare('UPDATE accounts SET next_sync_at = ? WHERE id = ?').run(next, a.id));
        if (next != null && next <= now && !this.running.has(a.id)) {
          // back off after failed attempts: longer with each one in a row (see retryDelay)
          const streak = failureStreak(this.db, a.id);
          if (!(streak.failures && now - streak.last < retryDelay(streak.failures)) || (returning && streak.network)) {
            const soon = this.soonFor(a, now);
            const trigger = soon != null && soon <= now ? 'session-end' : a.state?.deferred_titles?.length ? 'backfill' : 'schedule';
            background(this.sync(a.id, trigger), this.log, `Sync of ${a.platform}/${a.name}`);
          }
        }
        if (!this.presencePaused && provider?.presence && this.presenceEnabled(a) && a.last_sync_at && this.blockedUntil(a.id) <= now) {
          const st = this.presenceState.get(a.id) || {};
          const backoff = Math.min(10, 2 ** Math.max(0, (st.failures || 0) - 1));
          if (!st.lastPoll || now - st.lastPoll >= provider.profile.presence.interval_sec * 1000 * backoff) await this.pollPresence(a);
        }
      }
    };
    // cover art for titles imported before cover lookup existed (or added since), and achievements
    // of titles read before they were stored (the one-time back-fill after an upgrade)
    this.coverTimer = setTimeout(() => {
      for (const a of this.db.prepare('SELECT id, platform FROM accounts WHERE enabled = 1 AND last_sync_at IS NOT NULL').all()) {
        if (providers[a.platform]?.resolveCovers) this.resolveCovers(a.id).catch((e) => this.log.warn(`Cover lookup failed: ${e.message}`));
      }
      try { this.kickAchievements(); } catch (e) { this.log.warn(`Reading achievements failed: ${e.message}`); }
    }, 20_000);
    this.coverTimer.unref?.();
    // one tick at a time: a platform hanging on a presence poll must not start another poll of
    // the same account every 30 seconds (requests are bounded by their timeouts)
    this.tickOnce = tick;
    const run = () => {
      if (this.ticking) return;
      this.ticking = true;
      tick().catch((e) => this.log.error('Scheduler tick failed', e)).finally(() => { this.ticking = false; });
    };
    this.timer = setInterval(run, 30_000);
    this.timer.unref?.();
    this.firstTick = setTimeout(run, 5_000);
    this.firstTick.unref?.();
  }

  /**
   * Run every sync that is due now and wait for them (and any already running) to finish. For a
   * host that is not always on (the iOS app's background refresh, a return to the foreground):
   * the 30-second scheduler only runs while the process does. Presence is polled too unless paused.
   */
  async syncDue() {
    if (!this.tickOnce || this.stopping) return { ran: 0 };
    while (this.ticking) await new Promise((r) => setTimeout(r, 100));
    this.ticking = true;
    try { await this.tickOnce({ returning: true }); } finally { this.ticking = false; }
    const pending = [...this.running.values()];
    await Promise.allSettled(pending);
    return { ran: pending.length };
  }

  /** Live presence polls off (the app went to the background) or back on. */
  setPresencePaused(paused) {
    this.presencePaused = !!paused;
  }

  stop() {
    this.stopping = true;
    clearInterval(this.timer);
    clearTimeout(this.firstTick);
    clearTimeout(this.coverTimer);
  }
}

/**
 * Is the game of `entry` known to have been played between `from` and `to` on another account
 * (a session there, or that account's live presence)? Then a presence-only session for `entry`
 * would count the same play twice.
 */
/**
 * Two normalised titles of one game on two stores: the same, or one is the other and more words
 * ("tetris effect" / "tetris effect connected"). Only asked of play seen at the same time on one PC,
 * so a sequel or spin-off sharing the first words is not at stake; a one-word title ("halo") is
 * too short to say.
 */
export function sameTitleFamily(a, b) {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.includes(' ') && short.length >= 6 && long.startsWith(`${short} `);
}

function playedElsewhere(db, entry, from, to) {
  return !!db.prepare(`SELECT 1 FROM sessions s JOIN entries e ON e.id = s.entry_id
      WHERE e.game_id = ? AND e.id != ? AND e.excluded = 0 AND s.kind = 'play'
        AND COALESCE(s.started_at, s.window_start) < ? AND COALESCE(s.ended_at, s.window_end) > ?
    UNION ALL
    SELECT 1 FROM presence p JOIN entries e ON e.account_id = p.account_id AND e.ext_id = p.ext_id
      WHERE e.game_id = ? AND e.id != ? AND e.excluded = 0 AND e.account_id != ?
        AND p.started_at < ? AND COALESCE(p.ended_at, p.last_seen_at) > ?
    LIMIT 1`).get(entry.game_id, entry.id, to, from, entry.game_id, entry.id, entry.account_id ?? -1, to, from);
}

/**
 * A one-time repair of sessions recorded before a game back within a few polls went on as the
 * same session (see applyPresence): on a platform whose counter runs while the game does, exact
 * sessions of one title that follow each other within the rejoin gap, with no other play of the
 * account between them, were one sitting. The later one is folded into the earlier (its minutes
 * added, its end taken), so nothing is lost and every total stays what it was. Returns how many
 * sessions were folded away.
 */
export function joinSittings(db, account) {
  const provider = providers[account.platform];
  if (!modelFor(provider, account).countsInProgress()) return 0;
  const gap = Math.max(REJOIN_MIN, 3 * (provider?.profile?.presence?.interval_sec || 120) * 1000);
  const rows = db.prepare(`SELECT s.id, s.entry_id, s.minutes, s.started_at, s.ended_at, s.window_end, s.source, s.confidence FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE e.account_id = ? AND s.kind = 'play' AND s.started_at IS NOT NULL AND s.ended_at IS NOT NULL ORDER BY s.started_at, s.id`).all(account.id);
  let n = 0;
  tx(db, () => {
    let prev = null;
    for (const r of rows) {
      const whole = (x) => x.source === 'sync' && x.confidence === 'exact';
      if (prev && whole(prev) && whole(r) && r.entry_id === prev.entry_id && r.started_at >= prev.ended_at && r.started_at - prev.ended_at <= gap) {
        prev.minutes += r.minutes; prev.ended_at = r.ended_at; prev.window_end = Math.max(prev.window_end || 0, r.window_end || 0, r.ended_at);
        db.prepare('UPDATE sessions SET minutes = ?, ended_at = ?, window_end = ? WHERE id = ?').run(prev.minutes, prev.ended_at, prev.window_end, prev.id);
        db.prepare('UPDATE presence SET session_id = ? WHERE session_id = ?').run(prev.id, r.id);
        db.prepare('DELETE FROM sessions WHERE id = ?').run(r.id);
        n++;
      } else prev = r;
    }
    if (n) flushRollups(db);
  });
  return n;
}

/**
 * Remove presence-only sessions (titles whose platform reports no playtime) that another account
 * already counts: the same game played at the same time there. Returns the sessions removed.
 */
export function dropDoubledPresence(db) {
  const rows = db.prepare(`SELECT s.id, s.minutes, s.entry_id, s.started_at, s.ended_at FROM sessions s
    WHERE s.kind = 'play' AND (s.source = 'presence' OR (s.source = 'sync' AND s.note LIKE 'Length estimated:%')) AND s.started_at IS NOT NULL`).all();
  let n = 0;
  tx(db, () => {
    for (const r of rows) {
      const entry = db.prepare('SELECT * FROM entries WHERE id = ?').get(r.entry_id);
      if (!entry || !playedElsewhereSessions(db, entry, r.started_at, r.ended_at)) continue;
      db.prepare('DELETE FROM sessions WHERE id = ?').run(r.id);
      db.prepare('UPDATE presence SET session_id = 0 WHERE session_id = ?').run(r.id);
      db.prepare('UPDATE entries SET playtime_min = MAX(0, playtime_min - ?) WHERE id = ?').run(r.minutes, r.entry_id);
      n++;
    }
    if (n) flushRollups(db);
  });
  return n;
}

// sessions only: a repair must not lean on presence another account saw but never counted
function playedElsewhereSessions(db, entry, from, to) {
  return !!db.prepare(`SELECT 1 FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE e.game_id = ? AND e.id != ? AND e.excluded = 0 AND s.kind = 'play' AND s.source NOT IN ('presence')
      AND COALESCE(s.started_at, s.window_start) < ? AND COALESCE(s.ended_at, s.window_end) > ? LIMIT 1`).get(entry.game_id, entry.id, to, from);
}
