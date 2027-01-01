import { minutesValue } from '../util.js';
import { noAnswer, ProviderError, spacer } from './http.js';
import { text, percent, unlockTime, amount } from '../services/achievements.js';
import { BRAND } from '../brand.js';
import { readActivity } from './xbox-activity.js';

const API = 'https://xbl.io/api/v2';
// Xbox Home / dashboard / app shells; 704208617 is the Xbox app on Windows (reported as "Online")
const TITLE_HISTORY_CAP = 1000;
const HOME_TITLE_IDS = new Set(['750323071', '1022622766', '714681658', '704208617']);
// presence words some shells report as their title; never a game unless the library has it
const SHELL_NAMES = /^(home|online|away|busy|offline|xbox( app)?)$/i;
// a presence device that is a Windows PC (Xbox app, Game Bar, Game Pass titles)
export const PC_DEVICE = /windows|win32|pc/i;

/**
 * A program on a PC that the Xbox app or Game Bar saw launched, not an Xbox title: listed for Win32
 * alone, with no Store package and no achievements (a Steam, Epic or GOG game, an emulator, a demo).
 * Xbox has no playtime stat for it, and when the library tracks the same game on Steam the Xbox
 * record is an echo of Steam's play (see steamEcho in sync.js), not a game of this account.
 */
export function pcProgram(t) {
  const devices = Array.isArray(t?.devices) ? t.devices.map(String) : [];
  if (t?.pfn || !devices.length || !devices.every((d) => /^win32$/i.test(d))) return false;
  const a = t.achievement || {};
  return !(Number(a.totalAchievements) > 0 || Number(a.totalGamerscore) > 0 || Number(a.currentAchievements) > 0);
}

// An enclosing player group and a stat can each identify the owner. Neither
// may contradict the player we requested. Older replies may omit both.
function otherPlayer(obj, xuid) {
  if (xuid == null) return false;
  const different = value => value != null && String(value) !== String(xuid);
  if (different(obj.xuid) || different(obj.Xuid) || different(obj.XUID)) return true;
  const byPlayer = [obj.arrangebyfield,obj.arrangeByField,obj.ArrangeByField].some(field => String(field).toLowerCase() === 'xuid');
  return byPlayer && [obj.arrangebyfieldid,obj.arrangeByFieldId,obj.arrangeByFieldID,obj.ArrangeByFieldId].some(different);
}

/** Is this a reply with a list of stats (empty or not), and not an empty or error answer in its place? */
export function statsReply(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 4) return false;
  for (const [k, v] of Object.entries(obj)) {
    if (/^(statlistscollection|groups|stats)$/i.test(k) && Array.isArray(v)) return true;
    if (v && typeof v === 'object' && statsReply(v, depth + 1)) return true;
  }
  return false;
}

/** Find the requested player's minutes, distinguishing a mismatched reply from a missing stat. */
export function findMinutesPlayed(obj, xuid = null, titleId = null) {
  let mismatch = false;
  let minutes = null;
  const read = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 16) return;
    const id = o.titleid ?? o.titleId ?? o.TitleId;
    if (otherPlayer(o, xuid) || (titleId != null && id != null && String(id) !== String(titleId))) {
      mismatch = true;
      return;
    }
    if (String(o.name ?? o.Name ?? '').toLowerCase() === 'minutesplayed') {
      const value = minutesValue(o.value ?? o.Value);
      if (value == null) return;
      if (!Number.isFinite(value) || (minutes != null && value !== minutes)) {
        throw new ProviderError('Xbox returned invalid or conflicting playtime for this game');
      }
      minutes = value;
      return;
    }
    for (const v of Object.values(o)) read(v, depth + 1);
  };
  read(obj, 0);
  if (minutes == null && mismatch) throw new ProviderError('Xbox returned stats for a different player or game');
  return minutes;
}

/**
 * Titles one player/stats request asks for, each as a Hero group beside its MinutesPlayed stat: the
 * stats service refused 12 and took 10 (live, Dec 18 2026). The stat list alone, without the groups,
 * it answers with empty collections whatever the size: that shape never worked.
 */
export const BATCH_TITLES = 10;
/** Fewer titles to read than this: one request each, as always (a batch saves nothing). */
export const BATCH_MIN = 5;
/** The smallest batch worth asking: a 400 at this size means the request itself is wrong. */
export const BATCH_FLOOR = 5;
/** After OpenXBL refused the batch endpoint, per-title reads only, asking again after this. */
export const BATCH_RETRY = 7 * 24 * 3_600_000;

/** The HTTP-like code OpenXBL puts beside `content` when the service behind it answered with one; 0 without. */
export function envelopeCode(reply) {
  const c = reply && typeof reply === 'object' && !Array.isArray(reply) && 'content' in reply ? Number(reply.code) : 0;
  return Number.isFinite(c) ? c : 0;
}

/**
 * The same, only when it says to come back later (429, 5xx). For achievement and capture lists, where a
 * reply without a list is "this title has none": an outage must not be stored as that.
 */
const laterCode = (reply) => { const c = envelopeCode(reply); return c === 429 || c >= 500 ? c : 0; };

/** The service's own words for a refusal (Xbox: Description/ErrorType), for diagnostics; never a value of the player's. */
export function errorText(reply) {
  const inner = unwrap(reply);
  if (!inner || typeof inner !== 'object' || Array.isArray(inner)) return {};
  const text = [inner.ErrorType, inner.Description, inner.error, inner.message].filter((v) => typeof v === 'string' && v).join(': ');
  return text ? { error: text.slice(0, 160) } : {};
}

/**
 * Minutes from a player/stats reply: title id -> minutes for every title asked that the reply
 * carries a MinutesPlayed stat with a value for. A title the reply only echoes (its Hero group,
 * no stat), or answers with the stat but no value, is not in the map: the one-title read decides
 * it (live, Dec 19 2026: a phone's batch gave AC Syndicate the stat without a value where the
 * one-title read had found 2,064 minutes in October; the batch resolves some titles' stats and
 * not others, the one-title endpoint resolves them all). Null when the reply can't be trusted to
 * speak for the titles asked (none of them named, or arranged by another player).
 */
export function batchMinutes(reply, ids, xuid = null) {
  const asked = new Set(ids.map(String));
  const found = new Map();
  const echoed = new Set();
  let arranged = false;
  const walk = (o, d = 0, groupTitle = null) => {
    if (!o || typeof o !== 'object' || d > 10) return;
    if (Array.isArray(o)) { for (const v of o) walk(v, d + 1, groupTitle); return; }
    if (otherPlayer(o, xuid)) return;
    // the stats service arranged its answer by our player: it understood the request, and a
    // title absent from the stats has no playtime stat (many Xbox 360 and PC titles)
    if (xuid != null && String(o.arrangebyfield ?? '').toLowerCase() === 'xuid' && String(o.arrangebyfieldid ?? '') === String(xuid)) arranged = true;
    const ownTitle = o.titleid ?? o.titleId ?? o.TitleId;
    if (groupTitle != null && ownTitle != null && String(ownTitle) !== String(groupTitle)) return;
    const id = ownTitle ?? groupTitle;
    const name = String(o.name ?? o.Name ?? '').toLowerCase();
    // the Hero group of a title the service returns no stat for comes back echoed, with an empty
    // stat list (live, Dec 18 2026: ten titles as ten empty groups and no stat list at all). The
    // request was understood, but the echo says nothing about the title: five of sixteen echoed
    // titles had the stat when asked one at a time (AC Syndicate 2,064 min, Far Cry Primal 1,072,
    // live Dec 18 2026), so an echoed title is left for the one-title read.
    if (id != null && asked.has(String(id)) && name === 'hero') echoed.add(String(id));
    if (id != null && asked.has(String(id)) && name === 'minutesplayed') {
      const value = minutesValue(o.value ?? o.Value);
      const key = String(id);
      if (value != null) found.set(key, found.has(key) && found.get(key) !== value ? NaN : value);
      return;
    }
    // Only a named Hero group can lend its title to a nested stat.
    const parent = name === 'hero' ? id : groupTitle;
    for (const v of Object.values(o)) walk(v, d + 1, parent);
  };
  walk(reply);
  // Resolve just the affected titles with the single-game endpoint.
  for (const [id, minutes] of found) if (!Number.isFinite(minutes)) found.delete(id);
  const echo = [...asked].every((id) => echoed.has(id));
  if (!found.size && !arranged && !echo) return null;
  // only the titles the reply carries a stat with a value for
  return found;
}

/** Outline of a stats response for diagnostics: top-level keys, stat names, size. No values. */
export function outline(obj) {
  const names = new Set();
  let minutesStat = null;
  const walk = (o, d = 0) => {
    if (!o || typeof o !== 'object' || d > 8) return;
    if (Array.isArray(o)) { for (const v of o) walk(v, d + 1); return; }
    if (typeof (o.name ?? o.Name) === 'string') names.add(o.name ?? o.Name);
    // how the playtime stat itself looks (its fields, and the value - just a minute count)
    if (String(o.name ?? o.Name).toLowerCase() === 'minutesplayed' && !minutesStat) minutesStat = { keys: Object.keys(o).slice(0, 12), value: o.value ?? o.Value ?? null };
    for (const v of Object.values(o)) walk(v, d + 1);
  };
  walk(obj);
  let bytes = 0;
  try { bytes = JSON.stringify(obj ?? null).length; } catch { /* ignore */ }
  const inner = unwrap(obj);
  return {
    keys: obj && typeof obj === 'object' ? Object.keys(obj).slice(0, 12) : [typeof obj],
    ...(inner !== obj && inner && typeof inner === 'object' ? { content_keys: Object.keys(inner).slice(0, 12) } : {}),
    ...(obj && typeof obj === 'object' && 'code' in obj ? { code: obj.code } : {}),
    stat_names: [...names].slice(0, 20), ...(minutesStat ? { minutes_stat: minutesStat } : {}), bytes,
  };
}

