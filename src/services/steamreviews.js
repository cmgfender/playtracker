// What Steam's players say of a game: the share of its reviews that recommend it, how many there are,
// and how the last three months went. From Valve's own review service, which needs no key.
//
// Which Steam page a game has: its Steam copy's app id; a game owned elsewhere goes through its IGDB
// match, which names its Steam page. A game with neither has no reviews here.
//
// What is kept is about Steam pages and IGDB games, not about your copies: nothing points at `games`, so
// merging, splitting or undoing never has to carry it, and a restored library only asks again. Both
// tables are made as the library opens (db.js reviewTables), so an older version opens it as before.
//
// Nothing here is asked while a page waits. A pass in the background asks for a few games at a time, most
// played first, slowly: calls without a key share one limit. Once Steam says "too many", the pass ends
// and the next one goes on from there.
import { httpJson, noAnswer, spacer, ProviderError } from '../providers/http.js';
import { libraryLease, tx } from '../db.js';
import { background } from '../util.js';
import { unmemoized } from './stats.js';

const API = 'https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/';
const DAY = 86_400_000;
const RECENT_DAYS = 90;
const RECENT_FROM = 300;   // reviews a game needs before its last months are asked for too
const BOUGHT = 0.1;        // of a game's reviews from people who bought it on Steam: fewer, and it is free
const KEEP = 30 * DAY;     // asked again after this
const KEEP_NEW = 7 * DAY;  // ... for a game out less than half a year: its reviews still move
const KEEP_NONE = 60 * DAY;
const KEEP_PAGE = 90 * DAY; // which Steam page an IGDB game has
const MOST_PAGES = 5;      // Steam pages looked at for one IGDB game
const WANTED = 500;

const OWN = "e.platform = 'steam' AND e.ext_id <> '' AND e.ext_id NOT GLOB '*[^0-9]*'";
/** The Steam pages of the game `g`, as SQL. Its own Steam copies, else what IGDB names. */
const PAGES = `SELECT CAST(e.ext_id AS INTEGER) FROM entries e WHERE e.game_id = g.id AND ${OWN}
  UNION ALL SELECT p.value FROM game_meta gm JOIN steam_pages sp ON sp.igdb_id = gm.igdb_id, json_each(sp.appids) p
    WHERE gm.game_id = g.id AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND ${OWN})`;
/** The review score a library is put in order by, for `g` (api/routes/common.js). NULL where there is none. */
export const REVIEW_SCORE = `(SELECT MAX(r.score) FROM steam_reviews r WHERE r.total > 0 AND r.appid IN (${PAGES}))`;

/**
 * One number to compare games by, 0 to 100: the share that recommend it, pulled toward the middle while few
 * have said so. 19 of 20 is not better than 95,000 of 100,000. (The formula SteamDB made known.)
 */
export function reviewScore(positive, total) {
  if (!(total > 0)) return null;
  const share = positive / total;
  return Math.round((share - (share - 0.5) * 2 ** -Math.log10(total + 1)) * 1000) / 10;
}

const shape = (r) => ({
  appid: r.appid, positive: r.positive, negative: r.total - r.positive, total: r.total,
  // (never "100%" of thousands with someone against, nor 0% with someone for)
  percent: percentOf(r.positive, r.total), score: r.score, label: r.label,
  recent: r.recent_total > 0 ? { positive: r.recent_positive, total: r.recent_total, percent: percentOf(r.recent_positive, r.recent_total), days: RECENT_DAYS } : null,
  url: `https://store.steampowered.com/app/${r.appid}/#app_reviews_hash`, fetched_at: r.fetched_at,
});
function percentOf(positive, total) {
  const p = Math.round((positive / total) * 100);
  return p === 100 && positive < total ? 99 : p === 0 && positive > 0 ? 1 : p;
}
/** The page most people reviewed, of the rows a game has. */
const most = (rows, key) => {
  const out = new Map();
  for (const r of rows) if (!(out.get(r[key])?.total >= r.total)) out.set(r[key], r);
  return new Map([...out].map(([k, r]) => [k, shape(r)]));
};

