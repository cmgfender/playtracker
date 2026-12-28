import { catalogConflicts } from './catalog-conflicts.js';
import { copyVersion, absenceVersion } from './copy-review.js';
// =====================================================================
// The Checkup (Tidy up): what is missing or looks wrong across the whole library, and what can be
// filled in from what Vestigo already knows for sure.
//
// Two kinds of check:
//  - fills: dates Vestigo can fill in bulk. Each game comes with the value and where it comes from,
//    and `sure` (true: from the platforms or your own words; false: a likely value, offered
//    unticked). A fill only ever fills an empty date: it never overwrites one you set, never stores
//    an estimate, and never breaks the order of a game's dates (started <= beaten <= 100%).
//  - findings: things that may be wrong and need you to decide (played before it came out, finished
//    with no play...). Each game opens its checkup.
// "This is right" on a game is kept as a key in dismissed_duplicates (as status suggestions are),
// so the undo journal takes it back like any fix.
//
// A game's own checkup (gameCheckup) is every fill and finding for that one game, plus what
// Vestigo knows about it and where each fact comes from.
// =====================================================================
import { keptMemo, playedGameIds, keptUnmarkedMemo, sittingParts, unlockMemo } from './stats.js';
import { dayOf, compareDates, checkDates, completedByAchievements, lastPlayDate, DATE_FIELDS } from './statusdates.js';
import { lastPlayOf, stillPlaying } from './status.js';
import { statusSuggestions } from './statussuggest.js';
import { findDuplicates } from './duplicates.js';

import { filePeriod, knownLaunch, copyRelease, regionalAlternative, originalPlay, copyPlatform, checkupPlatform, launchDay, localDay } from './release-evidence.js';
const DAY = 86_400_000;
/** The key that keeps a game you said is right out of a check. */
export const checkKey = (check, gameId, version) =>
  `check:${check}:${gameId}` + (check === 'gone' && version ? ':' + version : '');
/** Bulk fills: each fills one date column. */
export const FILLS = {
  'start-dates': { col: 'started_on' },
  'completed-dates': { col: 'completed_on' },
  'dropped-dates': { col: 'dropped_on' },
  'beaten-dates': { col: 'beaten_on' },
};
export const FINDINGS = ['before-release', 'finished-no-play', 'start-after-play', 'gone', 'too-long', 'no-details'];
/**
 * How far before its release a first play may fall before it is worth a look. Dearer editions, trials and
 * subscriptions open a game days early (Forza Horizon 5: five, Battlefield V: eleven), early access and
 * previews by years (Fortnite: nearly three), and IGDB may date a later edition. What a platform reports
 * did happen, so only a gap of over three years counts: that is another game of the name (an unlock of 2009
 * in "Flock", matched to the game of 2024). A date from you or a file could be a slip: it gets a week.
 */
const EARLY_ACCESS = 3 * 365 * DAY;
const EARLY_ACCESS_TYPED = 7 * DAY;
export const earlyAccess = (from) => (from === 'yours' || from === 'file' ? EARLY_ACCESS_TYPED : EARLY_ACCESS);
/** Hours this many times a full playthrough (to 100% when known) look left running or counted twice. */
const TOO_LONG = 5;
const TOO_LONG_MIN = 20 * 60;
/**
 * Games with no end to reach: races, sports, matches, online worlds and sandboxes are played for as long
 * as they are fun, and IGDB's times are of the story alone (Overwatch: 25 hours). By IGDB's own names.
 */
const OPEN_ENDED = {
  genre: ['Racing', 'Sport', 'Fighting', 'Music', 'Simulator', 'Arcade', 'Pinball', 'MOBA'],
  mode: ['Multiplayer', 'Massively Multiplayer Online (MMO)', 'Battle Royale'],
  theme: ['Sandbox'],
};
const OPEN_ENDED_SQL = Object.entries(OPEN_ENDED).map(([kind, names]) => `(t.kind = '${kind}' AND t.name IN (${names.map((n) => `'${n}'`).join(', ')}))`).join(' OR ');

