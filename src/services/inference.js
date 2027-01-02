// History inference: decide *when* pre-tracking playtime most likely happened.
//
// Platforms only tell us lifetime totals, so a first import would otherwise dump hundreds
// of hours onto import day. Instead every bit of evidence we have is combined:
//
//   evidence                         source                              effect
//   ------------------------------   ---------------------------------   -------------------------------
//   last played                      Steam rtime_last_played, PSN,       hard end of the window
//                                    Xbox lastTimePlayed, CSV
//   first played                     PSN firstPlayedDateTime, CSV        hard start of the window
//   recent minutes (N days)          Steam playtime_2weeks               exact minutes inside last N days
//   play count                       PSN playCount                       number of play days / burst length
//   achievement/trophy unlocks       Steam GetPlayerAchievements,        activity anchors (when play
//                                    Xbox achievements                   actually happened)
//   date added / purchased           CSV date_added, first seen in a     lower bound for the start
//                                    later sync
//   release date                     Steam store (early access first)    lower bound (can't play earlier)
//   account created                  Steam GetPlayerSummaries            lower bound
//   manual override                  user (game page)                    replaces start/end
//
// Minutes are spread over the window with a "burst then taper" shape (people play a game
// intensely after starting it, then return occasionally, with a bump near the last session),
// anchors add weight on the days achievements were earned, each day is capped at a
// plausible maximum and days with only a few minutes are folded into busier ones.
// The result is stored as 'estimate' sessions: charted (and flagged) in stats, excluded
// from streaks; anything we can't date at all stays 'baseline' (lifetime totals only).

import { knownLaunch, localDay } from './release-evidence.js';
import { tx, libraryLease, statsOutgrown } from '../db.js';
import { HttpError, prepared } from '../util.js';
import { flushRollups } from './rollup.js';
import { inferMonths } from './monthhours.js';
import { spreadByDay, dayCalendar } from './stats.js';

export const INFER_VERSION = 11; // 11: a first day before the release or account date stands (only those games are dated again, see pendingIds); 10: a first unlock too close to the end to hold the hours is no start; 9: a lone unlock years after last played is one sitting, not a stretch to it; 8: your end date caps recent play; dates before 1995 and typed 1970 dates kept (re-dates every library once)
// a lone later visit: at most this many unlocks, this long after the last played date
const LONE_UNLOCKS = 3;
const LONE_GAP = 365 * 86_400_000;
const LONE_SITTING = 60; // minutes given to that sitting (a quarter of the hours at most)
// the most a first unlock leaves room for as the start of play: 8 hours, and 4 more for each day to the end
const HINT_BASE = 480;
const HINT_PER_DAY = 240;
// what a day with an unlock draws of a game's hours, and the most all of them draw together
const ANCHOR_DAY = 240;
const ANCHOR_SHARE = 0.9;
const HINT_UNLOCKS = 5; // this many unlocks in those days do show a run of long days
const DAY = 86_400_000;
const MIN = 60_000;
// A platform time before this is a placeholder, not a date: Steam reports a last played time of
// 1 Jan 1970 + one day for games last played before it kept the date
const REAL_FROM = Date.UTC(1971, 0, 1);
/** The time, or null for a placeholder (zero, 1970, not a number). */
export const realTime = (t) => (Number.isFinite(t) && t >= REAL_FROM ? t : null);

function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
function addDays(t, n) { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); }
// Start from the previous real day. Some clocks jump over midnight,
// or even an entire calendar date. Derive the next boundary afresh.
function nextLocalDay(t) {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
}
function daysBetween(a, b) { return Math.round((startOfDay(b) - startOfDay(a)) / DAY); }

/**
 * Allocate `minutes` across days [0, n) using weights, honoring a per-day cap and a
 * minimum per active day. Returns an array of minutes per day (floats).
 */
export function allocate(minutes, weights, { cap = 600, minDay = 15, floors = null } = {}) {
  const n = weights.length;
  const alloc = new Array(n).fill(0);
  if (!n || minutes <= 0) return alloc;
  const caps = Array.isArray(cap) ? cap : null;
  const capOf = (i) => (caps ? caps[i] : cap);
  // days that were certainly played (an unlock that day) get their minimum sitting first, within
  // the day's room; the rest is spread as usual, so a small total no longer lands beside the proof
  if (Array.isArray(floors)) {
    const base = floors.map((f, i) => Math.max(0, Math.min(Number(f) || 0, capOf(i))));
    const need = base.reduce((a, x) => a + x, 0);
    if (need > 0 && need <= minutes) {
      const rest = allocate(minutes - need, weights, { cap: Array.from({ length: n }, (_, i) => capOf(i) - base[i]), minDay });
      return rest.map((v, i) => v + base[i]);
    }
  }
  if (minutes < minDay) {
    // too little to spread: put it all on the most likely day that has room
    let best = -1;
    for (let i = 0; i < n; i++) if (capOf(i) >= minutes && (best < 0 || weights[i] > weights[best])) best = i;
    if (best < 0) for (let i = 0; i < n; i++) if (best < 0 || capOf(i) > capOf(best)) best = i;
    alloc[best] = Math.min(minutes, capOf(best));
    return alloc;
  }
  // 1) proportional water-filling under the per-day caps
  const open = weights.map((w, i) => capOf(i) > 0);
  if (!open.some(Boolean)) return alloc;
  for (let iter = 0; iter < 50; iter++) {
    let wsum = 0; let fixed = 0;
    for (let i = 0; i < n; i++) if (open[i]) wsum += weights[i] > 0 ? weights[i] : 1e-9; else fixed += alloc[i];
    const rest = minutes - fixed;
    if (rest <= 0 || !wsum) break;
    let changed = false;
    for (let i = 0; i < n; i++) {
      if (!open[i]) continue;
      alloc[i] = (rest * (weights[i] > 0 ? weights[i] : 1e-9)) / wsum;
      if (alloc[i] > capOf(i)) { alloc[i] = capOf(i); open[i] = false; changed = true; }
    }
    if (!changed) break;
  }
  // 2) days too small to be a real session: gather them into the next days with room, so a
  //    long low-intensity tail stays spread over its period instead of moving to busy days
  let carry = 0; let lastKept = -1;
  for (let i = 0; i < n; i++) {
    const v = alloc[i] + carry;
    if (v >= minDay && capOf(i) >= minDay) {
      const put = Math.min(v, capOf(i));
      alloc[i] = put; carry = v - put; lastKept = i;
    } else { carry = v; alloc[i] = 0; }
  }
  if (carry > 0) {
    // leftovers at the end go to the last kept day(s) with room, else the heaviest day
    for (let i = n - 1; i >= 0 && carry > 1e-9; i--) {
      if (alloc[i] <= 0 && lastKept >= 0) continue;
      const room = capOf(i) - alloc[i];
      if (room <= 0) continue;
      const put = Math.min(room, carry); alloc[i] += put; carry -= put;
    }
    // the kept days are full: what still makes a day of its own goes to the likeliest free days
    // (a smaller remainder is left out, rather than become a day of a few minutes)
    if (lastKept >= 0 && carry >= minDay) {
      const free = [];
      for (let i = 0; i < n; i++) if (alloc[i] <= 0 && capOf(i) >= minDay) free.push(i);
      free.sort((a, b) => weights[b] - weights[a] || b - a);
      for (const i of free) {
        if (carry < minDay) break;
        alloc[i] = Math.min(capOf(i), carry); carry -= alloc[i];
      }
    }
  }
  return alloc;
}

