// Assumed hours: playtime for games a platform reports no time for.
//
// An older console (Xbox 360, PS3, PS Vita) reports a game's achievements and when it was last
// played, and no playtime. With the setting `assumed_hours` on, such a game gets an estimate of
// its hours from what its unlocks show of the play: how many sittings they fall into, how long
// those sittings ran, over how many days, and how rare the rarest of them is. IGDB's typical time
// for the game x the share of its achievements you unlocked weighs in where IGDB knows one. The
// hours are a guess, kept with the range they likely fall in; the dates are not (the unlock times
// and the last played date date them like any other history).
//
// The estimate is an entry of its own next to the platform's (no account, same platform,
// ext_id 'assumed:<the platform entry's id>'), so nothing a platform reported is ever changed:
// turning the setting off, or the platform reporting real time, removes it (but for an Xbox 360
// game's years on the 360, which the time Xbox reports cannot hold: see planAssumed). Its history is
// 'assumed' wherever history says what it rests on. reconcileAssumed() makes the entries match
// what the library holds now; it is safe to run at any time.

import { tx } from '../db.js';
import { flushRollups } from './rollup.js';
import { reinferMany, realTime } from './inference.js';

export const ASSUMED_PREFIX = 'assumed:';
export const isAssumed = (e) => e != null && e.account_id == null && String(e.ext_id || '').startsWith(ASSUMED_PREFIX);
/** SQL for "this entry is an assumption" on the alias given. */
export const assumedSql = (alias = 'e') => `(${alias}.account_id IS NULL AND ${alias}.ext_id LIKE 'assumed:%')`;

// IGDB's typical times for an endless game run to thousands of hours: no single game is assumed longer
export const MAX_TYPICAL = 200 * 60;
const MIN_MINUTES = 15;
const DAY = 86_400_000;

// Checked against 473 Xbox and PlayStation games whose platform does report the time. The share of
// the achievements x IGDB's time alone was right within a factor of two for 46% of them; the play
// the unlock times show is right for 64% (53% for the games IGDB has no time for, tested on games
// held back from the fit), and for a tenth as many games is it out by more than a factor of four.
//
// Unlocks less than three hours apart are one sitting. A sitting is worth about 80 minutes when
// it shows one unlock, more the longer its unlocks run, the longer you kept coming back to the
// game and the rarer the rarest achievement you earned in it.
const SITTING_GAP = 3 * 3_600_000;
const SITTING = 41;        // minutes x sittings x ...
const RUN_POWER = 0.2;     // ... (30 + minutes from the first to the last unlock of each sitting) ^
const SPAN_POWER = 0.14;   // ... (1 + days from the first unlock to the last play) ^
const RARE_POWER = -0.18;  // ... (the rarest unlocked achievement's % of players, 1 to 50) ^
const RARE_UNKNOWN = 20;
// The kind of game: a sitting of a racing or arcade game is shorter than one of a role-playing or
// tactics game with the same unlocks (IGDB's genres; a game of several takes the mean, each genre
// not listed counting as 1). Held back from the fit, these put 66% of the racing, arcade, platform
// and sports games within a factor of two, from 58%.
const GENRE = { Racing: 0.6, Arcade: 0.6, Platform: 0.8, Indie: 0.85, Sport: 0.85, 'Role-playing (RPG)': 1.15, 'Turn-based strategy (TBS)': 1.15,
  Tactical: 1.3, "Hack and slash/Beat 'em up": 1.1 };
