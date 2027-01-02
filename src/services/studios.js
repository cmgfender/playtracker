// Studio pages: a studio told the way a series is (services/franchises.js), from the games you have by
// it. A well-known one (src/data/studios.js) also brings where it is from, what it makes and its
// best-known games, the ones you don't have too; every other studio, and a maker, is told by the series
// and games of yours that are its.
//
// What a game is to you (played as its remaster, in a collection you have) is the series pages' own
// answer, so the two never disagree. A game no series file knows is found by its title and its year.

import { STUDIOS } from '../data/studios.js';
import { normalizeTitle } from './titles.js';
import { dayKey, libraryMemo } from './stats.js';
import { franchiseIndex } from './franchises.js';
import { yearless } from './franchises/catalog.js';
import { RULES, bareOf } from './franchises/match.js';
import { libraryGames } from './franchises/library.js';
import { launchDays, rarestOf } from './franchises/launch.js';
import { picksOf } from './franchises/map.js';
import { pub } from './franchises/timeline.js';

const PLAYED = new Set(['played', 'playing', 'finished', 'dropped']);
const RANK = { finished: 5, playing: 4, played: 3, dropped: 2, owned: 1, wanted: 0.5, missing: 0 };
const HAVE = (s) => s !== 'missing' && s !== 'wanted';
/** A copy that is the game itself, made new or sold again: playing it is playing what the studio made. */
const SAME_GAME = new Set(['remaster', 'rerelease']);
const STEP = { finished: 'f', playing: 'p', played: 'p', dropped: 'p', owned: 'o' };
const NEAR = 3; // years a store's date for a game may be off its first release

/** A studio's name as its id: "FromSoftware" and "fromsoftware " are one. */
export const creditKey = (name) => String(name).normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
export const studioId = (name) => `d-${creditKey(name)}`;

/** One studio of the data file, prepared: its id, and its games in one list with the line each is in. */
function prepareStudio(s) {
  const games = []; const lines = [];
  for (const [name, note, list] of s.lines) {
    lines.push({ name, note, at: list.map((_, i) => games.length + i) });
    for (const [year, title, play] of list) games.push({ key: `s${games.length}`, year, title, play: play || null, keys: [normalizeTitle(yearless(title))] });
  }
  // (two games of one name, like Bungie's Marathons: the nearest year tells which one yours is)
  for (const g of games) g.twins = games.filter((x) => x !== g && x.keys[0] === g.keys[0]).map((x) => x.year);
  return { ...s, id: studioId(s.name), games, lines };
}

let prepared = null;
/** The well-known studios: { all, byCredit: credit key -> studio }. Prepared when first asked for. */
export function studioCatalog() {
  if (prepared) return prepared;
  const all = STUDIOS.map(prepareStudio);
  const byCredit = new Map();
  for (const s of all) for (const n of [s.name, ...(s.credits || [])]) byCredit.set(creditKey(n), s);
  prepared = { all, byCredit };
  return prepared;
}
/** The well-known studio an id or a credit names, by any of its names, or null. */
export const knownStudio = (id) => studioCatalog().byCredit.get(creditKey(String(id).replace(/^d-/, ''))) || null;

/** Where each game stands in the series pages: { by: game id -> [{ r, it, as: game | other | addon }], entry: 'year|title' -> { r, it } }. */
function seriesPlaces(db, now) {
  const by = new Map(); const entry = new Map();
  const put = (id, x) => { if (!by.has(id)) by.set(id, []); by.get(id).push(x); };
  for (const r of franchiseIndex(db, { now }).values()) for (const it of r.items) {
    if (it.curated) entry.set(`${it.year}|${it.title}`, { r, it });
    if (it.game) put(it.game.id, { r, it, as: 'game' });
    for (const o of it.others || []) put(o.id, { r, it, as: 'other' });
    for (const a of it.addons || []) put(a.id, { r, it, as: 'addon' });
  }
  return { by, entry };
}

