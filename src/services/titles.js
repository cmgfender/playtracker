// Title normalisation + fuzzy matching used to group the same game across
// platforms/accounts and to suggest likely duplicates.

import { SMALL } from './small.js';

const PLATFORM_TAGS = [
  /\((?:ps4|ps5|ps3|ps vita|psvr2?|xbox one|xbox series x\|s|xbox series x|xbox 360|pc|windows|win10|steam|microsoft store)\)/g,
  /\b(?:ps4|ps5)\s*(?:&|and|\/)\s*(?:ps4|ps5)\b/g,
  /\s[-–—:]\s*(?:ps4|ps5)\s*(?:edition|version)?$/g,
  /\b(?:ps4|ps5)\s*(?:edition|version)\b/g,
  /\bfor windows(?: 10)?\b/g,
  /\b(?:windows|win10|xbox one|xbox series x\|s|xbox series x|xbox|pc)\s+(?:edition|version)\b/g,
  /\bplaystation\s*(?:4|5)\s*(?:edition|version)?\b/g,
];

// Words of a store listing, not of the game: dropped so editions of one game group. Words that
// usually name a game of their own - a remaster or remake (Definitive, Anniversary, Legendary,
// Remastered) - are never dropped: IGDB lists those as games of their own (an Enhanced Edition is
// the same game, patched: it groups). Words that
// can be part of a name ("Pokémon Gold", "Ultimate", "Special") only go with "edition"/"version".
const EDITION_SUFFIX = /[\s:–—-]+(?:the\s+)?(?:(?:game of the year|goty|deluxe|digital deluxe|director'?s cut|day one|cross-gen)(?:\s+(?:edition|version|bundle|cut))?|(?:standard|complete|ultimate|gold|premium|special|enhanced|collector'?s|launch|bundle)\s+(?:edition|version|bundle))\s*$/;

// (not "x": "Mega Man X" is not "Mega Man 10" - an X in a title is a letter more often than a ten)
const ROMAN = { ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9 };
// past ten a roman numeral is only read when two titles are compared (never rewritten: stored titles keep their form)
const ROMAN_HIGH = { xi: 11, xii: 12, xiii: 13, xiv: 14, xv: 15, xvi: 16, xvii: 17, xviii: 18, xix: 19, xx: 20 };
const ROMAN_HIGH_RE = /(?<![\p{L}\p{N}\p{M}])(?:xi|xii|xiii|xiv|xv|xvi|xvii|xviii|xix|xx)(?![\p{L}\p{N}\p{M}])/gu;

/**
 * The version of normalizeTitle's rules. Bump it whenever a change gives any title another
 * normalized form: on open, a library stored under other rules has its keys normalized again
 * (db.js titleRules), so its games are found by the titles that now group with them. A test
 * (test/title-rules.test.js) fails when the output changes and this number did not.
 */
export const TITLE_RULES = 2;

// the library-wide views (series, franchises, a game's standing) normalise every title again after
// each write: a pure function of the title, so its answers are kept (cleared past a bound)
const NORM_CACHE = new Map();
// Keep enough for repeat visits to a large library, without pinning a whole
// import or years of one-off searches. Long values still use the same rules.
const CACHE_MAX = SMALL ? 8192 : 100_000;
function rememberTitle(cache, key, value) {
  if (key.length > 256) return;
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(key, value);
}

// spaces, controls, zero-width marks, blank letters and braille, and the marks a title is shown without
const UNSEEN = /[\s\p{Cc}\p{Cf}\u115f\u1160\u2800\u3164\uffa0™®©℠]/gu;
/** A title as given, trimmed; '' when there is nothing to see in it, which is no name. */
export function givenTitle(value) {
  const t = typeof value === 'string' ? value.trim() : '';
  return t.replace(UNSEEN, '') ? t : '';
}

/**
 * Whether a normalised title is one of a very short name's own: N, N+ and N++ are three games, so there a
 * plus is read as a word. A longer name's plus is a store's label ("Stardew Valley+" is Stardew Valley),
 * and is dropped with the other signs.
 */
export const plusName = (norm) => /^\S{1,2}(?: plus)+$/.test(norm);

export function normalizeTitle(title) {
  const key = typeof title === 'string' ? title : String(title || '');
  const hit = NORM_CACHE.get(key);
  if (hit !== undefined) return hit;
  const out = normalizeUncached(key);
  rememberTitle(NORM_CACHE, key, out);
  return out;
}