// unlocks with no time (earned offline) stand for play like the dated ones, up to four times over
const UNDATED_MOST = 4;
// no unlock has a time: each is worth about 50 minutes at the usual rarity
const UNLOCK = 150;
const UNLOCK_RARE_POWER = -0.36;
// IGDB's time x your share of the achievements weighs in by up to a half, more the larger the share
// (a small share says little: 3 of 50 is an evening in one game and a week in another)
const SHARE_WEIGHT = 0.7;
const SHARE_WEIGHT_MOST = 0.5;
// All of a game when IGDB knows only a shorter time: the usual ratio of its times
const WHOLE = { complete: 1, extra: 1.65, main: 2.5 };
// A game you finished took a good part of its main story (those with real hours: half took over
// 1.4x it, a quarter under 0.4x), though never over twice what the play shows
const FINISHED = 0.6;
const FINISHED_MOST = 2;
// The most a stretch of days is taken to hold: 8 hours, and 4 more for each day from the first
// unlock to the last play (the pace of the most intense 2% of those games)
const SPAN_BASE = 480;
const SPAN_PER_DAY = 240;
const SPAN_UNLOCKS = 5; // fewer dated unlocks do not show when play began
// more unlocks than this in one minute were not earned then: a console coming online stamps them all
const BATCH = 5;
// The numbers above are one library's. Another player's sittings run longer or shorter, and their
// own games say by how much: the games a platform does report time for get the same guess, and the
// usual ratio of the real hours to it (the median) scales the guesses on that platform. It needs 40
// such games, counts for n / (n + 30) of what they say, stays between a half and twice, and moves
// only when it would differ by 15% from the scale in use: under that, a library's own halves
// disagree as much. On a library the numbers were not fitted to (198 Steam games, where the guess
// ran 1.4x high) it took the games within a factor of two from 52% to 60%, measured on the half
// held back; on the library they were fitted to it changes nothing.
const OWN_FEWEST = 40;
const OWN_WEIGHT = 30;
const OWN_MOST = 2;
const OWN_STEP = 0.15;
const OWN_GAMES = 300; // at most: past that every 2nd, 4th, 8th... of them
// Two games in three with real hours fall inside these factors of the guess, by its sittings
const RANGE = [[1, 0.35, 2.7], [4, 0.45, 2], [Infinity, 0.65, 1.85]];

/**
 * What unlock times say of the play: { dated (unlocks with a time of their own), days (local days
 * with one), sittings, sitting_minutes (first to last unlock of each sitting, summed), span_days
 * (first unlock to the last play) }.
 */
export function unlockPlay(times, lastPlayedAt = null) {
  const byMinute = new Map();
  for (const t of times) { const k = Math.floor(t / 60_000); byMinute.set(k, (byMinute.get(k) || 0) + 1); }
  const own = times.filter((t) => byMinute.get(Math.floor(t / 60_000)) <= BATCH).sort((a, b) => a - b);
  let sittings = 0; let run = 0; let prev = null;
  for (const t of own) {
    if (prev == null || t - prev > SITTING_GAP) sittings++; else run += t - prev;
    prev = t;
  }
  const last = Math.max(prev ?? 0, lastPlayedAt || 0);
  return { dated: own.length, days: new Set(own.map((t) => new Date(t).toDateString())).size, sittings,
    sitting_minutes: Math.round(run / 60_000), span_days: own.length ? Math.max(0, (last - own[0]) / DAY) : 0 };
}

const round5 = (m) => Math.max(MIN_MINUTES, Math.round(m / 5) * 5);

/**
 * The scale a library's own games give its guesses: `ratios` are real minutes / guessed minutes of
 * the games with both, `inUse` the scale the guesses have now (1: none). Returns the scale to use,
 * in steps of 0.05.
 */
export function ownScale(ratios, inUse = 1) {
  const r = ratios.filter((x) => x > 0 && Number.isFinite(x)).map(Math.log).sort((a, b) => a - b);
  const kept = inUse > 0 && Number.isFinite(inUse) ? inUse : 1;
  if (r.length < OWN_FEWEST) return 1;
  const median = r.length % 2 ? r[(r.length - 1) / 2] : (r[r.length / 2 - 1] + r[r.length / 2]) / 2;
  const says = Math.min(OWN_MOST, Math.max(1 / OWN_MOST, Math.exp(median * r.length / (r.length + OWN_WEIGHT))));
  if (Math.abs(Math.log(says / kept)) < Math.log(1 + OWN_STEP)) return kept;
  const step = Math.round(says * 20) / 20;
  return Math.abs(Math.log(step)) < Math.log(1 + OWN_STEP) ? 1 : step;
}