/** Steam's reviews of these games of the library: Map(game id -> shape). One without any is left out. */
export function reviewsFor(db, gameIds) {
  if (!gameIds.length) return new Map();
  return most(db.prepare(`SELECT g.id game_id, r.* FROM games g JOIN steam_reviews r ON r.total > 0 AND r.appid IN (${PAGES})
    WHERE g.id IN (SELECT value FROM json_each(?)) ORDER BY g.id, r.appid`).all(JSON.stringify(gameIds)), 'game_id');
}

/** The same by Steam app id, for games outside the library. */
export function reviewsOfApps(db, appids) {
  return most(db.prepare('SELECT * FROM steam_reviews WHERE total > 0 AND appid IN (SELECT value FROM json_each(?)) ORDER BY appid').all(JSON.stringify(appids.map(Number))), 'appid');
}

/** The same by IGDB game id, for games outside the library. */
export function reviewsOfIgdb(db, igdbIds) {
  return most(db.prepare(`SELECT sp.igdb_id, r.* FROM steam_pages sp JOIN json_each(sp.appids) p JOIN steam_reviews r ON r.appid = p.value AND r.total > 0
    WHERE sp.igdb_id IN (SELECT value FROM json_each(?)) ORDER BY sp.igdb_id, r.appid`).all(JSON.stringify(igdbIds.map(Number))), 'igdb_id');
}

/** The Steam pages of these IGDB games: Map(igdb id -> [app id]), empty when IGDB names none. One not looked up yet is left out (see want). */
export function steamPagesOf(db, igdbIds) {
  return new Map(db.prepare('SELECT igdb_id, appids FROM steam_pages WHERE igdb_id IN (SELECT value FROM json_each(?))').all(JSON.stringify(igdbIds.map(Number))).map((x) => [x.igdb_id, JSON.parse(x.appids)]));
}

const FEW_RATED = 20;   // rated games with reviews before the two can be compared
const APART = 0.35;     // of the way from your lowest to your highest: where you clearly part
const UNPLAYED_FROM = 80; // the score a game never opened needs to be pointed out
/**
 * You and Steam's players, by place, not by number: a rating of 7 is high for one person and low for another.
 * Each game's place among your rated games is set beside its place among the same games by Steam's score.
 */
export function againstSteam(db, { limit = 5 } = {}) {
  const rows = db.prepare(`SELECT g.id game_id, g.title, g.cover_url, g.rating, ${REVIEW_SCORE} score FROM games g WHERE g.hidden = 0 AND g.rating > 0 AND g.status <> 'wishlist'`).all().filter((x) => x.score != null);
  const place = (key) => {
    const at = new Map();
    const sorted = rows.map((x) => x[key]).sort((a, b) => a - b);
    // (equal ones share the middle of their places)
    sorted.forEach((v, i) => { const x = at.get(v) || { from: i, to: i }; x.to = i; at.set(v, x); });
    return (v) => { const x = at.get(v); return sorted.length > 1 ? (x.from + x.to) / 2 / (sorted.length - 1) : 0.5; };
  };
  const enough = rows.length >= FEW_RATED && new Set(rows.map((x) => x.rating)).size > 1;
  let above = []; let below = [];
  if (enough) {
    const mine = place('rating'); const theirs = place('score');
    for (const x of rows) x.by = mine(x.rating) - theirs(x.score);
    above = rows.filter((x) => x.by >= APART).sort((a, b) => b.by - a.by || a.game_id - b.game_id).slice(0, limit);
    below = rows.filter((x) => x.by <= -APART).sort((a, b) => a.by - b.by || a.game_id - b.game_id).slice(0, limit);
  }
  const unopened = db.prepare(`SELECT * FROM (SELECT g.id game_id, g.title, g.cover_url, g.rating, ${REVIEW_SCORE} score FROM games g
      WHERE g.hidden = 0 AND g.rating IS NULL AND g.status IN ('unset', 'backlog')
        AND EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND e.excluded = 0)
        AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND (e.playtime_min > 0 OR e.last_played_at > 0 OR e.last_session_at > 0)))
    WHERE score >= ? ORDER BY score DESC, game_id LIMIT ?`).all(UNPLAYED_FROM, limit);
  const said = reviewsFor(db, [...above, ...below, ...unopened].map((x) => x.game_id));
  const item = ({ game_id, title, cover_url, rating }) => ({ game_id, title, cover_url: cover_url ?? null, rating: rating ?? null, reviews: said.get(game_id) });
  return { compared: rows.length, needed: FEW_RATED, above: above.map(item), below: below.map(item), unopened: unopened.map(item) };
}

