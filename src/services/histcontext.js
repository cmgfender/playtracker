import { copyVersion } from './copy-review.js';
// What is known about when an entry's pre-tracking history was played, for the people answering
// "when did you play this?": every date the platforms, IGDB and tracking report (release, added to
// the library, first and last played, the first and last achievement, the first tracked session),
// the unlocks by month, the other platforms' history of the same game - and where a window
// (yours, or one you are about to set) disagrees with that evidence.
import { copyRelease, originalPlay, knownLaunch, localDay } from './release-evidence.js';
import { realTime, looksCoarse, keptStretches } from './inference.js';
import { isAssumed } from './assumed.js';
import { BRAND } from '../brand.js';

const DAY = 86_400_000;
/**
 * IGDB gives a release as a calendar day at midnight UTC: read as a local time it is the day
 * before in the Americas. The day itself, at noon local time.
 */
export const igdbDay = (t) => { if (realTime(t) == null) return null; const d = new Date(t); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12).getTime(); };

/** The store's own release date. Hours worked out from achievements carry IGDB's there: no store said it. */
const storeRelease = (e, h) => (isAssumed(e) ? null : realTime(h.release_at));

/**
 * When the game came out: the store's date (Steam), else IGDB's. { at, source: 'store' | 'igdb',
 * from } or null. `from` is the first moment it could be played anywhere: IGDB's day begins at
 * midnight in the earliest time zone (UTC+14), so a game out on Nov 19 can be played from
 * Nov 18, 5 am in New York - on a console set to New Zealand, at its midnight launch.
 */
export function releaseOf(db, entry, h = JSON.parse(entry.hist || '{}')) {
  if (originalPlay(JSON.parse(entry.meta || '{}'))) return null;
  const store = storeRelease(entry, h);
  if (store) return { at: store, source: 'store', from: realTime(h.early_at) ?? store };
  const game = db.prepare(`SELECT release_date,name,(SELECT json_group_array(t.name) FROM game_tags t WHERE t.game_id=m.game_id AND t.kind='platform') AS release_platforms FROM game_meta m WHERE game_id = ? AND igdb_id IS NOT NULL`).get(entry.game_id) || {};
  const raw = copyRelease(entry,game,{...h,release_at:store});
  if (raw && raw !== game.release_date) return { at:raw, from:raw, source:'platform' };
  const igdb = igdbDay(raw);
  if (!igdb) return null;
  const d = new Date(raw);
  return { at: igdb, source: 'igdb', from: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 14 * 3_600_000 };
}

/**
 * A period answered by year or quarter ("2026, Jan - Mar") starts no earlier than the game came
 * out: Jan - Mar for a game released on Feb 10 is Feb 10 - Mar 31. Unless something says it was
 * played before that (an unlock, a first or last played date: early access), or the whole period
 * is before it (then it stays, and is pointed out).
 */
export function periodStart(db, entry, h, start, end, launch = null) {
  // For a manually identified copy, a coarse answer can include its launch.
  // A period entirely before launch must still fail the route's date check.
  if (launch && start) {
    const floor = localDay(launch.length === 4 ? launch + '-01-01' : launch);
    return start < floor && end >= floor ? floor : start;
  }
  const rel = releaseOf(db, entry, h)?.from;
  if (!rel || !start || start >= rel || (end && end <= rel)) return start;
  const before = [...(h.anchors || []), h.first_played_at, h.last_played_at].some((t) => realTime(t) != null && t < rel - DAY);
  return before ? start : rel;
}
const PLATFORM = { __proto__: null, steam: 'Steam', xbox: 'Xbox', psn: 'PlayStation', retroachievements: 'RetroAchievements', romm: 'RomM', gamevault: 'GameVault', lichess: 'Lichess', guildwars2: 'Guild Wars 2', questarr: 'Questarr', chesscom: 'Chess.com', activitywatch: 'ActivityWatch', pcgames: 'PC games', gamescrobbler: 'GameScrobbler', tetrio: 'TETR.IO', drop: 'Drop', gaseous: 'Gaseous', onlinego: 'Online-Go', homeassistant: 'Home Assistant', rescuetime: 'RescueTime', zaparoo: 'Zaparoo', muos: 'muOS', lishogi: 'Lishogi', tachi: 'Tachi', itch: 'itch.io' };
// these games come from files too, and then it is the file that says it
const ACCOUNT_ONLY = { __proto__: null, nintendo: 'Nintendo', gog: 'GOG', epic: 'Epic' };
/** Who says when a copy was played, or null when it was a file. */
const saysWho = (platform, account) => PLATFORM[platform] || (account ? ACCOUNT_ONLY[platform] : null) || null;
const monthKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const fmt = (t) => new Date(t).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/**
 * The evidence about one entry's history. null when the entry has none (no pre-tracking minutes).
 * `window` overrides the window conflicts are checked against (a window about to be set).
 * `shared`: for a caller that goes through many copies and shows none of `others` (left out then): one
 * object handed to every call, which keeps what belongs to the game instead of reading it again for
 * each of its copies (a game with 1,500 copies read 1,500 times 1,500 of them: 5 seconds a page).
 */
