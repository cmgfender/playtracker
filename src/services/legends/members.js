// Who belongs to which legend: every game of the library with its series, makers, generation, trends
// and platforms, and how much of it was played in which year. Worked out once until the next write.

import { libraryMemo, unmarkedMemo, playParts, SMALL, dayKey } from '../stats.js';
import { playMonths, gameYears, gameDays } from '../play-months.js';
import { achievementTotals } from '../ach-totals.js';
import { franchiseIndex } from '../franchises.js';
import { libraryGames } from '../franchises/library.js';
import { slug } from '../franchises/catalog.js';
import { GENS } from './catalog.js';
import { copyConsoles, gameConsoles, playConsole, pickByDay, keyGeneration, consoleLaunch, consoleSuccessorDay, consoleLine, CONSOLE_KEYS } from './consoles.js';
import { makersOf, trendsOf, genresOf, makersNamed } from './catalog.js';

// Houses that sell other makers' games under their own name in one region: in Japan (not Sega or Bandai
// Namco: Atlus's and FromSoftware's publishers abroad are part of those games' story), and Deep Silver
// and 505 Games in Europe and on disc (Persona 5, Control)
const JAPAN_PUBLISHERS = ['square-enix', 'capcom', 'konami', 'koei-tecmo', 'spike-chunsoft', 'deep-silver', '505-games'];
// (makers.js: studio) counted by what they developed only

/** A studio IGDB names as developer gets a legend of its own from this many games of yours. */
const STUDIO_MIN_GAMES = 3;

/**
 * { games: Map id -> game, sets: { series, maker, generation, trend, genre, platform }: Map legend id -> [game ids],
 *   studios: Map id -> name (makers found in IGDB's developers, not curated), seriesNames: Map id -> name }
 * A game: the library's (id, title, cover_url, minutes, state, platforms, first_day, last_day, release_at,
 * release_year) plus series (id | null), years: [{ year, minutes, estimated, first, last, days }]
 * (dated play), dated (minutes with a date), plat (Map platform -> lifetime minutes), unlocked (achievements).
 * units: Map uid -> a game's part, for a game holding two releases of a series entry (an original and
 * its remake, see franchises/parts.js): the same shape, with only its entries' play and its own release.
 * genUnits: Map uid -> a game's play on one console generation (unitGame gives it the same shape, only that play): a
 * generation holds what was played on its consoles (legends/consoles.js) in its own years, until your
 * play moved on to the next consoles (generationEnds): Banjo-Kazooie on an N64 in 1998 is the N64's and
 * its Xbox 360 port in 2010 the 360's; the N64 again in 2005, or a PC game, is no generation's.
 * genEnds: Map generation id -> the day it ended for you (null: still going).
 */