/**
 * The hours assumed for one game: { minutes, low, high (the range they likely fall in), typical_minutes,
 * typical ('complete' | 'extra' | 'main'; both null when IGDB has no time for the game: the guess rests
 * on the unlocks alone), share, floor, unlock_days, sittings, capped }. dated, days, sittings,
 * sitting_minutes and span_days are unlockPlay()'s; rarest is the rarest unlocked achievement's % of
 * players; genres are IGDB's (genre: the factor they gave, when not 1); scale is ownScale()'s (own: the
 * scale, when not 1). floor: raised for a game you finished; capped: held to what its days can hold.
 */
export function assume({ unlocked, total, ttb_main: main, ttb_extra: extra, ttb_complete: complete, finished = false,
  dated = 0, days = 0, sittings = 0, sitting_minutes: run = 0, span_days: spanDays = 0, rarest = null, genres = [], scale = 1 }) {
  if (!(unlocked > 0) || !(total > 0)) return null;
  const share = Math.min(1, unlocked / total);
  const rare = Math.min(50, Math.max(1, rarest > 0 ? rarest : RARE_UNKNOWN));
  dated = Math.min(dated, unlocked);
  let minutes = dated > 0 && sittings > 0
    ? SITTING * sittings * (30 + run) ** RUN_POWER * (1 + spanDays) ** SPAN_POWER * rare ** RARE_POWER * Math.min(UNDATED_MOST, unlocked / dated)
    : UNLOCK * unlocked * rare ** UNLOCK_RARE_POWER;
  const kind = genres.length ? Math.exp(genres.reduce((a, g) => a + Math.log(Object.hasOwn(GENRE, g) ? GENRE[g] : 1), 0) / genres.length) : 1;
  minutes *= kind;
  // every achievement is a completionist's run; with no such time, the longest IGDB knows
  const typical = complete > 0 ? 'complete' : extra > 0 ? 'extra' : main > 0 ? 'main' : null;
  const t = typical ? Math.min(MAX_TYPICAL, { complete, extra, main }[typical]) : null;
  if (typical) {
    const weight = Math.min(SHARE_WEIGHT_MOST, SHARE_WEIGHT * share);
    minutes = minutes ** (1 - weight) * (share * Math.min(MAX_TYPICAL, t * WHOLE[typical])) ** weight;
  }
  // what this library's own games say of its sittings
  const own = scale > 0 && Number.isFinite(scale) ? scale : 1;
  minutes *= own;
  // the unlocks themselves show this much play
  const shown = dated > 0 ? run : 0;
  minutes = Math.max(minutes, shown);
  // a game you finished (its status, or a beaten or 100% date kept while you replay it)
  const least = finished && main > 0 ? Math.min(FINISHED * Math.min(MAX_TYPICAL, main), FINISHED_MOST * minutes) : 0;
  const floor = least > minutes;
  if (floor) minutes = least;
  const room = dated >= SPAN_UNLOCKS && dated >= 0.75 * unlocked ? Math.max(shown, SPAN_BASE + SPAN_PER_DAY * spanDays) : Infinity;
  const capped = minutes > room;
  minutes = Math.min(minutes, room, MAX_TYPICAL);
  const [, lo, hi] = RANGE.find(([most]) => (dated > 0 ? sittings : 1) <= most);
  const out = round5(minutes);
  return { minutes: out, low: Math.min(out, round5(Math.max(minutes * lo, shown))), high: Math.max(out, round5(Math.min(minutes * hi, room, MAX_TYPICAL))),
    typical_minutes: t, typical, share: Math.round(share * 1000) / 1000, floor: floor && !capped, unlock_days: days, sittings, capped,
    ...(kind !== 1 ? { genre: Math.round(kind * 100) / 100 } : {}), ...(own !== 1 ? { own } : {}) };
}

// The day an Xbox One could first run Xbox 360 games (its preview, 15 June 2015): no play of a 360
// game before it is in the time Xbox reports
export const XBOX_COUNTS_FROM = Date.UTC(2015, 5, 15);

