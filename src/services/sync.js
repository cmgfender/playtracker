import { HttpError, background, minutesValue, launchCount, EARLIEST, safeJson } from '../util.js';
import { correction } from './changes.js';
import { tx, libraryLease, fullDisk } from '../db.js';
import { copyKey, missingSignIn } from './secrets.js';
import { providers } from '../providers/index.js';
import { PC_DEVICE } from '../providers/xbox.js';
import { PRIVATE_AFTER } from '../providers/steam.js';
import { httpJson, ProviderError } from '../providers/http.js';
import { countedBy, connectedTwice } from './accountmerge.js';
import { accountLabelSql, nameAfterPlayer } from './accountnames.js';
import { copyPlatform, copyLabel } from './release-evidence.js';
import { familyOf, RETELLS } from './platforms.js';
import { oneName } from './classics.js';
import { findOrCreateGame } from './library.js';
import { normalizeTitle } from './titles.js';
import { nextRun } from './schedule.js';
import { destination, sendWebhook } from './webhook.js';
import { coversFrom } from './chatcards.js';
import { flushRollups } from './rollup.js';
import { unmemoized } from './stats.js';
import { reinferMany, mergeEvidence, reinferPending, relearnStyle } from './inference.js';
import { reconcileAssumed } from './assumed.js';
import { restampStatusDates } from './statusdates.js';
import { fulfilWishes } from './status.js';
import { timerState, timedPlay } from './timer.js';
import { asLogger } from '../logger.js';
import { modelFor, intSplit } from './model.js';
import { ACH_VERSION, amount, storeAchievements, knownAchievements, TtlCache, PLAYED_SQL, HISTORY_PENDING_SQL, PLAYED_SINCE_SQL } from './achievements.js';
import { startRun, finishRun } from './sync/run.js';
import { deltaRecorder } from './sync/delta.js';
import { placeExact, SITTING_GAP } from './sync/exact.js';
import { placeDated } from './sync/dated.js';
import { lateDays, listedDays } from './sync/late-days.js';
import { trimSyncs } from './sync/trim.js';

export const MIN = 60_000;
export const HOUR = 60 * MIN;
const MAX_RATE_PAUSE = HOUR + MIN;
/** Steam titles per enrichment run on the phone (a run is saved only when it ends). */
export const DEVICE_STEAM_ENRICH = 20;
/** 1: a title's early access date is read too (hist.early_at); older reads are done again once. */
const RELEASE_VERSION = 1;
const CLOCK_AHEAD = 2 * 3_600_000; // a last played time this far ahead of ours is a fast clock: it is now
const CRUMB_MIN = 2; // a remainder this small after a recorded sitting is its rounding, not other play
const LATE_GAP = 30 * 86_400_000; // a last played date a month before the window is old play, not a clock off by a few days
export const DAY = 24 * HOUR;
// bumped when Xbox titles read wrongly before must be read again once (rereadShortXbox)
const XBOX_ACH_FIX = 1;
// a title's achievements are read again once this old (lists grow: DLC), `stale` of them per run (ACH_PACE)
const ACH_STALE_AFTER = 30 * 24 * 3_600_000;
// Xbox titles with fewer unlocks stored than Xbox reports: read again this often, this many per run
const XBOX_SHORT_EVERY = 7 * 24 * 3_600_000;
const XBOX_SHORT_MAX = 3;
// a platform that answers for no title at all: its runs count as one failed attempt in this long (countsAsTry)
const AWAY_EVERY = 6 * 3_600_000;
// a total lower than ours this many reports in a row, over a day or more, is the platform's own
// correction, not a glitch (see applyItems: platform_offset)
const LOW_SYNCS = 3;
export const PIN_MAX = 360; // a single delta up to 6h is treated as one continuous session
// Xbox services on a PC report games started from Steam too, and can keep reporting one for hours
// after it closes, or report it again later with nothing running. A run of PC sightings of a game
// (its spans at most this far apart) during which Steam's presence saw that game played is this
// echo, not play: such spans are marked session_id = 0 (see steamEcho) - never shown or counted.
const ECHO_GAP = HOUR;
const GUESS_NOTE = 'Length estimated: the platform reports no playtime for this title and live presence missed this session';
const GUESS_SETTLED = 'Length worked out from the platform’s total, which came later';
const PRESENCE_NOTE = 'From live presence (platform reports no playtime for this title)';
const LOOK_AGAIN = 45_000; // the soonest presence is asked for again out of turn (see lookNow)
const REJOIN_MIN = 10 * MIN; // a title seen again this soon after it left was not put down (see applyPresence)
export const TYPICAL_SESSION = { median: 120, long: 240 }; // until learned from exactly observed sessions

// Achievements read per enrichment run, after the history pass: titles played since they were
// last read (most recent first), then titles of the one-time back-fill (read before achievements
// were stored). Steam and PSN keep enrichment's pace (requests 250 ms / 3.2 s apart, at most 400
// / 120 per run, runs 5 s / 15 min apart); Xbox never goes below enrichment's 30% reserve and
// back-fills at most a quarter of its hourly limit per clock hour.
const ACH_PACE = {
  steam: { played: 25, backfill: 150, calls: 400, every: 5000, stale: 5 },
  psn: { played: 10, backfill: 40, calls: 120, every: 15 * MIN, stale: 3 },
  xbox: { played: 5, backfill: 40, calls: 45, hourlyShare: 0.25, stale: 2 },
  retroachievements: { played: 25, backfill: 100, calls: 150, every: MIN, stale: 5 },
};

/** Xbox titles per run on the phone (Steam's: DEVICE_STEAM_ENRICH): a title is a request of a second or more, and the app is rarely open for long. */
export const DEVICE_XBOX_ENRICH = 10;
const DEVICE_ENRICH = { steam: DEVICE_STEAM_ENRICH, xbox: DEVICE_XBOX_ENRICH };
/** Just into the next clock hour, when an hourly budget starts again. */
const nextHour = (now = Date.now()) => (Math.floor(now / HOUR) + 1) * HOUR + 2 * MIN - now;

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

export { safeJson };

export function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
/** Local midnight of a bare 'YYYY-MM-DD' date (a platform's own day), or null. */
export function localDay(s) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : null; }
// what one game (and all the games of one sync) may be given on one day of a gap
export const GAP_DAY_MAX = 600;
export const GAP_ALL_MAX = 720;
export function addDays(t, n) { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); }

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
export const INTERRUPTED = 'Interrupted by a restart';

