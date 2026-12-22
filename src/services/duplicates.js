import { matchScore, normalizeTitle, similarity } from './titles.js';
import { BY_KEY, yearless } from './franchises/catalog.js';
import { releaseOf, splitSystem } from './franchises/parts.js';
import { RULES, entryOf } from './franchises/match.js';

// What may follow a game's title and still be that game: an edition (one that names itself in up to two
// words: "Expanded Edition", "Game of the Year Edition" is already gone from the normalised title), a
// platform's build or a mode of it, a remaster. (Not a remake or a VR version: other games here.)
const tail = (words) => new RegExp(`\\s*(?:[-–—:|]\\s*|\\(\\s*|\\[\\s*)?(?:${words})\\s*[)\\]]?\\s*$`, 'i');
const TAILS = [
  tail('edition'), tail("[\\w'’]+ edition"), tail("[\\w'’]+ [\\w'’]+ edition"),
  tail('battlemode|multiplayer|campaign|base game|full game|xbox series x ?\\| ?s|xbox series x|xbox one|xbox 360|windows 10|windows pc|windows|pc|ps4|ps5|console|for (?:xbox one|xbox series x ?\\| ?s|xbox 360|pc)'),
  tail('(?:the )?(?:hd )?remaster(?:ed)?|hd remix|hd|redux|reforged|resurrected'),
];
/**
 * Every title a title is an edition, build or remaster of, normalised: itself, and itself with up to
 * three such tails taken off ("Cities: Skylines - Remastered" -> "cities skylines"). Each way of
 * taking a tail off is kept: "Stardew Valley Expanded Edition" is an edition of Stardew Valley, and
 * would be one of a game called Stardew, never of nothing at all.
 */
function cores(title) {
  const out = new Set(); let level = [String(title || '').trim()];
  for (let depth = 0; depth < 4 && level.length; depth++) {
    const next = [];
    for (const t of level) {
      const n = normalizeTitle(t);
      if (!n || out.has(n)) continue;
      out.add(n);
      for (const re of TAILS) { const cut = t.replace(re, '').trim(); if (cut && cut !== t) next.push(cut); }
    }
    level = next;
  }
  return out;
}
/** The title with a store's build name taken off, normalised ("Cities: Skylines - Windows 10 Edition" -> "cities skylines"). */
const PLATFORM_TAIL = tail('(?:windows 10|windows pc|xbox series x ?\\| ?s|xbox one|xbox 360|console|pc|ps4|ps5)(?: edition| version)?|for (?:xbox one|xbox series x ?\\| ?s|xbox 360|pc|windows 10)');
export function baseOf(g) {
  if (g.base != null) return g.base;
  let t = String(g.title || '').trim();
  for (let i = 0; i < 2; i++) { const cut = t.replace(PLATFORM_TAIL, '').trim(); if (!cut || cut === t) break; t = cut; }
  return normalizeTitle(t);
}

/** Both titles are curated releases, and not the same one. */
function curatedApart(a, b) {
  const x = entryOf({ title: a.title }); if (!x?.e) return false;
  const y = entryOf({ title: b.title }); if (!y?.e) return false;
  return x.e !== y.e;
}

/** Not the game: a beta, a demo, bonus content, a soundtrack. */
const notTheGame = (title) => RULES.test.test(title) || RULES.bonus.test(title);

/**
 * How surely two games are two copies of one (0: they are not). Titles that only look alike are not
 * enough: a suggestion list of "GreedFall / Redfall", a game beside its beta, its demo, its sequel in
 * all but number (Battlefield / Battlefield Hardline, Perfect Dark / Perfect Dark Zero) is a chore
 * that teaches you to ignore it. Suggested are:
 *   1     the same title once normalised
 *   0.9   the same game in another edition, platform build or remaster (Alan Wake / Alan Wake Remastered)
 *   0.85  the publisher's name in front of one of them (Sid Meier's Civilization V / Civilization V)
 *   sim   titles that differ by a letter or a space (FARCRY 6 / Far Cry 6, Watch_Dogs 2 / Watch Dogs2), at 93% or more
 * and never a pair where one is a beta, demo or bonus content and the other is not.
 */
