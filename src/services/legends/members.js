// Who belongs to which legend: every game of the library with its series, makers, generation, trends
// and platforms, and how much of it was played in which year. Worked out once until the next write.

import { memo, dayKey } from '../stats.js';
import { franchiseIndex } from '../franchises.js';
import { libraryGames } from '../franchises/library.js';
import { slug } from '../franchises/catalog.js';
import { GENS } from './catalog.js';
import { copyConsoles, gameConsoles, playConsole, pickByDay, keyGeneration } from './consoles.js';
import { makersOf, trendsOf, genresOf, isMakers, MAKER_LIST, MAKER_BY_ID } from './catalog.js';

// Houses that sell other makers' games under their own name in one region: in Japan (not Sega or Bandai
// Namco: Atlus's and FromSoftware's publishers abroad are part of those games' story), and Deep Silver
// and 505 Games in Europe and on disc (Persona 5, Control)
const JAPAN_PUBLISHERS = ['square-enix', 'capcom', 'konami', 'koei-tecmo', 'spike-chunsoft', 'deep-silver', '505-games'];
// (makers.js: studio) counted by what they developed only
const STUDIOS = MAKER_LIST.filter((m) => m.studio);

/** A studio IGDB names as developer gets a legend of its own from this many games of yours. */
const STUDIO_MIN_GAMES = 3;

/**
 * { games: Map id -> game, sets: { series, maker, generation, trend, genre, platform }: Map legend id -> [game ids],
 *   studios: Map id -> name (makers found in IGDB's developers, not curated), seriesNames: Map id -> name }
 * A game: the library's (id, title, cover_url, minutes, state, platforms, first_day, last_day, release_at,
 * release_year) plus series (id | null), gen (id | null), years: [{ year, minutes, estimated, first, last, days }]
 * (dated play), dated (minutes with a date), plat (Map platform -> lifetime minutes), unlocked (achievements).
 * units: Map uid -> a game's part, for a game holding two releases of a series entry (an original and
 * its remake, see franchises/parts.js): the same shape, with only its entries' play and its own release.
 * genUnits: Map uid -> a game's play on one console generation (the same shape, only that play): a
 * generation holds what was played on its consoles (legends/consoles.js) in its own years, until your
 * play moved on to the next consoles (generationEnds): Banjo-Kazooie on an N64 in 1998 is the N64's and
 * its Xbox 360 port in 2010 the 360's; the N64 again in 2005, or a PC game, is no generation's.
 * genEnds: Map generation id -> the day it ended for you (null: still going).
 */
