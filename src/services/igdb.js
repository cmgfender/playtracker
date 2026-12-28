import { background } from '../util.js';
// Optional game metadata from IGDB (igdb.com, run by Twitch): genres, themes, modes,
// perspectives, franchises, developers, publishers, release dates, ratings and typical times
// to beat. Nothing here runs until a Twitch client id and secret are set (Settings, or
// VESTIGO_IGDB_CLIENT_ID / VESTIGO_IGDB_CLIENT_SECRET); without them every IGDB part of the UI
// stays hidden.
//
// Matching, per game: a Steam copy's app id is looked up among IGDB's external ids (exact);
// otherwise the title is searched and the best candidate taken only when its name (or one of
// its alternative names) is the same title once normalized, preferring main games, the
// platforms owned here and well-known entries. A title with no match is searched once more among
// main games of its platforms (the search ranks a game's seasons and bundles above it), and an
// Xbox 360 title's short name ("Castlevania LoS") is read against Xbox 360 games. A game with no
// safe match is marked 'none' and tried again later; a match chosen by hand (PUT /games/:id/meta)
// is never replaced.
//
// IGDB allows 4 requests a second: requests here are spaced to ~3 a second, one at a time, and
// title searches go one to a request. Details are refreshed every 30 days.
// Field lists use `*` plus expansions of long-standing fields, so a field IGDB renames later
// does not turn every request into a 400.

import { createHash } from 'node:crypto';
import { env } from '../env.js';
import { tx, libraryLease } from '../db.js';
import { normalizeTitle } from './titles.js';
import { igdbDate, wishDates } from './upcoming.js';
import { unmemoized } from './stats.js';
import { reconcileAssumed } from './assumed.js';
import { httpJson, spacer, ProviderError } from '../providers/http.js';
import { Wikidata } from './wikidata.js';
import { PLAYED_ON, consoleKey } from './playedon.js';
import { MORE_CONSOLES } from '../data/consoles.js';

const DAY = 86_400_000;
const API = 'https://api.igdb.com/v4';
const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
export const TAG_KINDS = ['genre', 'theme', 'mode', 'perspective', 'franchise', 'developer', 'publisher', 'engine', 'platform'];
const REFRESH_AFTER = 30 * DAY;     // details of a matched game
const RETRY_NONE_AFTER = 14 * DAY;  // a game nothing matched
const MAX_TRIES = 6;                // ... at most this many times
const SEARCH_BATCH = 50;            // titles searched between progress updates
const MATCH_VERSION = 9;            // 2: searches one title per request (games nothing matched before are looked up again)
                                    // 3: a title match must be a game its platform can hold (stored title matches are checked once)
                                    // 4: a store's own words are left out of the search ("for Xbox Series X|S", "(Game Preview)"): unmatched games are looked up again
                                    // 5: a title the search buries is searched again among main games of its platforms, and an Xbox 360
                                    //    title's short name is read ("Castlevania LoS"): unmatched games are looked up again
                                    // 6: a copy on a console of its own (SNES, Genesis, N64) matches that console's game, not another version of
                                    //    the name: title matches of games on one are checked once
                                    // 7: an Xbox 360 title's short name is read before any of it is dropped as a label ("Viva Piñata: TIP" was
                                    //    the first Viva Piñata): an Xbox 360 title matched by its name before the colon is looked up again
                                    // 8: an Xbox copy's own machines and when it was last played are read too ("Star Wars Battlefront II" on an
                                    //    Xbox One is the 2017 game, not the 2005 one): title matches they speak against are looked up again
                                    // 9: a store's "Episode 1" is the game its other episodes are added to, not that episode alone: title
                                    //    matches to a first episode are looked up again
const TAGS_VERSION = 2;             // 2: engines and release platforms are kept too (matched games are refreshed to get them)
const IDS_PER_REQUEST = 200;
// IGDB platform ids of the platforms tracked here (a candidate on one of them is preferred)
const PLATFORM_IDS = { steam: [6, 14, 3], xbox: [49, 169, 12, 11], psn: [48, 167, 9, 46, 8] };
// ... and where a second search looks: those, PC for Xbox (its PC games), the Switches
const SEARCH_IDS = { __proto__: null, ...PLATFORM_IDS, xbox: [...PLATFORM_IDS.xbox, 6], nintendo: [130, 508] };
const X360 = 12;
// A copy on one console, typed or named by a file: IGDB's ids of that console. Its game must be one that
// came out there: "Aladdin" on the SNES and on the Genesis are two games, and "Sonic the Hedgehog" has
// five of the name.
const CONSOLE_IDS = {
  nes: [18, 99, 51], snes: [19, 58], n64: [4, 416], gamecube: [21], wii: [5], wiiu: [41], switch: [130], switch2: [508],
  gb: [33], gbc: [22], gba: [24], nds: [20, 159], '3ds': [37, 137], sms: [64], genesis: [29], saturn: [32], dreamcast: [23],
  ps1: [7], ps2: [8], ps3: [9], ps4: [48], ps5: [167], psp: [38], vita: [46], xbox_og: [11], x360: [12], xone: [49], xsx: [169], atari2600: [59],
  ...Object.fromEntries(MORE_CONSOLES.map((c) => [c.key, c.igdb])),
};
const KEY_OF_ID = new Map(Object.entries(CONSOLE_IDS).flatMap(([k, ids]) => ids.map((id) => [id, k])));
// What else it plays: a Game Boy game on a Game Boy Color, a Genesis game with a Sega CD or 32X attached
const PLAYS_TOO = { gbc: ['gb'], gba: ['gbc', 'gb'], nds: ['gba'], '3ds': ['nds'], wii: ['gamecube'], wiiu: ['wii'], switch2: ['switch'], ps2: ['ps1'], ps3: ['ps1', 'ps2'], ps5: ['ps4'], vita: ['psp', 'ps1'], psp: ['ps1'],
  x360: ['xbox_og'], xone: ['x360', 'xbox_og'], xsx: ['xone', 'x360', 'xbox_og'], genesis: ['segacd', 'sega32x'], segacd: ['genesis'], sega32x: ['genesis', 'segacd'], atari7800: ['atari2600'], gamegear: ['sms'], sms: ['sg1000'], amiga: ['cd32'] };
/** IGDB's ids of the games a copy on this console can be; null when the copy names no single console. */
const consoleHolds = (key) => (Object.hasOwn(CONSOLE_IDS, key) ? new Set([key, ...(PLAYS_TOO[key] || [])].flatMap((k) => CONSOLE_IDS[k])) : null);
const MAIN_TYPES = [0, 4, 8, 9, 10, 11]; // main, standalone, remake, remaster, expanded, port
const DEEP_LIMIT = 50;
const COVER = (id) => `https://images.igdb.com/igdb/image/upload/t_cover_big/${id}.jpg`;

const DETAIL_FIELDS = 'fields *, genres.name, themes.name, game_modes.name, player_perspectives.name, franchises.name, involved_companies.developer, involved_companies.publisher, involved_companies.company.name, game_engines.name, platforms.name, cover.image_id, alternative_names.name, artworks.image_id, screenshots.image_id';
// (platform names and the cover: what the picker shows; matching reads the platform ids)
const SEARCH_FIELDS = 'fields *, alternative_names.name, platforms.name, platforms.abbreviation, cover.image_id';

// the title as searched: trademark signs and platform tags only confuse IGDB's search
const searchText = (t) => String(t || '').replace(/[™®©℠]/g, '').replace(/\s*[([](?:pc|windows(?: 10)?|xbox(?: one| series x\|s)?|ps[45]|playstation [45])[)\]]\s*/gi, ' ').replace(/\s+/g, ' ').trim();
/**
 * A store's title without what only the store adds: the console it is sold for, "(Game Preview)",
 * a standard-edition or base-game tag, the year in brackets. { title, year (the bracketed year, or null) }:
 * what IGDB calls the game. Only for looking a game up: stored titles and merging keep the store's words.
 */
const STORE_ONLY = [
  /\s*\((?:game preview|windows pc|pc|windows(?: 10)?)\)\s*$/i,
  /\s*[-–—:]?\s*(?:for\s+)?(?:xbox series x\s*\|\s*s|xbox one|xbox 360|nintendo switch(?: 2)?|playstation\s*[45]|ps[45])(?:\s+(?:edition|version))?\s*$/i,
  /\s*[-–—:]\s*(?:windows(?: 10)?|pc)\s+(?:edition|version)\s*$/i,
  /\s*[-–—:]?\s*(?:standard edition|base game)\s*$/i,
  /\s*[-–—:]\s*(?:19|20)\d{2}\s+edition\s*$/i,
  /^full game\s*[-–—:]\s*/i,
  /\s+full game$/i,
  /\s+PC$/,
];
export function storeTitle(title) {
  let t = String(title || '').replace(/[™®©℠]/g, '').replace(/\s+/g, ' ').trim();
  let year = null;
  for (let i = 0; i < 4; i++) {
    const before = t;
    const y = t.match(/\s*\(((?:19|20)\d{2})\)\s*$/);
    if (y) { year = Number(y[1]); t = t.slice(0, y.index).trim(); }
    for (const re of STORE_ONLY) t = t.replace(re, '').trim();
    if (t === before) break;
  }
  // the console Vestigo adds to tell two copies of a name apart: "Aladdin (SNES)", "Halo (Xbox (original))"
  const on = /^(.+?)\s*\(((?:[^()]|\([^()]*\))+)\)$/.exec(t);
  if (on && Object.hasOwn(CONSOLE_IDS, consoleKey(on[2]) ?? '')) t = on[1];
  // a title the rules would leave nothing of is its own name
  return t ? { title: t, year } : { title: String(title || '').trim(), year: null };
}
/** What is searched for a title: without the store's own words, "Borderlands4" as "Borderlands 4" and "NieR:Automata" as "NieR: Automata" (the search reads each as one word). */
export const searchFor = (title) => searchText(storeTitle(title).title).replace(/([a-z]{4})(\d)/gi, '$1 $2').replace(/(\p{L}{4}):(?=\p{L}{3})/gu, '$1: ');
const quote = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
/** What is read of a game that is not in the library. */
const OUTSIDE_FIELDS = 'fields name,url,summary,first_release_date,total_rating,total_rating_count,game_type,game_status.status,parent_game,bundles,remasters,ports,expanded_games,'
  + 'alternative_names.name,release_dates.platform,release_dates.date,platforms.name,platforms.abbreviation,cover.image_id,genres.name,themes.name,game_modes.name,player_perspectives.name,franchises.name,'
  + 'involved_companies.developer,involved_companies.publisher,involved_companies.company.name';