export function historyContext(db, entryId, { window = null, shared = null } = {}) {
  const e = db.prepare('SELECT e.*, a.name account_name, a.state account_state FROM entries e LEFT JOIN accounts a ON a.id = e.account_id WHERE e.id = ?').get(entryId);
  if (!e || !(e.baseline_min > 0)) return null;
  const h = JSON.parse(e.hist || '{}');
  const acc = (() => { try { return JSON.parse(e.account_state || '{}'); } catch { return {}; } })();
  const ts = h.tracking_start || e.first_seen_at;
  const where = saysWho(e.platform, e.account_id != null);
  const meta = db.prepare(`SELECT release_date, name,(SELECT json_group_array(t.name) FROM game_tags t WHERE t.game_id=m.game_id AND t.kind='platform') AS release_platforms FROM game_meta m WHERE game_id = ? AND igdb_id IS NOT NULL`).get(e.game_id);
  // unlocks before tracking began (the ones that say when the history was played)
  const unl = db.prepare('SELECT name, unlocked_at t FROM achievements WHERE entry_id = ? AND unlocked = 1 AND unlocked_at IS NOT NULL ORDER BY unlocked_at').all(entryId)
    .filter((a) => realTime(a.t) != null);
  const pre = unl.filter((a) => a.t < ts);
  const counts = db.prepare('SELECT COUNT(*) n, SUM(unlocked) u FROM achievements WHERE entry_id = ?').get(entryId);
  const byMonth = new Map();
  for (const a of pre) byMonth.set(monthKey(a.t), (byMonth.get(monthKey(a.t)) || 0) + 1);
  // (the game's entries first, then each one's play sessions by index: without table statistics
  // SQLite would walk every play session in the library instead)
  const tracked = shared?.[e.game_id] ?? db.prepare(`SELECT MIN(COALESCE(s.started_at, s.window_start, s.window_end)) first, COUNT(*) n FROM sessions s
    WHERE s.entry_id IN (SELECT id FROM entries WHERE game_id = ?) AND s.kind = 'play'`).get(e.game_id);
  if (shared) shared[e.game_id] = tracked;
  const others = shared ? undefined : db.prepare('SELECT e.id, e.platform, e.baseline_min, e.hist, a.name account_name FROM entries e LEFT JOIN accounts a ON a.id = e.account_id WHERE e.game_id = ? AND e.id <> ? AND e.baseline_min > 0 AND e.excluded = 0')
    .all(e.game_id, entryId).map((o) => {
      const oh = JSON.parse(o.hist || '{}');
      return { entry_id: o.id, platform: o.platform, account_name: o.account_name, minutes: o.baseline_min, window: oh.inference?.window || null, manual: !!(oh.manual?.start || oh.manual?.end) };
    });

  const release = originalPlay(JSON.parse(e.meta || '{}')) ? null : storeRelease(e, h);
  const early = release ? realTime(h.early_at) : null;
  const applicable = copyRelease(e,meta || {},{...h,release_at:null});
  const igdbRelease = applicable === meta?.release_date ? igdbDay(applicable) : applicable;
  const marks = [
    release && { key: 'release', label: 'Released', at: release, source: e.platform === 'steam' ? 'Steam store' : 'store', use: 'start' },
    early && { key: 'early_access', label: 'Early access began', at: early, source: 'Steam store', use: 'start' },
    // IGDB's date is the first release of what it matched: an early-access game's 1.0, another edition's date
    igdbRelease && (!release || Math.abs(igdbRelease - release) > 30 * DAY) && { key: 'release_igdb', label: 'Released', at: igdbRelease, source: applicable !== meta?.release_date ? 'System release' : `IGDB${meta?.name ? `: ${meta.name}` : ''}`, use: 'start' },
    realTime(acc.account_created_at) && ['steam', 'retroachievements'].includes(e.platform) && { key: 'account', label: `${PLATFORM[e.platform]} account created`, at: acc.account_created_at, use: 'start' },
    realTime(h.date_added) && { key: 'added', label: 'Added to library', at: h.date_added, source: e.platform === 'steam' ? 'Steam licenses' : 'import', use: 'start' },
    realTime(h.first_played_at) && { key: 'first_played', label: 'First played', at: h.first_played_at, source: where || 'import', use: 'start' },
    pre.length && { key: 'first_unlock', label: 'First achievement', at: pre[0].t, detail: pre[0].name || null, use: 'start' },
    pre.length > 1 && { key: 'last_unlock', label: 'Last achievement before tracking', at: pre.at(-1).t, detail: pre.at(-1).name || null, use: 'end' },
    realTime(h.last_played_at) && h.last_played_at < ts + DAY && { key: 'last_played', label: 'Last played', at: Math.min(h.last_played_at, ts), source: where || 'import', use: 'end' },
    realTime(tracked?.first) && { key: 'first_tracked', label: 'First tracked session', at: tracked.first, use: 'end' },
    // (a game added by hand: the day it was added)
    { key: 'tracking', label: e.account_id == null && e.platform === 'manual' ? `Added to ${BRAND.name}` : 'Tracking began', at: ts, use: 'end' },
  ].filter(Boolean).sort((a, b) => a.at - b.at);

  const manual = h.manual && (h.manual.start || h.manual.end) ? h.manual : null;
  const stretches = keptStretches(h);
  const ctx = {
    entry_id: e.id, copy_version: copyVersion(e), game_id: e.game_id, platform: e.platform, account_name: e.account_name, minutes: e.baseline_min, tracking_start: ts,
    // Network accounts may include early access. Their unlocks and library dates
    // are clues, not a lower bound for when the player could have started.
    copy_launch: e.account_id == null ? knownLaunch(e) : null,
    history_until: Math.min(ts,h.dated_from || ts),
    mode: h.mode || 'auto', confidence: h.inference?.confidence || null, window: h.inference?.window || null, reasons: h.inference?.reasons || [],
    manual: manual ? { start: stretches[0]?.[0] || manual.start || null, end: stretches.at(-1)?.[1] || manual.end || null, confirmed: !!manual.confirmed, coarse: !!(manual.coarse ?? looksCoarse(manual)), acknowledged: !!manual.ack, stretches: stretches.length ? stretches : null } : null,
    // achievement times are still to be read: an estimate made now may move once they are
    enrich_pending: !!(e.account_id && ['steam', 'xbox', 'psn', 'retroachievements'].includes(e.platform) && !e.enriched_at),
    marks,
    unlocks: {
      total: counts.n || 0, unlocked: counts.u || 0, before_tracking: pre.length,
      times: pre.slice(-500).map((a) => a.t),
      by_month: [...byMonth].map(([key, n]) => ({ key, n })),
    },
    tracked_sessions: tracked?.n || 0,
    others,
    // unlock times and days of play a file brought (GameTrack): evidence like the achievements' own
    anchor_times: (h.anchors || []).filter((t) => realTime(t) != null && t < ts).sort((a, b) => a - b),
  };
  // checked: a window about to be set, or yours (an automatic one is worked out from this evidence)
  const w = window || (manual ? [manual.start || null, manual.end || null] : null);
  ctx.conflicts = conflicts(ctx, h, w);
  return ctx;
}

