// What the Apple TV showcase adds to /showcase beyond the dashboard's numbers: art big enough for a
// 4K screen, the all-platform trophy case, all-time records, the series played most, and comparisons
// that make a total mean something from across the room.
//
// Art per game, best first:
//   hero  a wide picture with no text on it: Steam's library hero (3840x1240), PlayStation's key art
//         (from the game list, stored at sync), else IGDB's first artwork or screenshot at 1080p
//   logo  Steam's transparent logo, or PlayStation's, when there is one
//   cover the cover at a size for a TV (Steam's 2x, IGDB's 1080p, Xbox and PlayStation scaled to 1200)
// Every URL may still fail to load (Steam has no hero for some apps): the TV falls back in order.

import { knownLaunch, copyRelease, calendarDay } from './release-evidence.js';
import { scanRows } from '../util.js';
import { recordBasics, punchcard, timeline, quietEra } from './insights.js';
import { trophyCase } from './trophies.js';
import { franchiseList } from './franchises.js';
import { legends } from './legends.js';
import { eraName } from './legends/eras.js';
import { dayKey, isKept, keptLibraryMemo, filter, playRows, playRange, playParts, playMemo, unlockMemo, unmarkedMemo, keptUnmarkedMemo, hiddenGames } from './stats.js';
import { gameMonthsTo, playMonthsTo } from './play-months.js';

const STEAM = 'https://cdn.cloudflare.steamstatic.com/steam/apps';
const IGDB = (size, id) => `https://images.igdb.com/igdb/image/upload/${size}/${id}.jpg`;
const STEAM_APP = /\/steam\/apps\/(\d+)\//;

