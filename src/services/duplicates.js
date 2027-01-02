import { PLAYED_ON } from './playedon.js';
import { matches, matchScore, normalizeTitle, numbers, plusName, similarity } from './titles.js';
import { catalog, yearless } from './franchises/catalog.js';
import { releaseOf, splitSystem } from './franchises/parts.js';
import { editionLabel } from './release-evidence.js';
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
import { pairVersion } from './copy-review.js';
import { createHash } from 'node:crypto';
import { HttpError, safeJson } from '../util.js';
import { playerOf } from './accountmerge.js';
import { memo, keptMemo, copyTitleMemo } from './stats.js';
import { copyFamily, CONSOLE_META } from './platforms.js';

// words of a title that name a remaster or remake: a game of its own
const REMASTER = /\b(?:definitive|anniversary|legendary|remaster(?:ed)?|remake|reloaded|hd)\b/;

// Keep the split and overlap decisions consistent, even for a library
// grouped by an older rule. Equal hours are weak evidence of shared play.
const releaseMark = key => (key.match(REMASTER)?.[0]?.replace(/^remastered$/, 'remaster') || '') +
  (/(?:^| )x(?: |$)/.test(key) ? ' x' : '');

const PLATFORM_NAMES = { __proto__: null, steam: 'Steam', xbox: 'Xbox', psn: 'PlayStation', retroachievements: 'RetroAchievements', romm: 'RomM', gamevault: 'GameVault', lichess: 'Lichess', guildwars2: 'Guild Wars 2', questarr: 'Questarr', chesscom: 'Chess.com', activitywatch: 'ActivityWatch', pcgames: 'PC games', gamescrobbler: 'GameScrobbler', tetrio: 'TETR.IO', drop: 'Drop', gaseous: 'Gaseous', onlinego: 'Online-Go', homeassistant: 'Home Assistant', rescuetime: 'RescueTime', zaparoo: 'Zaparoo', muos: 'muOS', lishogi: 'Lishogi', tachi: 'Tachi', itch: 'itch.io', nintendo: 'Nintendo Switch', switch: 'Nintendo Switch', epic: 'Epic', gog: 'GOG', pc: 'PC', custom: 'a custom source' };
const platformName = (p) => PLATFORM_NAMES[p] || PLAYED_ON[p] || String(p).replace(/^\w/, (c) => c.toUpperCase());

// the least time each of two copies holds for them to count anything twice
const DOUBLE_MIN = 10;

/**
 * Duplicate tracking:
 *  - suggestions:   separate games whose titles look like the same game (merge candidates)
 *  - double_counted: one game with several counted entries that probably report the same
 *                    playtime (same platform twice, or near-identical totals) - exclude one
 *  - cross_platform: games owned on several platforms/accounts (already grouped)
 */
export function findDuplicates(db, { threshold = 0.8, limit = 300, includeReviewed = false } = {}) {
  // A seven-day pause expires without a database write. Keep only the
  // latest result per query, even if the clock moves back.
  const now = Date.now();
  return memo(db, `dupes:${threshold}:${limit}:${includeReviewed}`, () => {
    const timing = { at:now, until:Infinity };
    const value = compute(db, threshold, limit, includeReviewed, timing);
    return { ...timing, value };
  }, { valid: hit => hit.at <= now && now < hit.until }).value;
}

// The same two games can appear in the opposite order, or acquire a
// catalog match later. Respect decisions made under either previous name.
export function matchReviewKeys(a,b) {
  const pair = 'merge:' + Math.min(a.id,b.id) + ':' + Math.max(a.id,b.id);
  return [a,b].flatMap((g,i) => [
    'lib:' + g.created_at + ':igdb:' + g.id + ':' + (i ? a.id : b.id),
    'lib:' + g.created_at + ':' + pair,
  ]);
}

// A checkbox, preview or open tab may predate a sync or a decision in a
// second window. Compare only the suggestion the person actually saw.
// Cache the lookup by the same immutable list, including its expiry time.
const hiddenKeys = new WeakMap();
export function reopenDuplicates(db, version) {
  const current = findDuplicates(db);
  if (!version || version !== current.ignored_version) {
    throw new HttpError(409, 'The hidden comparisons changed. Nothing was reopened. Check the current list before trying again.');
  }
  db.prepare('DELETE FROM dismissed_duplicates WHERE key IN (SELECT value FROM json_each(?))')
    .run(JSON.stringify(hiddenKeys.get(current)));
}