const dismissedChecks = (db) => new Map(db.prepare("SELECT key,created_at FROM dismissed_duplicates WHERE key LIKE 'check:%'").all().map(r => [r.key,r.created_at]));

/** A playthrough's start, as precisely as it was given: 'YYYY', 'YYYY-MM' or a day. */
function playthroughStart(e) {
  const h = JSON.parse(e.hist || '{}');
  const m = h.manual || {};
  const s = new Date(e.first_played_at);
  if (m.coarse) {
    const end = m.end ? new Date(m.end) : null;
    const wholeYear = s.getMonth() === 0 && s.getDate() === 1 && end && end.getFullYear() === s.getFullYear() && end.getMonth() === 11 && end.getDate() === 31;
    return m.year_only || wholeYear ? String(s.getFullYear()) : dayOf(e.first_played_at).slice(0, 7);
  }
  return dayOf(e.first_played_at);
}

const FIRST_SITTING = `SELECT s.entry_id, MIN(COALESCE(s.started_at, s.window_start, s.window_end)) t FROM sessions s JOIN entries e ON e.id = s.entry_id
  WHERE e.excluded = 0 AND s.kind = 'play' AND s.minutes > 0 AND s.source <> 'inferred'`;
/** Each copy's first sitting, by when it began: Map entry id -> when. Those of before the last few months are not looked through again for a day of play. */
function firstSittings(db) {
  const out = new Map();
  for (const part of sittingParts(db, 'first-sittings', (from, to) => db.prepare(`${from == null ? FIRST_SITTING.replace('sessions s', 'sessions s NOT INDEXED') : FIRST_SITTING}${from == null ? '' : ` AND s.sort_time >= ${from}`}${to == null ? '' : ` AND s.sort_time < ${to}`} GROUP BY s.entry_id`).all())) {
    for (const r of part) { const t = out.get(r.entry_id); if (t == null || (r.t != null && r.t < t)) out.set(r.entry_id, r.t); }
  }
  return out;
}

/**
 * When each game was first played, from every counted copy: { game_id -> { sure, likely, first_unlock,
 * firsts: [{ on, t, from, entry_id }] } }. A copy's first play is known when the platform reports it,
 * when it is a play you typed with dates (or a file's), or when Vestigo watched the copy from its
 * first minute (no hours from before tracking): then its first session. `sure` is the earliest of
 * those, when every copy with play has one and no achievement came before it; else `likely`: the
 * month of the earliest clue (a first achievement only says you had started by then).
 */