const chunks = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };
const names = (list) => [...new Set((list || []).map((x) => (typeof x === 'object' ? x?.name : null)).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()))];

/** Tags of an IGDB game record: { genre: [...], theme: [...], ... }. */
export function tagsOf(g) {
  const companies = (role) => names((g.involved_companies || []).filter((c) => c && c[role]).map((c) => c.company));
  return {
    genre: names(g.genres), theme: names(g.themes), mode: names(g.game_modes), perspective: names(g.player_perspectives),
    franchise: names([...(g.franchises || []), ...(g.franchise && typeof g.franchise === 'object' ? [g.franchise] : [])]),
    developer: companies('developer'), publisher: companies('publisher'),
    // the engine it runs on, and the platforms it was released on (Legends places a game in its console generation by them)
    engine: names(g.game_engines), platform: names(g.platforms),
  };
}

/**
 * IGDB's times to beat are what players sent in, and a few are nonsense (Fortnite's main story: 3,839
 * hours; Baldur's Gate 3 completed: 5,649). Minutes in, minutes out, the ones that cannot be right left
 * out (null): a main story over 200 hours or well past the game's own "with extras" time, a "with
 * extras" time over 400 hours or over ten times the main story (Grand Theft Auto VI was given 8,165
 * hours, which read as "7.6 years to finish"), and a completion time over ten times the longer of the
 * two (or over 1,000 hours with neither). And one hour or less for the main story and the very same with
 * extras is one player's stand-in, not a length (Forza Horizon 5 was given 1 hour and 1 hour), unless a
 * completion time of the same order says the game is that short. With no main story to hold them to, a
 * story game's other times are left out when its time with extras is over 100 hours (Sonic the Hedgehog 4:
 * Episode I was given 150). story: whether it is one (storyOnly).
 * tidyTimes() puts what was stored before under the same rules (migrations 14 and 22 did for the first).
 */
export function saneTimes({ main = null, extra = null, complete = null, story = false } = {}) {
  let m = main > 0 ? main : null; let e = extra > 0 ? extra : null; let c = complete > 0 ? complete : null;
  if (m && m === e && m <= 60 && !(c && c <= m * 10)) m = e = null;
  if (m && (m > 200 * 60 || (e && m > e * 1.5))) m = null;
  if (e && (e > 400 * 60 || (m && e > m * 10))) e = null;
  if (story && !m && e > 100 * 60) e = c = null;
  const base = Math.max(m || 0, e || 0);
  if (c && (base ? c > base * 10 : c > 1000 * 60)) c = null;
  return { main: m, extra: e, complete: c };
}

// What can honestly take hundreds of hours, or has no end: IGDB's genres and modes
const LONG_GENRES = new Set(['Role-playing (RPG)', 'Strategy', 'Real Time Strategy (RTS)', 'Turn-based strategy (TBS)', 'Simulator', 'Sport', 'Music', 'MOBA', 'Card & Board Game']);
/** Is it a game for one player with a story and no more, by its tags ({ genre: [...], mode: [...] })? Not when they don't say. */
export function storyOnly({ genre = [], mode = [] } = {}) {
  return genre.length > 0 && !genre.some((x) => LONG_GENRES.has(x)) && mode.length > 0 && mode.every((x) => x === 'Single player' || x === 'Co-operative' || x === 'Split screen');
}

/** The times to beat already stored, held to saneTimes(): at every start and after a restore. Returns how many games changed. */
export function tidyTimes(db) {
  const named = db.prepare("SELECT name FROM game_tags WHERE game_id = ? AND kind = ?");
  const tags = (id) => ({ genre: named.all(id, 'genre').map((t) => t.name), mode: named.all(id, 'mode').map((t) => t.name) });
  const wrong = db.prepare(`SELECT game_id, ttb_main main, ttb_extra extra, ttb_complete complete FROM game_meta
    WHERE ttb_main IS NOT NULL OR ttb_extra IS NOT NULL OR ttb_complete IS NOT NULL`).all()
    .map((had) => ({ had, is: saneTimes({ ...had, story: !had.main && had.extra > 100 * 60 && storyOnly(tags(had.game_id)) }) }))
    .filter(({ had, is }) => had.main !== is.main || had.extra !== is.extra || had.complete !== is.complete);
  if (!wrong.length) return 0;
  const set = db.prepare('UPDATE game_meta SET ttb_main = ?, ttb_extra = ?, ttb_complete = ? WHERE game_id = ?');
  tx(db, () => { for (const { had, is } of wrong) set.run(is.main, is.extra, is.complete, had.game_id); });
  return wrong.length;
}

/** Is an IGDB candidate the main game (not a DLC, bundle, episode, mod...)? Field names changed over time. */
const isMain = (c) => {
  const t = c.game_type ?? c.category;
  return t == null || MAIN_TYPES.includes(typeof t === 'object' ? t.id : t);
};

// A title alone names several games: "Whirligig" is a 2016 Steam app and a 1988 Amiga shooter,
// "Battlefield" the Xbox hub of the series and a 1997 online tank game. A candidate must be a game
// a copy owned here can be: released on that platform's own machines (HOME), or on what else its
// library lists (ALSO, from the year it began to), and never from before the platform existed.
const HOME = { steam: /windows|^pc\b|^mac$|linux|^dos$|steam|oculus|meta quest/i, xbox: /xbox/i, psn: /playstation/i, nintendo: /switch/i };
const ALSO = { xbox: [/windows|^pc\b|android|^ios$/i, 2007] }; // Games for Windows Live, then PC and phone games with Xbox achievements
const FIRST_YEAR = { xbox: 2001, psn: 1994, nintendo: 2017 };

/**
 * Can this IGDB game be the copy owned on these platforms (entry platforms: steam, xbox, psn,
 * nintendo, manual...)? Unknown platforms on either side decide nothing: a game logged by hand can
 * be on any machine, and a candidate that lists no platform is only held to the year.
 */
export function fits(c, platforms = []) {
  const families = [...new Set(platforms)].filter(Boolean);
  if (!families.length || families.some((f) => !HOME[f] && !Object.hasOwn(CONSOLE_IDS, f))) return true;
  const ids = (c.platforms || []).map((p) => (p && typeof p === 'object' ? p.id : p)).filter(Number.isInteger);
  const names = (c.platforms || []).map((p) => (typeof p === 'object' ? p?.name || p?.abbreviation : typeof p === 'string' ? p : null)).filter(Boolean);
  const listed = (c.platforms || []).length > 0;
  if (families.some((f) => { const holds = consoleHolds(f); return holds && ids.some((id) => holds.has(id)); })) return true;
  if (families.every((f) => !HOME[f])) return !ids.length; // (its console is known, and is not among the game's)
  if (listed && !names.length) return true; // only ids came back: nothing to read
  const date = Number(c.first_release_date) > 0 ? Number(c.first_release_date) * 1000 : Number(c.release_date) > 0 ? Number(c.release_date) : null;
  const year = date ? new Date(date).getUTCFullYear() : null;
  return families.some((f) => {
    if (!HOME[f]) return false;
    if (names.some((n) => HOME[f].test(n))) return true;
    if (ALSO[f] && names.some((n) => ALSO[f][0].test(n))) return year == null || year >= ALSO[f][1];
    return !names.length && (year == null || year >= (FIRST_YEAR[f] || 0));
  });
}

// What an Xbox copy says of itself: the machines its title runs on (the account lists them) and when it
// was last played. Between games of one name they decide: "Destroy All Humans!" on an Xbox One is the
// 2020 game, "UNO" on an Xbox 360 the one of 2006.
const MACHINE_IDS = { __proto__: null, 11: 'xbox', 12: 'x360', 49: 'modern', 169: 'modern', 6: 'pc' };
const MACHINE_NAMES = [[/^xbox (?:one|series)/i, 'modern'], [/^xbox 360$/i, 'x360'], [/^xbox$/i, 'xbox'], [/^pc\b|windows/i, 'pc']];
const DEVICE = { __proto__: null, Xbox360: 'x360', XboxOne: 'modern', XboxSeries: 'modern', PC: 'pc', Win32: 'pc' };
// (a preview or an early access version is played before the game is out, by years at times)
const EARLY = 5 * 365 * DAY;
/** The machines an IGDB game came out on, as far as an Xbox copy cares: a Set, empty when it lists none. */
const machinesOf = (c) => new Set((c.platforms || []).map((p) => {
  const id = p && typeof p === 'object' ? p.id : p;
  if (Object.hasOwn(MACHINE_IDS, id)) return MACHINE_IDS[id];
  const name = p && typeof p === 'object' ? p.name || p.abbreviation : typeof p === 'string' ? p : null;
  return name ? MACHINE_NAMES.find(([re]) => re.test(name))?.[1] || 'other' : Number.isInteger(id) ? 'other' : null;
}).filter(Boolean));
/**
 * What is known of a game's Xbox copies: { on (the machines, null when not told), alone (no other
 * platform has a copy), playedBy (the earliest "last played", ms, or null) }.
 */
export function xboxCopy({ devices = [], platforms = [], playedBy = null } = {}) {
  const on = new Set(devices.map((d) => DEVICE[d]).filter(Boolean));
  return { on: on.size ? on : null, alone: platforms.length > 0 && platforms.every((p) => p === 'xbox'), playedBy: playedBy || null };
}
/** Is this game on none of the machines the copy runs on? (Nothing known on either side: no.) */
export function offMachine(c, copy) {
  if (!copy?.on) return false;
  const has = machinesOf(c);
  if (!has.size) return false;
  // a copy for the consoles is a console game, whatever else runs it; an original Xbox game plays on a 360
  const wants = [...copy.on].filter((m) => m !== 'pc');
  return !(wants.length ? wants : ['pc']).some((m) => has.has(m) || (m === 'x360' && has.has('xbox')));
}
/**
 * Does the copy rule this game out? It came out years after the copy was last played; the copy is an
 * Xbox 360 title alone and the game was never on one; or the copy is for the Xbox One and later, and the
 * game is older than those and never came to them (the "Call of Duty" app is not the game of 2003).
 */