/**
 * Where a window disagrees with the evidence. Each: { kind, text }. A window's start or end may be
 * null (only one of them set): that side is not checked.
 */
export function conflicts(ctx, h, w) {
  if (!w || (w[0] == null && w[1] == null) || ctx.mode === 'undated') return [];
  const [s, en] = w;
  const ts = ctx.tracking_start;
  const out = [];
  // (an anchor is often an unlock already listed: each time once)
  const times = ctx.anchor_times?.length ? [...new Set([...ctx.unlocks.times, ...ctx.anchor_times])].sort((a, b) => a - b) : ctx.unlocks.times;
  // (a file's days of play - a diary, the day you started it - are no achievements)
  const known = new Set(ctx.unlocks.times);
  const unlocked = (list) => !ctx.anchor_times?.length || list.some((x) => known.has(x));
  const where = saysWho(ctx.platform, ctx.account_name != null) || 'The import';
  if (s != null) {
    const before = times.filter((t) => t < s - DAY);
    if (before.length) out.push({ kind: 'unlocks_before', at: before[0], n: before.length, text: unlocked(before) ? `${plural(before.length, 'achievement')} unlocked before this start, the first on ${fmt(before[0])}` : `Your imported file has it played on ${fmt(before[0])}, before this start` });
    const fp = realTime(h.first_played_at);
    if (fp && fp < s - 7 * DAY) out.push({ kind: 'first_played_before', at: fp, text: `${where} says it was first played on ${fmt(fp)}, before this start` });
    // a start before the game existed (unless unlocks say the release date is wrong for this copy).
    // The store's date (Steam) needs no warning: no hours are dated before it whatever the start.
    // IGDB's bounds nothing, so hours would be charted before the game came out.
    const igdb = realTime(h.release_at) ? null : ctx.marks.find((m) => m.key === 'release_igdb')?.at ?? null;
    if (igdb && s < igdb - 30 * DAY && (times[0] ?? Infinity) > igdb - DAY) {
      out.push({ kind: 'before_release', at: igdb, text: `This play starts before the matched release on ${fmt(igdb)}. Check the edition, region or early access before changing dates.` });
    }
  }
  if (en != null) {
    const after = times.filter((t) => t > en + DAY && t < ts);
    if (after.length) out.push({ kind: 'unlocks_after', at: after.at(-1), n: after.length, text: unlocked(after) ? `${plural(after.length, 'achievement')} unlocked after this end, the last on ${fmt(after.at(-1))}` : `Your imported file has it played on ${fmt(after.at(-1))}, after this end` });
    const lp = realTime(h.last_played_at);
    if (lp && lp < ts && lp > en + 7 * DAY) out.push({ kind: 'last_played_after', at: lp, text: `${where} says it was last played on ${fmt(lp)}, after this end` });
  }
  return out;
}
