// A franchise's timeline: its entries in release order with your games on them, the versions and
// collections each entry stands through, its eras, totals, what to play next and the order you
// played it in. `r` is a record of franchiseIndex (src/services/franchises.js).

import { mapOf, picksOf } from './map.js';

const PLAYED = new Set(['played', 'playing', 'finished', 'dropped']);
// which state speaks for an entry when several versions of it are yours
const RANK = { finished: 5, playing: 4, played: 3, dropped: 2, owned: 1, wanted: 0.5, missing: 0 };
// yours: anything but missing, or only on your wish list
const HAVE = (s) => s !== 'missing' && s !== 'wanted';
// (a game told in parts - see parts.js - is in it once for each: `uid` tells them apart, `id` is the game's)
export const pub = (g) => g && ({ id: g.id, uid: g.uid || String(g.id), title: g.title, cover_url: g.cover_url, minutes: g.minutes, status: g.status, state: g.state, platforms: g.platforms, first_day: g.first_day, last_day: g.last_day, complete: g.complete,
  ...(g.part ? { part: g.part } : {}) });
const ref = (it) => ({ key: it.key, title: it.title, year: it.year, kind: it.kind, state: it.state, game_id: it.game?.id ?? null });
const firstYear = (g) => (g.first_day ? Number(g.first_day.slice(0, 4)) : g.last_day ? Number(g.last_day.slice(0, 4)) : null);
// a release placed by when you first played it: its own plays (a play you added of its original is not this release)
const ownYear = (g) => (g.own_first_day ? Number(g.own_first_day.slice(0, 4)) : firstYear(g));

/** The era a year falls in, for what is not a curated entry: the last era begun by then. */
function eraOfYear(eras, year) {
  if (!eras.length) return null;
  let k = 0;
  if (year != null) eras.forEach((x, j) => { if (x.from <= year) k = j; });
  else k = eras.length - 1;
  return k;
}