function chunkDays(dayStart, alloc, { maxRun = 7, hardStart = -Infinity, hardEnd = Infinity, caps = null, nextDay = nextLocalDay } = {}) {
  // merge consecutive active days (similar volume) into chunks to keep row counts small.
  // A chunk's minutes are later spread evenly over its time (charts, shared day load), so only
  // whole 24-hour days merge (not a DST day, not the first/last day cut at the hard start/end),
  // and only while the even share stays within every merged day's cap.
  const chunks = [];
  let cur = null;
  let next = dayStart;
  for (let i = 0; i < alloc.length; i++) {
    const start = next;
    next = nextDay(start);
    const m = alloc[i];
    if (m <= 0) { cur = null; continue; }
    const whole = next - start === DAY && start >= hardStart && next - 1 <= hardEnd;
    const cap = caps ? caps[i] : Infinity;
    if (cur && whole && cur.days < maxRun && Math.abs(m - cur.minutes / cur.days) <= Math.max(10, 0.35 * (cur.minutes / cur.days))
      && (cur.minutes + m) / (cur.days + 1) <= Math.min(cur.cap, cap) + 1e-9) {
      cur.minutes += m; cur.days++; cur.end = next - 1; cur.cap = Math.min(cur.cap, cap);
    } else {
      cur = { start, end: next - 1, minutes: m, days: 1, cap };
      chunks.push(cur);
    }
    if (!whole) cur = null; // a short or long day stands alone
  }
  // day granularity must never cross the hard start (first played) or end (last played / start of tracking)
  for (const c of chunks) {
    if (c.start < hardStart) c.start = hardStart;
    if (c.end > hardEnd) c.end = hardEnd;
    if (c.start >= c.end) c.start = c.end - 60_000;
  }
  return chunks;
}

/**
 * Integer-round chunk minutes while preserving the total exactly. The recent-play counter's
 * chunks round among themselves first, so its minutes stay exactly inside its window.
 */
function roundChunks(chunks, total) {
  const out = chunks.map((c) => ({ ...c, minutes: Math.floor(c.minutes) }));
  let rest = Math.round(total) - out.reduce((a, c) => a + c.minutes, 0);
  const order = chunks.map((c, i) => [c.minutes - Math.floor(c.minutes), i]).sort((a, b) => b[0] - a[0]);
  let recent = Math.min(rest, Math.round(order.reduce((a, [f, i]) => a + (chunks[i].why === 'recent' ? f : 0), 0)));
  for (const [, i] of order) if (chunks[i].why === 'recent' && recent > 0) { out[i].minutes++; recent--; rest--; }
  for (const [, i] of order) if (chunks[i].why !== 'recent' && rest > 0) { out[i].minutes++; rest--; }
  for (let k = 0; rest > 0 && order.length; k = (k + 1) % order.length, rest--) out[order[k][1]].minutes++;
  return out.filter((c) => c.minutes > 0);
}

/**
 * @param {object} e evidence
 * @param {number} e.minutes            pre-tracking minutes to place
 * @param {number} e.trackingStart      when tracking began (nothing can be placed after it)
 * @param {number} [e.lastPlayedAt]
 * @param {number} [e.firstPlayedAt]
 * @param {number} [e.playCount]
 * @param {number[]} [e.anchors]        activity timestamps (achievement unlocks, ...)
 * @param {{minutes:number, days:number}} [e.recent]  minutes known to be in the last N days
 * @param {number} [e.dateAdded]
 * @param {number} [e.releaseAt]
 * @param {number} [e.accountCreatedAt]
 * @param {{start?:number,end?:number}} [e.manual]
 * @param {'auto'|'undated'|'conflicting'} [e.mode]
 */
// Tuned against simulated burst, steady and binge players (month-level placement error).
export const SHAPE = { tail: 0.05, tauMult: 1, endBump: 0.6, countTau: 1.2, unknownStartPace: 30 };
export const STYLE_BINS = 20;
const STYLE_PRIOR_GAMES = 5;
const STYLE_MIN_GAMES_UNBOUNDED = 20; // games needed before learning also shapes start-less history // how many games' worth of evidence the default shape is worth
const binOfBack = (d) => { for (let b = 0; b < BACK_BINS.length - 1; b++) if (d < BACK_BINS[b + 1]) return b; return BACK_BINS.length - 2; };

/**
 * A window answered by period ("mostly played in 2018", "Apr – Jun") rather than by day: it starts
 * on the 1st of a month at noon and ends on the last day of a month at 8 pm, as the Improve history
 * answers and the date fields save them. Its first day is no more the start of play than any other.
 */
export function looksCoarse(m) {
  if (!m?.start || !m?.end || m.confirmed) return false;
  const s = new Date(m.start); const en = new Date(m.end);
  return s.getDate() === 1 && s.getHours() === 12 && s.getMinutes() === 0
    && new Date(addDays(m.end, 1)).getDate() === 1 && en.getHours() === 20 && en.getMinutes() === 0
    && m.end - m.start >= 27 * DAY;
}