export function ruledOut(c, copy) {
  if (!copy) return false;
  const out = Number(c.first_release_date) > 0 ? Number(c.first_release_date) * 1000 : Number(c.release_date) > 0 ? Number(c.release_date) : null;
  if (out && copy.playedBy && out > copy.playedBy + EARLY) return true;
  if (!offMachine(c, copy)) return false;
  if (copy.on.has('x360')) return copy.alone && !copy.on.has('modern') && !copy.on.has('pc');
  return copy.on.has('modern') && out != null && new Date(out).getUTCFullYear() < 2013;
}

// Titles a store lists under a name no rule reads, with the id of the game at IGDB: words left out of the
// middle ("Geometry Wars Evolved" is Geometry Wars: Retro Evolved), or a year and "Arcade" that say which
// of several games of the name it is.
const KNOWN_TITLES = {
  xbox: {
    'Geometry Wars Evolved': 15756,
    'METAL GEAR SOLID HD: 2 & 3': 136811,
    'TMNT 1989 Arcade': 3815,
    'Teenage Mutant Ninja Turtles: 1989 Classic Arcade': 3815,
    'Sonic The Hedgehog (Arcade)': 3192,
    'Penny Arcade Adventures: Episode 1': 14979,
    'STAR WARS KOTOR': 116,
    "D4: Dark Dreams Don't Die": 4758,
    'Elite Dangerous Core': 2955,
  },
  psn: { 'Moss VR': 37095 },
};
const KNOWN = Object.fromEntries(Object.entries(KNOWN_TITLES).map(([p, list]) => [p, new Map(Object.entries(list).map(([t, id]) => [normalizeTitle(t), id]))]));
/** The IGDB id of a store's title no rule reads, or null: only when every copy is that store's. */
export function knownTitle(title, platforms = []) {
  const [store] = platforms;
  return store && Object.hasOwn(KNOWN, store) && platforms.every((p) => p === store) ? KNOWN[store].get(normalizeTitle(title)) ?? null : null;
}

/**
 * The best IGDB candidate for a title, or null when none is safely the same game: the name (or
 * an alternative name) must equal the title once normalized. Ties prefer main games, the
 * platforms the game is owned on here, and more ratings.
 */