export function membership(db, { now = Date.now() } = {}) {
  return libraryMemo(db, `legends:members:${dayKey(now)}`, () => {
    const { games, units, seriesNames, seriesSets } = careerGames(db, { now });
    const tags = new Map(); // game id -> { developer: [], publisher: [], platform: [], genre: [], theme: [] }
    for (const t of db.prepare("SELECT game_id, kind, name FROM game_tags WHERE kind IN ('developer', 'publisher', 'platform', 'genre', 'theme')").all()) {
      if (!tags.has(t.game_id)) tags.set(t.game_id, { developer: [], publisher: [], platform: [], genre: [], theme: [] });
      tags.get(t.game_id)[t.kind].push(t.name);
    }
    const sets = { series: seriesSets, maker: new Map(), generation: new Map(), trend: new Map(), genre: new Map(), platform: new Map() };
    const put = (kind, id, gameId) => { const m = sets[kind]; if (!m.has(id)) m.set(id, []); m.get(id).push(gameId); };
    const studioGames = new Map(); // IGDB developer -> [game ids] of developers no curated maker claims
    for (const g of games.values()) {
      const t = tags.get(g.id) || { developer: [], publisher: [], platform: [], genre: [], theme: [] };
      // (IGDB's companies of what it matched a series' app to are not the app's: the series decides)
      // a game its own maker publishes, with a Japanese house among IGDB's publishers: that one sold it
      // in Japan (Square Enix for Overwatch and Call of Duty) and made no part of it
      const own = new Set(t.developer.flatMap(makersNamed)); const by = new Set(t.publisher.flatMap(makersNamed));
      for (const x of own) if (!by.has(x)) own.delete(x);
      const publishers = t.publisher.filter((c) => !makersNamed(c).some((x) => x.studio || (own.size && !own.has(x) && JAPAN_PUBLISHERS.includes(x.id))));
      const makers = makersOf(g.series, g.hubYear ? [] : [...t.developer, ...publishers], g.hubYear ?? g.entry?.year ?? g.release_year);
      for (const m of makers) put('maker', m.id, g.id);
      for (const d of t.developer) {
        if (makersNamed(d).length) continue;
        if (!studioGames.has(d)) studioGames.set(d, []);
        studioGames.get(d).push(g.id);
      }
      for (const tr of trendsOf(g.title, g.series, g.entry?.title)) put('trend', tr.id, g.id);
      // (what IGDB matched a series' app to says nothing of the games it holds)
      if (!g.hubYear) for (const ge of genresOf(t.genre, t.theme)) put('genre', ge.id, g.id);
      for (const p of g.platforms) put('platform', p, g.id);
    }
    const { genUnits, places, genEnds, consoleEnds: cEnds, placeUnits, placeSets } = placeGenerations(db, games, tags, sets);
    sets.place = placeSets;
    const studios = new Map();
    for (const [name, ids] of studioGames) {
      if (ids.length < STUDIO_MIN_GAMES) continue;
      const id = `studio-${slug(name)}`;
      studios.set(id, name);
      sets.maker.set(id, ids);
    }
    return { games, units, genUnits, placeUnits, places, genEnds, consoleEnds: cEnds, sets, studios, seriesNames };
  });
}

/**
 * The part of membership() a game page and Insights need, worked out without the rest (makers, trends,
 * genres, consoles and generations): { games, units, seriesNames, seriesSets: Map series id -> [game ids] }.
 * Its games are the same objects membership() hands out (it builds on this), so the two always agree.
 */