export function firstPlays(db, { gameId = null } = {}) {
  const one = gameId != null;
  return (one ? keptMemo : keptUnmarkedMemo)(db, `lib-first-plays:${gameId}`, () => {
    const w = one ? 'AND e.game_id = ?' : '';
    const args = one ? [gameId] : [];
    const entries = db.prepare(`SELECT e.id, e.game_id, e.account_id, e.ext_id, e.platform, e.title, e.playtime_min, e.baseline_min, e.first_played_at, e.last_played_at, e.first_seen_at, e.meta, e.hist
      FROM entries e WHERE e.excluded = 0 AND (e.playtime_min > 0 OR e.last_played_at IS NOT NULL OR (e.ext_id LIKE 'playthrough:%' AND json_extract(e.meta,'$.memory.year') IS NOT NULL)) ${w}`).all(...args);
    const firstSession = one ? new Map(db.prepare(`${FIRST_SITTING} AND e.game_id = ? GROUP BY s.entry_id`).all(...args).map((r) => [r.entry_id, r.t])) : firstSittings(db);
    const unlocks = () => new Map(db.prepare(`SELECT e.game_id, MIN(a.unlocked_at) t FROM achievements a JOIN entries e ON e.id = a.entry_id
      WHERE e.excluded = 0 AND a.unlocked = 1 AND a.unlocked_at > 0 ${w} GROUP BY e.game_id`).all(...args).map((r) => [r.game_id, r.t]));
    const firstUnlock = one ? unlocks() : unlockMemo(db, 'lib-first-unlocks', unlocks);
    const by = new Map();
    const blocked = new Set();
    for (const e of entries) {
      const meta = JSON.parse(e.meta || '{}');
      const typed = e.account_id == null && String(e.ext_id).startsWith('playthrough:');
      // a play of the original release (PR 165) is a play of another game: it says nothing of this one's start
      if (typed && originalPlay(meta)) continue;
      if (String(e.ext_id).startsWith('assumed:') && e.account_id == null) continue; // hours guessed from achievements: no play of its own
      if (!by.has(e.game_id)) by.set(e.game_id, { firsts: [], unknown: 0 });
      const g = by.get(e.game_id);
      const imported = e.account_id == null && e.ext_id?.startsWith('import:') && JSON.parse(e.hist || '{}');
      if (e.first_played_at > 0) {
        const from = e.account_id != null ? 'platform' : typed ? 'yours' : 'file';
        g.firsts.push({ on: typed ? playthroughStart(e) : dayOf(e.first_played_at), t: e.first_played_at, from, entry_id: e.id, platform: e.platform });
      } else if (imported?.first_played_at > 0) {
        // Import stores the file's evidence in hist, separately from platform
        // timestamps. Never infer a first play from the chart's start or purchase.
        const t = imported.first_played_at;
        const on = filePeriod(imported) || dayOf(t);
        if (e.last_played_at && compareDates(on,dayOf(e.last_played_at)) > 0) blocked.add(e.id);
        g.firsts.push({ on, t:on.length === 10 ? t : null, from:'file', entry_id:e.id, platform:e.platform });
      } else if (typed && Number.isInteger(meta.memory?.year)) {
        // Only the year is known. Never turn a launch-year memory into a
        // dated session or a fabricated timestamp on the evidence strip.
        g.firsts.push({ on:String(meta.memory.year), t:null, from:'yours', entry_id:e.id, platform:e.platform });
      } else if (e.baseline_min === 0 && firstSession.has(e.id) && !(e.last_played_at && e.last_played_at < firstSession.get(e.id) - DAY)) {
        // watched from its first minute (and the platform's own last play is not older than it)
        const t = firstSession.get(e.id);
        g.firsts.push({ on: dayOf(t), t, from: 'tracked', entry_id: e.id, platform: e.platform });
      } else {
        g.unknown++;
      }
      const clue = g.firsts.at(-1);
      if (clue?.entry_id === e.id) {
        const floor = knownLaunch(e);
        if (floor && compareDates(clue.on,floor) < 0) blocked.add(e.id);
      }
    }
    const out = new Map();
    for (const [id, g] of by) {
      const unlock = firstUnlock.get(id) ?? null;
      g.firsts.sort((a, b) => compareDates(a.on, b.on) || a.on.length - b.on.length);
      const first = g.firsts[0] || null;
      const beforeUnlock = !first || unlock == null || compareDates(first.on, dayOf(unlock)) <= 0;
      let sure = null; let likely = null;
      if (first && !g.unknown && beforeUnlock) sure = first;
      else {
        // the earliest clue of any kind; only its month
        const clues = [...g.firsts.map((f) => ({ t: f.t, from: f.from, on: f.on, platform: f.platform })), ...(unlock ? [{ t: unlock, from: 'first_achievement', on: dayOf(unlock) }] : [])].sort((a, b) => compareDates(a.on,b.on) || a.on.length-b.on.length);
        if (clues[0]) likely = { on: clues[0].on.slice(0, 7), t: clues[0].t, from: clues[0].from, platform: clues[0].platform ?? null };
      }
      // Show contradictory evidence in Checkup, but never offer to write it
      // as the start date, including via a stale bulk request.
      if (first && blocked.has(first.entry_id)) { sure = null; likely = null; }
      out.set(id, { sure, likely, first_unlock: unlock, firsts: g.firsts, unknown_copies: g.unknown });
    }
    return out;
  });
}

