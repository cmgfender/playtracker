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
// platforms owned here and well-known entries. A game with no safe match is marked 'none' and
// tried again later; a match chosen by hand (PUT /games/:id/meta) is never replaced.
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

const DAY = 86_400_000;
const API = 'https://api.igdb.com/v4';
const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
export const TAG_KINDS = ['genre', 'theme', 'mode', 'perspective', 'franchise', 'developer', 'publisher', 'engine', 'platform'];
const REFRESH_AFTER = 30 * DAY;     // details of a matched game
const RETRY_NONE_AFTER = 14 * DAY;  // a game nothing matched
const MAX_TRIES = 6;                // ... at most this many times
const SEARCH_BATCH = 50;            // titles searched between progress updates
const MATCH_VERSION = 4;            // 2: searches one title per request (games nothing matched before are looked up again)
                                    // 3: a title match must be a game its platform can hold (stored title matches are checked once)
                                    // 4: a store's own words are left out of the search ("for Xbox Series X|S", "(Game Preview)"): unmatched games are looked up again
const TAGS_VERSION = 2;             // 2: engines and release platforms are kept too (matched games are refreshed to get them)
const IDS_PER_REQUEST = 200;
// IGDB platform ids of the platforms tracked here (a candidate on one of them is preferred)
const PLATFORM_IDS = { steam: [6, 14, 3], xbox: [49, 169, 12, 11], psn: [48, 167, 9, 46, 8] };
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
  // a title the rules would leave nothing of is its own name
  return t ? { title: t, year } : { title: String(title || '').trim(), year: null };
}
/** What is searched for a title: without the store's own words, and "Borderlands4" as "Borderlands 4". */
export const searchFor = (title) => searchText(storeTitle(title).title).replace(/([a-z]{4})(\d)/gi, '$1 $2');
const quote = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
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
 * two (or over 1,000 hours with neither).
 * The same rules as migrations 14 and 22, which clean what was stored before.
 */
export function saneTimes({ main = null, extra = null, complete = null } = {}) {
  let m = main > 0 ? main : null; let e = extra > 0 ? extra : null; let c = complete > 0 ? complete : null;
  if (m && (m > 200 * 60 || (e && m > e * 1.5))) m = null;
  if (e && (e > 400 * 60 || (m && e > m * 10))) e = null;
  const base = Math.max(m || 0, e || 0);
  if (c && (base ? c > base * 10 : c > 1000 * 60)) c = null;
  return { main: m, extra: e, complete: c };
}

/** Is an IGDB candidate the main game (not a DLC, bundle, episode, mod...)? Field names changed over time. */
const isMain = (c) => {
  const t = c.game_type ?? c.category;
  return t == null || [0, 4, 8, 9, 10, 11].includes(typeof t === 'object' ? t.id : t); // main, standalone, remake, remaster, expanded, port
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
  if (!families.length || families.some((f) => !HOME[f])) return true;
  const names = (c.platforms || []).map((p) => (typeof p === 'object' ? p?.name || p?.abbreviation : typeof p === 'string' ? p : null)).filter(Boolean);
  const listed = (c.platforms || []).length > 0;
  if (listed && !names.length) return true; // only ids came back: nothing to read
  const date = Number(c.first_release_date) > 0 ? Number(c.first_release_date) * 1000 : Number(c.release_date) > 0 ? Number(c.release_date) : null;
  const year = date ? new Date(date).getUTCFullYear() : null;
  return families.some((f) => {
    if (names.some((n) => HOME[f].test(n))) return true;
    if (ALSO[f] && names.some((n) => ALSO[f][0].test(n))) return year == null || year >= ALSO[f][1];
    return !names.length && (year == null || year >= (FIRST_YEAR[f] || 0));
  });
}

/**
 * The best IGDB candidate for a title, or null when none is safely the same game: the name (or
 * an alternative name) must equal the title once normalized. Ties prefer main games, the
 * platforms the game is owned on here, and more ratings.
 */