export function careerGames(db, { now = Date.now() } = {}) {
  return libraryMemo(db, `legends:core:${dayKey(now)}`, () => {
    // These rows also give libraryGames the first and last days of each game.
    const years = gameYears(db);
    // (a game only on your wish list is no part of your career: it is left out)
    const games = new Map(libraryGames(db, now).filter((g) => g.state !== 'wanted').map((g) => [g.id, { ...g, series: null, entry: null, years: [], dated: 0 }]));
    // dated play, by game and year
    for (const part of years) for (const r of part) {
      const g = games.get(r.game_id);
      if (!g) continue;
      const year = Number(r.y); const y = g.years.at(-1);
      // (a year with days in both parts)
      if (y?.year === year) { y.minutes += r.m; y.estimated += r.e; y.last = r.l; y.days += r.d; } else g.years.push({ year, minutes: r.m, estimated: r.e, first: r.f, last: r.l, days: r.d });
      g.dated += r.m;
    }
    // lifetime minutes by platform, and achievements unlocked
    for (const g of games.values()) { g.plat = new Map(); g.unlocked = 0; }
    for (const r of db.prepare('SELECT game_id, platform, SUM(playtime_min) m FROM entries WHERE excluded = 0 GROUP BY game_id, platform').all()) games.get(r.game_id)?.plat.set(r.platform, r.m);
    for (const r of achievementTotals(db)) { const g = r.excluded ? null : games.get(r.game_id); if (g) g.unlocked += r.unlocked || 0; }
    const seriesSets = new Map();
    const put = (_kind, id, gameId) => { if (!seriesSets.has(id)) seriesSets.set(id, []); seriesSets.get(id).push(gameId); };
    const sets = { series: seriesSets };
    // series: the franchise pages' own placing (entries, versions, betas, launchers, the rest of the series)
    const seriesNames = new Map();
    const partsOf = new Map(); // game id -> [{ uid, entries, year, title, main }]
    for (const r of franchiseIndex(db, { now }).values()) {
      seriesNames.set(r.id, r.name);
      for (const it of r.items) {
        if (it.game?.part) {
          if (!partsOf.has(it.game.id)) partsOf.set(it.game.id, []);
          partsOf.get(it.game.id).push({ uid: it.game.uid, entries: it.game.part.entries, year: it.year, title: it.title, main: it.game.part.main });
        }
        for (const id of [it.game?.id, ...(it.others || []).map((o) => o.id), ...(it.addons || []).map((a) => a.id)].filter(Boolean)) {
          const g = games.get(id);
          if (!g) continue;
          // a game in two series (Marvel's Avengers: Marvel and The Avengers) is told in both; it names the first as its own
          if (!sets.series.get(r.id)?.includes(id)) put('series', r.id, id);
          if (g.series) continue;
          g.series = r.id;
          g.entry = it.curated ? { title: it.title, year: it.year } : null;
          // a series' app (the Battlefield app, Call of Duty HQ): its time is the series' games of its years -
          // not the year of whatever IGDB matched its bare name to (a 1997 "Battlefield")
          if (it.kind === 'hub' && it.year != null && id === it.game?.id) g.hubYear = it.year;
        }
      }
    }
    // a game's parts: each with only its entries' play, dated and by platform, and its achievements
    const units = new Map();
    const unitEntries = [...partsOf.values()].flat().flatMap((p) => p.entries);
    if (unitEntries.length) {
      const list = JSON.stringify(unitEntries);
      const byEntry = (sql) => { const m = new Map(); for (const r of db.prepare(sql).all(list)) { if (!m.has(r.entry_id)) m.set(r.entry_id, []); m.get(r.entry_id).push(r); } return m; };
      // (the play of before the last few months is not added up again for a day of play; the year both have days of is in both)
      const days = new Map();
      for (const part of playParts(db, `unit-years:${list}`, (where) => db.prepare(`SELECT entry_id, substr(day, 1, 4) y, SUM(minutes) m, SUM(minutes * estimated) e, MIN(day) f, MAX(day) l, COUNT(DISTINCT day) d
        FROM play_days INDEXED BY play_days_entry WHERE excluded = 0 AND ${where('play_days')} AND entry_id IN (SELECT value FROM json_each(?)) GROUP BY entry_id, y ORDER BY y`).all(list), 'pastcounted')) {
        for (const r of part) { if (!days.has(r.entry_id)) days.set(r.entry_id, []); days.get(r.entry_id).push(r); }
      }
      const ents = byEntry('SELECT id entry_id, platform, playtime_min m FROM entries WHERE excluded = 0 AND id IN (SELECT value FROM json_each(?))');
      const unl = byEntry('SELECT entry_id, SUM(unlocked) u FROM achievements WHERE entry_id IN (SELECT value FROM json_each(?)) GROUP BY entry_id');
      for (const [gid, ps] of partsOf) {
        const g = games.get(gid);
        if (!g || ps.length < 2) continue;
        for (const p of ps) {
          const years = new Map(); const plat = new Map(); let minutes = 0; let unlocked = 0;
          for (const id of p.entries) {
            for (const r of days.get(id) || []) {
              const y = years.get(r.y) || { year: Number(r.y), minutes: 0, estimated: 0, first: r.f, last: r.l, days: 0 };
              y.minutes += r.m; y.estimated += r.e; y.days += r.d; if (r.f < y.first) y.first = r.f; if (r.l > y.last) y.last = r.l;
              years.set(r.y, y);
            }
            for (const r of ents.get(id) || []) { minutes += r.m; plat.set(r.platform, (plat.get(r.platform) || 0) + r.m); }
            for (const r of unl.get(id) || []) unlocked += r.u || 0;
          }
          const ys = [...years.values()].sort((a, b) => a.year - b.year);
          units.set(p.uid, { ...g, uid: p.uid, minutes, years: ys, dated: ys.reduce((a, y) => a + y.minutes, 0), plat, unlocked, platforms: [...plat.keys()],
            release_at: null, release_year: p.year, entry: { title: p.title, year: p.year }, part: { entries: p.entries, main: p.main } });
        }
      }
    }
    return { games, units, seriesNames, seriesSets };
  });
}