const gameRows = (db, where, args = []) => db.prepare(`SELECT g.id, g.title, g.cover_url, g.status, g.hidden, ${DATE_FIELDS.map((c) => `g.${c}`).join(', ')} FROM games g WHERE ${where}`).all(...args);

/** A fill for one game, checked against its other dates: null when it would break their order. */
function fits(g, col, on) {
  try { checkDates(g, { [col]: on }); return true; } catch { return false; }
}

/** The games a fill would change: [{ game_id, title, cover_url, value, sure, from, at }]. */
export function fillItems(db, check, { gameId = null, now = Date.now(), dismissed = dismissedChecks(db) } = {}) {
  const spec = FILLS[check];
  if (!spec) return null;
  const one = gameId != null ? ' AND g.id = ?' : '';
  const args = gameId != null ? [gameId] : [];
  const items = [];
  const push = (g, value, sure, from, at = null, platform = null) => {
    if (!value || dismissed.has(checkKey(check, g.id)) || !fits(g, spec.col, value)) return;
    items.push({ game_id: g.id, title: g.title, cover_url: g.cover_url ?? null, value, sure, from, at, platform });
  };
  if (check === 'start-dates') {
    const firsts = firstPlays(db, { gameId });
    for (const g of gameRows(db, `g.hidden = 0 AND g.started_on IS NULL AND g.status <> 'wishlist'${one}`, args)) {
      const f = firsts.get(g.id);
      if (!f) continue;
      if (f.sure) push(g, f.sure.on, true, f.sure.from, f.sure.t, f.sure.platform);
      else if (f.likely) push(g, f.likely.on, false, f.likely.from, f.likely.t, f.likely.platform);
    }
  } else if (check === 'completed-dates') {
    // Completed with every achievement: the day the last one came (or the Platinum)
    const games = gameRows(db, `g.hidden = 0 AND g.status = 'completed' AND g.completed_on IS NULL${one}`, args);
    const done = completedByAchievements(db);
    for (const g of games) {
      const at = done.get(g.id)?.at;
      if (!at) continue;
      // an unlock with no time could be the last one: then the day is not known
      const undated = db.prepare(`SELECT COUNT(*) n FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.game_id = ? AND e.excluded = 0 AND a.unlocked = 1 AND a.unlocked_at IS NULL`).get(g.id).n;
      if (undated) continue;
      push(g, dayOf(at), true, 'achievements', at);
    }
  } else if (check === 'dropped-dates') {
    for (const g of gameRows(db, `g.hidden = 0 AND g.status = 'dropped' AND g.dropped_on IS NULL${one}`, args)) {
      const last = lastPlayOf(db, g.id, { counted: true });
      if (last && last <= now + DAY) push(g, dayOf(Math.min(last, now)), false, 'last_play', last);
    }
  } else if (check === 'beaten-dates') {
    // Beaten with no finish date: likely the month of the last play (its year, when only that is known)
    for (const g of gameRows(db, `g.hidden = 0 AND g.status = 'beaten' AND g.beaten_on IS NULL AND g.completed_on IS NULL${one}`, args)) {
      const last = lastPlayOf(db, g.id, { counted: true });
      if (last && last <= now + DAY) push(g, lastPlayDate(db, g.id, last)?.slice(0, 7), false, 'last_play', last);
    }
  }
  return items.sort((a, b) => (b.sure - a.sure) || (a.at ?? 0) - (b.at ?? 0) || a.title.localeCompare(b.title));
}

