// What Steam's players call a game: the tags on its Steam page (Cozy, Atmospheric, Difficult), each with how
// many of them agree. They say how a game feels, which IGDB does not (services/vibes.js).
//
// From Valve's store service, without a key, 50 games to a request. Goes with Steam reviews: the same Steam
// pages (steamreviews.js steam_pages) and the same switch in Settings. Kept by Steam page in a table of its
// own, so nothing here points at a game of yours. Read in the background; only a search by mood in "Not in
// my library" waits for the games it is about, and not for long.
import { httpJson, spacer } from '../providers/http.js';
import { libraryLease, tx } from '../db.js';
import { background, scanRows } from '../util.js';
import { memo, unmemoized } from './stats.js';
import { tagName } from './vibes.js';

const API = 'https://api.steampowered.com/IStoreBrowseService/GetItems/v1/';
const DAY = 86_400_000;
const KEEP = 45 * DAY;
const KEEP_NONE = 60 * DAY; // a page that is gone, or that nobody tagged
const PER_REQUEST = 50;
const MOST = 20; // tags a game
const OWN = "e.platform = 'steam' AND e.ext_id <> '' AND e.ext_id NOT GLOB '*[^0-9]*'";

const read = (text) => {
  let list;
  try { list = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(list) || !list.length) return null;
  const most = Math.max(...list.map(([, n]) => n));
  // beside the tag most agree on: a small game with few votes is read as a big one is
  return most > 0 ? new Map(list.flatMap(([id, n]) => { const name = tagName(id); return name ? [[name, n / most]] : []; })) : null;
};

/** The tags of every game of the library that has some: Map(game id -> Map(tag -> 0..1)). Empty with Steam reviews off. */
export const libraryTags = (db) => memo(db, 'steam-tags', () => {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'steam_reviews' AND value = 'false'").get()) return new Map();
  const out = new Map(); const from = new Map();
  for (const r of scanRows(db, `SELECT e.game_id, t.tags, 0 other FROM entries e JOIN steam_tags t ON t.appid = CAST(e.ext_id AS INTEGER) WHERE ${OWN} AND t.tags <> '[]'
    UNION ALL SELECT gm.game_id, t.tags, 1 FROM game_meta gm JOIN steam_pages sp ON sp.igdb_id = gm.igdb_id, json_each(sp.appids) p JOIN steam_tags t ON t.appid = p.value WHERE t.tags <> '[]'`)) {
    // its own Steam copy first, then the page IGDB names
    if (out.has(r.game_id) && from.get(r.game_id) <= r.other) continue;
    const tags = read(r.tags);
    if (tags) { out.set(r.game_id, tags); from.set(r.game_id, r.other); }
  }
  return out;
});

/** The same for games outside the library: Map(IGDB id -> Map(tag -> 0..1)). */
export function tagsOfIgdb(db, igdbIds) {
  const out = new Map();
  for (const r of db.prepare(`SELECT sp.igdb_id, t.tags FROM steam_pages sp, json_each(sp.appids) p JOIN steam_tags t ON t.appid = p.value
    WHERE t.tags <> '[]' AND sp.igdb_id IN (SELECT value FROM json_each(?)) ORDER BY sp.igdb_id, p.key`).all(JSON.stringify(igdbIds))) {
    const tags = out.has(r.igdb_id) ? null : read(r.tags);
    if (tags) out.set(r.igdb_id, tags);
  }
  return out;
}

export class SteamTags {
  /** opts.api: another address (tests); opts.spacing: ms between requests. */
  constructor({ db, settings, log, reviews = null, api = API, spacing = 300 } = {}) {
    Object.assign(this, { db, settings, log, reviews, api, running: false });
    this.gap = spacer(spacing);
  }

  on() { return this.settings.get('steam_reviews') !== false; }

  due(now) {
    return this.db.prepare(`SELECT q.appid FROM (
        SELECT CAST(e.ext_id AS INTEGER) appid FROM entries e WHERE ${OWN}
        UNION SELECT p.value FROM game_meta gm JOIN steam_pages sp ON sp.igdb_id = gm.igdb_id, json_each(sp.appids) p) q
      WHERE q.appid > 0 AND NOT EXISTS (SELECT 1 FROM steam_tags t WHERE t.appid = q.appid AND t.next_at > ?) ORDER BY q.appid`).all(now).map((r) => r.appid);
  }