/** After its successor came out, how long play on a console still counts as its era when yours never moved on. */
const STAYED_YEARS = 2;
/** Months in a row your newer consoles must lead before an older one's era is over (a weekend with a new console is not a move). */
const MOVED_MONTHS = 3;
const addYears = (day, n) => `${Number(day.slice(0, 4)) + n}${day.slice(4)}`;

/**
 * When each console's era ended for you (key -> YYYY-MM-DD; null while it is still going, or for one
 * still current): not the day its successor came out, but the first of MOVED_MONTHS months in a row
 * (months you played at all; or every month since, when fewer are left) in which more of your play was on
 * the consoles after it in its own line than on it - you kept your PS4 for a year after the PS5 came
 * out, and that year is still its era. Never before the successor came out, and never more than
 * STAYED_YEARS after it (an N64 dusted off in 2005 is a look back, not its era). A console you never
 * played ends with its time.
 * `monthly`: Map 'YYYY-MM' -> Map console key -> minutes.
 */
export function consoleEnds(monthly) {
  const ms = [...monthly.keys()].sort();
  const out = new Map();
  for (const k of CONSOLE_KEYS) {
    const next = consoleSuccessorDay(k);
    if (!next) { out.set(k, null); continue; }
    const cap = addYears(next, STAYED_YEARS);
    const later = consoleLine(k);
    let run = null; let n = 0; let end = cap;
    for (const ym of ms) {
      if (`${ym}-31` < next) continue;
      if (`${ym}-01` >= cap) break;
      let own = 0; let newer = 0;
      for (const [key, m] of monthly.get(ym)) { if (key === k) own += m; else if (later.includes(key)) newer += m; }
      if (!own && !newer) continue;
      if (newer > own) { run ??= ym; n++; if (n >= MOVED_MONTHS) break; } else { run = null; n = 0; }
    }
    if (run) end = `${run}-01` > next ? `${run}-01` : next;
    out.set(k, end > cap ? cap : end);
  }
  return out;
}

/**
 * When each generation ended for you (index -> YYYY-MM-DD, null for one still going): the last of its
 * consoles' eras you played, else its own time (consoleEnds). `played`: the console keys with play.
 */
export function generationEnds(ends, played) {
  return GENS.map((g) => {
    const mine = (g.keys || []).filter((k) => played.has(k));
    if (!mine.length) return g.toDay;
    let last = '';
    for (const k of mine) { const e = ends.get(k); if (e == null) return null; if (e > last) last = e; }
    return last;
  });
}

/** A console's play counts from the year it came out (play typed as "1996" on an N64 that came out that June) until its era ended for you. */
export const inConsoleDay = (ends, key, day) => !day || ((day >= `${consoleLaunch(key).slice(0, 4)}-01-01`) && (ends.get(key) == null || day < ends.get(key)));

