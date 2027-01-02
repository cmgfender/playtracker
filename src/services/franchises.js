// Franchises: the series your games belong to, as first-class things. The big ones are curated
// (src/data/franchises.js): every main entry in release order - the ones you don't own too - with
// spin-offs, remakes, remasters, re-releases and collections, the eras the series falls into, and the
// story order where the story is told out of order. The rest come from IGDB's franchises and the
// titles themselves (series.js), in release order by IGDB's dates.
//
// Your games are matched to curated entries by title; when one title names two games (Doom 1993
// and Doom 2016, Modern Warfare 2 and II) IGDB's release year decides. A game is also understood
// when it is
//  - a version of an entry: a remaster or re-release under the entry's name with a suffix
//    ("- Master Collection Version", "Remastered", "HD") or a later release under the same name
//    (the 2021 Pixel Remaster of Final Fantasy, Red Dead Redemption on PS4) - its own place in the
//    timeline, linked to the original
//  - a test build of an entry (a beta, an insider build, a public test server) or what comes with
//    it (bonus content, a soundtrack) - kept with the entry, which it does not count as played
//  - a mode or a platform's build of an entry (DOOM Eternal's BATTLEMODE, "- Xbox Series X|S") -
//    the entry itself
//  - a launcher or hub (the Call of Duty app holds every new Call of Duty): known store ids, or a
//    game named only after the series
// A version or a collection you own or played stands for its original: Resident Evil 2 is played
// when you played the 2019 remake; Halo 3 is in your library through The Master Chief Collection.

import { normalizeTitle } from './titles.js';
import { dayKey, unnamedGames, keptLibraryMemo, SMALL } from './stats.js';
import { seriesOf } from './series.js';
import { catalog, yearless, slug } from './franchises/catalog.js';
import { entryOf, curatedOf, distinctGames } from './franchises/match.js';
import { libraryGames } from './franchises/library.js';
import { build } from './franchises/timeline.js';
import { launchDays, launchTally, rarestOf } from './franchises/launch.js';
import { partsOf } from './franchises/parts.js';

// The parts, each on its own: franchises/catalog.js (the curated data, prepared), franchises/match.js
// (what a game is: RULES for store titles), franchises/library.js (your games), franchises/timeline.js
// (a franchise's timeline, eras, next and your order). The data: src/data/franchises/, one file each.
export { KINDS, slug } from './franchises/catalog.js';
export { matchTitle } from './franchises/match.js';

const record = (out, f) => {
  if (!out.has(f.id)) out.set(f.id, { id: f.id, name: f.name, curated: !!f.curated, def: f, matched: new Map(), versions: [], addons: new Map(), hubs: [], extras: [] });
  return out.get(f.id);
};

/** Every franchise with games of yours: Map id -> record. */
export function franchiseIndex(db, { now = Date.now() } = {}) {
  return keptLibraryMemo(db, `franchises:${dayKey(now)}`, () => {
    const games = libraryGames(db, now);
    const byGame = new Map(games.map((g) => [g.id, g]));
    const out = new Map();
    const placed = new Set();
    const expansions = [];
    // (a game whose entries are different releases of one series entry is placed as its parts)
    for (const g of games.flatMap((x) => partsOf(x, now) || [x])) {
      const hit = g.hit || entryOf(g);
      if (hit) {
        const r = record(out, hit.f);
        if (hit.how === 'hub') r.hubs.push({ g, hub: hit.hub });
        else if (hit.how === 'version') r.versions.push({ g, e: hit.e });
        else {
          const add = hit.how === 'test' || hit.how === 'bonus';
          const map = add ? r.addons : r.matched;
          if (!map.has(hit.e.i)) map.set(hit.e.i, []);
          map.get(hit.e.i).push(add ? { ...g, addon: hit.how } : g);
        }
        placed.add(g.id);
        continue;
      }
      const f = curatedOf(g);
      if (f) {
        // a game named only after the series (an app, a hub): IGDB's year for it is a guess
        // (not a game that is not out yet: that is the series' next game, a reboot under its name)
        if (f.aliasKeys.has(normalizeTitle(yearless(g.title))) && !(g.release_year > new Date().getFullYear())) record(out, f).hubs.push({ g, hub: null });
        else if (f.expansions.has(normalizeTitle(g.title))) expansions.push({ g, f, e: f.expansions.get(normalizeTitle(g.title)) });
        else record(out, f).extras.push(g);
        placed.add(g.id);
      }
    }
    // an expansion sold on its own (Civilization IV: Warlords) goes with its game, when you have the game
    for (const { g, f, e } of expansions) {
      const r = record(out, f);
      if (!r.matched.has(e.i)) { r.extras.push(g); continue; }
      if (!r.addons.has(e.i)) r.addons.set(e.i, []);
      r.addons.get(e.i).push({ ...g, addon: 'expansion' });
    }
    // the rest: IGDB's franchises and the titles' series, in release order
    const series = seriesOf(db);
    const inferred = new Map();
    for (const [id, names] of series) {
      if (placed.has(id) || !byGame.has(id)) continue;
      for (const name of names) {
        const curated = catalog().byAlias.get(normalizeTitle(name));
        // (a strict one takes only what IGDB says is in it: Alien Hominid is no Alien game)
        if (curated?.strict && !byGame.get(id).franchises.some((n) => normalizeTitle(n) === normalizeTitle(name))) continue;
        if (curated) { record(out, curated).extras.push(byGame.get(id)); placed.add(id); break; }
        const key = `s-${slug(name)}`;
        if (!inferred.has(key)) inferred.set(key, { id: key, name, curated: false, def: null, matched: new Map(), versions: [], addons: new Map(), hubs: [], extras: [] });
        inferred.get(key).extras.push(byGame.get(id));
      }
    }
    for (const r of seriesToShow([...inferred.values()])) out.set(r.id, r);
    return builtSeries(db, out, now);
  });
}