  /** Reads these Steam pages, for as long as `until`: how many were read. Throws when Steam does not answer. */
  async read(appids, { until = Infinity } = {}) {
    const same = libraryLease(this.db);
    let done = 0;
    for (let i = 0; i < appids.length && Date.now() < until; i += PER_REQUEST) {
      const part = appids.slice(i, i + PER_REQUEST);
      await this.gap();
      const input = { ids: part.map((appid) => ({ appid })), context: { language: 'english', country_code: 'US' }, data_request: { include_tag_count: MOST } };
      const r = await httpJson(`${this.api}?input_json=${encodeURIComponent(JSON.stringify(input))}`, { headers: { Accept: 'application/json' } }, { retries: 1, timeoutMs: 15_000, maxRetryWaitS: 5 });
      if (this.stopped || !same() || !this.on()) return done;
      const items = r?.response?.store_items;
      if (!Array.isArray(items)) throw new Error('Steam answered without a list of games');
      const by = new Map(items.filter((x) => Number.isSafeInteger(x?.appid)).map((x) => [x.appid, (Array.isArray(x.tags) ? x.tags : []).filter((t) => Number.isSafeInteger(t?.tagid) && t.weight > 0).slice(0, MOST).map((t) => [t.tagid, Math.round(t.weight)])]));
      const now = Date.now();
      // (a page taken down keeps the tags it had)
      const put = this.db.prepare("INSERT INTO steam_tags(appid, tags, next_at) VALUES (?, ?, ?) ON CONFLICT(appid) DO UPDATE SET tags = CASE WHEN excluded.tags = '[]' THEN tags ELSE excluded.tags END, next_at = excluded.next_at");
      tx(this.db, () => { for (const appid of part) { const tags = by.get(appid) || []; unmemoized(this.db, put.run(appid, JSON.stringify(tags), now + (tags.length ? KEEP : KEEP_NONE))); } });
      done += part.length;
    }
    return done;
  }

  /** The library's games: { read } or null when off or already running. */
  async run(now = Date.now()) {
    if (this.stopped || this.running || !this.on()) return null;
    this.running = true;
    try {
      const n = await this.read(this.due(now));
      // kept answers hold until something is written
      if (n && !this.stopped) this.settings.set({ steam_tags_at: now });
      return { read: n };
    } finally { this.running = false; }
  }

  /**
   * The tags of games outside the library, by IGDB id. Those not known yet are asked for now, in the order
   * given, for at most `ms`: the rest is read after the answer, so the next one knows more.
   */
  async outside(igdbIds, ms = 6000) {
    if (!this.on()) return new Map();
    const learn = async (until) => {
      if (until === Infinity) await this.reviews?.pagesFor(igdbIds, until);
      const due = this.db.prepare(`SELECT p.value appid FROM json_each(?) w JOIN steam_pages sp ON sp.igdb_id = w.value, json_each(sp.appids) p
        WHERE NOT EXISTS (SELECT 1 FROM steam_tags t WHERE t.appid = p.value AND t.next_at > ?) GROUP BY p.value ORDER BY MIN(w.key)`).all(JSON.stringify(igdbIds), Date.now()).map((r) => r.appid);
      await this.read(due, { until });
    };
    if (!this.learning) {
      // half of the wait for which Steam page each game has, the rest for its tags
      try {
        const end = Date.now() + ms;
        await this.reviews?.pagesFor(igdbIds, Date.now() + ms / 2);
        await learn(end);
      } catch (err) { this.log?.warn?.(`Steam tags: ${err.message}`); }
      this.learning = learn(Infinity).catch(() => {}).finally(() => { this.learning = null; });
    }
    return tagsOfIgdb(this.db, igdbIds);
  }

  start() {
    this.kick = () => background(this.run(), this.log, 'Steam tags');
    this.first = setTimeout(this.kick, 90_000); this.first.unref?.();
    this.timer = setInterval(this.kick, 3_600_000); this.timer.unref?.();
  }

  stop() { this.stopped = true; clearTimeout(this.first); clearInterval(this.timer); }
}