/** Collect achievement unlock timestamps from either the modern or the Xbox 360 payload shape. */
export function findUnlockTimes(obj, out = []) {
  if (!obj || typeof obj !== 'object') return out;
  if (Array.isArray(obj)) { for (const v of obj) findUnlockTimes(v, out); return out; }
  const t = obj.timeUnlocked ?? obj.progression?.timeUnlocked;
  if (t) {
    const ms = Date.parse(t);
    if (Number.isFinite(ms) && ms > Date.UTC(2005, 0, 1)) out.push(ms);
  }
  for (const [k, v] of Object.entries(obj)) if (k !== 'progression' && v && typeof v === 'object') findUnlockTimes(v, out);
  return out;
}

/**
 * How far along a locked achievement is: { current, target }, or null when there is nothing to show (not
 * started, one single step, or a count already full that has not unlocked). Several conditions count as
 * how many of them are met: their own counts are of different things.
 */
function progressOf(requirements) {
  const list = (Array.isArray(requirements) ? requirements : []).map((r) => ({ current: amount(r?.current) ?? 0, target: amount(r?.target) ?? 0 })).filter((r) => r.target > 0);
  const p = list.length > 1 ? { current: list.filter((r) => r.current >= r.target).length, target: list.length } : list[0];
  return p && p.current > 0 && p.current < p.target ? p : null;
}

/**
 * Achievement rows from an achievements/player reply, in a { content, code } envelope or not:
 * the modern shape (progressState, progression.timeUnlocked, mediaAssets, rarity, Gamerscore
 * rewards) and the Xbox 360 one (unlocked, timeUnlocked, gamerscore, imageId - its icon is the
 * classic image.xboxlive.com path, built from the title and image ids).
 */
export function parseXboxAchievements(payload, titleId = null) {
  const body = unwrap(payload);
  const list = Array.isArray(body?.achievements) ? body.achievements : Array.isArray(body) ? body : [];
  const hex = (n) => (n != null && n !== '' && Number.isInteger(Number(n)) && Number(n) >= 0 ? Number(n).toString(16) : null);
  return list.filter((a) => a && typeof a === 'object' && a.id != null && a.id !== '').map((a, i) => {
    const modern = 'progressState' in a || (a.progression && typeof a.progression === 'object');
    const when = unlockTime(modern ? a.progression?.timeUnlocked ?? a.timeUnlocked : a.timeUnlocked);
    const unlocked = modern ? (a.progressState ? a.progressState === 'Achieved' : when != null) : !!(a.unlocked ?? a.unlockedOnline ?? when);
    let icon = null;
    if (modern) {
      const media = Array.isArray(a.mediaAssets) ? a.mediaAssets.filter((m) => m?.url) : [];
      icon = (media.find((m) => /icon/i.test(`${m.type || ''} ${m.name || ''}`)) || media[0])?.url ?? null;
    } else if (hex(a.imageId) && hex(a.titleId ?? titleId)) {
      icon = `https://image.xboxlive.com/global/t.${hex(a.titleId ?? titleId)}/ach/0/${hex(a.imageId)}`;
    }
    const score = modern ? (Array.isArray(a.rewards) ? a.rewards.find((r) => /gamerscore/i.test(String(r?.type || ''))) : null)?.value : a.gamerscore;
    return {
      id: String(a.id), name: text(a.name), description: text(a.description) ?? text(a.lockedDescription),
      icon_url: text(icon), icon_locked_url: null,
      unlocked, unlocked_at: unlocked ? when : null,
      rarity: percent(a.rarity?.currentPercentage), points: score != null && score !== '' && Number.isFinite(Number(score)) ? Number(score) : null, grade: null,
      hidden: a.isSecret == null ? null : !!a.isSecret, group: null, sort: i,
      progress: modern && !unlocked ? progressOf(a.progression?.requirements) : null,
    };
  });
}

/**
 * pagingInfo of an achievements/player reply (modern and Xbox 360 alike, in the envelope or
 * not): { token, total }. token = the continuationToken of the next page (null on the last),
 * total = totalRecords (null when not said).
 */
export function pagingOf(payload) {
  const body = unwrap(payload);
  const p = (body && typeof body === 'object' && !Array.isArray(body) ? body.pagingInfo : null) ?? payload?.pagingInfo;
  const n = p?.totalRecords == null || p.totalRecords === '' ? NaN : Number(p.totalRecords);
  return { token: text(p?.continuationToken, 4000), total: Number.isInteger(n) && n >= 0 ? n : null };
}

// pages of one title's achievements read at most (a read stopped by the budget goes on from
// where it stopped; past this the list is taken as read - its total still shows it is not all)
export const ACH_PAGES = 10;

// A positive reply can still be partway back from a zero. Check against
// the provider's last known total, excluding edits and earlier resets.
function lastCounter(entry) {
  if (!entry) return 0;
  let hist;
  try { hist = JSON.parse(entry.hist || '{}'); } catch { return entry.playtime_min; }
  return entry.playtime_min - (hist?.library_adjustment || 0) - (hist?.platform_offset || 0);
}

/** An entry's stored meta (JSON text in a row, or an object), {} when unreadable. */
function metaOf(e) {
  if (e?.meta && typeof e.meta === 'object') return e.meta;
  try { return JSON.parse(e?.meta || '{}') || {}; } catch { return {}; }
}
/** A title Xbox lists for the Xbox 360 (its titleHistory devices, or the achievement title list's platform). */
export function isXbox360(e) {
  const m = metaOf(e);
  const devices = Array.isArray(m.devices) ? m.devices : [];
  return devices.some((d) => /^xbox ?360$/i.test(String(d))) || /^xbox ?360$/i.test(String(m.platform || ''));
}
/** How many achievements Xbox's own title summary says are unlocked (titleHistory's achievement), or 0. */
export function reportedUnlocks(e) {
  const n = Number(metaOf(e).achievement?.currentAchievements);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Titles from the achievement title list (achievements: every title the player has earned in,
 * Xbox 360 ones included, not capped like titleHistory), in the shape Xbox Live's
 * history/titles gives (titleId, name, platform, lastUnlock, earnedAchievements,
 * currentGamerscore, maxGamerscore) or the titlehub one (titleId, name, devices, achievement:
 * { currentAchievements, currentGamerscore, totalGamerscore }, titleHistory.lastTimePlayed).
 * Returns [{ id, name, last (ms | null), devices, earned, gamerscore, max_gamerscore, total }].
 */
export function parseAchievementTitles(payload) {
  const body = unwrap(payload);
  const list = Array.isArray(body?.titles) ? body.titles : Array.isArray(body) ? body : [];
  const num = (v) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) && n >= 0 ? n : null; };
  const out = [];
  for (const t of list) {
    if (!t || typeof t !== 'object' || t.titleId == null || t.titleId === '') continue;
    const a = t.achievement && typeof t.achievement === 'object' ? t.achievement : {};
    const when = unlockTime(t.lastUnlock ?? a.lastUnlock ?? t.titleHistory?.lastTimePlayed);
    const devices = Array.isArray(t.devices) && t.devices.length ? t.devices.map(String)
      : t.platform ? [/360/.test(String(t.platform)) ? 'Xbox360' : String(t.platform)]
      : Array.isArray(t.platforms) ? t.platforms.map(String) : [];
    out.push({
      id: String(t.titleId), name: text(t.name, 500), type: text(t.type ?? t.titleType, 50), last: when, devices,
      earned: num(t.earnedAchievements ?? a.currentAchievements) ?? 0,
      gamerscore: num(t.currentGamerscore ?? a.currentGamerscore) ?? 0,
      max_gamerscore: num(t.maxGamerscore ?? a.totalGamerscore),
      total: num(a.totalAchievements) || null,
    });
  }
  return out;
}

// the achievement title list is read again at most this often (only while titleHistory is at its cap)
export const ACH_TITLES_EVERY = 24 * 3_600_000;
// screenshot and game clip times are read again at most this often
const CAPTURES_EVERY = 24 * 3_600_000;
// pages of it read at most in one go, and titles kept from it at most
const ACH_TITLES_PAGES = 10;
const BEYOND_CAP_MAX = 3000;

/** Capture (screenshot / game clip) times per title id, from either media API shape. */
export function captureTimes(obj, out = new Map()) {
  if (!obj || typeof obj !== 'object') return out;
  if (Array.isArray(obj)) { for (const v of obj) captureTimes(v, out); return out; }
  const when = obj.captureDate ?? obj.dateRecorded ?? obj.dateTaken ?? obj.datePublished;
  if (obj.titleId != null && when) {
    const ms = Date.parse(when);
    if (Number.isFinite(ms) && ms > Date.UTC(2005, 0, 1)) {
      const k = String(obj.titleId);
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(ms);
    }
    return out;
  }
  for (const v of Object.values(obj)) if (v && typeof v === 'object') captureTimes(v, out);
  return out;
}

/** OpenXBL wraps many replies as { content, code }; return what is inside. */
export function unwrap(d) {
  return d && typeof d === 'object' && !Array.isArray(d) && 'content' in d && ('code' in d || Object.keys(d).length <= 2) ? d.content : d;
}