// The series as they were last built, by library: { day, of: Map id -> { from, r } }.
const lastBuilt = new WeakMap();
/**
 * Builds these series, but for those whose games are as they were when last built today: marking one
 * game changes its own series, and the hundreds of others stand.
 */
function builtSeries(db, out, now) {
  if (SMALL) { for (const r of out.values()) build(r, now); return out; }
  const day = dayKey(now);
  const last = lastBuilt.get(db);
  const before = last?.day === day ? last.of : null;
  const of = new Map();
  for (const [id, r] of out) {
    const from = builtFrom(r);
    const was = before?.get(id);
    if (was?.from === from) { out.set(id, was.r); of.set(id, was); continue; }
    build(r, now);
    of.set(id, { from, r });
  }
  lastBuilt.set(db, { day, of });
  return out;
}

/** All that build() reads of a series, as text. (hit: where a part of a game was placed, which the maps' keys say; it holds the whole curated series.) */
function builtFrom(r) {
  const game = (g) => (g.hit ? { ...g, hit: undefined } : g);
  const byEntry = (map) => [...map].map(([i, gs]) => [i, gs.map(game)]);
  return JSON.stringify([r.name, byEntry(r.matched), r.versions.map(({ g, e }) => [e.i, game(g)]), byEntry(r.addons), r.hubs.map(({ g, hub }) => [hub, game(g)]), r.extras.map(game)]);
}

/**
 * The series known only from IGDB or titles that are worth a page: two different games or more (not
 * a game and its beta), and one page for one set of games. IGDB files Marvel's Avengers under every
 * hero in it: those five say nothing the Marvel page does not.
 */
function seriesToShow(list) {
  const bySet = new Map();
  for (const r of list) {
    if (r.extras.length < 2 || distinctGames(r.extras) < 2) continue;
    const key = r.extras.map((g) => g.id).sort((a, b) => a - b).join(',');
    if (!bySet.has(key)) bySet.set(key, []);
    bySet.get(key).push(r);
  }
  const sets = [...bySet.values()].map((rs) => ({ rs, ids: new Set(rs[0].extras.map((g) => g.id)) }));
  const out = [];
  for (const { rs, ids } of sets) {
    if (rs.length > 1 && sets.some((o) => o.ids.size > ids.size && [...ids].every((id) => o.ids.has(id)))) continue;
    // of several names for the same games: the one most of their titles begin with, then the shortest
    const starts = (r) => { const n = normalizeTitle(r.name); return r.extras.filter((g) => normalizeTitle(g.title).startsWith(n)).length; };
    out.push(rs.reduce((a, b) => (starts(b) - starts(a) || a.name.length - b.name.length) > 0 ? b : a));
  }
  return out;
}

const summary = (r, unnamed = null) => {
  const covers = [...r.items].filter((it) => it.game?.cover_url && !unnamed?.has(it.game.id)).sort((a, b) => b.game.minutes - a.game.minutes).slice(0, 4).map((it) => it.game.cover_url);
  const era = r.your_era != null ? r.eras[r.your_era] : null;
  return { id: r.id, name: r.name, curated: r.curated, look: r.def?.look || null, ...r.totals, mainline: r.mainline, next: r.next, covers, era_count: r.eras.length, your_era: era ? { index: era.index, name: era.name, from: era.from, to: era.to } : null,
    // where each main game stands, in release order, a letter each; what its page suggests first
    steps: r.curated ? r.items.filter((it) => it.kind === 'main').map((it) => STEP[it.state] || '-').join('') : '',
    pick: r.picks?.[0] ? { title: r.picks[0].title, year: r.picks[0].year, why: r.picks[0].why, ...(r.picks[0].line ? { line: r.picks[0].line } : {}) } : null };
};
const STEP = { finished: 'f', playing: 'p', played: 'p', dropped: 'p', owned: 'o' };