// a lighter normalization that keeps edition words ("Legendary Edition", "Definitive Edition"):
// among candidates that are the same title once normalized, the one named exactly like it wins
const light = (s) => String(s || '').toLowerCase().replace(/[™®©℠]/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export function pickMatch(title, candidates, platforms = [], { year = null, copy = null } = {}) {
  const want = normalizeTitle(title);
  if (!want) return null;
  const yearOf = (c) => (c.first_release_date > 0 ? new Date(c.first_release_date * 1000).getUTCFullYear() : null);
  const exactName = light(title);
  const wantedPlatforms = new Set(platforms.flatMap((p) => PLATFORM_IDS[p] || CONSOLE_IDS[p] || []));
  let best = null;
  for (const c of candidates || []) {
    if (!c?.id || !c.name) continue;
    const exact = normalizeTitle(c.name) === want;
    const alt = !exact && (c.alternative_names || []).some((a) => normalizeTitle(a?.name) === want);
    if (!exact && !alt) continue;
    if (!fits(c, platforms) || ruledOut(c, copy)) continue;
    const plats = (c.platforms || []).map((p) => (typeof p === 'object' ? p.id : p));
    const named = light(c.name) === exactName || (c.alternative_names || []).some((a) => light(a?.name) === exactName);
    // a year in the store's title ("Resident Evil 4 (2005)") says which of two games of one name it is
    const score = (year != null && yearOf(c) === year ? 6 : 0) + (exact ? 4 : 2) + (named ? 3 : 0) + (isMain(c) ? 3 : 0) + (plats.some((p) => wantedPlatforms.has(p)) && !offMachine(c, copy) ? 2 : 0) + Math.min(1, Math.log10(1 + (c.total_rating_count || c.rating_count || 0)) / 3);
    if (!best || score > best.score) best = { c, score };
  }
  return best ? best.c : null;
}

/** The match for a store's title: by the title as it is, else without the store's own words (and "Borderlands4" as "Borderlands 4"). */
export function matchTitle(title, candidates, platforms = [], copy = null) {
  const direct = pickMatch(title, candidates, platforms, { copy });
  if (direct) return direct;
  const st = storeTitle(title);
  const spaced = st.title.replace(/([a-z]{4})(\d)/gi, '$1 $2');
  if (st.title === String(title || '').trim() && spaced === st.title) return null;
  return pickMatch(st.title, candidates, platforms, { year: st.year, copy }) || (spaced !== st.title ? pickMatch(spaced, candidates, platforms, { year: st.year, copy }) : null);
}

// ---------------------------------------------------------------- short names
// An Xbox 360 title's name is often not the game's: the subtitle is left off ("Enslaved", "The
// Bureau"), the series is ("Modern Warfare 2", "The Stick of Truth"), words are run together
// ("SplinterCellConviction") or cut to their initials ("Castlevania LoS", "Viva Piñata: TIP",
// "DR2: CASE ZERO", "Call of Duty: WaW"). No search finds a game by those, and no name equals them.
// (I, V and X are also letters: "Mega Man X" is not "Mega Man 10")
const ROMAN = { ii: 2, iii: 3, iv: 4, vi: 6, vii: 7, viii: 8, ix: 9 };
const numberOf = (w) => (/^\d+$/.test(w) ? Number(w) : ROMAN[w] ?? null);
const plain = (s) => String(s || '').replace(/[™®©℠]/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
/** "SplinterCellConviction" as "Splinter Cell Conviction": only a title of one long word with capitals inside it. */
export const unrun = (title) => {
  const t = String(title || '').trim();
  return /^\S{10,}$/.test(t) && /[a-z][A-Z]/.test(t) ? t.replace(/([a-z])([A-Z])/g, '$1 $2') : t;
};
// The words of a name: { w (lower case), cut (written with a full stop: "Ult."), caps (two capitals
// or more: it can be initials, which "Me" and "It" are not), own ("Clancy's"), end (a colon or a
// dash follows: the name's own break) }
function wordsOf(name) {
  const out = [];
  for (const part of plain(unrun(name)).split(/:\s*|\s+[-–—]\s+/)) {
    const before = out.length;
    for (const raw of part.split(/[^\p{L}\p{N}.'’]+/u)) {
      const w = raw.toLowerCase().replace(/['’.]/g, '');
      if (w) out.push({ w, cut: /\.$/.test(raw) && w.length >= 2, caps: (raw.match(/\p{Lu}/gu) || []).length >= 2, own: /['’]s$/i.test(raw), end: false });
    }
    if (out.length > before) out.at(-1).end = true;
  }
  return out;
}
// Where the title's words from i on can end in the name's words from j on: a word is itself (or the
// same number: II, 2), the start of one when written with a full stop, or the initials of the next
// few (and a number after them: DR2). real: whether a whole word has stood for itself so far.
function ends(T, i, N, j, real, out) {
  if (i === T.length) { if (real) out.add(j); return out; }
  const t = T[i];
  const n = N[j];
  if (!n) return out;
  const same = t.w === n.w || (numberOf(t.w) != null && numberOf(t.w) === numberOf(n.w));
  if (same) ends(T, i + 1, N, j + 1, real || (t.w.length >= 3 && numberOf(t.w) == null), out);
  else if (t.cut && n.w.startsWith(t.w)) ends(T, i + 1, N, j + 1, real, out);
  const short = t.caps && numberOf(t.w) == null ? t.w.match(/^([a-z]{2,6})(\d*)$/) : null;
  if (short && !same) {
    const [, letters, digits] = short;
    let k = 0;
    while (k < letters.length && N[j + k] && N[j + k].w[0] === letters[k]) k++;
    if (k === letters.length && (!digits || (N[j + k] && numberOf(N[j + k].w) === Number(digits)))) ends(T, i + 1, N, j + k + (digits ? 1 : 0), real, out);
  }
  return out;
}
/**
 * Is `title` a short way of writing `name`? 'whole' (every word of the name is in it, some as
 * initials), 'part' (the name without its subtitle, or without the series it opens with: what comes
 * before a colon or dash, or a maker's name: "Tom Clancy's"), or null.
 */
export function shortFor(title, name) {
  const T = wordsOf(title);
  const N = wordsOf(name);
  if (!T.length || !N.length || T.length > 12 || N.length > 24) return null;
  if (ends(T, 0, N, 0, false, new Set()).has(N.length)) return 'whole';
  if (T.reduce((a, t) => a + t.w.length, 0) < 5) return null;
  for (const e of ends(T, 0, N, 0, false, new Set())) if (e < N.length && N[e - 1].end) return 'part';
  for (let s = 1; s < N.length; s++) {
    if (!(N[s - 1].end || (s >= 2 && N[s - 1].own))) continue;
    if (ends(T, 0, N, s, false, new Set()).has(N.length)) return 'part';
  }
  return null;
}

/**
 * The game an Xbox 360 title's short name stands for, among candidates: a main game released on
 * the Xbox 360 whose name the title is a short way of writing, and the only such game (the whole
 * name first, then a part of it). Two games it could be is no match.
 */
export function matchShort(title, candidates) {
  const on360 = (c) => (c.platforms || []).some((p) => (typeof p === 'object' ? p?.id === X360 || /xbox 360|^x360$/i.test(p?.name || p?.abbreviation || '') : p === X360));
  const tiers = { whole: new Map(), part: new Map() };
  for (const c of candidates || []) {
    if (!c?.id || !c.name || !isMain(c) || !on360(c)) continue;
    const how = [c.name, ...(c.alternative_names || []).map((a) => a?.name)].map((n) => shortFor(title, n)).reduce((a, h) => (a === 'whole' || h === 'whole' ? 'whole' : a || h), null);
    if (!how) continue;
    const key = normalizeTitle(c.name);
    const had = tiers[how].get(key);
    if (!had || (c.total_rating_count || c.rating_count || 0) > (had.total_rating_count || had.rating_count || 0)) tiers[how].set(key, c);
  }
  for (const tier of [tiers.whole, tiers.part]) {
    if (tier.size === 1) return [...tier.values()][0];
    if (tier.size > 1) return null;
  }
  return null;
}

// What a store puts around a game's name and IGDB leaves off: a publisher's label ("EA SPORTS FIFA
// 16" is "FIFA 16"), a maker's name ("Tom Clancy's Rainbow Six Siege" is now "Rainbow Six Siege"),
// the half of a game a title stands for ("Crackdown 3: Campaign"), an edition ("Chernobylite
// Complete Edition"), "Console", words in brackets, a subtitle of the store's own ("Fibbage: The
// Hilarious Bluffing Party Game" is "Fibbage"). Many games keep theirs ("EA Sports FC 24", "Sid
// Meier's Civilization VI", "Mass Effect Legendary Edition", "Halo: Reach"), so these are tried
// only once the title as it is has found no match, and taken only when one game has that name.
const AROUND = [/^EA SPORTS\s+/i, /^\p{L}+ \p{L}+['’]s\s+/u, /\s*[-–—:]\s*campaign$/i,
  /\s*[-–—:]?\s*(?:complete|definitive|deluxe|gold|ultimate|enhanced|premium|special|anniversary|game of the year|goty)\s+edition$/i,
  /\s+console(?:\s+edition)?$/i, /\s*\([^()]*\)\s*$/, /\s*:\s+.*$/];
// A demo, beta or test build is not the game: its title is never read as the game's with a label
const TRIAL = /\b(?:beta|demo|alpha|trial|test|tech test|preview|insider|playtest|lite)\b/i;
// Letters of another alphabet that look like these: a store's title now and then has one ("Epiс")
const LOOKALIKE = { а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', і: 'i', ј: 'j', ѕ: 's', А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X' };
const latin = (title) => {
  const t = String(title || '');
  const odd = [...t].filter((ch) => Object.hasOwn(LOOKALIKE, ch)).length;
  // (only a stray letter or two in a Latin title: a title in that alphabet is left as it is)
  return odd && odd <= 2 && (t.match(/[a-z]/gi) || []).length >= 4 * odd ? [...t].map((ch) => LOOKALIKE[ch] ?? ch).join('') : t;
};
/** The title without what a store puts around the name, when that leaves a name: a list, mostly empty. */
export function withoutLabels(title) {
  const t = String(title || '').trim();
  if (TRIAL.test(t)) return [];
  const plainer = latin(t);
  return [...new Set([plainer, ...AROUND.map((re) => plainer.replace(re, '').trim())])]
    .filter((x) => x !== t && x.replace(/[^\p{L}\p{N}]/gu, '').length >= 4);
}
// A title that is a game's first episode: the game's own name, then the episode
const FIRST_EPISODE = /^(.+?)\s*[-–—:(]+\s*Episode (?:1|One|I)\b/i;
/** The one candidate with exactly this name that the copy can be; none when two games have it. */
export function onlyNamed(name, candidates, platforms = [], copy = null) {
  const want = normalizeTitle(name);
  let same = (candidates || []).filter((c) => c?.id && c.name && normalizeTitle(c.name) === want && isMain(c) && fits(c, platforms) && !ruledOut(c, copy));
  // (IGDB lists "FIFA 16" twice: for the Xbox 360, and for the Xbox One)
  if (same.length > 1 && same.some((c) => !offMachine(c, copy))) same = same.filter((c) => !offMachine(c, copy));
  return want && new Set(same.map((c) => c.id)).size === 1 ? same[0] : null;
}
/**
 * What to search for the game an Xbox 360 short name stands for, after the title itself: without
 * its cut words ("Marvel Ult. Alliance 2": the search knows no "Ult."), without its last word and
 * without its first (the one that is initials: "Castlevania LoS", "COD: Black Ops II").
 */
export function shortSearches(title) {
  const words = searchText(title).split(/\s+/).filter(Boolean);
  if (words.length < 2) return [];
  const uncut = words.filter((w) => !/\p{L}\.$/u.test(w));
  return [...new Set([uncut.length < words.length ? uncut.join(' ') : null, words.slice(0, -1).join(' '), words.slice(1).join(' ')])]
    .filter((q) => q && q.replace(/[^\p{L}\p{N}]/gu, '').length >= 4);
}

// Only facts that determine the edition belong here. Time played, ratings
// and personal notes can change independently during a network request.
const MATCH_FIELDS = `g.id, g.title, g.created_at, m.igdb_id, m.matched_by, m.locked,
  (SELECT json_group_array(json_array(id, account_id, platform, ext_id, first_seen_at, system))
    FROM (SELECT id, account_id, platform, ext_id, first_seen_at,
      CASE WHEN json_valid(meta) THEN json_extract(meta, '$.played_on') END AS system
      FROM entries WHERE game_id = g.id ORDER BY id)) AS copies`;
const matchKey = g => JSON.stringify([g.id, g.title, g.created_at, g.igdb_id, g.matched_by, g.locked, g.copies]);
const MATCH_SELECT = `SELECT ${MATCH_FIELDS} FROM games g LEFT JOIN game_meta m ON m.game_id = g.id WHERE g.id = ?`;

// The machines of a game's Xbox copies, and the earliest date one of them was last played (as the account
// tells it: not an import's or an assumed one, nor the date of an Xbox 360 whose clock was never set)
const XBOX_FACTS = `(SELECT json_group_array(d.value) FROM entries e, json_each(CASE WHEN json_valid(e.meta) THEN CASE WHEN json_type(e.meta, '$.devices') = 'array' THEN json_extract(e.meta, '$.devices') ELSE '[]' END ELSE '[]' END) d
          WHERE e.game_id = g.id AND e.platform = 'xbox') xbox_devices,
        (SELECT MIN(e.last_played_at) FROM entries e WHERE e.game_id = g.id AND e.platform = 'xbox' AND e.last_played_at >= ${Date.UTC(2006, 0, 1)}
          AND e.ext_id NOT LIKE 'import:%' AND e.ext_id NOT LIKE 'assumed:%') xbox_played`;
const withCopy = (g) => ({ ...g, copy: g.platforms.includes('xbox') ? xboxCopy({ devices: [...JSON.parse(g.xbox_devices || '[]'), ...(g.x360 ? ['Xbox360'] : [])], platforms: g.platforms, playedBy: g.xbox_played }) : null });

export function matchVersion(db, id) {
  const row = db.prepare(MATCH_SELECT).get(id);
  return row ? createHash('sha256').update(matchKey(row)).digest('hex') : null;
}

/**
 * The platforms a game's copies are on, for matching: a copy that names its console counts as that
 * console, whatever holds it (a game added by hand, RetroAchievements), and then says more than a copy
 * that names none.
 */
export function copyPlatforms(copies, devices = []) {
  const named = devices.map(consoleKey).filter((k) => k && Object.hasOwn(CONSOLE_IDS, k));
  const all = copies.map(([, , platform, , , system]) => {
    const key = system ? consoleKey(system) : null;
    return key && Object.hasOwn(CONSOLE_IDS, key) ? key : platform;
  });
  const known = [...new Set([...named, ...all])].filter(Boolean);
  const sure = known.filter((p) => Object.hasOwn(CONSOLE_IDS, p) || HOME[p]);
  return sure.length && known.every((p) => sure.includes(p) || ['manual', 'import', 'custom', 'retroachievements', 'romm'].includes(p)) ? sure : known;
}

const TITLE_WORDS = /^(?:quest|odyssey|pico|lynx|jaguar|spectrum|supervision|gen|nomad|windows|computer|phone|android)\b/i;
/**
 * A console typed with a title in a search: "super metroid snes", "Sonic on Genesis", "Pitfall (Atari
 * 2600)": { title, key }, or null. A number alone is the title's ("Super Mario 64").
 */
export function consoleInSearch(text) {
  const t = String(text || '').trim();
  const inBrackets = /^(.+?)\s*\(([^()]+)\)$/.exec(t);
  if (inBrackets) { const key = consoleKey(inBrackets[2]); return key && Object.hasOwn(CONSOLE_IDS, key) ? { title: inBrackets[1], key } : null; }
  const words = t.split(/\s+/);
  for (let n = Math.min(4, words.length - 1); n >= 1; n--) {
    const tail = words.slice(-n).join(' ');
    if (/^[\d\s]+$/.test(tail)) continue;
    // (words of titles too: Dragon Quest, Super Mario Odyssey. "on" or "for" before them says a console)
    if (TITLE_WORDS.test(tail) && !/^(?:on|for|the|my)$/i.test(words[words.length - n - 1])) continue;
    const key = consoleKey(tail);
    if (!key || !Object.hasOwn(CONSOLE_IDS, key)) continue;
    const title = words.slice(0, -n).join(' ').replace(/\s+(?:for|on)(?:\s+(?:the|my|an?))?$/i, '').trim();
    return title.length >= 2 ? { title, key } : null;
  }
  return null;
}

// IGDB's short names of older machines are no names people use ("Atari2600", "SFAM", "Genesis/MegaDrive"):
// Vestigo's own are shown. The newer ones' (PS2, X360) stay.
const OWN_NAMES = new Set(['nes', 'snes', 'genesis', 'sms', 'saturn', 'atari2600', ...MORE_CONSOLES.map((c) => c.key)]);
const OLD_IDS = ['n64', 'gb', 'gbc', 'ps1', 'dreamcast', ...OWN_NAMES].flatMap((k) => CONSOLE_IDS[k]);
const platformName = (p) => (OWN_NAMES.has(KEY_OF_ID.get(p.id)) ? PLAYED_ON[KEY_OF_ID.get(p.id)] : p.abbreviation || p.name);

export class Igdb {
  /** opts.api / opts.tokenUrl: other endpoints (tests); opts.spacing: ms between requests. */
  constructor({ db, settings, log, api = API, tokenUrl = TOKEN_URL, spacing = 320, wikidata = new Wikidata() } = {}) {
    this.wikidata = wikidata;
    this.db = db;
    this.settings = settings;
    this.log = log;
    this.api = api;
    this.tokenUrl = tokenUrl;
    this.gap = spacer(spacing);
    this.state = { running: false, phase: null, done: 0, total: 0, started_at: null, last_run_at: null, last_error: null, last_counts: null };
  }

  creds() {
    const id = env('IGDB_CLIENT_ID') || this.settings.get('igdb_client_id') || '';
    const secret = env('IGDB_CLIENT_SECRET') || this.settings.get('igdb_client_secret') || '';
    return { id: String(id).trim(), secret: String(secret).trim(), fromEnv: !!env('IGDB_CLIENT_ID') };
  }

  configured() { const c = this.creds(); return !!(c.id && c.secret) && this.settings.get('igdb_enabled') !== false; }

  /** An app access token (client credentials), kept until a day before it expires. */
  async token(force = false) {
    const { id, secret } = this.creds();
    if (!id || !secret) throw new ProviderError('IGDB is not set up: add a Twitch client id and secret', { auth: true });
    const kept = this.settings.get('igdb_token');
    // renewed a day before it expires, or a tenth of its life for short-lived ones (a 401 renews it anyway)
    if (!force && kept?.access_token && kept.client_id === id && kept.expires_at - Date.now() > Math.min(DAY, Math.max(60_000, (kept.expires_at - (kept.issued_at || kept.expires_at - DAY)) / 10))) return kept.access_token;
    const r = await this.askToken(id, secret);
    this.settings.set({ igdb_token: { access_token: r.access_token, client_id: id, issued_at: Date.now(), expires_at: Date.now() + (Number(r.expires_in) || 3600) * 1000 } });
    return r.access_token;
  }

  /** A token from Twitch for these details. Nothing is saved. */
  async askToken(id, secret) {
    const u = new URL(this.tokenUrl);
    u.searchParams.set('client_id', id); u.searchParams.set('client_secret', secret); u.searchParams.set('grant_type', 'client_credentials');
    let r;
    try { r = await httpJson(u.toString(), { method: 'POST' }, { retries: 1 }); } catch (err) {
      if (err.status === 400 || err.status === 401 || err.status === 403) throw new ProviderError('Twitch refused the IGDB client id / secret: check them at dev.twitch.tv/console/apps', { status: err.status, auth: true });
      throw err;
    }
    if (!r?.access_token) throw new ProviderError('Twitch returned no access token for IGDB', { auth: true });
    return r;
  }

  /** Try a client id and secret before they are saved (the saved secret for the saved id when none is given). */
  async tryDetails(id, secret) {
    const saved = this.creds();
    const key = secret || (id === saved.id ? saved.secret : '');
    if (!id || !key) throw new ProviderError('Add a Twitch client id and secret', { auth: true });
    const { access_token: token } = await this.askToken(id, key);
    await this.gap();
    await httpJson(`${this.api}/games`, { method: 'POST', headers: { 'Client-ID': id, Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'text/plain' }, body: 'fields name; limit 1;' }, { retries: 2, maxRetryWaitS: 10 });
  }

  /** POST an Apicalypse query to an IGDB endpoint; a rejected token is renewed once. */
  async query(endpoint, body, { again = true } = {}) {
    await this.gap();
    const tok = await this.token();
    try {
      return await httpJson(`${this.api}/${endpoint}`, { method: 'POST', headers: { 'Client-ID': this.creds().id, Authorization: `Bearer ${tok}`, Accept: 'application/json', 'Content-Type': 'text/plain' }, body }, { retries: 2, maxRetryWaitS: 10 });
    } catch (err) {
      if (again && (err.status === 401 || err.status === 403)) { await this.token(true); return this.query(endpoint, body, { again: false }); }
      throw err;
    }
  }

  /**
   * Search titles, one request each (IGDB's documented form; a search inside a multiquery is not
   * applied, so every title came back unmatched): Map(key -> candidates).
   */
  async search(items) {
    const out = new Map();
    for (const x of items) {
      const q = searchFor(x.title);
      out.set(x.key, q ? (await this.query('games', `${SEARCH_FIELDS}; search ${quote(q)}; limit 10;`)) || [] : []);
    }
    return out;
  }

  /**
   * A second search for a title the first found no match for, among main games only and, when
   * known, on the platforms the game is owned on. IGDB's search ranks a game's seasons, bundles
   * and add-ons above it: "For Honor" came back as ten of its seasons, "Assassin's Creed" as ten
   * other games of the series. An IGDB that refuses the query (400) has found nothing.
   */
  async searchMain(text, platforms = []) {
    const q = searchText(text);
    if (!q) return [];
    const ids = [...new Set(platforms)].sort((a, b) => a - b);
    try {
      return (await this.query('games', `${SEARCH_FIELDS}; search ${quote(q)}; where game_type = (${MAIN_TYPES.join(',')}) & version_parent = null${ids.length ? ` & platforms = (${ids.join(',')})` : ''}; limit ${DEEP_LIMIT};`)) || [];
    } catch (err) {
      if (err.status !== 400) throw err;
      return [];
    }
  }

  /** Games of exactly this name, whatever its case: the search answers nothing for a name of a common word ("Below"). */
  async byExactName(name) {
    const q = searchText(name);
    if (!q) return [];
    try {
      return (await this.query('games', `${SEARCH_FIELDS}; where name ~ ${quote(q)}; limit ${DEEP_LIMIT};`)) || [];
    } catch (err) {
      if (err.status !== 400) throw err;
      return [];
    }
  }

  /** IGDB's ids of the platforms a game's copies are on, to narrow a search by; none when one is not known. */
  searchedOn(platforms = []) {
    const idsOf = (f) => SEARCH_IDS[f] || CONSOLE_IDS[f];
    const families = [...new Set(platforms)];
    return families.length && families.every(idsOf) ? families.flatMap(idsOf) : [];
  }

  /**
   * A match of the plain search that may not be the best: an edition, a bundle or another name of the
   * game, or a game that never came to the copy's own machine. Main games of the name are searched too,
   * and the best of both is taken: at the least what was found already.
   */
  async matchSurer(g, found, candidates) {
    if (isMain(found) && normalizeTitle(found.name) === normalizeTitle(g.title) && !offMachine(found, g.copy)) return found;
    const more = await this.searchMain(searchFor(g.title), this.searchedOn(g.platforms));
    const best = matchTitle(g.title, [...candidates, ...more], g.platforms, g.copy) || found;
    return (!isMain(best) && await this.seasonOf(g, [...candidates, ...more])) || best;
  }

  /**
   * The whole game a store lists by its first episode, or null. "Tales from the Borderlands - Episode 1:
   * Zer0 Sum" is what the other four are added to: its hours and achievements are the season's.
   */
  async seasonOf(g, candidates) {
    const name = String(g.title || '').match(FIRST_EPISODE)?.[1];
    if (!name) return null;
    const known = onlyNamed(name, candidates, g.platforms, g.copy);
    return known || onlyNamed(name, await this.searchMain(searchFor(name), this.searchedOn(g.platforms)), g.platforms, g.copy);
  }

  /**
   * The match for a game the plain search found none for: { match, candidates (what was read, for
   * diagnostics) }. Among main games of its platforms by the same rules, as it is and then without
   * a store's label around it; then, for an Xbox 360 title, as a short name among Xbox 360 games.
   */
  async matchDeeper(g) {
    const platforms = g.platforms || [];
    const where = this.searchedOn(platforms);
    const title = unrun(storeTitle(g.title).title);
    const pool = await this.searchMain(searchFor(title), where);
    if (!pool.length) pool.push(...await this.byExactName(title));
    let strict = matchTitle(g.title, pool, platforms, g.copy) || (title !== g.title ? matchTitle(title, pool, platforms, g.copy) : null);
    // an Xbox 360 title's short name is read first, whole: with part of it dropped as a label,
    // "Viva Piñata: TIP" was the first Viva Piñata and not Trouble in Paradise
    if (!strict && g.x360) {
      const seen = new Set(pool.map((c) => c.id));
      const tries = shortSearches(title);
      for (let i = 0; !strict; i++) {
        strict = matchShort(title, pool.filter((c) => !ruledOut(c, g.copy)));
        if (strict || i >= tries.length) break;
        for (const c of await this.searchMain(tries[i], [X360])) if (!seen.has(c.id)) { seen.add(c.id); pool.push(c); }
      }
    }
    for (const bare of strict ? [] : withoutLabels(title)) {
      const found = await this.searchMain(searchFor(bare), where);
      pool.push(...found);
      strict = onlyNamed(bare, found, platforms, g.copy);
      if (strict) break;
    }
    return { match: strict, candidates: pool };
  }

  /**
   * The match for a game no search here found, through Wikidata's link to its IGDB page: by its Steam
   * app id, else by a name it has in some language, and only where one game alone has that name and
   * fits the copy: { match, how }, or null.
   */
  async matchWikidata(g) {
    const platforms = String(g.platforms || '').split(',').filter(Boolean);
    const read = async (slugs) => (slugs.length ? (await this.query('games', `${SEARCH_FIELDS}; where slug = (${slugs.slice(0, 20).map(quote).join(',')}); limit 20;`)) || [] : [])
      .filter((c) => slugs.includes(c.slug) && fits(c, platforms) && !ruledOut(c, g.copy)).sort((a, b) => Number(isMain(b)) - Number(isMain(a)));
    if (g.steam_appid) {
      const [match] = await read(await this.wikidata.bySteam(g.steam_appid));
      if (match) return { match, how: 'steam' };
    }
    const title = storeTitle(g.title).title;
    const games = [];
    for (const slugs of await this.wikidata.byName(title)) { const [c] = await read(slugs); if (c) games.push(c); }
    return new Set(games.map((c) => c.id)).size === 1 ? { match: games[0], how: 'title' } : null;
  }

  /** IGDB games for Steam app ids: Map(appid -> igdb game id). */
  async bySteam(appids) {
    const out = new Map();
    for (const part of chunks(appids, IDS_PER_REQUEST)) {
      const rows = await this.query('external_games', `fields *; where uid = (${part.map(quote).join(',')}); limit 500;`);
      for (const x of rows || []) {
        const src = x.external_game_source ?? x.category;
        if ((typeof src === 'object' ? src?.id : src) !== 1 || !x.game) continue; // 1 = Steam
        out.set(String(x.uid), typeof x.game === 'object' ? x.game.id : x.game);
      }
    }
    return out;
  }


  // Browse one platform at a time. Search results are already ranked by IGDB.
  // The platform-specific year is checked again after expansion since a game can
  // have other release dates on other systems. Never send library contents.
  async browseReleases({ ids, query, year, page, size }) {
    const where = [`platforms = (${ids.join(',')})`, 'game_type = (0,4,8,9,10,11)', 'version_parent = null'];
    if (year) where.push(`release_dates.y = ${year}`);
    if (!query) where.push('total_rating_count != null');
    const body = [
      'fields name,slug,url,first_release_date,total_rating,total_rating_count,genres.name,cover.image_id,alternative_names.name,release_dates.platform,release_dates.y,release_dates.date,release_dates.date_format.format,release_dates.release_region.region,artworks.image_id,screenshots.image_id,platforms.name,involved_companies.company.name,involved_companies.developer,involved_companies.publisher,themes.name,game_modes.name,player_perspectives.name,franchises.name,game_engines.name;',
      query ? `search ${quote(query)};` : 'sort total_rating_count desc;',
      `where ${where.join(' & ')}; limit ${size}; offset ${page * size};`
    ].join(' ');
    const games = await this.query('games', body);
    if (!Array.isArray(games)) throw new Error('IGDB did not return a list of games.');
    const byId = new Map(games.filter(g => Number.isSafeInteger(g?.id) && g.id > 0).map(g => [g.id, g]));
    if (byId.size) {
      try {
        const times = await this.query('game_time_to_beats', `fields game_id,hastily,normally,completely; where game_id = (${[...byId.keys()].join(',')}); limit 500;`);
        for (const t of times || []) {
          const g = byId.get(t.game_id?.id ?? t.game_id);
          if (g) g.ttb = t;
        }
      } catch { /* Timing data is optional. Keep the releases even when this request fails. */ }
    }
    return games;
  }

  /**
   * Well-known games on these platforms, for picks from outside the library (suggest-outside.js): the best
   * rated and the ones most people rated, some 1,500 in three requests. Main games only, no editions. Only
   * platform ids are sent, nothing about the library.
   */
  async wellKnown(platforms) {
    const ask = (sort, offset) => this.query('games', `${OUTSIDE_FIELDS}; where platforms = (${platforms.join(',')}) & game_type = (0,4,8,9,10,11) & version_parent = null`
      + ` & total_rating != null & total_rating_count >= 20 & first_release_date != null; sort ${sort} desc; limit 500; offset ${offset};`);
    const lists = await Promise.all([ask('total_rating', 0), ask('total_rating', 500), ask('total_rating_count', 0)]);
    if (!lists.every(Array.isArray)) throw new ProviderError('IGDB did not return a list of games');
    return [...new Map(lists.flat().filter((g) => Number.isSafeInteger(g?.id) && typeof g.name === 'string' && g.name.trim()).map((g) => [g.id, g])).values()];
  }

  /**
   * Games of all IGDB knows on these platforms that fit some words, the most rated first, 500 at most and
   * from 5 ratings. groups: [[genre, theme, mode or perspective]] (one of each), from, to: years, terms: words
   * in the name or summary.
   */
  async matching(platforms, { groups = [], from = null, to = null, terms = [] }) {
    const any = (names) => { const list = `(${names.map(quote).join(',')})`; return `(${['genres', 'themes', 'game_modes', 'player_perspectives'].map((f) => `${f}.name = ${list}`).join(' | ')})`; };
    const first = (year) => Math.floor(Date.UTC(year, 0, 1) / 1000);
    const where = [`platforms = (${platforms.join(',')})`, 'game_type = (0,4,8,9,10,11)', 'version_parent = null', 'total_rating != null', 'total_rating_count >= 5', 'first_release_date != null',
      ...(from ? [`first_release_date >= ${first(from)}`] : []), ...(to ? [`first_release_date < ${first(to + 1)}`] : []),
      ...groups.map(any), ...terms.map((t) => `(name ~ *${quote(t)}* | summary ~ *${quote(t)}*)`)];
    const list = await this.query('games', `${OUTSIDE_FIELDS}; where ${where.join(' & ')}; sort total_rating_count desc; limit 500;`);
    if (!Array.isArray(list)) throw new ProviderError('IGDB did not return a list of games');
    return list.filter((g) => Number.isSafeInteger(g?.id) && typeof g.name === 'string' && g.name.trim());
  }

  /** IGDB's typical times for these games, in minutes: Map(id -> main story), or null when it did not answer. */
  async mainStories(ids) {
    const out = new Map();
    if (!ids.length) return out;
    try {
      for (const part of chunks(ids, 500)) for (const t of await this.query('game_time_to_beats', `fields game_id,hastily,normally,completely; where game_id = (${part.join(',')}); limit 500;`) || []) {
        const min = (s) => (Number(s) > 0 ? Math.round(Number(s) / 60) : null);
        const { main } = saneTimes({ main: min(t.hastily), extra: min(t.normally), complete: min(t.completely) });
        if (main) out.set(typeof t.game_id === 'object' ? t.game_id?.id : t.game_id, main);
      }
    } catch { return null; } // (a pick does without)
    return out;
  }

  /** Details for IGDB ids: Map(id -> record), each with ttb (seconds) when IGDB has it. */
  async details(ids) {
    const out = new Map();
    for (const part of chunks(ids, IDS_PER_REQUEST)) {
      for (const g of await this.query('games', `${DETAIL_FIELDS}; where id = (${part.join(',')}); limit 500;`) || []) out.set(g.id, g);
      // typical times to beat (a newer endpoint: an install of IGDB without it just has none)
      try {
        for (const t of await this.query('game_time_to_beats', `fields *; where game_id = (${part.join(',')}); limit 500;`) || []) {
          const g = out.get(typeof t.game_id === 'object' ? t.game_id.id : t.game_id);
          if (g) g.ttb = t;
        }
      } catch (err) { if (err.status !== 404 && err.status !== 400) throw err; }
    }
    return out;
  }

  // ---------------------------------------------------------------- storing
  store(gameId, rec, matchedBy, { locked = false } = {}) {
    const db = this.db;
    const now = Date.now();
    // merged or deleted while the pass waited on IGDB: nothing to store
    if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(gameId)) return;
    const min = (s) => (Number(s) > 0 ? Math.round(Number(s) / 60) : null);
    const ttb = saneTimes({ main: min(rec?.ttb?.hastily), extra: min(rec?.ttb?.normally), complete: min(rec?.ttb?.completely), story: !!rec && storyOnly(tagsOf(rec)) });
    tx(db, () => {
      if (!rec) {
        db.prepare(`INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, fetched_at, tries) VALUES (?, NULL, ?, ?, ?, 1)
          ON CONFLICT(game_id) DO UPDATE SET igdb_id = NULL, matched_by = excluded.matched_by, locked = excluded.locked, name = NULL, slug = NULL, url = NULL, summary = NULL,
            release_date = NULL, rating = NULL, rating_count = NULL, ttb_main = NULL, ttb_extra = NULL, ttb_complete = NULL, cover_image = NULL, art_image = NULL, fetched_at = excluded.fetched_at, tries = game_meta.tries + 1`)
          .run(gameId, matchedBy, locked ? 1 : 0, now);
        db.prepare('DELETE FROM game_tags WHERE game_id = ?').run(gameId);
        return;
      }
      const cover = rec.cover && typeof rec.cover === 'object' ? rec.cover.image_id : null;
      // a wide picture for the TV: the first artwork, else the first screenshot ('' = none)
      const firstImage = (list) => (Array.isArray(list) ? list.find((x) => x && typeof x === 'object' && x.image_id)?.image_id : null);
      const art = firstImage(rec.artworks) || firstImage(rec.screenshots) || '';
      const rating = rec.total_rating ?? rec.aggregated_rating ?? rec.rating ?? null;
      db.prepare(`INSERT INTO game_meta(game_id, igdb_id, matched_by, locked, name, slug, url, summary, release_date, rating, rating_count, ttb_main, ttb_extra, ttb_complete, cover_image, art_image, tries, fetched_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        ON CONFLICT(game_id) DO UPDATE SET igdb_id = excluded.igdb_id, matched_by = excluded.matched_by, locked = excluded.locked, name = excluded.name, slug = excluded.slug, url = excluded.url,
          summary = excluded.summary, release_date = excluded.release_date, rating = excluded.rating, rating_count = excluded.rating_count, ttb_main = excluded.ttb_main,
          ttb_extra = excluded.ttb_extra, ttb_complete = excluded.ttb_complete, cover_image = excluded.cover_image, art_image = excluded.art_image, tries = 0, fetched_at = excluded.fetched_at`)
        .run(gameId, rec.id, matchedBy, locked ? 1 : 0, rec.name ?? null, rec.slug ?? null, rec.url ?? null, typeof rec.summary === 'string' ? rec.summary.slice(0, 4000) : null,
          Number(rec.first_release_date) > 0 ? Number(rec.first_release_date) * 1000 : null, rating != null ? Math.round(rating * 10) / 10 : null,
          rec.total_rating_count ?? rec.rating_count ?? null, ttb.main, ttb.extra, ttb.complete, cover, art, now);
      db.prepare('DELETE FROM game_tags WHERE game_id = ?').run(gameId);
      const ins = db.prepare('INSERT OR IGNORE INTO game_tags(game_id, kind, name) VALUES (?, ?, ?)');
      for (const [kind, list] of Object.entries(tagsOf(rec))) for (const n of list) ins.run(gameId, kind, n.slice(0, 120));
      // a cover only where the game has none (yours are never replaced)
      if (cover) db.prepare('UPDATE games SET cover_url = ? WHERE id = ? AND (cover_url IS NULL OR cover_url = \'\')').run(COVER(cover), gameId);
    });
  }

  /** Games to look at now, most played first. */
  candidates(limit, now = Date.now()) {
    return this.db.prepare(`SELECT ${MATCH_FIELDS}, m.fetched_at,
        (SELECT json_group_array(CASE WHEN json_valid(e.meta) THEN json_extract(e.meta, '$.device') END) FROM entries e WHERE e.game_id = g.id AND e.platform IN ('retroachievements', 'romm')) devices,
        EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND e.platform = 'xbox' AND (e.ext_id LIKE 'import:trueachievements 360:%'
          OR EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(e.meta) THEN CASE WHEN json_type(e.meta, '$.devices') = 'array' THEN json_extract(e.meta, '$.devices') ELSE '[]' END ELSE '[]' END) d
            WHERE d.value = 'Xbox360'))) x360,
        ${XBOX_FACTS},
        (SELECT MIN(CAST(ext_id AS INTEGER)) FROM entries e WHERE e.game_id = g.id AND e.platform = 'steam' AND ext_id GLOB '[0-9]*') steam_appid,
        (SELECT COALESCE(SUM(playtime_min), 0) FROM entries e WHERE e.game_id = g.id AND e.excluded = 0) minutes
      FROM games g LEFT JOIN game_meta m ON m.game_id = g.id
      WHERE m.game_id IS NULL
        OR (m.igdb_id IS NULL AND m.locked = 0 AND m.tries < ? AND m.fetched_at < ?)
        OR (m.igdb_id IS NOT NULL AND m.fetched_at < ?)
        OR (m.igdb_id IS NOT NULL AND m.art_image IS NULL AND m.fetched_at > 0)
      ORDER BY m.game_id IS NOT NULL, minutes DESC, g.id LIMIT ?`).all(MAX_TRIES, now - RETRY_NONE_AFTER, now - REFRESH_AFTER, limit)
      .map((g) => withCopy({ ...g, platforms: copyPlatforms(JSON.parse(g.copies || '[]'), JSON.parse(g.devices || '[]')) }));
  }

  /** Forget a game's match, to be looked up afresh: never one chosen by hand. */
  forget(gameId) {
    tx(this.db, () => {
      const m = this.db.prepare('SELECT cover_image FROM game_meta WHERE game_id = ? AND locked = 0').get(gameId);
      if (!m) return;
      // (its cover goes too, when it is still the one that match brought: the right game brings its own)
      if (m.cover_image) this.db.prepare('UPDATE games SET cover_url = NULL WHERE id = ? AND cover_url = ?').run(gameId, COVER(m.cover_image));
      this.db.prepare('DELETE FROM game_meta WHERE game_id = ?').run(gameId);
      this.db.prepare('DELETE FROM game_tags WHERE game_id = ?').run(gameId);
    });
  }

  /**
   * (8) Look again at the title matches an Xbox copy speaks against (a game of the name that was never on
   * its machine, or came out years after it was last played), and at those to an edition of the game that
   * the title does not name. One that is still the best there is comes back the same.
   */
  forgetDoubtful() {
    const rows = this.db.prepare(`SELECT ${MATCH_FIELDS}, m.name, m.release_date, ${XBOX_FACTS},
        EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND e.platform = 'xbox' AND e.ext_id LIKE 'import:trueachievements 360:%') x360,
        (SELECT json_group_array(t.name) FROM game_tags t WHERE t.game_id = g.id AND t.kind = 'platform') released_on
      FROM games g JOIN game_meta m ON m.game_id = g.id WHERE m.igdb_id IS NOT NULL AND m.matched_by = 'title' AND m.locked = 0`).all();
    for (const row of rows) {
      const { copy } = withCopy({ ...row, platforms: copyPlatforms(JSON.parse(row.copies || '[]')) });
      const c = { platforms: JSON.parse(row.released_on || '[]'), release_date: row.release_date };
      const title = light(row.title);
      const edition = light(row.name).startsWith(`${title} `) && /\b(?:edition|steelbook|bundle|pack)\b/.test(light(row.name).slice(title.length));
      if (edition || offMachine(c, copy) || ruledOut(c, copy)) this.forget(row.id);
    }
  }

  /** Look again, at the next pass, for the games nothing was found for. */
  forgetMisses() { this.db.prepare("DELETE FROM game_meta WHERE igdb_id IS NULL AND matched_by = 'none' AND locked = 0").run(); }

  /** How far matching has got: { total, matched, unmatched, pending, by: { steam, title, manual } }. */
  coverage() {
    const r = this.db.prepare(`SELECT COUNT(*) total, COUNT(m.game_id) looked, SUM(m.igdb_id IS NOT NULL) matched,
        SUM(m.matched_by = 'steam') steam, SUM(m.matched_by = 'title') title, SUM(m.matched_by = 'manual') manual, SUM(m.matched_by = 'import') imported
      FROM games g LEFT JOIN game_meta m ON m.game_id = g.id`).get();
    return { total: r.total, matched: r.matched || 0, unmatched: (r.looked || 0) - (r.matched || 0), pending: r.total - (r.looked || 0), by: { steam: r.steam || 0, title: r.title || 0, manual: r.manual || 0, import: r.imported || 0 } };
  }

  status() {
    const c = this.creds();
    return { configured: this.configured(), credentials: !!(c.id && c.secret), from_env: c.fromEnv, enabled: this.settings.get('igdb_enabled') !== false, ...this.state, coverage: this.coverage() };
  }

  /**
   * One pass: match the games not looked up yet (Steam ids first, then titles), refresh old
   * details, retry earlier misses now and then. At most `limit` games a pass; another pass
   * follows while there is more. Returns the counts.
   */
  async run({ limit = 300, now = Date.now() } = {}) {
    if (this.stopped || !this.configured() || this.state.running) return null;
    const sameLibrary = libraryLease(this.db);
    const retired = () => this.stopped || !sameLibrary();
    // a better matcher looks again at the games the last one found nothing for
    const matchV = this.settings.get('igdb_match_v') || 1;
    if (matchV < MATCH_VERSION) {
      this.forgetMisses();
      // (3) matches made by title alone are read again, and dropped where the game cannot be that copy
      if (matchV < 3) this.db.prepare("UPDATE game_meta SET fetched_at = 0 WHERE igdb_id IS NOT NULL AND matched_by = 'title' AND locked = 0").run();
      // (6) ... and so are those of a copy on one console, which could be any version of the name
      else if (matchV < 6) {
        this.db.prepare(`UPDATE game_meta SET fetched_at = 0 WHERE igdb_id IS NOT NULL AND matched_by = 'title' AND locked = 0
          AND game_id IN (SELECT game_id FROM entries WHERE account_id IS NULL AND (platform IN (${Object.keys(CONSOLE_IDS).map(() => '?').join(',')})
            OR (platform = 'manual' AND json_valid(meta) AND json_extract(meta, '$.played_on') IS NOT NULL)))`).run(...Object.keys(CONSOLE_IDS));
      }
      // (7) an Xbox 360 title matched to the game named by what stands before its colon, the rest dropped as a
      // label, is looked up again: the rest may be the short name of another game of the series
      if (matchV >= 5 && matchV < 7) {
        const cut = this.db.prepare(`SELECT g.id, g.title, m.name FROM games g JOIN game_meta m ON m.game_id = g.id
          WHERE m.igdb_id IS NOT NULL AND m.matched_by = 'title' AND m.locked = 0 AND instr(g.title, ':') > 0
            AND EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND e.platform = 'xbox' AND (e.ext_id LIKE 'import:trueachievements 360:%'
              OR EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(e.meta) THEN CASE WHEN json_type(e.meta, '$.devices') = 'array' THEN json_extract(e.meta, '$.devices') ELSE '[]' END ELSE '[]' END) d
                WHERE d.value = 'Xbox360')))`).all()
          .filter((r) => normalizeTitle(r.name) !== normalizeTitle(r.title) && normalizeTitle(r.name) === normalizeTitle(String(r.title).slice(0, String(r.title).indexOf(':'))));
        for (const r of cut) this.forget(r.id);
      }
      if (matchV < 8) this.forgetDoubtful();
      if (matchV < 9) {
        for (const r of this.db.prepare("SELECT g.id, g.title, m.name FROM games g JOIN game_meta m ON m.game_id = g.id WHERE m.igdb_id IS NOT NULL AND m.matched_by = 'title' AND m.locked = 0 AND g.title LIKE '%episode%'").all()) {
          if (FIRST_EPISODE.test(r.title) && FIRST_EPISODE.test(r.name)) this.forget(r.id);
        }
      }
      this.settings.set({ igdb_match_v: MATCH_VERSION });
    }
    // more is kept of each game than before: the matched ones are due a refresh (the passes get to them in turn)
    if ((this.settings.get('igdb_tags_v') || 1) < TAGS_VERSION) {
      this.db.prepare('UPDATE game_meta SET fetched_at = 0 WHERE igdb_id IS NOT NULL').run();
      this.settings.set({ igdb_tags_v: TAGS_VERSION });
    }
    const list = this.candidates(limit, now);
    if (!list.length) { this.state.last_run_at = Date.now(); return { looked: 0 }; }
    Object.assign(this.state, { running: true, phase: 'matching', done: 0, total: list.length, started_at: Date.now(), last_error: null });
    const counts = { looked: list.length, matched: 0, by_steam: 0, by_title: 0, none: 0, refreshed: 0 };
    try {
      // A manual correction, merge or replacement can land during any await.
      // Recheck before a miss as well as a hit, since a miss clears tags.
      const original = new Map(list.map(g => [g.id, matchKey(g)]));
      const read = this.db.prepare(MATCH_SELECT);
      const current = id => {
        const row = read.get(id);
        return row && original.get(id) === matchKey(row);
      };
      const ids = new Map(); // game id -> [igdb id, how]
      const refresh = list.filter((g) => g.igdb_id != null);
      const refreshing = new Set(refresh.map((g) => g.id));
      const owned = new Map(list.map((g) => [g.id, g]));
      for (const g of refresh) ids.set(g.id, [g.igdb_id, g.matched_by]);
      const fresh = list.filter((g) => g.igdb_id == null && !g.locked);
      const steam = fresh.filter((g) => g.steam_appid);
      if (steam.length) {
        const found = await this.bySteam(steam.map((g) => String(g.steam_appid)));
        if (retired()) return null;
        for (const g of steam) { const id = found.get(String(g.steam_appid)); if (id) ids.set(g.id, [id, 'steam']); }
      }
      for (const g of fresh) { const id = ids.has(g.id) ? null : knownTitle(g.title, g.platforms); if (id) ids.set(g.id, [id, 'title']); }
      const rest = fresh.filter((g) => !ids.has(g.id));
      let answered = 0;
      let wikidata = this.settings.get('igdb_wikidata') === true;
      for (const part of chunks(rest, SEARCH_BATCH)) {
        const found = await this.search(part.map((g) => ({ key: g.id, title: g.title })));
        if (retired()) return null;
        for (const g of part) {
          if (!current(g.id)) continue;
          let cands = found.get(g.id) || [];
          if (cands.length) answered++;
          let m = matchTitle(g.title, cands, g.platforms, g.copy);
          if (m) {
            m = await this.matchSurer(g, m, cands);
            if (retired()) return null;
            if (!current(g.id)) continue;
          } else {
            // (a title the search buries, or an Xbox 360 title's short name: looked for again)
            const deeper = await this.matchDeeper(g);
            if (retired()) return null;
            if (!current(g.id)) continue;
            m = deeper.match;
            if (m) counts.by_second_search = (counts.by_second_search || 0) + 1;
            if (deeper.candidates.length) cands = cands.length ? [...cands, ...deeper.candidates] : deeper.candidates;
          }
          let how = 'title';
          if (!m && wikidata) {
            // (Wikidata out of reach never fails a pass: it is left alone until the next)
            let found = null;
            try { found = await this.matchWikidata(g); } catch (err) { wikidata = false; this.log?.warn(`Wikidata could not be asked: ${err.message}`); }
            if (retired()) return null;
            if (!current(g.id)) continue;
            if (found) { m = found.match; how = found.how; counts.by_wikidata = (counts.by_wikidata || 0) + 1; }
          }
          // what came back for the last few titles, for diagnostics
          this.state.samples = [{ title: g.title, searched: searchFor(g.title), candidates: cands.slice(0, 5).map((c) => c.name), matched: m ? m.name : null }, ...(this.state.samples || [])].slice(0, 8);
          if (m) ids.set(g.id, [m.id, how]); else this.store(g.id, null, 'none');
          if (!m) counts.none++;
        }
        this.state.done += part.length;
      }
      counts.searched = rest.length;
      if (rest.length >= 10 && !answered) this.log?.warn(`IGDB: ${rest.length} title searches all came back empty - see samples in the diagnostics`);
      this.state.phase = 'details';
      const want = [...new Set([...ids.values()].map(([id]) => id))];
      const recs = want.length ? await this.details(want) : new Map();
      if (retired()) return null;
      for (const [gameId, [igdbId, how]] of ids) {
        if (!current(gameId)) continue;
        const rec = recs.get(igdbId);
        if (!rec && refreshing.has(gameId)) {
          // a refresh IGDB did not answer for (an id it merged, a partial reply): keep the match as it is.
          // (art_image NULL means its pictures were never read: left so, every pass would ask again)
          this.db.prepare("UPDATE game_meta SET fetched_at = ?, art_image = COALESCE(art_image, '') WHERE game_id = ?").run(Date.now(), gameId);
          continue;
        }
        if (!rec) { this.store(gameId, null, 'none'); counts.none++; continue; }
        // a title match read again that cannot be this copy (a 1988 Amiga game for a Steam app): forgotten,
        // so the next pass searches the title afresh and keeps a candidate that fits, or none
        if ((how === 'title' || how === 'import') && refreshing.has(gameId) && (!fits(rec, owned.get(gameId).platforms) || ruledOut(rec, owned.get(gameId).copy))) {
          this.forget(gameId);
          counts.dropped = (counts.dropped || 0) + 1;
          this.log?.info(`IGDB: "${rec.name}" (${rec.first_release_date ? new Date(rec.first_release_date * 1000).getUTCFullYear() : 'no date'}) is not the game owned here by that title: looked up again`);
          continue;
        }
        this.store(gameId, rec, how, { locked: how === 'manual' });
        if (refreshing.has(gameId)) counts.refreshed++;
        else { counts.matched++; counts[how === 'steam' ? 'by_steam' : 'by_title']++; }
      }
      this.state.done = list.length;
      this.state.last_counts = counts;
      // typical times arrived or changed: the hours assumed from them follow
      if (counts.matched || counts.refreshed || counts.dropped) { try { reconcileAssumed(this.db, this.settings, { log: this.log }); } catch (e) { this.log?.error?.('Assuming hours failed', e); } }
      if (counts.matched || counts.none) this.log?.info(`IGDB: ${counts.matched} games matched (${counts.by_steam} by Steam id, ${counts.by_title} by title), ${counts.none} without a match${counts.refreshed ? `, ${counts.refreshed} refreshed` : ''}`);
      return counts;
    } catch (err) {
      if (retired()) return null;
      this.state.last_error = { at: Date.now(), message: err.message };
      this.log?.warn(`IGDB lookup failed: ${err.message}`);
      throw err;
    } finally {
      Object.assign(this.state, { running: false, phase: null, last_run_at: Date.now() });
    }
  }

  /** Candidates for a title (the Wrong game? and Add a game dialogs): [{ id, name, year, release_date, platforms, cover_url, thumb_url, main, url }]. */
  async lookup(title) {
    // IGDB's own order buries the originals: "Super Mario World" gives the SNES game eighth, "Asteroids"
    // never the Atari one. So main games are searched too, on the console when one was typed with the
    // title, and games of exactly this name come first, best known first.
    const typed = consoleInSearch(title);
    const plain = (await this.search([{ key: 'x', title }])).get('x') || [];
    const main = await this.searchMain(searchFor(typed ? typed.title : title), typed ? CONSOLE_IDS[typed.key] : []);
    // (a list cut at its limit, "Sonic the Hedgehog", "Pac-Man": what came out on the older machines is asked for on its own)
    if (!typed && main.length >= DEEP_LIMIT) main.push(...await this.searchMain(searchFor(title), OLD_IDS));
    const called = (c, name) => [c.name, ...(c.alternative_names || []).map((a) => a?.name)].some((n) => n && light(n) === light(name));
    const fame = (c) => c.total_rating_count || c.rating_count || 0;
    const ranked = (list, name) => {
      const same = list.filter((c) => isMain(c) && light(c.name) === light(name)).sort((a, b) => fame(b) - fame(a));
      const also = list.filter((c) => isMain(c) && !same.includes(c) && called(c, name)).sort((a, b) => fame(b) - fame(a));
      return [...same, ...also, ...list.filter((c) => !same.includes(c) && !also.includes(c))];
    };
    const order = typed ? [...plain.filter((c) => light(c.name) === light(title)), ...ranked(main, typed.title), ...plain] : ranked([...plain, ...main], title);
    const seen = new Set();
    const found = order.filter((c) => c?.id && c.name && !seen.has(c.id) && seen.add(c.id)).slice(0, 20);
    return found.map((c) => {
      const img = c.cover && typeof c.cover === 'object' ? c.cover.image_id : null;
      return {
        id: c.id, name: c.name, year: c.first_release_date ? new Date(c.first_release_date * 1000).getUTCFullYear() : null,
        release_date: c.first_release_date ? c.first_release_date * 1000 : null,
        platforms: [...new Set((c.platforms || []).filter((p) => p && typeof p === 'object').map(platformName).filter(Boolean))],
        ...(typed && (c.platforms || []).some((p) => CONSOLE_IDS[typed.key].includes(p?.id)) ? { played_on: PLAYED_ON[typed.key] } : {}),
        cover_url: img ? COVER(img) : null, thumb_url: img ? `https://images.igdb.com/igdb/image/upload/t_thumb/${img}.jpg` : null,
        main: isMain(c), url: c.url || null,
      };
    });
  }

  /**
   * When the games on your wishlist come out, as exactly as IGDB says (upcoming.js). Twice a day, since
   * dates move, and at once for a game just added; the details of a game are read again only monthly.
   */
  async readWishDates({ now = Date.now() } = {}) {
    if (this.stopped || !this.configured()) return null;
    const ids = this.db.prepare(`SELECT DISTINCT m.igdb_id id FROM games g JOIN game_meta m ON m.game_id = g.id
      WHERE g.status = 'wishlist' AND g.hidden = 0 AND m.igdb_id IS NOT NULL AND (m.release_date IS NULL OR m.release_date > ?) ORDER BY 1`).all(now - 90 * DAY).map((r) => r.id);
    const had = wishDates(this.db);
    if (!ids.length || (now - had.at < DAY / 2 && now >= had.at && ids.every((id) => Object.hasOwn(had.dates || {}, id)))) return null;
    const sameLibrary = libraryLease(this.db);
    const dates = {};
    for (const part of chunks(ids, IDS_PER_REQUEST)) {
      const list = await this.query('games', `fields first_release_date, release_dates.date, release_dates.date_format.format; where id = (${part.join(',')}); limit 500;`);
      if (!Array.isArray(list)) throw new Error('IGDB did not return a list of games');
      const by = new Map(list.map((g) => [g?.id, g]));
      for (const id of part) dates[id] = igdbDate(by.get(id), now);
      if (this.stopped || !sameLibrary()) return null;
    }
    unmemoized(this.db, this.db.prepare("INSERT INTO settings(key, value) VALUES ('wish_dates', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ at: now, dates })));
    return dates;
  }

  /** Background: a pass soon after start, then whenever there is something to do (checked hourly). */
  start() {
    const go = async () => {
      // a pass at a time, and passes back to back while a big library is being matched
      for (let i = 0; i < 50 && !this.stopped && this.configured(); i++) {
        let c;
        try { c = await this.run(); } catch { return; }
        if (!c || !c.looked) break;
      }
      await this.readWishDates().catch((e) => this.log?.warn?.(`Release dates of wished games not read: ${e.message}`));
    };
    this.kick = () => { if (!this.state.running) background(go(), this.log, 'IGDB matching'); };
    this.first = setTimeout(this.kick, 90_000);
    this.first.unref?.();
    this.timer = setInterval(this.kick, 3600_000);
    this.timer.unref?.();
  }

  stop() { this.stopped = true; clearTimeout(this.first); clearInterval(this.timer); }
}

/** A game's metadata for the API: null when IGDB has not been asked (or is not set up). */
export function gameMeta(db, gameId) {
  const m = db.prepare('SELECT * FROM game_meta WHERE game_id = ?').get(gameId);
  // (an id an import brought, its details not fetched yet or not known to IGDB: nothing to show)
  if (!m || (m.igdb_id != null && m.name == null && (!m.fetched_at || (m.release_date == null && m.ttb_main == null)))) return null;
  const tags = Object.fromEntries(TAG_KINDS.map((k) => [k, []]));
  for (const t of db.prepare('SELECT kind, name FROM game_tags WHERE game_id = ? ORDER BY kind, name').all(gameId)) tags[t.kind]?.push(t.name);
  return {
    igdb_id: m.igdb_id, matched_by: m.matched_by, locked: !!m.locked, name: m.name, url: m.url, summary: m.summary, release_date: m.release_date,
    rating: m.rating, rating_count: m.rating_count, time_to_beat: m.ttb_main || m.ttb_extra || m.ttb_complete ? { main: m.ttb_main, extra: m.ttb_extra, complete: m.ttb_complete } : null,
    genres: tags.genre, themes: tags.theme, modes: tags.mode, perspectives: tags.perspective, franchises: tags.franchise, developers: tags.developer, publishers: tags.publisher, engines: tags.engine, released_on: tags.platform,
    fetched_at: m.fetched_at,
  };
}