const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : typeof v === 'string' && /^\d{1,12}$/.test(v) ? Number(v) : null);

export class SteamReviews {
  /** opts.api: another address (tests); opts.spacing: ms between requests. */
  constructor({ db, settings, log, igdb = null, api = API, spacing = 1500 } = {}) {
    Object.assign(this, { db, settings, log, igdb, api });
    this.gap = spacer(spacing);
    this.wantedApps = new Set(); this.wantedGames = new Set(); // asked for by a page, for games outside the library
    this.state = { running: false, done: 0, total: 0, last_run_at: null, last_error: null };
  }

  on() { return this.settings.get('steam_reviews') !== false; }

  /** Have these games outside the library looked up in the background: { appids?, igdb? } (ids). */
  want({ appids = [], igdb = [] } = {}) {
    for (const [set, list] of [[this.wantedApps, appids], [this.wantedGames, igdb]]) for (const id of list) if (Number.isSafeInteger(Number(id)) && Number(id) > 0 && set.size < WANTED) set.add(Number(id));
    if (this.wantedApps.size || this.wantedGames.size) this.kick?.();
  }

  /** One answer from Steam: { positive, total, label }, or an error when it cannot be read. */
  async ask(appid, more = {}) {
    await this.gap();
    const input = { appid, filter: 1, languages: ['all'], num_per_page: 1, ...more };
    const r = await httpJson(`${this.api}?input_json=${encodeURIComponent(JSON.stringify(input))}`, { headers: { Accept: 'application/json' } }, { retries: 1, timeoutMs: 20_000, maxRetryWaitS: 10 });
    return r?.response && typeof r.response === 'object' ? r.response : r;
  }

  async read(appid, now) {
    const counts = (r) => {
      const q = r?.query_summary; const positive = count(q?.total_positive); const total = count(q?.total_reviews);
      return positive == null || total == null || positive > total ? null : { positive, total, label: typeof q.review_score_desc === 'string' ? q.review_score_desc.slice(0, 60) : null };
    };
    const said = await this.ask(appid);
    // an app Steam has no page for (any more) is answered with nothing at all
    const gone = said && typeof said === 'object' && !Array.isArray(said) && !Object.keys(said).length;
    let all = gone ? { positive: 0, total: 0, label: null } : counts(said);
    let from = {};
    if (all && !gone) {
      // Steam counts only those who bought the game there, as its store page does. Hardly anyone buys a free
      // game: there everyone who reviewed it counts (Apex Legends: a million, not the 1,600 who bought a pack)
      const anyone = counts(await this.ask(appid, { purchase_type: 1 }));
      if (anyone && all.total < anyone.total * BOUGHT) { all = anyone; from = { purchase_type: 1 }; }
    }
    if (!all) throw new ProviderError('Steam answered without a count of reviews');
    const out = { ...all, gone, recent_positive: null, recent_total: null };
    if (all.total >= RECENT_FROM) {
      const recent = counts(await this.ask(appid, { ...from, date_range_start: Math.floor((now - RECENT_DAYS * DAY) / 1000), date_range_end: Math.floor(now / 1000) }));
      // (an answer that ignored the dates would say all of them are recent)
      if (recent && recent.total < all.total) Object.assign(out, { recent_positive: recent.positive, recent_total: recent.total });
    }
    return out;
  }