export function membership(db, { now = Date.now() } = {}) {
  return memo(db, `legends:members:${dayKey(now)}`, () => {
    // (a game only on your wish list is no part of your career: it is left out)
    const games = new Map(libraryGames(db, now).filter((g) => g.state !== 'wanted').map((g) => [g.id, { ...g, series: null, entry: null, gen: null, years: [], dated: 0 }]));
    // dated play, by game and year
    for (const r of db.prepare(`SELECT game_id, substr(day, 1, 4) y, SUM(minutes) m, SUM(minutes * estimated) e, MIN(day) f, MAX(day) l, COUNT(DISTINCT day) d
        FROM play_days WHERE excluded = 0 GROUP BY game_id, y ORDER BY game_id, y`).all()) {
      const g = games.get(r.game_id);
      if (!g) continue;
      g.years.push({ year: Number(r.y), minutes: r.m, estimated: r.e, first: r.f, last: r.l, days: r.d });
      g.dated += r.m;
    }
    // lifetime minutes by platform, and achievements unlocked
    for (const g of games.values()) { g.plat = new Map(); g.unlocked = 0; }
    for (const r of db.prepare('SELECT game_id, platform, SUM(playtime_min) m FROM entries WHERE excluded = 0 GROUP BY game_id, platform').all()) games.get(r.game_id)?.plat.set(r.platform, r.m);
    for (const r of db.prepare('SELECT e.game_id, SUM(a.unlocked) u FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.excluded = 0 GROUP BY e.game_id').all()) { const g = games.get(r.game_id); if (g) g.unlocked = r.u || 0; }
    const tags = new Map(); // game id -> { developer: [], publisher: [], platform: [], genre: [], theme: [] }
    for (const t of db.prepare("SELECT game_id, kind, name FROM game_tags WHERE kind IN ('developer', 'publisher', 'platform', 'genre', 'theme')").all()) {
      if (!tags.has(t.game_id)) tags.set(t.game_id, { developer: [], publisher: [], platform: [], genre: [], theme: [] });
      tags.get(t.game_id)[t.kind].push(t.name);
    }
    const sets = { series: new Map(), maker: new Map(), generation: new Map(), trend: new Map(), genre: new Map(), platform: new Map() };
    const put = (kind, id, gameId) => { const m = sets[kind]; if (!m.has(id)) m.set(id, []); m.get(id).push(gameId); };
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
      const days = byEntry(`SELECT entry_id, substr(day, 1, 4) y, SUM(minutes) m, SUM(minutes * estimated) e, MIN(day) f, MAX(day) l, COUNT(DISTINCT day) d
        FROM play_days WHERE excluded = 0 AND entry_id IN (SELECT value FROM json_each(?)) GROUP BY entry_id, y ORDER BY y`);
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
    const studioGames = new Map(); // IGDB developer -> [game ids] of developers no curated maker claims
    for (const g of games.values()) {
      const t = tags.get(g.id) || { developer: [], publisher: [], platform: [], genre: [], theme: [] };
      // (IGDB's companies of what it matched a series' app to are not the app's: the series decides)
      // a game its own maker publishes, with a Japanese house among IGDB's publishers: that one sold it
      // in Japan (Square Enix for Overwatch and Call of Duty) and made no part of it
      const own = MAKER_LIST.filter((m) => t.developer.some((c) => isMakers(m, c)) && t.publisher.some((c) => isMakers(m, c)));
      const publishers = (own.length ? t.publisher.filter((c) => !JAPAN_PUBLISHERS.some((id) => MAKER_BY_ID.has(id) && !own.some((m) => m.id === id) && isMakers(MAKER_BY_ID.get(id), c))) : t.publisher)
        .filter((c) => !STUDIOS.some((m) => isMakers(m, c)));
      const makers = makersOf(g.series, g.hubYear ? [] : [...t.developer, ...publishers], g.hubYear ?? g.entry?.year ?? g.release_year);
      for (const m of makers) put('maker', m.id, g.id);
      for (const d of t.developer) {
        if (MAKER_LIST.some((m) => isMakers(m, d))) continue;
        if (!studioGames.has(d)) studioGames.set(d, []);
        studioGames.get(d).push(g.id);
      }
      for (const tr of trendsOf(g.title, g.series, g.entry?.title)) put('trend', tr.id, g.id);
      // (what IGDB matched a series' app to says nothing of the games it holds)
      if (!g.hubYear) for (const ge of genresOf(t.genre, t.theme)) put('genre', ge.id, g.id);
      for (const p of g.platforms) put('platform', p, g.id);
    }
    const { genUnits, places, genEnds } = placeGenerations(db, games, tags, sets);
    const studios = new Map();
    for (const [name, ids] of studioGames) {
      if (ids.length < STUDIO_MIN_GAMES) continue;
      const id = `studio-${slug(name)}`;
      studios.set(id, name);
      sets.maker.set(id, ids);
    }
    return { games, units, genUnits, places, genEnds, sets, studios, seriesNames };
  });
}

/** After the next generation came out, how long play on a console still counts as its era when yours never moved on. */
const STAYED_YEARS = 2;
const addYears = (day, n) => `${Number(day.slice(0, 4)) + n}${day.slice(4)}`;

/**
 * When each generation ended for you (index -> YYYY-MM-DD, null for the current one): not the day the
 * next one came out, but the first month after it when more of your play was on newer consoles than
 * on its own - you kept your PS2 for a year after the PS3 came out, and that year is still its era.
 * Never before the next generation came out, and never more than STAYED_YEARS after it (an N64 dusted
 * off in 2005 is a look back, not its era).
 * `monthly`: Map 'YYYY-MM' -> Map generation index -> minutes.
 */
export function generationEnds(monthly) {
  const ms = [...monthly.keys()].sort();
  return GENS.map((g, i) => {
    if (!g.toDay) return null;
    const cap = addYears(g.toDay, STAYED_YEARS);
    for (const ym of ms) {
      if (`${ym}-31` < g.toDay) continue;
      if (`${ym}-01` >= cap) break;
      let own = 0; let newer = 0;
      for (const [j, m] of monthly.get(ym)) { if (j === i) own += m; else if (j > i) newer += m; }
      if (newer > own) return `${ym}-01` > g.toDay ? `${ym}-01` : g.toDay;
    }
    return cap;
  });
}