/** A franchise's timeline in release order, its eras, totals, what to play next and the order you played it in. */
export function build(r, now) {
  const items = [];
  const eras = r.def?.eras || [];
  if (r.curated) {
    for (const e of r.def.entries) {
      // two copies of one entry (a game the library keeps apart): the most played speaks for it, and
      // it is as far along as the furthest of them (an unplayed Steam copy beside the one finished on Xbox)
      const gs = (r.matched.get(e.i) || []).sort((a, b) => b.minutes - a.minutes || RANK[b.state] - RANK[a.state]);
      const best = gs.reduce((a, x) => (RANK[x.state] > RANK[a] ? x.state : a), 'missing');
      const g = gs[0] ? { ...gs[0], state: best } : null;
      items.push({ key: `e${e.i}`, year: e.year, title: e.title, kind: e.kind, curated: true, era: e.era, eraFixed: !!e.eraName, game: pub(g), others: gs.slice(1).map((x) => ({ id: x.id, title: x.title, minutes: x.minutes, first_day: x.first_day, last_day: x.last_day })),
        addons: (r.addons.get(e.i) || []).map((x) => ({ id: x.id, title: x.title, minutes: x.minutes, kind: x.addon })), state: g ? g.state : 'missing', own: g ? g.state : 'missing',
        via: null, of: [], versions: [], partial: e.partial, entry: e, ...(e.play ? { play: e.play } : {}) });
    }
    // versions found in the library (a later release under the entry's name, a "Remastered")
    for (const { g, e } of r.versions) {
      const year = g.release_year ?? ownYear(g);
      items.push({ key: `v${g.uid || g.id}`, year, title: g.title, kind: 'rerelease', curated: false, era: eraOfYear(eras, year), game: pub(g), others: [], addons: [], state: g.state, own: g.state,
        via: null, of: [], versions: [], partial: false, release_at: g.release_at, ofEntry: e.i });
    }
  }
  // launchers and hubs: placed when they began (or when you first played them)
  for (const { g, hub } of r.hubs) {
    const year = hub?.from ?? firstYear(g) ?? g.release_year;
    items.push({ key: `h${g.id}`, year, title: hub?.title || g.title, kind: 'hub', curated: false, era: eraOfYear(eras, year), game: pub(g), others: [], addons: [], state: g.state, own: g.state,
      via: null, of: [], versions: [], partial: false, note: hub?.note || null });
  }
  // games of the franchise that are no curated entry, placed by their release (or first play)
  for (const g of r.extras) {
    const year = g.release_year ?? firstYear(g);
    items.push({ key: `g${g.id}`, year, title: g.title, kind: r.curated ? 'other' : 'main', curated: false, era: eraOfYear(eras, year), game: pub(g), others: [], addons: [], state: g.state, own: g.state,
      via: null, of: [], versions: [], partial: false, release_at: g.release_at });
  }
  const byEntry = new Map(items.filter((it) => it.entry).map((it) => [it.entry.i, it]));
  if (r.curated) {
    // versions: what each one is a version of, and each original's versions
    for (const it of items) {
      // (a version found in the library of a remaster is a version of the remaster's original)
      const target = it.ofEntry != null ? r.def.entries[it.ofEntry] : null;
      const roots = it.entry ? it.entry.roots : target ? (target.roots.length ? target.roots : [target.i]) : [];
      const direct = it.entry ? it.entry.of : target ? [target.i] : [];
      it.of = direct.map((j) => byEntry.get(j)).filter(Boolean).map((o) => ({ key: o.key, title: o.title, year: o.year }));
      if (it.partial) continue; // a remake of part of it (the Final Fantasy VII Remake project) stands for none of it
      for (const j of roots) byEntry.get(j)?.versions.push(it);
    }
    // collections: what they hold, and through which version
    for (const it of items) {
      if (it.kind !== 'collection') continue;
      for (const j of it.entry.inc) {
        const inc = byEntry.get(j);
        if (!inc) continue;
        it.of.push({ key: inc.key, title: inc.title, year: inc.year });
        for (const root of inc.entry.roots.length ? inc.entry.roots.map((x) => byEntry.get(x)).filter(Boolean) : [inc]) if (!root.versions.includes(it)) root.versions.push(it);
        if (inc.entry.roots.length && !inc.versions.includes(it)) inc.versions.push(it); // a remaster it holds (Halo 2: Anniversary in the collection)
      }
    }
    // an entry you have no copy of stands where its best version stands: played as the remake, in the collection
    for (const it of items) {
      if (!it.entry) continue;
      let best = null;
      for (const v of it.versions) {
        // a collection holds its games: in your library through it, played or not (which of them you played it does not say)
        const s = v.kind === 'collection' ? (HAVE(v.own) ? 'owned' : 'missing') : v.own;
        if (HAVE(s) && (!best || RANK[s] > RANK[best.s])) best = { v, s };
      }
      if (best && RANK[best.s] > RANK[it.own]) {
        it.state = best.s;
        it.via = { game_id: best.v.game?.id ?? null, title: best.v.title, kind: best.v.kind, year: best.v.year, key: best.v.key };
        // a collection you played: which of its games it does not say, so they stay unplayed - but
        // they are no game to start next, and the pages say where they are
        if (best.v.kind === 'collection' && PLAYED.has(best.v.own)) it.via.played = true;
      }
    }
  }
  // an edition that holds more than the game (Grand Theft Auto IV: The Complete Edition comes with its
  // episodes): what else it holds is in your library through it
  for (const it of items) {
    if (!it.entry?.complete.length || !it.game) continue;
    const copy = [it.game, ...it.others].find((x) => /\bcomplete edition\b/i.test(x.title));
    if (!copy) continue;
    for (const j of it.entry.complete) {
      const x = byEntry.get(j);
      if (!x || HAVE(x.state)) continue;
      x.state = 'owned';
      x.via = { game_id: copy.id, title: copy.title, kind: 'collection', year: it.year, key: it.key, ...(PLAYED.has(it.own) ? { played: true } : {}) };
    }
  }
  items.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || (a.curated && b.curated ? a.entry.i - b.entry.i : a.curated ? -1 : b.curated ? 1 : (a.release_at || 0) - (b.release_at || 0)));
  // the games of yours, each once (a beta or bonus content counts its time, not as a game)
  const games = new Map();
  for (const it of items) if (it.game) games.set(it.game.uid, it.game);
  const list = [...games.values()];
  // (a second copy of an entry - another edition the library keeps apart - is no game more, but its hours are the series')
  const copies = items.flatMap((it) => it.others || []);
  const addonMinutes = items.reduce((a, it) => a + it.addons.reduce((b, t) => b + t.minutes, 0), 0) + copies.reduce((a, o) => a + (o.minutes || 0), 0);
  const firsts = [...list, ...copies].map((g) => g.first_day).filter(Boolean).sort();
  const lasts = [...list, ...copies].map((g) => g.last_day).filter(Boolean).sort();
  const main = items.filter((it) => it.kind === 'main');
  const isPlayed = (it) => PLAYED.has(it.state);
  // in a collection you played (the Master Chief Collection holds Halo 3): not counted as played, and
  // still a game to play next (in the collection: which of its games you played, it does not say)
  const inPlayed = (it) => !isPlayed(it) && !!it.via?.played;
  // next: in release order, the first main game (or part of a remake told in parts) not played
  // yet - played in any version - after the last one you played; with none after it, the closest
  // one before it (Final Fantasy VII Remake for a Rebirth player, Halo 5 for an Infinite one);
  // with nothing played, the first
  const story = items.filter((it) => it.kind === 'main' || (it.kind === 'remake' && it.partial));
  let lastDone = -1;
  story.forEach((it, i) => { if (isPlayed(it)) lastDone = i; });
  const after = story.slice(lastDone + 1).find((it) => !isPlayed(it));
  const earlier = after ? [] : story.slice(0, Math.max(0, lastDone)).reverse().filter((it) => !isPlayed(it));
  // (of the same kind first: a part of the remake after a part of the remake)
  const before = earlier.find((it) => it.kind === story[lastDone]?.kind) || earlier[0] || null;
  // (each year's game of a yearly sports series replaces the last: only the newest is next)
  const newest = story.at(-1);
  const nextItem = r.def?.annual ? (newest && !isPlayed(newest) ? newest : null) : after || before || null;
  // the order you played it in: its games by first play, and how much of it followed the release order
  const yours = list.filter((g) => g.first_day).sort((a, b) => (a.first_day < b.first_day ? -1 : 1));
  // (a copy first played before it came out was played as the game it is a release of: the 2010
  // Perfect Dark you know from 2000)
  const byKey = new Map(items.map((it) => [it.key, it]));
  const knownFrom = (it) => {
    const y = it.year && firstYear(it.game);
    if (!y || y >= it.year || it.kind === 'collection') return null;
    const from = it.of.map((o) => byKey.get(o.key)?.year).filter((x) => x && x <= y);
    return from.length ? Math.max(...from) : null;
  };
  const known = new Map(items.filter((it) => it.game).map((it) => [it.game.uid, knownFrom(it)]));
  const rel = new Map(items.filter((it) => it.game).map((it) => [it.game.uid, it.year ?? 9999]));
  const cameOut = (g) => known.get(g.uid) ?? rel.get(g.uid);
  const placeOf = new Map(items.filter((it) => it.game).map((it) => [it.game.uid, it.key]));
  let inOrder = 0;
  for (let i = 1; i < yours.length; i++) if (cameOut(yours[i]) >= cameOut(yours[i - 1])) inOrder++;
  // eras: their years, your games and play in each, how much of each one's main games you have played
  r.eras = eras.map((x, j) => {
    const its = items.filter((it) => it.era === j);
    // its years: of what came out in it (a remaster placed with the games it remasters came out later)
    const ys = (its.some((it) => !it.eraFixed) ? its.filter((it) => !it.eraFixed) : its).map((it) => it.year).filter((y) => y != null);
    const gs = [...new Map(its.filter((it) => it.game).map((it) => [it.game.uid, it.game])).values()];
    const m = its.filter((it) => it.kind === 'main');
    const fd = gs.map((g) => g.first_day).filter(Boolean).sort(); const ld = gs.map((g) => g.last_day).filter(Boolean).sort();
    return { index: j, name: x.name, note: x.note, from: ys.length ? Math.min(...ys) : x.from, to: ys.length ? Math.max(...ys) : x.from,
      main: { total: m.length, owned: m.filter((it) => HAVE(it.state)).length, played: m.filter(isPlayed).length, in_played: m.filter(inPlayed).length, finished: m.filter((it) => it.state === 'finished').length },
      // the kinds of what you played in it that is no main game (the RE Engine era's remakes)
      other_kinds: [...new Set(its.filter((it) => it.kind !== 'main' && it.game?.minutes > 0).map((it) => it.kind))],
      games: gs.length, minutes: gs.reduce((a, g) => a + g.minutes, 0) + its.reduce((a, it) => a + it.addons.reduce((b, t) => b + t.minutes, 0) + (it.others || []).reduce((b, o) => b + (o.minutes || 0), 0), 0), first_day: fd[0] || null, last_day: ld.at(-1) || null };
  });
  const top = r.eras.reduce((a, x) => (x.minutes > (a?.minutes || 0) ? x : a), null);
  r.your_era = top ? top.index : null;
  r.guide = r.curated ? guideOf(r, items, byEntry, { isPlayed, inPlayed, now }) : null;
  r.items = items.map(({ entry, ofEntry, own, partial, versions, eraFixed, ...it }) => ({ ...it, ...(partial ? { partial: true } : {}), versions: versions.map(ref) }));
  r.totals = {
    games: list.length, played: list.filter((g) => g.minutes > 0 || PLAYED.has(g.state)).length, finished: list.filter((g) => g.state === 'finished').length,
    minutes: list.reduce((a, g) => a + g.minutes, 0) + addonMinutes, first_day: firsts[0] || null, last_day: lasts.at(-1) || null,
    released: items.length ? { from: items.find((it) => it.year)?.year ?? null, to: [...items].reverse().find((it) => it.year)?.year ?? null } : null,
  };
  // in_played: main games in a collection you played, not counted as played (which of them, it does not say)
  const playedIn = [...new Set(main.filter(inPlayed).map((it) => it.via.title))];
  r.mainline = r.curated ? { total: main.length, owned: main.filter((it) => HAVE(it.state)).length, played: main.filter(isPlayed).length, in_played: main.filter(inPlayed).length, played_in: playedIn,
    finished: main.filter((it) => it.state === 'finished').length } : null;
  // what to play it as: the copy you have, else the version you own, else its newest version
  const playAs = (it) => {
    if (!it || HAVE(it.own)) return null;
    if (it.via) return it.via;
    const v = it.versions.filter((x) => x.kind !== 'collection').sort((a, b) => (b.year ?? 0) - (a.year ?? 0))[0];
    return v ? { game_id: null, title: v.title, kind: v.kind, year: v.year, key: v.key } : null;
  };
  const pa = playAs(nextItem);
  r.next = nextItem ? { title: nextItem.title, year: nextItem.year, kind: nextItem.kind, game_id: nextItem.game?.id ?? nextItem.via?.game_id ?? null, owned: HAVE(nextItem.state),
    via: nextItem.via?.title || null, ...(nextItem.via?.played ? { via_played: true } : {}), play_as: pa && !nextItem.via ? { title: pa.title, year: pa.year, kind: pa.kind } : null, earlier: !r.def?.annual && !!before } : null;
  // how the series fits together, and what to play in it next (map.js)
  r.map = r.curated ? mapOf(r.def.map, byEntry) : null;
  r.picks = r.curated ? picksOf(r.items, { lines: r.guide?.lines || [], next: r.next, now, annual: !!r.def.annual, endless: !!(r.def.endless || r.def.annual) }) : [];
  r.your_order = { games: yours.map((g) => ({ id: g.id, key: placeOf.get(g.uid), title: g.title, first_day: g.first_day, year: rel.get(g.uid) === 9999 ? null : rel.get(g.uid), ...(known.get(g.uid) ? { known_from: known.get(g.uid) } : {}) })), in_release_order: yours.length > 1 ? inOrder : null, pairs: Math.max(0, yours.length - 1) };
  r.story = r.def?.story ? r.def.story.map((t) => r.items.find((it) => it.curated && it.title === t)).filter(Boolean).map((it) => it.key) : null;
}