export function inferHistory(e, { pacePerDay = 90, maxPerDay = 600, minDay = 15, dayRoom = null, removed = [], nextDay = nextLocalDay, shape = SHAPE, style = null } = {}) {
  // placeholders (Steam's 1970 last played) are no evidence at all
  // (dates you typed are always real, also in 1970: only a platform's 1970 is a placeholder)
  const typed = (t) => (Number.isFinite(t) && t > 0 ? t : undefined);
  const man = e.manual ? { ...e.manual, start: typed(e.manual.start), end: typed(e.manual.end) } : null;
  e = {
    ...e, lastPlayedAt: realTime(e.lastPlayedAt), firstPlayedAt: realTime(e.firstPlayedAt), dateAdded: realTime(e.dateAdded),
    releaseAt: realTime(e.releaseAt), accountCreatedAt: realTime(e.accountCreatedAt), anchors: (e.anchors || []).filter((a) => realTime(a) != null),
    manual: man && (man.start != null || man.end != null) ? man : null,
  };
  if (e.placed && e.placed.minutes === e.minutes) return e.placed; // (dated from the platform's own months: monthhours.js)
  // a period you answered is spread evenly over it: no burst after its first day
  const coarse = !!(e.manual && (e.manual.coarse ?? looksCoarse(e.manual)));
  // learned player style (see learnStyle): blended with the default shape by evidence size
  const lambda = style?.samples?.length >= 3 ? style.games / (style.games + STYLE_PRIOR_GAMES) : 0;
  // a first played date (yours or the platform's) is a hard start: nothing is dated before it,
  // and what does not fit after it stays undated instead of being moved earlier. Within its day
  // it holds to the minute while it is before the end; a window with no length (first and last
  // played given as the same date) keeps that day up to the end
  const hardStart = e.manual?.start ?? e.firstPlayedAt ?? null;
  const startIn = (hardEnd) => (hardStart != null && hardStart < hardEnd ? hardStart : -Infinity);
  // per-day capacity in whole minutes (rounding never tips a day over): this game's own cap,
  // limited by what other games already use that day and by the time the day has after the
  // hard start and before `hardEnd` (a first day that begins at first played, a last day that
  // ends at last played / start of tracking). A day you deleted has no room at all
  const capsFor = (d0, n, hardEnd) => {
    let next = d0;
    return Array.from({ length: n }, () => {
      const day = next;
      next = nextDay(day);
      if (removed.some(([from, to]) => from < next && to >= day)) return 0;
      const time = (Math.min(next, hardEnd) - Math.max(day, startIn(hardEnd))) / 60_000;
      return Math.max(0, Math.floor(Math.min(maxPerDay, dayRoom ? dayRoom(day) : Infinity, time) + 1e-6));
    });
  };
  // an unlock is proof of play that day: at least the minimum sitting lands on it (E-7)
  const anchorFloors = (d0, n, end) => {
    const f = new Array(n).fill(0);
    for (const a of anchors) if (a >= d0 && a <= end) { const i = daysBetween(d0, a); if (i >= 0 && i < n) f[i] = minDay; }
    return f;
  };
  const total = Math.max(0, Math.round(e.minutes || 0));
  const result = { chunks: [], undated: 0, confidence: null, window: null, reasons: [] };
  if (!total) return result;
  if (e.mode === 'conflicting') {
    result.undated = total;
    result.reasons.push('Check the dates in your import. These hours count toward your total but have no chart dates.');
    return result;
  }
  if (e.mode === 'undated') { result.undated = total; result.reasons.push('Charting disabled for this game'); return result; }
  const T = e.trackingStart || Date.now();
  // a last played time after tracking began (the platform's clock ahead of ours, a game running
  // during the import) says the history ran up to tracking start
  const lastPlayed = e.lastPlayedAt ? Math.min(e.lastPlayedAt, T) : null;
  // the release and account dates bound the start, unless the game was last played before that
  // day (early access, a re-release's store date) or it is after tracking began: then they are
  // wrong for this play and bound nothing, instead of leaving no window at all
  // (dates you set can go further back: a game from the 80s played on its own console)
  // (a platform date before 1995 - a game last played in 1994 - moves the floor back too, ten years
  // before it, so its history is spread out instead of crammed into that one day)
  const OLD = Date.UTC(1995, 0, 1);
  const earliest = Math.min(OLD, ...[e.manual?.start].filter((t) => t != null).map(startOfDay),
    ...[e.manual?.end, lastPlayed, e.firstPlayedAt].filter((t) => t != null && t < OLD).map((t) => startOfDay(t) - 3653 * DAY));
  const bound = Math.max(e.releaseAt || 0, e.accountCreatedAt || 0, earliest);
  const lastKnown = e.manual?.end ?? lastPlayed;
  const lower0 = startOfDay(bound) > (lastKnown ?? T) ? earliest : bound;
  // unlock times from before the hard start are no evidence of play after it (as the last
  // activity they would end the window before it began, leaving everything undated)
  const anchors = (e.anchors || []).filter((a) => a >= earliest && a <= T && (hardStart == null || a >= hardStart)).sort((a, b) => a - b);
  // an unlock is play: a release or account date after it bounds nothing before it (early
  // access, a deluxe edition's head start, the store date of a re-release)
  // (so is a first day: yours, or the platform's first played time. A period you answered, "mostly
  // 2020", is not one: the release still bounds it)
  const firstDay = e.manual?.start != null ? (coarse ? null : e.manual.start) : e.firstPlayedAt;
  const lower = Math.min(lower0, ...[anchors[0], firstDay].filter((t) => t != null));
  let remaining = total;
  const conf = [];

  // 1) Minutes known to be recent (Steam's 2-week counter): place them inside that window,
  //    never before the first or after the last played time, with a bump on the last-played day.
  let upper = lastPlayed ?? T;
  let latest = T; // where history can end at all: tracking start, or the day before the counter's days
  // an end date you set caps the counter too: nothing is placed after it, and a counter whose days
  // all fall after it has nothing to place (its minutes join the rest, inside your dates)
  const manEnd = e.manual?.end ?? null;
  const wStart0 = Math.max(lower, hardStart ?? -Infinity, T - (e.recent?.days || 14) * DAY);
  if (e.recent?.minutes > 0 && (manEnd == null || startOfDay(manEnd) >= startOfDay(wStart0))) {
    const r = Math.min(e.recent.minutes, remaining);
    const wStart = wStart0;
    // a last-played date older than the recent window contradicts the counter: trust the counter
    if (upper < wStart) upper = T;
    if (manEnd != null) upper = Math.min(upper, manEnd);
    const wEnd = Math.max(wStart, upper);
    const d0 = startOfDay(wStart);
    const n = daysBetween(d0, wEnd) + 1;
    const last = n - 1;
    const weights = Array.from({ length: n }, (_, i) => 1 + 3 * Math.exp(-((last - i) ** 2) / 4)
      + anchors.reduce((a, t) => a + 2 * Math.exp(-((daysBetween(d0, t) - i) ** 2) / 2), 0));
    const hardEnd = Math.min(T, wEnd);
    const caps = capsFor(d0, n, hardEnd);
    const alloc = allocate(r, weights, { cap: caps, minDay, floors: anchorFloors(d0, n, wEnd) });
    const placed = alloc.reduce((a, x) => a + x, 0);
    result.chunks.push(...chunkDays(d0, alloc, { hardStart: startIn(hardEnd), hardEnd, caps, nextDay }).map((c) => ({ ...c, confidence: 'medium', why: 'recent' })));
    remaining -= placed;
    conf.push('medium');
    result.reasons.push(`${Math.round(placed)} min placed in the last ${e.recent.days || 14} days (platform's recent-play counter)`);
    // the rest happened before the recent window (whose days start at d0: never share a day with it)
    upper = Math.min(upper, d0 - 1);
    latest = d0 - 1;
  }

  if (remaining > 0.5) {
    // dates you set replace the platform's last played date: it neither cuts your end short nor
    // ends the history before your start (which left all of it undated)
    const yours = e.manual?.end != null || (e.manual?.start != null && lastPlayed != null && lastPlayed < e.manual.start);
    if (yours) upper = latest;
    let end = e.manual?.end ?? (!yours && lastPlayed != null && lastPlayed <= upper ? lastPlayed : null);
    // played in the counter's days (last played inside them): the older history ran up to the day
    // before them, however old its unlocks are - an unlock is a day of that history, not its end
    // (it ended 2,800 minutes in the five days before a 2022 unlock, three years of play unplaced)
    const recentEnd = end == null && e.recent?.minutes > 0 && !yours && lastPlayed != null && lastPlayed > upper;
    if (recentEnd) end = upper;
    const anchorMax = anchors.filter((a) => a <= upper).at(-1);
    if (end == null && anchorMax) end = anchorMax;
    // an unlock after the platform's last played date is play after it: that date is stale (another
    // version of the title, a console that synced late), so the history runs to the last unlock
    let stale = false;
    const unlockLast = anchors.filter((a) => a <= latest).at(-1);
    // ... unless those unlocks are a lone visit years later (a few unlocks within a week, over a year
    // after the last played date): one sitting then, the history up to the last played date. Spread
    // to the unlock, 11 hours of PUBG ran thinly over eight years.
    const later = end != null ? anchors.filter((a) => a > end && a <= latest) : [];
    const lone = e.manual?.end == null && !yours && later.length > 0 && later.length <= LONE_UNLOCKS
      && later[0] - end > LONE_GAP && later.at(-1) - later[0] <= 7 * DAY;
    if (lone) {
      // (the sitting that ended with its last unlock: within that day's room and after a first played time)
      const u = Math.min(T, later.at(-1));
      const from = Math.max(startOfDay(u), hardStart ?? -Infinity);
      const m = Math.floor(Math.min(LONE_SITTING, remaining / 4, capsFor(startOfDay(u), 1, u)[0], (u - from) / MIN));
      if (m >= 1) {
        result.chunks.push({ start: u - m * MIN, end: u, minutes: m, days: 1, cap: m, why: 'history', confidence: 'medium' });
        remaining -= m;
        result.reasons.push('An achievement unlocked long after the platform\'s last played date: one sitting then, the rest up to that date');
      }
    } else if (e.manual?.end == null && !yours && end != null && unlockLast > end) { stale = unlockLast - end > DAY; end = unlockLast; upper = Math.max(upper, end); }
    if (end == null && e.recent?.minutes > 0) end = upper; // known to be before the recent window
    if (end != null) end = Math.min(end, upper);
    // an end at exactly midnight (tracking began at 00:00) leaves no time on that day
    if (end != null && end === startOfDay(end)) end -= 1;
    // without a hard start the first unlock or the date added hints at it - unless that day is
    // after the end (bought after playing a shared copy, unlocks later than a stale last played
    // date): such a hint says nothing about the start, and as one it packed everything into the
    // last days before the end
    const limit = end ?? upper;
    let start = hardStart ?? [anchors[0], e.dateAdded].find((t) => t != null && startOfDay(t) <= limit) ?? null;
    // a stale last played date is still a day it was played: the history runs from it (or an
    // earlier hint) to the last unlock, never packed into the days of the unlocks alone
    if (stale && hardStart == null) start = Math.min(start ?? Infinity, lastPlayed);
    // ... and unless the days from it to the end cannot hold the hours at a pace anyone keeps up
    // (8 hours and 4 more for each day: of 685 games with real hours and unlocks, 2% went faster),
    // and too few unlocks show that it was such a run. Play began before that unlock then, and how
    // long before is not known: as a start, one unlock the day before last played packed 17 hours
    // of a game into those two days.
    if (hardStart == null && start != null && end != null && anchors.length < HINT_UNLOCKS
      && remaining > HINT_BASE + HINT_PER_DAY * Math.max(0, (end - start) / DAY)) start = null;
    const knownStart = start != null;
    const knownEnd = end != null;
    const burstDays = Math.max(1, Math.ceil(remaining / pacePerDay), e.playCount ? Math.ceil(e.playCount * shape.countTau) : 0);
    // only a start: the burst follows it - or the release, for a game bought before that
    if (!knownEnd && knownStart) end = Math.min(upper, addDays(Math.max(start, lower), burstDays));
    // the same for an end worked out here (the day before the recent-play counter's days, the
    // last unlock): a release or account date on a later day bounds nothing
    const floor = end != null && startOfDay(lower) > end ? earliest : lower;

    if (!knownEnd && !knownStart) {
      result.undated = Math.round(remaining);
      result.reasons.push('No dates available - kept as undated history (lifetime totals only)');
    } else if (hardStart != null && Math.max(start, floor) > end) {
      // nothing is left between the hard start and the end (first played inside the recent-play
      // window, or after last played): the rest stays undated instead of being moved earlier
      result.undated += Math.round(remaining);
      result.reasons.push('The rest does not fit after the first played date - kept as undated history');
    } else {
      // unknown start: games are played over a much longer span than their raw hours suggest
      // (this player's own pace - minutes per day of a game's life - when it has been learned)
      // learned: as far back as the player's most similar games reach before their last session
      // (only with enough fully tracked games: a start-less guess from a handful, or from unlock times alone, does more harm than good)
      const back = lambda && !knownStart && (style.tracked ?? 0) >= STYLE_MIN_GAMES_UNBOUNDED ? neighbours(style, remaining, null, 'back') : null;
      const defSpan = Math.ceil(remaining / shape.unknownStartPace);
      const span0 = back ? Math.round((1 - lambda) * defSpan + lambda * back.spans[back.spans.length >> 1]) : defSpan;
      if (!knownStart) start = addDays(end, -Math.max(burstDays, span0));
      start = Math.max(start, floor);
      if (start > end) start = startOfDay(end);
      const hardEnd = Math.min(T, end);
      // make room if even capped days cannot hold everything
      let d0 = startOfDay(start);
      let n = daysBetween(d0, end) + 1;
      const needed = Math.ceil(remaining / maxPerDay);
      if (n < needed && hardStart == null) {
        d0 = startOfDay(Math.max(floor, addDays(end, -needed + 1)));
        n = daysBetween(d0, end) + 1;
      }
      const origStart = d0;
      const tailW = shape.tail;
      // learned profile over the game's life: by position in a known span, or (start unknown)
      // by days before the last session
      let prof = null;
      if (back) prof = (i, off, endIdx) => { const b = binOfBack(endIdx - i); return back.avg[b] / (BACK_BINS[b + 1] - BACK_BINS[b]); };
      else if (lambda && knownStart && knownEnd && !coarse) {
        const rel = neighbours(style, remaining, n, 'rel').avg;
        prof = (i, off, endIdx, span) => rel[Math.min(STYLE_BINS - 1, Math.floor((Math.max(0, i - off) / (span + 1)) * STYLE_BINS))];
      }
      const build = (dStart, len) => {
        const endIdx = len - 1;
        const off = daysBetween(dStart, origStart); // days added before the original start (when widened)
        const tau = Math.max(1, Math.min(burstDays * shape.tauMult, len));
        const tauEnd = Math.max(2, tau / 3);
        const anchorIdx = anchors.filter((a) => a >= dStart && a <= end).map((a) => daysBetween(dStart, a));
        const anchorDays = [...new Set(anchorIdx)];
        const span = Math.max(1, endIdx - off);
        const raw = Array.from({ length: len }, (_, i) => {
          if (coarse) return 1;
          // days added before the known start (room for what its days could not hold) take only
          // the overflow: a fraction of the start day's weight, fading backwards
          if (i < off) return 0.25 * Math.exp(-(off - i) / 2) * (knownStart ? 1 : 0.6) + tailW / 4;
          let w = (knownStart ? 1 : 0.6) * Math.exp(-Math.max(0, i - off) / tau) + tailW;
          if (knownEnd) w += shape.endBump * Math.exp(-(endIdx - i) / tauEnd);
          return w;
        });
        let base = raw;
        if (prof) {
          // blend the default curve with the player's learned profile (both normalised)
          const p = Array.from({ length: len }, (_, i) => prof(i, off, endIdx, span) + 1e-6);
          const rawSum = raw.reduce((a, x) => a + x, 0) || 1;
          const pSum = p.reduce((a, x) => a + x, 0) || 1;
          base = raw.map((x, i) => ((1 - lambda) * (x / rawSum) + lambda * (p[i] / pSum)) * len);
        }
        if (!anchorIdx.length) return base;
        // Play is on the days of the unlocks: of 147 hours tracked to the minute in games with
        // achievements, 78% were on a day with an unlock and 96% within a day of one. Each unlock
        // day draws up to ANCHOR_DAY minutes of the game to itself and its neighbours (a tenth of
        // it to each); what the unlock days cannot explain keeps the curve above.
        // (an unlock's weight spills onto its neighbours, but not onto days added for overflow:
        // those take only what the unlock days could not hold)
        const near = base.map((_, i) => anchorDays.reduce((a, d) => a + (i >= off || d === i ? Math.exp(-((d - i) ** 2) * 2) : 0), 0));
        const share = Math.min(ANCHOR_SHARE, (ANCHOR_DAY * anchorDays.length) / remaining);
        const baseSum = base.reduce((a, x) => a + x, 0) || 1;
        const nearSum = near.reduce((a, x) => a + x, 0) || 1;
        return base.map((x, i) => ((1 - share) * (x / baseSum) + share * (near[i] / nearSum)) * len);
      };
      let caps = capsFor(d0, n, hardEnd);
      let alloc = allocate(remaining, build(d0, n), { cap: caps, minDay, floors: anchorFloors(d0, n, end) });
      let placed = alloc.reduce((a, x) => a + x, 0);
      // days the window could not hold (busy with other games, a short window): widen it backwards
      // by the days the shortfall needs (unless the start is known) - once by a week for an hour
      // over, which moved half the play off the unlock days
      for (let tries = 0; remaining - placed > 0.5 && hardStart == null && tries < 4; tries++) {
        const extra = Math.max(1, Math.ceil((remaining - placed) / maxPerDay)) * (tries + 1);
        const nd0 = startOfDay(Math.max(floor, addDays(d0, -extra)));
        if (nd0 >= d0) break;
        const nn = daysBetween(nd0, end) + 1;
        caps = capsFor(nd0, nn, hardEnd);
        const a2 = allocate(remaining, build(nd0, nn), { cap: caps, minDay, floors: anchorFloors(nd0, nn, end) });
        d0 = nd0; n = nn; alloc = a2;
        placed = alloc.reduce((a, x) => a + x, 0);
      }
      result.chunks.push(...chunkDays(d0, alloc, { hardStart: startIn(hardEnd), hardEnd, caps, nextDay }).map((c) => ({ ...c, why: 'history' })));
      if (remaining - placed > 0.5) result.undated += Math.round(remaining - placed);
      let c;
      const inWindow = anchors.filter((a) => a <= end).length; // unlocks after the end date nothing here
      if (e.manual?.start || e.manual?.end) {
        c = 'high';
        result.reasons.push(e.manual.confirmed ? 'You confirmed this estimate' : coarse ? 'Spread evenly over the period you set' : 'Window set manually');
      }
      else if (e.firstPlayedAt && knownEnd) { c = 'high'; result.reasons.push('Platform reports first and last played dates'); }
      else if (inWindow >= 3) { c = 'medium'; result.reasons.push(`${inWindow} achievement/trophy unlock times`); }
      else if (knownStart && knownEnd) { c = 'medium'; result.reasons.push('Bounded by date added/first activity and last played'); }
      else { c = 'low'; result.reasons.push(knownEnd ? 'Only the last played date is known' : 'Only a start date is known'); }
      if (e.playCount) result.reasons.push(`${e.playCount} launches reported`);
      if (stale) result.reasons.push('Achievements unlocked after the platform\'s last played date - dated up to the last unlock');
      if (floor !== bound) result.reasons.push(`Played before the ${bound === e.releaseAt ? 'release' : 'account creation'} date - not bounded by it`);
      else if (e.releaseAt && start <= e.releaseAt + DAY) result.reasons.push('Clamped to release date');
      conf.push(c);
      for (const ch of result.chunks) if (ch.why === 'history') ch.confidence = c;
      result.window = [d0, end];
    }
  }
  const rank = { high: 3, medium: 2, low: 1 };
  result.confidence = conf.sort((a, b) => rank[a] - rank[b])[0] || null;
  const toPlace = total - result.undated;
  result.chunks = roundChunks(result.chunks, toPlace).sort((a, b) => a.start - b.start);
  // what each stretch rests on: dates you set, or an achievement unlock inside it
  const byYou = !!(e.manual?.start || e.manual?.end);
  for (const ch of result.chunks) ch.basis = byYou && ch.why === 'history' ? 'confirmed' : anchors.some((a) => a >= ch.start && a <= ch.end) ? 'anchored' : null;
  // window covers recent part too
  if (result.chunks.length) result.window = [result.chunks[0].start, result.chunks.at(-1).end];
  return result;
}