const dayOf = (ms) => { if (ms == null) return null; const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/**
 * Every copy's play, each month of it on the console generation it was played on; puts each game's
 * share of a generation in sets.generation (by uid). Returns { genUnits: Map uid -> unit, places:
 * Map 'YYYY-MM' -> Map place -> minutes } (a place: the console, else where it was played: steam, pc;
 * play that names neither is left out).
 */
function placeGenerations(db, games, tags, sets) {
  const months = new Map(); // entry id -> [{ ym, m, e, f, l, d }]
  for (const r of db.prepare(`SELECT entry_id, substr(day, 1, 7) ym, SUM(minutes) m, SUM(minutes * estimated) e, MIN(day) f, MAX(day) l, COUNT(DISTINCT day) d
      FROM play_days WHERE excluded = 0 GROUP BY entry_id, ym ORDER BY entry_id, ym`).all()) {
    if (!months.has(r.entry_id)) months.set(r.entry_id, []);
    months.get(r.entry_id).push(r);
  }
  const unlocks = new Map(db.prepare('SELECT entry_id, SUM(unlocked) u FROM achievements GROUP BY entry_id').all().map((r) => [r.entry_id, r.u || 0]));
  const byGame = new Map();
  for (const e of db.prepare('SELECT id, game_id, platform, meta, playtime_min, last_played_at FROM entries WHERE excluded = 0').all()) {
    if (!games.has(e.game_id)) continue;
    const ms = months.get(e.id) || [];
    const last = ms.at(-1)?.l || dayOf(e.last_played_at);
    const c = { e, ms, last, consoles: copyConsoles(e.platform, e.meta), unlocked: unlocks.get(e.id) || 0 };
    if (!byGame.has(e.game_id)) byGame.set(e.game_id, []);
    byGame.get(e.game_id).push(c);
  }
  const places = new Map();
  const placed = (ym, place, m) => { if (!place) return; if (!places.has(ym)) places.set(ym, new Map()); const x = places.get(ym); x.set(place, (x.get(place) || 0) + m); };
  const monthly = new Map(); // ym -> Map gen index -> minutes, for when each generation ended for you
  const pieces = new Map(); // game id -> [{ i, day, minutes, platform, r?: a month's row, unlocked, seen }]
  for (const [gid, cs] of byGame) {
    // the consoles its own copies stand for, each by when it was last played
    const game = gameConsoles(tags.get(gid)?.platform, cs.map((c) => pickByDay(c.consoles.keys, c.last)));
    const list = [];
    for (const c of cs) {
      let dated = 0;
      for (const r of c.ms) {
        dated += r.m;
        const key = playConsole(c.consoles, game, r.f);
        placed(r.ym, key ?? c.consoles.place, r.m);
        const i = keyGeneration(key);
        if (i == null) continue;
        list.push({ i, day: r.f, minutes: r.m, platform: c.e.platform, r });
        if (!monthly.has(r.ym)) monthly.set(r.ym, new Map());
        monthly.get(r.ym).set(i, (monthly.get(r.ym).get(i) || 0) + r.m);
      }
      // what has no date (a lifetime total from before tracking, a console that reports none) and the
      // achievements: where the copy was last played
      const rest = Math.max(0, (c.e.playtime_min || 0) - dated);
      if (!(rest > 0) && !c.unlocked && !(c.e.last_played_at && !c.ms.length)) continue;
      const i = keyGeneration(playConsole(c.consoles, game, c.last));
      if (i != null) list.push({ i, day: c.last, minutes: rest, platform: c.e.platform, unlocked: c.unlocked, seen: true });
    }
    pieces.set(gid, list);
  }
  // a generation is its consoles in its own years, as you lived them (play with no date stays with its console)
  const ends = generationEnds(monthly);
  const inItsDay = (i, day) => !day || (day >= GENS[i].fromDay && (!ends[i] || day < ends[i]));
  const out = new Map();
  for (const [gid, list] of pieces) {
    const g = games.get(gid);
    const per = new Map(); // gen index -> { minutes, years: Map, plat: Map, unlocked, seen }
    for (const x of list) {
      if (!inItsDay(x.i, x.day)) continue;
      if (!per.has(x.i)) per.set(x.i, { minutes: 0, years: new Map(), plat: new Map(), unlocked: 0, seen: false });
      const u = per.get(x.i);
      u.minutes += x.minutes; u.unlocked += x.unlocked || 0; u.seen ||= !!x.seen;
      u.plat.set(x.platform, (u.plat.get(x.platform) || 0) + x.minutes);
      const r = x.r;
      if (!r) continue;
      const y = Number(r.ym.slice(0, 4));
      const yr = u.years.get(y) || { year: y, minutes: 0, estimated: 0, first: r.f, last: r.l, days: 0 };
      yr.minutes += r.m; yr.estimated += r.e; yr.days += r.d;
      if (r.f < yr.first) yr.first = r.f;
      if (r.l > yr.last) yr.last = r.l;
      u.years.set(y, yr);
    }
    let best = null;
    for (const [i, u] of per) {
      if (!(u.minutes > 0) && !u.seen) continue;
      const id = GENS[i].id;
      const ys = [...u.years.values()].sort((a, b) => a.year - b.year);
      const uid = `gen:${id}:${gid}`;
      out.set(uid, { ...g, uid, minutes: u.minutes, years: ys, dated: ys.reduce((a, y) => a + y.minutes, 0), plat: u.plat, unlocked: u.unlocked, platforms: [...u.plat.keys()], gen: id });
      if (!sets.generation.has(id)) sets.generation.set(id, []);
      sets.generation.get(id).push(uid);
      if (!best || u.minutes > best.m) best = { id, m: u.minutes };
    }
    g.gen = best?.id ?? null;
  }
  const genEnds = new Map(GENS.map((x, i) => [x.id, ends[i]]));
  return { genUnits: out, places, genEnds };
}