const safeJson = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
/** An image address a TV can load: Xbox and Microsoft Store art comes as http://, which tvOS refuses. */
export function secure(url) {
  if (!url) return url;
  return String(url)
    .replace(/^http:\/\/images-eds\.xboxlive\.com\//, 'https://images-eds-ssl.xboxlive.com/')
    .replace(/^http:\/\/(store-images\.s-microsoft\.com|images-eds-ssl\.xboxlive\.com|image\.xboxlive\.com|image\.api\.playstation\.com|cdn\.cloudflare\.steamstatic\.com)\//, 'https://$1/');
}
const sized = (url, w) => (/^https?:\/\/(store-images\.s-microsoft\.com|images-eds(-ssl)?\.xboxlive\.com|image\.api\.playstation\.com)\//.test(url)
  && !/[?&]w=\d/.test(url) ? `${url}${url.includes('?') ? '&' : '?'}w=${w}` : url);

/** A cover at a size for a TV: the same picture, asked for bigger where the host can. */
export function bigCover(raw) {
  if (!raw) return null;
  const url = secure(raw);
  if (STEAM_APP.test(url) && /library_600x900\.jpg$/.test(url)) return url.replace('library_600x900.jpg', 'library_600x900_2x.jpg');
  if (/images\.igdb\.com\/igdb\/image\/upload\/t_[a-z_0-9]+\//.test(url)) return url.replace(/\/t_[a-z_0-9]+\//, '/t_1080p/');
  return sized(url, 1200);
}

/** { [game_id]: { hero, logo, cover } } for these games (ids that are not games are left out). */
export function gameArt(db, ids) {
  const want = [...new Set(ids.filter((id) => Number.isInteger(id)))];
  if (!want.length) return {};
  const marks = want.map(() => '?').join(',');
  const games = db.prepare(`SELECT g.id, g.cover_url, m.cover_image, m.art_image FROM games g LEFT JOIN game_meta m ON m.game_id = g.id WHERE g.id IN (${marks})`).all(...want);
  const entries = db.prepare(`SELECT game_id, platform, ext_id, cover_url, meta FROM entries WHERE game_id IN (${marks}) AND excluded = 0 ORDER BY playtime_min DESC`).all(...want);
  const out = {};
  for (const g of games) {
    const mine = entries.filter((e) => e.game_id === g.id);
    const steam = mine.find((e) => e.platform === 'steam' && /^\d+$/.test(e.ext_id))?.ext_id
      || mine.map((e) => e.cover_url).concat(g.cover_url).map((u) => STEAM_APP.exec(u || '')?.[1]).find(Boolean);
    // key art a store sent with the game (PlayStation's concept images, Xbox's title images), kept at sync
    const store = mine.map((e) => safeJson(e.meta)).find((m) => m.hero || m.logo) || {};
    const hero = steam ? `${STEAM}/${steam}/library_hero.jpg`
      : store.hero ? sized(secure(store.hero), 1920)
        : g.art_image ? IGDB('t_1080p', g.art_image) : null;
    const logo = steam ? `${STEAM}/${steam}/logo.png` : store.logo ? sized(secure(store.logo), 800) : null;
    const cover = bigCover(g.cover_url) || (g.cover_image ? IGDB('t_1080p', g.cover_image) : null);
    // a hero from another source than the cover too (Steam may have none): the TV tries them in turn
    const alt = steam && g.art_image ? IGDB('t_1080p', g.art_image) : null;
    out[g.id] = { hero, logo, cover, ...(alt ? { hero_alt: alt } : {}) };
  }
  return out;
}

const extrasKey = (now, weekStartsOn) => `showcase-extras:${dayKey(now)}:${weekStartsOn}`;
/** Are the TV's extra parts there already (isKept)? */
export const extrasKept = (db, { weekStartsOn = 1, now = Date.now() } = {}) => isKept(db, extrasKey(now, weekStartsOn));
/**
 * What the TV shows is seen by the whole room: hidden games count in its figures and are never named.
 * The TV's extra parts: { trophy_case, records, series, comparisons }. Worked out once a day (or
 * after a write), like the trophy case and the records it reads.
 */
export function showcaseExtras(db, { weekStartsOn = 1, now = Date.now() } = {}) {
  return keptLibraryMemo(db, extrasKey(now, weekStartsOn), () => {
    const tc = trophyCase(db, { now, named: true });
    const rec = recordBasics(db, { range: 'all', estimates: 'exclude', weekStartsOn, now, named: true });
    const fr = franchiseList(db, { now, limit: 3, named: true }).items.filter((f) => f.minutes > 0).map((f) => ({
      id: f.id, name: f.name, games: f.games, played: f.played, finished: f.finished, minutes: f.minutes,
      first_year: f.first_day ? Number(f.first_day.slice(0, 4)) : null, last_year: f.last_day ? Number(f.last_day.slice(0, 4)) : null, covers: f.covers.map(bigCover),
    }));
    // when in the day play happens, over the last year (tracked play with times)
    const pc = punchcard(db, { range: '365d', weekStartsOn, now });
    // grid: [weekday 0 = Sunday][hour] minutes, for a week-by-hour glow
    // and per platform, by hour of the day (same window and rules), so a scene can place each
    // platform where in the day it is really played: [{ platform, hours[24] }], most played first
    let platforms = [];
    if (pc.hours.some((m) => m > 0)) {
      const timed = { fromDay: dayKey(pc.range.from), toDay: dayKey(pc.range.to), estimates: 'exclude' };
      const by = new Map();
      for (const r of playRange(db, 'h', timed, (from) => `SELECT h.platform pl, h.hour, SUM(h.minutes) m ${from} GROUP BY h.platform, h.hour`)) {
        if (!(r.hour >= 0 && r.hour < 24) || !(r.m > 0)) continue;
        if (!by.has(r.pl)) by.set(r.pl, Array.from({ length: 24 }, () => 0));
        by.get(r.pl)[r.hour] += r.m;
      }
      const sum = (a) => a.reduce((x, y) => x + y, 0);
      platforms = [...by.entries()].map(([platform, hours]) => ({ platform, hours: hours.map((m) => Math.round(m * 10) / 10) }))
        .filter((p) => sum(p.hours) > 0).sort((a, b) => sum(b.hours) - sum(a.hours) || a.platform.localeCompare(b.platform));
    }
    // Use the punchcard's own reporting period and unrounded source sums.
    // Summing the displayed cells can change the total and omit window-only play.
    const clock = pc.hours.some((m) => m > 0) ? {
      hours: pc.hours, weekday: pc.weekday, grid: pc.minutes, platforms,
      total_minutes: pc.total_minutes, tracked_minutes: pc.tracked_minutes, untimed_minutes: pc.untimed_minutes,
    } : null;
    // the newest unlocks, every platform, with their icons
    const unlocks = db.prepare(`SELECT a.name, a.icon_url, a.rarity, a.unlocked_at, a.grade, a.points, e.platform, e.game_id, g.title FROM achievements a
      JOIN entries e ON e.id = a.entry_id JOIN games g ON g.id = e.game_id
      WHERE a.unlocked = 1 AND e.excluded = 0 AND g.hidden = 0 AND a.unlocked_at IS NOT NULL AND a.unlocked_at <= ? ORDER BY a.unlocked_at DESC LIMIT 12`).all(now)
      .map((u) => ({ ...u, icon_url: secure(u.icon_url), rarity: u.rarity != null ? Math.round(u.rarity * 10) / 10 : null }));
    return { trophy_case: tc, records: rec, series: fr, comparisons: comparisons(tc.minutes), clock, unlocks, rarity: raritySpread(db, { now }) };
  });
}

/** Unlock rarity steps, as a share of players: the rarest first. */
export const RARITY_STEPS = [[0, 1], [1, 5], [5, 10], [10, 25], [25, 50], [50, 100]];

/**
 * How rare your unlocks are: { total, steps: [{ from, to, count }] } over every unlocked achievement
 * that has a rarity (percent of players), rarest first. null when none has one.
 */
export function raritySpread(db, { now = Date.now() } = {}) {
  const counts = RARITY_STEPS.map(() => 0);
  let total = 0;
  // a step holds from (inclusive) to (exclusive); 100% belongs to the last
  const step = `CASE ${RARITY_STEPS.slice(0, -1).map(([, to], i) => `WHEN a.rarity < ${to} THEN ${i}`).join(' ')} ELSE ${RARITY_STEPS.length - 1} END`;
  const count = (until) => db.prepare(`SELECT ${step} i, COUNT(*) n, MAX(a.unlocked_at) last FROM achievements a NOT INDEXED JOIN entries e ON e.id = a.entry_id
    WHERE a.unlocked = 1 AND e.excluded = 0 AND a.rarity >= 0 AND (a.unlocked_at IS NULL OR a.unlocked_at <= ?) GROUP BY i`).all(until);
  // (counted once until an unlock changes; anew only while one is dated after now)
  const every = unlockMemo(db, 'rarity-steps', () => count(Number.MAX_SAFE_INTEGER));
  for (const { i, n } of every.some((r) => r.last > now) ? count(now) : every) { counts[i] = n; total += n; }
  return total ? { total, steps: RARITY_STEPS.map(([from, to], i) => ({ from, to, count: counts[i] })) } : null;
}

const round1 = (m) => Math.round(m * 10) / 10;
const monthKeys = (fromKey, toKey) => {
  const out = [];
  let [y, m] = fromKey.split('-').map(Number);
  const [ty, tm] = toKey.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
};

/**
 * The year as a race: this year's most played games (up to `limit`), each with its minutes month by
 * month from January to this month, and each month's own most played game (any game).
 * { year, months: [YYYY-MM], games: [{ game_id, title, cover, minutes: [per month] }], leaders: [{ month, game_id, title, minutes }] }
 * or null before two games have play this year. Dated play only (play_days), estimates as the year's stats.
 */
export function yearRace(db, { estimates = 'include', limit = 6, now = Date.now() } = {}) {
  const today = dayKey(now);
  return keptUnmarkedMemo(db, `showcase-race:${today}:${estimates}:${limit}`, () => {
    const year = today.slice(0, 4);
    const range = { fromDay: `${year}-01-01`, toDay: today, estimates };
    const f = filter('p', range);
    const top = db.prepare(`SELECT p.game_id, SUM(p.minutes) m ${f.sql} AND p.game_id IN (SELECT id FROM games WHERE hidden = 0) GROUP BY p.game_id HAVING m > 0 ORDER BY m DESC, p.game_id LIMIT ?`).all(...f.args, limit);
    if (top.length < 2) return null;
    const months = monthKeys(`${year}-01`, today.slice(0, 7));
    const at = new Map(months.map((k, i) => [k, i]));
    const ids = top.map((t) => t.game_id);
    const rows = db.prepare(`SELECT p.game_id, substr(p.day, 1, 7) k, SUM(p.minutes) m ${f.sql} AND p.game_id IN (${ids.map(() => '?').join(',')}) GROUP BY p.game_id, k`).all(...f.args, ...ids);
    const games = new Map(db.prepare(`SELECT id, title, cover_url FROM games WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((g) => [g.id, g]));
    const per = new Map(ids.map((id) => [id, months.map(() => 0)]));
    for (const r of rows) if (at.has(r.k)) per.get(r.game_id)[at.get(r.k)] += r.m;
    // each month's own most played game, from every game (not only the year's top few): a month
    // led by a game outside the race still names the right game. Ties go to the lower id.
    const leaders = [];
    const lead = new Map();
    const hidden = hiddenGames(db);
    for (const r of playRange(db, 'p', range, (from) => `SELECT substr(p.day, 1, 7) k, p.game_id, SUM(p.minutes) m ${from} GROUP BY k, p.game_id HAVING m > 0 ORDER BY k, m DESC, p.game_id`)) if (!lead.has(r.k) && !hidden.has(r.game_id)) lead.set(r.k, r);
    for (const k of months) {
      const r = lead.get(k);
      if (!r) continue;
      const title = games.get(r.game_id)?.title ?? db.prepare('SELECT title FROM games WHERE id = ?').get(r.game_id)?.title ?? '';
      leaders.push({ month: k, game_id: r.game_id, title, minutes: round1(r.m) });
    }
    return {
      year: Number(year), months,
      games: ids.map((id) => ({ game_id: id, title: games.get(id)?.title || '', cover: bigCover(games.get(id)?.cover_url) || null, minutes: per.get(id).map(round1) })),
      leaders,
    };
  });
}

/**
 * Where you played, year by year: [{ year, platforms: [{ platform, minutes }] }] oldest first, dated
 * play only (play_days), estimates as the year's stats. Years with no play are left out; [] when fewer
 * than two years have play.
 */
export function platformYears(db, { estimates = 'include', now = Date.now() } = {}) {
  return keptUnmarkedMemo(db, `showcase-platform-years:${dayKey(now)}:${estimates}`, () => {
    const f = filter('p', { toDay: dayKey(now), estimates });
    const months = estimates === 'include' ? playMonthsTo(db, dayKey(now)) : null;
    const rows = months ? yearsOf(months) : db.prepare(`SELECT CAST(substr(p.day, 1, 4) AS INTEGER) y, COALESCE(p.platform, 'custom') pl, SUM(p.minutes) m ${f.sql} GROUP BY y, pl HAVING m > 0 ORDER BY y, m DESC`).all(...f.args);
    const years = new Map();
    for (const r of rows) {
      if (!years.has(r.y)) years.set(r.y, []);
      years.get(r.y).push({ platform: r.pl, minutes: round1(r.m) });
    }
    const out = [...years.entries()].map(([year, platforms]) => ({ year, platforms }));
    return out.length >= 2 ? out : [];
  });
}

/** Minutes per year and platform, from the months of play: [{ y, pl, m }] by year, most played first. */
function yearsOf(months) {
  const by = new Map();
  for (const r of months) {
    const y = Number(r.ym.slice(0, 4)); let p = by.get(y); if (!p) by.set(y, p = new Map());
    p.set(r.platform, (p.get(r.platform) || 0) + r.m);
  }
  return [...by].flatMap(([y, p]) => [...p].map(([pl, m]) => ({ y, pl, m }))).filter((r) => r.m > 0).sort((a, b) => a.y - b.y || b.m - a.m || (a.pl < b.pl ? -1 : 1));
}

/** Today's tracked play by hour of the day (24 numbers), for a line that grows while you play. */
export function todayHours(db, { now = Date.now() } = {}) {
  const today = dayKey(now);
  return unmarkedMemo(db, `showcase-today-hours:${today}`, () => {
    const f = filter('h', { fromDay: today, toDay: today, estimates: 'exclude' });
    const hours = Array.from({ length: 24 }, () => 0);
    for (const r of playRows(db, `SELECT h.hour, SUM(h.minutes) m ${f.sql} GROUP BY h.hour`, ...f.args)) if (r.hour >= 0 && r.hour < 24) hours[r.hour] = round1(r.m);
    return hours;
  });
}

/**
 * What a lifetime of play adds up to, for a scene that turns hours into something you can picture.
 * Fixed yardsticks, the largest few that fit at least once: [{ id, text, value }].
 */
export function comparisons(minutes) {
  if (!(minutes > 0)) return [];
  const h = minutes / 60;
  const yard = [
    { id: 'days', per: 24, text: (n) => `${n} full days, around the clock` },
    { id: 'work_years', per: 2000, text: (n) => `${n} working year${n === 1 ? '' : 's'} of 40-hour weeks` },
    { id: 'flights', per: 19, text: (n) => `${n} flights from New York to Singapore` },
    { id: 'marathons', per: 4.5, text: (n) => `${n} marathons, at a steady pace` },
    { id: 'movies', per: 2, text: (n) => `${n} feature films, back to back` },
    { id: 'moon', per: 76, text: (n) => `${n} trips to the Moon, at Apollo 11's pace` },
  ];
  return yard.map((y) => ({ id: y.id, value: Math.floor(h / y.per) })).filter((y) => y.value >= 1)
    .map((y) => ({ ...y, text: yard.find((x) => x.id === y.id).text(y.value.toLocaleString('en-US')) }));
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** Meteorological seasons (northern): a season's months, and the name. Winter starts in December. */
const SEASONS = [{ name: 'Winter', months: [12, 1, 2] }, { name: 'Spring', months: [3, 4, 5] }, { name: 'Summer', months: [6, 7, 8] }, { name: 'Autumn', months: [9, 10, 11] }];

/**
 * This month and this season in the years before: what you played then, for a TV scene that looks back.
 * { month: { name, years: [{ year, years_ago, minutes, games, top: [{ game_id, title, minutes, cover }] }] },
 *   season: { name, years: [{ year (the year it started), label, years_ago, minutes, games, top }] } }
 * Newest first; only years with play in them; at most 6 of each.
 */
/**
 * The days of this week with play, for the TV's lava lamp (a drop per day): { day, minutes,
 * platform (the one played most that day) } for each day of `series` (the week's days, as
 * /stats?range=week&group=day) with tracked play, in order.
 */
export function weekDays(db, series = []) {
  const days = series.filter((x) => x.minutes > 0).map((x) => x.key);
  if (!days.length) return [];
  return unmarkedMemo(db, `week-days:${days.join(',')}`, () => {
    const tracked = filter('p', { estimates: 'exclude', fromDay: days[0], toDay: days[days.length - 1] });
    const top = new Map();
    for (const x of db.prepare(`SELECT p.day, p.platform, SUM(p.minutes) m ${tracked.sql} GROUP BY p.day, p.platform`).all(...tracked.args)) {
      const t = top.get(x.day);
      if (!t || x.m > t.m || (x.m === t.m && x.platform < t.platform)) top.set(x.day, x);
    }
    const minutes = new Map(series.map((x) => [x.key, x.minutes]));
    return days.filter((d) => top.has(d)).map((d) => ({ day: d, minutes: Math.round(minutes.get(d)), platform: top.get(d).platform }));
  });
}

// Follow the Librarian's copy evidence. A year is not a day, and an
// early-access session is not evidence of the game's launch date.
function machineRelease(row) {
  const entry = { ...row, title: row.copy_title };
  let day;
  try {
    day = knownLaunch(entry);
    if (!day) {
      const ms = copyRelease(entry, row);
      if (!(Number.isFinite(ms) && ms > 0 && ms < Date.UTC(2201, 0, 1))) return null;
      day = calendarDay(ms);
    }
  } catch { return null; } // unusable imported copy metadata
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      day < '1970-01-01' || day > row.first_day) return null;
  const stamp = Date.parse(day);
  return Number.isFinite(stamp) && calendarDay(stamp) === day ? day : null;
}

/**
 * The TV's Time machine frame: every game with real play and a known release date, with the day it
 * was first played. The frame winds them onto a spiral of years and draws a thread from each game
 * that waited back to the year it came out. { games: [{ game_id, title, released, first_day,
 * minutes, platform }] (most played first, 600 at most), late (games first played two or more
 * years after release) }, or null with under 12 such games.
 */
export function timeMachine(db, { minMinutes = 120, limit = 600, now = Date.now() } = {}) {
  const today = dayKey(now);
  // Apply the same calendar rule before ranking games and choosing a platform.
  // The date modifier normalizes impossible dates such as 2025-02-29.
  return keptUnmarkedMemo(db, `showcase-time-machine:${today}:${minMinutes}:${limit}`, () => {
    // (asked once a day on record, not once a row of play: almost always no day is impossible)
    const bad = playMemo(db, 'impossible-days', () => playParts(db, 'impossible-days', (where) => db.prepare(`SELECT 1 FROM (SELECT DISTINCT day FROM play_days WHERE excluded = 0 AND estimated IN (0, 1) AND ${where('play_days')})
      WHERE date(day, '+0 days') IS NOT day LIMIT 1`).all()).flat().length > 0);
    // Each game's play on each platform. (a game with play on both sides of the last few months has two rows of a platform)
    const totals = new Map();
    for (const r of playRange(db, 'p', { fromDay: '1970-01-01', toDay: today }, (from) => `SELECT p.game_id, p.platform, MIN(p.day) first, SUM(p.minutes) m ${from} AND p.minutes > 0${bad ? " AND date(p.day, '+0 days') = p.day" : ''} GROUP BY p.game_id, p.platform`)) {
      const t = totals.get(r.game_id);
      if (!t) { totals.set(r.game_id, { first: r.first, minutes: r.m, on: new Map([[r.platform, r.m]]) }); continue; }
      if (r.first < t.first) t.first = r.first;
      t.minutes += r.m; t.on.set(r.platform, (t.on.get(r.platform) || 0) + r.m);
    }
    // (parts of a sitting are fractions: what they add up to is a whole again, or two equal games change places)
    const long = [...totals].map(([id, t]) => [id, t.first, Math.round(t.minutes * 1e6) / 1e6]).filter(([, , m]) => m >= minMinutes);
    // Choose the release of the copy played first, not the one with the
    // most hours today. A tie on the first day must agree on the release.
    const candidates = scanRows(db, `WITH totals AS (
      SELECT value ->> 0 game_id, value ->> 1 first_day, value ->> 2 minutes FROM json_each(?)
    )
    SELECT t.*, g.title, m.name igdb_name, m.release_date,
      e.title copy_title, e.account_id, e.platform, e.meta, e.hist, e.first_played_at
    FROM totals t JOIN games g ON g.id = t.game_id
      JOIN play_days p ON p.game_id = t.game_id AND p.estimated IN (0, 1) AND p.day = t.first_day AND p.excluded = 0 AND p.minutes > 0
      JOIN entries e ON e.id = p.entry_id AND e.game_id = t.game_id AND e.excluded = 0
      LEFT JOIN game_meta m ON m.game_id = t.game_id
    WHERE g.hidden = 0 AND g.id > 0 AND trim(g.title) <> ''
    GROUP BY t.game_id, e.id ORDER BY t.minutes DESC, t.game_id, e.id`, JSON.stringify(long));
    const rows = [];
    let current;
    for (const r of candidates) {
      if (current?.game_id !== r.game_id) {
        if (current?.released) rows.push(current);
        if (rows.length >= limit) break;
        current = { game_id: r.game_id, title: r.title, minutes: r.minutes, first_day: r.first_day, released: machineRelease(r) };
      } else if (current.released !== machineRelease(r)) current.released = null;
    }
    if (current?.released && rows.length < limit) rows.push(current);
    if (rows.length < 12) return null;
    const mostOn = (id) => [...totals.get(id).on].reduce((a, b) => (b[1] > a[1] || (b[1] === a[1] && b[0] < a[0]) ? b : a))[0];
    let late = 0;
    const games = rows.map((r) => {
      if ((Date.parse(r.first_day) - Date.parse(r.released)) / 864e5 >= 730) late += 1;
      return { ...r, minutes: Math.round(r.minutes), platform: mostOn(r.game_id) };
    });
    return { games, late };
  });
}

/** The rows of a season's months before `before`, by month then game. */
function seasonRows(rows, months, before) {
  const out = [];
  for (const r of rows) if (r.k < before && months.includes(Number(r.k.slice(5, 7)))) out.push(r);
  return out.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.game_id - b.game_id));
}

export function lookback(db, { now = Date.now() } = {}) {
  const today = dayKey(now);
  return keptUnmarkedMemo(db, `showcase-lookback:${today}`, () => {
    const y0 = Number(today.slice(0, 4));
    const m0 = Number(today.slice(5, 7));
    const season = SEASONS.find((s) => s.months.includes(m0));
    // a season's year is the year it started: December 2025 starts the winter of 2025-26
    const seasonYear = (y, m) => (season.name === 'Winter' && m <= 2 ? y - 1 : y);
    const thisSeason = seasonYear(y0, m0);
    const thisMonth = `${y0}-${String(m0).padStart(2, '0')}`;
    const kept = gameMonthsTo(db, today);
    const rows = kept ? seasonRows(kept, season.months, thisMonth) : db.prepare(`SELECT substr(day, 1, 7) k, game_id, SUM(minutes) m FROM play_days WHERE excluded = 0 AND day < ? GROUP BY k, game_id`).all(`${thisMonth}-01`);
    const month = new Map();
    const seas = new Map();
    const add = (map, key, id, m) => { if (!map.has(key)) map.set(key, new Map()); const g = map.get(key); g.set(id, (g.get(id) || 0) + m); };
    for (const r of rows) {
      const y = Number(r.k.slice(0, 4)); const m = Number(r.k.slice(5, 7));
      if (m === m0 && y < y0) add(month, y, r.game_id, r.m);
      if (season.months.includes(m)) { const sy = seasonYear(y, m); if (sy < thisSeason) add(seas, sy, r.game_id, r.m); }
    }
    const hidden = hiddenGames(db);
    const game = db.prepare('SELECT g.id, g.title, g.cover_url, m.cover_image FROM games g LEFT JOIN game_meta m ON m.game_id = g.id WHERE g.id = ?');
    const shape = (map, extra) => [...map].sort((a, b) => b[0] - a[0]).map(([y, g]) => {
      const ranked = [...g].filter(([, m]) => m >= 1).sort((a, b) => b[1] - a[1]);
      const minutes = Math.round(ranked.reduce((a, [, m]) => a + m, 0));
      const top = ranked.filter(([id]) => !hidden.has(id)).slice(0, 3).map(([id, m]) => { const x = game.get(id); return x ? { game_id: id, title: x.title, minutes: Math.round(m), cover: bigCover(x.cover_url) || (x.cover_image ? IGDB('t_1080p', x.cover_image) : null) } : null; }).filter(Boolean);
      return { year: y, ...extra(y), minutes, games: ranked.length, top };
    }).filter((x) => x.minutes >= 10 && x.top.length).slice(0, 6);
    return {
      month: { name: MONTHS[m0 - 1], years: shape(month, (y) => ({ years_ago: y0 - y })) },
      season: { name: season.name, years: shape(seas, (y) => ({ years_ago: thisSeason - y, label: season.name === 'Winter' ? `Winter ${y}–${String((y + 1) % 100).padStart(2, '0')}` : `${season.name} ${y}` })) },
    };
  });
}

/**
 * Your eras and legends, for the TV: the eras you named (or, when you named none, the ones found in your play),
 * then a few legends - the console generations you lived through and what you kept coming back to.
 * { eras: [{ id, name, from_day, to_day, minutes, games, top, covers, why?, suggested }],
 *   legends: [{ kind, id, name, tagline, minutes, games, from, to, top, covers, share }],
 *   chapters: [{ kind: game | variety | break, game_id, title, name ("The Witcher 3 months"; null unless game), cover, from, to (YYYY-MM), months, minutes, total_minutes, share, ordinal, games }] (the career's timeline eras, the last 12) }
 */
export function legendsShowcase(db, settings, { now = Date.now() } = {}) {
  const L = legends(db, settings, { now, named: true });
  const total = L.career?.minutes || 0;
  const covers = (c) => (c || []).map(bigCover).filter(Boolean).slice(0, 3);
  const named = L.eras.filter((e) => e.minutes > 0).map((e) => ({ id: e.id, name: e.name, from_day: e.from_day, to_day: e.to_day || null, minutes: e.minutes, games: e.played, top: e.top, covers: covers(e.covers), suggested: false }));
  const found = L.suggested.map((s) => ({ id: s.key, name: s.name, from_day: s.from, to_day: s.to, minutes: s.minutes, games: null, top: s.game?.title || null, covers: covers(s.game ? [s.game.cover_url] : []), why: s.why, suggested: true }));
  const eras = (named.length ? named : found).sort((a, b) => (a.from_day || '').localeCompare(b.from_day || '')).slice(0, 6);
  const pick = (cards, n) => (cards || []).filter((c) => c.minutes > 0).slice(0, n);
  const gens = pick([...(L.generations || [])].sort((a, b) => b.minutes - a.minutes), 2);
  const out = [...gens, ...pick(L.trends, 1), ...pick(L.genres, 2), ...pick(L.makers, 1)]
    .map((c) => ({ kind: c.kind, id: c.id, name: c.name, tagline: c.tagline || null, minutes: c.minutes, games: c.played, from: c.from, to: c.to, top: c.top, covers: covers(c.covers), share: total ? Math.round((c.minutes / total) * 1000) / 10 : null }));
  // the career in chapters: the run of months a game led (or a varied stretch, or a break), oldest first
  // (a chapter a hidden game led is one of varied play: its hours stay, its name does not)
  const hidden = hiddenGames(db);
  const t = timeline(db, { range: 'all', group: 'month', limit: 1, now });
  const chapters = (t.eras || []).map(quietEra(hidden)).filter((e) => e.kind !== 'break' || e.months >= 3).slice(-12).map((e) => ({
    kind: e.kind, game_id: e.game_id, title: e.title, name: e.kind === 'game' ? eraName(e.title, e.months) : null, cover: bigCover(e.cover_url), from: e.from, to: e.to, months: e.months,
    minutes: e.minutes, total_minutes: e.total_minutes, share: e.share, ordinal: e.ordinal,
    games: (e.kind === 'game' ? e.alongside : e.games).map((g) => ({ game_id: g.game_id, title: g.title, minutes: g.minutes, cover: bigCover(g.cover_url) })),
  }));
  return { eras, legends: out, chapters };
}