// days-before-last-play bins for the backward profile (used when a game's start is unknown)
export const BACK_BINS = [0, 1, 2, 4, 7, 14, 30, 60, 120, 240, 480, 1000];
const STYLE_MAX_SAMPLES = 240;

/**
 * Learn how THIS player spreads a game's playtime over its life, from games whose timeline is
 * actually known (fully tracked games, or history dense with unlock times). Each sample is a
 * list of { t, minutes } points. Keeps a compact signature per game - total minutes, span,
 * share of minutes per 1/STYLE_BINS of the span (rel) and per BACK_BINS range of days before
 * the last session (back) - so a new game can be dated like the player's most similar games.
 */
export function learnStyle(samples, { minPoints = 4, minSpanDays = 7 } = {}) {
  const out = [];
  let tracked = 0;
  for (const pts of samples) {
    const list = (pts || []).filter((p) => p && p.t && p.minutes > 0).sort((a, b) => a.t - b.t);
    if (list.length < minPoints) continue;
    const first = startOfDay(list[0].t);
    const lastDay = startOfDay(list.at(-1).t);
    const spanDays = daysBetween(first, lastDay) + 1;
    if (spanDays < minSpanDays) continue;
    const total = list.reduce((a, p) => a + p.minutes, 0);
    const rel = new Array(STYLE_BINS).fill(0);
    const back = new Array(BACK_BINS.length - 1).fill(0);
    for (const p of list) {
      rel[Math.min(STYLE_BINS - 1, Math.floor((daysBetween(first, p.t) / spanDays) * STYLE_BINS))] += p.minutes / total;
      back[binOfBack(daysBetween(p.t, lastDay))] += p.minutes / total;
    }
    const r5 = (x) => +x.toFixed(4);
    out.push({ m: Math.round(total), s: spanDays, rel: rel.map(r5), back: back.map(r5) });
    if (pts.tracked !== false) tracked++;
  }
  if (out.length < 3) return null;
  // keep a spread of sizes when there are more games than we store
  out.sort((a, b) => a.m - b.m);
  const step = Math.max(1, out.length / STYLE_MAX_SAMPLES);
  const kept = [];
  for (let i = 0; i < out.length && kept.length < STYLE_MAX_SAMPLES; i += step) kept.push(out[Math.floor(i)]);
  // tracked: games with real session minutes (unlock-time samples only show when unlocks happened)
  // (v 3: unlock-time samples carry the game's minutes; a style learned before is learned again)
  return { v: 3, games: out.length, tracked, samples: kept };
}