/**
 * What the library calls for: one assumption for every counted platform entry with unlocks and no
 * playtime, in a game no one gave hours by hand. A copy TrueAchievements brought back (an Xbox 360
 * game past Xbox's 1000-title list) is a platform entry here: it has the platform's achievements
 * and, like the platform, no time. An Xbox 360 game Xbox does report time for gets one for its years
 * on the 360 (calc.before). Returns { items, no_typical (those IGDB has no time for: guessed from the
 * unlocks alone), tuned: [{ platform, scale, games }] (the platforms whose guesses the library's own
 * games scale: see ownScale) }.
 */
// An Xbox title's console generation: '360' (an Xbox 360 title, which a One or Series plays too),
// 'modern' (One, Series, PC), null when unknown. A TrueAchievements copy says it in its account.
function xboxGen(e) {
  const ext = String(e.ext_id || '');
  if (ext.startsWith('import:trueachievements 360:')) return '360';
  if (ext.startsWith('import:trueachievements:')) return 'modern';
  let devices = [];
  try { devices = JSON.parse(e.meta || '{}')?.devices; } catch { /* none */ }
  if (!Array.isArray(devices) || !devices.length) return null;
  return devices.map(String).includes('Xbox360') ? '360' : 'modern';
}

// The game's other copies on the platform that report time. (+account_id: left to itself SQLite reads
// every synced entry for it, the whole library once per game.)
export const OTHER_BUILDS = `SELECT id, ext_id, meta FROM entries WHERE game_id = ? AND platform = ? AND id != ? AND +account_id IS NOT NULL
  AND excluded = 0 AND playtime_min > 0`;

/** The scale the library's assumptions of a platform were made with (see ownScale). */
function scaleInUse(db, platform) {
  let inUse = 1;
  for (const e of db.prepare(`SELECT e.meta FROM entries e WHERE ${assumedSql('e')} AND e.platform = ? ORDER BY e.id LIMIT 1`).all(platform)) {
    try { inUse = JSON.parse(e.meta || '{}')?.assumed?.own ?? 1; } catch { /* none */ }
  }
  return inUse;
}