/** A series' games with a first day, as launchDays asks for them. */
const dated = (r) => {
  const uid = new Map(r.items.filter((it) => it.game).map((it) => [it.key, it.game.uid]));
  return r.your_order.games.map((g) => ({ id: g.id, uid: uid.get(g.key), year: g.year }));
};

/** Whether a series has a game of yours that may be named. */
const showsGame = (r, unnamed) => r.items.some((it) => [it.game, ...(it.others || [])].some((g) => g && !unnamed.has(g.id)));

/** The names of the series all of whose games are among `unnamed`: naming one would tell of a hidden game. */
export const unnamedSeries = (db, unnamed, { now = Date.now() } = {}) => new Set(unnamed.size
  ? [...franchiseIndex(db, { now }).values()].filter((r) => r.totals.games > 0 && !showsGame(r, unnamed)).map((r) => r.name) : []);

/** What else a series is called: "GTA", "biohazard". */
const otherNames = (def) => (def?.aliases || []).filter((a) => a !== def.name);

/**
 * Every franchise with a game of yours, most played first. `q` filters by name, the other names of a series
 * too (after those that match by their own). named: no cover of a hidden game, and no series all of whose
 * games are hidden.
 */
export function franchiseList(db, { q = '', limit = 500, now = Date.now(), named = false } = {}) {
  const unnamed = unnamedGames(db, named);
  const seen = (r) => !unnamed.size || showsGame(r, unnamed);
  const want = normalizeTitle(q);
  const has = (name) => normalizeTitle(name).includes(want);
  const all = [...franchiseIndex(db, { now }).values()].filter((r) => r.totals.games > 0 && seen(r) && (!want || has(r.name) || otherNames(r.def).some(has)));
  all.sort((a, b) => (want ? Number(has(b.name)) - Number(has(a.name)) : 0) || b.totals.minutes - a.totals.minutes || b.totals.games - a.totals.games || a.name.localeCompare(b.name));
  const there = launchTally(db, now, () => [...franchiseIndex(db, { now }).values()].map((r) => [r.id, dated(r)]));
  return { total: all.length, curated: all.filter((r) => r.curated).length, known: catalog().byId.size, launch_days: there.games, items: all.slice(0, limit).map((r) => ({ ...summary(r, unnamed), aliases: otherNames(r.def), launch_days: there.by[r.id] || 0 })) };
}

/** The curated franchises you have no game of, by name: what a search for a series can still open. */
export function franchisesToFind(db, { now = Date.now() } = {}) {
  const idx = franchiseIndex(db, { now });
  const items = [...catalog().byId.values()].filter((f) => !(idx.get(f.id)?.totals.games > 0)).map((f) => {
    const mains = f.entries.filter((e) => e.kind === 'main');
    return { id: f.id, name: f.name, aliases: otherNames(f), look: f.look || null, main: mains.length, from: f.entries[0].year, to: f.entries.at(-1).year };
  });
  items.sort((a, b) => a.name.localeCompare(b.name));
  return { total: items.length, items };
}

const empty = (f) => ({ id: f.id, name: f.name, curated: true, def: f, matched: new Map(), versions: [], addons: new Map(), hubs: [], extras: [] });

/** One franchise by its id or its name (a series' name, an alias of a curated one), or null. */
export function franchiseDetail(db, key, { now = Date.now() } = {}) {
  const idx = franchiseIndex(db, { now });
  const asked = String(key || '');
  // a series known only from its titles ("s-hades") keeps its address once it is one of the curated ones
  const was = !idx.has(asked) && asked.startsWith('s-') ? catalog().byAlias.get(normalizeTitle(asked.slice(2).replace(/-/g, ' '))) : null;
  const k = was ? was.id : asked;
  const r = idx.get(k) || idx.get(catalog().byAlias.get(normalizeTitle(k))?.id) || idx.get(`s-${slug(k)}`) || [...idx.values()].find((x) => normalizeTitle(x.name) === normalizeTitle(k));
  if (!r) {
    // a curated franchise you own nothing of yet: its timeline, all of it missing
    const f = catalog().byId.get(k) || catalog().byAlias.get(normalizeTitle(k));
    if (!f) return null;
    const blank = empty(f);
    build(blank, now);
    return detail(blank);
  }
  const out = detail(r);
  const uid = new Map(out.items.filter((it) => it.game).map((it) => [it.key, it.game.uid]));
  const days = launchDays(db, dated(out));
  out.your_order = { ...out.your_order, games: out.your_order.games.map((g) => ({ ...g, ...days.get(uid.get(g.key)) })) };
  out.rarest = rarestOf(db, out.items.flatMap((it) => [it.game, ...(it.others || [])]).filter(Boolean).map((g) => g.id));
  return out;
}

