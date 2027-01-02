// "Not in my library" in "What should I play?": games you do not have, the ones you would likely rate
// highest first.
//
// The games come from IGDB: some 1,500 of the best rated and best known on what you play on, asked for by
// platform alone (nothing about your library is sent) and kept in memory for half a day. Words you type are
// looked for in all of IGDB (widened()). Left out are games
// you have in any edition, hidden, played or wished for; bundles, add-ons, demos and editions; what is not
// out yet; and what you said is not for you.
//
// The order is the forecast's (enjoyment.js), under its own rules: 40 ratings, and closer than your usual
// rating on games held back from it. Where it has not earned that, no guess is made and the answer says so:
// the games then come in the order IGDB's players rate them.
//
// "Not for me" is kept in one setting, as such a game has no row here: { "1942": [title, released, cover, at] }.
import { HttpError, fmtMinutes } from '../util.js';
import { memo } from './stats.js';
import { normalizeTitle } from './titles.js';
import { tagsOf } from './igdb.js';
import { systemIds } from './classics.js';
import { playedOn, PLAYED_ON } from './playedon.js';
import { familyOf, MANY_CONSOLES } from './platforms.js';
import { tuned, lean, traits, NEVER, LEAN_CAP } from './gametaste.js';
import { VIBES, vibeText } from './vibes.js';
import { tagsOfIgdb } from './steamtags.js';
import { reviewsOfIgdb } from './steamreviews.js';
import { forecastsOutside, ratedGames, MIN_RATINGS } from './enjoyment.js';
import { parseAsk, fitting, fold, libraryFacts, addTag, playsWith, WHO } from './ask-games.js';
import { seriesSteps, afterText } from './suggest-order.js';
import { workOf, twoGames, reviewWhy, forecastWhy, forecastSummary, firstSentence, NOT_A_GAME } from './suggest.js';

