// The curated franchises (src/data/franchises/*.js), prepared for matching and building: entries
// keyed by normalised title, the versions each one comes down to, eras by entry, prefixes, aliases and
// launcher ids. Nothing here reads the database.

import { FRANCHISES } from '../../data/franchises.js';
import { normalizeTitle } from '../titles.js';
import { prepareMap } from './map.js';

export const KINDS = ['main', 'spinoff', 'remake', 'remaster', 'rerelease', 'collection'];
/** How an entry is played, where that is not a game you buy and finish: free to play, an MMO, online only. */
export const PLAYS = ['free', 'mmo', 'online'];
/** Kinds that are another version of an earlier entry (`of`). */
export const VERSION_KINDS = new Set(['remake', 'remaster', 'rerelease']);
/** "Doom (2016)" without its year: the title it is sold under. */
export const yearless = (t) => String(t || '').replace(/\s*\((?:19|20)\d{2}\)$/, '');
export const slug = (name) => normalizeTitle(name).replace(/\s+/g, '-') || 'series';

/** One franchise file, prepared: entries with their keys, versions (`of`, `roots`), collections (`inc`) and era. */
export function prepare(f) {
  const entries = f.entries.map(([year, title, kind = 'main', opts = {}], i) => ({
    i, year, title, kind, includes: opts.includes || [], ofTitles: [].concat(opts.of || []), partial: !!opts.partial, eraName: opts.era || null, play: opts.play || null, completeTitles: opts.complete || [], expansions: (opts.expansions || []).map(normalizeTitle),
    keys: [...new Set([title, yearless(title), ...(opts.aka || [])].map(normalizeTitle))],
  }));
  const byTitle = new Map(entries.map((e) => [e.title, e]));
  for (const e of entries) {
    e.of = e.ofTitles.map((t) => byTitle.get(t)?.i).filter((x) => x != null);
    e.complete = e.completeTitles.map((t) => byTitle.get(t)?.i).filter((x) => x != null);
    e.inc = e.includes.map((t) => byTitle.get(t)?.i).filter((x) => x != null);
  }
  // the originals a version comes down to: a remaster of a remake is a version of the original
  const rootsOf = (e, seen) => (!e.of.length || seen.has(e.i) ? [e.i] : (seen.add(e.i), [...new Set(e.of.flatMap((j) => rootsOf(entries[j], seen)))]));
  for (const e of entries) e.roots = VERSION_KINDS.has(e.kind) && e.of.length ? rootsOf(e, new Set()) : [];
  // eras: each from its first entry up to the next era's first, in release order; `era` on an entry places it by name
  const eras = (f.eras || []).map(([start, name, note]) => ({ start: byTitle.get(start)?.i ?? -1, name, note })).filter((x) => x.start >= 0).sort((a, b) => a.start - b.start);
  for (const e of entries) {
    let k = 0;
    eras.forEach((x, j) => { if (x.start <= e.i) k = j; });
    const named = e.eraName ? eras.findIndex((x) => x.name === e.eraName) : -1;
    e.era = eras.length ? (named >= 0 ? named : k) : null;
  }
  for (const x of eras) x.from = entries[x.start].year;
  // the guide: how the series works, and the lines inside it (Modern Warfare, Black Ops), by entry
  const guide = f.guide ? { about: f.guide.about || null, start: f.guide.start || null, links: (f.guide.links || []).map(([name, url, note]) => ({ name, url, note })),
    lines: (f.guide.lines || []).map(([name, note, titles]) => ({ name, note, entries: titles.map((t) => byTitle.get(t)?.i).filter((x) => x != null) })) } : null;
  const hubs = (f.hubs || []).map((h) => ({ ...h, idset: new Set(Object.entries(h.ids || {}).flatMap(([p, ids]) => ids.map((id) => `${p}:${id}`))) }));
  const expansions = new Map(entries.flatMap((e) => e.expansions.map((k) => [k, e])));
  return { ...f, curated: true, expansions, aliasKeys: new Set(f.aliases.map(normalizeTitle)), prefix: f.prefix.map(normalizeTitle), entries, eras, hubs, guide, map: prepareMap(f.map, (t) => byTitle.get(t)?.i) };
}

/**
 * The curated franchises prepared, and the ways to look them up. Prepared when first asked for: a start
 * that answers from what it kept (an iPhone opening the app) never needs them, and it takes a while there.
 *   byKey: normalised title -> [{ f, e }]: one title can name entries of different years (Doom 1993 and 2016)
 *   byAlias: normalised series name (IGDB's, people's) -> franchise
 *   byId: id -> franchise
 *   prefixes: a prefix's first word -> [{ f, p }]: a title is checked against the few that can start it
 *   hubById: launcher id of a hub -> { f, hub }
 */
let prepared = null;
export function catalog() {
  if (prepared) return prepared;
  const curated = FRANCHISES.map(prepare);
  const byKey = new Map(); const byAlias = new Map(); const byId = new Map(); const prefixes = new Map(); const hubById = new Map();
  for (const f of curated) {
    byId.set(f.id, f);
    for (const e of f.entries) for (const k of e.keys) { if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push({ f, e }); }
    for (const k of f.aliasKeys) if (!byAlias.has(k)) byAlias.set(k, f);
    for (const p of f.prefix) { const w = p.split(' ')[0]; if (!prefixes.has(w)) prefixes.set(w, []); prefixes.get(w).push({ f, p }); }
    for (const hub of f.hubs) for (const id of hub.idset) if (!hubById.has(id)) hubById.set(id, { f, hub });
  }
  prepared = { byKey, byAlias, byId, prefixes, hubById };
  return prepared;
}
