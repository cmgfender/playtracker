// What a game of yours is in the curated franchises, from its title, IGDB's name for it, its release
// year and its store ids. Exact titles first; then, in turn, a test build, bonus content, a mode or a
// platform's build, and a version (remaster or re-release) of an entry; else the series it belongs to
// by its title's beginning or IGDB's franchise.
//
// To teach it a new kind of store title, add the words to RULES: each rule strips one trailing part
// of the title (joined by a dash, a colon, brackets or just a space) before looking the rest up.

import { normalizeTitle } from '../titles.js';
import { catalog, VERSION_KINDS, yearless } from './catalog.js';

const tail = (words) => new RegExp(`\\s*(?:[-–—:|]\\s*|\\(\\s*|\\[\\s*)?(?:${words})\\s*[)\\]]?\\s*$`, 'i');

export const RULES = {
  /** A test build: a beta, an insider build, a public test server, a demo. Kept with the game, not the game. */
  test: tail("(?:(?:open|closed|public|private|early|multiplayer|technical|tech|network|stress|downloadable|playable|online|tournament|prologue) )*(?:beta|alpha|insider|demo|trial|playtest|test server|test|(?<!game )preview|server slam)|pts|unstable|testing branch|teaser(?:: beginning hour)?"),
  /** What comes with a game and is not one: bonus content, a soundtrack, an art book, a friend's pass. */
  bonus: tail("bonus content|digital bonus content|soundtrack|original soundtrack|ost|art ?book|digital art ?book|friend'?s pass"),
  /** A mode or a platform's build of the same game: the game itself. */
  same: tail("battlemode|multiplayer|campaign|base game|full game|game preview|xbox series x ?\\| ?s|xbox series x|xbox one|xbox 360|windows 10|windows pc|windows|pc|ps4|ps5|nintendo switch 2 edition|nintendo switch edition|for (?:xbox one|xbox series x ?\\| ?s|xbox 360|pc)|(?:[\\w'’]+ ){0,2}edition"),
  /** A version: remastered, remade or released again with its name kept. */
  version: tail("(?:the )?(?:hd )?remaster(?:ed)?|pixel remaster|master collection version|hd remix|hd edition|hd|classic edition|classic|redux|reforged|resurrected|remake|reimagined|vr"),
  /** One episode of an episodic game ("- Episode 1: Zer0 Sum", "(Episode One)"): the game. */
  episode: /\s*[(\-–—:]+\s*episode\s+(?:\d+|one|two|three|four|five|six)\b.*$/i,
  /** A brand in front of the series' own name ("EA SPORTS FIFA 16"). */
  brand: /^(?:ea sports|ea sports™|2k sports|2k)\s+/i,
};
const strip = (t, re) => { let s = t; for (let i = 0; i < 2; i++) { const n = s.replace(re, '').trim(); if (n === s || !n) break; s = n; } return s; };

/**
 * The curated entry a normalised title names, told apart by the game's release year when it names
 * two. `how` is 'title' (the entry itself) or 'version' (a later release under its name). `igdbKey`,
 * when given, is what IGDB calls the game: a later release IGDB knows by another name is not a
 * version of the entry (the Call of Duty app is not the 2003 game).
 */
function matchKey(key, g, igdbKey) {
  const cands = key && catalog().byKey.get(key);
  if (!cands?.length) return null;
  const y = g.release_year;
  if (y == null) {
    // a modern copy, most likely: the newest - but not one that came out years after you first played
    // it (Resident Evil 2 played in 1999 is the 1998 game, not the 2019 remake). Two years of slack:
    // a first play can be an estimate
    const by = g.played_from ?? null;
    const fit = by != null ? cands.filter((c) => c.e.year <= by + 2) : [];
    return { hit: (fit.length ? fit : cands).reduce((a, b) => (b.e.year > a.e.year ? b : a)), how: 'title' };
  }
  const best = cands.reduce((a, b) => (Math.abs(b.e.year - y) < Math.abs(a.e.year - y) ? b : a));
  const d = y - best.e.year;
  if (Math.abs(d) <= 3) return { hit: best, how: 'title' };
  const named = igdbKey != null && best.e.keys.includes(igdbKey);
  // a game not out yet that shares an entry's name is a new game (a reboot), not a later release of it
  if (d > 3 && y > new Date().getFullYear()) return null;
  if (d > 3 && (igdbKey == null || named)) {
    // a later release under the entry's name that is one of its curated versions (Steam sells the
    // Resident Evil HD Remaster as "Resident Evil"): that version
    const { f, e } = best;
    const kin = (x) => x.of.includes(e.i) || x.roots.includes(e.i) || (e.roots.length && e.roots.some((r) => x.roots.includes(r)));
    const near = f.entries.filter((x) => x !== e && VERSION_KINDS.has(x.kind) && kin(x) && Math.abs(x.year - y) <= 1);
    if (near.length) return { hit: { f, e: near.reduce((a, b) => (Math.abs(b.year - y) < Math.abs(a.year - y) ? b : a)) }, how: 'title' };
    return { hit: best, how: 'version' };
  }
  return d < 0 && named ? { hit: best, how: 'title' } : null;
}

/** The entry a test build or an extra belongs to: of two with its name, the one nearest the year it is known from, else the newest. */
function nearest(key, y) {
  const cands = key && catalog().byKey.get(key);
  if (!cands?.length) return null;
  const off = (c) => (y == null ? -c.e.year : Math.abs(c.e.year - y));
  return { hit: cands.reduce((a, b) => (off(b) < off(a) ? b : a)), how: 'title' };
}

const known = new Map();
const KNOWN_MAX = 20000;

/**
 * What a game is in the curated franchises: { f, e, how: title|version|test|bonus } or
 * { f, hub, how: 'hub' }, or null. `g`: { title, igdb_name, release_year, ids: ['steam:1938090', …] }.
 */
export function entryOf(g) {
  const ids = g.ids || [];
  for (const id of ids) { const h = catalog().hubById.get(id); if (h) return { ...h, how: 'hub' }; }
  // the rest hangs on the title, IGDB's name and two years only, and a library asks it again after
  // every sync: each is worked out once
  const year = new Date().getFullYear();
  const last = g.last_day ? g.last_day.slice(0, 4) : '';
  const key = `${year}|${last}|${g.release_year ?? ''}|${g.played_from ?? (g.first_day ? g.first_day.slice(0, 4) : '')}|${g.igdb_name || ''}|${g.title}`;
  if (known.has(key)) return known.get(key);
  const hit = byTitle(g);
  if (known.size >= KNOWN_MAX) known.clear();
  known.set(key, hit);
  return hit;
}

function byTitle(g) {
  const igdbKey = g.igdb_name ? normalizeTitle(yearless(g.igdb_name)) : null;
  const as = (m, how) => m && { f: m.hit.f, e: m.hit.e, how: how || m.how };
  const title = yearless(g.title);
  // a year typed into the title ("Resident Evil 2 (1998)") says which release it is, when nothing else does
  const typed = /\(((?:19|20)\d{2})\)\s*$/.exec(String(g.title || ''));
  if (g.release_year == null && typed) g = { ...g, release_year: Number(typed[1]) };
  if (g.played_from == null && g.first_day) g = { ...g, played_from: Number(g.first_day.slice(0, 4)) };
  const tries = [title, title.replace(RULES.episode, ''), title.replace(RULES.brand, ''), g.igdb_name && yearless(g.igdb_name)].filter((t, i, a) => t && a.indexOf(t) === i);
  for (const raw of tries) {
    const fromIgdb = raw !== title && raw === (g.igdb_name && yearless(g.igdb_name));
    const exact = matchKey(normalizeTitle(raw), g, fromIgdb ? null : igdbKey);
    if (exact) return as(exact);
    // a test build comes out around its game (the Overwatch beta of 2016 is not Overwatch 2's)
    const around = g.release_year ?? g.played_from ?? (g.last_day ? Number(g.last_day.slice(0, 4)) : null);
    const t = strip(raw, RULES.test);
    if (t !== raw) { const m = nearest(normalizeTitle(strip(t, RULES.same)), around); if (m) return as(m, 'test'); }
    const b = strip(raw, RULES.bonus);
    if (b !== raw) { const m = nearest(normalizeTitle(b), around); if (m) return as(m, 'bonus'); }
    // a mode, or a platform's build: the game itself, whenever that build came out
    const s = strip(raw, RULES.same);
    if (s !== raw) { const k = normalizeTitle(s); const m = matchKey(k, g, null) || matchKey(k, { ...g, release_year: null }); if (m) return as(m, 'title'); }
    // a remaster or re-release under the original's name: a version, unless it came out with it
    const v = strip(s, RULES.version);
    if (v !== s) {
      const m = matchKey(normalizeTitle(v), g);
      if (m) return as(m, g.release_year != null && g.release_year - m.hit.e.year <= 1 && m.how === 'title' ? 'title' : 'version');
    }
  }
  return null;
}

const bares = new Map();
/** A title without what tells its editions apart, and whether there was any of that: { key, marked }. Each worked out once, as entryOf's are. */
export function bareOf(name) {
  let b = bares.get(name);
  if (b) return b;
  const title = yearless(name);
  const bare = [RULES.test, RULES.bonus, RULES.same, RULES.version].reduce(strip, title);
  b = { key: normalizeTitle(bare), marked: bare !== title };
  if (bares.size >= KNOWN_MAX) bares.clear();
  bares.set(name, b);
  return b;
}

const FAR = 3; // years: two games of one name further apart are two games (Prey of 2006 and of 2017)

/**
 * How many different games there are among `games`: a beta, a demo, an edition or a remaster is the
 * game it is of (Stellaris and Stellaris: Console Edition are one).
 */
export function distinctGames(games) {
  const seen = [];
  for (const g of games) {
    const { key, marked } = bareOf(g.title);
    const igdb = g.igdb_name ? normalizeTitle(yearless(g.igdb_name)) : null;
    const twin = seen.find((x) => (igdb && x.igdb === igdb) || (x.key === key && (marked || x.marked || g.release_year == null || x.year == null || Math.abs(g.release_year - x.year) <= FAR)));
    if (!twin) seen.push({ key, igdb, marked, year: g.release_year });
  }
  return seen.length;
}

/**
 * The curated franchise a game that is no curated entry belongs to: the title's beginning (the
 * longest prefix wins: "Super Mario Kart" is Mario Kart's, not Super Mario's), else IGDB's franchise
 * - the title first, as IGDB tags a Persona game with Megami Tensei as well as Persona.
 */
export function curatedOf(g) {
  const key = normalizeTitle(g.title);
  let best = null;
  for (const { f, p } of catalog().prefixes.get(key.split(' ')[0]) || []) if ((key === p || key.startsWith(`${p} `)) && (!best || p.length > best.p.length)) best = { f, p };
  if (best) return best.f;
  for (const n of g.franchises || []) { const f = catalog().byAlias.get(normalizeTitle(n)); if (f) return f; }
  return null;
}

/** A title (with what else is known of it) as the franchise pages would place it: for tools and tests. */
export function matchTitle(title, { year = null, igdbName = null, ids = [], franchises = [], played = null } = {}) {
  const g = { title, igdb_name: igdbName, release_year: year, ids, franchises, first_day: played ? `${played}-06-01` : null };
  const hit = entryOf(g);
  if (hit?.hub) return { franchise: hit.f.id, how: 'hub', title: hit.hub.title };
  if (hit) return { franchise: hit.f.id, how: hit.how, entry: hit.e.title, year: hit.e.year, kind: hit.e.kind };
  const f = curatedOf(g);
  return f ? { franchise: f.id, how: f.aliasKeys.has(normalizeTitle(yearless(title))) ? 'hub' : 'other' } : null;
}