export function sameGame(a, b) {
  if (a.norm_title === b.norm_title) return 1;
  if (notTheGame(a.title) !== notTheGame(b.title)) return 0;
  // two releases the series pages know apart are two games: a remaster, remake or collection that
  // came out on its own (Oblivion / Oblivion Remastered, Mass Effect / Legendary Edition, Call of
  // Duty: Modern Warfare (2019) / Modern Warfare Remastered). A store's "Remastered" build of the same
  // release (Cities: Skylines - Remastered) is none of these and stays a copy.
  if (curatedApart(a, b)) return 0;
  // the same title once a store's build name is off ("Cities: Skylines - Windows 10 Edition",
  // "Battlefield 2042 Xbox Series X|S"): asked before the numbers, whose "10" is no sequel's
  if (baseOf(a) === baseOf(b)) return 0.9;
  const score = matchScore(a.norm_title, b.norm_title);
  if (score <= 0.5) return 0; // (different numbers: a sequel)
  // one is the other in another edition, build or remaster
  if (cores(a.title).has(b.norm_title) || cores(b.title).has(a.norm_title)) return 0.9;
  const [short, long] = a.norm_title.length <= b.norm_title.length ? [a.norm_title, b.norm_title] : [b.norm_title, a.norm_title];
  // (a name of two words or more: "Haven" is not Teddy's Haven)
  if (short.includes(' ') && long.endsWith(` ${short}`) && / s$/.test(long.slice(0, -short.length - 1))) return 0.85;
  // one title is the other and more: a subtitle, so another game (unless the rest was an edition, above)
  if (long.startsWith(`${short} `) || long.endsWith(` ${short}`)) return 0;
  const sim = similarity(a.norm_title, b.norm_title);
  return sim >= 0.93 ? sim : 0;
}
import { memo } from './stats.js';
import { familyOf } from './platforms.js';

// words of a title that name a remaster or remake: a game of its own
const REMASTER = /\b(?:definitive|anniversary|legendary|remaster(?:ed)?|remake|reloaded|hd)\b/;

const PLATFORM_NAMES = { __proto__: null, steam: 'Steam', xbox: 'Xbox', psn: 'PlayStation', nintendo: 'Nintendo Switch', switch: 'Nintendo Switch', epic: 'Epic', gog: 'GOG', pc: 'PC', custom: 'a custom source' };
const platformName = (p) => PLATFORM_NAMES[p] || String(p).replace(/^\w/, (c) => c.toUpperCase());

// the least time each of two copies holds for them to count anything twice
const DOUBLE_MIN = 10;

/**
 * Duplicate tracking:
 *  - suggestions:   separate games whose titles look like the same game (merge candidates)
 *  - double_counted: one game with several counted entries that probably report the same
 *                    playtime (same platform twice, or near-identical totals) - exclude one
 *  - cross_platform: games owned on several platforms/accounts (already grouped)
 */
export function findDuplicates(db, { threshold = 0.8, limit = 300 } = {}) {
  return memo(db, `dupes:${threshold}:${limit}`, () => compute(db, threshold, limit));
}

const wished = (g) => g.status === 'wishlist' && !g.minutes;

// Shared by Duplicates and Library review. Explicit separation and distinct
// metadata matches take precedence over similar or identical names.
export function canSuggestMerge(db, a, b) {
  if (!a || !b || a.merge_locked || b.merge_locked ||
      (a.igdb_id && b.igdb_id && a.igdb_id !== b.igdb_id)) return false;
  // A normalized title alone cannot identify a reboot. Only fetch the
  // individual copies for a candidate whose name spans multiple releases.
  const left = splitSystem(a.title), right = splitSystem(b.title);
  const key = normalizeTitle(yearless(left.name));
  if (!(BY_KEY.get(key)?.length > 1) || key !== normalizeTitle(yearless(right.name))) return true;
  const releases = new Set();
  const copies = db.prepare(`SELECT platform, json_extract(meta,'$.device') device,
    json_extract(meta,'$.played_on') played_on FROM entries WHERE game_id=?`);
  for (const [g, {name,system}] of [[a,left],[b,right]]) {
    const year = g.release_date && new Date(g.release_date).getUTCFullYear();
    const matched = releaseOf(name, year, system);
    if (matched) releases.add(matched);
    let found = !!matched;
    for (const e of copies.all(g.id)) {
      const release = releaseOf(name, null, e.device || e.played_on || e.platform);
      if (release) { releases.add(release); found = true; }
    }
    if (!found && !(a.igdb_id && a.igdb_id === b.igdb_id)) return false;
  }
  return releases.size <= 1;
}