/**
 * When main games come out: every year since a year (Call of Duty since 2005), or about every few
 * years; the newest; how long it has been quiet. From the curated entries, not your library.
 */
export function paceOf(years, thisYear) {
  const ys = years.filter((y) => y != null).sort((a, b) => a - b);
  if (ys.length < 3) return null;
  const set = new Set(ys);
  const last = ys.at(-1);
  // the run of years in a row, each with a main game, up to the newest
  let since = last;
  while (set.has(since - 1)) since--;
  const yearly = last - since + 1 >= 5;
  const every = Math.round(((last - ys[0]) / (ys.length - 1)) * 2) / 2;
  const quiet = Math.max(0, thisYear - last);
  return { count: ys.length, first: ys[0], last, ...(yearly ? { yearly_since: since } : {}), every, quiet,
    // longer than the series usually takes, and long: no new main game in a while
    ...(quiet >= Math.max(4, Math.ceil(every * 2)) ? { dormant: true } : {}) };
}

/**
 * The series knowing itself: how it works (curated: src/data/franchises/), when its main games come
 * out, the lines that run side by side in it (Modern Warfare and Black Ops) with how much of each you
 * have played, and where you stand: the main games you skipped between your first and your latest,
 * and how many came out after your latest.
 */
function guideOf(r, items, byEntry, { isPlayed, inPlayed, now }) {
  const g = r.def.guide;
  const thisYear = new Date(now).getFullYear();
  const mains = items.filter((it) => it.kind === 'main' && it.entry);
  const pace = paceOf(mains.map((it) => it.year), thisYear);
  if (pace) pace.latest = { title: mains.at(-1).title, year: mains.at(-1).year };
  const lines = (g?.lines || []).map((l, j) => {
    const its = l.entries.map((i) => byEntry.get(i)).filter(Boolean);
    for (const it of its) (it.lines ||= []).push(j);
    return { index: j, name: l.name, note: l.note, total: its.length, owned: its.filter((it) => it.state !== 'missing' && it.state !== 'wanted').length,
      played: its.filter(isPlayed).length, in_played: its.filter(inPlayed).length, keys: its.map((it) => it.key),
      // the newest of it, and whether you played it
      newest: its.length ? { title: its.at(-1).title, year: its.at(-1).year, played: isPlayed(its.at(-1)) } : null };
  });
  const brief = (it) => ({ key: it.key, title: it.title, year: it.year, game_id: it.game?.id ?? it.via?.game_id ?? null });
  const done = mains.map((it, i) => (isPlayed(it) ? i : -1)).filter((i) => i >= 0);
  let you = null;
  if (done.length) {
    const lo = done[0]; const hi = done.at(-1);
    you = {
      played: done.length, total: mains.length,
      first: { ...brief(mains[lo]), position: lo + 1 },
      latest: { ...brief(mains[hi]), position: hi + 1 },
      // between the first and the latest you played: the ones you did not (one in a collection you played may be played: not said)
      // (none of a yearly sports series: nobody goes back for an old season)
      skipped: r.def.annual ? [] : mains.slice(lo, hi + 1).filter((it) => !isPlayed(it) && !inPlayed(it)).map(brief),
      // out after the latest you played
      since: mains.slice(hi + 1).map(brief),
      caught_up: hi === mains.length - 1,
    };
  }
  if (!g && !pace && !you) return null;
  return { about: g?.about || null, start: g?.start || null, links: g?.links || [], pace, lines, you,
    // how its games are played, where that is not buy-and-finish: Warzone free to play, XIV an MMO
    plays: items.filter((it) => it.play).map((it) => ({ key: it.key, title: it.title, play: it.play })) };
}