function normalizeUncached(title) {
  let t = String(title || '')
    .replace(/[™®©℠]/g, '') // before NFKD, which spells ™ as "TM"
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .trim();
  for (const re of PLATFORM_TAGS) t = t.replace(re, ' ');
  // strip trailing edition suffixes repeatedly ("... Deluxe Edition - PS4")
  for (let i = 0; i < 3; i++) {
    const before = t;
    t = t.replace(/\s+/g, ' ').trim().replace(EDITION_SUFFIX, '');
    if (t === before) break;
  }
  if (t.replace(/[^\p{L}\p{N}\p{M}]+/gu, '').length <= 2) t = t.replace(/\+/g, ' plus '); // (see plusName)
  t = t
    .replace(/&/g, ' and ')
    .replace(/\b(?:the)\b/g, ' ')
    // letters of every script stay ("ペルソナ5" and "ドラゴンクエスト5" are different games)
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .normalize('NFC');
  // Arabic/roman numeral equivalence for common sequels (whole words only, in any script)
  t = t.replace(/(?<![\p{L}\p{N}\p{M}])(?:ii|iii|iv|v|vi|vii|viii|ix)(?![\p{L}\p{N}\p{M}])/gu, (m) => String(ROMAN[m]));
  return t || String(title || '').toLowerCase().trim();
}

/**
 * The account an imported copy's ext_id names ('' for none): import:<account>:<title>, or
 * import:<title>. The title part is the normalised title, or - written by an older version - the
 * lower-cased title itself when it had no Latin letters (and so may hold a ':').
 */
export function importedAccount(extId, title) {
  const rest = String(extId || '').replace(/^import:/, '');
  for (const n of [String(title || '').toLowerCase().trim(), normalizeTitle(title)]) {
    if (rest === n) return '';
    if (n && rest.endsWith(`:${n}`)) return rest.slice(0, -n.length - 1);
  }
  const i = rest.lastIndexOf(':');
  return i < 0 ? '' : rest.slice(0, i);
}

const bigramCache = new Map();
function bigrams(s) {
  const hit = bigramCache.get(s);
  if (hit) return hit;
  const out = computeBigrams(s);
  rememberTitle(bigramCache, s, out);
  return out;
}

/** The string's bigrams (pairs of UTF-16 code units, whitespace removed) as sorted numbers, repeats kept. */
function computeBigrams(s) {
  const t = s.replace(/\s/g, '');
  // Two UTF-16 code units fit exactly, including the highest pair 0xffffffff.
  const out = new Uint32Array(Math.max(0, t.length - 1));
  for (let i = 0; i < out.length; i++) out[i] = t.charCodeAt(i) * 65536 + t.charCodeAt(i + 1);
  return out.sort();
}

// cached like bigrams: the duplicate finder compares each title with a few dozen neighbours
const numberCache = new Map();
export function numbers(t) {
  let n = numberCache.get(t);
  if (n === undefined) {
    // digits wherever they sit ("borderlands4", "evolved²" spelled "evolved2", "3d"), and the roman
    // numerals past ten, which normalisation leaves as letters ("final fantasy xv" / "xvi")
    n = [...(t.match(/\d+/g) || []), ...(t.match(ROMAN_HIGH_RE) || []).map((r) => String(ROMAN_HIGH[r]))].sort().join(' ');
    rememberTitle(numberCache, t, n);
  }
  return n;
}

/** A bulk comparison can outlive the library that prompted it. At the server's
 * existing idle collection, discard large tables only. Normal searches stay warm. */
export function trimTitleCaches() {
  let released = 0;
  for (const cache of [NORM_CACHE, bigramCache, numberCache]) {
    if (cache.size <= (SMALL ? 4096 : 16384)) continue;
    released += cache.size;
    cache.clear();
  }
  return released;
}

/** Sørensen–Dice similarity of two (already normalised) strings, 0..1 */
export function similarity(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a);
  const B = bigrams(b);
  // the size of the multiset intersection, merging the two sorted lists
  let inter = 0;
  for (let i = 0, j = 0; i < A.length && j < B.length;) {
    if (A[i] === B[j]) { inter++; i++; j++; } else if (A[i] < B[j]) i++; else j++;
  }
  return (2 * inter) / (A.length + B.length);
}

/**
 * Score how likely two normalised titles refer to the same game.
 * Prefix containment ("hades" vs "hades 2") is penalised when the remainder is a sequel number.
 */