function compute(db, threshold, limit) {
  const dismissed = new Set(db.prepare('SELECT key FROM dismissed_duplicates').all().map((r) => r.key));
  const games = db.prepare(`SELECT g.id, g.title, g.norm_title, g.cover_url, g.status, g.merge_locked, m.igdb_id, m.release_date,
      COALESCE(SUM(CASE WHEN e.excluded = 0 THEN e.playtime_min END), 0) minutes,
      GROUP_CONCAT(DISTINCT e.platform) platforms, COUNT(e.id) entries
    FROM games g JOIN entries e ON e.game_id = g.id LEFT JOIN game_meta m ON m.game_id = g.id GROUP BY g.id`).all();
  for (const g of games) g.base = baseOf(g);

  // Sorted-neighbourhood comparison: titles that only differ by a suffix (editions,
  // subtitles) sort next to each other, so comparing each title with its next few
  // neighbours finds them in O(n·W) instead of O(n²) - fine for 100k+ games.
  const WINDOW = 12;
  const suggestions = [];
  const seen = new Set();
  let ignoredMerges = 0;
  const consider = (a, b) => {
    if (a.id === b.id) return;
    // scored first: the pair's key is only built for the few that match (a pair both passes
    // compare is scored twice, which is cheaper than a key for every comparison)
    if (matchScore(a.norm_title, b.norm_title) < threshold && a.base !== b.base) return; // (cheap: most pairs end here)
    const score = sameGame(a, b);
    if (score < threshold || !canSuggestMerge(db,a,b)) return;
    // a game you only wish for, never played, is not a copy of another game you have: "Fable" (the new
    // one) and Fable: The Lost Chapters, Call of Duty and Call of Duty: Vanguard, a DLC and its game.
    // (the same title is merged as it is added; titles that differ say it is another game)
    if ((wished(a) || wished(b)) && a.norm_title !== b.norm_title) return;
    const key = `merge:${Math.min(a.id, b.id)}:${Math.max(a.id, b.id)}`;
    if (seen.has(key)) return;
    if (dismissed.has(key)) { seen.add(key); ignoredMerges++; return; }
    seen.add(key);
    suggestions.push({ key, score: Math.round(score * 100) / 100, games: [a, b].map(slim) });
  };
  const sweep = (list) => {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j <= i + WINDOW && j < list.length; j++) consider(list[i], list[j]);
  };
  sweep([...games].sort((a, b) => (a.norm_title < b.norm_title ? -1 : a.norm_title > b.norm_title ? 1 : 0)));
  // second pass on reversed titles catches prefix differences ("the ...", "tom clancy's ...")
  const rev = (t) => [...t].reverse().join('');
  sweep(games.map((g) => ({ ...g, r: rev(g.norm_title) })).sort((a, b) => (a.r < b.r ? -1 : a.r > b.r ? 1 : 0)));
  suggestions.sort((x, y) => y.score - x.score);

  const entries = db.prepare(`WITH multi AS (SELECT game_id FROM entries GROUP BY game_id HAVING COUNT(*) > 1)
    SELECT e.id, e.game_id, e.account_id, e.platform, e.ext_id, e.title, e.playtime_min, e.excluded, e.last_played_at,
      a.name account_name, g.title game_title, g.cover_url
    FROM multi m JOIN entries e ON e.game_id = m.game_id JOIN games g ON g.id = e.game_id LEFT JOIN accounts a ON a.id = e.account_id
    ORDER BY e.game_id, e.id`).all();
  const byGame = new Map();
  for (const e of entries) {
    if (!byGame.has(e.game_id)) byGame.set(e.game_id, []);
    byGame.get(e.game_id).push(e);
  }

  const doubleCounted = [];
  let ignored = 0;
  const crossPlatform = [];
  for (const [gameId, list] of byGame) {
    // hours assumed for a copy its platform reports no time for are no second report of the same play
    // (a playthrough you typed is asked about as "Same play?", never listed as a double count)
    const counted = list.filter((e) => !e.excluded && e.platform !== 'manual' && !(e.account_id == null && /^(assumed|playthrough):/.test(String(e.ext_id))));
    const g = { id: gameId, title: list[0].game_title, cover_url: list[0].cover_url };
    crossPlatform.push({ game: g, entries: list.map(slimEntry), platforms: [...new Set(list.map((e) => e.platform))] });
    for (let i = 0; i < counted.length; i++) {
      for (let j = i + 1; j < counted.length; j++) {
        const a = counted[i]; const b = counted[j];
        // a copy with no time (or a minute or two) adds nothing to the totals: it counts nothing twice
        // (Xbox keeps a 360 and a One title of one game, Steam a launcher and the game: 0m beside 19h)
        if (Math.min(a.playtime_min, b.playtime_min) < DOUBLE_MIN) continue;
        // Two copies on one platform are not by themselves one play counted twice: Xbox keeps a title
        // per build (Xbox One, Series X|S, PC) and Steam an app per launcher or edition, each with its own
        // playtime, and two people's accounts each hold their own. What does report the same play twice:
        //  - an imported copy (a spreadsheet, GameTrack) beside another copy on that platform: the import
        //    is older numbers for play the live account (or the other import) also counts
        //  - two copies with near-identical totals: one source mirrors the other (one account linked
        //    twice, a shared stat, a platform that reports another's play)
        const imported = (e) => e.account_id == null;
        const near = Math.min(a.playtime_min, b.playtime_min) >= 60
          && Math.abs(a.playtime_min - b.playtime_min) <= Math.max(5, 0.02 * Math.max(a.playtime_min, b.playtime_min));
        let kind = null;
        // (by platform family: a Switch row beside the Nintendo account, a PS5 row beside PSN)
        if (familyOf(a.platform) === familyOf(b.platform) && (imported(a) || imported(b))) kind = 'import';
        else if (near) kind = 'mirrored';
        if (!kind) continue;
        const where = a.platform === b.platform ? `on ${platformName(a.platform)}` : `on ${platformName(a.platform)} and ${platformName(b.platform)}`;
        const reason = kind === 'import'
          ? (imported(a) && imported(b) ? `Imported twice ${where}` : `An import and a synced account both count it ${where}`)
          : `Almost the same playtime twice ${where}`;
        const key = `double:${Math.min(a.id, b.id)}:${Math.max(a.id, b.id)}`;
        if (dismissed.has(key)) { ignored++; continue; }
        // Suggest excluding the entry with less information (imports first, then lower playtime)
        const rank = (e) => (e.account_id ? 1 : 0) * 1e9 + e.playtime_min;
        const suggestExclude = rank(a) <= rank(b) ? a.id : b.id;
        doubleCounted.push({ key, kind, reason, game: g, entries: [a, b].map(slimEntry), suggest_exclude: suggestExclude });
      }
    }
  }
  crossPlatform.sort((a, b) => b.platforms.length - a.platforms.length || a.game.title.localeCompare(b.game.title));

  // "Different games?": copies grouped by the old title rules that the current ones keep apart - a
  // remaster or remake beside its original (GTA III and its Definitive Edition), Mega Man X beside
  // Mega Man 10. Never split for you: "It's a different game" on the copy does it, with a preview.
  const differentGames = [];
  for (const [gameId, list] of byGame) {
    const groups = new Map();
    for (const e of list) {
      const k = normalizeTitle(e.title);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    }
    if (groups.size < 2) continue;
    const keys = [...groups.keys()];
    const apart = keys.filter((k) => keys.some((o) => o !== k && (REMASTER.test(k) !== REMASTER.test(o) || /(?:^| )x(?: |$)/.test(k) !== /(?:^| )x(?: |$)/.test(o))));
    if (!apart.length) continue;
    const key = `split:${gameId}:${apart.sort().join('|')}`;
    if (dismissed.has(key)) continue;
    const g = { id: gameId, title: list[0].game_title, cover_url: list[0].cover_url };
    differentGames.push({ key, game: g, reason: 'Grouped by an older title rule: a remaster, remake or another game in the series may be a game of its own', copies: apart.flatMap((k) => groups.get(k)).filter((e) => REMASTER.test(normalizeTitle(e.title)) || /(?:^| )x(?: |$)/.test(normalizeTitle(e.title))).map(slimEntry) });
  }
  return {
    counts: { suggestions: suggestions.length, double_counted: doubleCounted.length, cross_platform: crossPlatform.length, different_games: differentGames.length },
    different_games: differentGames.slice(0, limit),
    // pairs set aside with Ignore / Not the same that would still be listed (DELETE /duplicates/dismissed brings them back)
    ignored: { suggestions: ignoredMerges, double_counted: ignored },
    suggestions: suggestions.slice(0, limit),
    double_counted: doubleCounted.slice(0, limit),
    cross_platform: crossPlatform.slice(0, limit),
  };
}

const slim = (g) => ({ id: g.id, title: g.title, cover_url: g.cover_url, minutes: g.minutes, platforms: (g.platforms || '').split(',').filter(Boolean), entries: g.entries });
const slimEntry = (e) => ({ id: e.id, platform: e.platform, account_id: e.account_id, account_name: e.account_name, imported: e.account_id == null, title: e.title, playtime_min: e.playtime_min, excluded: !!e.excluded, last_played_at: e.last_played_at });