  /** Which Steam pages IGDB names for these IGDB games. */
  async findPages(ids, now, { until = Infinity, gone = () => this.retired() } = {}) {
    for (let i = 0; i < ids.length && Date.now() < until; i += 25) {
      const part = ids.slice(i, i + 25);
      const rows = await this.igdb.query('external_games', `fields *; where game = (${part.join(',')}); limit 500;`);
      if (gone()) return;
      const by = new Map(part.map((id) => [id, []]));
      for (const x of Array.isArray(rows) ? rows : []) {
        const src = x?.external_game_source ?? x?.category;
        const list = by.get(typeof x?.game === 'object' ? x.game?.id : x?.game);
        if ((typeof src === 'object' ? src?.id : src) === 1 && list && list.length < MOST_PAGES && /^\d{1,10}$/.test(String(x.uid))) list.push(Number(x.uid));
      }
      const put = this.db.prepare('INSERT INTO steam_pages(igdb_id, appids, next_at) VALUES (?, ?, ?) ON CONFLICT(igdb_id) DO UPDATE SET appids = excluded.appids, next_at = excluded.next_at');
      tx(this.db, () => { for (const [id, list] of by) unmemoized(this.db, put.run(id, JSON.stringify([...new Set(list)]), now + KEEP_PAGE)); });
    }
  }

  /** Looks up the Steam pages of these IGDB games that are not known, in this order, until then. */
  async pagesFor(ids, until, now = Date.now()) {
    if (!this.igdb?.configured()) return;
    const known = new Set(this.db.prepare('SELECT igdb_id FROM steam_pages WHERE next_at > ? AND igdb_id IN (SELECT value FROM json_each(?))').all(now, JSON.stringify(ids)).map((x) => x.igdb_id));
    const same = libraryLease(this.db);
    await this.findPages(ids.filter((id) => !known.has(id)), now, { until, gone: () => this.stopped || !same() || !this.on() });
  }

  /** The IGDB games whose Steam page is not known: yours without a Steam copy, and those a page asked for. */
  pagesDue(now, limit) {
    if (!this.igdb?.configured()) return [];
    return this.db.prepare(`SELECT id FROM (
        SELECT gm.igdb_id id, 1 own FROM games g JOIN game_meta gm ON gm.game_id = g.id
          WHERE g.hidden = 0 AND gm.igdb_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND ${OWN})
        UNION SELECT value, 0 FROM json_each(?))
      WHERE NOT EXISTS (SELECT 1 FROM steam_pages sp WHERE sp.igdb_id = id AND sp.next_at > ?) GROUP BY id ORDER BY MIN(own), id LIMIT ?`)
      .all(JSON.stringify([...this.wantedGames]), now, limit).map((x) => x.id);
  }

  /** The Steam pages to ask about now: what a page asked for, then yours, most played first. */
  due(now, limit) {
    return this.db.prepare(`WITH pages AS (
        SELECT CAST(e.ext_id AS INTEGER) appid, e.playtime_min minutes, gm.release_date released FROM entries e JOIN games g ON g.id = e.game_id LEFT JOIN game_meta gm ON gm.game_id = g.id WHERE g.hidden = 0 AND ${OWN}
        UNION ALL SELECT p.value, (SELECT COALESCE(SUM(e.playtime_min), 0) FROM entries e WHERE e.game_id = g.id), gm.release_date
          FROM games g JOIN game_meta gm ON gm.game_id = g.id JOIN steam_pages sp ON sp.igdb_id = gm.igdb_id, json_each(sp.appids) p
          WHERE g.hidden = 0 AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.game_id = g.id AND ${OWN})
        UNION ALL SELECT value, 1e12, NULL FROM json_each(?)
        UNION ALL SELECT p.value, 1e12, NULL FROM steam_pages sp, json_each(sp.appids) p WHERE sp.igdb_id IN (SELECT value FROM json_each(?)))
      SELECT pages.appid, MAX(pages.released) released, COALESCE(MAX(r.tries), 0) tries, COALESCE(MAX(r.total), 0) > 0 known FROM pages LEFT JOIN steam_reviews r ON r.appid = pages.appid
      WHERE pages.appid > 0 AND COALESCE(r.next_at, 0) <= ? GROUP BY pages.appid ORDER BY MAX(r.fetched_at) IS NOT NULL, MAX(pages.minutes) DESC, pages.appid LIMIT ?`)
      .all(JSON.stringify([...this.wantedApps]), JSON.stringify([...this.wantedGames]), now, limit);
  }

  retired() { return this.stopped || !this.sameLibrary?.() || !this.on(); }