const byKey = new WeakMap();
export function checkDuplicate(db, review, matches) {
  const current = findDuplicates(db, { limit:5000 });
  let index = byKey.get(current);
  if (!index) {
    index = new Map();
    for (const list of [current.suggestions,current.double_counted,current.different_games]) {
      for (const item of list) index.set(item.key,item);
    }
    byKey.set(current,index);
  }
  const item = index.get(review?.key);
  if (!item || item.version !== review.version || !matches(item)) {
    throw new HttpError(409, 'This suggestion changed. Nothing was saved. Review the current copies before trying again.');
  }
}

const wished = (g) => g.status === 'wishlist' && !g.minutes;

// The catalog can assign the same ID to a test build, an older release or
// a sequel. Require independent title evidence before offering to combine
// automatically matched records. A deliberate pair of manual matches can
// still name unrelated aliases, unless there is contrary release evidence.
function compatibleTitles(a, b) {
  const x = baseOf(a), y = baseOf(b);
  if (notTheGame(a.title) !== notTheGame(b.title)) return false;
  if (x === y) return true;
  // Manual catalog choices can confirm aliases, but not erase a
  // conflicting sequel, episode or volume number.
  if (numbers(x) !== numbers(y) || curatedApart(a,b) || releaseMark(x) !== releaseMark(y)) return false;
  if (!a.igdb_id || a.igdb_id !== b.igdb_id) {
    return sameGame({ ...a,norm_title:normalizeTitle(a.title) },{ ...b,norm_title:normalizeTitle(b.title) }) > 0;
  }
  if (a.matched_by === 'manual' && b.matched_by === 'manual') return true;
  if (sameGame({ ...a, norm_title:normalizeTitle(a.title) }, { ...b, norm_title:normalizeTitle(b.title) }) >= 0.8) return true;
  // GTA V / Grand Theft Auto V. Require the same trailing number, and
  // never expand initials for a series that reused the full title.
  const acronym = (full, short) => {
    const m = /^([a-z]{3,}) (\d+)$/.exec(short);
    if (!m || catalog().byKey.get(full)?.length > 1) return false;
    const words = full.split(' ');
    return words.pop() === m[2] && words.map(w=>w[0]).join('') === m[1];
  };
  return acronym(x,y) || acronym(y,x);
}

// Shared by Duplicates, Librarian, preview and save. A matching lookup is
// not an independent release year for two games with the same name.
export function canSuggestMerge(db, a, b) {
  if (!a || !b || a.hidden || b.hidden || a.merge_locked || b.merge_locked ||
      (a.igdb_id && b.igdb_id && a.igdb_id !== b.igdb_id)) return false;
  const left = splitSystem(a.title), right = splitSystem(b.title);
  const key = normalizeTitle(yearless(left.name));
  const sameName = key === normalizeTitle(yearless(right.name));
  if (editionLabel(a.title) !== editionLabel(b.title)) return false;
  const versions = catalog().byKey.get(key);
  if (!sameName || !(versions?.length > 1) || versions[0].f.plain_titles) {
    const dateTag = name => /\(((?:19|20)\d{2})\)$/.exec(name)?.[1];
    if (sameName && dateTag(left.name) !== dateTag(right.name)) return false;
    return compatibleTitles(a,b);
  }
  const releases = new Set();
  const copies = db.prepare(`SELECT platform, account_id, json_extract(meta,'$.device') device,
    json_extract(meta,'$.played_on') played_on FROM entries WHERE game_id=?`);
  for (const [g, {name,system}] of [[a,left],[b,right]]) {
    const year = g.release_date && (!a.igdb_id || a.igdb_id !== b.igdb_id || g.matched_by === 'manual')
      ? new Date(g.release_date).getUTCFullYear() : null;
    const matched = releaseOf(name, year, system);
    if (matched) releases.add(matched);
    let found = !!matched;
    for (const e of copies.all(g.id)) {
      // A linked Xbox account can include every generation, including PC.
      const hardware = e.played_on || e.device || (e.account_id == null ? e.platform : null);
      const release = releaseOf(yearless(name), null, hardware);
      if (release) { releases.add(release); found = true; }
    }
    if (!found) return false;
  }
  return releases.size === 1;
}