/** Each library game no series entry holds, by the titles it goes by: Map key -> [game]. Betas, demos and soundtracks are left out. */
function looseGames(games, places) {
  const out = new Map();
  for (const g of games) {
    if (places.by.get(g.id)?.some((p) => p.it.curated)) continue;
    const title = yearless(g.title);
    if (RULES.test.test(title) || RULES.bonus.test(title)) continue;
    for (const k of new Set([normalizeTitle(title), bareOf(g.title).key, ...(g.igdb_name ? [normalizeTitle(yearless(g.igdb_name))] : [])])) {
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(g);
    }
  }
  return out;
}

/**
 * Every studio's games of yours, and how the well-known ones' lists stand:
 * { credits: Map id -> { name, studio, ids: Set game id }, items: Map id -> the well-known studio's games as series items }.
 */
export function studioIndex(db, { now = Date.now() } = {}) {
  return libraryMemo(db, `studios:${dayKey(now)}`, () => {
    const games = libraryGames(db, now);
    const mine = new Map(games.map((g) => [g.id, g]));
    const credits = new Map(); const madeBy = new Map();
    for (const { game_id, name } of db.prepare("SELECT game_id, name FROM game_tags WHERE kind = 'developer' ORDER BY game_id, name").all()) {
      if (!name || !mine.has(game_id) || !creditKey(name)) continue;
      const studio = studioCatalog().byCredit.get(creditKey(name)) || null;
      const id = studio?.id || studioId(name);
      if (!madeBy.has(game_id)) madeBy.set(game_id, new Set());
      madeBy.get(game_id).add(id);
      if (!HAVE(mine.get(game_id).state)) continue;
      if (!credits.has(id)) credits.set(id, { name: studio?.name || name.trim().replace(/\s+/g, ' '), studio, ids: new Set() });
      credits.get(id).ids.add(game_id);
    }
    const places = seriesPlaces(db, now);
    const loose = looseGames(games, places);
    const items = new Map();
    for (const s of studioCatalog().all) {
      const ids = new Set();
      const nearest = (e, year) => !e.twins.length || (year == null ? e.twins.every((y) => y < e.year) : e.twins.every((y) => Math.abs(y - year) > Math.abs(e.year - year)));
      const list = s.games.map((e) => {
        const base = { key: e.key, title: e.title, year: e.year, kind: 'main', curated: true, era: null, others: [], addons: [], of: [], versions: [], via: null, ...(e.play ? { play: e.play } : {}) };
        const at = places.entry.get(`${e.year}|${e.title}`);
        if (at) {
          const { it } = at;
          const through = it.via ? at.r.items.find((x) => x.key === it.via.key)?.game : null;
          for (const x of [it.game, ...it.others]) if (x && HAVE(mine.get(x.id)?.state)) ids.add(x.id);
          if (through && SAME_GAME.has(it.via.kind)) ids.add(through.id);
          return { ...base, game: it.game, others: it.others, addons: it.addons, state: it.state, from: it.key, series: at.r.id, versions: it.versions, ...(it.play ? { play: it.play } : {}),
            via: it.via ? { ...it.via, cover_url: through?.cover_url || null, minutes: it.via.kind === 'collection' ? 0 : through?.minutes || 0 } : null };
        }
        // (a game someone else is credited with is another game of that name)
        const found = [...new Set(e.keys.flatMap((k) => loose.get(k) || []))].filter((g) => (madeBy.has(g.id) ? madeBy.get(g.id).has(s.id) : true) && (g.release_year == null || Math.abs(g.release_year - e.year) <= NEAR || madeBy.get(g.id)?.has(s.id)) && nearest(e, g.release_year))
          .sort((a, b) => b.minutes - a.minutes || RANK[b.state] - RANK[a.state]);
        if (!found.length) return { ...base, game: null, state: 'missing' };
        for (const g of found) if (HAVE(g.state)) ids.add(g.id);
        const state = found.reduce((a, g) => (RANK[g.state] > RANK[a] ? g.state : a), 'missing');
        return { ...base, game: { ...pub(found[0]), state }, state,
          others: found.slice(1).map((x) => ({ id: x.id, title: x.title, minutes: x.minutes, first_day: x.first_day, last_day: x.last_day })) };
      });
      if (!ids.size && !list.some((it) => it.state !== 'missing') && !credits.has(s.id)) continue;
      items.set(s.id, list);
      if (!ids.size) continue;
      if (!credits.has(s.id)) credits.set(s.id, { name: s.name, studio: s, ids: new Set() });
      for (const id of ids) credits.get(s.id).ids.add(id);
    }
    return { credits, items };
  });
}