// Only the distinctive full-year playthrough shape is eligible. A logged
// session, store date or user's custom stretch is never rewritten by this fix.
export function launchRepair(e) {
  if (e.account_id != null || !e.ext_id?.startsWith('playthrough:') || !e.first_played_at) return null;
  const m = JSON.parse(e.meta || '{}'), h = JSON.parse(e.hist || '{}');
  const a = h.manual;
  if (!a?.coarse || a.ack || a.stretches || a.start !== e.first_played_at || a.end !== e.last_played_at || originalPlay(m) || h.mode === 'undated') return null;
  const y = new Date(a.start).getFullYear();
  const system = copyPlatform(e,m);
  const release = m.memory?.platform === system && m.memory.release_on || launchDay(system,e.title);
  if (!release || dayOf(a.start) !== y+'-01-01' || dayOf(a.end) !== y+'-12-31' || !release.startsWith(y+'-') || localDay(release) <= a.start) return null;
  if (e.baseline_min > Math.floor((a.end - localDay(release))/60000)) return null;
  return {entry_id:e.id,first_play:dayOf(a.start),released:release,from:'year',minutes:e.baseline_min,platform:system,end:a.end};
}

/** The games a finding is about: [{ game_id, title, cover_url, why: {...} }]. */
export function findingItems(db, check, { gameId = null, now = Date.now(), dismissed = dismissedChecks(db) } = {}) {
  if (!FINDINGS.includes(check)) return null;
  const one = gameId != null ? ' AND g.id = ?' : '';
  const args = gameId != null ? [gameId] : [];
  const out = [];
  const push = (g, why) => { if (check === 'gone' || !dismissed.has(checkKey(check, g.id))) out.push({ game_id: g.id, title: g.title, cover_url: g.cover_url ?? null, why }); };
  if (check === 'before-release') {
    const firsts = firstPlays(db, { gameId });
    // Compare a clue only to the edition attached to its own copy. A
    // remaster on one account cannot date other systems or their unlocks.
    const firstByEntry = new Map();
    for (const f of firsts.values()) for (const c of f.firsts) {
      if (c.on.length === 10) firstByEntry.set(c.entry_id,c);
      else if (c.from === 'file') {
        // Only flag the entire period if even its last day predates release.
        const [year,month] = c.on.split('-').map(Number);
        firstByEntry.set(c.entry_id,{...c,t:new Date(year,month || 12,0,23,59,59,999).getTime()});
      }
    }
    const hits = new Map();
    const rows = db.prepare(`SELECT e.id,e.title,e.game_id,e.platform,e.meta,e.hist,e.first_played_at,e.last_played_at,e.ext_id,e.account_id,e.baseline_min,g.title AS game_title,g.cover_url,
        m.name AS igdb_name,m.release_date,(SELECT json_group_array(t.name) FROM game_tags t WHERE t.game_id=m.game_id AND t.kind='platform') AS release_platforms,
        (SELECT MIN(a.unlocked_at) FROM achievements a
        WHERE a.entry_id=e.id AND a.unlocked=1 AND a.unlocked_at>0) AS unlocked
      FROM entries e JOIN games g ON g.id=e.game_id LEFT JOIN game_meta m ON m.game_id=g.id AND m.igdb_id IS NOT NULL
      WHERE g.hidden=0 AND e.excluded=0${one}`).all(...args);
    for (const e of rows) {
      const repair = launchRepair(e);
      if (repair) {
        hits.set(e.game_id,{e,repair,c:{t:e.first_played_at}});
        continue;
      }
      if (hits.get(e.game_id)?.repair) continue;
      const f = firstByEntry.get(e.id);
      const c = e.unlocked && (!f || e.unlocked < f.t) ? {t:e.unlocked,from:'first_achievement'} : f;
      if (!c) continue;
      const released = copyRelease(e,e);
      if (released && c.t < released - earlyAccess(c.from) && !(hits.get(e.game_id)?.c.t <= c.t)) hits.set(e.game_id,{e,c,released});
    }
    for (const {e,c,released,repair} of hits.values()) {
      const alternative = !repair && regionalAlternative(e,e,c.t,released);
      push({id:e.game_id,title:e.game_title,cover_url:e.cover_url}, repair || { ...(alternative ? {catalog_day:alternative} : {}), first_play:c.on || dayOf(c.t), from:c.from,
        released:released === e.release_date && new Date(released).getUTCHours() === 0 ? new Date(released).toISOString().slice(0,10) : dayOf(released) });
    }
  } else if (check === 'finished-no-play') {
    for (const g of db.prepare(`SELECT g.id, g.title, g.cover_url, g.status FROM games g WHERE g.hidden = 0 AND g.status IN ('beaten', 'completed')${one}
        AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND e.excluded = 0 AND (e.playtime_min > 0 OR e.last_played_at IS NOT NULL OR (e.account_id IS NULL AND e.ext_id GLOB 'playthrough:*')))
        AND NOT EXISTS (SELECT 1 FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.game_id = g.id AND e.excluded = 0 AND a.unlocked = 1)
        AND EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id)`).all(...args)) push(g, { status: g.status });
  } else if (check === 'start-after-play') {
    const firsts = firstPlays(db, { gameId });
    for (const g of gameRows(db, `g.hidden = 0 AND g.started_on IS NOT NULL${one}`, args)) {
      const f = firsts.get(g.id);
      if (!f) continue;
      const clues = [...f.firsts, ...(f.first_unlock ? [{ on: dayOf(f.first_unlock), t: f.first_unlock, from: 'first_achievement' }] : [])].sort((a, b) => compareDates(a.on, b.on));
      const c = clues[0];
      if (c && compareDates(c.on, g.started_on) < 0) {
        // the earlier day, if it fits the game's other dates
        const value = (f.sure || f.likely) && fits(g, 'started_on', c.on) ? c.on : null;
        push(g, { started_on: g.started_on, first_play: c.on, from: c.from, value });
      }
    }
  } else if (check === 'gone') {
    for (const r of db.prepare(`SELECT e.*, g.title game_title, g.cover_url game_cover, a.name account_name
        FROM entries e JOIN games g ON g.id = e.game_id LEFT JOIN accounts a ON a.id = e.account_id
        WHERE e.missing_since IS NOT NULL AND e.excluded = 0 AND g.hidden = 0${one} ORDER BY e.missing_since DESC`).all(...args)) {
      // Older game-wide answers cover only copies already missing when answered.
      const old = dismissed.get(checkKey(check,r.game_id));
      if (old != null && old >= r.missing_since && old >= r.first_seen_at) continue;
      const absence = absenceVersion(r);
      if (dismissed.has(checkKey(check,r.game_id,absence))) continue;
      const version = copyVersion(r);
      if (dismissed.has(checkKey(check,r.game_id,version))) continue;
      push({ id:r.game_id, title:r.game_title, cover_url:r.game_cover }, {
        entry_id:r.id, copy_version:version, absence_version:absence, platform:r.platform,
        system:checkupPlatform(r), account_name:r.account_name,
        minutes:r.playtime_min, since:r.missing_since,
      });
    }
  } else if (check === 'too-long') {
    const conflicts=catalogConflicts(db,gameId);
    for (const g of db.prepare(`SELECT g.id, g.title, g.cover_url, MAX(COALESCE(m.ttb_complete, 0), COALESCE(m.ttb_extra, 0), COALESCE(m.ttb_main, 0)) ttb,
        (SELECT COALESCE(SUM(playtime_min), 0) FROM entries e WHERE e.game_id = g.id AND e.excluded = 0) minutes
        FROM games g JOIN game_meta m ON m.game_id = g.id WHERE g.hidden = 0 AND m.igdb_id IS NOT NULL${one}
          AND NOT EXISTS (SELECT 1 FROM game_tags t WHERE t.game_id = g.id AND (${OPEN_ENDED_SQL}))`).all(...args)) {
      if (!conflicts.has(g.id) && g.ttb > 0 && g.minutes >= TOO_LONG_MIN && g.minutes > g.ttb * TOO_LONG) push(g, { minutes: g.minutes, typical: g.ttb, times: Math.round(g.minutes / g.ttb) });
    }
  } else if (check === 'no-details') {
    // only once game details are in use (some game matched): with them off, every game would be listed
    if (!db.prepare('SELECT 1 FROM game_meta WHERE igdb_id IS NOT NULL LIMIT 1').get()) return [];
    for (const g of db.prepare(`SELECT g.id, g.title, g.cover_url, m.matched_by FROM games g JOIN game_meta m ON m.game_id = g.id
        WHERE g.hidden = 0 AND m.igdb_id IS NULL${one} ORDER BY g.title`).all(...args)) push(g, { looked_up: true });
  }
  return out;
}