function compute(db, threshold, limit, includeReviewed, cache) {
  const dismissed = new Set();
  const dismissTimes = new Map();
  const hidden = [];
  for (const {key,created_at:until} of db.prepare('SELECT key,created_at FROM dismissed_duplicates').all()) {
    if (!key.startsWith('lib:')) { dismissed.add(key); dismissTimes.set(key,until); }
    else if (!until || until > cache.at) {
      dismissed.add(key);
      if (until) cache.until = Math.min(cache.until,until);
    }
  }
  const games = db.prepare(`SELECT g.id, g.created_at, g.title, g.norm_title, g.cover_url, g.status, g.hidden, g.merge_locked, m.igdb_id, m.release_date, m.matched_by,
      COALESCE(SUM(CASE WHEN e.excluded = 0 THEN e.playtime_min END), 0) minutes,
      GROUP_CONCAT(DISTINCT e.platform) platforms, COUNT(e.id) entries
    FROM games g JOIN entries e ON e.game_id = g.id LEFT JOIN game_meta m ON m.game_id = g.id GROUP BY g.id ORDER BY g.id`).all();
  for (const g of games) g.base = baseOf(g);

  // Sorted-neighbourhood comparison: titles that only differ by a suffix (editions,
  // subtitles) sort next to each other, so comparing each title with its next few
  // neighbours finds them in O(n·W) instead of O(n²) - fine for 100k+ games.
  const WINDOW = 12;
  const suggestions = [];
  const seen = new Set();
  let ignoredMerges = 0;
  const offer = (a,b,score,catalog = false) => {
    const key = `merge:${Math.min(a.id, b.id)}:${Math.max(a.id, b.id)}`;
    if (seen.has(key)) return;
    seen.add(key);
    if ((wished(a) || wished(b)) && a.norm_title !== b.norm_title) return;
    const reviewId = matchReviewKeys(a,b).find(id => dismissed.has(id));
    if (reviewId && !includeReviewed) return;
    if (dismissed.has(key)) { hidden.push(key); ignoredMerges++; return; }
    suggestions.push({ key, ...(reviewId ? {reviewId} : {}), score: Math.round(score * 100) / 100, games: [a, b].map(slim), ...(catalog ? {catalog:true} : {}) });
  };
  // Give review, the duplicate counter and explicit regroup the same
  // candidate list. Each source has one target. A test server arriving
  // first must not hide the next two compatible copies. Bound the search
  // even for an import with the same bad ID assigned to every game.
  const targets = new Map();
  for (const g of games) {
    if (!g.igdb_id || g.merge_locked || g.hidden) continue;
    const group = targets.get(g.igdb_id) || [];
    const a = group.find(t => canSuggestMerge(db,t,g));
    if (!a) {
      if (group.length >= WINDOW) group.shift();
      group.push(g);
      targets.set(g.igdb_id,group);
    } else {
      // A catalog alias belongs in individual review, never the batch
      // of strong title matches.
      const score = a.norm_title === g.norm_title ? 1 : 0.9;
      if (score >= threshold) offer(a,g,score,true);
    }
  }
  // (which titles are alike is most of the work, and stands while no title or copy changes)
  const alike = keptMemo(db, `alike:${threshold}`, () => copyTitleMemo(db, `alike:${threshold}`, () => {
    const out = [];
    const consider = (a, b) => {
      if (a.id !== b.id && (a.base === b.base || matches(a.norm_title, b.norm_title, threshold))) out.push([a.id, b.id]);
    };
    const sweep = (list) => {
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j <= i + WINDOW && j < list.length; j++) consider(list[i], list[j]);
    };
    sweep([...games].sort((a, b) => (a.norm_title < b.norm_title ? -1 : a.norm_title > b.norm_title ? 1 : 0)));
    // second pass on reversed titles catches prefix differences ("the ...", "tom clancy's ...")
    const rev = (t) => [...t].reverse().join('');
    sweep(games.map((g) => ({ ...g, r: rev(g.norm_title) })).sort((a, b) => (a.r < b.r ? -1 : a.r > b.r ? 1 : 0)));
    return out;
  }));
  const gameOf = new Map(games.map((g) => [g.id, g]));
  for (const pair of alike) {
    const [a, b] = pair.map((id) => gameOf.get(id));
    const score = sameGame(a,b);
    if (score >= threshold && canSuggestMerge(db,a,b)) offer(a,b,score);
  }
  suggestions.sort((x, y) => y.score - x.score);

  const entries = db.prepare(`WITH multi AS (SELECT game_id FROM entries GROUP BY game_id HAVING COUNT(*) > 1)
    SELECT e.id, e.game_id, e.account_id, e.platform, ${CONSOLE_META}, e.ext_id, e.title, e.playtime_min, e.excluded, e.last_played_at, e.first_seen_at,
      a.name account_name, CASE WHEN e.account_id IS NULL THEN json_extract(e.hist, '$.source.account') END source_account,
      CASE WHEN e.account_id IS NULL THEN json_extract(e.hist, '$.source.id') END source_title, g.created_at game_created, g.title game_title, g.cover_url
    FROM multi m JOIN entries e ON e.game_id = m.game_id JOIN games g ON g.id = e.game_id LEFT JOIN accounts a ON a.id = e.account_id
    WHERE g.hidden=0 ORDER BY e.game_id, e.id`).all();
  const byGame = new Map();
  const byEntry = new Map();
  for (const e of entries) {
    if (!byGame.has(e.game_id)) byGame.set(e.game_id, []);
    e.titleKey = normalizeTitle(e.title);
    e.base = baseOf(e);
    e.release = releaseMark(e.base);
    e.family = copyFamily(e.platform, e.meta); // (once a copy: every pair of a game's copies is compared)
    byEntry.set(e.id, e);
    byGame.get(e.game_id).push(e);
  }

  // two people's accounts, as the platform itself names them (a copy a file brought keeps its account's name)
  const players = new Map(db.prepare('SELECT id, platform, state FROM accounts').all().map((a) => [a.id, playerOf({ platform: a.platform, state: safeJson(a.state, {}) })]));
  const twoPeople = (a, b) => {
    const [x, y] = [a, b].map((e) => (e.account_id == null ? e.source_account : players.get(e.account_id)));
    return a.platform === b.platform && (a.account_id == null) === (b.account_id == null) && !!x && !!y && x !== y;
  };

  // two titles of one account, brought back by Vestigo's own export: each has its own time, as beside its live account
  const twoTitles = (a, b) => a.platform === b.platform && !!a.source_account && a.source_account === b.source_account
    && !!a.source_title && !!b.source_title && a.source_title !== b.source_title;

  const doubleCounted = [];
  let ignored = 0;
  const crossPlatform = [];
  for (const [gameId, list] of byGame) {
    // hours assumed for a copy its platform reports no time for are no second report of the same play
    // (a playthrough you typed is asked about as "Same play?", never listed as a double count)
    const counted = list.filter((e) => !e.excluded && e.platform !== 'manual' && !(e.account_id == null && /^(assumed|playthrough):/.test(String(e.ext_id))));
    // The pair being compared may be only part of a game's counted time.
    const minutes = list.reduce((sum, e) => sum + (e.excluded ? 0 : e.playtime_min), 0);
    const g = { id: gameId, title: list[0].game_title, cover_url: list[0].cover_url, minutes };
    crossPlatform.push({ game: g, entries: list.map(slimEntry), platforms: [...new Set(list.map((e) => e.platform))] });
    for (let i = 0; i < counted.length; i++) {
      for (let j = i + 1; j < counted.length; j++) {
        const a = counted[i]; const b = counted[j];
        // a copy with no time (or a minute or two) adds nothing to the totals: it counts nothing twice
        // (Xbox keeps a 360 and a One title of one game, Steam a launcher and the game: 0m beside 19h)
        if (a.release !== b.release || Math.min(a.playtime_min, b.playtime_min) < DOUBLE_MIN) continue;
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
        // (two people can have played a game equally long; one person's account renamed has the same hours)
        if (a.family === b.family && (imported(a) || imported(b)) && !twoTitles(a, b)) kind = twoPeople(a, b) && !near ? null : 'import';
        else if (near && !twoPeople(a, b)) kind = 'mirrored';
        // A legacy group can contain a sequel, demo or unrelated release.
        // Strip platform names before interpreting the X in a title.
        if (!kind || (a.base !== b.base && !compatibleTitles(a,b))) continue;
        const where = a.platform === b.platform ? `on ${platformName(a.platform)}` : `on ${platformName(a.platform)} and ${platformName(b.platform)}`;
        const reason = kind === 'import'
          ? (imported(a) && imported(b) ? `Imported twice ${where}` : `An import and a synced account both count it ${where}`)
          : `Almost the same playtime twice ${where}`;
        const oldKey = `double:${Math.min(a.id, b.id)}:${Math.max(a.id, b.id)}`;
        // Preserve active answers made before copy identities were recorded.
        const legacy = dismissed.has(oldKey) || dismissed.has('lib:' + a.game_created + ':' + oldKey);
        const key = legacy ? oldKey : oldKey + ':' + pairVersion(a,b);
        if (!includeReviewed && dismissed.has('lib:' + a.game_created + ':' + key)) continue;
        if (dismissed.has(key)) { hidden.push(key); ignored++; continue; }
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
  let ignoredSplits = 0;
  for (const [gameId, list] of byGame) {
    const groups = new Map();
    for (const e of list) {
      const k = e.titleKey;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    }
    if (groups.size < 2) continue;
    // (N and N+ have no edition to tell them by: the signs are the name)
    const signs = [...groups.keys()].some(plusName);
    if (!signs && new Set(list.map(e => e.release)).size < 2) continue;
    const apart = [...groups.keys()];
    const key = `split:${gameId}:${apart.sort().join('|')}`;
    if (!includeReviewed && dismissed.has('lib:' + list[0].game_created + ':' + key)) continue;
    if (dismissed.has(key)) { hidden.push(key); ignoredSplits++; continue; }
    const g = { id: gameId, title: list[0].game_title, cover_url: list[0].cover_url };
    differentGames.push({ key, game: g, reason: 'Grouped by an older title rule: a remaster, remake or another game in the series may be a game of its own', copies: apart.flatMap((k) => groups.get(k)).filter(e => e.release || (signs && e.titleKey !== normalizeTitle(list[0].game_title))).map(slimEntry) });
  }
  // Version only the rows returned. Restore or reconnect can reuse numeric
  // IDs, so include the identity of each game and entry behind the label.
  const gameInfo = new Map(games.map(g => [g.id,[g.created_at,g.igdb_id,g.release_date,g.matched_by]]));
  const page = items => items.slice(0,limit).map(item => {
    const identity = item.games ? item.games.map(g => gameInfo.get(g.id)) :
      [gameInfo.get(item.game.id), (item.entries ? item.entries.map(copy => byEntry.get(copy.id)) : byGame.get(item.game.id))
        .map(e => [e.id,e.account_id,e.ext_id,e.first_seen_at,e.title,e.playtime_min,e.excluded])];
    // Keep/reopen changes reviewId. It does not change the copies.
    const version = createHash('sha256').update(JSON.stringify([{ ...item, reviewId:undefined },identity])).digest('hex');
    return { ...item, version };
  });
  const result = {
    counts: { suggestions: suggestions.length, double_counted: doubleCounted.length, cross_platform: crossPlatform.length, different_games: differentGames.length },
    different_games: page(differentGames),
    // The button promises to reopen just these comparisons. A decision in
    // another tab, or one about a hidden game, must not be reset silently.
    ignored_version: hidden.length ? createHash('sha256').update(JSON.stringify(hidden.sort().map(k => [k,dismissTimes.get(k)]))).digest('hex') : undefined,
    ignored: { suggestions: ignoredMerges, double_counted: ignored, different_games: ignoredSplits },
    suggestions: page(suggestions),
    double_counted: page(doubleCounted),
    cross_platform: crossPlatform.slice(0, limit),
  };
  if (hidden.length) hiddenKeys.set(result,hidden);
  return result;
}

const slim = (g) => ({ id: g.id, title: g.title, cover_url: g.cover_url, minutes: g.minutes, platforms: (g.platforms || '').split(',').filter(Boolean), entries: g.entries });
const slimEntry = (e) => ({ id: e.id, platform: e.platform, account_id: e.account_id, account_name: e.account_name, imported: e.account_id == null, title: e.title, playtime_min: e.playtime_min, excluded: !!e.excluded, last_played_at: e.last_played_at });