const blank = (s) => s.games.map((e) => ({ key: e.key, title: e.title, year: e.year, kind: 'main', curated: true, era: null, game: null, others: [], addons: [], of: [], versions: [], via: null, state: 'missing', ...(e.play ? { play: e.play } : {}) }));
const isPlayed = (it) => PLAYED.has(it.state);

/** How much of a well-known studio's list you have: { total, owned, played, finished }. */
const mainlineOf = (items) => ({ total: items.length, owned: items.filter((it) => HAVE(it.state)).length, played: items.filter(isPlayed).length, in_played: 0, finished: items.filter((it) => it.state === 'finished').length });
const byRelease = (a, b) => (a.year ?? 9999) - (b.year ?? 9999);

/** The lines with how much of each you have played, as the series pages' guide has them. */
const linesOf = (s, items) => s.lines.map((l, index) => {
  const its = l.at.map((i) => items[i]);
  return { index, name: l.name, note: l.note, total: its.length, owned: its.filter((it) => HAVE(it.state)).length, played: its.filter(isPlayed).length, keys: its.map((it) => it.key) };
});

/** What to play next of a studio, up to three (franchises/map.js picksOf). */
function picksFor(items, lines, now) {
  const sorted = [...items].sort(byRelease);
  const last = sorted.reduce((a, it, i) => (isPlayed(it) ? i : a), -1);
  // (nothing played: no "first of them" - a studio's oldest game is no place to start)
  const next = last >= 0 ? sorted.slice(last + 1).find((it) => it.kind === 'main' && !isPlayed(it)) : null;
  const picks = picksOf(sorted, { lines, next: next || null, now });
  // the rest from what you have waiting, the newest first
  for (const it of [...sorted].reverse()) {
    if (picks.length >= 3) break;
    if (it.state === 'owned' && it.kind !== 'other' && !picks.some((p) => p.key === it.key || it.of.some((o) => o.key === p.key))) picks.push({ key: it.key, title: it.title, year: it.year, why: 'yours', state: it.state, game_id: it.game?.id ?? it.via?.game_id ?? null, ...(it.via ? { via: it.via.title } : {}) });
  }
  return picks;
}

/** What the list of studios shows of a well-known one besides its time: { aliases (its other names), look, home, since, mainline, steps, pick }. */
export function studioBrief(db, id, { now = Date.now() } = {}) {
  const s = knownStudio(id);
  if (!s) return {};
  const items = studioIndex(db, { now }).items.get(s.id) || blank(s);
  const pick = picksFor(items, linesOf(s, items), now)[0];
  return { aliases: s.credits || [], look: s.look, home: s.home || null, since: s.since, mainline: mainlineOf(items), steps: [...items].sort(byRelease).map((it) => STEP[it.state] || '-').join(''),
    pick: pick ? { title: pick.title, year: pick.year, why: pick.why, ...(pick.line ? { line: pick.line } : {}) } : null };
}