/** Library health, every check's count and a few covers: GET /librarian. */
export function libraryCheckup(db, { now = Date.now() } = {}) {
  return keptMemo(db, `librarian:${dayOf(now)}`, () => {
    const dismissed = dismissedChecks(db);
    const sample = (list) => list.slice(0, 4).map((x) => ({ game_id: x.game_id, title: x.title, cover_url: x.cover_url }));
    const fills = Object.keys(FILLS).map((id) => {
      const items = fillItems(db, id, { now, dismissed });
      return { id, count: items.length, sure: items.filter((x) => x.sure).length, sample: sample(items) };
    });
    const findings = FINDINGS.map((id) => { const items = findingItems(db, id, { now, dismissed }); return { id, count: items.length, sample: sample(items) }; });
    const sug = statusSuggestions(db, { now });
    const still = stillPlaying(db, { now });
    const dup = findDuplicates(db);
    const played = playedGameIds(db);
    const lib = db.prepare(`SELECT COUNT(*) n, SUM(status <> 'unset') with_status FROM games g WHERE g.hidden = 0 AND EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id)`).get();
    const started = played.size ? db.prepare(`SELECT COUNT(*) n FROM games WHERE started_on IS NOT NULL AND hidden = 0 AND id IN (SELECT value FROM json_each(?))`).get(JSON.stringify([...played])).n : 0;
    const playedShown = played.size ? db.prepare('SELECT COUNT(*) n FROM games WHERE hidden = 0 AND id IN (SELECT value FROM json_each(?))').get(JSON.stringify([...played])).n : 0;
    const startFill = fills.find((f) => f.id === 'start-dates');
    return {
      meters: {
        statuses: { have: lib.with_status || 0, of: lib.n || 0, can_fill: sug.total },
        start_dates: { have: started, of: playedShown, can_fill: startFill.sure, likely: startFill.count - startFill.sure },
        duplicates: { counted_twice: dup.counts.double_counted, suggestions: dup.counts.suggestions, different_games: dup.counts.different_games || 0 },
      },
      statuses: { count: sug.total, counts: sug.counts, sample: sample(sug.items) },
      still_playing: { count: still.length, sample: sample(still) },
      fills,
      findings,
      // what is waiting: the sidebar badge (sure fills, statuses, still playing, findings)
      waiting: sug.total + still.length + fills.reduce((a, f) => a + f.sure, 0) + findings.reduce((a, f) => a + f.count, 0),
    };
  });
}