/** Average signature of the k games most similar in size (and span, when known). */
function neighbours(style, minutes, spanDays, key, k = 8) {
  const lm = Math.log(Math.max(1, minutes));
  const ls = spanDays ? Math.log(Math.max(1, spanDays)) : null;
  const near = style.samples
    .map((x) => ({ x, d: (Math.log(Math.max(1, x.m)) - lm) ** 2 + (ls == null ? 0 : (Math.log(x.s) - ls) ** 2) }))
    .sort((a, b) => a.d - b.d).slice(0, Math.min(k, style.samples.length));
  const avg = new Array(near[0].x[key].length).fill(0);
  for (const { x } of near) x[key].forEach((v, i) => { avg[i] += v / near.length; });
  return { avg, spans: near.map((n) => n.x.s).sort((a, b) => a - b) };
}

/**
 * Collect learning samples from the database: games tracked from their very first session
 * (no pre-tracking history) that have gone quiet for a month, plus history entries with
 * many unlock times (their anchors trace the real timeline).
 */
export function learnStyleFromDb(db, { now = Date.now(), quietDays = 30, minAnchors = 8, maxGames = 400 } = {}) {
  const samples = [];
  const tracked = db.prepare(`SELECT s.entry_id, COALESCE(s.started_at, s.window_end) t, s.minutes FROM sessions s
    WHERE s.kind = 'play' AND s.entry_id IN (
      SELECT e.id FROM entries e WHERE e.baseline_min = 0 AND e.excluded = 0 AND e.playtime_min > 0
        AND (SELECT MAX(COALESCE(started_at, window_end)) FROM sessions WHERE entry_id = e.id AND kind = 'play') < ?
        AND (SELECT COUNT(*) FROM sessions WHERE entry_id = e.id AND kind = 'play') >= 4
      ORDER BY e.playtime_min DESC LIMIT ?)
    ORDER BY s.entry_id`).all(now - quietDays * DAY, maxGames);
  let cur = null; let pts = [];
  for (const r of tracked) {
    if (r.entry_id !== cur) { if (pts.length) samples.push(pts); pts = []; cur = r.entry_id; }
    pts.push({ t: r.t, minutes: r.minutes });
  }
  if (pts.length) samples.push(pts);
  // anchors carry no minutes: every unlock stands for an equal share of the game's time (of its
  // history, so the game is learned at its own size - new games are dated like those of their size)
  for (const r of db.prepare("SELECT hist, baseline_min FROM entries WHERE baseline_min > 0 AND excluded = 0 AND json_array_length(json_extract(hist, '$.anchors')) >= ? LIMIT ?").all(minAnchors, maxGames)) {
    const anchors = JSON.parse(r.hist).anchors;
    const pts = anchors.map((t) => ({ t, minutes: r.baseline_min / anchors.length }));
    pts.tracked = false;
    samples.push(pts);
  }
  return learnStyle(samples);
}

/** Cached learned style (settings key history_style); null until enough games are known. */
export function styleOf(db) {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'history_style'").get();
  try { return row ? JSON.parse(row.value) : null; } catch { return null; }
}

/**
 * Re-learn the player's style and, when it changed meaningfully (first learned, switched off,
 * or 20%+ more/fewer games behind it), re-date all inferred history with it.
 */