/** The well-known studios you have no game of, by name. */
export function studiosToFind(db, { now = Date.now() } = {}) {
  const { credits } = studioIndex(db, { now });
  return studioCatalog().all.filter((s) => !credits.has(s.id)).map((s) => ({ id: s.id, name: s.name, aliases: s.credits || [], look: s.look, home: s.home || null, main: s.games.length,
    from: Math.min(...s.games.map((g) => g.year)), to: Math.max(...s.games.map((g) => g.year)) })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The other studios credited on these games, the ones with most of them first: [{ id, name, games }]. */
function alongside(index, ids, own) {
  const out = [];
  for (const [id, c] of index.credits) {
    if (id === own) continue;
    let games = 0;
    for (const g of c.ids) if (ids.has(g)) games += 1;
    if (games) out.push({ id, name: c.name, games });
  }
  return out.sort((a, b) => b.games - a.games || a.name.localeCompare(b.name)).slice(0, 8);
}

/**
 * A studio's (or a maker's) page, in the shape of a series' (franchises.js franchiseDetail): its games
 * as items, what it makes as a map of lanes, what to play next, the order you played them in, your
 * rarest achievements in them. `ids`: the games of yours that are its; `id`: null for a maker.
 */
export function studioDetail(db, { id = null, name, ids, seriesNames, now = Date.now() }) {
  const s = id ? knownStudio(id) : null;
  const index = studioIndex(db, { now });
  const places = seriesPlaces(db, now);
  const mine = new Map(libraryGames(db, now).filter((g) => ids.has(g.id)).map((g) => [g.id, g]));
  const items = s ? (index.items.get(s.id) || blank(s)).map((it) => ({ ...it })) : [];
  // the series page's key of each game here -> its key on this page
  const keyOf = new Map(items.filter((it) => it.from).map((it) => [`${it.series}|${it.from}`, it.key]));
  const told = new Set(items.flatMap((it) => [it.game?.id, ...it.others.map((o) => o.id), ...it.addons.map((a) => a.id)]).filter(Boolean));
  // the rest of yours: an edition or a copy goes with its game, a beta too
  const place = (gid) => { const ps = places.by.get(gid) || []; return ps.find((p) => p.it.game?.part?.main) || ps[0] || null; };
  const rest = [...mine.values()].filter((g) => !told.has(g.id)).map((g) => ({ g, at: place(g.id) })).sort((a, b) => (a.at?.as === 'addon' ? 1 : 0) - (b.at?.as === 'addon' ? 1 : 0) || b.g.minutes - a.g.minutes || a.g.id - b.g.id);
  const extra = new Map();
  for (const { g, at } of rest) {
    const k = at ? `${at.r.id}|${at.it.key}` : null;
    const held = k && (extra.get(k) || items.find((it) => it.key === keyOf.get(k)));
    const copy = { id: g.id, title: g.title, minutes: g.minutes, first_day: g.first_day, last_day: g.last_day };
    if (held) {
      if (at.as === 'addon') held.addons = [...held.addons, { ...copy, kind: at.it.addons.find((a) => a.id === g.id)?.kind || 'bonus' }];
      else { held.others = [...held.others, copy]; if (RANK[g.state] > RANK[held.state]) { held.state = g.state; if (held.game) held.game = { ...held.game, state: g.state }; } }
      continue;
    }
    const kind = at?.as === 'addon' ? 'other' : at?.it.curated || at?.it.kind === 'rerelease' || at?.it.kind === 'hub' ? at.it.kind : s ? 'other' : 'main';
    const it = { key: `x${g.id}`, title: g.title, year: at?.as !== 'addon' && at?.it.year ? at.it.year : g.release_year ?? null, kind, curated: false, era: null, game: pub(g), others: [], addons: [], state: g.state, via: null, of: at?.as === 'addon' ? [] : at?.it.of || [], versions: at?.as === 'addon' ? [] : at?.it.versions || [], series: at?.r.id || null, ...(at?.it.play ? { play: at.it.play } : {}) };
    items.push(it);
    if (k) { extra.set(k, it); keyOf.set(k, it.key); }
  }
  // versions are named by their keys here; one that is not on this page keeps its name alone
  const here = (it, o) => ({ ...o, key: keyOf.get(`${it.series}|${o.key}`) || `-${o.key}` });
  for (const it of items) {
    it.of = it.of.map((o) => here(it, o)); it.versions = it.versions.map((o) => here(it, o));
    if (it.via) it.via = here(it, it.via);
  }
  items.sort(byRelease);
  const lines = s ? linesOf(s, index.items.get(s.id) || blank(s)) : [];
  const f = { id: id ? s?.id || id : name, name: s?.name || name, studio: true, curated: !!s, look: s?.look || null, home: s?.home || null, since: s?.since || null, items, eras: [], story: null, your_era: null, next: null };
  f.covers = items.filter((it) => it.game?.cover_url).sort((a, b) => b.game.minutes - a.game.minutes).slice(0, 4).map((it) => it.game.cover_url);
  f.mainline = s ? mainlineOf(items.filter((it) => it.curated)) : null;
  f.guide = s ? { about: s.about, start: null, links: [], pace: null, lines: [], you: null, plays: [] } : null;
  f.map = s ? { kind: 'lanes', title: 'What it makes', note: f.mainline.total > 1 ? 'Its best-known games, yours lit up.' : null, rows: lines.map((l) => ({ name: l.name, note: l.note, cells: l.keys.map((key) => ({ key })), played: l.played, total: l.total })) } : seriesMap(items, seriesNames);
  f.picks = picksFor(items, lines, now);
  const yours = items.filter((it) => it.game?.first_day).sort((a, b) => (a.game.first_day < b.game.first_day ? -1 : 1));
  const days = launchDays(db, yours.map((it) => ({ id: it.game.id, uid: it.game.uid, year: it.year })));
  let inOrder = 0;
  for (let i = 1; i < yours.length; i++) if ((yours[i].year ?? 9999) >= (yours[i - 1].year ?? 9999)) inOrder += 1;
  f.your_order = { games: yours.map((it) => ({ id: it.game.id, key: it.key, title: it.title, first_day: it.game.first_day, year: it.year, ...days.get(it.game.uid) })), in_release_order: yours.length > 1 ? inOrder : null, pairs: Math.max(0, yours.length - 1) };
  f.rarest = rarestOf(db, [...mine.keys()]);
  f.alongside = alongside(index, ids, f.id);
  for (const it of items) { delete it.from; delete it.series; }
  return f;
}

const MAX_LANES = 8;
/** With no list of its games, a studio's map is the series of yours it is behind: one with two games or more, or none at all. */
function seriesMap(items, seriesNames) {
  const by = new Map(); const alone = [];
  for (const it of items) {
    if (it.kind === 'hub') continue;
    if (!it.series) { alone.push(it); continue; }
    if (!by.has(it.series)) by.set(it.series, []);
    by.get(it.series).push(it);
  }
  const rows = [];
  for (const [id, its] of by) { if (its.length > 1) rows.push({ name: seriesNames?.get(id) || id, series: id, its }); else alone.push(...its); }
  if (!rows.length || (rows.length === 1 && !alone.length)) return null;
  const time = (its) => its.reduce((a, it) => a + (it.game?.minutes || 0), 0);
  rows.sort((a, b) => time(b.its) - time(a.its) || b.its.length - a.its.length);
  const shown = rows.slice(0, MAX_LANES);
  if (alone.length && rows.length <= MAX_LANES) shown.push({ name: 'On their own', its: alone.sort(byRelease), note: 'The only one you have of its series, or no series at all' });
  return { kind: 'lanes', title: 'The series behind it', note: rows.length > MAX_LANES ? `The ${MAX_LANES} you put the most time in, of ${rows.length}.` : 'Your games by it, series by series.',
    rows: shown.map((r) => ({ name: r.name, ...(r.series ? { series: r.series } : {}), note: r.note || '', cells: r.its.map((it) => ({ key: it.key })), played: r.its.filter(isPlayed).length, total: r.its.length })) };
}