export function matchScore(a, b) {
  if (a === b) return 1;
  // different numbers mean different games: sequels (civilization 5 / 6), episodes, volumes,
  // remakes (resident evil 2 / 3). Roman numerals are already digits after normalisation.
  if (numbers(a) !== numbers(b)) return Math.min(similarity(a, b), 0.5);
  const sim = similarity(a, b);
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 5 && long.startsWith(short + ' ')) {
    const rest = long.slice(short.length + 1);
    if (/^\d+\b/.test(rest)) return Math.min(sim, 0.5); // sequel, not a duplicate
    return Math.max(sim, 0.82);
  }
  // a possessive publisher prefix ("sid meier s civilization 5" vs "civilization 5")
  if (short.length >= 5 && long.endsWith(' ' + short) && / s$/.test(long.slice(0, -short.length - 1))) return Math.max(sim, 0.82);
  return sim;
}

/** Whether matchScore(a, b) is `least` or more, without working out a score that cannot be. */
export function matches(a, b, least) {
  if (a !== b && least > 0.5 && numbers(a) !== numbers(b)) return false;
  return matchScore(a, b) >= least;
}

// ---------------------------------------------------------------------------------------------
// close names: what a search that found nothing may have meant
// ---------------------------------------------------------------------------------------------
const tokens = (t) => normalizeTitle(t).replace(/'/g, '').split(' ').filter(Boolean);
const isNumber = (t) => /^\d+$/.test(t);

/** Edits between two words (a letter added, dropped, changed, or two swapped), or Infinity past max. */
function edits(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return Infinity;
  let before = []; let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > max) return Infinity;
    before = prev; prev = row;
  }
  return prev[b.length] <= max ? prev[b.length] : Infinity;
}
// a short word has too many neighbours to guess at: its first letter must be right, and four letters allow one slip
const wordCost = (a, b) => {
  if (a === b) return 0;
  if (isNumber(a) || isNumber(b)) return Infinity;
  if (a.length >= 3 && b.startsWith(a)) return 0.25;
  if (a.length < 4 || b.length < 3 || (a.length < 6 && a[0] !== b[0])) return Infinity;
  return edits(a, b, a.length >= 7 ? 2 : 1);
};
/** The letters a name is known by: "gow" (God of War), "bg3", "botw" (its subtitle), "rdr2". */
function initials(title) {
  const out = new Set();
  const parts = [title, ...String(title).split(/\s*[:–—]\s+|\s+-\s+/)];
  for (const part of parts) {
    // ("the" counts in some and not in others: "botw", "totk")
    for (const words of [tokens(part), String(part).normalize('NFKD').replace(/[̀-ͯ'’]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((x) => (ROMAN[x] ? String(ROMAN[x]) : x))]) {
      const short = words.map((x) => (isNumber(x) ? x : x[0])).join('');
      if (words.length >= 2 && short.length >= 2) out.add(short);
    }
  }
  return out;
}

/**
 * The ids of the titles a query may have meant, the closest first: a slip in a word ("elden rign"),
 * the words run together ("starfeild"), or its initials ("gow", "bg3"). Numbers are never guessed:
 * "portal 3" is not Portal 2. rows: [{ id, title }].
 */
export function closeTitles(query, rows, limit = 24) {
  const q = tokens(query);
  const joined = q.join('');
  if (joined.length < 3) return [];
  const short = q.length === 1 && joined.length <= 6;
  const numbers = q.filter(isNumber).join(' ');
  const hits = [];
  for (const r of rows) {
    let cost = Infinity;
    if (short && initials(r.title).has(joined)) cost = 0.5;
    const t = tokens(r.title);
    if (q.some((x) => x.length >= 4)) {
      const each = q.reduce((sum, x) => sum + Math.min(...t.map((y) => wordCost(x, y))), 0);
      cost = Math.min(cost, each);
    }
    if (joined.length >= 6 && t.filter(isNumber).join(' ') === numbers) cost = Math.min(cost, edits(joined, t.join(''), joined.length >= 9 ? 2 : 1));
    if (cost < Infinity) hits.push({ id: r.id, cost, extra: Math.abs(t.length - q.length) });
  }
  // (rows come most recently played first: that order breaks a tie)
  return hits.sort((a, b) => a.cost - b.cost || a.extra - b.extra).slice(0, limit).map((x) => x.id);
}