  /** One pass: { looked, found, failed, more }, or null when it is off or already running. */
  async run({ limit = 100, now = Date.now() } = {}) {
    if (this.stopped || !this.on() || this.state.running) return null;
    this.sameLibrary = libraryLease(this.db);
    Object.assign(this.state, { running: true, done: 0, total: 0, last_error: null });
    const out = { looked: 0, found: 0, failed: 0, more: false };
    try {
      const pages = this.pagesDue(now, 500);
      // IGDB out of reach leaves the Steam copies, which need nothing of it
      if (pages.length) { try { await this.findPages(pages, now); } catch (err) { this.log?.warn?.(`Steam pages could not be read from IGDB: ${err.message}`); } }
      if (this.retired()) return null;
      const list = this.due(now, limit);
      this.state.total = list.length;
      const put = this.db.prepare(`INSERT INTO steam_reviews(appid, positive, total, score, label, recent_positive, recent_total, tries, fetched_at, next_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        ON CONFLICT(appid) DO UPDATE SET positive = excluded.positive, total = excluded.total, score = excluded.score, label = excluded.label, recent_positive = excluded.recent_positive,
          recent_total = excluded.recent_total, tries = 0, fetched_at = excluded.fetched_at, next_at = excluded.next_at`);
      const later = this.db.prepare('INSERT INTO steam_reviews(appid, tries, next_at) VALUES (?, 1, ?) ON CONFLICT(appid) DO UPDATE SET tries = tries + 1, next_at = excluded.next_at');
      let limited = false;
      let row = 0; // failures one after another: Steam is out of reach, not one game
      for (const g of list) {
        try {
          const r = await this.read(g.appid, now);
          if (this.retired()) return null;
          // a page taken down keeps the reviews it had
          if (r.gone && g.known) { unmemoized(this.db, this.db.prepare('UPDATE steam_reviews SET tries = 0, next_at = ? WHERE appid = ?').run(now + KEEP_NONE, g.appid)); row = 0; out.looked++; this.state.done = out.looked; continue; }
          const young = g.released != null && g.released > now - 180 * DAY;
          unmemoized(this.db, put.run(g.appid, r.positive, r.total, reviewScore(r.positive, r.total), r.label, r.recent_positive, r.recent_total, now, now + (young ? KEEP_NEW : r.total ? KEEP : KEEP_NONE)));
          if (r.total) out.found++;
          row = 0;
        } catch (err) {
          if (this.retired()) return null;
          this.state.last_error = err.message;
          if (err.rateLimited) { limited = true; break; } // the shared limit: the rest waits for the next pass
          out.failed++;
          // what was known of it stays. Steam out of reach is soon tried again, an answer that says nothing later
          unmemoized(this.db, later.run(g.appid, now + Math.min(30 * DAY, 2 ** g.tries * (noAnswer(err) ? DAY / 24 : DAY))));
          if (++row >= 5) break;
        }
        out.looked++;
        this.state.done = out.looked;
      }
      if (!limited && list.length < limit) { this.wantedApps.clear(); this.wantedGames.clear(); }
      out.more = out.looked === list.length && list.length === limit;
      // the pages' kept answers hold until something is written: said once a pass, not once a game
      if (out.found) this.settings.set({ steam_reviews_at: now });
      if (this.state.last_error) this.log?.warn?.(`Steam reviews: ${this.state.last_error}`);
      return out;
    } finally { this.state.running = false; this.state.last_run_at = Date.now(); }
  }

  /** For Settings: how many of your games have reviews, of those with a Steam page. */
  status() {
    const c = this.db.prepare(`SELECT COUNT(*) games, COUNT(${REVIEW_SCORE}) found FROM games g WHERE g.hidden = 0`).get();
    return { on: this.on(), ...this.state, games: c.games, found: c.found };
  }

  /** Background: a pass a while after start, then hourly, one after another while there is more. */
  start() {
    const go = async () => { for (let i = 0; i < 30; i++) { const r = await this.run(); if (!r?.more) return; } };
    this.kick = () => { if (!this.state.running && !this.stopped) background(go(), this.log, 'Steam reviews'); };
    this.first = setTimeout(this.kick, 150_000); this.first.unref?.();
    this.timer = setInterval(this.kick, 3_600_000); this.timer.unref?.();
  }

  stop() { this.stopped = true; clearTimeout(this.first); clearInterval(this.timer); }
}