export function relearnStyle(db, { settings = null, log = null, now = Date.now() } = {}) {
  const old = styleOf(db);
  const next = settings?.history_learn === false ? null : learnStyleFromDb(db, { now });
  const changed = !old !== !next || (old && next && (old.v !== next.v || Math.abs(next.games - old.games) >= Math.max(2, old.games * 0.2)
    || ((old.tracked ?? 0) >= STYLE_MIN_GAMES_UNBOUNDED) !== (next.tracked >= STYLE_MIN_GAMES_UNBOUNDED)));
  if (!changed) return false;
  if (next) {
    db.prepare("INSERT INTO settings(key, value) VALUES ('history_style', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify({ ...next, learned_at: now }));
  } else db.prepare("DELETE FROM settings WHERE key = 'history_style'").run();
  db.prepare("UPDATE entries SET inferred_v = 0 WHERE baseline_min > 0").run();
  log?.info?.(next ? `Learned play style from ${next.games} fully known games; re-dating history` : 'Play-style learning off; re-dating history with the default shape');
  flushRollups(db);
  reinferPending(db, { log, settings });
  flushRollups(db);
  return true;
}

/** Evidence object for an entry row (+ account context). */
export function evidenceFor(entry, account, trackingStart) {
  const h = typeof entry.hist === 'string' ? JSON.parse(entry.hist || '{}') : (entry.hist || {});
  // the platform dated everything from this day on (sync/dated.js): what is left is from before it
  const before = h.dated_from ?? Infinity;
  return {
    minutes: entry.baseline_min,
    trackingStart: Math.min(h.tracking_start || trackingStart || entry.first_seen_at, before),
    lastPlayedAt: h.last_played_at ? Math.min(h.last_played_at, before) : null,
    firstPlayedAt: h.first_played_at ?? null,
    playCount: h.play_count ?? null,
    anchors: h.anchors || [],
    recent: h.recent_min && !h.dated_seen ? { minutes: h.recent_min, days: h.recent_days || 14 } : null,
    dateAdded: h.date_added ?? null,
    releaseAt: h.early_at ?? h.release_at ?? null, // (playable from early access on)
    accountCreatedAt: account?.state?.account_created_at ?? h.account_created_at ?? null,
    manual: h.manual || null,
    mode: h.mode || 'auto',
  };
}

// Dated history you took out of the charts (hist.left_out: [[start, end]], the span of each row): its
// minutes still count, on no day. Kept with the copy, because its rows are made anew whenever it is
// dated again; what falls mostly in one of those spans is left out again.
// A note or times you gave a row are kept the same way (hist.row_edits: [[start, end, { note?, started_at?, ended_at? }]]).
// A row you deleted from a copy no account reads took its hours with it (hist.removed_rows: [[start, end,
// minutes]]): its days stay empty when the rest is dated again.
export const KEEP_SPANS = 500;
const covers = ([a, b], c) => Math.min(b, c.end) - Math.max(a, c.start) >= Math.min(b - a, c.end - c.start) / 2 && a <= c.end && b >= c.start;
const isLeftOut = (spans, c) => spans.some((x) => covers(x, c));
const changeHist = (db, id, change) => {
  const h = JSON.parse(db.prepare('SELECT hist FROM entries WHERE id = ?').get(id)?.hist || '{}');
  change(h);
  db.prepare('UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(h), id);
};
const hasSpan = (s) => s.source === 'inferred' && s.window_start != null && s.window_end != null;
/** Remember that this row of dated history (a session of source 'inferred') stays out of the charts. */
export function leaveOut(db, s) {
  if (!hasSpan(s) || s.kind !== 'estimate') return;
  changeHist(db, s.entry_id, (h) => {
    h.left_out = [...(h.left_out || []), [s.window_start, s.window_end]].slice(-KEEP_SPANS);
    // (said at once what dating it again would say: these minutes are on no day now)
    if (h.inference?.estimated >= s.minutes) { h.inference.estimated -= s.minutes; h.inference.undated = (h.inference.undated || 0) + s.minutes; }
  });
}
/** Remember that this row of dated history was deleted, hours and all: none of the rest moves onto its days. */
export function forgetRow(db, s) {
  if (s.source !== 'inferred') return;
  changeHist(db, s.entry_id, (h) => {
    if (hasSpan(s)) {
      const [mine, others] = [true, false].map((m) => (h.removed_rows || []).filter((x) => (x[0] === s.window_start && x[1] === s.window_end) === m));
      h.removed_rows = [...others, [s.window_start, s.window_end, s.minutes + (mine[0]?.[2] || 0)]].slice(-KEEP_SPANS);
      const edits = (h.row_edits || []).filter((x) => x[0] !== s.window_start || x[1] !== s.window_end);
      if (edits.length) h.row_edits = edits; else delete h.row_edits;
    }
    const part = s.kind === 'estimate' ? 'estimated' : 'undated';
    if (h.inference?.[part] >= s.minutes) h.inference[part] -= s.minutes;
  });
}
const isRemoved = (h, c) => (h.removed_rows || []).some((x) => x[0] === c[0] && x[1] === c[1]);
/** The rows of a confirmed estimate that you have not deleted since. */
export const keptChunks = (h) => (h.manual?.chunks || []).filter((c) => !isRemoved(h, c));
/** The stretches you set that you have not deleted since (all of them when none is left: hours added later go there). */
export function keptStretches(h) {
  const all = h.manual?.stretches || [];
  const kept = all.filter((c) => !isRemoved(h, c));
  return kept.length ? kept : all;
}
/** Remember the note or times (`edit`: what you changed) given to this row of dated history. */
export function keepRowEdit(db, s, edit) {
  if (!hasSpan(s) || !Object.keys(edit).length) return;
  changeHist(db, s.entry_id, (h) => {
    const mine = (x) => x[0] === s.window_start && x[1] === s.window_end;
    const was = (h.row_edits || []).find(mine)?.[2];
    h.row_edits = [...(h.row_edits || []).filter((x) => !mine(x)), [s.window_start, s.window_end, { ...was, ...edit }]].slice(-KEEP_SPANS);
  });
}

/**
 * Replace an entry's inferred history sessions (estimates + undated baseline) based on
 * its stored evidence. Safe to call repeatedly (e.g. after enrichment adds anchors).
 */
export function reinferEntry(db, entryId, { account = null, load = null, settings = null, style } = {}) {
  const entry = prepared(db, 'SELECT * FROM entries WHERE id = ?').get(entryId);
  if (!entry) return null;
  const h = JSON.parse(entry.hist || '{}');
  // "looks right" keeps the confirmed estimate exactly: its rows are saved with the answer the
  // first time it is re-dated, and put back as they are while they still add up to the history
  const manual = h.manual;
  if (manual?.confirmed && !manual.chunks) {
    const rows = prepared(db, "SELECT kind, minutes, window_start, window_end, note FROM sessions WHERE entry_id = ? AND source = 'inferred' ORDER BY id").all(entryId);
    if (rows.some((r) => r.kind === 'estimate') && rows.reduce((a, r) => a + r.minutes, 0) === entry.baseline_min) {
      // (a row taken out of the charts is one of them: it keeps its span)
      manual.chunks = rows.filter((r) => r.window_start != null).map((r) => [r.window_start, r.window_end, r.minutes, r.note === 'Recent play before tracking' ? 'recent' : 'history']);
      manual.undated = rows.filter((r) => r.window_start == null).reduce((a, r) => a + r.minutes, 0);
      // (one deleted before now is kept beside them and passed over below, so undoing that finds it here)
      for (const [start, end, minutes] of h.removed_rows || []) manual.chunks.push([start, end, minutes, 'history']);
    }
  }
  prepared(db, "DELETE FROM sessions WHERE entry_id = ? AND source = 'inferred'").run(entryId);
  const acc = account || (entry.account_id ? prepared(db, 'SELECT state FROM accounts WHERE id = ?').get(entry.account_id) : null);
  const accountObj = acc ? { state: typeof acc.state === 'string' ? JSON.parse(acc.state || '{}') : acc.state } : null;
  // the hours changed since (corrected, uploaded late, added by a file): the stretches you set keep
  // their dates and their shares of them, and the gaps between them stay empty
  // (a stretch you deleted keeps the hours it had, for an undo, and takes none of these)
  let stretches = keptStretches(h);
  if (stretches.length && entry.baseline_min > 0) {
    const now = scaled(stretches, entry.baseline_min);
    manual.stretches = manual.stretches.map((c) => now[stretches.indexOf(c)] ?? c);
    stretches = now;
  }
  const confirmed = keptChunks(h);
  const ev = evidenceFor(entry, accountObj, entry.first_seen_at);
  // Keep the original file intact for review. Only bound automatic estimates
  // for this copy, never measured sessions, user edits or synced account play.
  if (!entry.account_id && entry.ext_id?.startsWith('import:') && !manual && ev.mode !== 'undated') {
    const launch = knownLaunch(entry);
    // With only a release year we know the previous year is impossible, but
    // cannot choose a particular day within the release year.
    const floor = launch?.length === 4 ? localDay(launch + '-01-01') : launch?.length === 10 ? localDay(launch) : null;
    const end = Math.min(ev.trackingStart, ev.lastPlayedAt || Infinity);
    if ((floor && end < floor) || (ev.firstPlayedAt && startOfDay(ev.firstPlayedAt) > end)) {
      ev.mode = 'conflicting';
    } else if (floor) {
      if (ev.firstPlayedAt) ev.firstPlayedAt = Math.max(floor,ev.firstPlayedAt);
      else if (ev.lastPlayedAt) ev.releaseAt = Math.max(floor,ev.releaseAt || 0);
    }
  }
  if (style === undefined) style = settings?.history_learn === false ? null : styleOf(db);
  // a platform that says which months it was played in: only their days are estimated
  if (h.months && !manual && ev.mode === 'auto') {
    // (a row deleted by hand took its hours with it: its month is placed as it was, and that row then passed over)
    const minutes = ev.minutes + (h.removed_rows || []).reduce((a, x) => a + x[2], 0);
    ev.placed = inferMonths({ ...ev, minutes }, { months: h.months, from: h.months_from, to: h.months_to }, {
      tracked: (start, end) => prepared(db, "SELECT COALESCE(SUM(minutes), 0) m FROM sessions WHERE entry_id = ? AND kind = 'play' AND source <> 'inferred' AND COALESCE(started_at, window_start) BETWEEN ? AND ?").get(entryId, start, end).m,
      infer: (part, { free = false } = {}) => inferHistory(part, { dayRoom: load && !entry.excluded && !free ? (t) => load.room(t) : null, nextDay: load?.nextDay, maxPerDay: Number(settings?.history_max_game_day_minutes) || 600, style }),
    });
    if (ev.placed) ev.placed.minutes = minutes;
  }
  // an excluded entry (a double count) is in no chart and no total: the days' shared budget is
  // neither its limit nor used up by it
  const shared = entry.excluded ? null : load;
  let res;
  if (confirmed.length && ev.mode !== 'undated' && confirmed.reduce((a, c) => a + c[2], 0) + (manual.undated || 0) === entry.baseline_min) {
    const chunks = confirmed.map(([start, end, minutes, why]) => ({ start, end, minutes, confidence: 'high', why, basis: 'confirmed' }));
    const reasons = ['You confirmed this estimate', ...(h.inference?.reasons || []).filter((r) => r !== 'You confirmed this estimate')];
    res = { chunks, undated: manual.undated || 0, confidence: 'high', window: [chunks[0].start, chunks.at(-1).end], reasons };
  } else if (stretches.length && ev.mode !== 'undated' && stretches.reduce((a, c) => a + c[2], 0) === entry.baseline_min) {
    // played in stretches you set ("100 hours in 2024, 1 in 2026"): each stretch's hours spread
    // evenly over it, and nothing in the gaps between them
    const chunks = stretches.filter((c) => c[2] > 0).map(([start, end, minutes]) => ({ start, end, minutes, confidence: 'high', why: 'history', basis: 'confirmed' }));
    const reasons = [stretches.length === 1 ? 'Played in the stretch you set' : `Played in ${stretches.length} stretches you set`];
    res = { chunks, undated: 0, confidence: 'high', window: [chunks[0].start, chunks.at(-1).end], reasons };
  } else {
    const how = { dayRoom: shared ? (t) => shared.room(t) : null, nextDay: load?.nextDay, maxPerDay: Number(settings?.history_max_game_day_minutes) || 600, style };
    res = h.removed_rows?.length ? inferWithout(ev, how, h.removed_rows) : inferHistory(ev, how);
  }
  const charted = h.left_out?.length ? res.chunks.filter((c) => !isLeftOut(h.left_out, c)) : res.chunks;
  const out = charted === res.chunks ? null : new Set(res.chunks.filter((c) => !charted.includes(c)));
  shared?.add(charted);
  const now = Date.now();
  // hours assumed for a game its platform reports no time for (services/assumed.js): the dates may
  // be good, the hours are a guess, and every chart says so
  const assumed = entry.account_id == null && String(entry.ext_id).startsWith('assumed:');
  const ins = prepared(db, `INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, confidence, note, basis, created_at)
    VALUES (?, 'inferred', ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const c of res.chunks) ins.run(entryId, out?.has(c) ? 'baseline' : 'estimate', c.minutes, c.start, c.end, c.confidence, assumed ? 'Hours assumed from achievements' : c.why === 'recent' ? 'Recent play before tracking' : 'Estimated from history', assumed ? 'assumed' : c.basis ?? null, now);
  if (res.undated > 0) ins.run(entryId, 'baseline', res.undated, null, ev.trackingStart, null, 'Undated history', null, now);
  if (h.row_edits?.length) {
    const rows = prepared(db, "SELECT id, window_start start, window_end end FROM sessions WHERE entry_id = ? AND source = 'inferred' AND window_start IS NOT NULL ORDER BY window_start, id").all(entryId);
    const put = prepared(db, "UPDATE sessions SET note = NULLIF(COALESCE(?, note), ''), started_at = ?, ended_at = ? WHERE id = ?");
    for (const x of h.row_edits) {
      // (its own row, else the first that covers its span: one row, one edit)
      const i = rows.findIndex((c) => c.start === x[0] && c.end === x[1]);
      const at = i >= 0 ? i : rows.findIndex((c) => covers(x, c));
      if (at < 0) continue;
      const [row] = rows.splice(at, 1);
      put.run(x[2].note ?? null, x[2].started_at ?? null, x[2].ended_at ?? null, row.id);
    }
  }
  const estimated = charted.reduce((a, c) => a + c.minutes, 0);
  h.inference = { confidence: res.confidence, window: res.window, reasons: res.reasons, undated: res.undated + res.chunks.reduce((a, c) => a + c.minutes, 0) - estimated, estimated, at: now };
  prepared(db, 'UPDATE entries SET hist = ?, inferred_v = ? WHERE id = ?').run(JSON.stringify(h), INFER_VERSION, entryId);
  return res;
}

/**
 * inferHistory for a history you deleted rows from. It is dated with them and they are taken out again,
 * so the others stand as they stood: dated without their hours, a thin history (a quarter of an hour
 * every week or so) only moved the deleted row to the next day.
 */
function inferWithout(ev, how, removed) {
  const whole = inferHistory({ ...ev, minutes: ev.minutes + removed.reduce((a, x) => a + x[2], 0) }, how);
  const on = (c) => removed.filter(([from, to]) => c.start <= to && c.end >= from);
  const kept = whole.chunks.filter((c) => !on(c).length);
  const left = ev.minutes - whole.undated;
  // (other hours or fuller days since: the difference is shared out, while the days have the room)
  if (kept.length && left > 0 && whole.chunks.every((c) => on(c).every(([from, to]) => c.start >= from && c.end <= to))) {
    const minutes = scaled(kept.map((c) => [c.start, c.end, c.minutes]), left).map((x) => x[2]);
    if (kept.every((c, i) => minutes[i] <= c.minutes || minutes[i] <= c.cap * c.days)) {
      const chunks = kept.map((c, i) => ({ ...c, minutes: minutes[i] })).filter((c) => c.minutes > 0);
      return { ...whole, chunks, window: [chunks[0].start, chunks.at(-1).end] };
    }
  }
  const res = inferHistory(ev, { ...how, removed });
  // hours given to it since, and every day it could be on was deleted: they go there after all
  return res.chunks.length ? res : inferHistory(ev, how);
}

/** Stretches [[start, end, minutes]] sharing `minutes` in the same proportions, to the minute. */
function scaled(stretches, minutes) {
  const sum = stretches.reduce((a, s) => a + s[2], 0);
  if (sum === minutes || !(sum > 0)) return stretches;
  let before = 0; let given = 0;
  return stretches.map(([start, end, m]) => {
    before += m;
    const upTo = Math.round((before / sum) * minutes);
    const part = upTo - given;
    given = upTo;
    return [start, end, part];
  });
}

const FEW = 8;
/**
 * Shared per-day load across ALL games, so estimates from many games never pile up on the
 * same days (no "40 hours on Saturday" after importing a big library). Starts from tracked
 * play + estimates of entries outside the batch being (re)inferred.
 */
export function createDayLoad(db, batchIds, { dailyCap = 720 } = {}) {
  const map = new Map();
  const ids = JSON.stringify([...batchIds]);
  // A game or two is dated within a few years: read those as they are asked about, not all play there is.
  const few = batchIds.length <= FEW;
  const read = few ? new Set() : null;
  const days = prepared(db, `SELECT day, SUM(minutes) m FROM play_days WHERE excluded = 0${few ? ' AND estimated IN (0, 1) AND day BETWEEN ? AND ?' : ''}
    AND NOT (estimated = 1 AND entry_id IN (SELECT value FROM json_each(?))) GROUP BY day`);
  if (!few) for (const r of days.all(ids)) map.set(r.day, r.m);
  const on = (day) => {
    const year = few && day.slice(0, 4);
    if (few && !read.has(year)) {
      read.add(year);
      for (const r of days.all(`${year}-01-01`, `${year}-12-31`, ids)) map.set(r.day, r.m);
    }
    return map.get(day) || 0;
  };
  // (asked for the same days again for every game)
  const calendar = dayCalendar();
  return {
    nextDay: calendar.next,
    room: (t) => Math.max(0, dailyCap - on(calendar.name(t))),
    add: (chunks) => {
      // spread exactly as the chart rollups will spread the estimate rows
      for (const c of chunks) {
        for (const [k, m] of spreadByDay({ minutes: c.minutes, window_start: c.start, window_end: c.end }, undefined, undefined, calendar)) map.set(k, on(k) + m);
      }
    },
  };
}

/** A batch to infer: its entries strongest evidence first, the per-day load they share, the learned style. */
function batchOf(db, list, settings) {
  db.prepare('SELECT 1').get();
  const rows = db.prepare('SELECT id, hist, baseline_min FROM entries WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(list));
  const score = (r) => {
    const h = JSON.parse(r.hist || '{}');
    return (h.manual ? 1e9 : 0) + (h.first_played_at ? 1e8 : 0) + Math.min(500, (h.anchors || []).length) * 1e5 + (h.recent_min ? 1e4 : 0) + (h.last_played_at ? 1e3 : 0);
  };
  rows.sort((a, b) => score(b) - score(a) || b.baseline_min - a.baseline_min);
  const load = createDayLoad(db, list, { dailyCap: Number(settings?.history_max_day_minutes) || 720 });
  const style = settings?.history_learn === false ? null : styleOf(db);
  return { rows, load, style };
}

/** Infer a batch of entries, strongest evidence first, sharing the per-day load. */
export function reinferMany(db, ids, { account = null, settings = null } = {}) {
  const list = [...ids];
  if (!list.length) return [];
  statsOutgrown(db);
  const { rows, load, style } = batchOf(db, list, settings);
  return rows.map((r) => reinferEntry(db, r.id, { account, load, settings, style }));
}

/** The entries an older version dated. Version 11 changed only games with a first day (yours, or the
 * platform's) before the release or the account: the others keep the dates version 10 gave them. */
function pendingIds(db, limit) {
  db.prepare(`UPDATE entries SET inferred_v = 11 WHERE baseline_min > 0 AND inferred_v = 10
    AND COALESCE(json_extract(hist, '$.manual.start'), json_extract(hist, '$.first_played_at'), 9e15) >= MAX(COALESCE(json_extract(hist, '$.release_at'), 0),
      COALESCE((SELECT json_extract(a.state, '$.account_created_at') FROM accounts a WHERE a.id = entries.account_id), json_extract(hist, '$.account_created_at'), 0))`).run();
  return db.prepare('SELECT id FROM entries WHERE baseline_min > 0 AND inferred_v < ? LIMIT ?').all(INFER_VERSION, limit).map((r) => r.id);
}

const clockMs = () => (typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now());
const nextTurn = () => new Promise((r) => (typeof setImmediate === 'function' ? setImmediate(r) : setTimeout(r, 0)));

/**
 * reinferPending, a slice at a time (ENGINE-10): each slice of about `sliceMs` is its own transaction,
 * and other requests are answered between slices, so re-dating a big library never stops the server
 * for seconds. Same answers as reinferPending: one batch, one order, one shared per-day load.
 */
export async function reinferPendingAsync(db, { limit = 100000, log, settings = null, sliceMs = 50 } = {}) {
  const ids = pendingIds(db, limit);
  if (!ids.length) return 0;
  const sameLibrary = libraryLease(db);
  const t = Date.now();
  const { rows, load, style } = batchOf(db, ids, settings);
  for (let i = 0; i < rows.length;) {
    const start = clockMs();
    tx(db, () => {
      do reinferEntry(db, rows[i++].id, { load, settings, style });
      while (i < rows.length && clockMs() - start < sliceMs);
    });
    flushRollups(db);
    if (i < rows.length) {
      await nextTurn();
      if (!sameLibrary()) throw new HttpError(409, 'The library was restored. Start the history update again.');
    }
  }
  log?.info?.(`Dated pre-tracking history for ${ids.length} titles in ${Date.now() - t}ms`);
  return ids.length;
}

/** (Re)infer every entry with history that was inferred by an older algorithm version. */
export function reinferPending(db, { limit = 100000, log, settings = null } = {}) {
  const ids = pendingIds(db, limit);
  if (!ids.length) return 0;
  const t = Date.now();
  // Imports already hold a write transaction. Use a savepoint inside it.
  tx(db, () => reinferMany(db, ids, { settings }));
  log?.info?.(`Dated pre-tracking history for ${ids.length} titles in ${Date.now() - t}ms`);
  return ids.length;
}

/** Merge new evidence into an entry's hist JSON (without re-inferring). */
export function mergeEvidence(db, entryId, patch) {
  const row = prepared(db, 'SELECT hist FROM entries WHERE id = ?').get(entryId);
  if (!row) return;
  const h = JSON.parse(row.hist || '{}');
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (k === 'tracking_start' && h.tracking_start) continue;
    if (k === 'anchors') h.anchors = [...new Set([...(h.anchors || []), ...v])].sort((a, b) => a - b).slice(-500);
    else h[k] = v;
  }
  prepared(db, 'UPDATE entries SET hist = ? WHERE id = ?').run(JSON.stringify(h), entryId);
}