const detail = (r) => ({ ...summary(r), eras: r.eras, items: r.items, your_order: r.your_order, story: r.story, guide: r.guide || null, map: r.map || null, picks: r.picks || [] });

/** The releases a game told in parts holds, oldest first: [{ title, year, kind, minutes, state, entries, main }], or null. */
function partsIn(r, gameId) {
  const its = r.items.filter((it) => it.game?.id === gameId && it.game.part);
  return its.length > 1 ? its.map((it) => ({ title: it.title, year: it.year, kind: it.kind, minutes: it.game.minutes, state: it.state, entries: it.game.part.entries, main: it.game.part.main })) : null;
}

/** The lines of the series an entry is in (Black Ops) - a version's: its original's - with its place in each and how much of each you have played. */
function linesOf(r, it) {
  const orig = !it.lines?.length && it.kind !== 'collection' && it.of?.length ? r.items.find((x) => x.key === it.of[0].key) : null;
  const at = orig || it;
  return (at.lines || []).map((j) => { const l = r.guide.lines[j]; return { index: j, name: l.name, note: l.note, position: l.keys.indexOf(at.key) + 1, of: l.total, played: l.played }; });
}

/** The franchise a game is part of: its place in it, its era, what it is a version of, and the entries either side (release order). */
export function gameFranchise(db, gameId, { now = Date.now() } = {}) {
  for (const r of franchiseIndex(db, { now }).values()) {
    let addon = null; // a beta or bonus content of the entry
    // (a game told in parts: the release the game itself is speaks for it)
    let i = r.items.findIndex((it) => it.game?.id === gameId && it.game.part?.main);
    if (i < 0) i = r.items.findIndex((it) => it.game?.id === gameId || (it.game && it.others?.some((o) => o.id === gameId)));
    if (i < 0) { i = r.items.findIndex((it) => it.addons?.some((t) => t.id === gameId)); if (i >= 0) addon = r.items[i].addons.find((t) => t.id === gameId).kind; }
    if (i < 0) continue;
    const near = (it) => (it ? { title: it.title, year: it.year, game_id: it.game?.id ?? it.via?.game_id ?? null, state: it.state } : null);
    const it = r.items[i];
    const mine = (o) => { const x = r.items.find((y) => y.key === o.key); return { ...o, game_id: x?.game?.id ?? null, state: x?.state ?? 'missing', via: x?.via && x.via.game_id !== gameId ? x.via : null }; };
    const mains = r.items.filter((x) => x.kind === 'main');
    const pos = mains.indexOf(it);
    // either side: of a main game (or a part of a remake), the main games around it - Halo 5 before
    // Halo Infinite, not the spin-off between them; of a version, the main games around its original;
    // of anything else, its neighbours
    const line = r.items.filter((x) => x.kind === 'main' || (x.kind === 'remake' && x.partial));
    const anchor = line.includes(it) ? it : it.of?.length && !['collection'].includes(it.kind) ? r.items.find((x) => x.key === it.of[0].key) : null;
    const j = anchor ? line.indexOf(anchor) : -1;
    const around = j >= 0 ? [line[j - 1], line[j + 1]] : [r.items[i - 1], r.items[i + 1]];
    const era = it.era != null ? r.eras[it.era] : null;
    return { id: r.id, name: r.name, curated: r.curated, kind: it.kind, year: it.year, title: it.title, addon, position: pos >= 0 ? pos + 1 : null, of: mains.length, index: i + 1, count: r.items.length,
      prev: near(around[0]), next: near(around[1]), mainline: r.mainline, era: era ? { name: era.name, note: era.note, from: era.from, to: era.to, index: era.index } : null, eras: r.eras.length,
      // what it is a version of, what it holds: with your copy of each, or the version you have it through
      version_of: it.kind !== 'collection' ? (it.of || []).map(mine) : [], holds: it.kind === 'collection' ? (it.of || []).map(mine) : [], versions: it.versions || [], via: it.via || null, note: it.note || null,
      ...(it.partial ? { partial: true } : {}), ...(it.play ? { play: it.play } : {}),
      // the lines of the series it is in (Black Ops): its place in each, and how much of each you have played
      // (a remaster or remake: the lines of its original)
      lines: linesOf(r, it),
      // the releases this one game holds (an original and its remake, kept together), each with its own entries, time and state
      parts: partsIn(r, gameId) };
  }
  return null;
}