/** `game`: only what one game calls for, with the scales in use (nothing about one game's marks changes them). */
export function planAssumed(db, { game = null } = {}) {
  const rows = db.prepare(`SELECT e.id, e.game_id, e.platform, e.ext_id, e.meta, e.title, e.icon_url, e.cover_url, e.playtime_min, e.last_played_at, e.first_seen_at, g.status,
      (g.status IN ('beaten', 'completed') OR g.beaten_on IS NOT NULL OR g.completed_on IS NOT NULL) ever_finished,
      m.ttb_main, m.ttb_extra, m.ttb_complete, m.release_date,
      (SELECT COUNT(*) FROM achievements a WHERE a.entry_id = e.id) total,
      (SELECT COUNT(*) FROM achievements a WHERE a.entry_id = e.id AND a.unlocked = 1) unlocked,
      (SELECT MIN(a.rarity) FROM achievements a WHERE a.entry_id = e.id AND a.unlocked = 1 AND a.rarity > 0) rarest,
      (SELECT COALESCE(SUM(x.playtime_min), 0) FROM entries x WHERE x.game_id = e.game_id AND x.excluded = 0 AND NOT ${assumedSql('x')}) game_minutes,
      (SELECT COUNT(*) FROM entries x WHERE x.game_id = e.game_id AND x.account_id IS NULL AND x.excluded = 0 AND x.playtime_min > 0 AND NOT ${assumedSql('x')}
        AND (x.platform <> 'manual' OR x.baseline_min > 0)
        AND NOT (json_valid(x.meta) AND COALESCE(json_extract(x.meta, '$.keep_assumed'), 0) = 1)) by_hand
    FROM entries e JOIN games g ON g.id = e.game_id LEFT JOIN game_meta m ON m.game_id = e.game_id AND m.igdb_id IS NOT NULL
    WHERE (e.account_id IS NOT NULL OR e.ext_id LIKE 'import:trueachievements%') AND e.excluded = 0
      AND (e.playtime_min = 0 OR (e.platform = 'xbox' AND e.account_id IS NOT NULL))
      AND EXISTS (SELECT 1 FROM achievements a WHERE a.entry_id = e.id AND a.unlocked = 1)${game == null ? '' : ' AND e.game_id = ?'}
    ORDER BY e.id`).all(...(game == null ? [] : [game]));
  const times = db.prepare('SELECT unlocked_at t FROM achievements WHERE entry_id = ? AND unlocked = 1 AND unlocked_at IS NOT NULL ORDER BY unlocked_at');
  const genresOf = db.prepare("SELECT name FROM game_tags WHERE game_id = ? AND kind = 'genre' ORDER BY name");
  const timed = db.prepare(OTHER_BUILDS);
  const rarestBefore = db.prepare('SELECT MIN(rarity) r FROM achievements WHERE entry_id = ? AND unlocked = 1 AND rarity > 0 AND unlocked_at < ?');
  const scales = new Map();
  const scaleOf = (platform) => {
    if (!scales.has(platform)) scales.set(platform, game == null ? ownHours(db, platform, { times, genresOf }) : { scale: scaleInUse(db, platform) });
    return scales.get(platform);
  };
  const items = [];
  let noTypical = 0;
  const now = Date.now();
  for (const r of rows) {
    // hours you entered yourself, or imported, already say how long the game took. Play you log
    // by hand, session by session, does not: 45 minutes this evening say nothing of the years the
    // unlocks are from (they took a 40 hour estimate away at the next sync)
    if (r.by_hand) continue;
    // another Xbox build of the game on the same console generation already counts the time (Xbox
    // keeps a title per build, and its count can sit on one while the achievements sit on another:
    // MGS V's 71 h on the PC title, its unlocks on the One title - one play, not two)
    // Time Xbox does report for an Xbox 360 game is its play on a newer console only: a 360 never
    // reported any. Unlocks from before a newer console could run the game are play that count
    // leaves out (15 achievements over six evenings in 2012, and "31 minutes played"): those
    // years are assumed from those unlocks alone, up to the last of them.
    const earlier = r.playtime_min > 0;
    const gen = r.platform === 'xbox' ? xboxGen(r) : null;
    if (earlier && gen !== '360') continue;
    if (gen && timed.all(r.game_id, r.platform, r.id).some((x) => xboxGen(x) === gen)) continue;
    const all = times.all(r.id).map((x) => x.t).filter((t) => realTime(t) && t <= now);
    const unlocks = earlier ? all.filter((t) => t < XBOX_COUNTS_FROM) : all;
    if (earlier && !unlocks.length) continue;
    const anchors = unlocks.slice(-500);
    const last = earlier ? anchors.at(-1) : realTime(r.last_played_at) ?? anchors.at(-1) ?? null;
    if (earlier) Object.assign(r, { unlocked: unlocks.length, rarest: rarestBefore.get(r.id, XBOX_COUNTS_FROM).r, ever_finished: 0 });
    const a = assume({ ...r, finished: !!r.ever_finished && r.game_minutes === 0, genres: genresOf.all(r.game_id).map((x) => x.name), scale: scaleOf(r.platform).scale,
      ...unlockPlay(unlocks, last == null ? null : Math.min(last, now)) });
    if (!a) continue;
    if (!a.typical) noTypical++;
    items.push({ source: r.id, game_id: r.game_id, platform: r.platform, title: r.title, icon_url: r.icon_url, cover_url: r.cover_url, first_seen_at: r.first_seen_at,
      minutes: a.minutes, anchors, last_played_at: last, release_at: realTime(r.release_date) ?? null,
      calc: { source_entry: r.id, unlocked: r.unlocked, total: r.total, ...a, ...(earlier ? { before: XBOX_COUNTS_FROM } : {}) } });
  }
  const tuned = [...scales].filter(([, x]) => x.scale !== 1).map(([platform, x]) => ({ platform, ...x }));
  return { items, no_typical: noTypical, tuned };
}