// a lighter normalization that keeps edition words ("Legendary Edition", "Definitive Edition"):
// among candidates that are the same title once normalized, the one named exactly like it wins
const light = (s) => String(s || '').toLowerCase().replace(/[™®©℠]/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export function pickMatch(title, candidates, platforms = [], { year = null } = {}) {
  const want = normalizeTitle(title);
  if (!want) return null;
  const yearOf = (c) => (c.first_release_date > 0 ? new Date(c.first_release_date * 1000).getUTCFullYear() : null);
  const exactName = light(title);
  const wantedPlatforms = new Set(platforms.flatMap((p) => PLATFORM_IDS[p] || []));
  let best = null;
  for (const c of candidates || []) {
    if (!c?.id || !c.name) continue;
    const exact = normalizeTitle(c.name) === want;
    const alt = !exact && (c.alternative_names || []).some((a) => normalizeTitle(a?.name) === want);
    if (!exact && !alt) continue;
    if (!fits(c, platforms)) continue;
    const plats = (c.platforms || []).map((p) => (typeof p === 'object' ? p.id : p));
    const named = light(c.name) === exactName || (c.alternative_names || []).some((a) => light(a?.name) === exactName);
    // a year in the store's title ("Resident Evil 4 (2005)") says which of two games of one name it is
    const score = (year != null && yearOf(c) === year ? 6 : 0) + (exact ? 4 : 2) + (named ? 3 : 0) + (isMain(c) ? 3 : 0) + (plats.some((p) => wantedPlatforms.has(p)) ? 2 : 0) + Math.min(1, Math.log10(1 + (c.total_rating_count || c.rating_count || 0)) / 3);
    if (!best || score > best.score) best = { c, score };
  }
  return best ? best.c : null;
}

/** The match for a store's title: by the title as it is, else without the store's own words (and "Borderlands4" as "Borderlands 4"). */
export function matchTitle(title, candidates, platforms = []) {
  const direct = pickMatch(title, candidates, platforms);
  if (direct) return direct;
  const st = storeTitle(title);
  const spaced = st.title.replace(/([a-z]{4})(\d)/gi, '$1 $2');
  if (st.title === String(title || '').trim() && spaced === st.title) return null;
  return pickMatch(st.title, candidates, platforms, { year: st.year }) || (spaced !== st.title ? pickMatch(spaced, candidates, platforms, { year: st.year }) : null);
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

export function matchVersion(db, id) {
  const row = db.prepare(MATCH_SELECT).get(id);
  return row ? createHash('sha256').update(matchKey(row)).digest('hex') : null;
}

export class Igdb {
  /** opts.api / opts.tokenUrl: other endpoints (tests); opts.spacing: ms between requests. */
  constructor({ db, settings, log, api = API, tokenUrl = TOKEN_URL, spacing = 320 } = {}) {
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
    const u = new URL(this.tokenUrl);
    u.searchParams.set('client_id', id); u.searchParams.set('client_secret', secret); u.searchParams.set('grant_type', 'client_credentials');
    let r;
    try { r = await httpJson(u.toString(), { method: 'POST' }, { retries: 1 }); } catch (err) {
      if (err.status === 400 || err.status === 401 || err.status === 403) throw new ProviderError('Twitch refused the IGDB client id / secret: check them at dev.twitch.tv/console/apps', { status: err.status, auth: true });
      throw err;
    }
    if (!r?.access_token) throw new ProviderError('Twitch returned no access token for IGDB', { auth: true });
    this.settings.set({ igdb_token: { access_token: r.access_token, client_id: id, issued_at: Date.now(), expires_at: Date.now() + (Number(r.expires_in) || 3600) * 1000 } });
    return r.access_token;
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
    const ttb = saneTimes({ main: min(rec?.ttb?.hastily), extra: min(rec?.ttb?.normally), complete: min(rec?.ttb?.completely) });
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
        (SELECT GROUP_CONCAT(platform) FROM entries e WHERE e.game_id = g.id) platforms,
        (SELECT MIN(CAST(ext_id AS INTEGER)) FROM entries e WHERE e.game_id = g.id AND e.platform = 'steam' AND ext_id GLOB '[0-9]*') steam_appid,
        (SELECT COALESCE(SUM(playtime_min), 0) FROM entries e WHERE e.game_id = g.id AND e.excluded = 0) minutes
      FROM games g LEFT JOIN game_meta m ON m.game_id = g.id
      WHERE m.game_id IS NULL
        OR (m.igdb_id IS NULL AND m.locked = 0 AND m.tries < ? AND m.fetched_at < ?)
        OR (m.igdb_id IS NOT NULL AND m.fetched_at < ?)
        OR (m.igdb_id IS NOT NULL AND m.art_image IS NULL AND m.fetched_at > 0)
      ORDER BY m.game_id IS NOT NULL, minutes DESC, g.id LIMIT ?`).all(MAX_TRIES, now - RETRY_NONE_AFTER, now - REFRESH_AFTER, limit);
  }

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
      this.db.prepare("DELETE FROM game_meta WHERE igdb_id IS NULL AND matched_by = 'none' AND locked = 0").run();
      // (3) matches made by title alone are read again, and dropped where the game cannot be that copy
      if (matchV < 3) this.db.prepare("UPDATE game_meta SET fetched_at = 0 WHERE igdb_id IS NOT NULL AND matched_by = 'title' AND locked = 0").run();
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
      const ownedOn = new Map(list.map((g) => [g.id, String(g.platforms || '').split(',').filter(Boolean)]));
      for (const g of refresh) ids.set(g.id, [g.igdb_id, g.matched_by]);
      const fresh = list.filter((g) => g.igdb_id == null && !g.locked);
      const steam = fresh.filter((g) => g.steam_appid);
      if (steam.length) {
        const found = await this.bySteam(steam.map((g) => String(g.steam_appid)));
        if (retired()) return null;
        for (const g of steam) { const id = found.get(String(g.steam_appid)); if (id) ids.set(g.id, [id, 'steam']); }
      }
      const rest = fresh.filter((g) => !ids.has(g.id));
      let answered = 0;
      for (const part of chunks(rest, SEARCH_BATCH)) {
        const found = await this.search(part.map((g) => ({ key: g.id, title: g.title })));
        if (retired()) return null;
        for (const g of part) {
          if (!current(g.id)) continue;
          const cands = found.get(g.id) || [];
          if (cands.length) answered++;
          const m = matchTitle(g.title, cands, String(g.platforms || '').split(','));
          // what came back for the last few titles, for diagnostics
          this.state.samples = [{ title: g.title, searched: searchFor(g.title), candidates: cands.slice(0, 5).map((c) => c.name), matched: m ? m.name : null }, ...(this.state.samples || [])].slice(0, 8);
          if (m) ids.set(g.id, [m.id, 'title']); else this.store(g.id, null, 'none');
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
          // a refresh IGDB did not answer for (an id it merged, a partial reply): keep the match as it is
          this.db.prepare('UPDATE game_meta SET fetched_at = ? WHERE game_id = ?').run(Date.now(), gameId);
          continue;
        }
        if (!rec) { this.store(gameId, null, 'none'); counts.none++; continue; }
        // a title match read again that cannot be this copy (a 1988 Amiga game for a Steam app): forgotten,
        // so the next pass searches the title afresh and keeps a candidate that fits, or none
        if ((how === 'title' || how === 'import') && refreshing.has(gameId) && !fits(rec, ownedOn.get(gameId))) {
          tx(this.db, () => {
            this.db.prepare('DELETE FROM game_meta WHERE game_id = ? AND locked = 0').run(gameId);
            this.db.prepare('DELETE FROM game_tags WHERE game_id = ?').run(gameId);
          });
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
    const found = (await this.search([{ key: 'x', title }])).get('x') || [];
    return found.map((c) => {
      const img = c.cover && typeof c.cover === 'object' ? c.cover.image_id : null;
      return {
        id: c.id, name: c.name, year: c.first_release_date ? new Date(c.first_release_date * 1000).getUTCFullYear() : null,
        release_date: c.first_release_date ? c.first_release_date * 1000 : null,
        platforms: (c.platforms || []).filter((p) => p && typeof p === 'object').map((p) => p.abbreviation || p.name).filter(Boolean),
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
  // (an id an import brought, its details not fetched yet: nothing to show)
  if (!m || (m.igdb_id != null && !m.fetched_at && m.name == null)) return null;
  const tags = Object.fromEntries(TAG_KINDS.map((k) => [k, []]));
  for (const t of db.prepare('SELECT kind, name FROM game_tags WHERE game_id = ? ORDER BY kind, name').all(gameId)) tags[t.kind]?.push(t.name);
  return {
    igdb_id: m.igdb_id, matched_by: m.matched_by, locked: !!m.locked, name: m.name, url: m.url, summary: m.summary, release_date: m.release_date,
    rating: m.rating, rating_count: m.rating_count, time_to_beat: m.ttb_main || m.ttb_extra || m.ttb_complete ? { main: m.ttb_main, extra: m.ttb_extra, complete: m.ttb_complete } : null,
    genres: tags.genre, themes: tags.theme, modes: tags.mode, perspectives: tags.perspective, franchises: tags.franchise, developers: tags.developer, publishers: tags.publisher, engines: tags.engine, released_on: tags.platform,
    fetched_at: m.fetched_at,
  };
}