/** The account's failed syncs in a row, newest first: { failures, last (started_at of the newest) }. */
export function failureStreak(db, accountId, now = Date.now()) {
  let failures = 0;
  let last = null;
  let network = true;
  for (const s of db.prepare("SELECT started_at, status, error FROM syncs WHERE account_id = ? AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 12").all(accountId)) {
    if (s.status === 'error' && s.error === INTERRUPTED) continue;
    // A corrected clock starts a fresh retry window. Errors dated months in
    // the future must neither block a retry nor double the next real delay.
    if (s.status !== 'error' || s.started_at > now + CLOCK_AHEAD) break;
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
  const env = startRun(db, account, items, { settings, now, syncId, initial, source, complete });
  // An account linked after the user remembered a game must respect the
  // same console boundary as Remember opened after an import. Keep the
  // usual grouping of synced games and explicitly combined libraries.
  const titles=db.prepare('SELECT account_id,title,platform,meta,group_key FROM entries WHERE game_id=? AND excluded=0');
  const catalogProvider = ['steam','psn','xbox','nintendo'].includes(account.platform);
  // An account may have been removed and reconnected. A title can change
  // between imports or match two different products in the same store.
  let retained;
  function retainedCopies() {
    if (retained) return retained;
    retained = new Map();
    if (!catalogProvider) return retained;
    const rows = db.prepare(`SELECT e.game_id, e.meta FROM entries e
      WHERE e.account_id IS NULL AND e.platform='manual' AND e.excluded=0
        AND CASE WHEN json_valid(e.meta) THEN json_type(e.meta, '$.catalog_copies')='object' END`).all();
    for (const row of rows) {
      const ids = JSON.parse(row.meta).catalog_copies[account.platform];
      if (!Array.isArray(ids)) continue;
      for (const id of ids) {
        const prior = retained.get(id);
        retained.set(id, prior === undefined || prior === row.game_id ? row.game_id : null);
      }
    }
    return retained;
  }
  const accepts=catalogProvider ? (game,groupKey)=>{
    const entries=titles.all(game.id);
    // Exact retained matches have already been resolved. A different
    // product ID cannot take over this copy through the title fallback.
    if (entries.some(e=>e.platform==='manual' && safeJson(e.meta,null)?.catalog_copies?.[account.platform])) return false;
    // Stores can list a single game twice, each with a separate counter.
    // Conflicting provider concepts, unlike listing IDs, identify releases.
    if (groupKey && entries.some(e=>e.platform===account.platform && e.group_key && e.group_key!==groupKey)) return false;
    if (entries.some(e=>e.account_id!=null)) return true;
    // Ordinary imports and deliberately grouped playthroughs must still
    // reconcile with account totals. Only an explicit copy opts out.
    const known=entries.filter(e=>{
      const m=safeJson(e.meta,null);
      return m?.memory || m?.separate_system || (e.platform==='manual' && m?.played_on);
    }).map(e=>copyPlatform(e)).filter(k=>copyLabel(k) && k!=='other');
    // (one page for a game on every system, unless the name belongs to several games)
    return !known.length || oneName(game.title) || known.some(k=>familyOf(k)===familyOf(account.platform));
  } : null;
  const recordDelta = deltaRecorder(env);
  const { model, stats, getEntry, groupGame, autoMerge, insEntry, seen, fillCover, insSnap, importedCopy, adopt, history, prevSync, watched, unclaimedSpans, current, play, linkSpan, overage, minSession, setHist, touchEntry, keepEntry, checkedEntries, updEntry, insSession, recentCounted, spanLen, spanUsed, trackedFromStart, lastPlay, extendSession, fitStart, useRecent } = env;

  // copies whose total was read and found the same: their last_synced_at is written together, after the last one
  const checked = new Set();
  const saveChecked = () => {
    if (checked.size) unmemoized(db, checkedEntries.run(now, JSON.stringify([...checked])));
    checked.clear();
  };

  for (let it of items) {
    if (!it || it.extId == null) continue;
    // a last played time ahead of ours (the platform's clock runs fast) is now: a session never
    // ends in the future
    if (it.lastPlayedAt > now) it = { ...it, lastPlayedAt: it.lastPlayedAt - now <= CLOCK_AHEAD ? now : null };
    // ... and a stamp that is no time at all (a negative or unreadable number), a last played
    // time further ahead than any clock runs fast (a console set to the wrong year) or a first
    // played time that has not come yet says nothing: stored, it dated history after today
    if (it.lastPlayedAt != null && !(Number.isFinite(it.lastPlayedAt) && it.lastPlayedAt >= EARLIEST)) it = { ...it, lastPlayedAt: null };
    if (it.firstPlayedAt != null && !(Number.isFinite(it.firstPlayedAt) && it.firstPlayedAt >= EARLIEST && it.firstPlayedAt <= now)) it = { ...it, firstPlayedAt: null };
    // (seconds with a fraction, as a script's clock gives them, are not whole milliseconds)
    for (const k of ['lastPlayedAt', 'firstPlayedAt']) if (it[k] && !Number.isInteger(it[k])) it = { ...it, [k]: Math.floor(it[k]) };
    if (it.playCount != null) it = { ...it, playCount: launchCount(it.playCount) };
    // a name or a picture is text: anything else (true, a list) is a fault in that part of the reply,
    // and stopping the whole sync on it (SQLite takes no object) left every game unread
    if (it.title != null && typeof it.title !== 'string') it = { ...it, title: typeof it.title === 'number' ? String(it.title) : '' };
    for (const k of ['iconUrl', 'coverUrl']) if (it[k] != null && typeof it[k] !== 'string') it = { ...it, [k]: null };
    const recentDays = it.recentWindowDays || model.recent?.days || 14;
    stats.games_seen++;
    const extId = String(it.extId);
    // A cached total is already adjusted and may predate an edit made
    // during the provider request. Use the current row below in that case.
    let entry = getEntry.get(account.id, extId);
    // (the same title listed twice in one reply: its second turn reads what the first one wrote)
    if (entry && checked.has(entry.id)) { saveChecked(); entry = getEntry.get(account.id, extId); }
    const reported = it.cachedPlaytime || (entry && it.incompletePlaytime) ? undefined : it.playtimeMin;
    const reading = minutesValue(reported);
    const readable = Number.isFinite(reading);
    if (!readable && reported != null) stats.bad_readings = (stats.bad_readings || 0) + 1;
    let playtime = readable ? reading : null;
    const lastPlayedAt = it.lastPlayedAt || null;
    const meta = { ...(it.meta || {}), ...(it.devices ? { devices: it.devices } : {}) };
    // (what the add-on groups are called came from another read: the library never lists it)
    const groups = entry?.meta?.includes('"trophy_groups"') ? JSON.parse(entry.meta).trophy_groups : null;
    if (groups) meta.trophy_groups = groups;
    const listed = listedDays(it);
    if (listed) meta.recent_days = listed;
    // The daily report can arrive before the lifetime total. Keep the last
    // credited comparison point, even through a partial or empty reply.
    // Descriptive metadata can still change while those minutes are pending.
    const nintendo = account.platform === 'nintendo';
    const previousDays = nintendo && entry ? safeJson(entry.meta,{}) : null;
    if (nintendo && (!entry || previousDays?.initial_partial) &&
        (!readable || it.incompletePlaytime)) meta.initial_partial = true;
    const metaJson = JSON.stringify(meta);
    const through = previousDays && (previousDays.recent_credit_through || entry.last_played_at || entry.last_synced_at);
    const creditedDays = previousDays && (previousDays.recent_days || (listed && through
      ? Object.fromEntries(Object.entries(listed).filter(([day]) => localDay(day) <= through))
      : null));
    const recent = it.recentMin == null ? null : Math.max(0, Math.floor(Number(it.recentMin) || 0));
    if (playtime == null) playtime = entry?.playtime_min || 0;

    if (!entry) {
      stats.games_new++;
      // versions of one product (PS4 + PS5) share a game regardless of their titles
      const grouped = it.groupKey ? groupGame.get(it.groupKey) : null;
      const restored = retainedCopies().get(extId);
      const gameId = restored ?? grouped?.game_id ?? findOrCreateGame(db, { title: it.title, coverUrl: it.coverUrl }, { autoMerge, now, accepts: accepts ? game=>accepts(game,it.groupKey) : null });
      const r = insEntry.run(account.id, gameId, account.platform, extId, String(it.title || extId), it.iconUrl || null, it.coverUrl || null,
        playtime, lastPlayedAt, it.firstPlayedAt || null, it.playCount ?? null, now, now, metaJson, it.groupKey || null);
      entry = { id: Number(r.lastInsertRowid), game_id: gameId, title: it.title, play_count: null };
      seen.push(entry.id);
      fillCover.run(it.coverUrl || null, gameId);
      insSnap.run(entry.id, syncId, now, playtime);
      // (a title past the platform's cap, known only from its achievements, reports no playtime:
      // taking over an imported copy keeps the copy's hours, adopt counts the most either says)
      const copy = it.noAdopt ? null : importedCopy(it.title || extId, playtime, it.meta, extId);
      if (it.sessions) {
        if (copy) history(entry, adopt(entry, copy, playtime).rest, it);
        placeExact(env, getEntry.get(account.id, extId), it, { first: true, joined: !!copy });
        continue;
      }
      if (copy) {
        const a = adopt(entry, copy, playtime, { unknown: !!(it.meta?.beyond_cap || it.meta?.no_time), extId });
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
      const listedLate = playedBeforeWindow && !initial;
      const isImport = initial || !prevSync || it.backfill || playedBeforeWindow;
      const elapsed = Math.floor((we - ws) / MIN); // (whole minutes: half a one was counted on both sides)
      const allNew = !isImport && !startedBeforeWindow && playtime <= model.capacityMin(ws, we) + overage;
      // The same for a first total that holds older hours and says nothing of how much is new: an
      // account's first report, or a tracker's first word of a game. Left in the history, a sitting
      // presence watched stayed open, and the next one's minutes were credited to it.
      if (!it.backfill && !allNew && (isImport || !(model.recent && recent))) {
        const watched = unclaimedSpans.all(account.id, extId, account.created_at || 0).filter((sp) => {
          if (sp.ended_at != null) return listedLate || sp.ended_at <= we;
          // A counter that includes live play can report its first total
          // mid-session. Only count time already seen by that report.
          return !listedLate && model.countsInProgress() && model.spanReported(sp, ws, we) &&
            (!lastPlayedAt || lastPlayedAt >= sp.started_at - 2 * MIN) &&
            sp.last_seen_at <= now && Math.min(we, sp.last_seen_at) - sp.started_at >= MIN;
        });
        if (watched.length) {
          current.ext = extId;
          const until = (sp) => sp.ended_at ?? Math.min(we, sp.last_seen_at);
          const lens = watched.map((sp) => Math.max(1, (until(sp) - sp.started_at) / MIN));
          const saw = lens.reduce((a, x) => a + x, 0);
          // (beyond a poll's worth of slack for each sitting, the rest of such a total is older play)
          const finished = watched.every((sp) => sp.ended_at != null);
          const covered = Math.min(playtime, Math.round(listedLate ? saw * 1.25 + 5 : finished && playtime <= saw + 5 * watched.length + 5 ? playtime : saw));
          intSplit(covered, lens).forEach((m, i) => {
            const sp = watched[i];
            if (m <= 0) return;
            const id = play({ ...entry, ext_id: extId }, it.title || entry.title, { minutes: m, windowStart: sp.started_at, windowEnd: until(sp), started: sp.started_at, ended: until(sp), confidence: 'exact', device: sp.device || null });
            if (id) linkSpan.run(id, sp.id);
          });
          stats.games_changed++;
          const recentLeft = useRecent && it.recentMin > covered ? Math.min(it.recentMin, playtime) - covered : undefined;
          if (playtime > covered) history(entry, playtime - covered, it, { tracking_start: watched[0].started_at, ...(listedLate ? {} : { recent_min: recentLeft }) });
          continue;
        }
      }
      if (isImport) {
        // first sight of existing playtime -> history (dated by inference, never a burst today)
        history(entry, playtime, it);
        continue;
      }
      if (allNew) {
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
    if (it.sessions) { placeExact(env, entry, it, { metaJson }); continue; }
    // totals of presence-tracked titles (no platform playtime) are ours: a report fetched before a
    // presence session was recorded must never take it away
    const unmetered = !!account.state?.unmetered?.[extId];
    if (unmetered && !it.backfill) playtime = Math.max(playtime, entry.playtime_min);
    // A platform that lowered a total for good (see LOW_SYNCS): its readings are counted from where
    // our total stood when it did, so play after it is new play again - until the platform's own
    // number comes back (a jump no play could make), when its readings are taken as they are.
    let measured = readable && (!unmetered || it.backfill) ? safeJson(entry.hist, {}) : null;
    if (measured && account.platform === 'xbox' && settleGuesses(db, entry, measured, playtime)) {
      insSnap.run(entry.id, syncId, now, playtime);
      entry = getEntry.get(account.id, extId);
      measured = safeJson(entry.hist, {});
      stats.guesses_settled = (stats.guesses_settled || 0) + 1;
    }
    const eh = it.backfill ? null : measured;
    // The source counter stays independent of the viewer's correction. Feed only
    // the adjusted total into accounting, retaining the original reading for snapshots.
    // A genuine total that returns after an outage still needs the saved
    // correction, even though its increase belongs to earlier history.
    let adjustment = measured?.library_adjustment || 0;
    const sourceTotal = playtime;
    // With no Xbox counter, an entered total already covers earlier
    // play. Anchor it to the first real counter, keeping tracked sessions.
    // An outage after a known reading must keep the original correction.
    if (account.platform === 'xbox' && it.backfill && adjustment > 0 &&
        entry.baseline_min === adjustment && !measured.xbox_first_history &&
        !db.prepare('SELECT 1 FROM snapshots WHERE entry_id=? AND playtime_min>0 LIMIT 1').get(entry.id)) {
      const covered = playtime - (entry.playtime_min - adjustment);
      if (covered > 0) {
        adjustment -= covered;
        setHist(entry.id, { library_adjustment: adjustment || null, xbox_first_history: covered });
        insSnap.run(entry.id, syncId, now, sourceTotal);
      }
    }
    // Compare provider readings in their original units. A library edit can
    // happen between any two reads, even while a reset is being confirmed.
    // Clamping an edited total to zero here would hide growth after a reset.
    let offset = measured?.platform_offset > 0 ? measured.platform_offset : 0;
    const priorTotal = entry.playtime_min - adjustment;
    const newLaunch = lastPlayedAt && lastPlayedAt > entry.last_played_at;
    let legacyZero = false;
    if (offset) {
      // Older libraries stored adjusted readings. On upgrade, use the last
      // counted total to recover the counter independently of later edits.
      const previous = measured.platform_counter ?? {
        high: Math.min(priorTotal, measured.platform_high ?? priorTotal),
        last: Math.max(0, priorTotal - offset),
      };
      // Previous releases could confirm a zero on repeated reads of an
      // idle Xbox game. A partial return without another launch is still
      // old history. Preserve the saved total and wait for new evidence.
      legacyZero = account.platform === 'xbox' && !measured.platform_counter && previous.last === 0 && !newLaunch;
      const back = legacyZero || (sourceTotal >= previous.high && sourceTotal - previous.last >= 0.9 * offset);
      // (or it climbs back in steps, each its old minutes again: our total stands, the gap closes)
      const regained = !back && climbsBack(model, { ...previous, at: entry.last_synced_at }, sourceTotal, lastPlayedAt, now)
        ? Math.min(offset, sourceTotal - previous.last) : 0;
      if (back || !measured.platform_counter || previous.last !== sourceTotal) {
        const closed = back || regained === offset;
        setHist(entry.id, {
          platform_counter: closed ? null : { high: previous.high, last: sourceTotal, played: latest(lastPlayedAt, previous.played) },
          ...(closed ? { platform_offset: null } : regained ? { platform_offset: offset - regained } : {}),
          ...(!measured.platform_counter ? { platform_raw: null, platform_high: null } : {}),
        });
      }
      offset = back ? 0 : offset - regained;
    }
    playtime = sourceTotal + offset + adjustment;
    let delta = playtime - entry.playtime_min;
    // A file may hold the higher total while the user decides whether
    // it overlaps the account. Keep the account side current even when
    // its new credit is already covered by the file.
    const overlap = measured?.same_play;
    const accountMinutes = sourceTotal + offset;
    if (overlap && (!overlap.answered || overlap.answered === 'most') && accountMinutes > overlap.platform_min) {
      setHist(entry.id, { same_play: { ...overlap, platform_min: accountMinutes } });
      if (delta <= 0) insSnap.run(entry.id, syncId, now, sourceTotal);
    }
    if (delta >= 0 && measured?.platform_low) setHist(entry.id, { platform_low: null });
    // Steam can advance its launch stamp before crediting the previous exit.
    // Keep only the preceding launch for this copy, through the next report.
    // A rolling pair lets a later conflicting credit recover a real start.
    if (account.platform === 'steam' && source === 'sync' && eh && delta >= 0 && lastPlayedAt) {
      const before = entry.last_played_at;
      if (before && lastPlayedAt > before && lastPlayedAt - before <= DAY &&
          (delta === 0 || lastPlayedAt <= entry.last_synced_at) &&
          !env.sessionAt.get(entry.id,before)) {
        setHist(entry.id,{ steam_launch_pair:[before,lastPlayedAt] });
      } else if (eh.steam_launch_pair && eh.steam_launch_pair[1] !== lastPlayedAt) {
        setHist(entry.id,{ steam_launch_pair:null });
      }
    }
    function refreshMetadata() {
      const fields = [String(it.title || entry.title), it.iconUrl || null, it.coverUrl || null, lastPlayedAt, it.firstPlayedAt || null];
      // (the row was just read: most titles of most syncs have nothing to write, and need not ask the database)
      if (fields[0] === entry.title && (!fields[1] || fields[1] === entry.icon_url) && (!fields[2] || fields[2] === entry.cover_url)
        && (!lastPlayedAt || lastPlayedAt === entry.last_played_at) && (!fields[4] || entry.first_played_at != null) && entry.missing_since == null) return;
      touchEntry.run(...fields, entry.id, ...fields);
    }
    if (delta === 0 || (delta > 0 && delta < minSession)) {
      // Nothing (or too little) changed. Keep the old snapshot time when a small delta is
      // pending so it accumulates into the next real session.
      refreshMetadata();
      if (delta === 0) {
        let kept = metaJson;
        if (previousDays) {
          if (creditedDays) meta.recent_days = creditedDays;
          else if (through && (previousDays.recent_credit_through || !entry.last_played_at || lastPlayedAt > through)) meta.recent_credit_through = through;
          if (previousDays.played_days != null) meta.played_days = previousDays.played_days;
          kept = JSON.stringify(meta);
        }
        if (kept !== entry.meta || (it.playCount != null && it.playCount !== entry.play_count)) keepEntry.run(it.playCount ?? null, kept, entry.id, it.playCount ?? null, kept);
        // An unknown reading tells us nothing about the time of the next
        // credit. Keep the window open from the last successful check.
        if (readable || it.cachedPlaytime) checked.add(entry.id);
        if (eh?.crumb) setHist(entry.id, { crumb: null });
      } else if (eh) {
        // The crumb was played before the read that first showed it. A read that finds it
        // unchanged saw no play since the one before: the next sitting's window begins there, not
        // at the read before the crumb (a one-minute launch, then a month of hourly reads, made
        // the next evening's sitting "days without a sync": asked about, a minute put on a day
        // in between).
        if (eh.crumb === delta) checked.add(entry.id);
        else setHist(entry.id, { crumb: delta });
      }
      continue;
    }
    if (eh?.crumb) setHist(entry.id, { crumb: null });

    if (delta < 0) {
      // A lower total than before is almost always a glitch (an empty stat, a bad report) that
      // comes back later; following it would count the time again on recovery. The total stays
      // at its high-water mark and only play above it is new.
      refreshMetadata();
      stats.decreases = (stats.decreases || 0) + 1;
      // ... unless it stays lower, report after report, for a day: the platform corrected itself
      // (a reset stat, a merged save) and play after it would never be counted. Our total stands
      // (what was counted stays counted); the platform's readings count on from it.
      // (not while "Same play?" waits: our total is then an imported copy's, above the platform's by
      // design - the answer settles it, and a rebase would put the hours back after it)
      if (!eh || (eh.same_play && !eh.same_play.answered)) continue;
      // “Keep the most” can leave the library above the account by design.
      // Repeated lower reports must not turn that gap into extra play.
      if (eh.same_play?.answered === 'most' && priorTotal <= eh.same_play.imported_min) continue;
      // Older raw0 values may include an unknown correction. Confirm the
      // drop again if the original reading can't be recovered safely.
      const prior = eh.platform_low;
      const first = prior?.first ?? (adjustment ? null : prior?.raw0);
      const low = first == null ? { since: now, n: 1, first: sourceTotal }
        : { since: prior.since, n: prior.n + 1, first };
      // Counting starts at the first lower reading, but a counter that climbs back shows its old
      // minutes again, not play: after one empty answer, a total a little under the old one was
      // counted whole and the game's hours doubled.
      if (first != null) {
        const before = { high: priorTotal - offset, last: prior.last ?? first, at: prior.at ?? prior.since, played: prior.played };
        if (climbsBack(model, before, sourceTotal, lastPlayedAt, now)) low.first = Math.min(sourceTotal, first + sourceTotal - before.last);
      }
      Object.assign(low, { last: sourceTotal, at: now,
        played: first == null || prior.last == null ? latest(entry.last_played_at) : sourceTotal === prior.last ? prior.played : latest(lastPlayedAt, prior.played) });
      // A temporary zero can carry a newer Steam launch. Retain the
      // last valid report's start alongside this low reading until the
      // counter recovers. Never replace it with a second zero's stamp.
      if (account.platform === 'steam' && source === 'sync' && sourceTotal === 0 && low.first === 0) {
        if (low.n === 1 && entry.last_played_at) low.steam_start = entry.last_played_at;
        else if (eh.platform_low?.steam_start) low.steam_start = eh.platform_low.steam_start;
      }
      // Weekly retries of the same Xbox launch are not new evidence of
      // play. A zero may recover in stages. Keep the most recent counter
      // as the starting point if play really does resume below the old high.
      const zeroRecovery = legacyZero || prior?.zeroRecovery || low.first === 0;
      if (account.platform === 'xbox' && (sourceTotal === 0 || (zeroRecovery && !newLaunch))) {
        low.first = sourceTotal;
        low.zeroRecovery = true;
        setHist(entry.id, { platform_low: low });
        continue;
      }
      if (!(low.n >= LOW_SYNCS && now - low.since >= DAY)) { setHist(entry.id, { platform_low: low }); continue; }
      // counted from the first lower reading: what was played while it stayed lower is play too
      const high = priorTotal - offset;
      offset = priorTotal - Math.min(low.first, sourceTotal);
      setHist(entry.id, { platform_low: null, platform_offset: offset, platform_counter: { high, last: sourceTotal, played: latest(lastPlayedAt, low.played) } });
      stats.rebased = (stats.rebased || 0) + 1;
      playtime = sourceTotal + offset + adjustment;
      delta = playtime - entry.playtime_min;
      if (delta <= 0 || delta < minSession) continue;
    }

    const prevMeta = previousDays || safeJson(entry.meta, {});
    updEntry.run(String(it.title || entry.title), it.iconUrl || null, it.coverUrl || null, playtime, lastPlayedAt, it.firstPlayedAt || null, it.playCount ?? null, now, metaJson, entry.id);
    insSnap.run(entry.id, syncId, now, sourceTotal);
    if (it.backfill) {
      // a total that only now became available (a title tracked by presence whose platform starts
      // reporting playtime): what we tracked is part of it, the rest is history from before
      // tracking - never new play today
      const firstTracked = db.prepare("SELECT MIN(COALESCE(started_at, window_start)) t FROM sessions WHERE entry_id = ? AND kind = 'play'").get(entry.id).t;
      history(entry, delta, { ...it, lastPlayedAt: firstTracked ? Math.min(it.lastPlayedAt ?? firstTracked, firstTracked) : it.lastPlayedAt }, { tracking_start: firstTracked || now });
      continue;
    }

    if (previousDays?.initial_partial) {
      // The second console's first complete total includes old play. Only
      // daily growth since first seeing this game can establish new minutes.
      const since = entry.first_seen_at;
      let fresh = 0;
      for (const [day, minutes] of Object.entries(listed || {})) {
        const start = localDay(day);
        if (start > now || (start < since && !(start === startOfDay(since) && lastPlayedAt > since))) continue;
        fresh += Math.max(0, minutes - (creditedDays?.[day] || 0));
      }
      fresh = Math.min(delta, fresh);
      if (delta > fresh) history(entry, delta - fresh, it, {
        tracking_start: since, recent_min: undefined,
        last_played_at: lastPlayedAt && lastPlayedAt <= since ? lastPlayedAt : undefined,
      });
      delta = fresh;
      if (!delta) continue;
    }

    stats.games_changed++;
    // (sinceLook: one of several reporters looked last then, so its gain can be older than the latest report)
    let [ws, we] = model.window(Math.min(it.sinceLook ?? Infinity, entry.last_synced_at || prevSync || entry.first_seen_at), now);
    // days the platform lists that were over before this window: the play goes on them
    for (const x of it.recentByDay ? lateDays({ entry, it, delta, ws, before: creditedDays || prevMeta.recent_days, long: env.typical.long }) : []) {
      current.ext = extId;
      play(entry, it.title || entry.title, { ...x, note: x.started ? null : 'The day Nintendo says it was played' });
      delta -= x.minutes;
    }
    if (delta <= 0) continue;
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
    const counterFrom = now - recentDays * DAY + 2 * HOUR;
    const counted = model.recent?.strict && recent != null
      ? recentCounted.get(counterFrom, entry.id, counterFrom, ws + 2 * MIN).m
      : 0;
    const { inWindow, late } = model.recentBound(delta, ws, now, recent, counted);
    // ... but never less than what presence watched and the platform had not credited: a game
    // left running longer than any believable session, a sitting whose minutes arrive a day late
    const seenBy = watched(entry, extId, ws, we);
    const unpaid = [...seenBy.spans, ...seenBy.pending].reduce((a, sp) => a + Math.max(0, Math.floor(spanLen(sp) - spanUsed(sp))), 0);
    const capacity = Math.max(model.capacityMin(ws, we), unpaid, oneSitting(env, entry, it, delta, ws, we));
    // within tolerance -> all of it; beyond -> only what fits in the window
    let p = inWindow <= capacity + overage ? inWindow : Math.max(0, Math.floor(capacity));
    let excess = late + (inWindow - p);
    // a minute or two over: the rounding of a sitting just recorded, not play from another time
    if (excess > 0 && excess <= CRUMB_MIN && p > 0) { p += excess; excess = 0; }
    if (p > 0) recordDelta(entry, it, p, ws, we, prevMeta);
    // a game first seen after tracking began has no time from before it: what does not fit this
    // window belongs to its sittings since (offline, or credited late), so the latest one takes it
    // instead of an undated lump (GTA VI, released after tracking began, had 1h 55m "undated")
    // (only what one sitting can hold: a total 60 times too high made one of 95 days)
    if (excess > 0 && trackedFromStart(entry)) {
      const last = lastPlay.get(entry.id);
      if (last && last.minutes + excess <= model.max_session_min && now - (last.ended_at ?? last.window_end ?? 0) <= 7 * DAY) {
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
  saveChecked();

  finishRun(env);
  return env.stats;
}

/**
 * Minutes of `delta` that one long sitting already running at the last read explains, else 0: a game
 * launched before that read, not launched again since, and long enough ago to have run that long (a
 * platform that stamps the launch and counts when the game closes: Steam). Without it a game left
 * running for a day and a half kept its dates when read once a day and lost them when read every hour.
 */
function oneSitting(env, entry, it, delta, ws, we) {
  const launch = entry.last_played_at;
  const end = launch + delta * MIN;
  return env.model.update === 'on-exit' && env.model.lastPlayed === 'start' && launch && it.lastPlayedAt === launch && launch < ws &&
    end >= ws && end <= we && delta <= 7 * DAY / MIN && !env.sessionAt.get(entry.id, launch) ? delta : 0;
}

/** Play of these copies recorded at a guessed length (see presenceSessions), not touched since. */
const GUESSED = "s.source = 'sync' AND s.kind = 'play' AND s.confidence = 'pinned' AND s.sync_id IS NULL AND s.note = ?";

/**
 * Xbox can leave a game's minutes out of its replies for a while. Play seen meanwhile is recorded
 * at a guessed length and added to our total. When the real total is back and below ours, and
 * Xbox itself never went down, the difference is what was guessed too long: the guesses are
 * shortened to the time Xbox counted, in proportion (one left with none was a launch without
 * play). Before this, every such play could leave two hours too many for good, and real play
 * after it was not counted until it had made up the difference. Returns the minutes taken off.
 */
function settleGuesses(db, entry, hist, total) {
  // (a zero is no total, and a total you or an import set does not start from Xbox's)
  const over = entry.playtime_min - total;
  if (over <= 0 || !total || hist.library_adjustment || hist.same_play) return 0;
  const guesses = db.prepare(`SELECT s.id, s.minutes, s.ended_at, s.created_at FROM sessions s WHERE s.entry_id = ? AND ${GUESSED} ORDER BY s.ended_at, s.id`).all(entry.id, GUESS_NOTE);
  if (!guesses.length) return 0;
  const readings = db.prepare('SELECT playtime_min m, taken_at t FROM snapshots WHERE entry_id = ? ORDER BY taken_at, id').all(entry.id);
  if ([...readings, { m: total }].some((r, i) => i > 0 && r.m < readings[i - 1].m)) return 0; // a counter that started over
  const sum = (rows) => rows.reduce((a, s) => a + s.minutes, 0);
  if (sum(guesses) < over) return 0; // more than was ever guessed: an import or an edit raised our total
  // those made since Xbox last gave a total, unless they cannot explain it all
  const lately = guesses.filter((s) => s.created_at > (readings.at(-1)?.t ?? 0));
  const rows = sum(lately) >= over ? lately : guesses;
  const keep = sum(rows) - over;
  const lengths = intSplit(keep, rows.map((s) => s.minutes));
  rows.forEach((s, i) => {
    if (!lengths[i]) { db.prepare('DELETE FROM sessions WHERE id = ?').run(s.id); return; }
    const start = s.ended_at - lengths[i] * MIN;
    db.prepare('UPDATE sessions SET minutes = ?, started_at = ?, window_start = ?, note = ? WHERE id = ?').run(lengths[i], start, start, GUESS_SETTLED, s.id);
  });
  const taken = sum(rows) - keep;
  // an earlier version counted on from the too-high total: that difference is gone with the guesses
  const offset = Math.max(0, (hist.platform_offset || 0) - taken);
  const next = { ...hist };
  delete next.platform_low;
  if (offset) next.platform_offset = offset; else { delete next.platform_offset; delete next.platform_counter; }
  db.prepare('UPDATE entries SET playtime_min = playtime_min - ?, hist = ? WHERE id = ?').run(taken, JSON.stringify(next), entry.id);
  return taken;
}

/** The later of these times (an old answer served from a cache carries an old one), or undefined. */
const latest = (...times) => Math.max(0, ...times.map((t) => t || 0)) || undefined;

/**
 * A counter that fell below what it once said (`high`) and now rises from `last`: are these its old
 * minutes coming back, not play? They are when nothing was played since it last moved (the
 * platform's own last played says so), when no one could have played that long since the read
 * before (`at`), or when most of a large loss returns at once. A few minutes right after a sitting
 * are its late credit.
 */
function climbsBack(model, { high, last, at, played }, total, lastPlayedAt, now) {
  const gain = total - last;
  if (last >= high || gain <= 0) return false;
  const idle = lastPlayedAt && at && at - lastPlayedAt > 2 * HOUR; // nothing left to credit from it
  if (!idle && gain <= Math.min(model.lag_min, 15) + CRUMB_MIN) return false;
  if (lastPlayedAt && played && lastPlayedAt <= played) return true;
  if (at && gain > model.capacityMin(at, now)) return true;
  return high - last >= 600 && total <= high && gain >= 0.9 * (high - last);
}

/**
 * Once per Xbox account (state.guesses_checked): the titles with play at a guessed length are
 * asked for their total again, so hours an earlier version left too high are put right without
 * waiting for the game to be played (a check dated long ago makes a title due; see xbox.js).
 */
function askGuessedAgain(db, account) {
  const due = db.prepare(`SELECT DISTINCT e.ext_id FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE e.account_id = ? AND ${GUESSED}`).all(account.id, GUESS_NOTE);
  account.state = { ...account.state, guesses_checked: 1,
    ...(due.length ? { zero_checked: { ...account.state?.zero_checked, ...Object.fromEntries(due.map((r) => [r.ext_id, 1])) } } : {}) };
  db.prepare('UPDATE accounts SET state = ? WHERE id = ?').run(JSON.stringify(account.state), account.id);
}

// Only an exact normalized title on the same game can suppress a PC import.
// null means no active listing. Zero means a listing without a known launch.
function steamLaunches(db) {
  const titles = new Map();
  const rows = db.prepare(`SELECT e.title, e.game_id, e.last_played_at FROM entries e JOIN accounts a ON a.id = e.account_id
    WHERE a.platform = 'steam' AND e.excluded = 0 AND e.missing_since IS NULL`).all();
  for (const row of rows) {
    const key = normalizeTitle(row.title);
    if (!key) continue;
    if (!titles.has(key)) titles.set(key, new Map());
    const dates = titles.get(key);
    // On first import only the title is known. Index that case under null.
    for (const id of [row.game_id, null]) {
      dates.set(id, Math.max(dates.get(id) || 0, row.last_played_at || 0));
    }
  }
  return (title, gameId) => titles.get(normalizeTitle(String(title || '')))?.get(gameId ?? null) ?? null;
}

/** Accounts that read play from where it happened: a tracker leaves a game one of them has to it. */
const AT_THE_SOURCE = ['steam', 'xbox', 'psn', 'nintendo', 'retroachievements', 'romm', 'gamevault', 'drop', 'gaseous', 'itch', 'gog', 'epic'];

/** Trackers that leave every game of those accounts to them (`elsewhere` below, asked with no list of its own). */
const LEAVE_TO_SOURCE = ['homeassistant', 'activitywatch', 'gamescrobbler', 'questarr', 'rescuetime'];

// A sensor can finish before a timer is saved or a platform imports a
// first sighting. Wait only for the same title and the overlapping span.
// A failed platform cannot hold back a sensor indefinitely.
function pendingSensorPlays(db, now) {
  // An automation can report totals one game at a time. A report for
  // another title does not settle this one, even on the same account.
  // A tracker can start before the sensor, even when the stop has
  // arrived: presence caps the estimated end at half a poll interval.
  // Only defer within one sitting. This never credits extra minutes.
  const rows = db.prepare(`SELECT COALESCE(NULLIF(p.title,''), e.title) title, p.started_at start,
      MAX(COALESCE(p.ended_at, p.last_seen_at), p.started_at + ?) AS end
    FROM accounts a JOIN presence p ON p.account_id = a.id
    LEFT JOIN entries e ON e.account_id = a.id AND e.ext_id = p.ext_id
    WHERE a.enabled = 1 AND p.last_seen_at > ? AND p.session_id IS NULL
      AND ((a.platform = 'custom' AND COALESCE(e.excluded, 0) = 0
          AND (p.ended_at IS NULL OR e.last_synced_at IS NULL OR e.last_synced_at < p.ended_at))
        OR (a.platform IN (SELECT value FROM json_each(?)) AND e.id IS NULL
          AND (p.ended_at IS NULL OR a.last_sync_at IS NULL OR a.last_sync_at < p.ended_at OR a.last_status != 'ok')))`)
    .all(SITTING_GAP, now - DAY, JSON.stringify(AT_THE_SOURCE));
  const timer = timerState(db, now);
  if (timer.running && timer.game && !timer.forgotten) {
    const play = timedPlay(db, { now });
    if (play.minutes && play.ended_at > now - DAY) rows.push({ title: timer.game.title, start: play.started_at, end: play.ended_at });
  }
  return rows.map(r => ({ ...r, key: normalizeTitle(r.title) }));
}

export class SyncService {
  constructor({ db, settings, log, onDevice = false }) {
    this.onDevice = onDevice;
    this.db = db;
    this.settings = settings;
    this.log = asLogger(log).scoped('sync');
    this.plog = asLogger(log).scoped('presence');
    this.running = new Map();
    this.renewing = new Map(); // account -> shared renewal for concurrent sync, presence and trophies
    this.enriching = new Map(); // accountId -> in-flight promise
    this.generation = new Map(); // accountId -> changed when deleted or reconnected
    this.enrichTries = new Map(); // entryId -> failed enrichment attempts
    this.achTries = new Map(); // entryId -> failed achievement reads
    this.awayAt = new Map(); // account id -> when a run in which the platform answered nothing last counted as an attempt
    this.achHour = new Map(); // accountId -> { hour, calls }: Xbox back-fill requests this clock hour
    this.platformCache = new TtlCache(1000); // platform data all accounts share (Steam schemas, rarity)
    this.soon = new Map();
    this.quota = new Map(); // accountId -> { limit, remaining, resetAt, blockedUntil } from API headers
    for (const a of db.prepare("SELECT id, json_extract(state, '$.rate_limited_until') u FROM accounts").all()) {
      if (a.u > Date.now()) {
        this.quota.set(a.id, { remaining: 0, blockedUntil: a.u });
        this.blockedUntil(a.id);
      }
    }
    this.presencePolls = new Map();
    this.confirmedPresence = null; // only a phone requires a new confirmation on each return
    this.presenceState = new Map(); // accountId -> { lastPoll, failures, error }
    this.refreshEnds = null; // when the iOS app's background refresh runs out of time (syncDue)
    this.presencePaused = false; // the iOS app in the background: no live polls, scheduled syncs only
    this.timer = null;
    this.stopping = false;
    this.closed = false; // a shutdown invalidates active polls, a pause in enrichment does not
  }

  account(id) {
    return parseAccount(this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id));
  }

  scheduleFor(account) {
    const s = this.settings.all();
    return account.schedule ? { ...s, ...account.schedule } : s;
  }

  // Manual only promises "only when you ask" on both the server and the phone.
  // This includes live polling, session-end imports and upgrade backfills.
  manualOnly(account) {
    if (providers[account.platform]?.push) return false;
    return (account.schedule?.schedule_mode ?? this.settings.all().schedule_mode) === 'off';
  }

  waitingForSignIn(account) {
    return this.onDevice && missingSignIn(account) && !!this.settings.get(copyKey);
  }

  computeNext(account, now = Date.now()) {
    if (this.waitingForSignIn(account)) return null;
    if (!account.enabled || providers[account.platform]?.push || this.manualOnly(account)) return null;
    // A new sign-in or a corrected system clock needs a fresh check.
    // A success dated months from now must not freeze the schedule. Leave
    // the recorded playtime window alone and still respect pause and quota.
    const clockReset = account.last_sync_at > now + CLOCK_AHEAD;
    let scheduled = clockReset || (this.onDevice && account.last_status === 'pending') ? now
      : nextRun(this.scheduleFor(account), account.last_sync_at, now);
    // titles deferred by an hourly API budget (Xbox first import): keep going hour by hour
    if (account.state?.deferred_titles?.length && account.last_sync_at) {
      // (held back only because the iOS app was in the background or reads a little at a time, not by
      // the hour's budget: soon. On screen the next pass follows at the scheduler's next look, so an
      // import moves on while someone has the app open, which is rarely for long)
      const backfill = account.last_sync_at + ({ background: 2 * MIN, device: MIN / 2 }[account.state.deferred_by] ?? HOUR + 2 * MIN);
      if (scheduled == null || backfill < scheduled) scheduled = backfill;
    }
    const soon = this.soonFor(account, now);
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
    const playing = this.db.prepare('SELECT 1 FROM presence WHERE account_id = ? AND ended_at IS NULL AND last_seen_at > ? AND last_seen_at <= ? AND (session_id IS NULL OR session_id != 0) LIMIT 1').get(account.id, now - 3 * interval, now + interval);
    if (playing) return null;
    return soon > now + CLOCK_AHEAD ? now : soon;
  }

  refreshNext(accountId) {
    const a = this.account(accountId);
    if (a && (!a.enabled || this.manualOnly(a))) {
      this.resetPresence(a.id);
      this.soon.delete(a.id);
    }
    if (a) unmemoized(this.db, this.db.prepare('UPDATE accounts SET next_sync_at = ? WHERE id = ?').run(this.computeNext(a), a.id));
  }

  isRunning(id) {
    return this.running.has(id);
  }

  /** Drop what is kept in memory for a deleted account (its id may be reused by the next one). */
  forget(id) {
    this.quota.delete(id);
    this.renewing.delete(id);
    this.resetPresence(id);
    this.soon.delete(id);
    this.achHour.delete(id);
    this.generation.set(id, (this.generation.get(id) || 0) + 1); // its work still in flight is stale
  }

  // A sign-in can be replaced while the old network request is in flight.
  // Retire its lease just like a disconnect. A replacement may sync at once.
  credentialsChanged(id, platform) {
    this.forget(id);
    this.running.delete(id);
    this.enriching.delete(id);
    if (this.onDevice && ['steam', 'psn', 'nintendo', 'xbox', 'retroachievements', 'romm', 'gamevault', 'lichess', 'guildwars2', 'questarr', 'chesscom', 'activitywatch', 'gamescrobbler', 'tetrio', 'drop', 'gaseous', 'onlinego', 'homeassistant', 'rescuetime', 'zaparoo', 'muos', 'lishogi', 'tachi', 'bungie', 'itch'].includes(platform)) {
      this.db.prepare("UPDATE accounts SET last_status = 'pending', last_error = NULL WHERE id = ?").run(id);
    }
    this.db.prepare("UPDATE syncs SET status = 'warning', error = ?, finished_at = ? WHERE account_id = ? AND status = 'running'")
      .run('Sign-in changed during sync. Discarded the earlier result.', Date.now(), id);
  }

  /** True until the account is deleted or reconnected: any work already running then
   *  stops calling the API and writes nothing (not even API usage) under the id. */
  accountLease(id) {
    const gen = this.generation.get(id) || 0;
    return () => !this.closed && (this.generation.get(id) || 0) === gen;
  }

  lease(id, current = this.accountLease(id)) {
    const sameLibrary = libraryLease(this.db);
    return () => current() && sameLibrary();
  }

  libraryRestored() {
    // A new request can start immediately. Keep sign-in renewal, hourly
    // spending and server-imposed rate limits with the unchanged accounts.
    this.enriching.clear();
    this.enrichTries.clear();
    this.achTries.clear();
    this.awayAt.clear();
    this.soon.clear();
    this.cancelLooks();
    this.presencePolls.clear();
    this.presenceState.clear();
    this.confirmedPresence?.clear();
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
    const q = this.quota.get(accountId);
    if (!q?.blockedUntil) return 0;
    const now = Date.now();
    // recordCall never imposes more than one full budget window. After
    // the clock moves back, keep that whole wait once, including on restart.
    if (q.blockedUntil <= now + MAX_RATE_PAUSE) return q.blockedUntil;
    const until = now + MAX_RATE_PAUSE;
    this.quota.set(accountId, { ...q, at: now, remaining: 0, resetAt: until, blockedUntil: until });
    this.db.prepare("UPDATE accounts SET state = json_set(state, '$.rate_limited_until', ?) WHERE id = ? AND json_extract(state, '$.rate_limited_until') = ?")
      .run(until, accountId, q.blockedUntil);
    return until;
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
      const until = Math.max(Date.now() + MIN, Math.min(Date.now() + MAX_RATE_PAUSE, reset ? reset + 5000 : Date.now() + 15 * MIN));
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

  ctxFor(account, { counters, warnings, optional = false } = {}) {
    const getEntry = this.db.prepare('SELECT * FROM entries WHERE account_id = ? AND ext_id = ?');
    let steamTitles = null;
    const current = this.accountLease(account.id);
    const live = this.lease(account.id, current);
    return {
      http: async (url, opts, cfg = {}) => {
        if (!live()) throw new Error('Account changed during sync');
        // A request already sent still counts, and a rotating sign-in
        // must finish even if the library was restored during the request.
        const result = await httpJson(url, opts, { ...cfg, onResult: (r) => { if (current()) this.recordCall(account.id, r, counters); } });
        if (!current()) throw new Error('Account changed during sync');
        return result;
      },
      getEntry: (ext) => live() ? getEntry.get(account.id, String(ext)) : undefined,
      // what Vestigo itself reported to this service (services/reporting.js), so it isn't read back as new play
      reported: (target) => new Set(this.db.prepare('SELECT sig FROM reports_sent WHERE target IN (?, ?)').all(target, `${target}:trying`).map((r) => r.sig)),
      // our own count for this hour, tightened by what the API itself reports (it also counts
      // calls made elsewhere with the same key)
      remainingBudget: (limit) => {
        if (!live() || this.blockedUntil(account.id) > Date.now()) return 0;
        const own = limit - this.usage(account.id).calls;
        const q = this.quota.get(account.id);
        // a reported count is trusted until its reset (or, when the API names none, for the clock
        // hour it was seen in - quotas are counted per clock hour, like our own count)
        const fresh = q && q.remaining != null && (q.resetAt ? q.resetAt > Date.now() : Math.floor(q.at / HOUR) === Math.floor(Date.now() / HOUR));
        return fresh ? Math.min(own, q.remaining) : own;
      },
      warn: (m) => { warnings?.push(m); this.log.warn(m, { account: `${account.platform}/${account.name}` }); },
      stopped: () => this.stopping || !live() || (optional && this.holdExtras(account)),
      // the iOS app in the background: a refresh has seconds, so a sync reads only a little and saves it
      background: () => this.presencePaused,
      // how long that refresh still has, when the app said (Infinity: no limit)
      leftMs: () => this.presencePaused && this.refreshEnds != null ? this.refreshEnds - Date.now() : Infinity,
      // the iOS app at all (foreground included): reads are kept short, since iOS can suspend the app any moment
      onDevice: () => this.onDevice,
      // is another account of this platform connected too?
      several: () => live() && !!this.db.prepare('SELECT 1 FROM accounts WHERE platform = ? AND id != ? LIMIT 1').get(account.platform, account.id),
      pendingSensorPlays: () => live() ? pendingSensorPlays(this.db, Date.now()) : [],
      // is this game in another of your accounts that reads it from where it was played?
      elsewhere: (title, platforms = AT_THE_SOURCE) => !!(live() && this.db.prepare(`SELECT 1 FROM games g JOIN entries e ON e.game_id = g.id
        WHERE g.norm_title = ? AND e.excluded = 0 AND e.account_id IS NOT NULL AND e.account_id != ? AND e.platform IN (SELECT value FROM json_each(?)) LIMIT 1`).get(normalizeTitle(title), account.id, JSON.stringify(platforms))),
      onSteam: (title, gameId) => {
        if (!live()) return false;
        steamTitles ??= steamLaunches(this.db);
        return steamTitles(title, gameId) != null;
      },
      // Sony rotates refresh tokens. On a foreground return multiple tasks
      // can request the same renewal before any of them sees the new state.
      renewSignIn: (renew) => {
        if (!live()) return Promise.reject(new Error('Account changed during sign-in'));
        const active = this.renewing.get(account.id);
        if (active) return active;
        const job = renew().finally(() => {
          if (this.renewing.get(account.id) === job) this.renewing.delete(account.id);
        });
        this.renewing.set(account.id, job);
        return job;
      },
      // fields stored right away, whatever happens to the rest of the run (renewed sign-in tokens)
      keepState: (fields) => {
        if (!current() || !fields || typeof fields !== 'object') return;
        try { this.db.prepare("UPDATE accounts SET state = json_patch(COALESCE(NULLIF(state, ''), '{}'), ?) WHERE id = ?").run(JSON.stringify(fields), account.id); } catch (e) { this.log.warn(`Could not store renewed sign-in for ${account.platform}/${account.name}: ${e.message}`); }
      },
      // achievements already stored for an entry (providers skip details they have)
      knownAchievements: (entryId) => live() ? knownAchievements(this.db, entryId) : [],
      // ids of other played titles with stats, those whose achievements were read before first (steam.js showsAny)
      otherTitles: (entryIds, n) => live() ? this.db.prepare(`SELECT ext_id FROM entries WHERE account_id = ? AND ${PLAYED_SQL}
        AND id NOT IN (SELECT value FROM json_each(?)) AND json_valid(meta) AND json_extract(meta, '$.has_stats') = 1
        ORDER BY EXISTS (SELECT 1 FROM achievements a WHERE a.entry_id = entries.id) DESC, RANDOM() LIMIT ?`)
        .all(account.id, JSON.stringify(entryIds), n).map((r) => r.ext_id) : [],
      cache: this.platformCache,
      // sign-in links handed out (Nintendo's verifier), kept in private settings past a restart
      signIns: { get: () => live() ? this.settings.get('nintendo_sign_ins') || {} : {}, set: (v) => { if (live()) this.settings.set({ nintendo_sign_ins: v }); } },
    };
  }

  /** Fetch from the provider and apply. Concurrent calls for the same account share one run. */
  sync(accountId, trigger = 'manual') {
    if (this.running.has(accountId)) return this.running.get(accountId);
    const p = this._sync(accountId, trigger).finally(() => {
      if (this.running.get(accountId) === p) this.running.delete(accountId);
    });
    this.running.set(accountId, p);
    return p;
  }

  async _sync(accountId, trigger, pushedItems = null) {
    const stopped = () => Object.assign(new Error('Sync stopped during shutdown'), { status: 503, superseded: true });
    if (this.closed) throw stopped();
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
      let capped = false;
      let steamEchoes = []; let retired = 0; let dated = null;
      if (!items) {
        if (account.platform === 'xbox' && !account.state?.guesses_checked) askGuessedAgain(db, account);
        const res = await provider.fetchLibrary(account, this.ctxFor(account, { counters, warnings }));
        if (this.closed) throw stopped();
        items = res.items;
        state = res.state ?? state;
        info = res.info || null;
        if (res.complete === false) complete = false;
        capped = !!res.capped;
        steamEchoes = res.steamEchoes || [];
        dated = res.dated || null;
        if (res.warning) warnings.push(res.warning);
        if (!items) throw new Error('This account receives data through the API (POST /api/v1/accounts/:id/report)');
      }
      const now = Date.now();
      const warning = warnings.length ? warnings.join('; ').slice(0, 1000) : null;
      const stats = tx(db, () => {
        if (!live()) throw new Error('Account not found');
        if (account.platform === 'xbox' && state.xuid) {
          const current = this.account(account.id).state.xuid;
          if (current && String(current) !== String(state.xuid)) throw new Error('Xbox returned a different player. No games were changed.');
        }
        // A fresh token looks like another account until its first reply says who the player is
        // The first provider response can resolve different sign-ins to the
        // same player. Recheck before a single game or cursor is committed.
        if (!pushedItems) this.checkMemberSource?.({ ...account, state: { ...account.state, ...state } });
        const twin = pushedItems ? null : countedBy(db, { ...account, state: { ...account.state, ...state } });
        if (twin) throw new ProviderError(connectedTwice(provider, twin));
        // a list cut off at the platform's cap: titles it no longer shows were not removed
        if (capped) db.prepare('UPDATE entries SET missing_since = NULL WHERE account_id = ? AND missing_since IS NOT NULL').run(account.id);
        // Either account may have changed while the provider was waiting on the network.
        // Compare the incoming launch with fresh dates inside this write transaction.
        const retire = [];
        if (steamEchoes.length) {
          const steamAt = steamLaunches(db);
          const lookup = db.prepare('SELECT game_id, last_played_at FROM entries WHERE account_id = ? AND ext_id = ?');
          for (const item of steamEchoes) {
            const existing = lookup.get(account.id, item.extId);
            const latest = Math.max(existing?.last_played_at || 0, item.lastPlayedAt || 0);
            const covered = steamAt(item.title, existing?.game_id);
            if (covered != null && covered >= latest) {
              retire.push(item.extId);
            } else {
              // Keep or recover an Xbox-only launch. No minutes reading, estimated
              // session or takeover of a separately imported copy belongs to it.
              items.push({ ...item, lastPlayedAt: latest || null, noAdopt: true });
            }
          }
        }
        if (retire.length) {
          // Zero today does not mean empty. Keep corrections, historical readings
          // and every entry with its own play or achievement evidence.
          retired = db.prepare(`DELETE FROM entries WHERE account_id = ? AND platform = 'xbox'
            AND playtime_min = 0 AND baseline_min = 0 AND excluded = 0
            AND first_played_at IS NULL AND COALESCE(play_count, 0) = 0 AND last_session_at IS NULL
            AND hist = '{}'
            AND NOT EXISTS (SELECT 1 FROM snapshots WHERE entry_id = entries.id AND playtime_min <> 0)
            AND NOT EXISTS (SELECT 1 FROM sessions WHERE entry_id = entries.id)
            AND NOT EXISTS (SELECT 1 FROM achievements WHERE entry_id = entries.id)
            AND EXISTS (SELECT 1 FROM entries s JOIN accounts a ON a.id = s.account_id
              WHERE s.game_id = entries.game_id AND a.platform = 'steam' AND s.excluded = 0 AND s.missing_since IS NULL
                AND (entries.last_played_at IS NULL OR s.last_played_at >= entries.last_played_at))
            AND ext_id IN (SELECT value FROM json_each(?))`).run(account.id, JSON.stringify(retire)).changes;
          db.prepare('UPDATE entries SET missing_since = COALESCE(missing_since, ?) WHERE account_id = ? AND playtime_min = 0 AND ext_id IN (SELECT value FROM json_each(?))').run(now, account.id, JSON.stringify(retire));
        }
        // with the state fetched in this sync (e.g. the account creation date that bounds history)
        const s = applyItems(db, { ...account, state: { ...account.state, ...(state || {}) } }, items, { settings: this.settings.all(), now, syncId, initial, source: 'sync', complete });
        if (dated?.length) {
          const placed = placeDated(db, account, dated, { settings: this.settings.all(), now, syncId });
          if (placed.count) info = { ...(info || {}), history_dated_minutes: placed.minutes };
        }
        // learned last-played semantics (from presence) accumulate per account
        if (s.calibration.start || s.calibration.end) {
          const prevCal = state?.calibration?.last_played || account.state?.calibration?.last_played || { start: 0, end: 0 };
          state = { ...(state || {}), calibration: { ...(state?.calibration || {}), last_played: { start: prevCal.start + s.calibration.start, end: prevCal.end + s.calibration.end, updated_at: now } } };
        }
        if (retired) info = { ...(info || {}), steam_echoes_removed: retired };
        const details = { api: counters, warnings, info, history_minutes: s.history_minutes, estimated_minutes: s.estimated_minutes, exact_sessions: s.exact_sessions, late_minutes: s.late_minutes, removed: s.removed, calibration: s.calibration };
        unmemoized(db, db.prepare(`UPDATE syncs SET finished_at = ?, status = ?, games_seen = ?, games_changed = ?, games_new = ?, sessions_created = ?, minutes_added = ?, baseline_minutes = ?, error = ?, duration_ms = ?, details = ? WHERE id = ?`)
          .run(now, warning ? 'warning' : 'ok', s.games_seen, s.games_changed, s.games_new, s.sessions_created, s.minutes_added, s.history_minutes + s.baseline_minutes, warning, Date.now() - startedAt, JSON.stringify(details), syncId));
        // only what this sync changed, onto the latest stored state (presence polls, quota pauses,
        // cover lookups may have written to it while the sync was running); the state counts as a
        // change only when it is one (history dating reads it)
        const merged = JSON.stringify(mergeState(this.account(account.id).state, account.state, state || {}));
        db.prepare('UPDATE accounts SET state = ? WHERE id = ? AND state IS NOT ?').run(merged, account.id, merged);
        unmemoized(db, db.prepare('UPDATE accounts SET last_sync_at = ?, last_status = ?, last_error = ? WHERE id = ?')
          .run(now, warning ? 'warning' : 'ok', warning, account.id));
        return s;
      });
      nameAfterPlayer(db, account, state?.persona);
      this.refreshNext(account.id);
      this.presenceSessions(account.id, { fallbacks: items.filter((i) => i.unmeteredPlayAt).map((i) => ({ extId: String(i.extId), at: i.unmeteredPlayAt, prev: i.prevPlayedAt })) });
      // play this sync brought that ended before you marked a game Beaten, Completed or Dropped: the date it gave moves up
      restampStatusDates(db, { now: Date.now() });
      // play on a game on your wish list: bought and played, no wish any more
      fulfilWishes(db, { now: Date.now() });
      // once per account: sittings an earlier version recorded as two or three sessions (see joinSittings)
      if (!this.account(account.id)?.state?.sittings_joined) {
        const joined = joinSittings(db, account);
        db.prepare("UPDATE accounts SET state = json_set(COALESCE(NULLIF(state, ''), '{}'), '$.sittings_joined', 1) WHERE id = ?").run(account.id);
        if (joined) this.log.info(`${label}: ${joined} session${joined > 1 ? 's' : ''} joined to the sitting they were part of (a game out of sight for a moment used to end its session)`);
      }
      // a session this sync recorded may be the same play another account's presence already counted
      const doubled = dropDoubledPresence(db);
      if (doubled) this.log.info(`Removed ${doubled} presence session${doubled > 1 ? 's' : ''} another account already counts`);
      // or one a tracker told of first: a new game no account had yet
      const retold = dropRetold(db, account, stats.new_sessions.map((x) => x.id));
      if (retold) this.log.info(`Removed ${retold} session${retold > 1 ? 's' : ''} a tracker had told of before ${label}`);
      // ... or for months, before this account was linked
      const taken = takeRetold(db, this.account(account.id), startedAt, { settings: this.settings.all() });
      if (taken) this.log.info(`${label}: ${taken} game${taken > 1 ? 's' : ''} a tracker had already told of, counted once`);
      this.relearn();
      this.assume();
      const result = { sync_id: syncId, account_id: account.id, initial, ...stats, api_calls: counters.calls, duration_ms: Date.now() - startedAt };
      this.log.info(`${label}: ${stats.games_seen} games, ${stats.sessions_created} sessions (+${stats.minutes_added}m)${stats.history_minutes ? `, ${Math.round(stats.history_minutes / 60)}h history dated (${Math.round(stats.estimated_minutes / 60)}h charted)` : ''}${initial ? ' [initial import]' : ''} in ${result.duration_ms}ms, ${counters.calls} API calls`);
      this.notify(account, result, null);
      if (this.holdExtras(account)) return result;
      if (provider.enrich) this.enrich(account.id).catch((e) => this.log.error(`Enrichment failed for ${label}`, e));
      if (provider.wishlist) this.readWishlist(account.id).catch((e) => this.log.warn(`Wishlist not read for ${label}: ${e.message}`));
      if (provider.firstPlays) this.readFirstPlays(account.id).catch((e) => this.log.warn(`First played dates for ${label}: ${e.message}`));
      if (provider.monthlyHours) this.readMonths(account.id).catch((e) => this.log.warn(`Hours by month for ${label}: ${e.message}`));
      if (provider.resolveCovers) this.resolveCovers(account.id).catch((e) => this.log.warn(`Cover lookup failed for ${label}: ${e.message}`));
      return result;
    } catch (err) {
      if (this.closed) throw stopped();
      // the account was deleted while this sync ran: nothing of it is recorded (its ids may be
      // in use again)
      if (!live()) {
        if (this.account(accountId)) throw Object.assign(new Error('Sign-in changed during sync'), { status: 409, superseded: true });
        throw Object.assign(new Error('Account not found'), { status: 404, superseded: true });
      }
      const msg = String(fullDisk(err)?.message || err);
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
      if (err?.outOfTime) {
        // the phone's background refresh ended before the platform's list arrived: nothing is wrong
        // with the account, so it keeps its status and is tried at the next refresh, not backed off
        unmemoized(db, db.prepare("UPDATE syncs SET finished_at = ?, status = 'warning', error = ?, duration_ms = ?, details = ? WHERE id = ?")
          .run(Date.now(), 'Out of time in the background. Continues at the next check.', Date.now() - startedAt, JSON.stringify({ api: counters, warnings }), syncId));
        this.refreshNext(account.id);
        this.log.info(`${label}: out of time in the background`, { account_id: account.id, trigger });
        throw Object.assign(err, { syncId, status: 503, logged: true });
      }
      const status = err?.auth ? 'auth' : 'error';
      unmemoized(db, db.prepare("UPDATE syncs SET finished_at = ?, status = 'error', error = ?, duration_ms = ?, details = ? WHERE id = ?")
        .run(Date.now(), msg, Date.now() - startedAt, JSON.stringify({ api: counters, warnings, auth: !!err?.auth, stack: err?.stack?.split('\n').slice(0, 6).join('\n') }), syncId));
      unmemoized(db, db.prepare('UPDATE accounts SET last_status = ?, last_error = ? WHERE id = ?').run(status === 'auth' ? 'error' : 'error', err?.auth ? `${msg} - update the credentials for this account` : msg, account.id));
      this.log.error(`${label} failed: ${msg}`, { account_id: account.id, trigger, auth: !!err?.auth, api_calls: counters.calls, ...(err?.auth || err?.name === 'ProviderError' ? {} : { error: err }) });
      // the same failure as last time is no news: one message when it starts, not one per retry
      const prev = db.prepare("SELECT status, error FROM syncs WHERE account_id = ? AND id < ? AND finished_at IS NOT NULL AND COALESCE(error, '') != ? ORDER BY id DESC LIMIT 1").get(account.id, syncId, INTERRUPTED);
      if (!(prev?.status === 'error' && prev.error === msg)) this.notify(account, null, msg);
      throw Object.assign(err instanceof Error ? err : new Error(msg), { syncId, status: err instanceof HttpError ? err.status : 502, logged: true });
    }
  }

  /** Data pushed by an external reporter (custom accounts or any account). */
  report(accountId, items) {
    if (this.running.has(accountId)) throw Object.assign(new Error('A sync is already running for this account'), { status: 409 });
    const p = this._sync(accountId, 'api', items).finally(() => {
      if (this.running.get(accountId) === p) this.running.delete(accountId);
    });
    // note: API reports may cover only part of a library, so they never mark titles as removed
    this.running.set(accountId, p);
    return p;
  }

  /** A reporter looked again and nothing had changed: the next play began after this look. No line in the history. */
  noNews(accountId, now = Date.now()) {
    if (this.running.has(accountId)) return;
    unmemoized(this.db, this.db.prepare('UPDATE entries SET last_synced_at = ? WHERE account_id = ?').run(now, accountId));
    unmemoized(this.db, this.db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(now, accountId));
  }

  // ---------- enrichment (background): date history with achievement times, release dates ----------
  enrich(accountId, opts) {
    if (this.enriching.has(accountId)) return this.enriching.get(accountId);
    const p = this._enrich(accountId, opts).finally(() => {
      if (this.enriching.get(accountId) === p) this.enriching.delete(accountId);
    });
    this.enriching.set(accountId, p);
    return p;
  }

  // Use the short iOS refresh window for playtime. Existing maintenance
  // resumes after the phone is active, including after a cold restart.
  holdExtras(account) {
    if (this.onDevice && this.presencePaused && account.platform === 'xbox') {
      this.deferredMaintenance = this.maintenance;
      return true;
    }
    if (this.waitingForSignIn(account)) return true;
    if (!this.onDevice || !this.presencePaused || !['steam', 'psn', 'retroachievements', 'romm', 'lichess', 'guildwars2', 'questarr', 'chesscom', 'activitywatch', 'gamescrobbler', 'tetrio', 'drop', 'gaseous', 'onlinego', 'homeassistant', 'rescuetime', 'zaparoo', 'muos', 'lishogi', 'tachi', 'itch'].includes(account.platform)) return false;
    this.deferredMaintenance = this.maintenance;
    return true;
  }

  async _enrich(accountId, { limit } = {}) {
    if (this.closed) return null;
    const account = this.account(accountId);
    const provider = providers[account?.platform];
    if (!account || !provider?.enrich || this.holdExtras(account)) return null;
    // Hours first: while the import still has titles waiting for budget (deferred by the hour,
    // or by the phone's short reads), reading achievements would spend the requests the next
    // sync needs (a live phone spent 40 of its hour on achievements between two imports, Dec 18
    // 2026). The sync that finishes the import starts the enrichment again.
    if (account.state?.deferred_titles?.length) {
      const left = this.db.prepare('SELECT COUNT(*) n FROM entries WHERE account_id = ? AND baseline_min > 0 AND enriched_at IS NULL').get(accountId).n;
      return { updated: 0, anchored: 0, remaining: left, held: 'import' };
    }
    // A run's replies are saved together at its end. Steam paces a title at ~2 s (the store's limit),
    // so 300 titles took 10 minutes: on a phone the app was suspended first, nothing was kept, and
    // the next run asked the same titles again (1,482 calls, no achievements). On the phone, small
    // runs, each saved, then the next 5 s later. Xbox asked for up to 105 titles a run, about two
    // minutes: a phone opened for less than that read none of 493 in nine days (Dec 28 2026).
    limit ??= (this.onDevice && DEVICE_ENRICH[account.platform]) || 300;
    const entries = this.db.prepare('SELECT * FROM entries WHERE account_id = ? AND baseline_min > 0 AND enriched_at IS NULL ORDER BY baseline_min DESC LIMIT ?').all(accountId, limit);
    const live = this.lease(accountId);
    let out = { updated: 0, anchored: 0, remaining: 0 };
    let progressed = 0;
    try {
      if (entries.length) {
        const counters = { calls: 0, errors: 0, rate_limited: 0, ms: 0, hosts: {} };
        const t0 = Date.now();
        const { updates: replies, state } = await provider.enrich(account, entries, this.ctxFor(account, { counters, optional: true }));
        if (!live()) return null; // the account was deleted meanwhile
        const updates = this.stillThere(account.id, entries, replies);
        const counts = this.countsAsTry(account.id, updates);
        let anchored = 0;
        tx(this.db, () => {
          // refreshed tokens (PSN) are kept
          if (state) this.db.prepare('UPDATE accounts SET state = ? WHERE id = ?').run(JSON.stringify({ ...this.account(accountId).state, ...state }), accountId);
          for (const u of updates) {
            mergeEvidence(this.db, u.entryId, { anchors: u.anchors?.length ? u.anchors : undefined, release_at: u.release_at, early_at: u.early_at, release_v: u.releases ? RELEASE_VERSION : undefined });
            if (u.anchors?.length) anchored++;
            // a title that keeps failing is given up after 3 attempts (no endless retry loop); one
            // the budget cut short (resume: read on from there) is no failed attempt
            const tries = u.done ? 0 : (this.enrichTries.get(u.entryId) || 0) + (u.resume || !counts ? 0 : 1);
            if (u.done || tries >= 3) { this.db.prepare('UPDATE entries SET enriched_at = ? WHERE id = ?').run(Date.now(), u.entryId); this.enrichTries.delete(u.entryId); } else this.enrichTries.set(u.entryId, tries);
            if (u.done || tries >= 3 || u.resume) progressed++;
            // the same replies carry the achievements themselves (given up along with the title)
            this.readAchievements(u, t0, { giveUp: !u.done && tries >= 3, counts });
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
      if (provider.achievements && !this.stopping && live() && !this.holdExtras(account)) {
        try {
          out.achievements = await this.refreshAchievements(account, { backfill: !out.remaining });
        } catch (err) {
          if (!live()) return null;
          this.log.warn(`Reading achievements of ${account.platform}/${account.name} failed: ${err.message}`, { account_id: accountId });
        }
        if (!live()) return null;
      }
      // more to do? continue later within rate limits
      let delay = out.remaining && progressed ? (account.platform === 'xbox' && !this.onDevice ? HOUR / 2 : account.platform === 'psn' ? 15 * MIN : 5000) : null;
      // the hour's requests are spent: a run before the next hour reads nothing, and one that reads
      // nothing is not followed by another
      if (out.remaining && account.platform === 'xbox' && this.xboxHourSpent(account)) delay = nextHour();
      if (out.achievements?.retry_in != null) delay = Math.min(delay ?? Infinity, out.achievements.retry_in);
      if (delay != null && !this.stopping) setTimeout(() => {
        if (this.stopping || !live()) return;
        const current = this.account(accountId);
        if (!current?.enabled || this.manualOnly(current)) return;
        this.enrich(accountId).catch((e) => this.log.error('Enrichment failed', e));
      }, delay).unref?.();
      return out;
    } catch (err) {
      if (!live()) return null;
      this.log.error(`Enrichment of ${account.platform}/${account.name} failed: ${err.message}`, err);
      throw err;
    }
  }

  /** Is only the part of the hour's Xbox requests left that is kept for syncs (30%)? */
  xboxHourSpent(account) {
    const limit = providers.xbox.hourlyLimit(account);
    return this.ctxFor(account).remainingBudget(limit) <= Math.ceil(limit * 0.3);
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

  /**
   * Is a failed read held against its title (given up after three)? Not while the platform answers for no
   * title at all: three syncs during an outage gave up a whole library, and its history was never dated by
   * its achievements. Such runs count as one attempt in AWAY_EVERY, so titles that can never be read
   * still come to an end. away (on an update): the platform did not answer (http.js noAnswer);
   * 'all': it turns every request away.
   */
  countsAsTry(accountId, updates) {
    // (hidden by the player's own privacy setting: never held against a title, and cheap to ask, steam.js)
    if (updates.some((u) => u.away === 'private')) return false;
    const all = updates.length >= 3 && updates.every((u) => u.away);
    if (!all && !updates.some((u) => u.away === 'all')) return true;
    const last = this.awayAt.get(accountId); const now = Date.now();
    if (last != null && now >= last && now - last < AWAY_EVERY) return false;
    this.awayAt.set(accountId, now);
    return true;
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
  readAchievements(u, at, { giveUp = false, counts = true } = {}) {
    const db = this.db;
    const read = u.achievements !== undefined && u.done !== false && !u.partial;
    // a full list (not only its last pages) drops what an import listed that the platform does not
    if (Array.isArray(u.achievements)) storeAchievements(db, u.entryId, u.achievements, { complete: read && u.whole !== false });
    if (u.total !== undefined && (read || u.total != null)) db.prepare('UPDATE entries SET ach_total = ? WHERE id = ?').run(amount(u.total), u.entryId);
    // what the platform calls the add-on groups of its list (PlayStation): kept with the copy
    if (u.groups && typeof u.groups === 'object' && !Array.isArray(u.groups)) {
      const named = Object.fromEntries(Object.entries(u.groups).filter(([, v]) => typeof v === 'string' && v.trim()).map(([k, v]) => [k, v.trim().slice(0, 200)]));
      const had = db.prepare("SELECT json_extract(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.trophy_groups') g FROM entries WHERE id = ?").get(u.entryId);
      let old = {};
      try { old = JSON.parse(had?.g || '{}') || {}; } catch { /* none */ }
      if (had && Object.entries(named).some(([k, v]) => old[k] !== v)) {
        db.prepare("UPDATE entries SET meta = json_patch(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, ?) WHERE id = ?").run(JSON.stringify({ trophy_groups: named }), u.entryId);
      }
    }
    if (u.resume && !read) return false;
    const tries = read ? 0 : (this.achTries.get(u.entryId) || 0) + (counts ? 1 : 0);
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
    if (this.closed) return null;
    const provider = providers[account.platform];
    if (!provider?.achievements) return null;
    const db = this.db;
    const pace = ACH_PACE[account.platform] || ACH_PACE.steam;
    if (account.platform === 'xbox' && !(account.state?.ach_fix >= XBOX_ACH_FIX)) this.rereadShortXbox(account);
    if (account.platform === 'steam' && account.state?.ach_private === undefined) this.rereadHiddenSteam(account);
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
    const hourLeft = () => {
      const h = this.achHour.get(account.id);
      return Math.max(0, Math.ceil(provider.hourlyLimit(account) * pace.hourlyShare) - (h?.hour === hour ? h.calls : 0));
    };
    if (pace.hourlyShare) share = Math.min(share, hourLeft());
    // (the phone: small runs, each saved, like enrichment's)
    const small = this.onDevice && account.platform === 'xbox';
    if (small) share = Math.min(share, DEVICE_XBOX_ENRICH);
    const back = backfill && share > 0 ? db.prepare(`SELECT * FROM entries WHERE account_id = ? AND ach_v < ? AND ${PLAYED_SQL} AND NOT ${HISTORY_PENDING_SQL} AND NOT ${PLAYED_SINCE_SQL}
      ORDER BY COALESCE(last_session_at, last_played_at, 0) DESC, id LIMIT ?`).all(account.id, ACH_VERSION, share) : [];
    const counters = { calls: 0, errors: 0, rate_limited: 0, ms: 0, hosts: {} };
    const ctx = this.ctxFor(account, { counters, optional: true });
    let read = 0; let backfilled = 0; let tried = 0; let resumed = 0;
    if (played.length || back.length) {
      const live = this.lease(account.id);
      const isBack = new Set(back.map((e) => e.id));
      const { updates: replies = [], state } = await provider.achievements(account, [...played, ...back], ctx, { maxCalls: pace.calls });
      if (!live()) return null; // the account was deleted meanwhile
      if (account.state?.ach_private && state?.ach_private === 0) {
        // Steam shows them again: every title's history is dated with them, which reads them too
        db.prepare('UPDATE entries SET enriched_at = NULL WHERE account_id = ? AND baseline_min > 0').run(account.id);
        this.log.info(`${account.platform}/${account.name} shows its achievements again: reading them`);
      }
      const updates = this.stillThere(account.id, [...played, ...back], replies);
      const counts = this.countsAsTry(account.id, updates);
      tx(db, () => {
        if (state) db.prepare('UPDATE accounts SET state = ? WHERE id = ?').run(JSON.stringify({ ...this.account(account.id).state, ...state }), account.id);
        for (const u of updates) {
          const ok = this.readAchievements(u, t0, { counts });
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
        const held = share <= 0 || this.xboxHourSpent(account);
        if (small && progressed && !held && hourLeft() > 0) retryIn = 5000;
        else if (progressed || held) retryIn = (hour + 1) * HOUR + 2 * MIN - Date.now();
      } else if (progressed) retryIn = pace.every;
    }
    return { read, backfilled, pending: left.pending, played_since: left.due, api_calls: counters.calls, retry_in: retryIn };
  }

  /**
   * Once per Steam account (state.ach_private, not set yet): a private "Game details" used to be stored as
   * "no achievements" for every title. A library where no title has any is asked again: if Steam still
   * refuses, that is remembered; if it answers, its history is dated with them.
   */
  rereadHiddenSteam(account) {
    const db = this.db;
    const n = db.prepare(`SELECT COUNT(*) n FROM entries WHERE account_id = ? AND ach_v > 0 AND ${PLAYED_SQL}
      AND json_valid(meta) AND json_extract(meta, '$.has_stats') = 1`).get(account.id).n;
    const some = db.prepare('SELECT 1 FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.account_id = ? LIMIT 1').get(account.id);
    if (!n && !some) return; // nothing was read yet
    const hidden = !some && n >= PRIVATE_AFTER ? Date.now() : 0;
    account.state = { ...account.state, ach_private: hidden };
    tx(db, () => {
      db.prepare('UPDATE accounts SET state = ? WHERE id = ?').run(JSON.stringify({ ...this.account(account.id).state, ach_private: hidden }), account.id);
      if (hidden) db.prepare("UPDATE entries SET ach_v = 0 WHERE account_id = ? AND ach_v > 0 AND json_valid(meta) AND json_extract(meta, '$.has_stats') = 1").run(account.id);
    });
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
    for (const a of this.db.prepare('SELECT id, platform, schedule FROM accounts WHERE enabled = 1 AND last_sync_at IS NOT NULL').all()) {
      if (!providers[a.platform]?.achievements || this.blockedUntil(a.id) > Date.now()) continue;
      if (this.manualOnly(parseAccount(a))) continue;
      const due = this.db.prepare(`SELECT 1 FROM entries WHERE account_id = ? AND ${PLAYED_SQL} AND (ach_v < ? OR ${PLAYED_SINCE_SQL}) LIMIT 1`).get(a.id, ACH_VERSION);
      if (due) this.enrich(a.id).catch((e) => this.log.warn(`Reading achievements failed: ${e.message}`));
    }
  }

  /** What on the account's wishlist is still to come (upcoming.js), read after a sync, twice a day at most. */
  async readWishlist(accountId, { now = Date.now() } = {}) {
    if (this.closed) return null;
    const account = this.account(accountId);
    const provider = providers[account?.platform];
    const steamid = account?.state.steamid64;
    if (!provider?.wishlist || !steamid || this.holdExtras(account)) return null;
    const had = account.state.wishlist;
    if (had?.steamid === steamid && now - had.at < 12 * HOUR && now >= had.at) return null;
    // refused or cut off: not again with every sync
    const failed = this.wishlistFailed?.get(accountId);
    if (failed != null && now - failed < HOUR && now >= failed) return null;
    const live = this.lease(accountId);
    const got = await provider.wishlist(account, this.ctxFor(account, { counters: { calls: 0, errors: 0, rate_limited: 0, ms: 0, hosts: {} }, optional: true }), { now })
      .catch((e) => { (this.wishlistFailed ??= new Map()).set(accountId, now); throw e; });
    if (!got || !live()) return null;
    const state = { ...this.account(accountId).state, wishlist: { steamid, at: now, ...got } };
    // (nothing kept in memory reads it)
    unmemoized(this.db, this.db.prepare('UPDATE accounts SET state = ? WHERE id = ?').run(JSON.stringify(state), accountId));
    return got;
  }

  /**
   * Titles whose release was read before early access was (RELEASE_VERSION): asked once more, 100 at a
   * time, and dated again where play could have begun earlier than was thought.
   */
  async rereadReleases(accountId) {
    if (this.closed) return null;
    const account = this.account(accountId);
    const provider = providers[account?.platform];
    if (!provider?.releases || this.holdExtras(account)) return null;
    const live = this.lease(accountId);
    const todo = this.db.prepare(`SELECT id, ext_id FROM entries WHERE account_id = ? AND enriched_at IS NOT NULL
      AND COALESCE(json_extract(hist, '$.release_v'), 0) < ? ORDER BY id`).all(accountId, RELEASE_VERSION);
    let redated = 0;
    for (let i = 0; i < todo.length; i += 100) {
      const asked = todo.slice(i, i + 100);
      const ctx = this.ctxFor(account, { counters: { calls: 0, errors: 0, rate_limited: 0, ms: 0, hosts: {} }, optional: true });
      const dates = await provider.releases(asked.map((e) => e.ext_id), ctx);
      if (!live() || ctx.stopped?.()) return null; // (what was not saved is asked again next time)
      const found = this.stillThere(accountId, asked, asked.map((e) => ({ entryId: e.id, ...dates.get(String(e.ext_id)) })));
      const earlier = found.filter((u) => u.early_at !== undefined).map((u) => u.entryId);
      tx(this.db, () => {
        for (const u of found) {
          const had = this.db.prepare("SELECT json_extract(hist, '$.release_at') r FROM entries WHERE id = ?").get(u.entryId).r;
          mergeEvidence(this.db, u.entryId, { release_at: had == null ? u.release_at : undefined, early_at: u.early_at, release_v: RELEASE_VERSION });
        }
        flushRollups(this.db);
        reinferMany(this.db, earlier, { account, settings: this.settings.all() });
        flushRollups(this.db);
      });
      redated += earlier.length;
    }
    if (redated) this.log.info(`Dated ${redated} ${account.platform} titles again from the start of their early access`);
    return { checked: todo.length, redated };
  }

  /**
   * When each title was first played, from a platform that says so only on the side (Steam's is
   * undocumented, so nothing depends on it). Kept only when the list is this account's own: most of the
   * games in both must have been last played at the very same second. Asked once a week while that
   * holds, and once a month otherwise. Hours from before tracking are then dated from that day on.
   */
  async readFirstPlays(accountId, { now = Date.now() } = {}) {
    if (this.closed) return null;
    const account = this.account(accountId);
    const provider = providers[account?.platform];
    if (!provider?.firstPlays || this.onDevice || this.holdExtras(account)) return null;
    const had = account.state.first_plays;
    if (had && now >= had.at && now - had.at < (had.ok ? 7 : 30) * DAY) return null;
    const live = this.lease(accountId);
    const ctx = this.ctxFor(account, { counters: { calls: 0, errors: 0, rate_limited: 0, ms: 0, hosts: {} }, optional: true });
    let said = null;
    try { said = await provider.firstPlays(account, ctx); } catch (e) { this.log.info(`${provider.label} did not say when games were first played: ${e.message}`); }
    if (!live() || ctx.stopped?.()) return null;
    const mine = this.db.prepare('SELECT id, ext_id, last_played_at, first_played_at, baseline_min, hist FROM entries WHERE account_id = ? AND last_played_at IS NOT NULL').all(accountId)
      .filter((e) => said?.get(e.ext_id)?.last);
    const same = mine.filter((e) => said.get(e.ext_id).last === e.last_played_at);
    const ok = same.length > 0 && same.length * 2 > mine.length;
    const redate = [];
    tx(this.db, () => {
      const put = this.db.prepare('UPDATE entries SET first_played_at = ? WHERE id = ?');
      for (const e of ok ? mine : []) {
        const { first, last } = said.get(e.ext_id);
        if (!first || first < EARLIEST || first > Math.min(last, now)) continue;
        const h = JSON.parse(e.hist || '{}');
        // (an unlock before it is play too: the list can start later than the play did)
        const at = Math.min(first, h.first_played_at ?? Infinity, ...(h.anchors || []).slice(0, 1));
        if (!(e.first_played_at <= at) || e.first_played_at == null) put.run(at, e.id);
        if (e.baseline_min > 0 && h.first_played_at !== at && !(h.tracking_start && at > h.tracking_start)) { mergeEvidence(this.db, e.id, { first_played_at: at }); redate.push(e.id); }
      }
      flushRollups(this.db);
      reinferMany(this.db, redate, { account, settings: this.settings.all() });
      flushRollups(this.db);
      unmemoized(this.db, this.db.prepare("UPDATE accounts SET state = json_patch(COALESCE(NULLIF(state, ''), '{}'), ?) WHERE id = ?").run(JSON.stringify({ first_plays: { at: now, ok } }), accountId));
    });
    if (redate.length) this.log.info(`Dated ${redate.length} ${account.platform} titles from the day they were first played`);
    return { ok, redated: redate.length };
  }

  /**
   * How long each title was played in each month, from a platform that keeps it for whole years (Steam's
   * Year in Review, which is undocumented, so nothing depends on it). History from before tracking is
   * placed in those months instead of being estimated over years; totals stay as they are. A finished
   * year is read once, or once a month while there is none. The current one comes out in December and is
   * read weekly from then on.
   */
  async readMonths(accountId, { now = Date.now() } = {}) {
    if (this.closed) return null;
    const account = this.account(accountId);
    const provider = providers[account?.platform];
    if (!provider?.monthlyHours || this.onDevice || this.holdExtras(account)) return null;
    const read = { ...account.state.months_read }; // { year: { at, ok } }
    const today = new Date(now); const latest = today.getFullYear();
    const due = [];
    for (let y = provider.monthsSince; y <= latest; y++) {
      const had = read[y]; const over = new Date(y + 1, 0, 2).getTime();
      if (y === latest && today.getMonth() < 11) continue;
      if (had?.ok && had.at >= over) continue;
      if (!had || now < had.at || now - had.at >= (had.ok ? 7 : 30) * DAY || (had.ok && now >= over)) due.push(y);
    }
    if (!due.length || this.readingMonths?.has(accountId)) return null;
    (this.readingMonths ||= new Set()).add(accountId);
    try {
      const live = this.lease(accountId);
      const ctx = this.ctxFor(account, { counters: { calls: 0, errors: 0, rate_limited: 0, ms: 0, hosts: {} }, optional: true });
      const found = new Map();
      for (const y of due) {
        let said = null;
        try { said = await provider.monthlyHours(account, ctx, y); } catch (e) {
          this.log.info(`${provider.label} did not say how long games were played each month of ${y}: ${e.message}`);
          if (e.rateLimited || e.outOfTime) break;
        }
        if (!live() || ctx.stopped?.()) return null;
        // (a year read before and not answered for now keeps what it said)
        read[y] = said?.size ? { at: now, ok: true } : { at: now, ok: false, ...(read[y]?.ok ? { ok: true } : {}) };
        if (said?.size) found.set(y, said);
      }
      const years = Object.keys(read).filter((y) => read[y].ok).map(Number).sort((a, b) => a - b);
      // (a year it has nothing for may hold play: the record begins after the last of those)
      const first = years.findLast((y) => !years.includes(y - 1));
      const from = years.length ? new Date(first, 0, 1).getTime() : null;
      // where the record ends: a year read before it was over lacks its last weeks
      const end = years.at(-1);
      const to = years.length ? (read[end].at >= new Date(end + 1, 0, 2).getTime() ? new Date(end + 1, 0, 1).getTime() : new Date(end, 11, 1).getTime()) : null;
      const redate = [];
      tx(this.db, () => {
        if (from != null) for (const e of this.db.prepare('SELECT id, ext_id, baseline_min, hist FROM entries WHERE account_id = ?').all(accountId)) {
          const h = JSON.parse(e.hist || '{}');
          const months = { ...h.months };
          for (const [y, said] of found) {
            for (const k of Object.keys(months)) if (k.startsWith(`${y}-`)) delete months[k];
            Object.assign(months, said.get(e.ext_id));
          }
          const sorted = Object.fromEntries(Object.entries(months).sort(([a], [b]) => (a < b ? -1 : 1)));
          if (!Object.keys(sorted).length && !h.months) continue;
          if (JSON.stringify(sorted) === JSON.stringify(h.months) && h.months_from === from && h.months_to === to) continue;
          mergeEvidence(this.db, e.id, { months: sorted, months_from: from, months_to: to });
          if (e.baseline_min > 0) redate.push(e.id);
        }
        flushRollups(this.db);
        reinferMany(this.db, redate, { account, settings: this.settings.all() });
        flushRollups(this.db);
        unmemoized(this.db, this.db.prepare("UPDATE accounts SET state = json_patch(COALESCE(NULLIF(state, ''), '{}'), ?) WHERE id = ?").run(JSON.stringify({ months_read: read }), accountId));
      });
      if (redate.length) this.log.info(`Dated ${redate.length} ${account.platform} titles by the months they were played in`);
      return { years: [...found.keys()], redated: redate.length };
    } finally { this.readingMonths.delete(accountId); }
  }

  /** Fix cover art for titles whose art isn't at the platform's classic path (Steam). */
  async resolveCovers(accountId) {
    if (this.closed) return null;
    const account = this.account(accountId);
    const provider = providers[account?.platform];
    if (!provider?.resolveCovers || this.holdExtras(account)) return null;
    const done = new Set(account.state.cover_checked || []);
    const todo = this.db.prepare('SELECT ext_id FROM entries WHERE account_id = ?').all(accountId).map((r) => r.ext_id).filter((id) => !done.has(Number(id)));
    if (!todo.length) return { updated: 0 };
    const counters = { calls: 0, errors: 0, rate_limited: 0, ms: 0, hosts: {} };
    const live = this.lease(accountId);
    const { covers, checked } = await provider.resolveCovers(account, todo, this.ctxFor(account, { counters, optional: true }));
    if (!live()) return null; // the account was deleted meanwhile
    // Cancellation or a failed first request changed nothing. In particular,
    // do not evict cached answers or mark those titles as checked.
    if (!checked.length) return { updated: 0, remaining: todo.length };
    let updated = 0;
    tx(this.db, () => {
      const fresh = this.account(accountId).state;
      const state = { ...fresh, covers: { ...(fresh.covers || {}), ...covers }, cover_checked: [...new Set([...(fresh.cover_checked || []), ...checked.map(Number)])] };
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
    if (todo.length > checked.length && checked.length && !this.stopping) setTimeout(() => {
      if (this.stopping || !live()) return;
      const current = this.account(accountId);
      if (!current?.enabled || this.manualOnly(current)) return;
      background(this.resolveCovers(accountId), this.log, 'Cover lookup');
    }, 60_000).unref?.();
    return { updated, remaining: todo.length - checked.length };
  }

  // ---------- presence ("currently playing") ----------
  presenceEnabled(account) {
    const p = providers[account.platform];
    return account.enabled && !this.waitingForSignIn(account) && (p?.presence || p?.push) && account.config.presence !== 'off' && !this.manualOnly(account) && !countedBy(this.db, account);
  }

  // An automation may report the current state while this account's
  // older platform poll is still waiting. Only supersede it on success.
  pushPresence(account, playing, intervalSec) {
    const result = this.applyPresence(account, playing, { intervalSec });
    const pending = this.presencePolls.get(account.id);
    if (pending) pending.superseded = true;
    return result;
  }

  /**
   * What an account says is being played, with what the helper on a PC saw: its games are added, and one it
   * saw end is left out while the account still calls it running. A console's play is never touched.
   */
  withPc(account, polled, now = Date.now()) {
    const pc = this.pcNow?.(account, now);
    if (!pc) return polled;
    const on = new Set(pc.on.map((p) => String(p.extId))); const over = new Set(pc.ended);
    return [...polled.filter((p) => on.has(String(p.extId)) || !over.has(String(p.extId)) || (account.platform === 'xbox' && !PC_DEVICE.test(p.device || ''))),
      ...pc.on.filter((p) => !polled.some((x) => String(x.extId) === String(p.extId)))];
  }

  /** A PC's helper saw one of this account's games start, run or end. */
  seenOnPc(account, now = Date.now()) {
    const intervalSec = providers[account.platform].profile.presence.interval_sec;
    const last = this.presenceState.get(account.id)?.playing;
    return this.applyPresence(account, this.withPc(account, last && now - last.at < intervalSec * 3000 ? last.list : [], now), { intervalSec, now });
  }

  /** Update presence spans from a list of currently-playing titles. Closing a span schedules a sync. */
  applyPresence(account, playing, { intervalSec = 120, now = Date.now() } = {}) {
    const db = this.db;
    const prev = this.presenceState.get(account.id) || {};
    const open = db.prepare('SELECT * FROM presence WHERE account_id = ? AND ended_at IS NULL').all(account.id);
    // The same account can report a title on several devices in one poll.
    // Track it once. A console sighting is stronger than a possible PC echo.
    const titles = new Map();
    for (const p of playing) {
      const key = String(p.extId);
      const old = titles.get(key);
      if (!old || (account.platform === 'xbox' && PC_DEVICE.test(old.device) && p.device && !PC_DEVICE.test(p.device))) titles.set(key, p);
    }
    const half = (intervalSec * 1000) / 2;
    let closed = 0;
    // a span not seen for hours (a restart, an outage, polls paused for the API budget) ends where
    // it was last seen: what happened in the gap is unknown, so it is not claimed
    const gap = lapseAfter(intervalSec);
    // An Xbox game can move between PC and console without an empty
    // poll in between. The PC span may have been a Steam echo.
    const switched = (s) => {
      const device = titles.get(s.ext_id)?.device;
      return account.platform === 'xbox' && device && s.device && PC_DEVICE.test(s.device) !== PC_DEVICE.test(device);
    };
    const lapsed = new Set(open.filter((s) => s.started_at > now || now - s.last_seen_at > gap || switched(s)).map((s) => s.id));
    // how soon after leaving a title can be rejoined (0: never - the platform writes its total when
    // the game closes, so leaving and coming back are two plays there)
    const rejoin = modelFor(providers[account.platform], account).countsInProgress() ? Math.max(REJOIN_MIN, 3 * intervalSec * 1000) : 0;
    tx(db, () => {
      for (const s of open) {
        if (titles.has(s.ext_id) && !lapsed.has(s.id)) unmemoized(db, db.prepare('UPDATE presence SET last_seen_at = ? WHERE id = ?').run(Math.max(now, s.started_at), s.id));
        else {
          // (never before it began: a clock set back - a server finding the right time after it started - would end it earlier)
          db.prepare('UPDATE presence SET ended_at = ? WHERE id = ?').run(Math.max(s.started_at, Math.min(now, s.last_seen_at + half)), s.id);
          if (s.session_id !== 0) closed++; // (an echo ending is not play ending)
        }
      }
      for (const p of titles.values()) {
        if (open.some((s) => s.ext_id === String(p.extId) && !lapsed.has(s.id))) continue;
        // Back within a few polls of leaving (the console's Home screen, a poll that missed it): on a
        // platform whose counter runs while the game does, it was never put down. The span goes on
        // as one sitting instead of a second session beside a hole of five minutes - unless another
        // game was played in between, or the title has no counter (its span is its session already).
        const back = rejoin ? db.prepare('SELECT * FROM presence WHERE account_id = ? AND ext_id = ? AND ended_at <= ? ORDER BY ended_at DESC LIMIT 1').get(account.id, String(p.extId), now) : null;
        if (back && back.ended_at > (account.state?.presence_resumed_at ?? -Infinity)
          && back.session_id !== 0 && !lapsed.has(back.id) && now - back.ended_at <= rejoin && !account.state?.unmetered?.[back.ext_id]
          && !db.prepare('SELECT 1 FROM presence WHERE account_id = ? AND ext_id != ? AND COALESCE(ended_at, last_seen_at) > ? LIMIT 1').get(account.id, back.ext_id, back.ended_at)) {
          db.prepare('UPDATE presence SET ended_at = NULL, last_seen_at = ? WHERE id = ?').run(now, back.id);
          this.plog.info(`${account.platform}/${account.name} is back in ${p.title || p.extId}: the same session goes on`);
          continue;
        }
        const start = prev.lastPoll && prev.lastPoll <= now && now - prev.lastPoll < intervalSec * 3000 ? Math.round((prev.lastPoll + now) / 2) : now;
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
    if (!this.presencePaused) this.confirmedPresence?.add(account.id);
    try { this.onPresence?.(); } catch (e) { this.log.warn(`After-presence hook failed: ${e.message}`); }
    return { open: titles.size, closed };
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
        // Already marked live echoes are excluded by session_id above. A
        // later poll alone cannot prove a finished sitting was counted.
        if (minutes < minMin || playedElsewhere(db, entry, sp.started_at, sp.ended_at)) { db.prepare('UPDATE presence SET session_id = 0 WHERE id = ?').run(sp.id); continue; }
        const r = db.prepare(`INSERT INTO sessions(entry_id, sync_id, source, kind, minutes, window_start, window_end, started_at, ended_at, confidence, device, note, created_at)
          VALUES (?, NULL, 'presence', 'play', ?, ?, ?, ?, ?, 'exact', ?, ?, ?)`)
          .run(entry.id, minutes, sp.started_at, sp.ended_at, sp.started_at, sp.ended_at, sp.device || null, PRESENCE_NOTE, now);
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
            .run(entry.id, minutes, start, f.at, start, f.at, GUESS_NOTE, now);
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
    const earlier = db.prepare(`SELECT started_at, ended_at, device, session_id FROM presence WHERE account_id = ? AND ext_id = ? AND id != ?
      AND started_at < ? AND ended_at IS NOT NULL ORDER BY started_at DESC`).all(account.id, span.ext_id, span.id ?? -1, span.started_at);
    let from = span.started_at;
    for (const p of earlier) {
      if (!PC_DEVICE.test(p.device || '') || p.session_id !== 0) break;
      if (p.ended_at < from - ECHO_GAP) break;
      from = Math.min(from, p.started_at);
    }
    const entry = db.prepare(`SELECT e.game_id, e.title, e.excluded, g.merge_locked FROM entries e JOIN games g ON g.id=e.game_id
      WHERE e.account_id=? AND e.ext_id=?`).get(account.id, span.ext_id);
    if (entry?.excluded) return false;
    const norm = normalizeTitle(entry?.title || span.title || '');
    // Live presence can explain a launch. A different release, a manually
    // separated copy or a later launch during an existing sitting cannot.
    const steam = db.prepare(`SELECT e.game_id, e.title, g.merge_locked FROM presence p
      JOIN accounts a ON a.id=p.account_id AND a.platform='steam'
      JOIN entries e ON e.account_id=p.account_id AND e.ext_id=p.ext_id JOIN games g ON g.id=e.game_id
      WHERE e.excluded=0 AND e.missing_since IS NULL AND p.started_at <= ? AND p.started_at <= ?
        AND COALESCE(p.ended_at, p.last_seen_at + ?) > ?`)
      .all(span.ended_at ?? span.last_seen_at, from + 5 * MIN, 10 * MIN, from);
    return steam.some(x => x.game_id === entry?.game_id || (!x.merge_locked && !entry?.merge_locked
      && sameTitleFamily(norm, normalizeTitle(x.title))));
  }

  // A presence poll is enough to hide a duplicate live badge. It is never
  // evidence of credited minutes. Only dropDoubledPresence can remove play.
  hideSteamEchoes() {
    const db = this.db;
    tx(db, () => {
      for (const sp of db.prepare('SELECT * FROM presence WHERE ended_at IS NULL AND session_id IS NULL AND device IS NOT NULL').all()) {
        const a = this.account(sp.account_id);
        if (a && this.steamEcho(a, sp)) db.prepare('UPDATE presence SET session_id = 0 WHERE id = ?').run(sp.id);
      }
    });
  }

  cancelLooks() {
    for (const t of this.looks?.values() || []) clearTimeout(t);
    this.looks?.clear();
  }

  resetPresence(id) {
    clearTimeout(this.looks?.get(id));
    this.looks?.delete(id);
    this.confirmedPresence?.delete(id);
    this.presenceState.delete(id);
    this.presencePolls.delete(id);
  }

  async pollPresence(account) {
    // A scheduled check starting after a console event covers that event.
    clearTimeout(this.looks?.get(account.id));
    this.looks?.delete(account.id);
    const provider = providers[account.platform];
    const st = { failures: 0, ...this.presenceState.get(account.id) };
    this.presencePolls.set(account.id, st);
    const now = Date.now();
    const ctx = this.ctxFor(account);
    const live = () => this.presencePolls.get(account.id) === st;
    try {
      const res = await provider.presence(account, ctx);
      if (!live() || st.superseded) return; // invalidated, or replaced by a newer push
      if (res === null || res.unverified) {
        if (res?.unverified) {
          st.error = res.unavailable;
          st.shape = { at: now, ...res.shape };
        }
        this.confirmedPresence?.delete(account.id);
        return;
      }
      if (account.platform === 'xbox' && res.state?.xuid) {
        const current = this.account(account.id).state.xuid;
        if (current && String(current) !== String(res.state.xuid)) return;
      }
      if (res.state) this.db.prepare('UPDATE accounts SET state = ? WHERE id = ?').run(JSON.stringify({ ...this.account(account.id).state, ...res.state }), account.id);
      st.error = res.unavailable || null;
      // the last non-empty raw report, for diagnostics
      if (res.seen?.length) st.seen = { at: now, online: res.online || null, titles: res.seen.slice(0, 10) };
      if (res.shape) st.shape = { at: now, ...res.shape };
      else if (res.online) st.online = res.online;
      st.playing = { at: now, list: res.playing || [] };
      this.applyPresence(account, this.withPc(account, res.playing || [], now), { intervalSec: provider.profile.presence.interval_sec, now });
      if (res.seen?.length) {
        const echoes = new Set(this.db.prepare('SELECT ext_id FROM presence WHERE account_id = ? AND ended_at IS NULL AND session_id = 0').all(account.id).map((r) => r.ext_id));
        for (const r of st.seen.titles) if (echoes.has(r.id) && PC_DEVICE.test(r.device || '')) r.skipped = 'steam echo';
      }
      if (st.failures >= 3) this.plog.info(`${account.platform}/${account.name}: presence recovered`);
      st.failures = 0;
    } catch (err) {
      if (!live() || st.superseded) return;
      this.confirmedPresence?.delete(account.id);
      st.failures++;
      st.error = err.message;
      // log the first failure and then only every 10th to avoid flooding
      if (st.failures === 1 || st.failures % 10 === 0) this.plog.warn(`${account.platform}/${account.name}: presence check failed (${st.failures}x): ${err.message}`, { account_id: account.id });
    } finally {
      delete st.superseded;
      st.lastPoll = now;
      if (live()) {
        const again = st.lookAgain;
        delete st.lookAgain;
        this.presenceState.set(account.id, st);
        this.presencePolls.delete(account.id);
        if (again) this.lookNow(account.id);
      }
    }
  }

  /**
   * Look at what an account is playing now instead of at its next turn: something else (a console
   * seen going on or off) says it changed. Not more often than every 45 seconds, and never one that
   * is paused or resting. True when it looks, or will in a moment.
   */
  lookNow(id, now = Date.now()) {
    const a = this.account(id);
    if (!a || this.closed || this.stopping || this.presencePaused || !providers[a.platform]?.presence || !this.presenceEnabled(a) || !a.last_sync_at || this.blockedUntil(id) > now) return false;
    // A poll already in flight may have sampled before the device changed.
    // Coalesce all later changes into one follow-up at the usual interval.
    const active = this.presencePolls.get(id);
    if (active) { active.lookAgain = true; return true; }
    const last = this.presenceState.get(id)?.lastPoll || 0;
    const wait = Math.max(0, Math.min(LOOK_AGAIN, last + LOOK_AGAIN - now));
    this.looks ??= new Map();
    if (this.looks.has(id)) return true;
    const timer = setTimeout(() => {
      this.looks.delete(id);
      const cur = this.account(id);
      if (!cur || this.closed || this.stopping || this.presencePaused || !this.presenceEnabled(cur) || this.blockedUntil(id) > Date.now() || this.presencePolls.has(id)) return;
      background(this.pollPresence(cur), this.log, 'Presence');
    }, wait);
    timer.unref?.();
    this.looks.set(id, timer);
    return true;
  }

  nowPlaying() {
    if (this.presencePaused) return [];
    const now = Date.now();
    const rows = this.db.prepare(`SELECT p.account_id, p.ext_id, p.title presence_title, p.started_at, p.last_seen_at, p.device, a.platform, a.name account_name, ${accountLabelSql('a')} account_label, a.schedule,
        e.game_id, g.title, g.cover_url
      FROM presence p JOIN accounts a ON a.id = p.account_id
      LEFT JOIN entries e ON e.account_id = p.account_id AND e.ext_id = p.ext_id LEFT JOIN games g ON g.id = e.game_id
      WHERE a.enabled=1 AND COALESCE(json_extract(a.config, '$.presence'), '') <> 'off'
        AND p.ended_at IS NULL AND p.started_at <= p.last_seen_at AND p.last_seen_at > ? AND p.last_seen_at <= ?
        AND (p.session_id IS NULL OR p.session_id != 0)`).all(now - 20 * MIN, now + MIN)
      .filter(r=>!this.confirmedPresence || this.confirmedPresence.has(r.account_id))
      .flatMap(({ schedule, ...r }) => this.manualOnly({ platform: r.platform, schedule: safeJson(schedule, null) }) ? [] :
        [{ ...r, title: r.title || r.presence_title || r.ext_id, minutes: Math.round((r.last_seen_at - r.started_at) / MIN) }]);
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
    const to = destination(s);
    if (!to) return;
    if (s.webhook_on === 'errors' && !error) return;
    if (s.webhook_on === 'sessions' && !error && !(result?.sessions_created > 0)) return;
    // (a hidden game counts in the message's totals and is never named in it)
    const hidden = this.db.prepare('SELECT 1 FROM games WHERE id = ? AND hidden = 1');
    const told = result?.new_sessions ? { ...result, new_sessions: result.new_sessions.filter((x) => !hidden.get(x.game_id)) } : result;
    sendWebhook(to, { account, result: told, error }, coversFrom(this.db)).catch((e) => this.log.warn(`Webhook delivery failed: ${e.message}`));
  }

  /** Newly finished tracked games teach the player's style; re-date history if it moved. */
  relearn({ force = false } = {}) {
    // cheap, but no need to redo it for every account of a burst of syncs
    if (!force && this.learnedAt && Date.now() - this.learnedAt < 10 * MIN) return;
    this.learnedAt = Date.now();
    try { relearnStyle(this.db, { settings: this.settings.all(), log: this.log }); } catch (e) { this.log.error('Learning play style failed', e); }
  }

  /** Once a day, between syncs: old syncs that changed nothing (sync/trim.js), a batch at a time. */
  trim(now = Date.now()) {
    if (this.closed || this.presencePaused || this.running.size || now < (this.trimAt ?? 0)) return;
    this.trimAt = now + DAY;
    try { if (trimSyncs(this.db, now)) this.trimAt = now; } catch (e) { this.log.warn(`Could not trim the sync history: ${e.message}`); }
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
      this.hideSteamEchoes();
      if (!relearnStyle(this.db, { settings: this.settings.all(), log: this.log })) reinferPending(this.db, { log: this.log, settings: this.settings.all() });
      flushRollups(this.db);
    } catch (e) { this.log.error('History inference failed', e); }
    this.assume();
    // returning: the iPhone app came back to the foreground or background refresh ran (syncDue).
    // Failures that never reached the network then don't hold the sync back: the device is very
    // likely online again, and a trip's worth of offline opens otherwise delayed it by up to 6 hours
    // wait: until every presence poll has answered. The 30-second timer does not: one platform that
    // hangs (up to a minute) would hold back every other account's presence and syncs.
    const tick = async ({ returning = false, pending, wait = true } = {}) => {
      const polls = [];
      const rows = this.db.prepare('SELECT id FROM accounts WHERE enabled = 1').all();
      const now = Date.now();
      for (const {id} of rows) {
        // A preceding account's poll may have yielded across a lock or
        // settings edit. Never poll a snapshot of the previous credentials.
        if (this.closed || (this.presencePaused && !returning)) return;
        const a = this.account(id);
        if (!a?.enabled || this.waitingForSignIn(a)) continue;
        const provider = providers[a.platform];
        // A first import is due "now". Compare against the same instant
        // even when looking up this account took one or more milliseconds.
        const next = this.computeNext(a, now);
        if (a.next_sync_at !== next) unmemoized(this.db, this.db.prepare('UPDATE accounts SET next_sync_at = ? WHERE id = ?').run(next, a.id));
        if (next != null && next <= now && !this.running.has(a.id)) {
          // back off after failed attempts: longer with each one in a row (see retryDelay)
          const streak = failureStreak(this.db, a.id, now);
          const waiting = streak.failures && now - streak.last < retryDelay(streak.failures);
          if ((this.onDevice && a.last_status === 'pending') || !waiting || (returning && streak.network)) {
            const soon = this.soonFor(a, now);
            const trigger = soon != null && soon <= now ? 'session-end' : a.state?.deferred_titles?.length ? 'backfill' : 'schedule';
            const job = this.sync(a.id, trigger);
            pending?.add(job);
            background(job, this.log, `Sync of ${a.platform}/${a.name}`);
          }
        }
        if (!this.presencePaused && provider?.presence && !this.presencePolls.has(id) && this.presenceEnabled(a) && a.last_sync_at && this.blockedUntil(a.id) <= now) {
          const st = this.presenceState.get(a.id) || {};
          const backoff = Math.min(10, 2 ** Math.max(0, (st.failures || 0) - 1));
          const interval = provider.profile.presence.interval_sec * 1000;
          if (!st.lastPoll || st.lastPoll > now + interval || now - st.lastPoll >= interval * backoff) {
            // (one that has not answered yet is not asked again)
            if (!this.presencePolls.has(a.id)) polls.push(background(this.pollPresence(a), this.log, 'Presence'));
          }
        }
      }
      if (wait) await Promise.all(polls);
    };
    // cover art for titles imported before cover lookup existed (or added since), and achievements
    // of titles read before they were stored (the one-time back-fill after an upgrade)
    const maintenance = () => {
      if (this.stopping) return;
      if (this.presencePaused) {
        this.deferredMaintenance = maintenance;
        return;
      }
      for (const a of this.db.prepare('SELECT id, platform, schedule FROM accounts WHERE enabled = 1 AND last_sync_at IS NOT NULL').all()) {
        if (this.manualOnly(parseAccount(a))) continue;
        if (providers[a.platform]?.releases) this.rereadReleases(a.id).catch((e) => this.log.warn(`Release dates: ${e.message}`));
        if (providers[a.platform]?.firstPlays) this.readFirstPlays(a.id).catch((e) => this.log.warn(`First played dates: ${e.message}`));
        if (providers[a.platform]?.monthlyHours) this.readMonths(a.id).catch((e) => this.log.warn(`Hours by month: ${e.message}`));
        if (providers[a.platform]?.resolveCovers) this.resolveCovers(a.id).catch((e) => this.log.warn(`Cover lookup failed: ${e.message}`));
      }
      try { this.kickAchievements(); } catch (e) { this.log.warn(`Reading achievements failed: ${e.message}`); }
    };
    this.maintenance = maintenance;
    this.coverTimer = setTimeout(maintenance, 20_000);
    this.coverTimer.unref?.();
    // one tick at a time
    this.tickOnce = tick;
    const run = () => {
      this.trim();
      // A timer can fire during a short iOS save window. Only the host's
      // explicit syncDue may start a new import while backgrounded.
      if (this.ticking || this.presencePaused || this.closed) return;
      this.ticking = true;
      tick({ wait: false }).catch((e) => this.log.error('Scheduler tick failed', e)).finally(() => { this.ticking = false; });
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
   * `seconds` is how long the host can wait: in the background a sync stops reading in time to
   * save, and the rest is read by the next one.
   * @param {{ seconds?: number }} [opts]
   */
  async syncDue({ seconds } = {}) {
    if (!this.tickOnce || this.stopping) return { ran: 0 };
    const ends = Number.isFinite(seconds) ? Date.now() + Math.max(0, seconds) * 1000 : null;
    this.refreshEnds = ends;
    try { return await this.runDue(); } finally { if (this.refreshEnds === ends) this.refreshEnds = null; }
  }

  async runDue() {
    // A presence poll can outlast a library read. Keep those promises even
    // when they leave running before the tick ends. Reused jobs count once.
    const pending = new Set(this.running.values());
    while (this.ticking && !this.stopping) await new Promise((r) => setTimeout(r, 100));
    if (this.stopping) return { ran: 0 };
    this.ticking = true;
    try { await this.tickOnce({ returning: true, pending }); } finally { this.ticking = false; }
    for (const job of this.running.values()) pending.add(job);
    const results = await Promise.allSettled(pending);
    // Quota pauses resume on a schedule. Other failures must be visible to
    // the host, without discarding saves from accounts that did succeed.
    const failed = results.filter(r => r.status === 'rejected' && !r.reason?.rateLimited && !r.reason?.superseded).length;
    return { ran: results.length, ...(failed ? { failed } : {}) };
  }

  /** Live presence polls off (the app went to the background) or back on. */
  setPresencePaused(paused) {
    // Do not erase observed play or reset the polling budget. Invalidate
    // outstanding requests and live badges across an actual scene change.
    if (!this.confirmedPresence || this.presencePaused !== !!paused) {
      this.confirmedPresence = new Set();
      this.cancelLooks();
      this.presencePolls.clear();
    }
    this.presencePaused = !!paused;
    if (!paused && this.deferredMaintenance && !this.stopping) {
      clearTimeout(this.coverTimer);
      this.coverTimer = setTimeout(this.deferredMaintenance, 20_000);
      this.coverTimer.unref?.();
      this.deferredMaintenance = null;
    }
  }

  stop() {
    this.stopping = true;
    this.closed = true;
    this.presencePolls.clear();
    this.cancelLooks();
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
// Only observed storefront aliases, never an arbitrary prefix (a sequel,
// remake or spin-off). This comparison is for live badges, not deletion.
export function sameTitleFamily(a, b) {
  if (!a || !b) return false;
  return a === b || (a === 'tetris effect' && b === 'tetris effect connected')
    || (b === 'tetris effect' && a === 'tetris effect connected');
}

function playedElsewhere(db, entry, from, to) {
  if (entry.excluded || !(to > from)) return false;
  // A reporting window can span days. Only a measured sitting on another
  // account that covers the entire interval can replace this observation. One of the same platform
  // is another person's: each reports its own play, also at the same time.
  return !!db.prepare(`SELECT 1 FROM sessions s JOIN entries e ON e.id=s.entry_id
    WHERE e.game_id=? AND e.platform<>(SELECT platform FROM accounts WHERE id=?) AND e.account_id IS NOT NULL AND e.excluded=0 AND e.missing_since IS NULL
      AND s.kind='play' AND s.source='sync' AND s.confidence='exact'
      AND s.started_at<=? AND s.ended_at>=? AND s.minutes>=? LIMIT 1`)
    .get(entry.game_id, entry.account_id, from, to, Math.round((to - from) / MIN));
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
  const rows = db.prepare(`SELECT s.id, s.entry_id, s.minutes, s.started_at, s.ended_at, s.window_end, s.source, s.confidence, s.note FROM sessions s JOIN entries e ON e.id = s.entry_id
    WHERE e.account_id = ? AND s.kind = 'play' AND s.started_at IS NOT NULL AND s.ended_at IS NOT NULL ORDER BY s.started_at, s.id`).all(account.id);
  let n = 0;
  tx(db, () => {
    let prev = null;
    for (const r of rows) {
      // These may be separately annotated plays from an older library.
      // Folding would delete the later note or change what the first describes.
      const whole = (x) => x.source === 'sync' && x.confidence === 'exact' && !x.note;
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
 * Keep notes, clock corrections and estimates. Only original, unmetered
 * observations with their own matching span may be retired. Detaching the
 * span also prevents a session restored with Undo from being removed again.
 */
export function dropDoubledPresence(db) {
  const candidates = db.prepare(`SELECT s.id, s.minutes, s.entry_id, s.started_at, s.ended_at,
      e.account_id, e.ext_id, e.game_id, e.excluded
    FROM presence p JOIN sessions s ON s.id=p.session_id JOIN entries e ON e.id=s.entry_id
    WHERE p.account_id=e.account_id AND p.ext_id=e.ext_id AND p.started_at=s.started_at AND p.ended_at=s.ended_at
      AND s.kind='play' AND s.source='presence' AND s.confidence='exact' AND e.excluded=0
      AND s.note=? AND e.playtime_min-e.baseline_min>=s.minutes
      AND s.window_start=s.started_at AND s.window_end=s.ended_at`).all(PRESENCE_NOTE);
  const accounts = new Map();
  const remove = new Map();
  for (const r of candidates) {
    if (!accounts.has(r.account_id)) {
      const a = db.prepare('SELECT state FROM accounts WHERE id=?').get(r.account_id);
      accounts.set(r.account_id, safeJson(a.state, {})?.unmetered);
    }
    if (accounts.get(r.account_id)?.[r.ext_id] && playedElsewhere(db, r, r.started_at, r.ended_at)) remove.set(r.id, r);
  }
  if (!remove.size) return 0;
  correction(db, { kind: 'duplicate_play', label: 'Removed duplicate play confirmed by another account',
    scope: { games: [...new Set([...remove.values()].map(r => r.game_id))] } }, () => {
    for (const r of remove.values()) {
      db.prepare('UPDATE presence SET session_id=0 WHERE session_id=?').run(r.id);
      db.prepare('DELETE FROM sessions WHERE id=?').run(r.id);
      db.prepare('UPDATE entries SET playtime_min=playtime_min-? WHERE id=?').run(r.minutes, r.entry_id);
    }
  });
  return remove.size;
}

/**
 * A tracker that is told of play (a Home Assistant sensor, ActivityWatch) leaves a game to the account
 * it is played on, once that account has it. A new game's first sitting can reach the tracker first,
 * and was then counted by both. `ids`: the sessions this sync wrote; the tracker's session of the same
 * sitting gives way to them, as it would have had it come second (see `told` in sync/exact.js). Only
 * untouched ones: with a note or times of yours it stays. Undo brings it back for good, since only the
 * sync that writes the platform's session looks.
 */
export function dropRetold(db, account, ids, now = Date.now()) {
  if (RETELLS.has(account.platform)) return 0;
  // A platform can credit a sitting in parts (23 of its 45 minutes, the rest on the next read). A part never
  // takes the tracker's session, but is remembered with it: once the parts add up, that session gives way.
  const open = new Map(db.prepare("SELECT id, hist FROM entries WHERE account_id = ? AND json_valid(hist) AND json_type(hist, '$.told_parts') = 'array'").all(account.id)
    .map((e) => [e.id, safeJson(e.hist, {}).told_parts]));
  if (!ids.length && !open.size) return 0;
  const untouched = `e.platform IN (SELECT value FROM json_each(?)) AND e.account_id IS NOT NULL AND e.excluded = 0
      AND r.kind = 'play' AND r.source = 'sync' AND r.confidence = 'exact' AND r.note IS NULL
      AND r.window_start = r.started_at AND r.window_end = r.ended_at AND e.playtime_min - e.baseline_min >= r.minutes`;
  const matches = db.prepare(`SELECT s.id reported, s.minutes got, mine.id mine, r.id, r.minutes, r.started_at start, r.entry_id, e.game_id,
      ABS(s.started_at - r.started_at) + ABS(s.ended_at - r.ended_at) distance
    FROM json_each(?) n JOIN sessions s ON s.id = n.value JOIN entries mine ON mine.id = s.entry_id
      JOIN entries e ON e.game_id = mine.game_id AND e.id != mine.id JOIN sessions r ON r.entry_id = e.id
    WHERE s.kind = 'play' AND s.started_at IS NOT NULL AND s.ended_at IS NOT NULL AND mine.excluded = 0 AND ${untouched}
      AND (MIN(s.ended_at, r.ended_at) - MAX(s.started_at, r.started_at)) * 2 >= MIN(s.ended_at - s.started_at, r.ended_at - r.started_at)`)
    .all(JSON.stringify(ids), JSON.stringify([...RETELLS]));
  // What you brought back with Undo stays, also when the account's next part arrives.
  const kept = new Set(matches.length || open.size ? db.prepare("SELECT data FROM changes WHERE kind = 'duplicate_play' AND undone_at IS NOT NULL AND json_valid(data)").all()
    .flatMap((c) => (safeJson(c.data, {}).sessions?.before || []).map((x) => `${x.entry_id}:${x.started_at}`)) : []);
  const free = matches.filter((m) => !kept.has(`${m.entry_id}:${m.start}`));
  // Two sensors can be two people. One platform session only accounts for
  // one tracker session. If the closest times tie, don't guess between them.
  const closest = (list) => {
    const best = new Map();
    for (const row of list) {
      const prev = best.get(row.reported);
      if (!prev || row.distance < prev.distance) best.set(row.reported, { ...row, tied: false });
      else if (row.distance === prev.distance && row.id !== prev.id) prev.tied = true;
    }
    return best;
  };
  const isPart = (m, p) => p.id === m.id && p.start === m.start;
  const later = new Set(free.filter((m) => open.get(m.mine)?.some((p) => isPart(m, p))).map((m) => m.reported));
  const whole = closest(free.filter((m) => !later.has(m.reported) && m.got + CRUMB_MIN >= m.minutes));
  const short = closest(free.filter((m) => (later.has(m.reported) ? open.get(m.mine).some((p) => isPart(m, p)) : !whole.has(m.reported))));
  const gone = new Map([...whole.values()].filter((m) => !m.tied).map((m) => [m.id, m]));
  for (const m of short.values()) {
    if (m.tied) continue;
    if (!open.has(m.mine)) open.set(m.mine, []);
    const had = open.get(m.mine).find((p) => isPart(m, p));
    if (!had) open.get(m.mine).push({ id: m.id, start: m.start, parts: [m.reported] });
    else if (!had.parts.includes(m.reported)) had.parts.push(m.reported);
  }
  const told = db.prepare(`SELECT r.id, r.minutes, r.entry_id, e.game_id FROM sessions r JOIN entries e ON e.id = r.entry_id JOIN entries mine ON mine.id = ? AND mine.game_id = e.game_id AND mine.excluded = 0
    WHERE r.id = ? AND r.started_at = ? AND ${untouched}`);
  // (a last minute or two the account reports but no session holds yet counts too)
  const credited = db.prepare(`SELECT COALESCE(SUM(s.minutes), 0) + COALESCE((SELECT json_extract(hist, '$.crumb') FROM entries WHERE id = ?1), 0) m
    FROM sessions s WHERE s.entry_id = ?1 AND s.kind = 'play' AND s.source = 'sync' AND s.id IN (SELECT value FROM json_each(?2))`);
  for (const [mine, list] of open) {
    const wait = list.filter((p) => {
      const r = !gone.has(p.id) && now - p.start < 7 * DAY && told.get(mine, p.id, p.start, JSON.stringify([...RETELLS]));
      if (!r) return false; // (given way already, edited, removed, or no more is coming)
      if (credited.get(mine, JSON.stringify(p.parts)).m + CRUMB_MIN < r.minutes) return true;
      gone.set(r.id, r);
      return false;
    });
    // (before the change below: Undo must not bring the waiting back with the session)
    if (wait.length) db.prepare("UPDATE entries SET hist = json_set(COALESCE(hist, '{}'), '$.told_parts', json(?)) WHERE id = ? AND json_extract(hist, '$.told_parts') IS NOT json(?)").run(JSON.stringify(wait), mine, JSON.stringify(wait));
    else db.prepare("UPDATE entries SET hist = json_remove(hist, '$.told_parts') WHERE id = ? AND json_type(hist, '$.told_parts') IS NOT NULL").run(mine);
  }
  const rows = [...gone.values()];
  if (!rows.length) return 0;
  correction(db, { kind: 'duplicate_play', label: 'Removed duplicate play confirmed by another account', scope: { games: [...new Set(rows.map((r) => r.game_id))] } }, () => {
    for (const r of rows) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(r.id);
      db.prepare('UPDATE entries SET playtime_min = playtime_min - ? WHERE id = ?').run(r.minutes, r.entry_id);
    }
  });
  return rows.length;
}

/**
 * A tracker told of a game for months, then the account it is played on is linked: the account's first
 * total holds those evenings too, and both were counted. A game new to the account since `since` takes
 * the tracker's sittings over, at their real times, and only the rest of its total is history before
 * them. The total is the account's.
 *
 * Both stand when they can not be the same play: the tracker has more than the account (it was played
 * somewhere else as well), or a sitting after the account's last played. Only the sync that first lists
 * the game looks, so Undo brings the tracker's copy back for good.
 */
export function takeRetold(db, account, since, { settings = null } = {}) {
  if (!AT_THE_SOURCE.includes(account.platform) || RETELLS.has(account.platform)) return 0;
  const pairs = db.prepare(`SELECT mine.id, mine.game_id, mine.baseline_min base, mine.last_played_at last, t.id tracker, t.baseline_min before
    FROM entries mine JOIN entries t ON t.game_id = mine.game_id AND t.id != mine.id
    WHERE mine.account_id = ? AND mine.first_seen_at >= ? AND mine.baseline_min > 0 AND mine.excluded = 0
      AND t.platform IN (SELECT value FROM json_each(?)) AND t.account_id IS NOT NULL AND t.excluded = 0 AND t.playtime_min > 0
      -- (a PC also counts other stores' games: only this store's are in the account's total)
      AND (t.platform != 'pcgames' OR t.ext_id LIKE ?)
      -- Two accounts can be two people. A first total alone cannot tell which one it covers.
      AND NOT EXISTS (SELECT 1 FROM entries other
        WHERE other.game_id = t.game_id AND other.platform = t.platform AND other.account_id != t.account_id
          AND other.excluded = 0 AND other.playtime_min > 0)
      AND json_extract(t.hist, '$.library_adjustment') IS NULL AND json_extract(t.hist, '$.manual') IS NULL
      AND json_extract(mine.hist, '$.same_play') IS NULL AND json_extract(mine.hist, '$.library_adjustment') IS NULL
    ORDER BY mine.baseline_min DESC, mine.id, t.id`).all(account.id, since, JSON.stringify([...LEAVE_TO_SOURCE, 'pcgames']), `${account.platform}:%`);
  const sittings = db.prepare(`SELECT id, minutes, started_at, ended_at,
      note IS NULL AND window_start = started_at AND window_end = ended_at adjustable
    FROM sessions WHERE entry_id = ? AND kind = 'play' AND source = 'sync'
      AND started_at IS NOT NULL AND ended_at IS NOT NULL ORDER BY started_at DESC, id DESC`);
  const meets = db.prepare("SELECT 1 FROM sessions WHERE entry_id = ? AND kind = 'play' AND started_at < ? AND ended_at > ? LIMIT 1");
  const left = new Map(); const gone = new Set(); const jobs = [];
  for (const p of pairs) {
    if (gone.has(p.tracker)) continue;
    const list = sittings.all(p.tracker);
    const told = p.before + list.reduce((a, s) => a + s.minutes, 0);
    const room = left.get(p.id) ?? p.base;
    if (!list.length || told - room > Math.max(10, 0.05 * room)) continue;
    if ((p.last && list[0].started_at > p.last + HOUR) || list.some((s) => meets.get(p.id, s.ended_at, s.started_at))) continue;
    // A rounding difference must never erase a short sitting. Reserve every
    // note and edited clock in full and at least one minute per other play.
    // If the total cannot hold them, leave both records for review.
    let excess = told - p.before - room;
    for (let i = list.length - 1; i >= 0 && excess > 0; i--) {
      const s = list[i];
      if (!s.adjustable || s.minutes <= 1) continue;
      const trim = Math.min(s.minutes - 1, excess);
      s.minutes -= trim;
      excess -= trim;
    }
    if (excess > 0) continue;
    left.set(p.id, Math.max(0, room - told)); gone.add(p.tracker); jobs.push({ ...p, list, told });
  }
  if (!jobs.length) return 0;
  correction(db, { kind: 'duplicate_play', label: 'Counted play once that a tracker and an account both had', scope: { games: [...new Set(jobs.map((j) => j.game_id))] } }, () => {
    for (const j of jobs) {
      let moved = 0;
      for (const s of j.list) {
        db.prepare('UPDATE sessions SET entry_id = ?, minutes = ? WHERE id = ?').run(j.id, s.minutes, s.id);
        moved += s.minutes;
      }
      const first = j.list.at(-1).started_at;
      const h = safeJson(db.prepare('SELECT hist FROM entries WHERE id = ?').get(j.id).hist, {});
      Object.assign(h, { tracking_start: Math.min(h.tracking_start ?? first, first), last_played_at: Math.min(h.last_played_at ?? first, first) });
      delete h.recent_min;
      db.prepare('UPDATE entries SET baseline_min = baseline_min - ?, first_played_at = MIN(COALESCE(first_played_at, ?), ?), hist = ? WHERE id = ?').run(moved, first, first, JSON.stringify(h), j.id);
      db.prepare('UPDATE entries SET playtime_min = playtime_min - ?, baseline_min = 0 WHERE id = ?').run(j.told, j.tracker);
      // (play you added to that copy yourself stays in it)
      db.prepare("DELETE FROM sessions WHERE entry_id = ? AND source = 'inferred'").run(j.tracker);
      db.prepare("DELETE FROM entries WHERE id = ? AND playtime_min <= 0 AND NOT EXISTS (SELECT 1 FROM sessions WHERE entry_id = entries.id)").run(j.tracker);
    }
    flushRollups(db);
    reinferMany(db, new Set(jobs.map((j) => j.id)), { account, settings });
  });
  return new Set(jobs.map((j) => j.game_id)).size;
}