/**
 * What a platform's games with real hours say of the guess: { scale (ownScale()), games (those it
 * rests on) }. The platform's entries with reported time and unlocks are guessed as if they had no
 * time, and compared: all of them up to 300, past that every 2nd (4th, 8th...) in the order the
 * library was added. Spread over the whole of it, because the games last played alone run up to
 * 15% off the rest (in one library, by the year); and the same games sync after sync, because
 * another draw of 300 each time would be another answer each time, and now and then one 15% away.
 * An Xbox 360 title is left out: its time is its play on a newer console only. The scale in use
 * is read off the assumptions the library holds.
 */
function ownHours(db, platform, { times, genresOf }) {
  const all = db.prepare(`SELECT e.id, e.ext_id, ${platform === 'xbox' ? 'e.meta' : 'NULL meta'} FROM entries e
    WHERE e.platform = ? AND e.account_id IS NOT NULL AND e.excluded = 0 AND e.playtime_min > 0
      AND EXISTS (SELECT 1 FROM achievements a WHERE a.entry_id = e.id AND a.unlocked = 1)
    ORDER BY e.id`).all(platform).filter((r) => platform !== 'xbox' || xboxGen(r) !== '360');
  let every = 1;
  while (all.length / every > OWN_GAMES) every *= 2;
  const some = all.filter((_, i) => i % every === 0);
  const row = db.prepare(`SELECT e.id, e.game_id, e.playtime_min, e.last_played_at, m.ttb_main, m.ttb_extra, m.ttb_complete,
      (SELECT COUNT(*) FROM achievements a WHERE a.entry_id = e.id) total,
      (SELECT COUNT(*) FROM achievements a WHERE a.entry_id = e.id AND a.unlocked = 1) unlocked,
      (SELECT MIN(a.rarity) FROM achievements a WHERE a.entry_id = e.id AND a.unlocked = 1 AND a.rarity > 0) rarest
    FROM entries e LEFT JOIN game_meta m ON m.game_id = e.game_id AND m.igdb_id IS NOT NULL WHERE e.id = ?`);
  const now = Date.now();
  const ratios = [];
  for (const { id } of some) {
    const r = row.get(id);
    const unlocks = times.all(r.id).map((x) => x.t).filter((t) => realTime(t) && t <= now);
    const last = realTime(r.last_played_at) ?? unlocks.at(-1) ?? null;
    const a = assume({ ...r, genres: genresOf.all(r.game_id).map((x) => x.name), ...unlockPlay(unlocks, last == null ? null : Math.min(last, now)) });
    if (a) ratios.push(r.playtime_min / a.minutes);
  }
  return { scale: ownScale(ratios, scaleInUse(db, platform)), games: ratios.length };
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

/** What turning it on would add (or adds now): { enabled, games, minutes, no_typical, tuned: [{ platform, scale, games }] (see ownScale), by_platform: [{ platform, games, minutes }], top: [{ game_id, title, minutes }] }. */
export function assumedSummary(db, settings) {
  const { items, no_typical: noTypical, tuned } = planAssumed(db);
  const by = new Map();
  for (const it of items) { const x = by.get(it.platform) || { platform: it.platform, games: 0, minutes: 0 }; x.games++; x.minutes += it.minutes; by.set(it.platform, x); }
  const counted = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(playtime_min), 0) m FROM entries e WHERE ${assumedSql('e')} AND e.excluded = 0`).get();
  return {
    enabled: settings.get('assumed_hours') === true,
    games: items.length, minutes: items.reduce((a, x) => a + x.minutes, 0), no_typical: noTypical, tuned,
    counted_games: counted.n, counted_minutes: counted.m,
    by_platform: [...by.values()].sort((a, b) => b.minutes - a.minutes),
    top: [...items].sort((a, b) => b.minutes - a.minutes).slice(0, 5).map((x) => ({ game_id: x.game_id, title: x.title, minutes: x.minutes })),
  };
}

/**
 * Make the assumed entries match the library: created, re-sized or removed as the setting, the
 * achievements, IGDB's times and the platform's own playtime say. Your choices on one stay
 * (excluded from totals, the dates you set). `game`: only that game's, when nothing but what you say of
 * it changed. Returns { created, updated, removed }.
 */
export function reconcileAssumed(db, settings, { log = null, game = null } = {}) {
  const on = settings.get('assumed_hours') === true;
  const existing = db.prepare(`SELECT * FROM entries e WHERE ${assumedSql('e')}${game == null ? '' : ' AND e.game_id = ?'}`).all(...(game == null ? [] : [game]));
  if (!on && !existing.length) return { created: 0, updated: 0, removed: 0 };
  const want = on ? planAssumed(db, { game }).items : [];
  const have = new Map(existing.map((e) => [e.ext_id, e]));
  const out = { created: 0, updated: 0, removed: 0 };
  const touched = [];
  tx(db, () => {
    const keep = new Set(want.map((w) => `${ASSUMED_PREFIX}${w.source}`));
    for (const e of existing) if (!keep.has(e.ext_id)) { db.prepare('DELETE FROM entries WHERE id = ?').run(e.id); out.removed++; }
    const ins = db.prepare(`INSERT INTO entries(account_id, game_id, platform, ext_id, title, icon_url, cover_url, playtime_min, baseline_min, last_played_at, first_seen_at, last_synced_at, hist, meta)
      VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const upd = db.prepare('UPDATE entries SET game_id = ?, title = ?, icon_url = ?, cover_url = ?, playtime_min = ?, baseline_min = ?, last_played_at = ?, hist = ?, meta = ?, inferred_v = 0 WHERE id = ?');
    const now = Date.now();
    for (const w of want) {
      const ext = `${ASSUMED_PREFIX}${w.source}`;
      const old = have.get(ext);
      const prev = old ? JSON.parse(old.hist || '{}') : {};
      // the evidence is the platform entry's; what you said of the dates stays. The first unlock is
      // an unlock and no first played date: play began before it, so it is no hard start (as one it
      // left hours undated that had to fit between it and the last play)
      const hist = { tracking_start: w.first_seen_at, last_played_at: w.last_played_at, anchors: w.anchors, release_at: w.release_at,
        ...(prev.manual ? { manual: prev.manual } : {}), ...(prev.mode ? { mode: prev.mode } : {}) };
      const meta = JSON.stringify({ assumed: w.calc });
      if (!old) {
        touched.push(Number(ins.run(w.game_id, w.platform, ext, w.title, w.icon_url, w.cover_url, w.minutes, w.minutes, w.last_played_at, w.first_seen_at, now, JSON.stringify(hist), meta).lastInsertRowid));
        out.created++;
        continue;
      }
      const same = old.game_id === w.game_id && old.playtime_min === w.minutes && old.baseline_min === w.minutes && old.last_played_at === w.last_played_at && old.meta === meta
        && JSON.stringify([prev.anchors || [], prev.first_played_at ?? null, prev.release_at ?? null]) === JSON.stringify([w.anchors, null, w.release_at]);
      if (same) continue;
      // a confirmed estimate is kept row by row while it adds up: other hours need other rows
      if (hist.manual?.chunks && old.baseline_min !== w.minutes) { delete hist.manual.chunks; delete hist.manual.undated; }
      // the stretches you set keep their dates and their shares of the hours
      if (hist.manual?.stretches) hist.manual.stretches = scaled(hist.manual.stretches, w.minutes);
      upd.run(w.game_id, w.title, w.icon_url, w.cover_url, w.minutes, w.minutes, w.last_played_at, JSON.stringify(hist), meta, old.id);
      touched.push(old.id);
      out.updated++;
    }
    if (out.removed) flushRollups(db);
    if (touched.length) {
      flushRollups(db);
      reinferMany(db, touched, { settings: settings.all() });
      flushRollups(db);
    }
  });
  if (log && (out.created || out.updated || out.removed)) log.info?.(`Assumed hours: ${out.created} added, ${out.updated} updated, ${out.removed} removed`);
  return out;
}