export const OUTSIDE = 'suggest_outside';
const KEEP = 12 * 3_600_000; // how long a list of games is good for
const MOST_NO = 1000; // "Not for me", kept
const CLUES = ['genre', 'theme', 'mode', 'perspective', 'developer', 'franchise'];
const GONE = /offline|cancel|rumou?r|delisted/i;
const LOVED = 8; // out of 10
const LEANS = 1; // points of 10 your taste settings move a game by at most (1.5 with a dial set to a lot): half a star
const FEELS = 1.5; // ... and how well it fits a mood you typed
const coverUrl = (image) => (image ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${image}.jpg` : null);
const idOf = (x) => (x && typeof x === 'object' ? x.id : x);
const round1 = (x) => Math.round(x * 10) / 10;

// ---------------------------------------------------------------- what you play on
// the machines an account's games run on today: an Xbox account does not mean an Xbox 360 still stands there
const FAMILY_IDS = { pc: [6], xbox: [49, 169], psn: [48, 167], nintendo: [130, 508] };
const PC_STORES = new Set(['pcgames', 'gog', 'epic', 'itch', 'battlenet', 'ubisoft', 'uplay', 'ea', 'origin', 'amazon', 'humble', 'gamevault', 'drop']);
const NOW = new Set(['pc', 'xbox', 'psn', 'nintendo', 'switch', 'switch2', 'ps4', 'ps5', 'xone', 'xsx']);

/** IGDB's platform ids of one copy's platform, [] when it names no machine, and whether it is one of today's. */
function machine(key) {
  const family = PC_STORES.has(key) ? 'pc' : familyOf(key);
  if (key !== family && Object.hasOwn(systemIds, key) && key !== 'pc') return { ids: systemIds[key], now: NOW.has(key) };
  if (Object.hasOwn(FAMILY_IDS, family)) return { ids: FAMILY_IDS[family], now: true };
  return { ids: Object.hasOwn(systemIds, key) ? systemIds[key] : [], now: false };
}

/** The IGDB platforms to look on: those of the platforms asked for, else today's machines among yours, else all of yours. */
function platformIds(db, wanted) {
  const all = memo(db, 'suggest-outside-platforms', () => db.prepare(`SELECT DISTINCT platform,
      CASE WHEN json_valid(meta) AND platform IN ('manual', 'import', 'custom') THEN json_extract(meta, '$.played_on')
        WHEN json_valid(meta) AND platform IN (${[...MANY_CONSOLES].map((p) => `'${p}'`).join(',')}) THEN json_extract(meta, '$.device') END device
    FROM entries WHERE excluded = 0`).all());
  const of = all.filter((e) => !wanted.size || wanted.has(e.platform))
    .map((e) => machine(e.device ? playedOn(e.device).platform : e.platform)).filter((m) => m.ids.length);
  const now = of.filter((m) => m.now);
  return [...new Set((wanted.size || !now.length ? of : now).flatMap((m) => m.ids))].sort((a, b) => a - b);
}

const KEY_OF = new Map(Object.entries(systemIds).flatMap(([key, ids]) => ids.map((id) => [id, key])));
const machineName = (p) => PLAYED_ON[KEY_OF.get(p.id)] || p.abbreviation || p.name;

// ---------------------------------------------------------------- the games IGDB knows
/** What is kept of an IGDB game, or null when it is none to suggest. */
function read(g) {
  const title = g.name.trim();
  const released = Number(g.first_release_date) * 1000;
  if (!(released > 0) || title.length > 200 || NOT_A_GAME.test(title) || GONE.test(g.game_status?.status || '')) return null;
  const tags = tagsOf(g);
  if (tags.theme.includes('Erotic')) return null;
  const dates = new Map(); // platform -> its first day there; Infinity while it has none
  for (const d of Array.isArray(g.release_dates) ? g.release_dates : []) {
    const id = idOf(d?.platform);
    if (Number.isInteger(id)) dates.set(id, Math.min(dates.get(id) ?? Infinity, Number(d.date) > 0 ? d.date * 1000 : Infinity));
  }
  return {
    id: g.id, title, released, work: workOf(title), url: /^https:\/\/www\.igdb\.com\//.test(g.url || '') ? g.url : null,
    cover: /^[\w-]+$/.test(g.cover?.image_id || '') ? g.cover.image_id : null,
    // (rounded as a library game's score is stored)
    score: Math.round(g.total_rating * 10) / 10, votes: Number(g.total_rating_count) || 0,
    about: firstSentence(g.summary),
    tags: Object.fromEntries(CLUES.map((k) => [k, tags[k]])),
    also: [...new Set((g.alternative_names || []).map((a) => normalizeTitle(a?.name)).filter(Boolean))],
    on: (g.platforms || []).filter((p) => Number.isInteger(p?.id)).map((p) => ({ id: p.id, name: machineName(p), from: dates.get(p.id) ?? released })),
    // the same game under other ids: a collection it is in, its remaster, what it is a remaster or port of (a remake is a game of its own)
    versions: [...(g.bundles || []), ...(g.remasters || []), ...(g.ports || []), ...(g.expanded_games || []), ...([9, 10, 11].includes(idOf(g.game_type)) ? [g.parent_game] : [])].map(idOf).filter(Number.isInteger),
  };
}

const pools = new WeakMap(); // igdb -> Map(platform ids -> { at, games: Promise })
/** The games on these platforms. One request at a time for each; an answer that fails is asked for again next time. */
const gamesOn = (igdb, ids, now) => list(igdb, ids.join(','), now, () => igdb.wellKnown(ids));
async function list(igdb, key, now, ask) {
  if (!pools.has(igdb)) pools.set(igdb, new Map());
  const kept = pools.get(igdb);
  const had = kept.get(key);
  if (had && now - had.at < KEEP && now >= had.at) return had.games;
  const next = { at: now, games: ask().then((found) => found.map(read).filter(Boolean)) };
  kept.delete(key);
  kept.set(key, next);
  while (kept.size > 8) kept.delete(kept.keys().next().value);
  try { return await next.games; } catch (err) {
    if (kept.get(key) === next) kept.delete(key);
    if (had) { kept.set(key, had); return had.games; } // (this morning's list beats none)
    throw err;
  }
}
/** A game that was offered, from the lists in memory. */
async function offered(igdb, id) {
  for (const { games } of pools.get(igdb)?.values() || []) {
    const g = (await games.catch(() => [])).find((x) => x.id === id);
    if (g) return g;
  }
  return null;
}

// ---------------------------------------------------------------- what is yours already
/** (game) -> is it in the library: under its IGDB id, its name, a copy's name or another edition? */
function owned(db) {
  return memo(db, 'suggest-outside-owned', () => {
    const ids = new Set(); const works = new Map(); const names = new Set();
    const add = (title, released) => {
      const work = title && workOf(title);
      if (!work) return;
      if (!works.has(work)) works.set(work, []);
      works.get(work).push({ title, released });
    };
    for (const g of db.prepare('SELECT g.title, m.name, m.igdb_id, m.release_date released FROM games g LEFT JOIN game_meta m ON m.game_id = g.id').iterate()) {
      if (g.igdb_id) ids.add(g.igdb_id);
      // (with no match to say which game it is, any name it could go by counts)
      else names.add(normalizeTitle(g.title));
      add(g.title, g.released ?? null);
      if (g.name && g.name !== g.title) add(g.name, g.released ?? null);
    }
    for (const e of db.prepare('SELECT DISTINCT e.title, m.release_date released FROM entries e JOIN games g ON g.id = e.game_id LEFT JOIN game_meta m ON m.game_id = g.id WHERE e.title <> g.title').iterate()) add(e.title, e.released ?? null);
    return { ids, works, names };
  });
}
const isOwned = (mine, g) => mine.ids.has(g.id) || g.versions.some((id) => mine.ids.has(id)) || g.also.some((n) => mine.names.has(n))
  || !!mine.works.get(g.work)?.some((x) => !twoGames(x, g));

// ---------------------------------------------------------------- not for me
/** The games you said are not for you: Map(IGDB id -> { title, released, cover, at }). */
function declined(db) {
  let raw;
  try { raw = JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(OUTSIDE)?.value || '{}'); } catch { return new Map(); }
  return new Map(Object.entries(raw || {}).filter(([id, v]) => /^[1-9]\d*$/.test(id) && Array.isArray(v) && typeof v[0] === 'string')
    .map(([id, [title, released, cover, at]]) => [Number(id), { title, released: released ?? null, cover: cover ?? null, at: at ?? 0 }]));
}
/** As GET /suggest/feedback lists them, newest first. */
export const outsideDeclined = (db) => [...declined(db)].map(([id, x]) => ({ igdb_id: id, title: x.title, cover_url: coverUrl(x.cover), action: 'less', created_at: x.at })).sort((a, b) => b.created_at - a.created_at);

// ---------------------------------------------------------------- the picks
/** The best loved game of yours in the same series, else by the same maker: a reason to look at it. */
function lovedLike(db) {
  return memo(db, 'suggest-outside-loved', () => {
    const by = new Map();
    for (const t of db.prepare(`SELECT t.kind, t.name, g.title, g.rating FROM game_tags t JOIN games g ON g.id = t.game_id
      WHERE t.kind IN ('franchise', 'developer') AND g.rating >= ${LOVED} AND g.hidden = 0 AND g.status <> 'wishlist' ORDER BY g.rating DESC, g.id`).iterate()) {
      const key = `${t.kind}|${t.name}`;
      if (!by.has(key)) by.set(key, t);
    }
    return by;
  });
}
function likeText(loved, g) {
  for (const kind of ['franchise', 'developer']) for (const name of g.tags[kind]) {
    const x = loved.get(`${kind}|${name}`);
    if (x) return `${kind === 'franchise' ? 'In the same series as' : `By ${name}, who made`} ${x.title}, which you rated ${x.rating / 2} of 5`;
  }
  return null;
}

/**
 * The well-known games, and with words typed those of all of IGDB that fit them. What words mean to IGDB is
 * asked for (genres, years, and words left over, which it looks for in names and summaries); the rest,
 * like how a game feels, is judged here.
 */
async function widened(db, igdb, pool, ids, q, now) {
  if (!q || typeof igdb.matching !== 'function') return pool;
  const like = q.like ? libraryLike(db, q.like) : null;
  const what = { groups: [...q.any, ...q.vibes.map((v) => VIBES[v].igdb).filter((names) => names.length), ...(like?.length ? [like] : [])], from: q.from, to: q.to, terms: q.terms };
  if (!what.groups.length && !what.from && !what.to && !what.terms.length) return pool;
  try {
    const more = await list(igdb, `${ids.join(',')}|${JSON.stringify(what)}`, now, () => igdb.matching(ids, what));
    return [...new Map([...pool, ...more].map((g) => [g.id, g])).values()];
  } catch { return pool; } // (the well-known ones still answer)
}
/** The genres and themes of the library's game of that name. */
function libraryLike(db, name) {
  const g = db.prepare('SELECT id, title FROM games WHERE hidden = 0').all().filter((x) => fold(x.title) === name || fold(x.title).startsWith(`${name} `)).sort((a, b) => a.title.length - b.title.length || a.id - b.id)[0];
  return g ? db.prepare("SELECT name FROM game_tags WHERE game_id = ? AND kind IN ('genre', 'theme') AND name <> 'Indie'").all(g.id).map((t) => t.name) : null;
}

/** How long these take, asked for once a game; an IGDB that cannot say is asked again next time. */
async function mainStories(igdb, games) {
  const unasked = games.filter((g) => g.main === undefined);
  const times = unasked.length ? await igdb.mainStories(unasked.map((g) => g.id)) : null;
  if (times) for (const g of unasked) g.main = times.get(g.id) ?? null;
}

/** Which of these fit the words, as askGames() says it for the library. "Like Hades" is a game of yours first, else one of these. */
function asked(db, q, games, steam) {
  const meta = new Map(games.map((g) => [g.id, { release_date: g.released, ttb_main: g.main ?? null, summary: g.about }]));
  const tags = new Map(games.map((g) => [g.id, CLUES.reduce((t, kind) => g.tags[kind].reduce((x, name) => addTag(x, kind, name), t), { kinds: new Set(), all: [] })]));
  if (!q.like) return fitting(q, games, { meta, tags, steam });
  const mine = db.prepare('SELECT id, title FROM games WHERE hidden = 0').all();
  const fits = fitting(q, games, { meta, tags, steam }, { games: mine, tags: libraryFacts(db).tags });
  return fits.ignored.includes(q.like) ? fitting(q, games, { meta, tags, steam }) : fits;
}

/** With few votes a score says little: pulled to an ordinary 75, as the forecast reads it. */
const praise = (g) => (g.score - 75) * Math.sqrt(g.votes / (g.votes + 20));

/**
 * Games outside the library, by forecast. opts: { platform (comma list), count, exclude (IGDB ids already shown), q (a few plain words), now,
 *   steam ({ tags: SteamTags, reviews: SteamReviews }: what Steam's players say), taste (another tuning than the one kept) }.
 * needs says what is missing for any pick: 'igdb' (no keys) or 'platform' (nothing says what you play on).
 */
export async function suggestOutside(db, igdb, opts = {}) {
  const now = opts.now ?? Date.now();
  const who = opts.who || null;
  if (who && !Object.hasOwn(WHO, who)) throw new HttpError(400, `who must be one of ${Object.keys(WHO).join(', ')}`);
  const wanted = new Set(String(opts.platform || '').split(',').map((x) => x.trim()).filter(Boolean));
  const out = {
    mode: 'outside', mode_label: 'Not in my library', platform: wanted.size ? [...wanted].join(',') : null, count: opts.count ?? 3, needs: null, picks: [], considered: 0,
    excluded_counts: { in_library: 0, not_for_me: 0, ruled_out: 0, unreleased: 0, shown: 0, not_asked: 0, not_who: 0 }, who, asked: null, forecast: null, no_forecast: null,
  };
  if (!igdb?.configured()) return { ...out, needs: 'igdb' };
  const ids = platformIds(db, wanted);
  if (!ids.length) return { ...out, needs: 'platform' };
  const ask = opts.q != null && opts.q !== '' ? parseAsk(opts.q, new Date(now).getFullYear()) : null;
  const pool = await widened(db, igdb, await gamesOn(igdb, ids, now), ids, ask, now);
  const set = opts.taste ?? tuned(db);
  if (ask?.min || ask?.max || set.dial.length) await mainStories(igdb, pool);
  // how games feel is only asked for when it matters, the best rated first
  const says = opts.steam?.tags?.on() !== false;
  const feels = ask?.vibes.length || ask?.unvibes.length || Object.keys(set.vibe).length || who === 'couch'; // (IGDB seldom says a game splits the screen)
  const byPraise = pool.map((g) => [praise(g), g.id]).sort((a, b) => b[0] - a[0]).map(([, id]) => id);
  const steam = !says ? new Map() : feels && opts.steam?.tags ? await opts.steam.tags.outside(byPraise) : tagsOfIgdb(db, byPraise);

  // (read after the wait: the library may have changed meanwhile)
  const mine = owned(db);
  const no = declined(db);
  const noWorks = new Map();
  for (const x of no.values()) { const work = workOf(x.title); noWorks.set(work, [...(noWorks.get(work) || []), x]); }
  const skip = new Set((opts.exclude || []).map(Number));
  const never = (g) => NEVER.some((k) => g.tags[k].some((name) => set[k][name] === 'never'));
  const machines = new Set(ids);
  let left = [];
  for (const g of pool) {
    const reason = isOwned(mine, g) ? 'in_library' : no.has(g.id) || noWorks.get(g.work)?.some((x) => !twoGames(x, g)) ? 'not_for_me' : never(g) ? 'ruled_out'
      : !(g.released <= now) || !g.on.some((p) => machines.has(p.id) && p.from <= now) ? 'unreleased' : null;
    if (reason) out.excluded_counts[reason]++; else left.push(g);
  }

  if (who) {
    const all = left.length;
    left = left.filter((g) => playsWith(who, { kinds: new Set([...g.tags.mode, ...g.tags.genre]), steam: steam.get(g.id) }));
    out.excluded_counts.not_who = all - left.length;
  }
  let felt = new Map();
  if (ask) {
    const fits = asked(db, ask, left, steam);
    felt = fits.felt;
    out.asked = { understood: fits.understood, ignored: fits.ignored };
    out.excluded_counts.not_asked = left.length - fits.ids.size;
    left = left.filter((g) => fits.ids.has(g.id));
  }

  const ahead = forecastsOutside(db, left);
  const orders = !!ahead?.ranks;
  const toward = lean(db, left.map((g) => ({ id: g.id, released: g.released, ttb: g.main, score: g.score, votes: g.votes, summary: g.about, tags: g.tags, steam: steam.get(g.id) })), set);
  // on the scale of your ratings; without a forecast, on that of IGDB's players
  const value = (g) => (orders ? ahead.of.get(g.id)?.value ?? -1 : praise(g) / 5) + ((toward.get(g.id)?.by || 0) / LEAN_CAP) * LEANS + (felt.get(g.id)?.fit || 0) * FEELS;
  const at = new Map(left.map((g) => [g.id, value(g)]));
  left.sort((a, b) => at.get(b.id) - at.get(a.id) || praise(b) - praise(a) || a.id - b.id);
  // one edition of each game: the first
  const seen = new Map();
  const ranked = left.filter((g) => {
    const same = seen.get(g.work) || [];
    if (same.some((x) => !twoGames(x, g))) return false;
    seen.set(g.work, [...same, g]);
    return true;
  });
  const fresh = ranked.filter((g) => !skip.has(g.id));
  out.excluded_counts.shown = ranked.length - fresh.length;
  const picks = fresh.slice(0, out.count);
  await mainStories(igdb, picks);
  const loved = lovedLike(db);
  const reviews = says ? reviewsOfIgdb(db, picks.map((g) => g.id)) : new Map();
  if (says) opts.steam?.reviews?.want({ igdb: fresh.slice(0, 30).map((g) => g.id).filter((id) => !reviews.has(id)) });
  const next = new Map(seriesSteps(db, now).missing.map((x) => [`${workOf(x.title)}|${x.year}`, x.after]));
  out.considered = ranked.length;
  out.forecast = orders ? forecastSummary(ahead) : null;
  if (!orders) { const rated = ratedGames(db); out.no_forecast = { why: rated < MIN_RATINGS ? 'few' : 'no_better', rated, needs: MIN_RATINGS }; }
  out.picks = picks.map((g) => {
    const f = orders ? ahead.of.get(g.id) : null;
    const reasons = [];
    const why = f && forecastWhy(f, ahead);
    if (f) reasons.push(why ? { id: 'forecast', text: why.text, value: why.value } : { id: 'forecast', text: `You might give it about ${Math.round(f.value) / 2} of 5, ${f.value < ahead.usual - 0.5 ? 'below' : 'near'} your usual rating`, value: round1(f.value) });
    const after = next.get(`${g.work}|${new Date(g.released).getUTCFullYear()}`);
    const like = likeText(loved, g);
    if (after) reasons.push({ id: 'series_next', text: afterText(after), value: after.id });
    else if (like) reasons.push({ id: 'like_liked', text: like, value: null });
    const mood = vibeText(felt.get(g.id)?.by || []);
    if (mood) reasons.unshift({ id: 'vibe', text: mood, value: Math.round(felt.get(g.id).fit * 100) });
    const said = reviewWhy(reviews.get(g.id));
    if (said) reasons.push({ id: said.id, text: said.text, value: said.value });
    const moved = toward.get(g.id);
    const names = moved?.by ? [...(moved.by > 0 ? moved.more : moved.less).slice(0, 2).map((n) => `${moved.by > 0 ? 'more' : 'less'} ${n}`), ...(moved.by > 0 ? moved.toward : moved.off)].slice(0, 2) : [];
    if (names.length) reasons.push({ id: 'taste', text: `You asked for ${names.join(' and ')}${moved.by > 0 || moved.less.length ? '' : ', so it moved down'}`, value: null });
    if (!why?.text.includes('IGDB has it at')) reasons.push({ id: 'igdb_score', text: `IGDB’s players rate it ${Math.round(g.score)} of 100`, value: Math.round(g.score) });
    const main = g.main;
    if (main) reasons.push({ id: 'length', text: `Around ${fmtMinutes(main >= 300 ? Math.round(main / 60) * 60 : main)} to finish`, value: main });
    return {
      igdb_id: g.id, title: g.title, cover_url: coverUrl(g.cover), url: g.url, year: new Date(g.released).getUTCFullYear(),
      played_on: [...new Set(g.on.filter((p) => machines.has(p.id) && p.from <= now).map((p) => p.name))], genres: g.tags.genre.slice(0, 3), about: g.about,
      traits: traits({ tags: g.tags, steam: steam.get(g.id), summary: g.about }),
      forecast: f ? round1(f.value) : null, commitment: main ? { minutes: main } : null, reasons,
    };
  });
  return out;
}

/**
 * What you said about a pick from outside the library. less: not for you, left out with its other editions;
 * reset: suggested again. (Adding it to the wish list makes it a library game: the route does that.)
 */
export async function setOutside(db, settings, igdb, { igdb_id: id, action } = {}, now = Date.now()) {
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'igdb_id must be an IGDB game id');
  if (action === 'less') {
    const g = await offered(igdb, id);
    if (!g) throw new HttpError(404, 'That game is no longer on the list. Pick again.');
    const all = declined(db);
    all.delete(id);
    all.set(id, { title: g.title, released: g.released, cover: g.cover, at: now });
    keep(settings, all);
  } else if (action === 'reset') {
    const all = declined(db);
    if (all.delete(id)) keep(settings, all);
  } else throw new HttpError(400, 'action must be one of wishlist, less, reset');
  return { ok: true, igdb_id: id, action };
}
const keep = (settings, all) => settings.set({ [OUTSIDE]: Object.fromEntries([...all].sort(([, a], [, b]) => a.at - b.at).slice(-MOST_NO).map(([id, x]) => [id, [x.title, x.released, x.cover, x.at]])) });

/** Is this IGDB record (Igdb.details) in the library by now? */
export function inLibrary(db, rec) { const g = read(rec); return isOwned(owned(db), g || { id: rec.id, title: rec.name, work: workOf(rec.name), released: null, versions: [], also: [] }); }

/** The forecast for an IGDB record as { value, usual }, or null: kept when you wish for the game, so a later rating can grade it. */
export function forecastOf(db, rec) {
  const g = read(rec);
  const ahead = g && forecastsOutside(db, [g]);
  const f = ahead?.ranks ? ahead.of.get(g.id) : null;
  return f ? { value: f.value, usual: ahead.usual } : null;
}