/**
 * One game's checkup: what Vestigo knows (each fact with where it comes from), its fills and
 * findings, and its dates' clues. The game page's own answer (GET /games/:id) carries the rest.
 */
export function gameCheckup(db, gameId, { now = Date.now() } = {}) {
  const g = db.prepare(`SELECT id, title, cover_url, status, hidden, ${DATE_FIELDS.join(', ')} FROM games WHERE id = ?`).get(gameId);
  if (!g) return null;
  const dismissed = dismissedChecks(db);
  const fills = Object.keys(FILLS).map((id) => ({ id, item: fillItems(db, id, { gameId, now, dismissed })[0] || null })).filter((x) => x.item);
  const findings = FINDINGS.flatMap(id => findingItems(db, id, { gameId, now, dismissed }).map(item => ({ id, item })));
  const sug = statusSuggestions(db, { now }).items.find((x) => x.game_id === gameId) || null;
  const still = g.status === 'playing' ? stillPlaying(db, { now, gameId })[0] ?? null : null;
  const f = firstPlays(db, { gameId }).get(gameId) || null;
  const meta = db.prepare('SELECT igdb_id, name, release_date, ttb_main, ttb_extra, ttb_complete, matched_by FROM game_meta WHERE game_id = ?').get(gameId) || null;
  const pairs = (findDuplicates(db).suggestions || []).filter((s) => s.games.some((x) => x.id === gameId)).map((s) => ({ key: s.key, score: s.score, other: s.games.find((x) => x.id !== gameId) }));
  const twice = (findDuplicates(db).double_counted || []).some((x) => x.game.id === gameId);
  const last = lastPlayOf(db, gameId, { counted: true });
  // days: what the clues of when it was played are, oldest first (for the strip on the page)
  const marks = [];
  const comparable=meta && !catalogConflicts(db,gameId).has(gameId);
  if (comparable && meta.release_date) marks.push({ key: 'released', at: meta.release_date });
  for (const x of f?.firsts || []) if (x.t) marks.push({ key: `first_${x.from}`, at: x.t, on:x.on, entry_id: x.entry_id });
  if (f?.first_unlock) marks.push({ key: 'first_achievement', at: f.first_unlock });
  const seen = db.prepare('SELECT MIN(first_seen_at) t FROM entries WHERE game_id = ? AND account_id IS NOT NULL AND excluded = 0').get(gameId).t;
  if (seen) marks.push({ key: 'tracking_start', at: seen });
  const lastEntry = last && db.prepare('SELECT hist FROM entries WHERE game_id=? AND excluded=0 AND last_played_at=? ORDER BY id LIMIT 1').get(gameId,last);
  const manual = JSON.parse(lastEntry?.hist || '{}').manual;
  const lastOn = manual?.year_only && manual.end===last ? dayOf(last).slice(0,4) : null;
  if (last) marks.push({ key: 'last_played', at: last, on:lastOn });
  marks.sort((a, b) => a.at - b.at);
  return {
    game_id: g.id, title: g.title,
    first_play: f ? { sure: f.sure, likely: f.likely, first_unlock: f.first_unlock, unknown_copies: f.unknown_copies, firsts: f.firsts } : null,
    last_played_at: last, last_played_on:lastOn,
    release: comparable && meta.release_date ? { at: meta.release_date, from: 'igdb' } : null,
    typical_minutes: comparable ? { main: meta.ttb_main ?? null, extra: meta.ttb_extra ?? null, complete: meta.ttb_complete ?? null } : null,
    details: meta ? { matched: meta.igdb_id != null, name: meta.name ?? null, by: meta.matched_by } : null,
    marks,
    suggestions: {
      status: sug ? { status: sug.status, why: sug.why } : null,
      still_playing: still,
      fills: fills.map((x) => ({ id: x.id, ...x.item })),
      findings: findings.map((x) => ({ id: x.id, ...x.item })),
      duplicates: { counted_twice: twice, merge: pairs },
    },
  };
}

/** Fill the picked games (a fill's apply): only what the fill still offers is written. Returns { count, stale }. */
export function applyFill(db, check, picks, { now = Date.now() } = {}) {
  const spec = FILLS[check];
  const offered = new Map(fillItems(db, check, { now }).map((x) => [x.game_id, x]));
  const set = db.prepare(`UPDATE games SET ${spec.col} = ?, updated_at = ? WHERE id = ? AND ${spec.col} IS NULL`);
  let count = 0;
  for (const { game_id: id, value } of picks) {
    const x = offered.get(id);
    // the value must be the one offered (the list may have changed since it was shown)
    if (!x || x.value !== value) continue;
    count += set.run(value, now, id).changes;
  }
  return { count, stale: picks.length - count };
}

/** The game ids of a list of picks, checked: [{ game_id, value? }]. */
export function readPicks(list, { values = true } = {}) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const x of list) {
    const id = Number(x?.game_id);
    if (!Number.isInteger(id) || id <= 0) return null;
    if (values && (typeof x.value !== 'string' || !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(x.value))) return null;
    out.push(values ? { game_id: id, value: x.value } : { game_id: id });
  }
  return out;
}