const dayOf = (ms) => { if (ms == null) return null; const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/**
 * Every copy's play, each month of it on the console it was played on (a PS4 game on the PS5 you had by then
 * is the PS5's) and so its generation, in that console's own years; puts each game's
 * share of a generation in sets.generation (by uid). Returns { genUnits: Map uid -> unit, places:
 * Map 'YYYY-MM' -> Map place -> minutes, genEnds, consoleEnds: Map key -> YYYY-MM-DD | null } (a place: the console, else where it was played: steam, pc;
 * play that names neither is left out).
 */
function placeGenerations(db, games, tags, sets) {
  // (where each copy was played is nothing a mark of yours changes: marking a game leaves it. Not held beside
  // the games it is told of where there is little room)
  // (a game on your wish list has no play; one that has all the same is left out, as everywhere here)
  const wished = [...gameDays(db).keys()].filter((id) => !games.has(id));
  const { gens, at, unplayed, places, genEnds, consoleEnds: cEnds } = SMALL ? placePlay(db, tags, wished) : unmarkedMemo(db, `legends:placed:${wished}`, () => placePlay(db, tags, wished));
  const genUnits = new Map();
  for (const { id, gid, u } of gens) {
    const g = games.get(gid);
    if (!g) continue;
    const uid = `gen:${id}:${gid}`;
    if (SMALL) u.years = ownYears(u.years, g);
    genUnits.set(uid, { g, u, uid, gen: id });
    if (!sets.generation.has(id)) sets.generation.set(id, []);
    sets.generation.get(id).push(uid);
  }
  return { genUnits, places, genEnds, consoleEnds: cEnds, ...placeLegends(games, at, unplayed) };
}

/**
 * A unit of genUnits or placeUnits in the shape of a game: the game, with only its play there. Made when asked
 * for: a big library has thousands, and a full copy of the game for each was the most of what was held.
 */
export const unitGame = ({ g, u, ...where }) => ({ ...g, ...u, platforms: [...u.plat.keys()], ...where });

/** A game's years of play at one place: the game's own list when it was played nowhere else, as most were, so the same years are not held twice. */
function ownYears(ys, { years: own }) {
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  return own?.length === ys.length && ys.every((y, i) => { const o = own[i]; return y.year === o.year && y.days === o.days && y.first === o.first && y.last === o.last && near(y.minutes, o.minutes) && near(y.estimated, o.estimated); }) ? own : ys;
}

/** What placeGenerations tells of the games, whatever the games are: { gens: [{ id (generation), gid (game), u (its play there) }], places, genEnds, consoleEnds, at, unplayed (see placedCopies) }. */
function placePlay(db, tags, without) {
  // A copy's months are next to each other in the shared list: only where they are is kept here, and the
  // console each month is placed on (`keys`), not another list of every month.
  const months = playMonths(db);
  const [entryAt, ymAt, minutesAt, estimatedAt, firstAt, lastAt, daysAt] = ['entry_id', 'ym', 'm', 'e', 'f', 'l', 'd'].map((k) => months.field(k));
  const keys = new Array(months.length).fill(null);
  const spans = new Map(); // entry id -> [its first month's place, the place after its last]
  for (let n = 0; n < months.length; n++) {
    const id = entryAt(n); const s = spans.get(id);
    if (s) s[1] = n + 1; else spans.set(id, [n, n + 1]);
  }
  const unlocks = new Map(achievementTotals(db).map((r) => [r.entry_id, r.unlocked || 0]));
  const byGame = new Map(); // game id -> its copies: { platform, minutes, lastPlayed, from, to, last, consoles, unlocked, rest }
  for (const e of db.prepare('SELECT id, game_id, platform, meta, playtime_min, last_played_at FROM entries WHERE excluded = 0').all()) {
    if (without.includes(e.game_id)) continue;
    const [from, to] = spans.get(e.id) || [0, 0];
    const last = (to > from && lastAt(to - 1)) || dayOf(e.last_played_at);
    const c = { platform: e.platform, minutes: e.playtime_min, lastPlayed: e.last_played_at, from, to, last, consoles: copyConsoles(e.platform, e.meta), unlocked: unlocks.get(e.id) || 0, rest: null };
    if (!byGame.has(e.game_id)) byGame.set(e.game_id, []);
    byGame.get(e.game_id).push(c);
  }
  const places = new Map();
  const placed = (ym, place, m) => { if (!place) return; if (!places.has(ym)) places.set(ym, new Map()); const x = places.get(ym); x.set(place, (x.get(place) || 0) + m); };
  // first, the console each month of each copy names (a PS4 game is a PS4's); the month you first
  // played each console on record
  const owned = new Map(); // console key -> first YYYY-MM played
  const own = (key, ym) => { if (key && ym && (!owned.has(key) || ym < owned.get(key))) owned.set(key, ym); };
  for (const [gid, cs] of byGame) {
    // the consoles its own copies stand for, each by when it was last played
    const game = gameConsoles(tags.get(gid)?.platform, cs.map((c) => pickByDay(c.consoles.keys, c.last)));
    for (const c of cs) {
      let dated = 0;
      for (let n = c.from; n < c.to; n++) {
        dated += minutesAt(n);
        keys[n] = playConsole(c.consoles, game, firstAt(n));
        own(keys[n], ymAt(n));
      }
      // what has no date (a lifetime total from before tracking, a console that reports none) and the
      // achievements: where the copy was last played
      const rest = Math.max(0, (c.minutes || 0) - dated);
      if (!(rest > 0) && !c.unlocked && !(c.lastPlayed && c.to === c.from)) continue;
      const key = playConsole(c.consoles, game, c.last);
      own(key, c.last?.slice(0, 7));
      c.rest = { c, day: c.last, minutes: rest, unlocked: c.unlocked, seen: true, key };
    }
  }
  // then what an account names by the game and not the console: a PS4 game (PlayStation lists the
  // format) or an Xbox 360 game played once you had a PS5 or a newer Xbox was played on that one
  const newest = (key, ym) => { let k = key; for (const x of consoleLine(key)) if (owned.has(x) && ym && owned.get(x) <= ym) k = x; return k; };
  const monthly = new Map(); // ym -> Map console key -> minutes, for when each console's era ended for you
  for (const cs of byGame.values()) for (const c of cs) {
    const p = c.platform;
    const settle = (key, ym) => (key && ((p === 'psn' && key === 'ps4') || (p === 'xbox' && ['xbox_og', 'x360', 'xone'].includes(key))) ? newest(key, ym) : key);
    for (let n = c.from; n < c.to; n++) {
      const ym = ymAt(n); const m = minutesAt(n);
      const key = keys[n] = settle(keys[n], ym);
      placed(ym, key ?? c.consoles.place, m);
      if (keyGeneration(key) == null) continue;
      if (!monthly.has(ym)) monthly.set(ym, new Map());
      monthly.get(ym).set(key, (monthly.get(ym).get(key) || 0) + m);
    }
    if (c.rest) c.rest.key = settle(c.rest.key, c.last?.slice(0, 7) || null);
  }
  /** A game's play, piece by piece: each month of each copy, then what of the copy has no date. { c, key, day, minutes, r?: the month's row, unlocked, seen } */
  function* pieces(cs) {
    for (const c of cs) {
      for (let n = c.from; n < c.to; n++) {
        const r = { ym: ymAt(n), m: minutesAt(n), e: estimatedAt(n), f: firstAt(n), l: lastAt(n), d: daysAt(n) };
        yield { c, key: keys[n], day: r.f, minutes: r.m, r };
      }
      if (c.rest) yield c.rest;
    }
  }
  // a console's play counts in its own years, as you lived them (play with no date stays with its console)
  const cEnds = consoleEnds(monthly);
  const ends = generationEnds(cEnds, new Set([...monthly.values()].flatMap((m) => [...m.keys()])));
  const inItsDay = (x) => inConsoleDay(cEnds, x.key, x.day);
  const gens = [];
  for (const [gid, cs] of byGame) {
    const per = new Map(); // gen index -> { minutes, years: Map, plat: Map, consoles: Map, unlocked, seen }
    for (const x of pieces(cs)) {
      const i = keyGeneration(x.key);
      if (i == null || !inItsDay(x)) continue;
      if (!per.has(i)) per.set(i, { minutes: 0, years: new Map(), plat: new Map(), consoles: new Map(), unlocked: 0, seen: false });
      const u = per.get(i);
      u.seen ||= !!x.seen;
      u.consoles.set(x.key, (u.consoles.get(x.key) || 0) + x.minutes);
      addPiece(u, x);
    }
    for (const [i, u] of per) {
      if (!(u.minutes > 0) && !u.seen) continue;
      const { seen, ...told } = inYears(u);
      gens.push({ id: GENS[i].id, gid, u: { ...told, consoles: u.consoles } });
    }
  }
  const genEnds = new Map(GENS.map((x, i) => [x.id, ends[i]]));
  return { gens, places, genEnds, consoleEnds: cEnds, ...placedCopies(byGame, pieces) };
}

/** Add a piece of a game's play (see pieces) to `u`, what is counted of it so far. */
function addPiece(u, { c, minutes, unlocked, r }) {
  u.minutes += minutes; u.unlocked += unlocked || 0;
  u.plat.set(c.platform, (u.plat.get(c.platform) || 0) + minutes);
  if (!r) return;
  const y = Number(r.ym.slice(0, 4));
  let yr = u.years.get(y);
  if (!yr) u.years.set(y, yr = { year: y, minutes: 0, estimated: 0, first: r.f, last: r.l, days: 0 });
  yr.minutes += r.m; yr.estimated += r.e; yr.days += r.d;
  if (r.f < yr.first) yr.first = r.f;
  if (r.l > yr.last) yr.last = r.l;
}
/** What was counted, as it is told: its years in order, and the minutes that have a date. */
const inYears = ({ minutes, years, plat, unlocked, seen }) => {
  const ys = [...years.values()].sort((a, b) => a.year - b.year);
  return { minutes, years: ys, dated: ys.reduce((a, y) => a + y.minutes, 0), plat, unlocked, seen };
};

/**
 * The platform legends: every copy's play by where it was played - the console (a PS4 game played on
 * the PS5 you had by then is the PS5's, as for generations), else the copy's own place (Steam, a PC);
 * all of it, in any year (an N64 dusted off in 2005 is still the N64's). A copy never played counts as
 * owned on the console of its release, else the newest it can stand for. Play that names neither (logged by hand for a game
 * with no console) is no platform's. Returns { placeUnits: Map uid -> a game's play there (unitGame
 * gives it the shape of a game), placeSets: Map place -> [uids] }.
 */
function placeLegends(games, at, unplayed) {
  // copies owned and never played: on the console of their release (else the newest they can stand for), else their own place
  const owned = new Map(); // place -> Map game id -> [platforms]
  for (const { gid, platform, consoles } of unplayed) {
    const g = games.get(gid);
    if (!g) continue;
    // (the console of its release when that is known: a 2012 Xbox game unplayed is a 360 copy)
    const place = (consoles.keys.length ? pickByDay(consoles.keys, g.release_at ? dayOf(g.release_at) : null) : null) ?? consoles.place;
    if (!place) continue;
    if (!owned.has(place)) owned.set(place, new Map());
    const m = owned.get(place);
    if (!m.has(gid)) m.set(gid, []);
    m.get(gid).push(platform);
  }
  const placeUnits = new Map(); const placeSets = new Map();
  for (const place of new Set([...at.keys(), ...owned.keys()])) {
    const played = at.get(place); const more = owned.get(place);
    for (const gid of new Set([...(played?.keys() || []), ...(more?.keys() || [])])) {
      const g = games.get(gid);
      if (!g) continue;
      let u = played?.get(gid) || { minutes: 0, years: [], dated: 0, plat: new Map(), unlocked: 0, seen: false };
      if (SMALL) u.years = ownYears(u.years, g);
      // (its own list of platforms when a copy never played adds one)
      if (more?.has(gid)) u = { ...u, plat: new Map([...u.plat, ...more.get(gid).filter((p) => !u.plat.has(p)).map((p) => [p, 0])]) };
      const uid = `place:${place}:${gid}`;
      placeUnits.set(uid, { g, u, uid, place });
      if (!placeSets.has(place)) placeSets.set(place, []);
      placeSets.get(place).push(uid);
    }
  }
  return { placeUnits, placeSets };
}

/** The copies' play by place, for placeLegends: { at: Map place -> Map game id -> its play there, unplayed: [{ gid, platform, consoles }] }. */
function placedCopies(byGame, pieces) {
  const at = new Map();
  const unplayed = [];
  for (const [gid, cs] of byGame) {
    const here = new Map(); // place -> { minutes, years: Map, plat: Map, unlocked, seen }
    const placed = new Set();
    for (const x of pieces(cs)) {
      const place = x.key ?? x.c.consoles.place;
      if (!place) continue;
      placed.add(x.c);
      if (!here.has(place)) here.set(place, { minutes: 0, years: new Map(), plat: new Map(), unlocked: 0, seen: false });
      const u = here.get(place);
      // (an undated rest with nothing in it - a copy known only by its last played date - was still played there)
      u.seen ||= x.minutes > 0 || !!x.unlocked || !!x.seen;
      addPiece(u, x);
    }
    for (const [place, u] of here) { if (!at.has(place)) at.set(place, new Map()); at.get(place).set(gid, inYears(u)); }
    for (const c of cs) if (!placed.has(c)) unplayed.push({ gid, platform: c.platform, consoles: c.consoles });
  }
  return { at, unplayed };
}