/** A title's wide key art and logo when Xbox sends its images, for the Apple TV's backdrops: { hero?, logo? }. */
function xboxArt(images) {
  if (!Array.isArray(images)) return {};
  const of = (...types) => types.map((t) => images.find((i) => String(i?.type || '').toLowerCase() === t.toLowerCase() && typeof i.url === 'string')?.url).find(Boolean);
  const fix = (u) => u && u.replace(/^http:\/\//, 'https://');
  const hero = fix(of('SuperHeroArt', 'TitledHeroArt', 'BrandedKeyArt', 'Screenshot'));
  const logo = fix(of('Logo'));
  return { ...(hero ? { hero } : {}), ...(logo ? { logo } : {}) };
}

// A title list has one owner. Presence can list several people, but only
// one row may match the saved owner. Never prefer one spelling over another.
function profileId(row) {
  const ids = [row?.xuid, row?.Xuid, row?.XUID].filter(v => v != null);
  if (!ids.length) return null;
  if (ids.some(v => (typeof v !== 'string' && !Number.isSafeInteger(v)) ||
    !/^[1-9]\d*$/.test(String(v)) || String(v) !== String(ids[0]))) {
    throw new ProviderError('Xbox did not identify one player.');
  }
  return String(ids[0]);
}

function xboxProfile(data, expected = null) {
  const top = profileId(data);
  const people = Array.isArray(data) ? data : data?.people ?? [data];
  if (!Array.isArray(people)) throw new ProviderError('Xbox did not identify one player.');
  const matches = expected == null ? people : people.filter(p => profileId(p) === String(expected));
  if (matches.length !== 1 || !matches[0]) throw new ProviderError('Xbox did not identify one player.');
  const id = profileId(matches[0]);
  if (top && id && top !== id) throw new ProviderError('Xbox did not identify one player.');
  return { person: matches[0], id: id ?? top };
}

const DEFAULT_HOURLY = 150; // OpenXBL free tier
// playtime reads in one sync while the iOS app is in the background (a refresh has ~20 s)
export const BACKGROUND_READS = 12;
// time kept back in a background refresh to save what was read. Twelve reads can take longer than
// iOS allows; a sync it stopped there saved nothing (nine in a row on a live phone, Dec 21 2026)
export const SAVE_MS = 4_000;
// the iOS app in the foreground: a library is saved only when the whole read is done, and iOS
// suspends the app the moment the phone locks or the person switches away. A first import of
// 1,000 titles at the hourly budget (about 130 reads, several minutes) was lost whole each time,
// its requests spent for nothing (launch check DIAG-4). So on the phone each sync reads a minute's
// worth and saves it; the rest wait as deferred titles, read by a back-fill sync two minutes later.
export const DEVICE_READS = 24;
// a one-title read that takes this long is waiting on Xbox, not on our clock: the title goes
// behind the others next time. Left at the front, it used up one background refresh after another
// and nothing else was read (177 titles stood still on a live phone, Dec 23 2026)
export const SLOW_READ_MS = 5_000;
// Batch requests on the phone: ten titles each, so this many settle 800 titles, a whole library
// but the largest, in one sync a person started (several minutes, the import banner showing).
// Spread over back-fills of DEVICE_READS requests, a live 721-title back-fill took hours (Dec 18
// 2026). The hour's budget still bounds it; a background refresh keeps BACKGROUND_READS.
export const DEVICE_BATCH_READS = 80;
// bump to read every zero-minute title again once (state.zero_fix)
// 2: the stat without a value in a batch reply had been taken as no playtime (1.0.4, 1.0.5);
// every title at zero minutes is read again once more under the one-title rule
export const ZERO_FIX = 2;

export const xbox = {
  id: 'xbox',
  label: 'Xbox',
  group: 'store',
  // how many titles titleHistory lists at most (tests lower it)
  titleHistoryCap: TITLE_HISTORY_CAP,
  fields: [
    { key: 'api_key', label: 'OpenXBL API key', type: 'password', required: true,
      steps: [
        'Open https://xbl.io and sign in with the Microsoft account you use on Xbox.',
        'On your OpenXBL profile page, create an API key (the free plan is enough).',
        'Copy the key and paste it here.',
      ],
      help: `OpenXBL is a free service that reads Xbox Live for apps like ${BRAND.name}. Microsoft has no public API for your playtime.` },
    { key: 'hourly_limit', label: 'OpenXBL requests per hour', type: 'number', required: false, placeholder: '150', help: `Your plan's hourly limit (free = 150). ${BRAND.name} budgets syncs, presence and enrichment to stay under it.` },
    { key: 'presence', label: 'See when you start and stop playing', type: 'select', options: ['on', 'off'], required: false, help: 'Checks what you are playing every 5 minutes, so sessions get exact start and end times (12 requests an hour).' },
    { key: 'include_apps', label: 'Track apps', type: 'select', options: ['off', 'on'], required: false, help: 'Title history also lists apps (Netflix, YouTube, …). Off = games only.' },
  ],
  need: 'A free OpenXBL key, made by signing in with Microsoft',
  minutes: 2,
  about: 'Your Xbox console and PC games, how long you played each, what you are playing right now, and your achievements.',
  notes: 'Per-title MinutesPlayed and last played time (console + PC/Game Pass), live presence, and your achievements (gamerscore, rarity and unlock times, which also date your history). Budgeted to the OpenXBL hourly limit.',
  profile: {
    history: {
      update: 'periodic',         // MinutesPlayed is flushed during play: a long session spans reports
      lag_min: 10,
      last_played: 'end',         // lastTimePlayed = latest activity
      single_title: true,         // one game runs at a time per account
      complete_library: true,     // except titles deferred by the hourly budget (reported per sync)
    },
    presence: { interval_sec: 300, sync_after_sec: 600 },
  },
  capabilities: {
    lifetime: 'Per-title "MinutesPlayed" user stat (one request per title)',
    recent: null,
    last_played: 'titleHistory.lastTimePlayed',
    first_played: null,
    play_count: null,
    per_device: 'devices the title is available on (not per-device minutes)',
    presence: 'presence: current title + placement (Full/Snapped)',
    history_anchors: 'Achievement unlock times (modern + Xbox 360 titles) and screenshot / game clip capture dates (2 requests a day while history is read)',
    achievements: 'achievements/player (the enrichment request): names, icons, gamerscore, rarity, unlock times; read again after new play (1 request per page of a title - most have one - above the 30% reserve; long lists go on from where the budget stopped them)',
    rate_limit: 'OpenXBL: 150 requests/hour on the free plan (configurable for paid plans)',
    limitations: [
      'Requires the third-party OpenXBL service (Microsoft offers no public consumer API).',
      'Minutes need one request per title; only titles whose last-played time changed are re-queried, the rest reuse the stored value.',
      'Playtime is read ten titles a request (player/stats, a Hero group and a MinutesPlayed stat per title): a 1,000-title first import takes about a hundred requests. If the stats service refuses the batch, titles are read one by one and a large first import is spread over several hourly budgets; deferred titles are imported as history once fetched.',
      'Some titles (apps, some backward-compatible 360 games) have no MinutesPlayed stat - tracked from last played only.',
      'The MinutesPlayed stat can lag a session by several minutes.',
      'Exact endpoint shapes are not officially documented; responses are parsed defensively.',
    ],
  },

  headers(account) {
    const key = account.config.api_key;
    if (!key) throw new ProviderError('OpenXBL API key is required', { auth: true });
    return { 'X-Authorization': key, Accept: 'application/json', 'Accept-Language': 'en-US' };
  },

  hourlyLimit(account) {
    return Number(account.config.hourly_limit) || DEFAULT_HOURLY;
  },

  async owner(account, http) {
    const raw = await http(`${API}/presence`, { headers: this.headers(account) }, { retries: 0, bodyStatus: envelopeCode });
    const { id } = xboxProfile(unwrap(raw));
    if (!id) throw new ProviderError('Xbox did not identify one player.');
    return id;
  },

  async fetchLibrary(account, ctx) {
    const headers = this.headers(account);
    const phone = !!ctx.onDevice?.();
    const startedVisible = phone && !ctx.background?.();
    // the list is several megabytes: a background refresh it outlasts is given up a second before
    // iOS stops the app, so the sync ends and is recorded instead of being cut off
    const hist = await ctx.http(`${API}/player/titleHistory`, { headers }, { bodyStatus: envelopeCode, leftMs: () => (ctx.leftMs?.() ?? Infinity) - 1_000 });
    const page = unwrap(hist)?.titles ?? hist?.titles;
    // A replacement key must belong to the same Xbox profile. Some
    // title lists omit the ID, so ask presence once before importing.
    // Also handle libraries saved while an older phone still had verification pending.
    const verify = account.state.verify_xuid;
    // (and with several accounts here, a new one must not be one of the others under another key)
    const ask = verify || (!account.state.xuid && ctx.several?.());
    const history = unwrap(hist);
    let player = history?.people != null ? xboxProfile(history).id : profileId(history);
    if (!player && ask) {
      try { player = await this.owner(account, ctx.http); } catch (err) {
        // (one that was read before goes on without: its games are here already)
        if (verify || !account.last_sync_at) throw err;
      }
    }
    if (player && [verify, account.state.xuid].some(id => id && String(id) !== String(player))) {
      throw new ProviderError('This key belongs to a different Xbox profile. Use the original profile’s key or add the other profile as a separate account.', { auth: true });
    }
    if (!Array.isArray(page)) throw new ProviderError('Xbox did not return a title list. Try syncing again later.');
    // (a row without a title id is no game: it was saved as one called "undefined")
    let titles = page.filter((t) => t && /^\d+$/.test(String(t.titleId)));
    // Xbox lists only the most recently played titles (1000 at most): at the cap, a title missing
    // from the list may just have dropped off its end, so the report can't show what was removed
    const capped = page.length >= (this.titleHistoryCap ?? TITLE_HISTORY_CAP);
    // keep ~15% of the hour for presence & retries
    let budget = Math.max(0, (ctx.remainingBudget?.(this.hourlyLimit(account)) ?? this.hourlyLimit(account)) - Math.ceil(this.hourlyLimit(account) * 0.15));
    // the iOS app in the background has about 20 seconds, and a library is saved only when the whole
    // read is done: a few titles a refresh (the rest wait as deferred titles, read by the next syncs),
    // never a long read iOS stops before anything is saved - its requests spent for nothing
    const hourly = budget;
    const onDevice = !ctx.background?.() && phone;
    if (ctx.background?.()) budget = Math.min(budget, BACKGROUND_READS);
    else if (onDevice) budget = Math.min(budget, DEVICE_READS);
    let backgroundCap = budget < hourly; // held by the app's short read, not by the hour
    // A foreground import may outlive the screen. Finish the current request
    // and commit its answers before suspension, without starting another read.
    // A background refresh does the same once only the time to save is left.
    const readMs = () => (ctx.leftMs?.() ?? Infinity) - SAVE_MS;
    let paused = false;
    const pause = () => { budget = 0; backgroundCap = true; paused = true; };
    const pauseForLock = () => {
      if (budget > 0 && ((startedVisible && ctx.background?.()) || readMs() <= 0)) pause();
    };
    // A real 429 outranks a shorter phone pass, even if the local counter
    // says there are requests to spare. Wait for quota before trying again.
    const quotaReached = () => { budget = 0; backgroundCap = false; };
    pauseForLock();
    const items = [];
    // An entry already includes any Librarian correction. A saved total
    // is useful to callers but must never stand in for a new Xbox reading.
    const keepTime = entry => ({ playtimeMin: entry?.playtime_min ?? 0, cachedPlaytime: true });
    const deferredIds = [];
    // Repeated outages and titles absent from this page still need a result,
    // but must not keep the fast import scheduler running indefinitely.
    const unconfirmed = new Set();
    let missing = 0;
    let programs = 0; // PC programs the Xbox app saw (no stat to ask for)
    const echoes = []; // potential Steam duplicates, checked again when saving
    // Titles at 0 minutes settled by an echoed batch reply (1.0.1 to 1.0.3) may have the stat
    // after all: once, every title without minutes is read again one at a time, past the weekly
    // cap (the hour's budget still bounds it; the rest wait as deferred titles)
    const repair = account.state.zero_fix !== ZERO_FIX;
    const zeroChecked = repair ? {} : { ...(account.state.zero_checked || {}) };
    const statFailures = { ...(account.state.stat_failures || {}) };
    // titles whose MinutesPlayed was read within an hour of their last play: the stat can still
    // lag then, so it is read once more on a later sync (otherwise the late minutes would only
    // arrive with the next play, on that day)
    const readSoon = Object.fromEntries(Object.entries(account.state.read_soon || {}).filter(([, t]) => t > Date.now() - 7 * 86_400_000));
    // when each deferred title was first deferred: null = during the first import (its playtime
    // is history), else the sync before the deferral (its new play is counted from there)
    const deferredSince = {
      ...account.state.unconfirmed_since,
      ...Object.fromEntries((account.state.deferred_titles || []).map(id => [id, account.state.deferred_since?.[id] ?? null])),
    };
    const pageSize = titles.length;
    const onPage = new Set(titles.map(t => String(t.titleId)));
    // A new game can push yesterday's last queued game past Xbox's 1,000
    // title limit. Read its stat within the same budget using the last known
    // title. Never invent a name, launch date or new play for a missing row.
    for (const id of Object.keys(deferredSince)) {
      if (onPage.has(id)) continue;
      const existing = ctx.getEntry(id);
      const saved = account.state.pending_titles?.[id];
      if (!capped || (!saved?.name && !existing?.title)) { unconfirmed.add(id); continue; }
      const meta = metaOf(existing);
      const last = existing?.last_played_at;
      titles.push({ name: existing?.title, devices: meta.devices, achievement: meta.achievement,
        pfn: meta.pfn, displayImage: existing?.cover_url, titleHistory: last ? { lastTimePlayed: new Date(last).toISOString() } : null,
        ...saved, titleId: id });
    }
    // A missing last-played date normally forces a stat read. During short
    // phone passes that can consume every request on the same first page.
    // Reuse completed reads until the queue drains, unless play has advanced.
    // Both the batch planner and the single-title loop must make this decision.
    const catchingUp = !repair && account.state.deferred_titles?.length > 0;
    const alreadyRead = (id, entry, playedAt) => catchingUp && entry && !(id in deferredSince)
      && !statFailures[id] && (!playedAt || (entry.last_played_at && playedAt <= entry.last_played_at));
    const unmetered = { ...(account.state.unmetered || {}) }; // (kept through the repair: a stat found is history, as on a weekly recheck)
    // Use one instant for the batch plan and the individual reads. After
    // a clock correction a check dated far ahead cannot suppress real work.
    const checkedAt = Date.now();
    const recent = (at, interval) => at > checkedAt - interval && at <= checkedAt + 2 * 3_600_000;
    const dueForCheck = id => !recent(zeroChecked[id], 7 * 86_400_000);
    // Locally tracked minutes are not evidence that Xbox has returned a
    // total. Keep checking those games even without another launch.
    // Xbox can temporarily return an explicit zero for a game with hours.
    // Its last answer, even when we kept the higher local total, needs the
    // same bounded recheck in both request paths.
    const zero = (id, entry) => zeroChecked[id] != null || !entry.playtime_min;
    const needsTotal = (id, entry, due, lag) => unmetered[id] ? due : zero(id, entry) && (due || lag);
    // titles a batch reply echoed (no stat, nothing known) in the last week: the batch cannot
    // answer them, so they are not asked again in a batch but read one at a time (a phone's
    // back-fill that re-batched its 178 deferred echoes each pass spent 18 requests a pass on
    // replies that said nothing, Dec 19 2026)
    const echoedAt = Object.fromEntries(Object.entries(account.state.echoed || {}).filter(([, t]) => recent(t, 7 * 86_400_000)));
    const samples = [];
    // weekly rechecks of titles without playtime, at most this many per sync (the rest wait for the next)
    const recheckCap = Math.max(5, Math.floor(this.hourlyLimit(account) * 0.1));
    let rechecks = 0;
    // most recently played first so active games are always fresh
    titles.sort((a, b) => Date.parse(b.titleHistory?.lastTimePlayed || 0) - Date.parse(a.titleHistory?.lastTimePlayed || 0));
    // Repeated refusals can consume an entire window on either platform.
    // Finish the normal queue first, then rotate through unconfirmed titles
    // across passes. Both batch and individual reads follow this same order.
    let nextRetry;
    // titles Xbox was slow to answer for wait behind the rest, the longest waiting first
    const slowReads = { ...(account.state.slow_reads || {}) };
    if (Object.keys(slowReads).length) {
      const slow = titles.filter(t => slowReads[t.titleId]).sort((a, b) => slowReads[a.titleId] - slowReads[b.titleId]);
      titles = [...titles.filter(t => !slowReads[t.titleId]), ...slow];
    }
    if (Object.keys(statFailures).length) {
      const retry = titles.filter(t => statFailures[t.titleId] >= 3);
      const start = retry.findIndex(t => String(t.titleId) === account.state.next_stat_retry);
      if (start > 0) retry.push(...retry.splice(0, start));
      const other = titles.filter(t => !(statFailures[t.titleId] >= 3));
      const retryFirst = !catchingUp && start >= 0;
      titles = retryFirst ? [...retry, ...other] : [...other, ...retry];
    }
    const keepUnconfirmed = (id, existing, base) => {
      unconfirmed.add(id);
      // A failed read cannot advance last play or erase existing hours.
      if (existing) items.push({ ...base, lastPlayedAt: existing.last_played_at ?? null, ...keepTime(existing) });
    };
    // Playtime in batches: one player/stats request answers BATCH_TITLES titles, where a per-title
    // read costs a request each - a first import of 1,000 titles fits in ~100 requests, not seven
    // hours of the hourly limit. Asked for every title the loop below might read (a few extra cost
    // nothing); a title the batch didn't settle is read one by one, as before.
    const batched = new Map();
    let batchUnanswered = 0;
    const xuidNow = player || account.state.xuid;
    let batchState = account.state.stats_batch ?? null;
    const batchOff = recent(batchState?.refused_at, BATCH_RETRY);
    if (xuidNow && !batchOff && budget > 0) {
      // Exactly the titles the loop below will read, by its own rules (same order, same weekly
      // recheck cap): a stored total stands unless the title was played since, a stat read right
      // after play may lag, or a title without the stat is due its weekly recheck. Asking for
      // every title without the stat each sync cost a live library ~20 requests and two minutes
      // a sync for nothing (Dec 18 2026).
      const want = [];
      let planned = 0; // rechecks the loop below will spend
      for (const t of titles) {
        const id = String(t.titleId);
        if (HOME_TITLE_IDS.has(id) || pcProgram(t)) continue;
        if (account.config.include_apps !== 'on' && String(t.type || '').toLowerCase() === 'app') continue;
        if (echoedAt[id]) continue; // the one-title read below answers it
        const e = ctx.getEntry(id);
        if (!e || id in deferredSince || statFailures[id]) { want.push(id); continue; }
        const lp = t.titleHistory?.lastTimePlayed ? Date.parse(t.titleHistory.lastTimePlayed) : null;
        if (alreadyRead(id, e, lp)) continue;
        const ch = !(e.last_played_at && lp && lp <= e.last_played_at);
        const due = dueForCheck(id);
        const zl = zeroChecked[id] && lp && zeroChecked[id] - lp < 3_600_000;
        const lag = readSoon[id] && lp && readSoon[id] - lp < 3_600_000;
        const recheck = !ch && !lag && !zl && (unmetered[id] || zero(id, e));
        if (recheck && due && planned >= recheckCap && !repair) continue;
        if (unmetered[id] && !due) continue;
        if (!ch && !lag && !needsTotal(id, e, due, zl)) continue;
        if (recheck) planned++;
        want.push(id);
      }
      if (want.length >= BATCH_MIN) {
        // The request names each title twice, the shape OpenXBL documents: a Hero group and a
        // MinutesPlayed stat. The service answers the titles it has the stat for in a stat list
        // arranged by our player, and echoes the group of a title it has no stat for, empty
        // (live, Dec 18 2026). A 400 halves the request (from the size actually asked) down to
        // BATCH_FLOOR; a refusal there ends the batch for a week. The size that works is kept in
        // state.stats_batch, so the next sync starts there.
        let size = Math.min(BATCH_TITLES, Math.max(BATCH_FLOOR, Math.floor(Number(batchState?.size)) || BATCH_TITLES));
        const sample = (reply, ids, status) => {
          if (samples.length < 6) samples.push({ batch: true, titles: ids.length, at: new Date().toISOString(), ...(status ? { status } : {}), ...errorText(reply), ...outline(reply) });
        };
        // a refusal: a smaller request, then give the batch up for a week
        const refused = (reply, status, ids) => {
          sample(reply, ids, status);
          if (ids.length > BATCH_FLOOR) { size = Math.max(BATCH_FLOOR, Math.floor(ids.length / 2)); return true; }
          batchState = { refused_at: Date.now(), status, size };
          return false;
        };
        // on the phone the batch gets its own, larger allowance (the per-title reads after it
        // keep theirs); a pass this allowance ends leaves the rest to the back-fill's batch, two
        // minutes on, not to one-by-one reads at ten times the cost
        if (onDevice) { budget = Math.min(hourly, DEVICE_BATCH_READS); backgroundCap = DEVICE_BATCH_READS < hourly; }
        let i = 0;
        let failed = 0;
        let echoSampled = false;
        let unanswered = 0; // titles the batch echoed or gave the stat without a value: read one at a time
        while (i < want.length && budget > 0) {
          pauseForLock();
          if (budget <= 0) break;
          const ids = want.slice(i, i + size);
          budget--;
          let reply;
          try {
            reply = await ctx.http(`${API}/player/stats`, {
              method: 'POST',
              headers: { ...headers, 'Content-Type': 'application/json' },
              body: JSON.stringify({
                arrangebyfield: 'xuid',
                xuids: [String(xuidNow)],
                groups: ids.map((titleId) => ({ name: 'Hero', titleId })),
                stats: ids.map((titleId) => ({ name: 'MinutesPlayed', titleId })),
              }),
            }, { retries: 1, timeoutMs: 60_000, leftMs: readMs, bodyStatus: (r) => envelopeCode(r) === 429 ? 429 : 0 }); // ten titles' worth of work: longer than one title's
          } catch (err) {
            if (err.auth) throw err;
            if (err.outOfTime) { pause(); break; }
            if (err.rateLimited) { quotaReached(); break; }
            if (err.status === 400 || err.status === 413) { if (refused(null, err.status, ids)) continue; break; }
            // refused outright (no such endpoint on this plan): per-title reads for a week
            if (err.status >= 400 && err.status < 500) { batchState = { refused_at: Date.now(), status: err.status }; break; }
            // a server or network error (the service timing out, a phone's connection dropping)
            // says nothing about the shape: these titles are read one by one and the next request
            // goes on. Three such errors end the batch for this sync. (A live phone sync lost its
            // batch to one error and read the rest one by one, Dec 18 2026.)
            if (samples.length < 6) samples.push({ batch: true, titles: ids.length, at: new Date().toISOString(), error: String(err.message || err).slice(0, 200) });
            if (++failed >= 3) break;
            i += ids.length;
            continue;
          }
          // the stats service's own refusal comes through OpenXBL as a 200 with its code inside
          const code = envelopeCode(reply);
          if (code === 400 || code === 413) { if (refused(reply, code, ids)) continue; break; }
          if (code === 429) { quotaReached(); break; }
          const got = code >= 400 ? null : batchMinutes(reply, ids, xuidNow);
          if (!got) {
            // a reply naming none of the titles asked, neither a stat nor an echoed group, says
            // nothing about them: noted, and this sync reads the rest one by one
            sample(reply, ids, code || 200);
            break;
          }
          // A title the reply only echoes (no stat) is left to the one-title read below: the
          // echo is not an answer (live, Dec 18 2026: five of sixteen echoed titles had minutes
          // when asked alone). One such reply a sync is kept for diagnostics.
          if (got.size < ids.length && !echoSampled && samples.length < 6) {
            echoSampled = true;
            samples.push({ batch: true, titles: ids.length, echoed: ids.length - got.size, at: new Date().toISOString(), ...outline(reply) });
          }
          for (const [id, m] of got) { batched.set(id, m); delete echoedAt[id]; }
          for (const id of ids) if (!got.has(id)) { echoedAt[id] = Date.now(); unanswered++; }
          batchUnanswered = unanswered;
          batchState = { ok_at: Date.now(), size };
          i += ids.length;
        }
        // the phone's one-by-one reads: their own short allowance, and none when the batch ran out
        // of requests with titles still to ask (the back-fill's batch takes those, two minutes on)
        if (onDevice && budget > DEVICE_READS) {
          budget = DEVICE_READS;
          backgroundCap = true;
        }
      }
    }
    for (const t of titles) {
      const extId = String(t.titleId);
      if (HOME_TITLE_IDS.has(extId)) continue;
      if (account.config.include_apps !== 'on' && String(t.type || '').toLowerCase() === 'app') continue;
      const lastPlayedAt = t.titleHistory?.lastTimePlayed ? Date.parse(t.titleHistory.lastTimePlayed) : null;
      const existing = ctx.getEntry(extId);
      const base = {
        extId,
        title: t.name,
        lastPlayedAt,
        iconUrl: t.displayImage || null,
        coverUrl: t.displayImage || null,
        meta: { devices: t.devices, achievement: t.achievement, pfn: t.pfn, ...xboxArt(t.images) },
      };
      const changed = !(existing && existing.last_played_at && lastPlayedAt && lastPlayedAt <= existing.last_played_at);
      // a PC program, not an Xbox title: no stat to spend a request on (a real library had 88 of
      // its 114 most recent titles answer without one, each a request out of the hour's 150).
      if (pcProgram(t)) {
        // The launch can be the only evidence of play. Pass the whole observation
        // through so the write can compare it with both accounts' latest dates.
        if (ctx.onSteam?.(t.name, existing?.game_id)) { echoes.push(base); continue; }
        programs++;
        unmetered[extId] = 1;
        items.push({ ...base, ...keepTime(existing), ...(existing && changed && lastPlayedAt ? { unmeteredPlayAt: lastPlayedAt, prevPlayedAt: existing.last_played_at || null } : {}) });
        continue;
      }
      if (alreadyRead(extId, existing, lastPlayedAt)) {
        items.push({ ...base, ...keepTime(existing) });
        continue;
      }
      // titles without a playtime stat are asked again once a week (the stat may appear, and a
      // failed or odd response must not stick forever)
      const recheckDue = dueForCheck(extId);
      const wasUnmetered = !!unmetered[extId];
      // a title asked again only because its weekly recheck is due (not played since): a few per
      // sync. Titles first checked together come due together, and asking them all at once spent
      // more than the hourly limit, deferred titles and held presence for an hour or two each week
      const zeroLag = zeroChecked[extId] && lastPlayedAt && zeroChecked[extId] - lastPlayedAt < 3_600_000;
      const lagged = readSoon[extId] && lastPlayedAt && readSoon[extId] - lastPlayedAt < 3_600_000;
      const recheckOnly = existing && !changed && !lagged && !zeroLag && (wasUnmetered || zero(extId, existing));
      // a title deferred by an earlier sync was promised to the back-fill: it is read, or deferred
      // again, never left out by the weekly cap (a phone's back-fill read 12 of 178 deferred titles
      // and reported nothing deferred, Dec 19 2026)
      const carried = extId in deferredSince;
      if (recheckOnly && recheckDue && rechecks >= recheckCap && !repair && !carried && !statFailures[extId]) {
        items.push({ ...base, ...keepTime(existing) });
        continue;
      }
      // played since last time, but the platform reports no playtime: tracked by presence, with
      // a fallback session ending at the new last-played time when presence missed it
      const fallback = existing && changed && lastPlayedAt ? { unmeteredPlayAt: lastPlayedAt, prevPlayedAt: existing.last_played_at || null } : {};
      // A queued read is unfinished, even if an earlier zero looks recent.
      // Match the batch planner instead of losing the work on a cold start.
      const promised = carried || !!statFailures[extId];
      if (!promised && existing && wasUnmetered && !recheckDue) {
        items.push({ ...base, ...keepTime(existing), ...fallback });
        continue;
      }
      // unchanged since last time: reuse the stored minutes (titles stuck at 0 are rechecked
      // weekly, or on the next sync when the 0 was read right after a session: the stat lags it)
      if (!promised && existing && !changed && !lagged && !needsTotal(extId, existing, recheckDue, zeroLag)) {
        items.push({ ...base, ...keepTime(existing) });
        continue;
      }
      // a batch that answered a title without the stat never takes minutes the title already
      // has: that title is read one by one, as it would be without the batch
      const inBatch = batched.has(extId) && !(batched.get(extId) == null && existing?.playtime_min > 0);
      pauseForLock();
      if (!inBatch && budget <= 0) {
        if (statFailures[extId] >= 3) {
          nextRetry ??= extId;
          keepUnconfirmed(extId, existing, base);
        } else deferredIds.push(extId);
        continue;
      }
      if (!inBatch) budget--;
      if (recheckOnly) rechecks++;
      let minutes = null;
      let stats = null;
      const asked = Date.now();
      try {
        if (inBatch) minutes = batched.get(extId);
        else {
          stats = await ctx.http(`${API}/achievements/stats/${encodeURIComponent(extId)}`, { headers }, { retries: 1, leftMs: readMs, bodyStatus: envelopeCode });
          minutes = findMinutesPlayed(stats, xuidNow, extId);
          // an empty reply, or one with no list of stats at all, is no answer, not a title without a
          // playtime stat: read it again
          if (minutes == null && !statsReply(stats)) throw new ProviderError('Xbox sent an empty answer for this game\'s playtime');
          delete echoedAt[extId]; // answered one at a time: a later batch may ask again
        }
      } catch (err) {
        if (err.auth) throw err;
        // our time ran out, not Xbox's answer: read next time, not counted as a failure
        if (err.outOfTime) {
          if (Date.now() - asked >= SLOW_READ_MS) slowReads[extId] = Date.now();
          deferredIds.push(extId); pause(); continue;
        }
        if (err.rateLimited) { deferredIds.push(extId); quotaReached(); continue; }
        // A rejected request is not evidence of zero hours. Retry transient
        // errors hourly up to three times. For a refused request wait for
        // the next normal sync without blocking other games' back-fill.
        const transient = !err.status || err.status >= 500 || err.status === 408;
        statFailures[extId] = transient ? Math.min(3, (statFailures[extId] || 0) + 1) : 3;
        if (statFailures[extId] < 3) { slowReads[extId] = Date.now(); deferredIds.push(extId); continue; }
        keepUnconfirmed(extId, existing, base);
        continue;
      }
      delete statFailures[extId];
      delete slowReads[extId];
      if (minutes == null) {
        missing++;
        zeroChecked[extId] = Date.now();
        // answered, but without a MinutesPlayed stat (many PC / Game Pass titles): sessions for
        // this title come from live presence instead
        unmetered[extId] = 1;
        // keep a few response outlines (shape and stat names, no values) for diagnostics
        // (with what the title is: a Store package on consoles, or a PC program the Xbox app saw -
        // the class with no stat to give; launch check DIAG-5)
        if (samples.length < 6) samples.push({ title_id: extId, title: t.name, at: new Date().toISOString(), devices: Array.isArray(t.devices) ? t.devices.map(String).slice(0, 6) : [], pfn: !!t.pfn, achievements: Number(t.achievement?.totalAchievements) || 0, ...(inBatch ? { from: 'batch' } : outline(stats)) });
      } else {
        if (minutes === 0 || (zeroChecked[extId] != null && minutes < lastCounter(existing))) {
          zeroChecked[extId] = Date.now();
        } else delete zeroChecked[extId];
        delete unmetered[extId];
        if (lastPlayedAt && Date.now() - lastPlayedAt < 3_600_000) readSoon[extId] = Date.now(); else delete readSoon[extId];
      }
      // a title first seen after being deferred during the first import is history, not new play;
      // one deferred on a later sync is judged from the sync before the deferral
      const since = !existing && extId in deferredSince ? deferredSince[extId] : undefined;
      // A placeholder can already exist for a title deferred during the
      // initial import. Recovering its undated total is still history.
      const initialZero = phone && existing && !existing.playtime_min && !lastPlayedAt &&
        !existing.last_played_at && carried && deferredSince[extId] === null;
      items.push({
        ...base,
        ...(minutes == null ? keepTime(existing) : { playtimeMin: minutes }),
        // the first real total of a title so far tracked by presence includes what presence
        // already recorded; the rest is history, never new play
        // (so is the first total of a title known only from the achievement list, past the cap,
        // even when it took over an imported copy's hours: Xbox's total includes them)
        backfill: initialZero || since === null || (minutes != null && wasUnmetered) || (!!existing && !!metaOf(existing).beyond_cap),
        ...(since != null ? { windowFrom: since } : {}),
        ...(minutes == null ? fallback : {}),
      });
    }
    // Titles past titleHistory's cap (it lists the 1000 most recently played): old Xbox 360 games
    // drop off its end. The achievement title list is not capped, so while titleHistory is at the
    // cap it is read once a day and each title with unlocks that titleHistory no longer shows is
    // kept (state.beyond_cap) and reported every sync as a title without playtime, last played at
    // its last unlock - only what you earned in is added, never every title you ever launched.
    const listed = new Set(titles.map((t) => String(t.titleId)));
    const beyond = { ...(account.state.beyond_cap || {}) };
    let beyondAt = account.state.beyond_cap_at ?? null;
    // the list is newest first and its oldest titles are the ones wanted: a read goes on from the
    // page the last one stopped at (beyond_cap_token), so the whole list is walked over the days,
    // then from the top again
    let beyondTokens = { ...(account.state.beyond_cap_tokens || {}) };
    if (account.state.beyond_cap_token && !('achievements' in beyondTokens)) beyondTokens.achievements = account.state.beyond_cap_token;
    let beyondInfo = null;
    pauseForLock();
    if (capped && budget > 0 && !recent(beyondAt, ACH_TITLES_EVERY)) {
      // Two lists: achievements (on OpenXBL, titlehub's - it too stops at the 1000 most recent) and
      // achievements/player/{xuid} (the player's achievement title list). The second is asked only
      // when the first adds no new games. Each is walked from where it stopped.
      const xuid = xuidNow;
      const sources = [['achievements', `${API}/achievements`], ...(xuid ? [['player', `${API}/achievements/player/${encodeURIComponent(xuid)}`]] : [])];
      const readList = async (key, url) => {
        const found = [];
        const tokens = new Set(beyondTokens[key] ? [beyondTokens[key]] : []);
        let token = beyondTokens[key] ?? null;
        let pages = 0;
        let failure = null;
        let shape = null;
        for (;;) {
          pauseForLock();
          if (budget <= 0) break;
          budget--; pages++;
          let r;
          try {
            r = await ctx.http(token ? `${url}?continuationToken=${encodeURIComponent(token)}` : url, { headers }, { retries: 1, leftMs: readMs, bodyStatus: envelopeCode });
          } catch (err) {
            // (titleHistory was just read with this key: a refusal here is about this list only)
            failure = err;
            break;
          }
          const page = parseAchievementTitles(r);
          // how the reply looks (keys and counts only, no values), to see what the list gives
          if (!shape) {
            const body = unwrap(r);
            const first = Array.isArray(body?.titles) ? body.titles[0] : null;
            shape = { ...outline(r), items: page.length, ...(first && typeof first === 'object' ? { item_keys: Object.keys(first).slice(0, 25) } : {}), paging: !!pagingOf(r).token };
            delete shape.stat_names;
          }
          found.push(...page);
          const next = pagingOf(r);
          if (!next.token || tokens.has(next.token) || !page.length) { token = null; break; }
          tokens.add(next.token);
          token = next.token;
          if (pages >= ACH_TITLES_PAGES || budget <= 0) break;
        }
        const refused = !!failure && !failure.rateLimited && (failure.auth || (failure.status >= 400 && failure.status < 500));
        // where the next read goes on from (a refused token: from the top)
        beyondTokens[key] = refused ? null : token;
        return { found, pages, failure, refused, shape };
      };
      const tries = {};
      const seen = new Set();
      let retrySoon = false;
      for (const [key, url] of sources) {
        if (budget <= 0) break;
        const r = await readList(key, url);
        let added = 0;
        for (const f of r.found) {
          if (listed.has(f.id) || HOME_TITLE_IDS.has(f.id) || !(f.earned > 0 || f.gamerscore > 0)) continue;
          if (account.config.include_apps !== 'on' && String(f.type || '').toLowerCase() === 'app') continue;
          // The fallback can repeat a game with older unlock information.
          // Keep the first accepted record for each ID in this pass.
          if (seen.has(f.id)) continue;
          seen.add(f.id);
          if (!beyond[f.id]) added++;
          beyond[f.id] = { name: f.name, last: f.last, devices: f.devices, earned: f.earned, gamerscore: f.gamerscore, max_gamerscore: f.max_gamerscore, total: f.total };
        }
        tries[key] = { pages: r.pages, titles: r.found.length, added, ...(r.shape ? { shape: r.shape } : {}), ...(r.failure ? { error: String(r.failure.message || r.failure).slice(0, 200) } : {}) };
        // A filtered row or a previously recovered title must not hide
        // older games available only on the player's list. Both lists
        // share the same quota, even when a refusal comes inside HTTP 200.
        if (r.failure && !r.refused) retrySoon = true;
        if (r.failure?.rateLimited || added) break;
      }
      // A transient failure on either list leaves its next page eligible
      // on a later sync after an hour. A permanent refusal waits a day.
      // (a read the phone had no time for is not a finished day's read either)
      beyondAt = retrySoon || paused ? Date.now() - ACH_TITLES_EVERY + 3_600_000 : Date.now();
      const first = tries.achievements || {};
      beyondInfo = { pages: first.pages ?? 0, titles: first.titles ?? 0, added: Object.values(tries).reduce((a, x) => a + x.added, 0), ...(first.error ? { error: first.error } : {}), sources: tries };
    }
    for (const [id, b] of Object.entries(beyond)) {
      // played again: titleHistory shows it, with its playtime
      if (listed.has(id)) { delete beyond[id]; continue; }
      const existing = ctx.getEntry(id);
      items.push({
        extId: id,
        title: b.name || existing?.title || id,
        // (a title that fell off titleHistory keeps the later last-played time it had there)
        lastPlayedAt: Math.max(b.last ?? 0, existing?.last_played_at ?? 0) || null,
        iconUrl: null,
        coverUrl: null,
        meta: {
          ...metaOf(existing),
          devices: b.devices?.length ? b.devices : metaOf(existing).devices,
          achievement: { ...(metaOf(existing).achievement || {}), currentAchievements: b.earned, currentGamerscore: b.gamerscore, ...(b.max_gamerscore != null ? { totalGamerscore: b.max_gamerscore } : {}), ...(b.total ? { totalAchievements: b.total } : {}) },
          beyond_cap: true,
        },
        // (it takes over an imported copy of the title - GameTrack's, TrueAchievements' - like any
        // title: the copy's hours are kept, see adopt in sync.js)
        ...keepTime(existing),
      });
    }
    const state = { ...account.state, xuid: xuidNow, stats_batch: batchState };
    // mergeState only sees properties present in the returned object.
    // Explicitly clear the marker after verification so presence can resume.
    if (verify) state.verify_xuid = undefined;
    // only titles actually waiting for budget (not skipped apps) - they are fetched by hourly back-fill syncs
    state.deferred_titles = [...new Set(deferredIds)];
    const since = id => id in deferredSince ? deferredSince[id] : (account.last_sync_at ?? null);
    state.unconfirmed_since = Object.fromEntries([...unconfirmed].map(id => [id, since(id)]));
    const pending = new Set([...state.deferred_titles, ...unconfirmed]);
    // Retain just the fields needed by an interrupted first import.
    state.pending_titles = {};
    for (const id of unconfirmed) {
      if (account.state.pending_titles?.[id]) state.pending_titles[id] = account.state.pending_titles[id];
    }
    for (const t of titles) {
      const id = String(t.titleId);
      if (!pending.has(id)) continue;
      const { name, type, devices, achievement, pfn, displayImage, titleHistory } = t;
      state.pending_titles[id] = { name, type, devices, achievement, pfn, displayImage,
        titleHistory: { lastTimePlayed: titleHistory?.lastTimePlayed ?? null } };
    }
    // deferred only because the app read a little at a time (the hour's budget had room): due again soon
    state.deferred_by = deferredIds.length && backgroundCap && budget <= 0 ? (ctx.background?.() ? 'background' : 'device') : null;
    state.deferred_since = Object.fromEntries(state.deferred_titles.map(id => [id, since(id)]));
    state.zero_checked = zeroChecked;
    state.zero_fix = ZERO_FIX;
    state.read_soon = readSoon;
    state.stat_failures = statFailures;
    // (only while a title still waits: once answered, it takes its usual place again)
    state.slow_reads = Object.fromEntries(state.deferred_titles.filter(id => slowReads[id]).map(id => [id, slowReads[id]]));
    if (nextRetry || account.state.next_stat_retry) state.next_stat_retry = nextRetry;
    state.unmetered = unmetered;
    state.echoed = Object.fromEntries(Object.entries(echoedAt).slice(-5000));
    if (samples.length) state.missing_minutes_samples = samples;
    state.beyond_cap = Object.fromEntries(Object.entries(beyond).sort((a, b) => (b[1].last ?? 0) - (a[1].last ?? 0)).slice(0, BEYOND_CAP_MAX));
    state.beyond_cap_at = beyondAt;
    state.beyond_cap_tokens = beyondTokens;
    delete state.beyond_cap_token;
    const deferred = state.deferred_titles.length;
    // Sessions Xbox may have kept from before tracking: once the library itself is read, on the
    // server, from what the hour has over the enrichment's reserve
    let dated = null;
    if (!phone && !deferred && account.last_sync_at) {
      // (half the hour stays free: achievements and live checks come before old history)
      const keep = Math.ceil(this.hourlyLimit(account) * 0.5);
      const got = await readActivity({ base: API, state: account.state, xuid: xuidNow, unwrap,
        tokenOf: (r) => pagingOf(r).token ?? (typeof unwrap(r)?.continuationToken === 'string' && unwrap(r).continuationToken ? unwrap(r).continuationToken : null),
        left: () => (ctx.stopped?.() ? 0 : (ctx.remainingBudget?.(this.hourlyLimit(account)) ?? 0) - keep),
        ask: (url) => ctx.http(url, { headers }, { retries: 0, bodyStatus: envelopeCode }) });
      if (got) { state.activity = got.activity; dated = got.dated; }
    }
    const retrying = deferredIds.some((id) => statFailures[id]);
    const wait = retrying
      ? `Xbox could not confirm playtime. ${deferred} ${deferred === 1 ? 'title' : 'titles'} deferred until the next sync.`
      : state.deferred_by ? `${deferred} ${deferred === 1 ? 'title' : 'titles'} left in this iPhone import. Keep Vestigo open to continue or come back later.`
      : deferred ? `${deferred} titles deferred to stay within the OpenXBL hourly limit - fetched by hourly back-fill syncs` : null;
    const unresolved = unconfirmed.size;
    const warning = [wait, unresolved ? `Xbox could not confirm playtime for ${unresolved} ${unresolved === 1 ? 'game' : 'games'}. Saved hours are unchanged. We’ll check again on the next sync.` : null]
      .filter(Boolean).join(' ') || null;
    // Complete means the library list can be checked for removals. A
    // failed stat for a listed title still has its prior entry in items.
    if (!state.persona && budget > 0 && ctx.several?.() && !ctx.background?.()) {
      // with several accounts here, the gamertag tells them apart (nice to have: a sync never fails on it)
      try {
        const me = unwrap(await ctx.http(`${API}/account`, { headers }, { retries: 0, bodyStatus: envelopeCode }));
        const tag = me?.profileUsers?.[0]?.settings?.find((s) => s?.id === 'Gamertag')?.value;
        if (typeof tag === 'string' && tag.trim()) state.persona = tag.trim().slice(0, 40);
      } catch { /* it is asked again at the next sync */ }
    }
    const complete = deferred === 0 && !capped && [...unconfirmed].every(id => onPage.has(id));
    return { items, state, warning, complete, capped, steamEchoes: echoes, ...(dated?.length ? { dated } : {}), info: { titles: pageSize, ...(unresolved ? { unresolved } : {}), missing_minutes: missing, deferred, ...(batchUnanswered ? { batch_unanswered: batchUnanswered } : {}), ...(programs ? { pc_programs: programs } : {}), ...(echoes.length ? { steam_echoes: echoes.length } : {}), ...(capped ? { capped: true } : {}), ...(Object.keys(state.beyond_cap).length ? { beyond_cap: Object.keys(state.beyond_cap).length } : {}), ...(beyondInfo ? { achievement_titles: beyondInfo } : {}) } };
  },

  async presence(account, ctx) {
    if (account.state.verify_xuid) return null;
    if ((ctx.remainingBudget?.(this.hourlyLimit(account)) ?? 1) < 3) return null; // leave room for syncs
    const raw = await ctx.http(`${API}/presence`, { headers: this.headers(account) }, { retries: 0, bodyStatus: laterCode });
    let profile;
    try { profile = xboxProfile(unwrap(raw), account.state.xuid); }
    catch (err) {
      if (!(err instanceof ProviderError)) throw err;
      return { playing: [], unverified: true, unavailable: 'Xbox could not confirm your profile.', shape: outline(raw) };
    }
    const { person: me, id: player } = profile;
    const playing = [];
    const seen = []; // everything reported, for diagnostics (which titles were skipped and why)
    for (const d of me?.devices || []) {
      // on a PC a running game is often not reported as the full-screen foreground title
      const pc = PC_DEVICE.test(String(d.type || ''));
      for (const t of d.titles || []) {
        const id = String(t.id ?? t.titleId ?? '');
        const row = { id, name: t.name || null, device: d.type || null, placement: t.placement || null, state: t.state || null, ...(t.lastModified ? { modified: t.lastModified } : {}) };
        seen.push(row);
        if (!id || HOME_TITLE_IDS.has(id) || (SHELL_NAMES.test(String(t.name || '').trim()) && !ctx.getEntry?.(id))) { row.skipped = 'home'; continue; }
        if (t.state && t.state !== 'Active') { row.skipped = 'inactive'; continue; }
        if (t.placement && !['Full', 'Fill', 'Snapped'].includes(t.placement) && !(pc && ctx.getEntry?.(id))) { row.skipped = 'background'; continue; }
        playing.push({ extId: id, title: t.name || null, device: d.type || null });
      }
    }
    // no devices at all: keep the reply's outline so diagnostics show what came back
    return { playing, seen, online: me?.state || null, ...(me?.devices ? {} : { shape: outline(raw) }), ...(player && !account.state.xuid ? { state: { xuid: player } } : {}) };
  },

  async enrich(account, entries, ctx) {
    const xuid = account.state.xuid;
    if (!xuid) return { updates: [] };
    const headers = this.headers(account);
    const gap = spacer(1000);
    const updates = [];
    // screenshots + game clips: two requests for the whole library, moments of real play. A long
    // back-fill runs every half hour and these date play from before it, so a day's runs share one read
    const captures = new Map();
    const reserve = Math.ceil(this.hourlyLimit(account) * 0.3);
    for (const kind of ['screenshots', 'gameclips']) {
      const key = `xbox:${kind}:${account.id}:${xuid}`;
      const known = ctx.cache?.get(key)?.value;
      if (known) { captureTimes(known, captures); continue; }
      if ((ctx.remainingBudget?.(this.hourlyLimit(account)) ?? 0) <= reserve) return { updates };
      try {
        await gap();
        const times = captureTimes(await ctx.http(`${API}/dvr/${kind}`, { headers }, { retries: 0, bodyStatus: laterCode }));
        const kept = [...times].flatMap(([titleId, list]) => list.map((ms) => ({ titleId, dateTaken: new Date(ms).toISOString() })));
        captureTimes(kept, captures);
        ctx.cache?.set(key, kept, CAPTURES_EVERY);
      } catch (err) {
        if (err.rateLimited) return { updates };
        ctx.warn?.(`Xbox ${kind}: ${err.message}`);
      }
    }
    const pages = { ...(account.state.ach_pages || {}) };
    for (const e of entries) {
      if (ctx.stopped?.()) break;
      if ((ctx.remainingBudget?.(this.hourlyLimit(account)) ?? 0) <= reserve) break;
      try {
        const r = await this.readAny(account, e, ctx, { headers, gap, reserve, pages });
        // the same replies carry the achievements themselves: no extra request. A list the budget
        // cut short is enriched again later, from where it stopped (its history waits for it)
        const anchors = [...r.replies.flatMap((x) => findUnlockTimes(x)), ...(captures.get(String(e.ext_id)) || [])];
        updates.push({ entryId: e.id, anchors, done: !r.resume, achievements: r.items, total: r.total, whole: r.whole, calls: r.calls, ...(r.resume ? { partial: true, resume: true } : {}) });
      } catch (err) {
        if (err.rateLimited || err.auth || err.blocked) break;
        const none = err.status === 404 || err.status === 400; // the title has no achievements
        updates.push({ entryId: e.id, anchors: captures.get(String(e.ext_id)) || [], done: none, away: noAnswer(err), ...(none ? { achievements: null, total: null } : {}) });
      }
    }
    return { updates, ...(JSON.stringify(pages) !== JSON.stringify(account.state.ach_pages || {}) ? { state: { ach_pages: pages } } : {}) };
  },

  /**
   * One title's achievements: achievements/player, then each further page its
   * pagingInfo.continuationToken names (?continuationToken=, as Xbox Live's own achievements
   * API takes it - OpenXBL passes it on). Modern and Xbox 360 lists page alike. A page is one
   * request: a further page is asked only while more than the reserve of the hour is left and
   * `budget` (shared by the run: { calls, max }) allows; the read stops on the last page, a
   * token seen before, an empty page or after ACH_PAGES pages. A read stopped early keeps what
   * it read and leaves where it stopped in `pages` (account.state.ach_pages: ext id -> { token,
   * pages, read, at, total }), so the next read goes on from there - unless the title was
   * played since its first page was read, or the token is refused (then from the first page).
   * Returns { items, replies, total (totalRecords), calls, resume (stopped early), whole (items
   * are the full list: read in one go) }; throws the error of a first page, or when no page could be read.
   */
  async readTitle(account, e, ctx, { headers, gap, reserve, pages, budget = { calls: 0, max: Infinity } }) {
    const url = `${API}/achievements/player/${encodeURIComponent(account.state.xuid)}/${encodeURIComponent(e.ext_id)}`;
    const key = String(e.ext_id);
    const room = () => !ctx.stopped?.() && budget.calls < budget.max && (ctx.remainingBudget?.(this.hourlyLimit(account)) ?? 0) > reserve;
    let from = pages[key];
    if (from && !(from.token && (e.last_session_at ?? 0) <= (from.at ?? 0))) from = null;
    const start = () => ({ token: from?.token ?? null, count: from?.pages ?? 0, total: from?.total ?? null, offset: from?.read ?? 0, at: from?.at ?? Date.now() });
    let { token, count, total, offset, at } = start();
    const seen = new Set(token ? [token] : []);
    const items = [];
    const replies = [];
    const calls0 = budget.calls;
    for (;;) {
      await gap(); budget.calls++;
      let r;
      try {
        r = await ctx.http(token ? `${url}?continuationToken=${encodeURIComponent(token)}` : url, { headers }, { retries: 0, bodyStatus: laterCode });
      } catch (err) {
        if (err.auth || (!from && !replies.length)) throw err;
        // a token from an earlier read that is refused (expired): from the first page again
        if (from && !replies.length && !err.rateLimited && err.status >= 400 && err.status < 500) {
          from = null;
          ({ token, count, total, offset, at } = start());
          seen.clear();
          if (room()) continue;
        }
        break; // keep what was read; go on from this page next time
      }
      replies.push(r);
      count++;
      const page = parseXboxAchievements(r, e.ext_id);
      for (const it of page) items.push({ ...it, sort: offset + items.length });
      const next = pagingOf(r);
      if (next.total != null) total = next.total;
      if (!next.token || seen.has(next.token) || !page.length || count >= ACH_PAGES) { token = null; break; }
      seen.add(next.token);
      token = next.token;
      if (!room()) break;
    }
    if (token) pages[key] = { token, pages: count, read: offset + items.length, at, total };
    else delete pages[key];
    // nothing read at all (the page to go on from failed): a failed attempt, not progress
    if (!replies.length) throw new Error('no page of the achievement list could be read');
    return { items, replies, total, calls: budget.calls - calls0, resume: !!token, whole: !token && !from };
  },

  /**
   * One title's achievements, whatever console it is for. achievements/player answers an Xbox 360
   * title with an empty list (or 404) for many of them: then the Xbox 360 lists are read instead
   * (read360). A list that still comes back empty while Xbox's own summary of the title says
   * achievements were unlocked is a failed read (an error without a status: tried again, given
   * up after 3 tries), never "this title has none" - that stored 0/0 for games with unlocks.
   */
  async readAny(account, e, ctx, opts) {
    const budget = opts.budget ?? { calls: 0, max: Infinity };
    const o = { ...opts, budget };
    let r = null;
    let none = null;
    try {
      r = await this.readTitle(account, e, ctx, o);
    } catch (err) {
      if (err.auth || err.rateLimited || err.blocked || !(err.status === 404 || err.status === 400) || !isXbox360(e)) throw err;
      none = err;
    }
    if ((none || (!r.items.length && !r.resume)) && isXbox360(e)) {
      const room = () => !ctx.stopped?.() && budget.calls < budget.max && (ctx.remainingBudget?.(this.hourlyLimit(account)) ?? 0) > o.reserve;
      if (room()) {
        const x = await this.read360(account, e, ctx, o);
        x.calls += r?.calls ?? 1;
        // (the full list without a single unlock, for a title Xbox says has some, is a failed read too)
        if (x.items.some((a) => a.unlocked) || !reportedUnlocks(e)) return x;
      }
    }
    if (none) {
      if (reportedUnlocks(e)) throw new Error('Xbox says achievements were unlocked, but none could be read');
      throw none;
    }
    if (!r.items.length && !r.resume && reportedUnlocks(e)) throw new Error('Xbox says achievements were unlocked, but the list came back empty');
    return r;
  },

  /**
   * An Xbox 360 title's achievements from OpenXBL's two Xbox 360 lists: achievements/x360 (what
   * you earned, with unlock times) and achievements/player/{xuid}/title (every achievement of the
   * title; its unlocked flags and times are placeholders), merged by id - the earned list decides
   * what is unlocked. Each is read page by page (continuationToken), ACH_PAGES at most. The earned
   * list must be read (a 404 = nothing earned); without the full list the title is what was
   * earned, not whole (imported rows are kept) and its total is Xbox's own count when known.
   * Returns readTitle's shape (replies: the earned list's only - the full list's times are not real).
   */
  async read360(account, e, ctx, { headers, gap, reserve, budget }) {
    const xuid = encodeURIComponent(account.state.xuid);
    const id = encodeURIComponent(e.ext_id);
    const calls0 = budget.calls;
    const room = () => !ctx.stopped?.() && budget.calls < budget.max && (ctx.remainingBudget?.(this.hourlyLimit(account)) ?? 0) > reserve;
    const readAll = async (url) => {
      const replies = [];
      const items = [];
      const seen = new Set();
      let token = null;
      let total = null;
      let cut = false;
      for (;;) {
        await gap(); budget.calls++;
        const r = await ctx.http(token ? `${url}?continuationToken=${encodeURIComponent(token)}` : url, { headers }, { retries: 0, bodyStatus: laterCode });
        replies.push(r);
        const page = parseXboxAchievements(r, e.ext_id);
        items.push(...page);
        const next = pagingOf(r);
        if (next.total != null) total = next.total;
        if (!next.token || seen.has(next.token) || !page.length) break;
        if (replies.length >= ACH_PAGES) { cut = true; break; }
        seen.add(next.token);
        token = next.token;
        if (!room()) { cut = true; break; }
      }
      return { replies, items, total, cut };
    };
    // (the key was good for achievements/player a moment ago: a 401/403 here is about these lists,
    // a failed read of this title - not a reason to stop reading every other title)
    const own = (err) => (err.auth ? Object.assign(new Error(err.message), { status: err.status }) : err);
    let earned;
    try {
      earned = await readAll(`${API}/achievements/x360/${xuid}/title/${id}`);
    } catch (err) {
      if (err.auth || err.rateLimited || err.blocked || !(err.status === 404 || err.status === 400)) throw own(err);
      earned = { replies: [], items: [], total: null, cut: false };
    }
    // the full list: 404 = Xbox has none for the title (the earned list is all there is); any other
    // failure fails the read (tried again, given up after 3); no budget left = read on later
    let full = null;
    let later = false;
    if (room()) {
      try {
        full = await readAll(`${API}/achievements/player/${xuid}/title/${id}`);
      } catch (err) {
        if (err.auth || err.rateLimited || err.blocked || !(err.status === 404 || err.status === 400)) throw own(err);
      }
    } else later = true;
    const won = new Map(earned.items.filter((a) => a.unlocked).map((a) => [a.id, a]));
    const items = [];
    const ids = new Set();
    for (const a of full?.items || []) {
      if (ids.has(a.id)) continue;
      ids.add(a.id);
      const w = won.get(a.id);
      const fill = (k) => a[k] ?? w?.[k] ?? null;
      items.push({
        ...a, name: fill('name'), description: fill('description'), icon_url: fill('icon_url'), points: fill('points'), hidden: fill('hidden'),
        unlocked: !!w, unlocked_at: w ? w.unlocked_at : null,
      });
    }
    for (const a of earned.items) {
      if (ids.has(a.id)) continue;
      ids.add(a.id);
      items.push(a);
    }
    items.forEach((a, i) => { a.sort = i; });
    const whole = !!full && !full.cut && full.items.length > 0 && !earned.cut;
    const reported = Number(metaOf(e).achievement?.totalAchievements) || null;
    const total = whole ? items.length : Math.max(items.length, full?.total ?? 0, earned.total ?? 0, reported ?? 0) || null;
    // the full list left for later (no budget): what was earned is kept, the title stays due
    if (later) return { items, replies: earned.replies, total, calls: budget.calls - calls0, resume: true, whole: false };
    // only part of the title known and no count of all of it: it would show as complete - a failed
    // read instead (tried again, then shown as not read, never as 100%)
    if (items.length && !whole && !(total > items.length)) throw new Error('only the earned part of this Xbox 360 list could be read, and Xbox gives no total');
    return { items, replies: earned.replies, total, calls: budget.calls - calls0, resume: false, whole };
  },

  /**
   * Read titles' achievements again (played since they were read, or never read): one
   * achievements/player request per page of a title (most have one), only while more than 30%
   * of the hour's budget is left (like enrichment), at most `maxCalls` requests. A title the
   * budget cut short is marked to be read on later (partial, resume), not as read.
   */
  async achievements(account, entries, ctx, { maxCalls = 10 } = {}) {
    const xuid = account.state.xuid;
    if (!xuid) return { updates: [] };
    const headers = this.headers(account);
    const gap = spacer(1000);
    const reserve = Math.ceil(this.hourlyLimit(account) * 0.3);
    const updates = [];
    const budget = { calls: 0, max: maxCalls };
    const pages = { ...(account.state.ach_pages || {}) };
    for (const e of entries) {
      if (ctx.stopped?.() || budget.calls >= maxCalls) break;
      if ((ctx.remainingBudget?.(this.hourlyLimit(account)) ?? 0) <= reserve) break;
      const calls0 = budget.calls;
      try {
        const r = await this.readAny(account, e, ctx, { headers, gap, reserve, pages, budget });
        updates.push({ entryId: e.id, achievements: r.items, total: r.total, done: true, whole: r.whole, calls: r.calls, ...(r.resume ? { partial: true, resume: true } : {}) });
      } catch (err) {
        if (err.rateLimited || err.auth || err.blocked) break;
        const none = err.status === 404 || err.status === 400;
        updates.push({ entryId: e.id, done: none, away: noAnswer(err), calls: budget.calls - calls0, ...(none ? { achievements: null, total: null } : {}) });
      }
    }
    return { updates, ...(JSON.stringify(pages) !== JSON.stringify(account.state.ach_pages || {}) ? { state: { ach_pages: pages } } : {}) };
  },
};
